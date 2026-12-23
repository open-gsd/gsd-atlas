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
affects: [04-28, phase-04-verification, GUIDE-12]

actuals:
  tokens: 2682
  tasks: 1
  commits: 2
commits: 2
plan_head_before: 1f58d705090b964c977ec5a5f868d4057dcc7653
plan_head_after: 07c8f151f0b0223642c801d270d1d201110483d6

tech-stack:
  added: []
  patterns:
    - "A response that closes with writableFinished false, on a route that is not closing, is a caller that was never answered"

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
  - "The kept-alive case on a stuck host is named as a limit in the docs and left open in the defect ledger, not fixed here"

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
  - id: D3
    description: "The CLI reference says when a hung host's hook calls are recorded and names the cases that are not"
    verification:
      - kind: integration
        ref: "scripts/docs-reference.test.ts"
        status: pass
    human_judgment: true
    rationale: "The test compares commands, flags and codes with the code, not this wording. A reader has to judge whether the limits are complete and clear."

duration: 4min
completed: 2026-12-23
status: complete
---

# Phase 4 Plan 25: Hook calls a hung host never answered Summary

**A `PreToolUse` call that Claude Code gave up on a hung host is now logged as a `timeout` outage when that host runs again, except in one measured case that the docs name.**

## Performance

- **Duration:** 4 min from the test commit to the last code commit
- **Completed:** 2026-12-23
- **Tasks:** 1
- **Files modified:** 5, and the defect ledger

## Task Commits

1. **Task 1 (tracer)**: `e73ba92` (test), `07c8f15` (feat)

The tracer's verify command is automated only and passed on the final tree, so no checkpoint was raised. The plan has no expansion task.

## A limit the plan's measurement did not cover

The plan measured a paused host (SIGSTOP). The agent also measured a host whose event loop was blocked, with a script outside the repository against `serveHookRoute` on macOS, Node 26.13.1. Each call was given up after 300 ms.

| Hang | Connection | Length of hang | Recorded |
|------|------------|----------------|----------|
| paused (SIGSTOP) | new, or left open by an earlier call | 0.5 s and 7 s | yes, all four |
| event loop blocked | new | 0.5 s and 7 s | yes, both |
| event loop blocked | left open by an earlier call | 0.5 s | yes |
| event loop blocked | left open by an earlier call | 7 s | **no** |

In the last row Node's 5 second keep-alive timer runs before the waiting request is read, and closes the connection as idle. Nothing shows that outage: the host did not die, so the next host reports nothing either.

- Whether Claude Code reuses a connection between hook calls was not checked. Linux was not measured.
- The plan's first truth is therefore not met in this case. The plan's done criterion allows a case to be named as a limit, so `docs/reference/cli.md` names it, and `.planning/WINDOWS.md` holds it as entry 3 (`unmet-truth`). While that entry is open the ledger counts it against `/gsd-ship`.
- One possible fix, not tried: take over the server's `timeout` event and destroy an idle connection only after bytes already waiting on it have been read.

## Decisions Made

See `key-decisions`. The log line holds `at`, `surface` and `reason` only; the e2e checks its keys.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] The docs name two limits the plan's list did not have**
- **Found during:** Task 1
- **Issue:** The plan forbids docs that say every unanswered edit hook is recorded. Its list left out a host that is shutting down (its own condition in the code) and the measured case above.
- **Fix:** Both are named in the `gsd-atlas status` section. The `gsd-atlas hook` bullet says some calls are not recorded and links there.
- **Files modified:** docs/reference/cli.md
- **Committed in:** `07c8f15`

**2. [Rule 2 - Missing critical] Two cases beyond the plan's behavior list**
- **Found during:** Task 1
- **Issue:** The plan's truth about several calls in one hang, and the path half of "accepted", had no case.
- **Fix:** The unit tests give up two calls in turn and expect two reports, and give up a call with the right token on a wrong path and expect none.
- **Files modified:** src/host-transport/hook-route.test.ts
- **Committed in:** `e73ba92`

---

**Total deviations:** 2 (docs wording, test coverage).
**Impact on plan:** None on the code planned. No existing assertion changed.

## Issues Encountered

A guard refused one shell command that searched indexed source. The counts were taken through CodeGraph, the route the guard named, and the commit then ran unchanged.

## TDD Gate Compliance

`test` commit before `feat` commit. Both RED runs were classified `RED_EVIDENCE_OK`. Semantic assessment: each target failed on the planned assertion (no report from the route; no pending outage after the host resumed). The case for calls that record nothing passed before the implementation, as a negative case does.

## Verification

- Task command: 60 of 60 passed; `npm run typecheck` exit 0.
- Acceptance: one pending outage with `last_reason` `timeout` after SIGCONT (e2e); an answered call leaves the log empty (e2e); refused calls do not call `onUnanswered` (unit).
- `npx eslint` on the changed `.ts` files: 0 errors; `scripts/host-outage-e2e.test.ts` is outside the lint configuration.
- The full suite, `npm run lint` and `npm run schema:check` were not run; the plan leaves them to the end of plan 04-28.
- The test file's last check found no host left running.

## Known Stubs

None.

## User Setup Required

None.

## Self-Check: PASSED

The two task commits are on the branch and the summary is on disk.
