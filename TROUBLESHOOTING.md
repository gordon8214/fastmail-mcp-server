# Troubleshooting

## Reply threading

**Status:** fixed in 1.2.0.

### History

Earlier versions of this server had two stacked bugs in `send_email` when used to reply:

1. The submission used `onSuccessDestroyEmail` to clean up the draft on send, but the tool returned the draft id — so any post-send `get_email(result.emailId)` would 404 even when the send succeeded.
2. The `inReplyTo` parameter took a JMAP email id and assigned it to JMAP's `Email.inReplyTo` field, but that field expects an RFC822 `Message-ID[]` header — so the In-Reply-To header was never valid and threading clients couldn't link replies.

A "verify-then-retry-without-`inReplyTo`" workaround was documented here, but it interpreted every successful send as a failure (because of bug #1) and retried — producing duplicate, untreaded copies. **Do not use that pattern.** It is wrong on a fixed server and silently turns successes into duplicates.

### Current behavior

- `send_email` returns an `emailId` that resolves via `get_email` after the send completes (the draft is moved to Sent, not destroyed).
- For replies, pass `inReplyToEmailId` (the JMAP id of the parent message). The server fetches the parent's Message-ID and References and writes the correct RFC822 headers so threading works in any IMAP/JMAP client.
- The deprecated `inReplyTo` parameter still accepts a JMAP id (treated as `inReplyToEmailId`) so existing callers don't break.

### Verifying threading on your account

Run the integration smoke test against a live account:

```bash
FASTMAIL_TEST_LIVE=1 npm run smoke
```

It sends a primary message, replies to it, and checks that both messages share the same `threadId`. It also verifies that `delete_email` (default Trash semantics) cleans up after itself, that analytics counts sent mail correctly, and that Bcc recipients do not appear in delivered headers.

## Other tips

- **Stdio transport**: every log line in this codebase goes to stderr (`console.error`). Anything written to stdout corrupts the MCP framing and the host disconnects.
- **API token vs. app password**: the `FASTMAIL_API_TOKEN` must be a Fastmail **API token** (https://www.fastmail.com/settings/security/tokens) with at least the Mail and Submission scopes. App passwords don't work with JMAP.
- **`delete_email` is now non-destructive by default**: it moves the email to Trash. Pass `permanent: true` to destroy — and only when the email is already in Trash (otherwise the tool refuses, to prevent accidental data loss).
- **`Bcc` no longer leaks into headers**: Bcc recipients are delivered via SMTP envelope only. The Sent copy and the delivered message both lack the `Bcc:` header; this matches Gmail/web Fastmail behavior.

## Reporting issues

- GitHub Issues: bugs and feature requests
- Discussions: questions and community support
- Include version (`pkg.version`), Node.js version, OS, sanitized configuration, repro steps, expected vs. actual behavior, and stderr logs
