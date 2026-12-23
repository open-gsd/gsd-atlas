---
phase: 04-resident-guide-hook-path-and-environment-profile
reviewed: 2026-12-23T04:22:10Z
depth: standard
files_reviewed: 95
files_reviewed_list:
  - .github/workflows/ci.yml
  - .github/workflows/release.yml
  - eslint.config.js
  - package.json
  - schemas/gsd-atlas-guide.schema.json
  - schemas/gsd-atlas-verdict.schema.json
  - scripts/hook-roundtrip.ts
  - scripts/probes/patch-server.ts
  - scripts/schema-build.ts
  - scripts/schema-lib.ts
  - scripts/test-helpers/fixture-repo.ts
  - scripts/test-helpers/hook-port.ts
  - scripts/test-helpers/host-elector.ts
  - scripts/test-helpers/mcp-process.ts
  - scripts/test-helpers/resident-host.ts
  - scripts/test-helpers/socket-request.ts
  - src/bin/cli-main.ts
  - src/bin/compose.ts
  - src/bin/gsd-atlas-host.ts
  - src/bin/gsd-atlas-mcp.ts
  - src/bin/gsd-atlas.ts
  - src/bin/hook-command.ts
  - src/bin/host-exit.ts
  - src/bin/host-lifetime.ts
  - src/bin/shutdown.ts
  - src/cli/index.ts
  - src/cli/init-files.ts
  - src/cli/init-hooks.ts
  - src/cli/init-port.ts
  - src/cli/init-skills.ts
  - src/cli/init-targets.ts
  - src/cli/init.ts
  - src/cli/profile.ts
  - src/cli/tool-commands.ts
  - src/command-runner/builtins.ts
  - src/command-runner/index.ts
  - src/command-runner/real.ts
  - src/fact-store/index.ts
  - src/fact-store/lease.ts
  - src/facts/degraded.ts
  - src/facts/request.ts
  - src/guide/ask.ts
  - src/guide/context.ts
  - src/guide/event-id.ts
  - src/guide/guide.ts
  - src/guide/index.ts
  - src/guide/ledger.ts
  - src/guide/schema.ts
  - src/guide/tell.ts
  - src/guide/tools.ts
  - src/guide/verdict.ts
  - src/hook-adapters/claude-code-output.ts
  - src/hook-adapters/claude-code.ts
  - src/hook-adapters/index.ts
  - src/host-client/index.ts
  - src/host-client/socket.ts
  - src/host-transport/defaults.ts
  - src/host-transport/election.ts
  - src/host-transport/hook-route.ts
  - src/host-transport/host-record.ts
  - src/host-transport/index.ts
  - src/host-transport/outage.ts
  - src/host-transport/paths.ts
  - src/host-transport/server.ts
  - src/host-transport/tokens.ts
  - src/host/allow.ts
  - src/host/config.ts
  - src/host/guide.ts
  - src/host/host.ts
  - src/host/index.ts
  - src/host/profile.ts
  - src/host/types.ts
  - src/lang/test-runner.ts
  - src/mcp-shim/server.ts
  - src/project-model/index.ts
  - src/project-model/install.ts
  - src/project-model/package-facts.ts
  - src/project-model/tsconfig.ts
  - src/project-model/types.ts
  - src/query/index.ts
  - src/query/status.ts
  - src/query/tools.ts
  - src/query/types.ts
  - src/rulebook/index.ts
  - src/rulebook/okf/frontmatter.ts
  - src/rulebook/profile/concept.ts
  - src/rulebook/profile/confirm.ts
  - src/rulebook/profile/propose.ts
  - src/rulebook/profile/semver.d.ts
  - src/rulebook/profile/status.ts
  - src/rulebook/profile/types.ts
  - src/tenant/create.ts
  - src/tenant/status-port.ts
  - src/tenant/types.ts
  - src/test-kit/git-repo.ts
findings:
  critical: 2
  warning: 4
  info: 4
  total: 10
  necessity: 0
status: issues_found
---

# Phase 4: Code Review Report

**Reviewed:** 2026-12-23T04:22:10Z
**Depth:** standard
**Files Reviewed:** 95
**Status:** issues_found

## Summary

Two findings should block shipping. The session ledger is keyed by the event id alone, so one repository can be answered with another repository's stored verdict (reproduced). The `atlas_tell` MCP tool publishes a schema with `oneOf` at the top level, which the Messages API is known to reject (the schema is confirmed; the effect on a live client is not).

The warnings concern failures that leave no trace (hook calls refused by the host), a wrong exit record when a busy host is drained (reproduced), a `tier` field that is always `grammar`, and a client request with no time limit.

What was run: two throwaway reproductions from the session scratchpad (ledger reuse, drain ordering), a `tools/list` call against the MCP entry with an isolated home, and `npm run schema:check` (current). No test file, build or full suite was run. Test files were used only as evidence. No necessity findings.

Items listed as already known in the review brief are not repeated, except where WR-04 is worse than stated. No structural findings were provided.

## Narrative Findings (AI reviewer)

## Critical Issues

### CR-01: A verdict is reused across repositories, sessions and event kinds that share an id

**File:** `src/host/guide.ts:351-362`, `src/guide/ledger.ts:61-63`, `src/guide/tell.ts:69-70`

**Issue:** BLOCKER. The ledger is one file per user, never expires, and looks a verdict up by `event.id` only. `id` is any non-empty string (`src/guide/schema.ts:63`), and MCP and CLI callers choose it. `atlas_tell` tells the agent that "an event id is decided once", not that the id must be unique on the whole machine, so ids such as `1` or `decision-1` are likely.

Reproduced with `createGuide` and `openLedger`:
1. A `decision` event with id `1` in `/repoA`, profile `confirmed`.
2. A `before_action` `push` with id `1` in `/repoB`, another session, profile `unconfirmed`.

The second call returned the first verdict: `profile.status: "confirmed"`, `advising_only: false`, and `degraded` with `not_built`. The agent is told that Atlas is not merely advising in a repository nobody confirmed. Once rules exist, a stored `proceed` would also answer an action that should be blocked. The same applies to `before_action` and `after_action` sharing one id. No test sends one id from two sessions or repositories.

**Fix:** Key the ledger on everything that identifies the event, not on the caller's string. Hook replays and the MCP and CLI parity test still match, because they send the same session and kind. Do this before any ledger ships, since `ledger.ts` says the key cannot change later without a migration.

```typescript
// src/guide/tell.ts
const key = JSON.stringify([
  event.session.worktree,
  event.session.surface,
  event.session.session_id,
  event.session.agent_id ?? null,
  event.kind,
  event.action ?? null,
  event.id,
]);
const known = deps.ledger.get(key); // and the same key for `meanwhile`, `put` and the read-back
```

### CR-02: `atlas_tell` publishes a top-level `oneOf` input schema

**File:** `src/guide/schema.ts:74-77`, `src/guide/tools.ts:68`, `src/mcp-shim/server.ts:64-73`

**Issue:** BLOCKER. `tools/list` returns `atlas_tell` with `inputSchema` equal to `{"type": "object", "$schema": ..., "oneOf": [two branches]}` and no top-level `properties`. The Messages API rejects a tool `input_schema` that has `oneOf`, `allOf` or `anyOf` at the top level. A client that passes MCP schemas through unchanged then gets an error on every request while this server is connected, or drops the tool.

Not confirmed in this review: how the current Claude Code, Codex, Cursor or Xcode agent handles this schema. No live client was tried, and the restriction comes from reviewer knowledge of the API, not from a source in the repository. `src/mcp-shim/mcp.test.ts:93-95` explicitly accepts the union, and the end-to-end tests use their own MCP client, so nothing would catch it. The other thirteen tools publish plain object schemas.

**Fix:** Register a flat object schema for the tool and let the host's Guide keep enforcing the "action required" rule, which it already does with `tellEventSchema`. Add a test that no published tool schema has a top-level `oneOf`, `anyOf` or `allOf`, and check the tool list once in a real client.

```typescript
// src/guide/schema.ts
export const tellToolInputSchema = z.strictObject({ ...eventFields, kind, action: z.enum(ACTIONS).optional() });
// src/guide/tools.ts, the atlas_tell entry
inputSchema: tellToolInputSchema,
```

## Warnings

### WR-01: Hook calls the host refuses leave no trace, and edits go unchecked

**File:** `src/host-transport/hook-route.ts:113-121,190`, `src/hook-adapters/claude-code.ts:183,219`, `src/bin/gsd-atlas-host.ts:107-109`

**Issue:** WARNING. A wrong token gets 401 and is not counted at all. `hook_token_unreadable` and `malformed` are counted, "for `status`", but the host entry never reads either counter. Only unit tests call `diagnostics()`.

A concrete path: the tokens live under the cache root, and `~/.claude/settings.json` holds a literal copy of the hook token. If the cache directory is cleared, the next host writes a new token (`src/host-transport/tokens.ts:46-52`). Every `PreToolUse` call then gets 401, which Claude Code treats as non-blocking. The `SessionStart` command hook uses the client token over the socket, so it still looks normal, and `status` says the hook port is listening. The same happens when `--rotate-hook-token` rotates and the settings write is then refused.

**Fix:** Count 401 replies, and put the rejected, unreadable-token and malformed counts into `GuideStatus` so `status` shows them with the advice to run `gsd-atlas init` again. Consider keeping the hook token outside the cache root.

### WR-02: Draining a host with a request in flight records the exit as `idle`

**File:** `src/bin/gsd-atlas-host.ts:137-146`, `src/host-transport/server.ts:224-230`, `src/bin/host-lifetime.ts:44-51`

**Issue:** WARNING. `drain` closes the server first, which removes the socket file, and calls `onDrain` only after the requests in flight finish. The lifetime watcher is still running, sees the socket gone at its next one-second check, and calls `end('idle')`. `createHostExit` keeps the first reason.

Reproduced with `serveHostSocket` and `watchHostLifetime` wired as the host does: the order of calls was `idle`, then `drain`.

The next host then treats it as a host that stopped by itself (`src/host-transport/host-record.ts:118-119`). If any `tell` had been served, it tells the next session that Atlas was unreachable and that edits were not checked, and `status` shows `idle`. `docs/reference/cli.md:288` says a drain adds no outage. This happens on an upgrade or an `init` port change while a `build` or other slow request is running.

**Fix:** Stop the watcher as soon as a drain starts.

```typescript
// server.ts, in drain(), before close()
options.onDraining?.();
// gsd-atlas-host.ts
onDraining: () => lifetime?.stop(),
```

Add a test that drains while a request is held open and asserts the recorded reason is `drain`.

### WR-03: `ask how` and `ask impact` always report `tier: "grammar"`

**File:** `src/guide/ask.ts:65-66`, `src/host/guide.ts:219-243`

**Issue:** WARNING. `ask` reports the back-end's envelope `tier` and falls back to `grammar`. No code tool sets an envelope `tier`: the only places that do are `src/guide/ask.ts` and the "name a symbol" reply in `src/host/guide.ts:249`. So an answer built from compiler-resolved references (`tier: 'precise'` per reference, `src/query/refs.ts:142,175`) is still labelled `grammar`. The field is meant to name the tier that produced the answer (ADR 31 decision 10, Proposed). Found by reading the source; not reproduced on a precise repository.

**Fix:** Have `code_context` and `code_impact` set the envelope `tier` from the facts they return, and have `together()` carry it for several symbols.

### WR-04: A request to the host has no time limit

**File:** `src/host-client/socket.ts:70-94,195-216`

**Issue:** WARNING. `post()` sets no timeout. If the host is stopped or its event loop is blocked, the hello times out after two seconds, the client goes on to send the request anyway, the connection waits in the backlog, and the CLI command or MCP tool call never returns. This is worse than the known item about the skipped build check: the call hangs rather than running unchecked. Only the hook command has its own bound.

**Fix:** A short fixed limit would break long builds. While a request is waiting, send a hello periodically and give up with `host_unreachable` after several failures in a row.

## Info

### IN-01: Every kind of request is sent again after a lost connection

**File:** `src/host-client/socket.ts:41-45,209-214`

**Issue:** The comment justifies the resend for `ask` and `tell`, but it also applies to `build`, `maintain`, `rate`, `diagnostics` changes and profile confirmation. A host that dies after writing a rating and before replying gets a second row from the retry.

**Fix:** After `ECONNRESET` or `EPIPE`, resend only `tell` and read-only kinds.

### IN-02: A newer client gives up while an older host finishes a long drain

**File:** `src/host-client/socket.ts:35-36,161`, `src/host-transport/election.ts:116-123`

**Issue:** The draining host keeps the lease until its requests finish. The client tries 600 times with 25 to 75 ms pauses, about 30 seconds, then returns `host_unreachable`. A `build` can run longer. Not reproduced.

**Fix:** Say in the error that the old host is still finishing, or keep waiting while the lease is held.

### IN-03: A damaged token file is never repaired

**File:** `src/host-transport/tokens.ts:45-52`

**Issue:** `ensureTokens` only checks that the file exists. An empty or truncated `client.token` makes every `readToken` return undefined, so each call ends in `host_unreachable` until someone deletes the file.

**Fix:** Write a new token when `readToken(file)` returns undefined.

### IN-04: An old host that lost its files can remove its successor's socket

**File:** `src/bin/gsd-atlas-host.ts:105-111`, `src/bin/host-lifetime.ts:44-51`

**Issue:** `server.close()` removes whatever is at the socket path. If the old host's files were deleted and a new host binds the same path before the old one's next check, closing the old one removes the new socket, and the new host then ends too. The window is about one second. The removal on close was seen in the WR-02 reproduction; the two-host case was not reproduced.

**Fix:** Before closing, compare the socket file's inode with the one recorded at startup, and leave a replaced socket in place.

---

_Reviewed: 2026-12-23T04:22:10Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
