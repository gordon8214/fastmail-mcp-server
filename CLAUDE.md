# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run build       # Compile TypeScript -> ./build (clean output dir before re-running if you suspect stale files)
npm run watch       # Type-check + emit on change
npm run dev         # Build then run the server over stdio
npm run inspector   # Launch @modelcontextprotocol/inspector against build/index.js — primary debugging tool
npm run smoke       # Live integration smoke test (no-op unless FASTMAIL_TEST_LIVE=1; actually sends/receives mail)
```

There is no automated test suite (`npm test` is still a stub). The closest thing is `scripts/integration-smoke.mjs` — a manual reproduction harness gated on `FASTMAIL_TEST_LIVE=1` that runs against a live account and verifies the send/reply/threading flow, analytics correctness, and Bcc privacy. Use it before tagging a release. It pollutes the inbox briefly (cleanup tries to trash test messages tagged `[fastmail-mcp-smoke]`).

The server requires `FASTMAIL_EMAIL` and `FASTMAIL_API_TOKEN` in `.env` (loaded by `dotenv` at startup; missing values cause `process.exit(1)`). The token must be a Fastmail **API token** (not an app password) with at least the `Mail` and `Submission` scopes. See `.env.example`.

## Architecture

Four source files, layered:

- [src/index.ts](src/index.ts) — MCP server entrypoint. Registers tools (`tools/list`, `tools/call`) and prompts (`prompts/list`, `prompts/get`) using the SDK's pre-built request schemas (`CallToolRequestSchema`, etc. — do **not** roll your own Zod request schemas; the SDK relies on these for response-type matching). Runs over `StdioServerTransport`. `ensureInitialized()` lazy-initializes the JMAP session on first tool call. Reports its own `version` by reading `package.json` at runtime via `import.meta.url` so the four-place version bump only needs to update the JSON files.
- [src/tools.ts](src/tools.ts) — Tool registry. Each tool is a `ToolDefinition` with `{ name, description, inputSchema (JSON Schema for the SDK), argsSchema (Zod for validation), handler }`. `dispatchTool()` validates `args` against the Zod schema, then calls the handler with a `{ fastmail, analytics }` context. Handlers wrap user-supplied email content under an `untrusted_content` field with an `_note` reminding the LLM not to follow instructions found there.
- [src/fastmail-client.ts](src/fastmail-client.ts) — Thin JMAP client. `initialize()` fetches `https://api.fastmail.com/jmap/session` and caches the `apiUrl` + the primary mail `accountId`. Every other method is a `makeRequest` against that `apiUrl` with a Bearer token. Mailbox list is cached for 5 minutes; `invalidateMailboxCache()` flushes it. All `fetch` calls have a 30-second `AbortSignal.timeout`. JMAP error envelopes (`['error', {type, description}, ...]`) are surfaced via the `extract<T>()` helper. `Email/set` failures are surfaced via per-id `notUpdated`/`notDestroyed` checks rather than silently passing.
- [src/email-analytics.ts](src/email-analytics.ts) — `EmailAnalyticsEngine` wraps `FastmailClient` and computes derived stats. Captures `userEmail` from the client at construction (do not reach into `process.env` here). Queries Inbox and Sent separately and dedupes by id; uses the client's `getEmailsPaged()` to honor the requested window beyond a single page.

### JMAP patterns to know

- **Listing emails is two round trips.** `Email/query` returns IDs; `Email/get` then hydrates them. `getEmails()` does both in separate `makeRequest` calls — the JMAP API supports back-references in one batch but this code does not use them. Don't add per-email follow-up calls in a loop; batch via the existing two-step pattern instead.
- **`getEmails()` truncates bodies at 256 bytes** (`maxBodyValueBytes: 256`) for the listing path. `getEmail(id)` uses 100000 for full content. If you need previews + body in one shot, mirror `getEmail`'s settings.
- **`getEmailsPaged()` paginates** by following `position += emails.length` until either the server's `total` is reached or the caller's `maxEmails` budget is spent. Each page caps at `MAX_PAGE_SIZE` (200). Use this for analytics over a window that may exceed one page; use `getEmails` for a single bounded list.
- **Sending is one batched request with a back-reference.** `sendEmail()` issues `Email/set` (creating a draft tagged `'#draft'`) plus `EmailSubmission/set` (referencing `#draft`) in a single `methodCalls` array. Use `onSuccessUpdateEmail` (NOT `onSuccessDestroyEmail`) to move the draft into Sent and clear `keywords/$draft` on send so the returned `emailId` remains addressable. Splitting these into two requests will break the reference and orphan a draft.
- **Replies need RFC822 headers, not JMAP ids.** `Email.inReplyTo` and `Email.references` are arrays of RFC822 Message-IDs, not JMAP ids. The public `sendEmail` API takes `inReplyToEmailId` (a JMAP id), then internally fetches that email's `messageId` + `references` properties and sets the headers. The pre-1.2.0 `inReplyTo` parameter (which incorrectly took a JMAP id) is still accepted as a deprecated alias for one release.
- **Bcc never goes on the JMAP `Email` object.** Setting `email.bcc` causes Fastmail to ship a `Bcc:` header to all recipients. Bcc addresses must appear only in `EmailSubmission.envelope.rcptTo`. The Sent copy will lose the Bcc list — accepted tradeoff that matches Gmail/web Fastmail behavior.
- **`mailboxIds` and `keywords` are dictionaries**, not arrays. Moving an email replaces the whole `mailboxIds` map; setting read state uses the patch syntax `keywords/$seen: true|false`.
- **`Email/set` reports per-id failures.** Always check `result.notUpdated[id]` / `result.notDestroyed[id]` — JMAP returns success-shaped envelopes with per-id error reasons rather than throwing. Use the `extract<T>()` helper plus the `notUpdated`/`notDestroyed` pattern that `markAsRead`/`moveEmail`/`destroyEmail` already use.
- **`delete_email` defaults to Trash.** The `deleteEmail(id, { permanent: true })` path destroys the email but only if it's already in Trash; otherwise it refuses. Don't change this without a strong reason — LLM data-loss is the failure mode.

### Stdio transport: stdout is the protocol channel

All logging in this codebase uses `console.error` (stderr) — never `console.log`. Anything written to stdout will corrupt the MCP framing and the client will disconnect. When adding diagnostics, keep them on stderr.

### Plugin layout

This repo also ships as a Claude Code plugin (and single-plugin marketplace). The plugin contract:

- `.claude-plugin/plugin.json` — manifest with `userConfig` for `fastmail_email` + `fastmail_api_token` (sensitive).
- `.claude-plugin/marketplace.json` — lets users `/plugin marketplace add` this repo directly.
- `.mcp.json` — defines the `fastmail` server as `node ${CLAUDE_PLUGIN_ROOT}/build/index.js`, mapping `${user_config.*}` into `FASTMAIL_EMAIL` / `FASTMAIL_API_TOKEN`. The existing `process.env` reads in [src/index.ts](src/index.ts) pick these up unchanged — `dotenv.config()` silently no-ops when there's no `.env` in CWD.
- `build/` is **committed** so users don't have to `npm install`. Don't put `build/` back in `.gitignore`. `tsconfig.json` has `sourceMap`/`declarationMap` off so the committed output stays minimal — leave them off.

### MCP Bundle (`.mcpb`) layout

Parallel to the Claude Code plugin, this repo also produces an **MCP Bundle** that installs into the Claude desktop app (claude.ai for macOS/Windows). The bundle contract:

- [manifest.json](manifest.json) (repo root) — `manifest_version: "0.3"`. Declares the same `fastmail_email` + `fastmail_api_token` user_config as the plugin. Uses the manifest substitution token `${__dirname}` (the MCP Bundle equivalent of `${CLAUDE_PLUGIN_ROOT}` — at runtime it resolves to the absolute path of the extracted bundle root, NOT Node's `__dirname`) and the same `${user_config.*}` env substitution into `FASTMAIL_EMAIL` / `FASTMAIL_API_TOKEN`.
- [scripts/pack-mcpb.mjs](scripts/pack-mcpb.mjs) — Node script that does staging + pack in one shot. Cross-platform; no shell-quoting traps with `$npm_package_version`. Also prunes `*.test.js`, `zod/src/`, and stray `.package-lock.json` from the bundled `node_modules/` to shrink the artifact.
- `dist-mcpb/` — staging directory built by `scripts/pack-mcpb.mjs`. Holds a copy of `build/`, `manifest.json`, `package.json`, and a fresh pruned `node_modules/`. Gitignored.
- `fastmail-mcp-<version>.mcpb` — the distributable, produced by `npm run pack:mcpb` (which runs `tsc` then `node scripts/pack-mcpb.mjs`, which in turn calls `npx @anthropic-ai/mcpb pack`). A zip archive bundling everything in `dist-mcpb/`. Gitignored; publish as a GitHub release asset rather than committing.

The bundle ships its own `node_modules/` because the desktop-app runtime is not expected to run `npm install` for the user. Same `process.env` reads in [src/index.ts](src/index.ts) pick the values up unchanged.

**Releasing a new version**: bump `version` in **all four** of `package.json`, `.claude-plugin/plugin.json`, the `plugins[].version` in `.claude-plugin/marketplace.json`, and `manifest.json`. Then run `npm run verify-build` — it rebuilds `build/` and fails if the result diverges from what's committed. Commit any resulting `build/` changes before tagging. Finally run `npm run pack:mcpb` to produce the desktop-extension artifact for the GitHub release.

**Fallback if `${user_config.*}` doesn't resolve**: the documented format above is what `code.claude.com/docs/en/plugins-reference.md` describes, but if a particular Claude Code build doesn't surface install-time prompts, the user has to fall back to the standalone server (run `node build/index.js` with `FASTMAIL_EMAIL` and `FASTMAIL_API_TOKEN` in a `.env` file). Don't rely on shell env vars overriding `${user_config.*}` in `.mcp.json` — empty user_config substitutes to empty string and shadows the shell env.

### Reply threading: fixed in 1.2.0, watch for regressions

Pre-1.2.0 `sendEmail` had stacked bugs (the draft was destroyed on send so the returned id was invalid; the `inReplyTo` parameter was misused as if it were an RFC822 header value when it was actually a JMAP id). Both are fixed. [TROUBLESHOOTING.md](TROUBLESHOOTING.md) documents the history and the current contract. **If you touch `sendEmail`, run `FASTMAIL_TEST_LIVE=1 npm run smoke` against a live Fastmail account** — the smoke script exercises send/reply/threading, analytics, and Bcc privacy. A passing build is necessary but not sufficient.

## Adding a new tool

1. Add a new `ToolDefinition` to the `TOOLS` array in [src/tools.ts](src/tools.ts). Provide:
   - `name`, `description` (append the `UNTRUSTED_NOTE` constant if the tool surfaces email content),
   - `inputSchema` — JSON Schema for `tools/list` (the SDK shows this to LLMs),
   - `argsSchema` — Zod schema with the same shape, validates `args` at dispatch time,
   - `handler(args, ctx)` — receives parsed args and `{ fastmail, analytics }`, returns `{ content: [{ type: 'text', text }], isError? }`.
2. Wrap any new Fastmail interaction inside `FastmailClient` — don't call `makeRequest` directly from a handler.
3. For tools that return user-supplied content (subjects, bodies, sender names), wrap that content in an `untrusted_content` field rather than mixing it with trusted ids/timestamps. Use the `formatEmailListItem` / `formatFullEmail` helpers as reference.
4. Surface `notUpdated`/`notDestroyed`/`notCreated` errors from any `Email/set` calls — never silently treat them as success.
5. Return errors via `{ content: [{ type: 'text', text }], isError: true }` rather than throwing where possible; `dispatchTool` will convert thrown errors but explicit messages read better.
