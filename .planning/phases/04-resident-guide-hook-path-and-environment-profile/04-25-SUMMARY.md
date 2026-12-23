---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 25
subsystem: host
tags: [resident-host, hook-route, outage-log, gap-closure]

requires:
  - phase: 04-24
    provides: guide.outages.pending, so a line appended to outage.log shows in status
provides:
  - ServeHookRouteOptions.onUnanswered, called for an accepted hook call whose connection closed before its answer was sent
  - a `{ surface: hook, reason: timeout }` outage line written by the resident host for each such call
  - a hook route that keeps no connection open after an answer
affects: [04-28, phase-04-verification, GUIDE-12]

actuals:
  tokens: 3309
  tasks: 1
  commits: 6
commits: 6
plan_head_before: 1f58d705090b964c977ec5a5f868d4057dcc7653
plan_head_after: bcd0be8e2de426380bcc98d926a896e99512da96

tech-stack:
  added: []
  patterns:
    - "A response that closes with writableFinished false, on a route that is not closing, is a caller that was never answered"
    - "Every answer of the hook route says connection: close, so no idle timer can drop a call before it is read"

key-files:
  created: []
  modified:
    - src/host-transport/hook-route.ts
    - src/host-transport/hook-route.test.ts
    - src/bin/gsd-atlas-host.ts
    - scripts/host-outage-e2e.test.ts
    - docs/reference/cli.md
    - .planning/WINDOWS.md

key-decisions:
  - "A call counts once its token and path pass, so a caller without the current hook token can not write a log line"
  - "A call the host itself cuts off for a stalled body while it serves is recorded too: it was accepted and never answered"
  - "The hook route keeps no connection open: a kept one could be closed as idle, with the next call unread, after the host was stuck"

requirements-completed: [GUIDE-12]

coverage:
  - id: D1
    description: "A hook call a paused host never answered shows in status and in the next session context as a timeout"
    requirement: "GUIDE-12"
    verification:
      - kind: e2e
        ref: "scripts/host-outage-e2e.test.ts#an edit hook that a paused host never answered shows in status and in the next session"
        status: pass
      - kind: unit
        ref: "src/host-transport/hook-route.test.ts#a caller that gives up while the handler works is reported, once for each such call"
        status: pass
      - kind: unit
        ref: "src/host-transport/hook-route.test.ts#a caller that gives up in the middle of its body is reported once"
        status: pass
    human_judgment: false
  - id: D2
    description: "Answered calls, refused calls and calls that end because the route is closing record nothing"
    requirement: "GUIDE-12"
    verification:
      - kind: unit
        ref: "src/host-transport/hook-route.test.ts#an answered call, a refused one and a given-up one with a wrong token or path are not reported"
        status: pass
      - kind: unit
        ref: "src/host-transport/hook-route.test.ts#a call that close() ends is not reported; the same call cut off while the route serves is"
        status: pass
    human_judgment: false
  - id: D4
    description: "Every answer of the hook route closes its connection, so a second call during a long block is still seen"
    requirement: "GUIDE-12"
    verification:
      - kind: unit
        ref: "src/host-transport/hook-route.test.ts#keeps none open: every answer says connection: close, and each call arrives on a new connection"
        status: pass
      - kind: manual_procedural
        ref: "script outside the repository: second call of a keep-alive client, event loop blocked 7 s, recorded 1"
        status: pass
    human_judgment: false
  - id: D3
    description: "The CLI reference says when a hung host's hook calls are recorded and names the cases that are not"
    verification:
      - kind: integration
        ref: "scripts/docs-reference.test.ts"
        status: pass
    human_judgment: true
    rationale: "The test compares commands, flags and codes with the code, not this wording. A reader has to judge whether the limits are complete and clear."

duration: 9min
completed: 2026-12-23
status: complete
---

# Phase 4 Plan 25: Hook calls a hung host never answered Summary

**A `PreToolUse` call that Claude Code gave up on a hung host is now logged as a `timeout` outage when that host runs again, also when an earlier call had been answered.**

## Performance

- **Duration:** 9 min from the first test commit to the last docs commit
- **Completed:** 2026-12-23
- **Tasks:** 1
- **Files modified:** 5, and the defect ledger

## Task Commits

1. **Task 1 (tracer)**: `e73ba92` (test), `07c8f15` (feat)
2. **Gap found in Task 1, closed before the merge**: `5a7a457` (test), `58e167e` (fix), `bcd0be8` (docs and ledger)

`f676036` is the first version of this summary.

The tracer's verify command is automated only and passed on the final tree, so no checkpoint was raised. The plan has no expansion task.

## A gap the plan's measurement did not cover, and its fix

**Finding.** The plan measured a paused host (SIGSTOP). The agent also measured a host whose event loop was blocked, with a script outside the repository against `serveHookRoute` on macOS, Node 26.13.1, each call given up after 300 ms. A call on a connection that an earlier call had left open, with the loop blocked for 7 s, was not recorded: Node's 5 second keep-alive timer closed the connection as idle before the call was read. A new connection, a 0.5 s block and a paused host were all recorded.

**Fix.** Every answer of the route, refusals and errors included, now says `connection: close` (`58e167e`), so each call arrives on a new connection. The Unix socket server is unchanged. The one answer Node writes by itself and keeps open, `417` for an `Expect` header other than `100-continue`, is not covered; a hook call sends no such header.

**Measured again**, by hand, against the fixed route (same machine, Node and script, loop blocked 7 s, the second call of a keep-alive client):

| | Second call's connection | Recorded |
|---|---|---|
| before the fix | the one the first call left open | 0 |
| after the fix | a new one | 1 |

**A narrower case remains.** A connection that the host has accepted but not yet read when it gets stuck for more than 5 seconds is not recorded: Node's header timeout ends it before the call is parsed. The same script measured 0 recorded at 7 s and 1 at 2 s. It needs the block to start between the accept and the first read, and it was produced by connecting first and sending after the block began, not seen on the real host. `docs/reference/cli.md` names it in place of the fixed limit. It has no ledger entry.

Linux was not measured. Entry 3 of `.planning/WINDOWS.md`, the kept-connection case, was marked fixed with `gsd-tools windows fixed 3`.

## Decisions Made

See `key-decisions`. The log line holds `at`, `surface` and `reason` only; the e2e checks its keys.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] The docs name two limits the plan's list did not have**
- **Found during:** Task 1
- **Issue:** The plan forbids docs that say every unanswered edit hook is recorded. Its list left out a host that is shutting down (its own condition in the code) and the measured case above.
- **Fix:** Both are named in the `gsd-atlas status` section. The `gsd-atlas hook` bullet says some calls are not recorded and links there. The measured kept-connection limit was later removed with its fix, and the narrower one named instead.
- **Files modified:** docs/reference/cli.md
- **Committed in:** `07c8f15`, `bcd0be8`

**2. [Rule 2 - Missing critical] Two cases beyond the plan's behavior list**
- **Found during:** Task 1
- **Issue:** The plan's truth about several calls in one hang, and the path half of "accepted", had no case.
- **Fix:** The unit tests give up two calls in turn and expect two reports, and give up a call with the right token on a wrong path and expect none.
- **Files modified:** src/host-transport/hook-route.test.ts
- **Committed in:** `e73ba92`

**3. [Rule 1 - Bug] A kept connection could lose an unanswered call**
- **Found during:** Task 1, closed on the orchestrator's instruction before the merge
- **Issue:** See the section above. The plan's first truth was not met in that case.
- **Fix:** `connection: close` on every answer of the route.
- **Files modified:** src/host-transport/hook-route.ts, src/host-transport/hook-route.test.ts
- **Committed in:** `5a7a457`, `58e167e`

---

**Total deviations:** 3 (one bug, docs wording, test coverage).
**Impact on plan:** One header added to the route's answers. No existing assertion changed.

## Issues Encountered

A guard refused one shell command that searched indexed source. The counts were taken through CodeGraph, the route the guard named, and the commit then ran unchanged.

## TDD Gate Compliance

Each `test` commit comes before its `feat` or `fix` commit. All three RED runs were classified `RED_EVIDENCE_OK`; the third failed on the kept and reused connection. Semantic assessment: each target failed on the planned assertion (no report from the route; no pending outage after the host resumed). The case for calls that record nothing passed before the implementation, as a negative case does.

## Verification

- Task command, on the final code: 61 of 61 passed; `npm run typecheck` exit 0.
- `src/host-transport`, `src/bin` and `scripts/hook-command-e2e.test.ts`: 142 of 142 passed.
- Acceptance: one pending outage with `last_reason` `timeout` after SIGCONT (e2e); an answered call leaves the log empty (e2e); refused calls do not call `onUnanswered` (unit).
- `npx eslint` on the changed `.ts` files: 0 errors; `scripts/host-outage-e2e.test.ts` is outside the lint configuration.
- The full suite, `npm run lint` and `npm run schema:check` were not run; the plan leaves them to the end of plan 04-28.
- The test file's last check found no host left running.

## Known Stubs

None.

## User Setup Required

None.

## Self-Check: PASSED

The task and gap commits are on the branch and the summary is on disk.
