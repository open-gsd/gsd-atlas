---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 08
subsystem: api
tags: [claude-code, hooks, loopback-http, bearer-token, fail-open, zod]

requires:
  - phase: 04-resident-guide-hook-path-and-environment-profile (plan 02)
    provides: "Guide contract through host-client, eventId, lint walls"
  - phase: 04-resident-guide-hook-path-and-environment-profile (plan 04)
    provides: "hook token files, tokensEqual, rotateHookToken"
provides:
  - "serveHookRoute: POST /hooks/<surface>/<event> on 127.0.0.1 behind the hook token"
  - "Claude Code adapter: toTellEvent, toPreToolUseResponse, sessionStartOutput, preCompactOutput, createClaudeCodeHookHandler"
  - "claudeHookOutputSchema, the output model the adapter tests check against"
  - "DEFAULT_HOOK_PORT, HOOK_ROUTE_PREFIX, HOOK_MAX_BODY_BYTES, HOOK_COMMAND_TIMEOUT_MS"
affects: [04-10, 04-12, 04-13]

actuals:
  tokens: 13747
  tasks: 3
  commits: 6
commits: 6
plan_head_before: c37f2c59bbebeca4db3ec4add947866f5f0775a3
plan_head_after: 442e86f7f5ff651e836a495b096a3d86ee00ce57

tech-stack:
  added: []
  patterns:
    - "Every bad input fails open: the route refuses with an empty non-2xx, the adapter answers an empty 200"
    - "The hook token is cached by inode, size and modification time, so rotation needs no restart"

key-files:
  created:
    - src/host-transport/hook-route.ts
    - src/host-transport/hook-route.test.ts
    - src/hook-adapters/claude-code.ts
    - src/hook-adapters/claude-code-output.ts
    - src/hook-adapters/index.ts
    - src/hook-adapters/claude-code.test.ts
    - src/hook-adapters/__fixtures__/claude-code/
  modified:
    - src/host-transport/defaults.ts
    - src/host-transport/index.ts

key-decisions:
  - "The hook body cap is 1 MiB, the same as the socket's"
  - "A block is always translated to a denial; keeping blocks away while advising_only is true is the Guide's work"
  - "The adapter keeps every output under 10,000 characters itself, measured on the whole JSON body"
  - "An unreachable variant puts the reason last, so that a cut never removes the statement that edits are not blocked"

requirements-completed: [FOUND-03, GUIDE-12, GUIDE-11]

coverage:
  - id: D1
    description: "A PreToolUse payload POSTed with the hook token becomes one tell request and an accepted body"
    requirement: GUIDE-11
    verification:
      - kind: integration
        ref: "src/host-transport/hook-route.test.ts#the edit fixture POSTed with the hook token becomes one tell and an accepted answer"
        status: pass
      - kind: unit
        ref: "src/hook-adapters/claude-code.test.ts#edit fixture becomes one tell and an accepted body"
        status: pass
    human_judgment: false
  - id: D2
    description: "The route refuses a wrong token, the client token, an Origin, a foreign Host, an oversized body and a stalled client, and takes a rotated token without a restart"
    requirement: FOUND-03
    verification:
      - kind: integration
        ref: "src/host-transport/hook-route.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "Malformed payloads, unknown tools and a host that fails give an empty success"
    requirement: GUIDE-12
    verification:
      - kind: unit
        ref: "src/hook-adapters/claude-code.test.ts#malformed payload fails open"
        status: pass
      - kind: unit
        ref: "src/hook-adapters/claude-code.test.ts#a host that rejects, refuses or answers nonsense fails open"
        status: pass
    human_judgment: false
  - id: D4
    description: "SessionStart and PreCompact outputs, with their Atlas-unreachable variants, under 10,000 characters"
    requirement: GUIDE-12
    verification:
      - kind: unit
        ref: "src/hook-adapters/claude-code.test.ts#unreachable session start says edits are not blocked"
        status: pass
      - kind: unit
        ref: "src/hook-adapters/claude-code.test.ts#every session output stays under 10,000 characters and marks the cut"
        status: pass
    human_judgment: false
  - id: D5
    description: "Claude Code itself accepts the route's answers and the printed outputs"
    verification: []
    human_judgment: true
    rationale: "The payloads and the output model are written from the documented shapes; no Claude Code session was run"

duration: 10min
completed: 2026-12-23
status: complete
---

# Phase 4 Plan 08: Claude Code hook path Summary

**A loopback hook route behind the hook-only token, and a Claude Code adapter that turns hook payloads into `tell` events and verdicts into hook output, failing open on every bad input.**

## Performance

- **Duration:** about 10 min from the first RED commit; the reading before it was not timed
- **First RED commit:** 2026-12-23T00:04:17Z
- **Completed:** 2026-12-23
- **Tasks:** 3
- **Files modified:** 17

## Task Commits

1. **Task 1: tracer, one edit through the route** - `8b19978` (test), `dd6ba04` (feat)
2. **Task 2: fail-open cases** - `b8bd6bb` (test), `893998a` (feat)
3. **Task 3: SessionStart and PreCompact outputs** - `322f211` (test), `442e86f` (feat)

## TDD evidence

`gsd_run check tdd-red-evidence` returned RED_EVIDENCE_OK before each implementation, against uncommitted stubs where a file would not otherwise load.

- **Task 1:** `edit fixture becomes one tell and an accepted body` failed with `0 !== 1`: no Request reached the host.
- **Task 2:** `Origin header is refused` failed with `200 !== 403`.
- **Task 3:** `unreachable session start says edits are not blocked` failed on an empty body. The first run failed inside `JSON.parse` instead, so the test helper was given an assertion and the evidence was recorded again.

## Verification

- Task 1: 4 tests pass; typecheck and lint pass. Tracer gate: the tests passed again after the commit.
- Task 2: 24 tests pass; typecheck and lint pass.
- Task 3: the two test files, 30 tests pass; typecheck, lint and `npm run schema:check` pass.
- `npm test` (temporary HOME and XDG): **exit 1**, 5393 tests, 5389 pass, 1 fail, 3 skipped. The failure was `timeout: kills a slow child within 2 seconds` in scripts/eval/claude-session.test.ts, part of the retired evaluation. That file passed 52 of 52 when run again. The full suite was not run a second time, so "`npm test` exits 0" is not shown by one clean run.
- Acceptance count of `permissionDecision: allow` in the adapter: 0, run on the Task 1 version. A re-run on the final file was refused by a local hook on this machine and was not retried. The output model accepts only `deny`, and the `never allow` and `every output passes the Claude Code output model` cases pass on the final file.

## Decisions Made

See `key-decisions`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The HTTP tracer is in the transport test**
- **Found during:** Task 1
- **Issue:** Lint does not let a hook-adapters test import host-transport.
- **Fix:** The POST over HTTP is tested in src/host-transport/hook-route.test.ts; the adapter case of the same fixture calls the handler.
- **Committed in:** `8b19978`

**2. [Rule 2 - Missing functionality] A body deadline and a close that waits**
- **Found during:** Task 2
- **Issue:** Node stops enforcing `requestTimeout` once a server is closing, and closing every connection at once would drop an answer in flight.
- **Fix:** The route keeps its own body deadline, and `close()` waits for the requests in flight.
- **Committed in:** `893998a`

### Other differences

- src/host-transport/hook-route.ts has its own `readBody`, much like the one in server.ts, which is not in this plan's file list.
- The adapter holds its own 10,000 limit: `CONTEXT_MAX_CHARS` is not re-exported through host-client.
- The handler answers only `claude-code/pre-tool-use`; another surface or event gets 404.
- Context7 was not available, so the payload shapes were not checked again against current docs. They come from the plan and 04-RESEARCH.md. The MultiEdit `edits[].new_string` shape is not in the research.

**Total deviations:** 2 auto-fixed. **Impact:** no change to a contract; no new package.

## Notes for later plans

- **Repeated session events replay (plans 04-10, 04-12):** SessionStart and PreCompact payloads carry no per-call id. Two compactions in one session with identical payloads get the same event id, so the second gets the stored verdict, with its old profile status and outage note.
- `serveHookRoute` returns `{ listening: false, error: 'EADDRINUSE', port }` for a taken port. For `status`, the route's `diagnostics()` gives `hook_token_unreadable` and the handler's gives `malformed`.
- A payload over 1 MiB gets 413, so that edit goes unchecked, and nothing counts it. A host that fails is not counted either.
- The session's `worktree` is the payload's `cwd`, which can be a subdirectory, and a path outside it starts with `../`.
- The handler sets no time limit on `HostClient.handle`; the agent host's own hook timeout covers it.
- A denial carries rule and fact text unfenced. Phase 5, which adds rules, should decide how repository text is fenced there.

## Threat Flags

| Flag | File | Description |
|------|------|-------------|
| threat_flag: spoofing | src/host-transport/hook-route.ts | Any local user can listen on the fixed port while the host is down or before it binds. Claude Code would then send that program the hook token and the proposed file content, and take its answer as context or a denial. The plan's threat register does not cover it. |

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

Plan 04-10 can mount the route with the handler, and plan 04-12 can print the two session outputs. FOUND-03, GUIDE-12 and GUIDE-11 are shared with later plans: `requirements.ready-ids` reports all three as blocked, so REQUIREMENTS.md is unchanged.

## Self-Check: PASSED
