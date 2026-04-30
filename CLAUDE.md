# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run build       # Compile TypeScript -> ./build (clean output dir before re-running if you suspect stale files)
npm run watch       # Type-check + emit on change
npm run dev         # Build then run the server over stdio
npm run inspector   # Launch @modelcontextprotocol/inspector against build/index.js — primary debugging tool
```

There is no real test suite (`npm test` is a stub). `test-analytics.js` at the repo root is an ad-hoc script, not wired in.

The server requires `FASTMAIL_EMAIL` and `FASTMAIL_API_TOKEN` in `.env` (loaded by `dotenv` at startup; missing values cause `process.exit(1)`). The token must be a Fastmail **API token** (not an app password) with at least the `Mail` and `Submission` scopes. See `.env.example`.

## Architecture

Three source files, layered:

- [src/index.ts](src/index.ts) — MCP server entrypoint. Registers tools (`tools/list`, `tools/call`) and prompts (`prompts/list`, `prompts/get`) via Zod-validated handlers, runs over `StdioServerTransport`. All tool dispatch is one big `switch` in the `tools/call` handler. `ensureInitialized()` lazy-initializes the JMAP session on first tool call.
- [src/fastmail-client.ts](src/fastmail-client.ts) — Thin JMAP client. `initialize()` fetches `https://api.fastmail.com/jmap/session` and caches the `apiUrl` + the primary mail `accountId`. Every other method is a `makeRequest` against that `apiUrl` with a Bearer token.
- [src/email-analytics.ts](src/email-analytics.ts) — `EmailAnalyticsEngine` wraps `FastmailClient` and computes derived stats (volume, top senders, activity patterns, content analysis). Used by the `generate_email_*`, `get_email_volume_stats`, `get_top_senders`, `get_activity_patterns`, `generate_email_report` tools.

### JMAP patterns to know

- **Listing emails is two round trips.** `Email/query` returns IDs; `Email/get` then hydrates them. `getEmails()` does both in separate `makeRequest` calls — the JMAP API supports back-references in one batch but this code does not use them. Don't add per-email follow-up calls in a loop; batch via the existing two-step pattern instead.
- **`getEmails()` truncates bodies at 256 bytes** (`maxBodyValueBytes: 256`) for the listing path. `getEmail(id)` uses 100000 for full content. If you need previews + body in one shot, mirror `getEmail`'s settings.
- **Sending is one batched request with a back-reference.** `sendEmail()` issues `Email/set` (creating a draft tagged `'#draft'`) plus `EmailSubmission/set` (referencing `#draft`) in a single `methodCalls` array, with `onSuccessDestroyEmail: ['#sendIt']` so the draft is cleaned up after submission. Splitting these into two requests will break the reference and orphan a draft.
- **`mailboxIds` and `keywords` are dictionaries**, not arrays. Moving an email replaces the whole `mailboxIds` map; setting read state uses the patch syntax `keywords/$seen: true|false`.

### Stdio transport: stdout is the protocol channel

All logging in this codebase uses `console.error` (stderr) — never `console.log`. Anything written to stdout will corrupt the MCP framing and the client will disconnect. When adding diagnostics, keep them on stderr.

### Known reliability issue: reply threading

Sending with `inReplyTo` can silently fail (the tool returns success, but the reply doesn't materialize). [TROUBLESHOOTING.md](TROUBLESHOOTING.md) documents a verify-then-retry-without-`inReplyTo` pattern. If you touch `sendEmail`, don't regress this — and don't claim a fix without re-running the threading repro.

## Adding a new tool

1. Add the entry to the `tools` array returned by the `tools/list` handler in [src/index.ts](src/index.ts) (name, description, JSON-schema `inputSchema`).
2. Add a `case` in the `tools/call` handler. Wrap any new Fastmail interaction in `FastmailClient` rather than calling `makeRequest` directly from `index.ts`.
3. Return `{ content: [{ type: 'text', text: ... }] }`. For errors, return the same shape with `isError: true` instead of throwing — the surrounding try/catch already converts thrown errors to that shape, but explicit returns give better messages.
