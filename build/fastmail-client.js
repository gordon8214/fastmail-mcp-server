import fetch from 'node-fetch';
const REQUEST_TIMEOUT_MS = 30_000;
const MAILBOX_CACHE_TTL_MS = 5 * 60_000;
const MAX_PAGE_SIZE = 200;
const DEFAULT_PAGE_SIZE = 50;
function clampLimit(limit) {
    return Math.min(Math.max(limit ?? DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
}
export class FastmailClient {
    email;
    apiToken;
    session = null;
    accountId = null;
    mailboxesCache = null;
    normalizedEmail;
    constructor(email, apiToken) {
        this.email = email;
        this.apiToken = apiToken;
        this.normalizedEmail = email.trim().toLowerCase();
    }
    get userEmail() {
        return this.normalizedEmail;
    }
    async initialize() {
        const sessionResponse = await fetch('https://api.fastmail.com/jmap/session', {
            headers: {
                'Authorization': `Bearer ${this.apiToken}`,
                'Content-Type': 'application/json'
            },
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
        if (!sessionResponse.ok) {
            throw new Error(`Failed to get session: ${sessionResponse.statusText}`);
        }
        this.session = await sessionResponse.json();
        this.accountId = this.session.primaryAccounts['urn:ietf:params:jmap:mail'];
        if (!this.accountId) {
            throw new Error('No primary mail account found');
        }
    }
    invalidateMailboxCache() {
        this.mailboxesCache = null;
    }
    async makeRequest(request) {
        if (!this.session) {
            throw new Error('Client not initialized. Call initialize() first.');
        }
        const response = await fetch(this.session.apiUrl, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${this.apiToken}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(request),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
        if (!response.ok) {
            throw new Error(`JMAP request failed: ${response.statusText}`);
        }
        return await response.json();
    }
    extract(response, index = 0) {
        const tuple = response.methodResponses[index];
        if (!tuple) {
            throw new Error(`JMAP response missing method response at index ${index}`);
        }
        const [name, result] = tuple;
        if (name === 'error') {
            const desc = result?.description ? ' — ' + result.description : '';
            throw new Error(`JMAP error: ${result?.type ?? 'unknown'}${desc}`);
        }
        return result;
    }
    describeSetError(err) {
        return err.description ? `${err.type} — ${err.description}` : err.type;
    }
    async getMailboxes() {
        if (this.mailboxesCache && Date.now() < this.mailboxesCache.expires) {
            return this.mailboxesCache.value;
        }
        const response = await this.makeRequest({
            using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'],
            methodCalls: [
                ['Mailbox/get', {
                        accountId: this.accountId,
                        ids: null
                    }, '0']
            ]
        });
        const result = this.extract(response);
        this.mailboxesCache = {
            value: result.list,
            expires: Date.now() + MAILBOX_CACHE_TTL_MS
        };
        return result.list;
    }
    async getMailboxByRole(role) {
        const mailboxes = await this.getMailboxes();
        return mailboxes.find(mb => mb.role === role);
    }
    async getEmails(options = {}) {
        const filter = {};
        if (options.mailboxId) {
            filter.inMailbox = options.mailboxId;
        }
        if (options.filter) {
            const { isUnread, ...rest } = options.filter;
            Object.assign(filter, rest);
            if (isUnread !== undefined) {
                filter[isUnread ? 'notKeyword' : 'hasKeyword'] = '$seen';
            }
        }
        const queryResponse = await this.makeRequest({
            using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'],
            methodCalls: [
                ['Email/query', {
                        accountId: this.accountId,
                        filter,
                        sort: [{ property: 'receivedAt', isAscending: false }],
                        limit: clampLimit(options.limit),
                        position: options.position || 0
                    }, '0']
            ]
        });
        const queryResult = this.extract(queryResponse);
        const emailIds = queryResult.ids;
        const total = queryResult.total;
        if (emailIds.length === 0) {
            return { emails: [], total };
        }
        const getResponse = await this.makeRequest({
            using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'],
            methodCalls: [
                ['Email/get', {
                        accountId: this.accountId,
                        ids: emailIds,
                        properties: [
                            'id', 'blobId', 'threadId', 'mailboxIds', 'keywords',
                            'size', 'receivedAt', 'subject', 'from', 'to', 'cc', 'bcc',
                            'replyTo', 'sentAt', 'hasAttachment', 'preview',
                            'messageId', 'references',
                            'bodyValues', 'textBody', 'htmlBody', 'attachments'
                        ],
                        fetchTextBodyValues: true,
                        fetchHTMLBodyValues: true,
                        maxBodyValueBytes: 256
                    }, '1']
            ]
        });
        const getResult = this.extract(getResponse);
        return { emails: getResult.list, total };
    }
    /**
     * Page through results until either maxEmails is reached or the server reports total exhausted.
     * Used by analytics to honor a true window rather than a single capped page.
     */
    async getEmailsPaged(options) {
        const { maxEmails, ...rest } = options;
        const collected = [];
        let position = 0;
        let total = 0;
        while (collected.length < maxEmails) {
            const remaining = maxEmails - collected.length;
            const limit = Math.min(remaining, MAX_PAGE_SIZE);
            const { emails, total: t } = await this.getEmails({ ...rest, position, limit });
            total = t;
            if (emails.length === 0)
                break;
            collected.push(...emails);
            position += emails.length;
            if (position >= total)
                break;
            if (emails.length < limit)
                break;
        }
        return { emails: collected, total };
    }
    async getEmail(emailId) {
        const response = await this.makeRequest({
            using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'],
            methodCalls: [
                ['Email/get', {
                        accountId: this.accountId,
                        ids: [emailId],
                        properties: null,
                        fetchTextBodyValues: true,
                        fetchHTMLBodyValues: true,
                        maxBodyValueBytes: 100000
                    }, '0']
            ]
        });
        const result = this.extract(response);
        return result.list[0] || null;
    }
    async getEmailReplyHeaders(emailId) {
        const response = await this.makeRequest({
            using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'],
            methodCalls: [
                ['Email/get', {
                        accountId: this.accountId,
                        ids: [emailId],
                        properties: ['messageId', 'references']
                    }, '0']
            ]
        });
        const result = this.extract(response);
        if (!result.list[0]) {
            throw new Error(`Cannot resolve reply headers: parent email ${emailId} not found`);
        }
        return result.list[0];
    }
    async sendEmail(options) {
        const draftsMailbox = await this.getMailboxByRole('drafts');
        const sentMailbox = await this.getMailboxByRole('sent');
        if (!draftsMailbox)
            throw new Error('Drafts mailbox not found');
        if (!sentMailbox)
            throw new Error('Sent mailbox not found');
        const identityId = await this.getPrimaryIdentity();
        const replyParentId = options.inReplyToEmailId ?? options.inReplyTo;
        let inReplyToHeader;
        let referencesHeader;
        if (replyParentId) {
            const parent = await this.getEmailReplyHeaders(replyParentId);
            if (parent.messageId && parent.messageId.length > 0) {
                inReplyToHeader = parent.messageId;
                referencesHeader = [...(parent.references ?? []), ...parent.messageId];
            }
        }
        const bodyParts = [];
        if (options.textBody)
            bodyParts.push({ type: 'text/plain', value: options.textBody });
        if (options.htmlBody)
            bodyParts.push({ type: 'text/html', value: options.htmlBody });
        const email = {
            from: [{ email: this.email }],
            to: options.to,
            subject: options.subject,
            keywords: { '$draft': true },
            mailboxIds: { [draftsMailbox.id]: true },
            bodyValues: {},
            textBody: [],
            htmlBody: [],
            attachments: options.attachments || []
        };
        if (options.cc)
            email.cc = options.cc;
        // C6: do NOT set email.bcc — Bcc recipients are delivered via envelope.rcptTo only,
        // so the Bcc header never appears on the delivered (or Sent) message.
        if (inReplyToHeader)
            email.inReplyTo = inReplyToHeader;
        if (referencesHeader)
            email.references = referencesHeader;
        bodyParts.forEach((part, index) => {
            const partId = `part${index}`;
            email.bodyValues[partId] = {
                value: part.value,
                charset: 'utf-8'
            };
            if (part.type === 'text/plain') {
                email.textBody.push({ partId, type: 'text/plain' });
            }
            else {
                email.htmlBody.push({ partId, type: 'text/html' });
            }
        });
        if (email.htmlBody.length === 0)
            delete email.htmlBody;
        if (email.textBody.length === 0)
            delete email.textBody;
        const response = await this.makeRequest({
            using: [
                'urn:ietf:params:jmap:core',
                'urn:ietf:params:jmap:mail',
                'urn:ietf:params:jmap:submission'
            ],
            methodCalls: [
                ['Email/set', {
                        accountId: this.accountId,
                        create: { 'draft': email }
                    }, '0'],
                ['EmailSubmission/set', {
                        accountId: this.accountId,
                        // C3: move the draft to Sent and clear the $draft keyword on success,
                        // instead of destroying it. This keeps the returned emailId addressable.
                        onSuccessUpdateEmail: {
                            '#sendIt': {
                                [`mailboxIds/${draftsMailbox.id}`]: null,
                                [`mailboxIds/${sentMailbox.id}`]: true,
                                'keywords/$draft': null,
                                'keywords/$seen': true
                            }
                        },
                        create: {
                            'sendIt': {
                                emailId: '#draft',
                                identityId,
                                envelope: {
                                    mailFrom: { email: this.email },
                                    rcptTo: [
                                        ...options.to.map(t => ({ email: t.email })),
                                        ...(options.cc || []).map(t => ({ email: t.email })),
                                        ...(options.bcc || []).map(t => ({ email: t.email }))
                                    ]
                                }
                            }
                        }
                    }, '1']
            ]
        });
        const createResult = this.extract(response, 0);
        const sendResult = this.extract(response, 1);
        const draftRecord = createResult.created?.draft;
        if (!draftRecord) {
            const reason = createResult.notCreated?.draft;
            throw new Error(`Failed to create draft${reason ? `: ${this.describeSetError(reason)}` : ''}`);
        }
        const sendRecord = sendResult.created?.sendIt;
        if (!sendRecord) {
            const reason = sendResult.notCreated?.sendIt;
            throw new Error(`Failed to send email${reason ? `: ${this.describeSetError(reason)}` : ''}`);
        }
        return { emailId: draftRecord.id, sentAt: sendRecord.sendAt };
    }
    async markAsRead(emailId, read = true) {
        const response = await this.makeRequest({
            using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'],
            methodCalls: [
                ['Email/set', {
                        accountId: this.accountId,
                        update: {
                            [emailId]: {
                                [`keywords/$seen`]: read
                            }
                        }
                    }, '0']
            ]
        });
        const result = this.extract(response);
        const failure = result.notUpdated?.[emailId];
        if (failure) {
            throw new Error(`Failed to mark email as ${read ? 'read' : 'unread'}: ${this.describeSetError(failure)}`);
        }
    }
    async moveEmail(emailId, targetMailboxId) {
        const response = await this.makeRequest({
            using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'],
            methodCalls: [
                ['Email/set', {
                        accountId: this.accountId,
                        update: {
                            [emailId]: {
                                mailboxIds: { [targetMailboxId]: true }
                            }
                        }
                    }, '0']
            ]
        });
        const result = this.extract(response);
        const failure = result.notUpdated?.[emailId];
        if (failure) {
            throw new Error(`Failed to move email: ${this.describeSetError(failure)}`);
        }
    }
    /**
     * Default behavior: move to Trash. With { permanent: true }, destroy the email — but only
     * if it is already in the Trash mailbox (refuses otherwise to prevent accidental data loss).
     */
    async deleteEmail(emailId, opts = {}) {
        const trash = await this.getMailboxByRole('trash');
        if (!trash)
            throw new Error('Trash mailbox not found');
        if (opts.permanent) {
            const email = await this.getEmail(emailId);
            if (!email)
                throw new Error(`Email ${emailId} not found`);
            if (!email.mailboxIds?.[trash.id]) {
                throw new Error(`Refusing to permanently delete email ${emailId}: it is not in the Trash mailbox. ` +
                    `Move it to Trash first (call delete_email without permanent), then call again with permanent: true.`);
            }
            await this.destroyEmail(emailId);
            return;
        }
        await this.moveEmail(emailId, trash.id);
    }
    async destroyEmail(emailId) {
        const response = await this.makeRequest({
            using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'],
            methodCalls: [
                ['Email/set', {
                        accountId: this.accountId,
                        destroy: [emailId]
                    }, '0']
            ]
        });
        const result = this.extract(response);
        const failure = result.notDestroyed?.[emailId];
        if (failure) {
            throw new Error(`Failed to destroy email: ${this.describeSetError(failure)}`);
        }
    }
    async searchEmails(query, limit) {
        return this.getEmails({
            filter: { text: query },
            limit: clampLimit(limit)
        });
    }
    async getPrimaryIdentity() {
        const response = await this.makeRequest({
            using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:submission'],
            methodCalls: [
                ['Identity/get', {
                        accountId: this.accountId,
                        ids: null
                    }, '0']
            ]
        });
        const result = this.extract(response);
        if (!result.list || result.list.length === 0) {
            throw new Error('No identities found');
        }
        return result.list[0].id;
    }
}
