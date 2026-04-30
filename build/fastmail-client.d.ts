export interface Email {
    id: string;
    blobId: string;
    threadId: string;
    mailboxIds: Record<string, boolean>;
    keywords: Record<string, boolean>;
    size: number;
    receivedAt: string;
    subject?: string;
    from?: Array<{
        email: string;
        name?: string;
    }>;
    to?: Array<{
        email: string;
        name?: string;
    }>;
    cc?: Array<{
        email: string;
        name?: string;
    }>;
    bcc?: Array<{
        email: string;
        name?: string;
    }>;
    replyTo?: Array<{
        email: string;
        name?: string;
    }>;
    sentAt?: string;
    hasAttachment: boolean;
    preview: string;
    messageId?: string[];
    references?: string[];
    bodyValues?: Record<string, {
        value: string;
        isEncodingProblem: boolean;
    }>;
    textBody?: Array<{
        partId: string;
        type: string;
    }>;
    htmlBody?: Array<{
        partId: string;
        type: string;
    }>;
    attachments?: Array<{
        partId: string;
        blobId: string;
        size: number;
        name?: string;
        type: string;
        disposition?: string;
    }>;
}
export interface Mailbox {
    id: string;
    name: string;
    parentId?: string;
    role?: string;
    sortOrder: number;
    totalEmails: number;
    unreadEmails: number;
    totalThreads: number;
    unreadThreads: number;
    myRights: {
        mayReadItems: boolean;
        mayAddItems: boolean;
        mayRemoveItems: boolean;
        maySetSeen: boolean;
        maySetKeywords: boolean;
        mayCreateChild: boolean;
        mayRename: boolean;
        mayDelete: boolean;
        maySubmit: boolean;
    };
    isSubscribed: boolean;
}
export interface ListEmailsOptions {
    mailboxId?: string;
    limit?: number;
    position?: number;
    filter?: {
        text?: string;
        from?: string;
        to?: string;
        subject?: string;
        after?: string;
        before?: string;
        hasAttachment?: boolean;
        isUnread?: boolean;
    };
}
export declare class FastmailClient {
    private email;
    private apiToken;
    private session;
    private accountId;
    private mailboxesCache;
    private readonly normalizedEmail;
    constructor(email: string, apiToken: string);
    get userEmail(): string;
    initialize(): Promise<void>;
    invalidateMailboxCache(): void;
    private makeRequest;
    private extract;
    private describeSetError;
    getMailboxes(): Promise<Mailbox[]>;
    getMailboxByRole(role: string): Promise<Mailbox | undefined>;
    getEmails(options?: ListEmailsOptions): Promise<{
        emails: Email[];
        total: number;
    }>;
    /**
     * Page through results until either maxEmails is reached or the server reports total exhausted.
     * Used by analytics to honor a true window rather than a single capped page.
     */
    getEmailsPaged(options: ListEmailsOptions & {
        maxEmails: number;
    }): Promise<{
        emails: Email[];
        total: number;
    }>;
    getEmail(emailId: string): Promise<Email | null>;
    private getEmailReplyHeaders;
    sendEmail(options: {
        to: Array<{
            email: string;
            name?: string;
        }>;
        cc?: Array<{
            email: string;
            name?: string;
        }>;
        bcc?: Array<{
            email: string;
            name?: string;
        }>;
        subject: string;
        textBody?: string;
        htmlBody?: string;
        attachments?: Array<{
            blobId: string;
            name: string;
            type: string;
        }>;
        /** JMAP id of the email being replied to. Server resolves Message-ID and References for proper threading. */
        inReplyToEmailId?: string;
        /** @deprecated use inReplyToEmailId — pre-1.2.0 callers passed a JMAP id here, which produced an invalid In-Reply-To header. Treated as inReplyToEmailId for back-compat. */
        inReplyTo?: string;
    }): Promise<{
        emailId: string;
        sentAt: string;
    }>;
    markAsRead(emailId: string, read?: boolean): Promise<void>;
    moveEmail(emailId: string, targetMailboxId: string): Promise<void>;
    /**
     * Default behavior: move to Trash. With { permanent: true }, destroy the email — but only
     * if it is already in the Trash mailbox (refuses otherwise to prevent accidental data loss).
     */
    deleteEmail(emailId: string, opts?: {
        permanent?: boolean;
    }): Promise<void>;
    private destroyEmail;
    searchEmails(query: string, limit?: number): Promise<{
        emails: Email[];
        total: number;
    }>;
    private getPrimaryIdentity;
}
