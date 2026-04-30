#!/usr/bin/env node

/**
 * Integration smoke test against a live Fastmail account.
 *
 * Gated on FASTMAIL_TEST_LIVE=1. Without it, this script is a no-op (so it's safe to keep wired
 * up in `npm run smoke`). Requires FASTMAIL_EMAIL and FASTMAIL_API_TOKEN in .env.
 *
 * Covers:
 *   1. send/reply/threading — proves C3 (draft id stays valid post-send) and C4 (inReplyTo headers).
 *   2. analytics correctness — proves C1+C2+H7 (sent count > 0, inbox/sent split, userEmail injection).
 *   3. Bcc privacy — proves C6 (no Bcc header on the delivered message).
 *
 * NOT a CI test. It actually sends/receives mail and pollutes your inbox briefly. Cleanup tries
 * to move test messages to Trash; if it fails mid-run, search for "[fastmail-mcp-smoke]" and clean
 * up by hand.
 */

import dotenv from 'dotenv';
import { FastmailClient } from '../build/fastmail-client.js';
import { EmailAnalyticsEngine } from '../build/email-analytics.js';

dotenv.config();

const TAG = '[fastmail-mcp-smoke]';
const POLL_INTERVAL_MS = 2_000;
const POLL_TIMEOUT_MS = 60_000;

if (process.env.FASTMAIL_TEST_LIVE !== '1') {
  console.error('FASTMAIL_TEST_LIVE != 1 — skipping live integration smoke test.');
  console.error('Set FASTMAIL_TEST_LIVE=1 to run against a live Fastmail account.');
  process.exit(0);
}

const email = process.env.FASTMAIL_EMAIL;
const apiToken = process.env.FASTMAIL_API_TOKEN;
if (!email || !apiToken) {
  console.error(`${TAG} Missing FASTMAIL_EMAIL / FASTMAIL_API_TOKEN`);
  process.exit(1);
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function pollFor(predicate, label) {
  const start = Date.now();
  while (Date.now() - start < POLL_TIMEOUT_MS) {
    const result = await predicate();
    if (result) return result;
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error(`${TAG} timed out waiting for: ${label}`);
}

const failures = [];
function check(label, condition, detail) {
  if (condition) {
    console.error(`PASS  ${label}`);
  } else {
    console.error(`FAIL  ${label}${detail ? `\n      ${detail}` : ''}`);
    failures.push(label);
  }
}

async function findInInboxBySubject(fastmail, inboxId, subject) {
  const { emails } = await fastmail.getEmails({
    mailboxId: inboxId,
    limit: 20,
    filter: { subject }
  });
  return emails.find(e => e.subject === subject) ?? null;
}

async function trashSafely(fastmail, ids) {
  for (const id of ids) {
    if (!id) continue;
    try {
      await fastmail.deleteEmail(id);
    } catch (err) {
      console.error(`${TAG} cleanup: failed to trash ${id}: ${err.message}`);
    }
  }
}

async function main() {
  const fastmail = new FastmailClient(email, apiToken);
  await fastmail.initialize();
  console.error(`${TAG} initialized for ${fastmail.userEmail}`);

  const inbox = await fastmail.getMailboxByRole('inbox');
  if (!inbox) throw new Error('Inbox mailbox not found');

  const ts = Date.now();
  const subjectA = `${TAG} primary ${ts}`;
  const subjectB = `${TAG} re primary ${ts}`;
  const subjectBcc = `${TAG} bcc ${ts}`;

  const trashable = [];

  try {
    // ── 1. Send/reply/threading ────────────────────────────────────────────
    console.error(`\n${TAG} test 1: send / reply / threading`);
    const sent1 = await fastmail.sendEmail({
      to: [{ email }],
      subject: subjectA,
      textBody: `${TAG} body of original message`
    });
    trashable.push(sent1.emailId);

    check(
      'C3: emailId from sendEmail resolves after send (draft moved to Sent, not destroyed)',
      Boolean(await fastmail.getEmail(sent1.emailId)),
      `emailId=${sent1.emailId}`
    );

    const inboxArrival1 = await pollFor(
      () => findInInboxBySubject(fastmail, inbox.id, subjectA),
      `original message arrives in inbox (${subjectA})`
    );

    const sent2 = await fastmail.sendEmail({
      to: [{ email }],
      subject: subjectB,
      textBody: `${TAG} body of reply`,
      inReplyToEmailId: inboxArrival1.id
    });
    trashable.push(sent2.emailId);

    const inboxArrival2 = await pollFor(
      () => findInInboxBySubject(fastmail, inbox.id, subjectB),
      `reply arrives in inbox (${subjectB})`
    );
    trashable.push(inboxArrival1.id, inboxArrival2.id);

    check(
      'C4: reply shares threadId with original (RFC822 In-Reply-To/References resolved correctly)',
      inboxArrival1.threadId === inboxArrival2.threadId,
      `original.threadId=${inboxArrival1.threadId}, reply.threadId=${inboxArrival2.threadId}`
    );

    // ── 2. Analytics correctness ──────────────────────────────────────────
    console.error(`\n${TAG} test 2: analytics correctness`);
    const analytics = new EmailAnalyticsEngine(fastmail);
    // Wait briefly so receivedAt timestamps fall inside the 1-day window.
    await sleep(1_000);
    const stats = await analytics.getVolumeAnalytics(1);
    check(
      'C1+C2+H7: analytics sentEmails > 0 (from[0] used; sent mailbox queried separately; userEmail from client)',
      stats.sentEmails >= 2,
      `volume=${JSON.stringify(stats)}`
    );

    // ── 3. Bcc privacy ────────────────────────────────────────────────────
    console.error(`\n${TAG} test 3: Bcc privacy`);
    const sent3 = await fastmail.sendEmail({
      to: [{ email }],
      bcc: [{ email }],
      subject: subjectBcc,
      textBody: `${TAG} body for Bcc check`
    });
    trashable.push(sent3.emailId);

    const inboxBcc = await pollFor(
      () => findInInboxBySubject(fastmail, inbox.id, subjectBcc),
      `Bcc message arrives in inbox (${subjectBcc})`
    );
    trashable.push(inboxBcc.id);

    const fullDelivered = await fastmail.getEmail(inboxBcc.id);
    const bccHeader = fullDelivered?.bcc;
    check(
      'C6: delivered message has no Bcc header (Bcc only in SMTP envelope)',
      !bccHeader || bccHeader.length === 0,
      `delivered.bcc=${JSON.stringify(bccHeader)}`
    );
  } finally {
    console.error(`\n${TAG} cleanup: trashing ${trashable.length} test message(s)`);
    await trashSafely(fastmail, trashable);
  }

  console.error('');
  if (failures.length === 0) {
    console.error(`${TAG} all checks passed`);
    process.exit(0);
  } else {
    console.error(`${TAG} ${failures.length} check(s) failed:`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
}

main().catch(err => {
  console.error(`${TAG} fatal:`, err);
  process.exit(1);
});
