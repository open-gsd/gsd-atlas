---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 08
subsystem: tenant
tags: [idle, maintenance, integrity-check, history, governor]

requires:
  - phase: 06-code-map-codegraph-adapter-and-code-history
    provides: "plans 06-02 and 06-04: the Working Set, sleep and forget of worktrees in idle time"
provides:
  - "Idle rounds and the look for unused worktrees wait for the start-up, a wake, a build, a maintenance request and a sync"
  - "The integrity check of the store runs once in 24 hours of host time, and after a crash or a takeover"
  - "Tests that a question about an old commit takes no writer slot of the repository's store"
affects: [idle-work, store-upkeep, history]

tech-stack:
  added: []
  patterns:
    - "IdleMaintainer asks `busy()` when a round is due and at each of its checks"
    - "MaintenanceOptions.checkIntervalMs with the meta row checked_at"

key-files:
  created: []
  modified:
    - src/tenant/idle.ts
    - src/tenant/create.ts
    - src/fact-store/lifecycle.ts
    - src/fact-store/maintain.ts
    - src/fact-store/open.ts
    - src/fact-store/store.ts
    - src/fact-store/types.ts
    - src/tenant/idle.test.ts
    - src/tenant/startup.test.ts
    - src/tenant/idle-compaction.test.ts
    - src/fact-store/maintain.test.ts
    - src/fact-store/fact-store.test.ts
    - src/host/slots.test.ts

key-decisions:
  - "Other work holds back the sleep-check timer as well as the idle round; the looks that an event asks for (open, takeover, a worktree git no longer lists) are not held back."
  - "Only a check that passes records its time. A crash found at open or takeover, and a failed check, remove the record."
  - "A check without an interval (`maintain check`) runs at once; a check that is not due answers ok with no problems."

patterns-established:
  - "A request that must hold idle work back takes its worktree through holdForWork"

requirements-completed: [MAP-14]

coverage:
  - id: D1
    description: "No idle round and no look for unused worktrees starts beside a start-up, a wake, a build or a sync; a round stops at its next step when such work starts"
    requirement: MAP-14
    verification:
      - kind: integration
        ref: "src/tenant/idle.test.ts#no idle step starts while a sync runs"
        status: pass
      - kind: integration
        ref: "src/tenant/idle.test.ts#a sync that starts during a round stops it at its next step"
        status: pass
      - kind: integration
        ref: "src/tenant/idle.test.ts#a queued or a running job of the Indexer holds the round back too"
        status: pass
      - kind: integration
        ref: "src/tenant/idle.test.ts#a wake under way stops a round and keeps the next one from starting"
        status: pass
      - kind: integration
        ref: "src/tenant/idle.test.ts#no idle step starts while a build runs"
        status: pass
      - kind: integration
        ref: "src/tenant/startup.test.ts#no idle round starts while start is pending, so the writer slot is left to the Indexer"
        status: pass
    human_judgment: false
  - id: D2
    description: "A round refreshes only awake worktrees; maintenance and a hook refresh keep their worktree awake"
    requirement: MAP-14
    verification:
      - kind: integration
        ref: "src/tenant/idle.test.ts#a round refreshes only awake worktrees"
        status: pass
      - kind: integration
        ref: "src/tenant/idle.test.ts#a maintenance task and a hook refresh keep their worktree from falling asleep"
        status: pass
    human_judgment: false
  - id: D3
    description: "The integrity check runs once in 24 hours; `maintain check` runs it at once and sets the time; a clock that went back does not put it off"
    requirement: MAP-14
    verification:
      - kind: integration
        ref: "src/fact-store/maintain.test.ts#the check runs once in its interval"
        status: pass
      - kind: integration
        ref: "src/fact-store/maintain.test.ts#`check` runs at once and sets the time of the last check"
        status: pass
      - kind: integration
        ref: "src/fact-store/maintain.test.ts#a clock that went back does not put the check off"
        status: pass
      - kind: integration
        ref: "src/tenant/idle-compaction.test.ts#writer busy fallback"
        status: pass
    human_judgment: false
  - id: D4
    description: "The check is not skipped after a crash or a recovery of the store"
    requirement: MAP-14
    verification:
      - kind: integration
        ref: "src/fact-store/maintain.test.ts#after a crash the next run checks, whatever the time is"
        status: pass
      - kind: integration
        ref: "src/fact-store/maintain.test.ts#after a takeover from a leader that died the next run checks"
        status: pass
    human_judgment: true
    rationale: "The plan declares this prohibition as judgment-tier. The tests cover the open and takeover paths; a rebuilt store starts with no record."
  - id: D5
    description: "A question about an old commit takes no writer slot of the repository's store and works during a start-up"
    requirement: MAP-14
    verification:
      - kind: integration
        ref: "src/host/slots.test.ts#a question about an old commit during a start-up takes no writer slot"
        status: pass
      - kind: integration
        ref: "src/host/slots.test.ts#ten questions about an old commit at once neither open nor change the repository store"
        status: pass
      - kind: integration
        ref: "src/host/slots.test.ts#the throwaway store is removed when reading the commit fails"
        status: pass
    human_judgment: false

actuals:
  tokens: 91604
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 7ed77a821688d5044c59b8edf7861846dac5226a
plan_head_after: 2c7ff45132524ec1b6ce5469f874220e80a99d86

duration: 16min
completed: 2026-12-30
status: complete
---

# Phase 06 Plan 08: Idle work stays out of the way Summary

Idle rounds now wait for running work, the store's integrity check runs once a day and after a crash, and tests show that a question about an old commit leaves the repository store's writer slot alone.

## Performance

- Duration: about 16 min (started 2026-12-30T07:07:05Z)
- Tasks: 3
- Files modified: 13

## Accomplishments

- The idle maintainer takes a `busy` question. The Tenant answers yes during the start-up, a wake or first index, a build, a maintenance request, and while the Indexer reconciles or has a queued or running job. The sleep-check timer follows the same rule.
- A look or a round is never interrupted inside a step, so forgetting a worktree stays one transaction.
- `IDLE_MAINTENANCE` carries `checkIntervalMs: 86_400_000`; a passed check records `checked_at` in the store's `meta` table.
- The three history tests passed on the tree as it was, so `src/host/history.ts` is unchanged.

## Task Commits

1. Task 1, the idle round waits for running work: `bc5faba4` (test), `d5266ddc` (fix), `2c7ff451` (fix)
2. Task 2, the integrity check runs once a day: `331641b3` (test), `bc7a7e4a` (fix)
3. Task 3, an old-commit answer leaves the writer slot alone: `dab1f26e` (test)

## Verification

| Command | Result |
|---------|--------|
| `node --test` idle, startup, working-set tests | 83 pass, 0 fail |
| `node --test` maintain, idle-compaction tests | 71 pass, 0 fail |
| `node --test` slots, history tests | 22 pass, 0 fail |
| `npm run typecheck`, `npm run lint`, `npm run schema:check` | pass |
| `scripts/docs-reference.test.ts` | 29 pass, 0 fail |
| `src/tenant/**` after the last commit | 266 pass, 0 fail, 1 skipped |
| `src/fact-store/**` and `src/tenant/**` during task 2 | 891 pass, 1 fail (the `IDLE_MAINTENANCE` expectation, updated in `bc7a7e4a`), 1 skipped |
| `src/host/**` | 727 pass, 1 fail (see Issues) |

The full suite (`npm test`) was not run; the orchestrator runs it.

RED evidence for tasks 1 and 2 passed `check tdd-red-evidence` before each implementation. The hold test of D2 was also run against a Working Set whose hold did nothing, and it failed there.

## Decisions Made

See `key-decisions` in the frontmatter.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Files beyond the plan's list**
- The record of the last check lives where the check runs, so `lifecycle.ts`, `open.ts`, `store.ts` and `types.ts` changed too.
- `fact-store.test.ts` pins the value of `IDLE_MAINTENANCE`, and `startup.test.ts` expected a round during a pending start-up. Both now state the new behaviour.

**2. [Rule 1 - Bug] A failed hold would have held idle work back for good**
- Found after task 1: the work counter rose before the hold, outside the `try`.
- Fix: `holdForWork` in `src/tenant/create.ts`. Commit `2c7ff451`. No test makes the hold fail.

Refreshing only awake worktrees was already done by plan 06-02; this plan added the test.

## Issues Encountered

- `src/host/linter-config.test.ts` "the names are those of the installed ESLint" fails in a linked worktree, which has no `node_modules` at its root. With a temporary link to the main checkout's `node_modules` the file passed (7 of 7). Plan 06-04 noted the same.

## Later work

- While the Indexer is busy without a pause, idle upkeep and the sleep of unused worktrees wait. The round is asked for again after each quiet time.
- The three items in the pending todo `2026-12-25-host-and-code-map-after-phase-5.md` that this plan names (the round beside a sync, `quick_check` in every round, the history writer slot) now have tests. The todo file was not changed.

## Next Phase Readiness

`Indexer.status()` fields `reconciling`, `queued` and `running` now decide when idle work runs. A change to what they mean changes that too (plan 06-07 works in the Indexer).

## User Setup Required

None.

## Self-Check: PASSED
