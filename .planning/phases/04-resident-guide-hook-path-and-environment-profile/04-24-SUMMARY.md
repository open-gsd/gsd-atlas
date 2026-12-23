---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 24
subsystem: host
tags: [resident-host, outage-log, status, gap-closure]

requires:
  - phase: 04-12
    provides: the outage log, takeOutages and the Guide's outageCounts
  - phase: 04-20
    provides: the guide part of status and the host's own outage lines
provides:
  - pendingOutages, lastToldOutage and keepLastTold in src/host-transport
  - guide.outages.pending in status and atlas_status, and its text line
  - last-outage.json in the host directory, so the last outage told outlives a restart
affects: [04-25, phase-04-verification, GUIDE-12]

actuals:
  tokens: 6179
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 89bdd246107b3de18b01b3dc4403d0034fbec1ed
plan_head_after: 0a1e064d099ac06ef19fbea69f096da5b4419763

tech-stack:
  added: []
  patterns:
    - "The outage log is the only state of an outage: pending while the line is in it, told once the log was renamed away"

key-files:
  created: []
  modified:
    - src/host-transport/outage.ts
    - src/host-transport/outage.test.ts
    - src/host-transport/index.ts
    - src/host/guide.ts
    - src/host/status-guide.test.ts
    - src/host/read-only.test.ts
    - src/query/types.ts
    - src/query/status.ts
    - src/query/status.test.ts
    - scripts/host-outage-e2e.test.ts
    - scripts/hook-command-e2e.test.ts
    - docs/reference/cli.md
    - okf/decisions/alpha-verdict-host.md

key-decisions:
  - "The last outage told is a file of its own, last-outage.json, because older hosts refuse a host record with an unknown key"
  - "An outage counts as told when a host takes the log for a session; count is per host, the last outage told is not"

requirements-completed: [GUIDE-12]

coverage:
  - id: D1
    description: "status shows the outages that wait in the log, takes nothing, and the next session is still told"
    requirement: "GUIDE-12"
    verification:
      - kind: e2e
        ref: "scripts/host-outage-e2e.test.ts#status shows the outage that waits after a kill, takes nothing, and the next session is still told"
        status: pass
      - kind: e2e
        ref: "scripts/hook-command-e2e.test.ts#stopped host: edits are not blocked and the outage shows next session"
        status: pass
      - kind: unit
        ref: "src/host-transport/outage.test.ts#what waits is read without being taken, in the order it was written"
        status: pass
    human_judgment: false
  - id: D2
    description: "The text of status names the waiting outage, and the CLI reference describes it"
    requirement: "GUIDE-12"
    verification:
      - kind: unit
        ref: "src/query/status.test.ts#names the outages no session has been told of yet, last, and only while some wait"
        status: pass
      - kind: integration
        ref: "scripts/docs-reference.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "The last outage told stays visible after a host restart"
    requirement: "GUIDE-12"
    verification:
      - kind: e2e
        ref: "scripts/host-outage-e2e.test.ts#status shows the outage that waits after a kill, takes nothing, and the next session is still told"
        status: pass
      - kind: unit
        ref: "src/host-transport/outage.test.ts#the last outage told is kept in a file of its own, the newest only"
        status: pass
    human_judgment: false
  - id: D4
    description: "The draft host verdict record says how its answered questions were answered and asks what is open"
    verification:
      - kind: integration
        ref: "scripts/alpha-verdicts.test.ts"
        status: pass
    human_judgment: true
    rationale: "The test checks the form of the record. Whether the wording reports the team's answers correctly needs a reader."

duration: 5min
completed: 2026-12-23
status: complete
---

# Phase 4 Plan 24: Outages that wait, and the last one told Summary

**`gsd-atlas status` now shows an outage as soon as a host answers, without taking it from the next session, and the last outage told survives a host restart.**

## Performance

- **Duration:** 5 min from the first test to the last commit
- **Completed:** 2026-12-23
- **Tasks:** 3
- **Files modified:** 13

## Task Commits

1. **Task 1 (tracer)**: `20dea02` (test), `12cdeac` (feat)
2. **Task 2**: `8e6d8d5` (test), `cb7c022` (feat)
3. **Task 3**: `cdad764` (test), `0a1e064` (feat)

The tracer gate was run after Task 1 (host outage and hook command e2e, 11 of 11 passed) before Task 2 started.

## What `status` shows

- **While an outage waits:** the outages line is as before, and one more line comes last, `outages no session has been told of yet: <n>, last <reason> at <time>[, no host from <since>]`. In JSON it is `guide.outages.pending`.
- **After a restart:** `outages: none told to a session by this host; the last one told was <reason> at <time>[, no host from <since>]`, with `count` 0.

## For plan 04-25 and the verifier

- A line appended to `outage.log` shows in `pending` with no further change.
- The last outage told is written when the host takes the log, before the answer reaches the session. A host that answers too late for the hook's time bound still records it as told. `status` then shows it, although that session's context did not.
- `since` in a kept outage carries over to a later host until a told outage names a newer window.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] No test covered the hook command's outage in `status`**
- **Found during:** Task 1
- **Issue:** The plan's truth about a command hook that could not connect had no case in any task.
- **Fix:** The stopped-host case in `scripts/hook-command-e2e.test.ts` now also runs `status --json` and checks that both logged outages are pending before the session is told. A small `cli` helper was added to that test's world.
- **Files modified:** scripts/hook-command-e2e.test.ts
- **Committed in:** `20dea02`

---

**Total deviations:** 1 (test coverage only).
**Impact on plan:** None on the code built.

The existing assertions that changed are the ones the plan names.

## Noted, not done

- From reading the code, not tested: a named pipe put where `outage.log` or `last-outage.json` belongs would block the read. `takeOutages` already opened the log this way; `status` now reads both as well. The host directory is private to the user.

## TDD Gate Compliance

Each task has its `test` commit before its `feat` commit. The three RED runs were classified `RED_EVIDENCE_OK`, on assertion failures in the target test. The new cases in `src/host-transport/outage.test.ts` failed at first only because the exports did not exist, so they were not used as RED evidence.

## Verification

- Task 1 command: 108 of 108 passed; `npm run typecheck` exit 0.
- Task 2 command: 82 of 82 passed; `npm run typecheck` exit 0.
- Task 3 command: 156 of 156 passed; `npm run typecheck` exit 0.
- After the last commit, `src/host-transport`, `src/host`, `src/bin`, `scripts/host-*.test.ts` and the alpha verdict test: 441 of 441 passed.
- `npx eslint` on the changed `.ts` files: 0 errors; the two `scripts/` e2e files are outside the lint configuration.
- The full suite, `npm run lint` and `npm run schema:check` were not run; the plan leaves them to the end of plan 04-28.
- No host from this worktree was left running.

## Known Stubs

None.

## User Setup Required

None.

## Self-Check: PASSED

The six task commits are on the branch and the summary is on disk.
