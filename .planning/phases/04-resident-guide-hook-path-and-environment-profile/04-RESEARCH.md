# Phase 4: Resident Guide, Hook Path and Environment Profile - Research

**Researched:** 2026-12-21
**Domain:** Local resident host process (Unix socket and loopback HTTP), Claude Code HTTP hooks, a stdio MCP shim that forwards to the host, the Guide's `ask`/`tell` surface, an environment profile proposed from TypeScript project files and confirmed by a person as an OKF concept, and retiring the old evaluation gates from CI
**Confidence:** MEDIUM-HIGH (HIGH for the alpha code, Claude Code hook semantics and package versions read today; MEDIUM for host election and token delivery designs; LOW where marked `[ASSUMED]`)

Atlas is alpha. `docs/PRD.md` and every ADR are Proposed; nothing here makes any of them Accepted. "Team direction" means the Open GSD team's interview answers in PRD section 14.1. Success is never time-bound: nothing below is a target date, a duration or an estimate.

<user_constraints>
## User Constraints (from CONTEXT.md)

*Update 2026-12-22: 04-CONTEXT.md now exists and its decisions are locked for this phase. The paragraph below describes the state when this research was written.*

No CONTEXT.md exists: discuss-phase has not run for Phase 4, so there are no locked user decisions for this phase beyond the team direction below. Every choice a discuss-phase would normally settle is listed under **Open Questions** as a question for the Open GSD team, with a recommended default. The planner treats those defaults as proposals, not rulings.

### Team direction that binds this phase (PRD 14.1 and the brief)
- Enforcement is "block and redirect to appropriate path, always. does not differ" (answer 7): no modes per surface (ADR 31 d7).
- When Atlas is unreachable, hooks fail open; the git pre-commit hook and CI are the backstop (ADR 31 d8, the Open GSD team, 2026-12-21).
- Until a person confirms the environment profile, every finding only advises (ADR 32 d6, the Open GSD team, 2026-12-21).
- A person approves Atlas's own changes by default (PRD 3.7).
- OKF is the documentation engine and central: the profile is an OKF concept in the repository (PRD 3.2, 4.1).
- Never ship a corpus (answer 11). Network access is allowed (PRD 3.5).
- Atlas, gsd-core and Warden meet at published interfaces only; nothing pins one to a version of another (PRD 3.4).
- The retired registered evaluation, its gates and corpora are not success gates (PRD 13); no new gate until the team agrees what it tests.
- The private Apple validation app's code and results never enter the repository (not touched by this phase).
- Upstream telemetry stays off by default (not touched by this phase: no upstream is added).

### Claude's Discretion
None recorded (no CONTEXT.md).

### Deferred Ideas (OUT OF SCOPE for Phase 4, per ROADMAP mapping)
- The first real block and redirect, the Rulebook's `judge`, Node/TypeScript SDK facts, the diff check, pre-commit and CI `tell` checks, the Codex forwarder and the persisted escalation counters' use (Phase 5).
- The general long-lived `start(spec)` for upstream children such as codegraph (FOUND-05, Phase 6). See Open Question 5 for the narrow piece Phase 4 needs.
- Code Map routing, Memory, grilling, Apple profiles (Phases 6 to 10).
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description (short) | Research Support |
|----|---------------------|------------------|
| FOUND-01 | Retired evaluation out of CI and required checks; no workflow fetches a corpus | §Retiring the gates: exact lines in `ci.yml`, `nightly.yml`, `package.json`, and `scripts/ci-config.test.ts` that asserts the gates exist (must be inverted); required checks live in GitHub settings (human action) |
| FOUND-02 | One resident host per user, local socket, token file, lock election; second start joins | §Pattern 1 (election via the alpha's SQLite `BEGIN EXCLUSIVE` lease), §Pattern 2 (socket and token), Pitfalls 1 to 4 |
| FOUND-03 | HTTP route for hooks; no Node process per hook call | §Pattern 3; Claude Code `http` hook semantics VERIFIED; measured Node start cost vs loopback round trip |
| FOUND-04 | `gsd-atlas-mcp` over stdio forwards to the host, starts it when absent, survives a host restart between two calls | §Pattern 4: swap the `HostClient` seam for a socket client with one reconnect-and-retry; `ask` is read-only and `tell` idempotent, so a retry is safe |
| FOUND-07 | PRD §11 verdict per alpha part touched, with evidence | §Alpha verdicts table (proposed verdicts with evidence for each part this phase touches) |
| PROF-01 | Propose a TS profile from `engines`, `tsconfig` `target`/`lib`, `.nvmrc`, installed `typescript` and `@types/node`, evidence per field | §Pattern 6; `project-model` already reads tsconfig chains and the installed `typescript` but not `target`, `lib`, `engines`, `.nvmrc` or `@types/node`; gsd-core's real values recorded |
| PROF-03 | Person confirms (as proposed or edited) via CLI; agent confirmation refused `not_permitted` | §Pattern 7: reuse the alpha's `allow` confirmation (TTY, preview hash, `cli` origin), with origin moved from the Host to each request |
| PROF-04 | Confirmed profile is an OKF concept in the repository, reviewable in a PR | §Pattern 6 and the OKF v0.3 notes; example concept |
| PROF-05 | Until confirmed: every verdict, SessionStart context and `status` say "unconfirmed, advising only" | §Pattern 5 (SessionStart as a command hook) and §Verdict shape |
| PROF-07 | Input change shows a proposed difference; confirmed profile keeps applying | §Pattern 6: proposal computed on demand, never written until confirmed; difference against the confirmed concept |
| GUIDE-01 | One MCP tool per intent from one published schema; CLI returns identical JSON | §Pattern 8: the alpha already generates CLI and MCP from one table (`query/tools.ts`) |
| GUIDE-02 | `ask` answers carry citations, tier, watermark, `degraded`, budget and cursor, fenced text | Alpha envelope (`src/facts/request.ts`, `src/query/envelope.ts`) already carries all but `tier` |
| GUIDE-03 | `ask` writes nothing durable | §Pattern 8; consulted mark kept in the session ledger only |
| GUIDE-04 | `tell` event kinds, idempotent by event id, typed verdicts | §Verdict shape; event id from Claude Code `session_id` + `tool_use_id` + event name |
| GUIDE-07 | No facts, no block: `proceed` with reason in `degraded` | Phase 4 has no judged rules, so every verdict is `proceed` with a `degraded` reason |
| GUIDE-11 | Same verdict on every surface | One `tell` path in the host; adapters only translate |
| GUIDE-12 | Fail open; outage shown in next SessionStart and `status`; adapter fixtures (malformed output, timeout, Atlas down); short timeout; valid JSON or nothing | §Pattern 5 and Pitfall 5: an `http` SessionStart hook cannot report an outage, because a connection failure adds nothing to context |
| GUIDE-14 | SessionStart and before-compaction context: profile status, open findings, open checklist items | §Pattern 5; PreCompact plain output feeds the compaction summary |
| GUIDE-15 | Skills rewritten around ask-then-follow, process only | §Skills; current `skills/gsd-atlas/SKILL.md` teaches the seven lookup tools |
| GUIDE-16 | Verdict schema published in the repo; cold and warm hook round trip measured and reported, not a gate | §Pattern 9: the alpha's zod-to-JSON-Schema pipeline (`schema:build`/`schema:check`) |
| INTG-06 | One CLI command installs MCP server, hooks and skills per detected host at user scope, never into repository configuration | §Pattern 10: extend `gsd-atlas init`; hooks go in `~/.claude/settings.json`, which gsd-core also writes |
</phase_requirements>

<research_summary>
## Summary

Phase 4 builds the thing every later phase depends on and that v0.1 never built: a resident Atlas host per user. Today each `gsd-atlas-mcp` process composes its own Host in-process on the first tool call (`src/bin/gsd-atlas-mcp.ts`), and the `HostClient` seam was written for this phase ("The transport changes in Phase 4; the request and envelope shapes do not", `src/host-client/in-process.ts`). The recommended shape is small: the host listens on a Unix socket for its own clients (shim and CLI, HTTP/1.1 over the socket with `node:http`) and on a loopback TCP port for Claude Code `http` hooks, both behind a token; election reuses the alpha's own SQLite `BEGIN EXCLUSIVE` lease pattern, which the operating system releases when the holder dies, so there is no stale-lock logic. The stdio shim keeps its MCP server and stdout guard and only swaps its `HostClient` for a socket client with one reconnect-and-retry, which is safe because `ask` writes nothing durable and `tell` is idempotent by event id.

Claude Code's `http` hook type is the right hot path and its failure semantics are already what the team chose: a connection failure, a non-2xx status, an invalid body and a timeout are all non-blocking unless `onFailure: "block"` is set (VERIFIED, code.claude.com hooks reference, 2026-12-21). A bare `node -e 0` costs about 21 to 27 ms on the research machine while a loopback keep-alive POST costs well under 2 ms at p99 (measured today), so a process per hook call alone exceeds ADR 31's 20 ms target. Two findings change the plan: (1) an `http` SessionStart hook cannot tell the agent that Atlas is down, because a failed connection adds nothing to context, so SessionStart must be a `command` hook (one process per session is acceptable) that also starts the host; (2) gsd-core's capability hook projection writes only `type: "command"` hooks whose scripts are confined to the capability bundle, so Atlas's `http` hook cannot ship through gsd-core and must be installed by `gsd-atlas init` at user scope.

The environment profile builds on `project-model`, which already reads tsconfig `extends` chains and the installed `typescript` package as data, but does not read `target`, `lib`, `engines`, `.nvmrc` or `@types/node`. On gsd-core today those inputs disagree with each other (`engines.node` `>=24.0.0`, `.nvmrc` `24`, `@types/node` `^22.19.19`, `typescript` `^6.0.3`, `target` `ES2022`, `lib` `["ES2022", "ES2025.RegExp"]`, no `node_modules` in a fresh clone), which is exactly the case the evidence display must handle. Confirmation reuses the alpha's `allow` pattern (interactive terminal, preview hash, `cli` origin), but origin must move from a Host-wide option to a per-request attribute once one host serves both agents and people. CI still runs the retired gates, and `scripts/ci-config.test.ts` asserts that they exist, so FOUND-01 must invert those tests too; the GitHub required-check list cannot be read from here and needs a repository admin.

**Primary recommendation:** Build the resident host as a transport around the existing Host (socket for clients, loopback HTTP for hooks, SQLite lease for election, token file), keep every surface on the alpha's one-table generation pattern, put the profile and its `apply`-style confirmation in a new `rulebook/` module, install Claude Code hooks and skills from `gsd-atlas init` at user scope, make SessionStart a command hook, and retire the gates from CI with the CI-shape tests inverted.
</research_summary>

## Architectural Responsibility Map

Atlas is a local developer tool, so the standard web tiers map as follows: "API / Backend" is the resident host process, "Client" is the per-agent adapters (stdio shim, CLI, hook entries in the agent host), "Storage" is the repository working tree (OKF files) plus the user's cache and state directories.

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Host election, socket, token, idle exit | Backend (resident host) | Storage (user cache dir) | One process per user and major version owns tenants (ADR 16 d1) |
| Hook HTTP route and Claude Code payload mapping | Backend (host transport) | Client (settings entry) | No process per call; the agent host POSTs straight to the host |
| SessionStart context and outage report | Client (command hook process) | Backend | Only a process outside the host can report that the host is down |
| `ask` / `tell`, verdict typing, session ledger | Backend (Guide module) | — | Single entry for every surface (ADR 31 d1, d7) |
| MCP tool surface | Client (stdio shim) | Backend | Shim stays thin; schema shared with the CLI |
| Profile proposal | Backend (Rulebook profile) | Storage (repo files read as data) | Profile exists only to scope rules (ADR 30 d3) |
| Profile confirmation (person only) | Client (CLI, terminal) | Backend (`apply`-style writer) | Person check happens where the person is; the host enforces origin |
| Profile storage | Storage (OKF concept in repo) | — | Reviewable in a pull request (PRD 4.1) |
| Verdict schema publication | Storage (`schemas/` in repo) | — | Interface for gsd-core and Warden, never a version pin |
| Install of MCP, hooks, skills | Client (CLI `init`) | Storage (user-scope agent config) | Never repository configuration (INTG-06) |
| CI gate retirement | CI configuration | GitHub settings (human) | Required checks are not in git |

<standard_stack>
## Standard Stack

No new framework is needed. Phase 4 is built from Node built-ins, the alpha's own modules, and two small libraries the milestone research already chose for the Rulebook.

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| `node:http` (server and client, `socketPath`) | Node >=24.16.0 (repo floor) | Client transport over the Unix socket; hook route on loopback TCP | Zero dependencies; Unix socket HTTP works with keep-alive `[VERIFIED: probe 2026-12-21, Node 22.24.0 on Linux: socket p50 0.12 ms, p99 1.67 ms; TCP loopback p50 0.08 ms, p99 0.48 ms, 200 requests each]` |
| `node:crypto` (`randomBytes`, `timingSafeEqual`) | built in | Token generation and constant-time compare | Never hand-roll token compare |
| Alpha `fact-store` lease (`createLease`, SQLite `BEGIN EXCLUSIVE`) | in repo | Host election | `[VERIFIED: src/fact-store/lease.ts:1-11]` "The operating system drops the lock when the holder dies, SIGKILL included, so there is no stale-lease detection anywhere" |
| `@modelcontextprotocol/server` | 2.3.1 in repo; 2.6.0 latest | stdio MCP server in the shim | `[VERIFIED: npm registry 2026-12-21: server 2.6.0, node 2.1.3 (peer ^2.6.0), client 2.6.0]`; `serveStdio` + `registerTool` with zod input `[CITED: Context7 /modelcontextprotocol/typescript-sdk, firstServer example]` |
| `zod` | 4.6.7 (in repo, latest) | Hook payload, verdict, intent and profile schemas; JSON Schema export | Already the single validation library `[VERIFIED: npm registry]` |
| `jsonc-parser` | 3.3.1 (in repo) | tsconfig and JSONC reads in `project-model` | Already used there |

### Supporting
| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| `yaml` | 2.9.1 (ISC) | Read and write OKF frontmatter for the profile concept | `[VERIFIED: npm registry, created 2011, no install script]`; STACK.md chose it for Atlas's own OKF reader |
| `semver` | 7.8.6 (ISC) | `minVersion` of `engines` ranges, comparing installed versions | `[VERIFIED: npm registry, created 2011, no install script]` |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| SQLite lease for election | `proper-lockfile` 4.1.2 (last published 2022) or an `open(..., 'wx')` lock file with pid checks | Mtime- or pid-based staleness needs heuristics and has pid-reuse races; the SQLite lock is released by the OS and is already tested in the repo |
| HTTP/1.1 over the Unix socket for clients | MCP Streamable HTTP on the host (`@modelcontextprotocol/node`), with the shim proxying raw JSON-RPC | Proxying MCP frames moves MCP sessions and tool registration into the host and breaks the `HostClient` seam; keep MCP in the shim, `Request`/`Envelope` on the wire |
| `type: "http"` PreToolUse hook | `type: "command"` forwarder (`curl --unix-socket` or Node) | A command hook starts a process per call (Node alone ~22 ms measured); keep command form for SessionStart only |
| Atlas's own OKF writer on `yaml` | `@okfit/core` 0.21.0 | Young third-party 0.x; STACK.md keeps it as a dev-time oracle only |

**Installation (runtime deps added by this phase):**
```bash
npm install yaml@2.9.1 semver@7.8.6
# optional, together with a contract-test rerun (Open Question 14):
npm install @modelcontextprotocol/server@2.6.0
```
</standard_stack>

## Package Legitimacy Audit

`gsd_run query package-legitimacy check` was not run: the gsd-tools CLI is not available in this environment (no install approved). Registry and install-script checks were run with `npm view` instead.

| Package | Registry | Age | Downloads | Source Repo | Verdict | Disposition |
|---------|----------|-----|-----------|-------------|---------|-------------|
| yaml | npm | first published 2011-04-15 | not checked | github.com/eemeli/yaml | not run (seam unavailable); no `install`/`postinstall` script | Approved by STACK.md; planner adds a human-verify checkpoint because the seam did not run |
| semver | npm | first published 2011-02-12 | not checked | github.com/npm/node-semver | not run; no install scripts | Same |
| @modelcontextprotocol/server 2.6.0 | npm | already a dependency (2.3.1) | not checked | modelcontextprotocol/typescript-sdk | not run | Bump only, same package |

**Packages removed due to [SLOP] verdict:** none (seam not run).
**Packages flagged as suspicious [SUS]:** none found; both new packages are long-established, but because the legitimacy seam could not run, the planner gates their install behind a `checkpoint:human-verify` task.

<architecture_patterns>
## Architecture Patterns

### System Architecture Diagram

```
 Claude Code session                     Any MCP agent (stdio)          Person at a terminal
 ───────────────────                     ─────────────────────          ────────────────────
 SessionStart ──(command hook)──┐        gsd-atlas-mcp (shim)           gsd-atlas <cmd>
   gsd-atlas hook session-start │          stdout guard → MCP server      CLI (TTY check for
   │ try connect ─ fail? ───────┼──► start host via Command Runner          confirm/allow)
   │ (still fails → print       │          (built-in "host" shape)              │
   │  "Atlas unreachable"       │          │                                    │
   │  context, exit 0)          │          ▼ HostClient = socket client         │
 PreToolUse(Write|Edit|MultiEdit)          │ (retry once on ECONNREFUSED/       │
 PreCompact ──(http hook)──┐               │  ECONNRESET: re-elect, re-send)    │
                           │               │                                    │
                           ▼               ▼                                    ▼
          ┌──────────── RESIDENT HOST (one per user and major version) ───────────────┐
          │ loopback TCP 127.0.0.1:<port>     Unix socket host-<major>/host.sock       │
          │  /hooks/claude-code/<event>       /v1/handle  (Request → Envelope)         │
          │  token (hook token) + Host/Origin  token (client token), dir 0700           │
          │        │ map payload → tell event        │ origin from connection (cli|mcp) │
          │        ▼                                  ▼                                  │
          │   ┌──────────────── Guide ────────────────────────────┐                    │
          │   │ tell(event, session) → Verdict   ask(q) → Answer   │◄── session ledger  │
          │   │ (idempotent by event id)         (writes nothing)  │    (event id →     │
          │   └──────┬───────────────────────────────┬────────────┘     verdict)       │
          │          │ profile status                 │ how/impact/... via alpha Query  │
          │          ▼                                ▼                                  │
          │   Rulebook.profile (propose | read confirmed OKF)   Tenants (alpha Host:     │
          │          │ apply(confirm) — origin cli only         store, indexer, tiers)   │
          └──────────┼──────────────────────────────────────────────────────────────────┘
                     ▼                                     ▲ election: SQLite BEGIN EXCLUSIVE
     repo working tree: okf/…/environment-profile.md       │ on host-<major>/host-lease.db
     (written only on a person's confirm; committed by the person in a PR)
```

Decision points: (a) client cannot connect → elect and start host, else fail open; (b) hook request lacks token or has a browser `Origin` → 401/403 (Claude Code treats non-2xx as non-blocking, so the edit proceeds); (c) verdict `proceed` → `additionalContext` only, never `permissionDecision: "allow"`; (d) confirm request with origin `mcp` or from a hook → `not_permitted`.

### Recommended Project Structure
```
src/
├── host-transport/     # NEW: election (lease), socket server, hook HTTP route, token files, idle exit, protocol hello
├── host-client/        # EXTEND: add the socket client beside createInProcessHostClient (seam unchanged)
├── guide/              # NEW: schema.ts (intents + events, one source), ask, tell, Verdict types, ledger
├── hook-adapters/      # NEW (adapter rule: imports host-client only): claude-code.ts pure payload ↔ verdict mapping
├── rulebook/           # NEW (profile slice only in Phase 4): profile/propose.ts, profile/confirm.ts, okf/ reader-writer
├── project-model/      # EXTEND: read target, lib, engines, .nvmrc, @types/node as data (still compiler-free)
├── command-runner/     # EXTEND: one new exact-shape built-in for the detached host launch
├── cli/                # EXTEND: profile, hook, status, host subcommands; init writes hooks + skills
├── bin/                # EXTEND: gsd-atlas-host entry; MCP and CLI connect through the socket client
└── (other alpha modules unchanged)
schemas/gsd-atlas-verdict.schema.json   # NEW, generated, drift-checked in CI
skills/gsd-atlas/SKILL.md               # REWRITE: ask-then-follow, process only
```
New module names must be added to `MODULES` in `eslint.config.js`, and `hook-adapters` to `ADAPTERS` (`[VERIFIED: eslint.config.js:47]` `export const ADAPTERS = ['cli', 'mcp-shim'];`), so the boundary tests in `src/lint/boundaries.test.ts` cover them.

### Pattern 1: Election with the alpha's SQLite lease
**What:** The first process that cannot connect to the socket tries to take an exclusive SQLite lock on `host-<major>/host-lease.db`. The winner binds the socket and serves; losers wait with jitter and connect. The OS releases the lock when the holder dies, so a crashed host never blocks a new election.
**When to use:** Every start of the shim, the CLI and the SessionStart command hook.
**Evidence:** `[VERIFIED: src/fact-store/lease.ts:1-11]` "One writer per repo store is enforced by a dedicated SQLite file, `lease.db` ... the leader runs `BEGIN EXCLUSIVE` and keeps that connection open for its whole life ... The operating system drops the lock when the holder dies, SIGKILL included, so there is no stale-lease detection anywhere". `createLease` is internal to `fact-store` today (`src/fact-store/lease.ts:91`, not exported from `index.ts`); the host is not a SQLite owner (`[VERIFIED: eslint.config.js:44]` `export const SQLITE_OWNERS = ['fact-store', 'metrics', 'sdk', 'sqlite'];`), so either export a lease factory from `fact-store/index.ts` or add the host transport as a lease owner.
**Socket file left behind:** binding a path that already exists fails with `EADDRINUSE` `[VERIFIED: probe 2026-12-21]`. Only the lease holder may unlink a leftover socket, and only after it holds the lease.

```typescript
// Sketch (names ASSUMED; lease API shape VERIFIED in src/fact-store/lease.ts)
async function connectOrElect(paths: HostPaths): Promise<HostConnection> {
  const existing = await tryConnect(paths.socket);           // hello handshake: protocol + build version
  if (existing) return existing;
  const lease = createLease({ dir: paths.dir, clock, version });
  if (await lease.tryAcquire()) return startServing(paths, lease); // unlink stale socket, listen, write token
  return waitAndConnect(paths.socket, jitter);                 // another process won the election
}
```
In the shim and CLI the "start serving" branch should not serve inside the agent's own process (it would die with that agent session); it launches the host as a detached child through the Command Runner and then connects (Pattern 4, Open Question 5).

### Pattern 2: Paths, tokens and endpoint checks
- Directory `~/.cache/gsd-atlas/host-<major>/` per ADR 16 d2 (`defaultCacheRoot` honours `XDG_CACHE_HOME`, `[VERIFIED: src/fact-store/location.ts:101-104]`), created `0700`. Socket `host.sock`; token files `client.token` and `hook.token`, `0600`, written by temp-file-and-rename.
- Unix socket path limit: macOS 104, Linux 108 bytes `[CITED: .planning/research/STACK.md finding 9, VERIFIED there]`. Check the length and fall back to a short hashed path under the system temp directory when the cache path is too long (test temp dirs and `XDG_CACHE_HOME` overrides).
- Every route checks the token with `timingSafeEqual`. The TCP hook route also rejects any request with an `Origin` header and any `Host` other than `127.0.0.1:<port>` / `localhost:<port>` (DNS rebinding), caps body size, and sets `headersTimeout`/`requestTimeout`. The MCP SDK does not validate `Host`/`Origin` for you `[CITED: STACK.md finding 2, VERIFIED there]`.
- Two tokens (recommended, Open Question 4): the client token (full `Request` surface, socket only) and a hook token that only reaches the hook route, so a leaked hook token cannot read the index or change permissions.
- Fixed, configurable per-user port so static hook settings can find it (ADR 16 d9). Choose the default from user config; on a collision the host reports it in `status` and the SessionStart context.

### Pattern 3: Claude Code `http` hook for PreToolUse and PreCompact
**What Claude Code does (VERIFIED, code.claude.com/docs/en/hooks.md, read 2026-12-21):**
- Fields: `url`, `headers` (values interpolate `$VAR` only for names in `allowedEnvVars`; unlisted names become empty strings), `allowedEnvVars`, `onFailure` (`"continue"` or `"block"`, Claude Code v2.1.295+), common `timeout` ("Seconds before canceling").
- Body: the hook's JSON input, POSTed with `Content-Type: application/json`.
- Response: "2xx with an empty body: success"; "2xx with a JSON object body: parsed using the same JSON output schema as command hooks. A body that fails schema validation is a non-blocking error"; "2xx with any other body ... non-blocking error ... Claude Code doesn't add the text to Claude's context"; "Non-2xx status: non-blocking error"; "Connection failure: non-blocking error".
- Timeouts: default 600 s for `command`, `http`, `mcp_tool`; "On `PreToolUse`, a timed-out `command`, `http`, or `mcp_tool` hook doesn't block the tool call, except for hooks whose failure blocks the action."
- PreToolUse decision: `hookSpecificOutput.permissionDecision` (allow/deny/ask/defer) and `permissionDecisionReason`; `additionalContext` inside `hookSpecificOutput` is read "next to the tool result".
- PreCompact uses top-level `decision: "block"`; plain output "becomes instructions for the compaction summary".
- "When an event fires, its matching hooks run in parallel." Identical handlers in several settings files run once; a plugin's copy stays separate.
- Matchers: `Edit|Write` style lists are exact names; MCP tools are `mcp__<server>__<tool>` and need `.*` to match as a pattern.

**Atlas's use:** leave `onFailure` unset (fail open, team direction), set a short explicit `timeout`, return a JSON body only when there is something to say, and never return `permissionDecision: "allow"` for `proceed`, because an explicit allow would bypass the user's own permission flow `[ASSUMED: semantics of "allow" read from the decision table only; omit it either way]`.

```json
{
  "hooks": {
    "PreToolUse": [
      { "matcher": "Write|Edit|MultiEdit",
        "hooks": [{ "type": "http", "url": "http://127.0.0.1:<port>/hooks/claude-code/pre-tool-use",
                    "headers": { "Authorization": "Bearer <hook token or ${GSD_ATLAS_HOOK_TOKEN}>" },
                    "timeout": 2 }] }
    ],
    "PreCompact": [
      { "hooks": [{ "type": "http", "url": "http://127.0.0.1:<port>/hooks/claude-code/pre-compact",
                    "headers": { "Authorization": "Bearer <hook token>" }, "timeout": 2 }] }
    ],
    "SessionStart": [
      { "hooks": [{ "type": "command", "command": "'<node>' '<abs>/dist/bin/gsd-atlas.js' hook session-start", "timeout": 5 }] }
    ]
  }
}
```
Values in angle brackets are filled by `init`; the `timeout` numbers are proposals for the team, not approved constants `[ASSUMED]`. Whether `timeout` accepts fractions is not stated in the docs read today, so use whole seconds `[ASSUMED]`.

### Pattern 4: The stdio shim forwards through the `HostClient` seam
**What:** Keep `src/mcp-shim` as is (stdout guard first, MCP server built per call from the shared table) and give it a `HostClient` whose `handle(request)` sends the `Request` to `/v1/handle` on the socket. On `ECONNREFUSED`, `ENOENT` or `ECONNRESET` it runs Pattern 1 once and re-sends once. Retrying is safe: `ask` writes nothing durable (ADR 31 d2) and `tell` is idempotent by event id (ADR 31 d13).
**Evidence:** `[VERIFIED: src/host-client/in-process.ts]` "The in-process client: it serves requests in the calling process by handing every kind to the Host. The transport changes in Phase 4; the request and envelope shapes do not." `[VERIFIED: src/facts/request.ts:7]` `export const PROTOCOL_VERSION = 1;` already rides on every request.
**Origin moves to the request:** today origin is fixed per Host (`[VERIFIED: src/host/types.ts:49]` `export type HostOrigin = 'cli' | 'mcp';`) and the runner's permission list is chosen per composition (`permissionsFor`, `src/host/allow.ts:363-364`). A resident host serves both, so the socket client declares its origin on each request and the host applies `permissionsFor(origin, allowBuild, permissions)` per request; hook requests are always agent-originated. `--allow-build` becomes a per-connection claim of the shim that the host honours only from a `mcp` client started with that flag.
**Version skew:** each connection starts with a hello carrying protocol and build version. A client whose build differs from the running host's should ask it to drain and exit, then re-elect (Open Question 11), so an upgraded package never keeps talking to old code.

### Pattern 5: SessionStart as a command hook that starts the host and reports outages
**Why:** an `http` SessionStart hook to a host that is down is a "Connection failure: non-blocking error" and adds nothing to context, so the agent would never learn that Atlas is down (GUIDE-12). A `command` hook runs once per session, can start the host (Pattern 1) and, if that fails, still prints a short "Atlas unreachable: nothing is checked; edits are not blocked" context and exits 0.
**Also:** the shim and the command hook append a line to an outage log in the host directory whenever they could not reach or start the host; the host reads and clears it into `status` and the next SessionStart context. The host records its own start time and last clean exit, so `status` can say "the host was not running between A and B" (wall-clock values only as data, never as targets).
**Context content (GUIDE-14, PROF-05):** profile status ("unconfirmed: advising only" until confirmed), open findings (none yet), open checklist items (none yet), the names of the MCP intent tools (so a deferred tool is still found, Pitfall 20), hook reachability. Keep it short; Claude Code caps hook context at 10,000 characters `[CITED: docs/AGENT-INTEGRATION.md; PITFALLS.md Pitfall 20]`.

### Pattern 6: Profile proposal from project files, OKF concept only on confirm
**What `project-model` reads today:** tsconfig and jsconfig chains with `extends`, `files`/`include`/`exclude`, emit options, and the project's `node_modules/typescript/package.json` version and layout (`TypeScriptInstallCase` = `'none' | 'project-6' | 'project-7-unstable' | 'project-7-sync' | 'project-7-unknown-layout' | 'project-other'`, `[VERIFIED: src/project-model/types.ts]`). It does not read `compilerOptions.target`, `compilerOptions.lib`, `package.json` `engines`, `.nvmrc` or `@types/node` (`ConfigInfo` has no such fields, `[VERIFIED: src/project-model/types.ts]`). It is compiler-free by lint rule, which must stay true.
**gsd-core, the first real input (clone at 8360464, read 2026-12-21):**

| Field | Source | Value |
|-------|--------|-------|
| Node floor | `package.json` `engines.node` | `>=24.0.0` (also `engines.npm` `>=10.0.0`) |
| Node line | `.nvmrc` | `24` |
| TypeScript | `devDependencies.typescript` | `^6.0.3`; not installed in a fresh clone |
| `@types/node` | `devDependencies` | `^22.19.19` (older line than `engines`; a conflict to show) |
| target / lib | `tsconfig.json` extends `tsconfig.build.json` | `target` `ES2022`; `lib` `["ES2022", "ES2025.RegExp"]`; `types` `["node"]`; module `nodenext` |

**Recommended shape:**
- The proposal is computed on demand and never written to the repository (no draft file that an agent could edit into "confirmed"). Each field carries evidence: file path, JSON key path, raw value, and the content hash of the file read.
- Installed versions come from `node_modules/<pkg>/package.json` read as data. "Declared but not installed" is its own state (gsd-core's clone shows it), never a guess.
- Conflicts (engines vs `.nvmrc` vs `@types/node` line) are listed; the proposal picks `engines` for the floor and shows the others as evidence, and the person can edit (Open Question 7 covers whether that default is right).
- `.nvmrc` values that are aliases (`lts/*`, `node`, codenames) are shown raw with the field `unknown`.
- `semver.minVersion` turns a range into its floor; a range that `semver` cannot parse is `unknown`, not an error.
- On confirm (person only, Pattern 7) Atlas writes one OKF concept. OKF v0.3 notes that matter here `[CITED: cloud.google.com/blog "Introducing OKF v0.3", read 2026-12-21; PITFALLS.md Pitfall 22]`: only `type` is required; "only current verifications count" (a verification is current when it is at or after `generated.at`); extension keys use `x-<producer>-<name>`; a `.md` file without `type` is skipped by consumers; paths resolve relative to the file; actor prefixes `human:`, `team:`, `process:`, and only `human:` earns human-reviewed. Status vocabulary `draft | stable | deprecated` is from OKF v0.2 `[CITED: GoogleCloudPlatform OKF SPEC.md v0.2, stored copy]`; v0.3's own list was not readable today `[ASSUMED unchanged]`.
- PROF-07: when an input file's hash differs from the hash recorded in the confirmed concept, `status` and SessionStart show "proposed change" with the field difference; the confirmed concept keeps applying until a person confirms again.
- A confirmed concept that was edited afterwards (content no longer matches its recorded confirmation hash, or `generated.at` later than the latest `human:` verification) counts as unconfirmed: advising only. The CI check that requires a person for profile changes is Phase 5 (RULE-14).

```markdown
---
type: Environment Profile            # name is an open question for the team
title: gsd-core environment profile
status: stable
generated: { by: gsd-atlas/0.2.0, at: 2026-12-21T00:00:00Z }
verified: [{ by: "human:<id chosen at confirm>", at: 2026-12-21T00:00:00Z }]
x-atlas-profile:
  node: { floor: "24.0.0", evidence: [{ file: package.json, key: engines.node, raw: ">=24.0.0" }, { file: .nvmrc, raw: "24" }] }
  typescript: { declared: "^6.0.3", installed: null }
  types-node: { declared: "^22.19.19", conflict: "line 22 below engines floor 24" }
  tsconfig: [{ file: tsconfig.json, chain: [tsconfig.json, tsconfig.build.json], target: ES2022, lib: [ES2022, ES2025.RegExp] }]
  rule-packs: []
x-atlas-confirmation: { inputs-sha256: "<hash of evidence>", content-sha256: "<hash>" }
---
Environment profile for this repository, confirmed by a person. Atlas advises only until this concept is confirmed.
```
Every key under `x-atlas-*` is an `[ASSUMED]` proposal for the planner; only the OKF core keys are from the spec.

### Pattern 7: Person-only confirmation, reusing `allow`
**Evidence:** `[VERIFIED: src/cli/allow.ts:106-140]` the CLI refuses without an interactive terminal ("no terminal, no approval, and no request that could write"), sends a dry run, shows the preview, asks, then sends the write with the preview's `sha256` as `confirm`; the host recomputes and writes only on a match (`[VERIFIED: src/host/allow.ts:319-326]`). An MCP-origin Host never records an approval (D-15).
**Phase 4 use:** `gsd-atlas profile` (show proposal, evidence, conflicts, difference), `gsd-atlas profile confirm [--set key=value ...]` (TTY required, preview hash, `cli` origin). The host answers `not_permitted` (ADR 31 d13) to a confirm from an `mcp` client, from a hook, or without a matching preview hash.
**Residual risk (state it in the plan):** an agent with a shell can run the CLI. Claude Code's Bash tool gives no terminal, which the TTY check refuses, but an agent can allocate a pseudo-terminal (for example with `script`). The backstops are the pull-request review of the OKF file and the Phase 5 CI check for profile changes; Phase 4 should not claim more.

### Pattern 8: One schema for intents and events; surfaces generated from it
**Evidence:** `[VERIFIED: src/query/tools.ts:12]` `export const TOOL_NAMES = ['code_find', 'code_refs', 'code_context', 'code_impact', 'atlas_status', 'lang_list', 'code_explain'] as const;` and "The CLI and the MCP server both read these through the HostClient seam, which makes CLI and MCP parity structural". `src/mcp-shim/server.ts` loops over `TOOLS`.
**Phase 4:** `guide/schema.ts` defines the six intents (`how`, `impact`, `history`, `check`, `plan`, `review`) and the event kinds; MCP tools and CLI subcommands are generated from it the same way. In Phase 4 `how` and `impact` route to the alpha Query (find/refs/context and impact); `history`, `check`, `plan`, `review` exist in the schema and answer `ok` with `degraded` naming that the capability is not built yet, so the published schema does not change shape later. Whether the seven `code_*` tools stay as aliases is Open Question 1.
**Envelope:** the alpha envelope already has `citations`, `watermark`, `untrusted_text` with nonce, `truncated`, `more`, `hints`, `degraded` and `budget_tokens` (`[VERIFIED: src/facts/request.ts:14-79]`). Add `tier` per answer (ADR 31 d10).

### Pattern 9: Verdict shape and its published schema
```typescript
// From ARCHITECTURE.md Pattern 1 (CITED); field names beyond kind are proposals
type Verdict =
  | { kind: 'proceed'; context?: GuideContext; degraded?: DegradedCode[]; profile: ProfileStatus }
  | { kind: 'redirect' | 'escalate'; rule: RuleRef; approvedWay: ApprovedWay; facts: CitedFact[]; profile: ProfileStatus };
```
In Phase 4 only `proceed` is produced (no judged rules: ADR 31 d4 "No facts, no block"), with `degraded` carrying the reason (no rules yet, profile unconfirmed) and `profile: { status: 'unconfirmed' | 'confirmed' | 'changed' }`. The redirect and escalate types still exist and are tested, so the schema gsd-core and Warden read is the final shape. Publish with the alpha's pipeline: zod source → `schemas/gsd-atlas-verdict.schema.json`, drift-checked by `schema:check` in the static CI job (`scripts/schema-build.ts`, `scripts/schema-lib.ts`). The schema carries its own version id; consumers read it, nobody pins a package version.

**Event ids:** Claude Code's PreToolUse input carries `session_id`, `hook_event_name` and `tool_use_id` (VERIFIED in the hooks reference). Event id = hash of `(surface, session_id, hook_event_name, tool_use_id)`; for events without a tool id (SessionStart, PreCompact) include `source`/`trigger` and the payload hash. The ledger maps event id → verdict; a replay returns the stored verdict.

### Pattern 10: `gsd-atlas init` installs MCP, hooks and skills at user scope
**Evidence:** `init` already registers the stdio MCP server per detected host at user scope and refuses to write into a repository (`[VERIFIED: src/cli/init.ts:1-9]`), with targets `[VERIFIED: src/cli/init-targets.ts:12]` `export type AgentId = 'claude' | 'cursor' | 'codex';`; for Claude Code it edits `~/.claude.json` (`src/cli/init-targets.ts:131`) and never creates it.
**Phase 4 adds:**
- Claude Code hooks in `~/.claude/settings.json` (user scope, "All your projects", VERIFIED in the hooks reference). gsd-core also writes this file (`writesSharedSettings: true` in `capabilities/claude/capability.json`) and stamps its entries with a marker; Atlas must parse, add only its own marked entries, keep everything else byte-for-byte where possible, and refuse a file that does not parse, as `init` already does.
- Skills at the host's user skill location for each detected host (Claude Code `~/.claude/skills/<name>/SKILL.md` `[ASSUMED]`; Codex and Xcode locations `[ASSUMED]`, Open Question 9).
- Codex: MCP and skills only in this phase; its `PreToolUse` forwarder is INTG-01 in Phase 5.
**Why not through gsd-core:** gsd-core's capability lifecycle writes each declared hook as `{ type: 'command', command }` with the script confined to the capability bundle (`[VERIFIED: gsd-core src/capability-lifecycle.cts:755-785]`), so it cannot express an `http` hook, and every first-party capability declares `"hooks": []` today. Atlas's own installer at user scope fits INTG-06 and keeps Atlas off gsd-core's versions.

### Anti-Patterns to Avoid
- **Serving the host inside an agent's shim process:** it dies with that session and takes every other agent's tenants with it. Launch a detached host instead.
- **`http` SessionStart hook:** silent when Atlas is down (Pattern 5).
- **`permissionDecision: "allow"` on `proceed`:** do not override the user's permission flow; return context only.
- **`onFailure: "block"` on any Atlas hook:** contradicts fail-open team direction.
- **Writing a draft profile into the repository before confirmation:** gives an agent a file to promote.
- **A per-surface mode or flag for enforcement:** ADR 31 d7, no modes.
- **Removing gate jobs without inverting `scripts/ci-config.test.ts`:** `npm test` then fails on the static shape checks.
</architecture_patterns>

<dont_hand_roll>
## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Cross-process election | pid files, `mkdir` locks, mtime staleness | The alpha's SQLite `BEGIN EXCLUSIVE` lease (`src/fact-store/lease.ts`) | OS releases on death, already tested on the CI matrix |
| Token compare | `===` on strings | `crypto.timingSafeEqual` on equal-length buffers | Timing leaks |
| JSON Schema publication | hand-written schema file | zod → JSON Schema via `scripts/schema-lib.ts`, `schema:check` in CI | Drift check already exists |
| JSONC tsconfig reading | regex or `JSON.parse` after stripping comments | `jsonc-parser` through `project-model` | `extends` chains, comments, trailing commas already handled |
| Semver range floors | string splitting on `>=` | `semver.minVersion` | `^`, `~`, `||`, prerelease edge cases |
| YAML frontmatter | line-by-line parsing | `yaml` 2.9.1 | Round-trip and unknown-key preservation (OKF requires keeping unknown keys) |
| MCP stdio framing | custom JSON-RPC | `@modelcontextprotocol/server` `serveStdio` (already used) | Protocol negotiation and stdout discipline |
| Person-only confirmation | a new confirm flow | The `allow` pattern (TTY + preview hash + origin) | Already reviewed and tested |
| Agent settings editing | string templating | `init-targets.ts` render pattern (parse, refuse unparseable, compare, rename) | Shared settings file with gsd-core |

**Key insight:** almost every hard piece of Phase 4 already exists in the alpha in a smaller form (lease, envelope, tool table, allow confirmation, init writers, schema build). The new code is mostly wiring and one new transport.
</dont_hand_roll>

<common_pitfalls>
## Common Pitfalls

### Pitfall 1: The host dies with the agent that started it
**What goes wrong:** the first shim wins the election and serves in-process; when that agent session ends, every other agent loses its host and re-elects with cold tenants.
**How to avoid:** the winner launches a detached host process (new exact-shape built-in in the Command Runner) and connects to it; idle exit per ADR 16 d1.
**Warning signs:** `status` shows frequent host restarts; tenants reopen after every session end.

### Pitfall 2: Election races and leftover socket files
**What goes wrong:** two starters both see no socket, both try to bind; a crashed host leaves `host.sock`, and `listen` fails with `EADDRINUSE` (`[VERIFIED: probe]`).
**How to avoid:** only the lease holder unlinks and binds; losers retry connect with jitter; test with two simultaneous starts and with a SIGKILLed host.
**Warning signs:** intermittent `EADDRINUSE` or `ECONNREFUSED` in CI.

### Pitfall 3: Origin is Host-wide today
**What goes wrong:** one resident host composed with `origin: 'cli'` would give MCP agents the user's permission list; composed with `'mcp'` it would refuse every person's `allow`.
**How to avoid:** origin per request (Pattern 4), tested with the existing `scripts/mcp-allow-build.test.ts` behaviour carried over.
**Warning signs:** a command approved for the CLI runs for an MCP request.

### Pitfall 4: Version skew between an upgraded package and a running host
**What goes wrong:** after `npm update`, new shims talk to the old host's code until it idles out (30 minutes by default, `[VERIFIED: src/host/defaults.ts:11]` `idleEvictMs: 1_800_000,` for tenants; the host's own idle exit is new).
**How to avoid:** hello handshake with build version; drain-and-exit on mismatch; major versions already get separate directories (ADR 16 d2).

### Pitfall 5: Fail-open is silent
**What goes wrong:** Claude Code shows only a terminal-transcript "hook failed" notice for a failed PreToolUse hook; the agent and `status` never learn Atlas was down. An `http` SessionStart hook cannot fix that.
**How to avoid:** Pattern 5 (command SessionStart, outage log, host start/exit record). Fixtures for host down, timeout, malformed response, 401, 5xx.
**Warning signs:** sessions with zero Atlas context and no outage line.

### Pitfall 6: The hook token in a shared settings file
**What goes wrong:** `~/.claude/settings.json` is often kept in dotfile repositories; a literal token there can leak. Environment interpolation needs the variable in Claude Code's own environment and listed in `allowedEnvVars` (VERIFIED), and whether the settings file's `env` block feeds that interpolation is not stated in the docs read today `[ASSUMED]`.
**How to avoid:** a hook-only token with no read access to the index (Pattern 2), rotatable by `init`; Open Question 4.

### Pitfall 7: Returning invalid JSON or the wrong decision shape
**What goes wrong:** a 2xx body that fails Claude Code's schema is a non-blocking error and its context is dropped; a `decision: "block"` on PreCompact would block compaction.
**How to avoid:** the adapter emits valid JSON or an empty 2xx body, never a top-level `decision` in Phase 4; contract tests against recorded hook inputs and the documented output shapes.

### Pitfall 8: CI shape tests assert the gates exist
**What goes wrong:** `scripts/ci-config.test.ts` asserts `ci.yml` jobs are exactly `['gates', 'grammar', 'static', 'test']` (`[VERIFIED: scripts/ci-config.test.ts:166-167]`), that `verify-prereg` runs in `static` (line 207), that the gates job runs recall, corpus, size and freshness gates in order (lines 241-257), that `nightly.yml` exists with strict gates (lines 266-277) and that precise-gate lines appear (lines 347-387). Deleting the jobs alone turns `npm test` red.
**How to avoid:** invert these tests in the same change: assert no workflow runs `verify-prereg`, `recall.ts`, `corpus-gates`, `size-gate`, `freshness-gate`, `precise-gate` or `corpus-fetch`, and that no workflow fetches a corpus.

### Pitfall 9: Required checks outside git
**What goes wrong:** branch protection may still require "Gates (ubuntu-latest)" and "Gates (macos-latest)"; removing the job then blocks every pull request. The required-check list could not be read from this environment (GitHub API access refused).
**How to avoid:** a `checkpoint:human-action` task for a repository admin to update required checks when the jobs are removed.

### Pitfall 10: A profile from a clone with no `node_modules`
**What goes wrong:** the installed `typescript` and `@types/node` are absent in a fresh gsd-core clone; a proposal that reports declared ranges as installed versions is wrong.
**How to avoid:** separate "declared" and "installed" in every field; "not installed" is a visible state.

### Pitfall 11: Tool discovery and context size
**What goes wrong:** Claude Code may defer MCP tools until searched; intent tool names like `how` may not match a search; long context is cut at 10,000 characters `[CITED: PITFALLS.md Pitfall 20]`.
**How to avoid:** name the tools in the SessionStart context and server instructions; order every answer rule, approved way, facts, citations; budget the whole serialized envelope.
</common_pitfalls>

<code_examples>
## Code Examples

### Claude Code PreToolUse payload to `tell`, and verdict back (adapter sketch)
```typescript
// Shapes per code.claude.com/docs/en/hooks.md (VERIFIED 2026-12-21); Atlas names are proposals
function toTellEvent(input: ClaudePreToolUse): TellEvent {
  return {
    id: eventId('claude-code', input.session_id, input.hook_event_name, input.tool_use_id),
    kind: 'before_action',
    action: input.tool_name === 'Write' ? 'write' : 'edit',
    paths: pathsFrom(input.tool_input),            // file_path, relative to input.cwd
    proposed: contentFrom(input.tool_input),       // judged against proposed content (Phase 5)
    session: { surface: 'claude-code', sessionId: input.session_id, agentId: input.agent_id, caller: 'agent', worktree: input.cwd },
  };
}

function toClaudeResponse(v: Verdict): string {
  if (v.kind === 'proceed') {
    const text = renderContext(v);                 // fenced, short, rule/way/facts first
    return text === '' ? '' : JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: text } });
  }
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny',
                                                permissionDecisionReason: renderRedirect(v) } });
}
```

### Socket client with one reconnect-and-retry
```typescript
// node:http over a Unix socket (pattern VERIFIED by probe); retry policy is the proposal
function createSocketHostClient(opts: { paths: HostPaths; origin: 'cli' | 'mcp'; elect: () => Promise<void> }): HostClient {
  const agent = new http.Agent({ keepAlive: true });
  const send = (request: Request) => postJson(agent, opts.paths.socket, '/v1/handle', request,
                                              { authorization: `Bearer ${readToken(opts.paths)}`, 'x-atlas-origin': opts.origin });
  return {
    async handle(request) {
      try { return await send(request); }
      catch (error) {
        if (!isConnectionError(error)) throw error;  // ECONNREFUSED | ENOENT | ECONNRESET
        await opts.elect();                          // Pattern 1: start or join a host
        return send(request);                        // safe: ask is read-only, tell idempotent
      }
    },
  };
}
```

### CI after FOUND-01 (static job)
```yaml
      - run: npm ci --ignore-scripts
      - run: npm run lint
      - run: npm run typecheck
      - run: npm run schema:check          # now also covers the verdict schema
      # "Pre-registration (frozen hashes)" step removed (retired evaluation)
      - run: npm run build
```
The `gates` job and `nightly.yml` `strict` job are removed; `package.json` loses `recall:corpus`, `size-gate`, `gates:*` (and the scripts themselves are deleted or archived per Open Question 2).
</code_examples>

## Retiring the gates (FOUND-01), exact locations

`[VERIFIED: .github/workflows/ci.yml, nightly.yml, package.json read 2026-12-21]`
- `ci.yml` static job: step "Pre-registration (frozen hashes)" runs `node scripts/eval/verify-prereg.ts` (line 38-39).
- `ci.yml` `gates` job (line 120 on): recall on the pinned corpus (`scripts/recall.ts --corpus gsd-core`), `scripts/corpus-gates.ts`, `scripts/size-gate.ts`, `scripts/freshness-gate.ts --saves 30 --max-ms 3000`, `scripts/precise-gate.ts --pr --corpus gsd-core`.
- `nightly.yml` `strict` job: freshness strict p99, corpus gates, `precise-gate.ts --strict --corpus gsd-core`, `precise-gate.ts --nobreak --corpus gsd-pi`. It is the workflow's only job, so the workflow goes with it.
- `package.json` scripts: `"recall:corpus"`, `"size-gate"`, `"gates:corpus"`, `"gates:freshness"`, `"gates:precise"` (lines 56-60); `"recall"` (line 55) belongs to the same evaluation.
- Not part of the registered evaluation, and kept unless the team says otherwise (Open Question 3): `ci.yml` `test` job's `npm run grammar:budget` (module fixture parse budget, in-repo fixtures, no corpus) and the `grammar` rebuild job (reproducible grammar hashes).
- `npm test` also runs `scripts/eval/*.test.ts` and corpus script tests; they use local fixtures (`corpus-fetch.test.ts` only checks the remote URL string), so they fetch nothing. If the team deletes the scripts, their tests go with them.

**Runtime state outside git (rename/migration style inventory, for this one item):**

| Category | Items Found | Action Required |
|----------|-------------|-----------------|
| Live service config | GitHub branch protection or rulesets may list the `Gates (...)` checks as required (not readable here) | Human action by a repository admin |
| Stored data | None (gates write no stored data) | None |
| OS-registered state | None | None |
| Secrets/env vars | None used by the gate jobs (`ci-config.test.ts` asserts no secrets) | None |
| Build artifacts | None | None |

## Alpha verdicts for the parts Phase 4 touches (FOUND-07)

Proposed verdicts with the evidence the planner records; the team reviews them. Sizes from `wc -l` on non-test `.ts` files today.

| Alpha part | PRD §11 first pass | Proposed verdict in Phase 4 | Evidence |
|------------|--------------------|-----------------------------|----------|
| `src/host` (3,304 lines) | Keep | **Extend**: becomes the core of the resident host; origin per request | Host is already the composition root with tenant isolation and idle eviction; origin is Host-wide today (`types.ts:49`) |
| `src/host-client` (69) | Keep and extend | **Extend**: add the socket client | Seam comment says the transport changes in Phase 4 |
| `src/mcp-shim` (217) | Keep and extend | **Keep** (swap client; tools generated from the Guide schema) | stdout guard and stateless server are correct as they are |
| `src/cli` (2,723) | Keep and extend | **Extend**: `profile`, `hook`, `host`, `status` changes; `init` adds hooks and skills | `init` already writes user-scope configs safely |
| `src/bin` (480) | Keep and extend | **Extend**: host entry; MCP and CLI connect over the socket | `compose.ts` is the only place that knows env and home |
| `src/query` (3,519) | Keep and extend | **Keep**, wrapped by the Guide; envelope code moves into `guide/` later (ADR 12/13 amendments) | Envelope already carries citations, watermark, fences, budget, cursor |
| `src/project-model` (1,401) | (part of precise tier) | **Extend**: read `target`, `lib`, `engines`, `.nvmrc`, `@types/node` as data | Reads tsconfig chains and the installed `typescript`; no fields for the profile inputs |
| `src/command-runner` (1,894) | Keep | **Extend**: one exact-shape built-in for the detached host launch | Only place a child process starts (lint rule 1) |
| `src/lint` / `eslint.config.js` | (not listed) | **Extend**: new modules and adapter; the `policy` entry has no code (`src/policy` absent) and ADR 12 is proposed for supersession, so its lint block is a candidate to retire | `MODULES` lists `policy` and `sdk`; neither directory exists |
| `.github/workflows`, gate scripts | Retire | **Retire** from CI (deletion or archive is the team's choice) | Above |
| `skills/gsd-atlas`, `skills/gsd-atlas-module-author` | Rewrite | **Rewrite** `gsd-atlas` around ask-then-follow; module-author kept for module authors, process only | Current skill (62 lines) routes the seven lookup tools |

Where the verdicts are recorded is Open Question 8.

## Skills (GUIDE-15)

The rewritten `gsd-atlas` skill carries process only (PRD 7; ADR 23 amendment "Knowledge goes in concepts, not skills"): ask Atlas before planning, before editing a file, before using an SDK symbol; follow the answer; when a hook denies, read the rule and approved way and retry the compliant way; how to record a decision; what "advising only" means; that the profile is confirmed by a person through the CLI. No API facts, no rules, no tool lists beyond the intent names. `scripts/skills.test.ts` exists and should gain a check that the skill names no SDK facts (for example, no version numbers or API names) `[ASSUMED test design]`.

<sota_updates>
## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Command hooks forwarding to a daemon | Claude Code `type: "http"` hooks POST to a local URL | present in current docs (read 2026-12-21) | No process per hook call |
| Hook failure policy per script | `onFailure: "continue" \| "block"` on hooks | Claude Code v2.1.295 (docs); v2.1.353 installed here | Leave unset or `"continue"` for fail open |
| MCP sessions and `initialize` state | MCP TypeScript SDK v2 implements the 2026-07-28 spec without protocol sessions | SDK v2 (STACK.md finding 1) | The shim stays stateless; session ids come from hook payloads |
| OKF v0.2 (root-relative paths, any verification counts) | OKF v0.3: file-relative paths, only current verifications count, `x-<producer>-<name>` keys | 2026-11-18 (OKF v0.3 announcement) | Confirmation must not be invalidated by Atlas's own lifecycle writes |

**Deprecated/outdated:**
- `docs/AGENT-INTEGRATION.md` §4 still describes per-rule modes (off, advise, enforce) and an evaluation of "hooks off, advise, enforce"; ADR 31 d7 removes modes. Update or mark that section when the hook path lands.
- `skills/gsd-atlas/SKILL.md` teaches the seven read-only tools only.
</sota_updates>

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | Returning `permissionDecision: "allow"` bypasses the user's permission prompt, so `proceed` must return context only | Pattern 3 | Low: the recommendation (omit it) is safe either way |
| A2 | Hook `timeout` takes whole seconds; values 2 (http) and 5 (SessionStart command) are reasonable | Pattern 3 | A too-short timeout drops context under load; too long delays edits when the host hangs |
| A3 | The settings file `env` block may not feed `allowedEnvVars` interpolation | Pitfall 6 | Token delivery design changes (Open Question 4) |
| A4 | Claude Code user skills live at `~/.claude/skills/<name>/SKILL.md`; Codex and Xcode skill and config paths unverified | Pattern 10 | `init` writes to the wrong place; INTG-06 incomplete on those hosts |
| A5 | OKF v0.3 status vocabulary is unchanged from v0.2 (`draft`, `stable`, `deprecated`) | Pattern 6 | Profile concept uses a value v0.3 readers treat differently |
| A6 | `x-atlas-profile` and `x-atlas-confirmation` key shapes, and `type: Environment Profile` | Pattern 6 | Only naming; changeable before the first confirmed profile is committed |
| A7 | A detached child launched through the Command Runner survives the parent's exit on macOS and Linux when stdio is ignored and the child is unref'd | Pattern 1, Pitfall 1 | Host dies with the agent; needs a test on both OSes |
| A8 | Measured costs (Node start ~22-27 ms, loopback p99 < 2 ms) were taken on Node 22.24.0 on a Linux VM, not on the repo's Node 24/26 floor or macOS | Summary, Stack | Numbers move; the phase reports its own measurements (GUIDE-16) |
| A9 | Event id from `session_id` + `tool_use_id` is unique per tool call | Pattern 9 | Replays could collide across subagents; include `agent_id` when present |

## Open Questions

These were for the Open GSD team, each with a recommended default. The team answered on 2026-12-22: see 04-CONTEXT.md (D-01 to D-15). Only question 9 (Xcode) is still partly open.

1. **Alpha's seven `code_*` MCP tools (SUMMARY open question 8)**
   - What we know: they are a shipped surface; the Guide adds six intent tools; more tools cost discovery and context (Pitfall 11).
   - What's unclear: keep them as aliases or map them onto intents only.
   - Recommendation (default): keep them registered as aliases for this phase, with descriptions pointing to the intent tools, and route both through the Guide so answers are identical.

2. **Retired gate scripts: delete or archive (SUMMARY open question 2)**
   - What we know: they stop gating in this phase either way; `npm test` runs their unit tests from local fixtures.
   - Recommendation (default): delete them from the tree in the same change and record the last commit that held them in the verdict record; git history is the archive.

3. **`grammar:budget` and the grammar rebuild job**
   - What we know: neither is the registered evaluation or fetches a corpus; `grammar:budget` is a parse-quality budget over in-repo fixtures.
   - Recommendation (default): keep both; confirm with the team that they are not "gates" in the PRD 13 sense.

4. **How the hook token reaches Claude Code**
   - Options: (a) literal hook-only token written by `init` into `~/.claude/settings.json`; (b) `${GSD_ATLAS_HOOK_TOKEN}` with `allowedEnvVars`, the person exporting the variable; (c) a command forwarder that reads the token file (a process per call).
   - Recommendation (default): (a), with the hook token limited to the hook route and rotated by `init`; document the dotfile-sync risk.

5. **The detached host launch before FOUND-05**
   - What we know: the runner has `run` and `stream`, no detached start (`src/command-runner/real.ts` spawns without `detached`); FOUND-05 `start(spec)` is mapped to Phase 6.
   - Recommendation (default): add only an exact-shape built-in `gsd-atlas-host` with a detached launch in Phase 4, recorded as an amendment proposal to ADR 4; the general `start(spec)` stays in Phase 6.

6. **Does the CLI go through the resident host?**
   - Recommendation (default): yes, for one code path and one writer per store, with an in-process fallback only for tests and `gsd-atlas health` when the host cannot start.

7. **Profile concept: path, `type` name, human actor id, conflict default**
   - Recommendation (default): `okf/atlas/environment-profile.md`, `type: Environment Profile`; the `human:` id is typed by the person at confirm time (Atlas does not read an email from git config into the repository); `engines` sets the Node floor and `.nvmrc`/`@types/node` are shown as evidence and conflicts.

8. **Where the PRD §11 verdicts are recorded**
   - Recommendation (default): as OKF `type: Decision` concepts with `status: draft` under `okf/decisions/`, one per alpha part, so the team approves them like any other decision; the phase summary links them.

9. **Xcode's agent configuration in INTG-06 without a Mac in this phase**
   - What we know: `init` targets are `claude`, `cursor`, `codex`; Xcode's agent configuration path is unverified here.
   - Recommendation (default): add the Xcode target only where its path can be confirmed on a Mac (manual verification), otherwise carry it to Phase 9; Claude Code gets MCP, hooks and skills; Codex gets MCP and skills.

10. **What "cold" and "warm" mean for the hook round trip (GUIDE-16)**
    - Recommendation (default): cold = first hook call after the host starts, with the repository's tenant not yet open; warm = tenant open; measured on Linux and macOS CI with Node 24.16.0 and 26, reported in `status` and the phase summary, never asserted against a bound.

11. **Upgrade handoff**
    - Recommendation (default): a client whose build version differs from the running host's asks it to drain and exit, then re-elects.

12. **Persist the session ledger now or in Phase 5**
    - What we know: replay-same-verdict is Phase 4 (GUIDE-04); surviving a restart is Phase 5 (GUIDE-08).
    - Recommendation (default): persist from Phase 4 in a small SQLite file under the user state dir (`defaultStateDir`, `src/host/diagnostics.ts:467-478`), keyed by event id.

13. **Required status checks**
    - What we know: not readable from this environment.
    - Recommendation (default): a repository admin removes the gate checks when the jobs go; the plan carries this as a human action.

14. **MCP SDK bump 2.3.1 → 2.6.0 in this phase**
    - Recommendation (default): bump `server` (and `node` if used) together with a rerun of the MCP contract tests (`scripts/mcp-stdio.test.ts`, `scripts/parity.test.ts`), since the shim is rebuilt here anyway.

15. **Hook events registered in Phase 4**
    - Recommendation (default): PreToolUse on `Write|Edit|MultiEdit` (http), PreCompact (http, context only), SessionStart (command). No Stop hook until Phase 5's diff check and merged Stop verdict.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node.js >=24.16.0 | Everything (repo `engines`) | ✗ here (v22.24.0 installed) | 22.24.0 | CI matrix (24.16.0, 26) on Linux and macOS; local probes only |
| npm | install, scripts | ✓ | 10.9.9 | — |
| `node_modules` in gsd-atlas | tests | ✗ (no install approved) | — | Executor's environment installs with `npm ci --ignore-scripts` |
| git | Source Tree, tests | ✓ | 2.43.0 | — |
| Claude Code | manual hook verification | ✓ | 2.1.353 (>= 2.1.295 for `onFailure`) | — |
| curl | manual hook probes | ✓ | — | — |
| Codex CLI | INTG-06 detection test | ✗ | — | File-based detection with a temp home (existing `init` tests) |
| macOS | socket path limit, detached launch | ✗ here | — | `macos-latest` CI leg |
| GitHub API for this repo | reading required checks | ✗ (access not enabled) | — | Human action |

**Missing dependencies with no fallback:** none that block planning.
**Missing dependencies with fallback:** Node floor, macOS and installs are covered by CI; required-check edits need a person.

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | `node:test` with `node:assert/strict` (built in), coverage with c8 12.0.0 |
| Config file | none (`package.json` scripts) |
| Quick run command | `node --test "src/<module>/**/*.test.ts"` for the module a task touched |
| Full suite command | `npm run lint && npm run typecheck && npm run schema:check && npm test` |

### Phase Requirements → Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| FOUND-01 | No workflow runs `verify-prereg`, recall, corpus, size, freshness or precise gates, or fetches a corpus | unit (static YAML shape) | `node --test scripts/ci-config.test.ts` | ✅ exists, must be inverted |
| FOUND-02 | Second start joins; two simultaneous starts elect one; SIGKILLed host is replaced; stale socket handled | integration | `node --test "src/host-transport/**/*.test.ts"` | ❌ Wave 0 |
| FOUND-02 | Token required on every route; `Origin` and foreign `Host` rejected; socket dir 0700, token 0600 | integration | `node --test src/host-transport/security.test.ts` | ❌ Wave 0 |
| FOUND-03 | Claude Code payload fixture POSTed to the hook route returns valid JSON or empty 2xx; no process started per call (recording runner) | integration | `node --test src/host-transport/hook-route.test.ts` | ❌ Wave 0 |
| FOUND-04 | stdio client keeps working across a host restart between two calls | e2e (spawns bins) | `node --test scripts/host-resident-e2e.test.ts` | ❌ Wave 0 |
| FOUND-07 | Each touched part has a verdict record with evidence | manual review + file existence check | `node --test scripts/alpha-verdicts.test.ts` | ❌ Wave 0 |
| PROF-01 | Proposal from fixture repos (gsd-core-shaped: engines vs .nvmrc vs @types/node conflict; no node_modules; tsconfig extends) with evidence per field | unit | `node --test "src/rulebook/profile/**/*.test.ts"` | ❌ Wave 0 |
| PROF-01 | project-model reads target, lib, engines, .nvmrc, @types/node, still compiler-free | unit + lint | `node --test "src/project-model/**/*.test.ts" src/lint/boundaries.test.ts` | ✅ partial (extend) |
| PROF-03 | Confirm from `mcp` origin, from a hook, without TTY, or with a stale preview hash → `not_permitted`/refused; TTY person confirm writes | unit + CLI | `node --test src/cli/profile.test.ts "src/rulebook/profile/**/*.test.ts"` | ❌ Wave 0 |
| PROF-04 | Written concept parses as OKF (type present, human verification current, unknown keys kept) | unit | `node --test "src/rulebook/okf/**/*.test.ts"` | ❌ Wave 0 |
| PROF-05 | Unconfirmed: verdict `profile.status`, SessionStart context and `status` say advising only | integration | `node --test src/guide/tell.test.ts src/cli/hook.test.ts` | ❌ Wave 0 |
| PROF-07 | Changed input → proposed difference shown, confirmed profile still applied; edited confirmed file → unconfirmed | unit | `node --test src/rulebook/profile/drift.test.ts` | ❌ Wave 0 |
| GUIDE-01 | One MCP tool per intent from the schema; CLI and MCP JSON identical for the same request | integration | `node --test scripts/parity.test.ts src/guide/schema.test.ts` | ✅ parity exists (extend) |
| GUIDE-02 | Answers carry citations, tier, watermark, degraded, budget cut and cursor, fences | unit | `node --test src/guide/ask.test.ts` | ❌ Wave 0 |
| GUIDE-03 | `ask` leaves no durable write (store and ledger unchanged except consulted mark) | unit | `node --test src/guide/ask.test.ts` | ❌ Wave 0 |
| GUIDE-04 | Event kinds accepted; replayed id returns same verdict; redirect/escalate unconstructible without rule, way, facts (type tests) | unit + typecheck | `node --test src/guide/tell.test.ts && npm run typecheck` | ❌ Wave 0 |
| GUIDE-07 | No rules or stale facts → `proceed` with reason in `degraded` | unit | `node --test src/guide/tell.test.ts` | ❌ Wave 0 |
| GUIDE-11 | Same event via hook route, MCP and CLI → same verdict | integration | `node --test scripts/verdict-parity.test.ts` | ❌ Wave 0 |
| GUIDE-12 | Fixtures: host down (edit proceeds, outage logged and shown next SessionStart and `status`), timeout, malformed body, 401, 5xx | integration | `node --test src/hook-adapters/claude-code.test.ts src/cli/hook.test.ts` | ❌ Wave 0 |
| GUIDE-14 | SessionStart and PreCompact context content and size | unit | `node --test src/hook-adapters/claude-code.test.ts` | ❌ Wave 0 |
| GUIDE-15 | Skill text is process only (no facts, no rule text) | unit | `node --test scripts/skills.test.ts` | ✅ exists (extend) |
| GUIDE-16 | Verdict JSON Schema in `schemas/` matches zod source; round trip measured and printed, not asserted | unit + script | `npm run schema:check && node scripts/hook-roundtrip.ts` | ❌ Wave 0 |
| INTG-06 | `init` writes MCP, hooks, skills at user scope in a temp home; keeps foreign (gsd-core) entries; never writes in a repo; refuses unparseable files | unit | `node --test "src/cli/init*.test.ts"` | ✅ exists (extend) |

### Sampling Rate
- **Per task commit:** the quick run command for the module touched, plus `npm run lint` when a new module or import is added.
- **Per wave merge:** full suite command.
- **Phase gate:** full suite green on the CI matrix (Linux and macOS, Node 24.16.0 and 26) before `/gsd:verify-work`; manual Claude Code check listed in VALIDATION.md.

### Wave 0 Gaps
- [ ] `src/host-transport/` test files and a two-process election harness (spawns real host processes from a test in `scripts/`, since only `src/command-runner` may import `child_process`)
- [ ] Recorded Claude Code hook input fixtures (PreToolUse Write/Edit/MultiEdit, SessionStart, PreCompact) built from the documented shapes, with no repository text from any private project
- [ ] Fixture repositories for profile proposal (gsd-core-shaped conflict case, no `node_modules`, tsconfig `extends`, `.nvmrc` alias, unparseable `engines`)
- [ ] `scripts/ci-config.test.ts` inverted for FOUND-01
- [ ] `schemas/gsd-atlas-verdict.schema.json` generation added to `scripts/schema-lib.ts`
- [ ] `scripts/hook-roundtrip.ts` measurement script (prints, never fails on a bound)

## Security Domain

`security_enforcement` is on (ASVS level 1, block on high, from `.planning/config.json`).

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes | Bearer tokens from 0600 files; `crypto.randomBytes`; `timingSafeEqual`; separate hook-only token |
| V3 Session Management | partial | No user sessions; agent session ids come from hook payloads and are treated as untrusted identifiers |
| V4 Access Control | yes | Origin per request; `not_permitted` for agent confirmations; runner permissions per origin (`permissionsFor`) |
| V5 Input Validation | yes | zod strict schemas on hook bodies and requests; body size caps; repository text fenced as untrusted in context |
| V6 Cryptography | yes | Node `crypto` only; sha256 for event ids and confirmation hashes |
| V12 Files and Resources | yes | 0700 host dir, socket path length check, no write outside user scope except the person-confirmed OKF file |
| V14 Configuration | yes | Settings edits preserve foreign entries; no repository configuration written by `init` |

### Known Threat Patterns for a local loopback service

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Browser page POSTs to the loopback hook port (CSRF) | Spoofing / Tampering | Token header required (a browser cannot add `Authorization` cross-origin without a preflight the host refuses); reject any `Origin` header |
| DNS rebinding to 127.0.0.1 | Spoofing | Validate `Host` exactly |
| Another local user connects to the port or socket | Elevation | Token; socket directory 0700 |
| Hook token leaked via synced dotfiles | Information disclosure | Hook-only scope; rotation by `init` |
| Agent confirms its own profile | Elevation / Repudiation | TTY + preview hash + `cli` origin; `not_permitted` otherwise; PR review; Phase 5 CI check |
| Prompt injection through repository text in hook context | Tampering | Fence untrusted text with the per-response nonce (alpha `fence.ts`) |
| Oversized or slow hook bodies | Denial of service | Body cap, `headersTimeout`, `requestTimeout`; fail open on the agent side |
| Stale or hostile socket file at the expected path | Spoofing | Only the lease holder unlinks and binds; clients verify the hello and token before sending |

<sources>
## Sources

### Primary (HIGH confidence)
- code.claude.com/docs/en/hooks.md (read 2026-12-21): http hook fields, response handling, timeouts, `onFailure`, decision table, parallel execution, settings locations, matchers, deduplication.
- gsd-atlas at branch `gsd/milestone-v0.2-plan` (3f01291), read 2026-12-21: `src/bin/gsd-atlas-mcp.ts`, `src/bin/compose.ts`, `src/mcp-shim/*`, `src/host-client/*`, `src/host/types.ts`, `src/host/allow.ts`, `src/host/defaults.ts`, `src/host/diagnostics.ts`, `src/cli/allow.ts`, `src/cli/init.ts`, `src/cli/init-targets.ts`, `src/query/tools.ts`, `src/query/envelope.ts`, `src/facts/request.ts`, `src/project-model/types.ts`, `src/command-runner/spec.ts`, `src/command-runner/builtins.ts`, `src/fact-store/lease.ts`, `src/fact-store/location.ts`, `eslint.config.js`, `src/lint/boundaries.test.ts`, `scripts/ci-config.test.ts`, `.github/workflows/ci.yml`, `nightly.yml`, `package.json`, `skills/gsd-atlas/SKILL.md`, `docs/AGENT-INTEGRATION.md`.
- gsd-core clone at 8360464 (read 2026-12-21): `package.json`, `.nvmrc`, `tsconfig.json`, `tsconfig.build.json`, `capabilities/claude/capability.json`, `capabilities/*/capability.json` (`"hooks": []`), `src/capability-lifecycle.cts:700-800`, `src/capability-trust.cts:545-580`.
- npm registry (2026-12-21): `@modelcontextprotocol/server` 2.6.0, `node` 2.1.3, `client` 2.6.0, `sdk` 1.32.3, `zod` 4.6.7, `yaml` 2.9.1, `semver` 7.8.6, `proper-lockfile` 4.1.2.
- Local probes (2026-12-21, Node 22.24.0, Linux): Unix socket and loopback HTTP round trips; `EADDRINUSE` on a leftover socket path; `node -e 0` start time.
- Context7 `/modelcontextprotocol/typescript-sdk` (v2 `serveStdio`, `registerTool`, zod input schema).

### Secondary (MEDIUM confidence)
- cloud.google.com blog "Introducing OKF v0.3" (stored copy): current verifications, `x-<producer>-<name>`, skipped files, path resolution, actor prefixes.
- GoogleCloudPlatform OKF SPEC.md v0.2 (stored copy, repository deprecated): required `type`, status values, `generated`, `verified`.
- `.planning/research/STACK.md`, `ARCHITECTURE.md`, `PITFALLS.md`, `SUMMARY.md` (milestone research, 2026-12-21).
- docs/adr 3, 4, 12, 13, 15, 16, 23, 30, 31, 32, 33, 39 and their 2026-12-21 amendments; docs/PRD.md.

### Tertiary (LOW confidence, needs validation)
- Skill install paths for Claude Code, Codex and Xcode (not read today).
- Whether settings `env` feeds hook header interpolation.
</sources>

<metadata>
## Metadata

**Research scope:**
- Core technology: resident Node host, Unix socket and loopback HTTP, Claude Code hooks
- Ecosystem: MCP TypeScript SDK v2, zod, yaml, semver, OKF v0.3
- Patterns: election by SQLite lease, seam-preserving transport swap, schema-generated surfaces, person-only confirmation, user-scope installs
- Pitfalls: silent fail-open, host lifetime, origin, version skew, token delivery, CI shape tests, required checks, profile conflicts

**Confidence breakdown:**
- Standard stack: HIGH - all in repo or verified on the registry today
- Architecture: MEDIUM-HIGH - built on verified alpha seams; election and launch details need the Wave 0 tests on both OSes
- Pitfalls: HIGH for hook semantics and CI shape tests (read today); MEDIUM for token delivery and skill paths
- Code examples: MEDIUM - sketches over verified shapes; Atlas-side names are proposals

**Steps skipped:** the gsd-tools CLI (`gsd_run`) is not available, so `init.phase-op`, `graphify status/query`, `research-plan`, `research-store put`, `classify-confidence`, `package-legitimacy check` and the commit step were not run; their equivalents were done by reading files, `npm view`, Context7 and web reads.

**Research date:** 2026-12-21
**Valid until:** the alpha code on this branch changes, or the Claude Code hooks reference changes (re-read it before the hook adapter lands; it changes often)
</metadata>

---

*Phase: 04-resident-guide-hook-path-and-environment-profile*
*Research completed: 2026-12-21*
*Ready for planning: yes*
