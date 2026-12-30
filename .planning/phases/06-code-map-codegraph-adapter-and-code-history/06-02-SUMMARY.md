---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 02
subsystem: tenant
tags: [working-set, worktrees, sleep, precise-tier, bounded-wait]

requires:
  - phase: 06-01
    provides: "Working Set (`use`, `tidy`, `status`), Indexer `attach` and `detach`"
provides:
  - "A worktree with no request for 30 minutes loses its watcher and its compiler; its stored data stays"
  - "A request waits at most 2,000 ms for a wake, then is answered and marked `reconciling`"
  - "A compiler starts for a question that needs one; the opener's is warmed once after a host start"
  - "`WorkingSet.use` returns `settled` and `release`; new `hold` and `close`; reasons `idle` and `sleep_failed`"
  - "`PreciseTier.release(worktree)`; `TenantTuning.worktreeSleepAfterMs` and `wakeWaitMs`"
affects: [06-03, 06-04, 06-09]

actuals:
  tokens: 57337
  basis: touched
  tasks: 2
  commits: 4
plan_head_before: db29eb978dce773352af5c5ef7f51688d7843746
plan_head_after: a1795f23d6ca202ff5c2a4d3ddd5b671b383bd6e

tech-stack:
  added: []
  patterns:
    - "Work in one worktree is counted by the folder's real path, from a request's start to its release"
    - "One wake has one deadline, shared by every request that waits for it"

key-files:
  created: []
  modified:
    - src/tenant/working-set.ts
    - src/tenant/working-set.test.ts
    - src/tenant/create.ts
    - src/tenant/defaults.ts
    - src/tenant/types.ts
    - src/tenant/startup.test.ts
    - src/tenant/precise-command.test.ts
    - src/tenant/harness.test.ts
    - src/tenant/idle.test.ts
    - src/precise-resolver/typescript/tier.ts

key-decisions:
  - "While the Indexer is still starting, a request waits at most `startupReconcileDeadlineMs` (1,500 ms); afterwards a wake has `wakeWaitMs` (2,000 ms)"
  - "A failed sleep is reported as the fixed word `sleep_failed`; no error code or text reaches status"
  - "The look for unused worktrees runs on a timer only while one is awake"
  - "Builds, maintenance and `freshen` hold their worktree awake without waking it"

requirements-completed: [MAP-14]

coverage:
  - id: D1
    description: "A worktree falls asleep one millisecond after 30 minutes without a request, not at the limit, and never with work in flight"
    requirement: "MAP-14"
    verification:
      - kind: unit
        ref: "src/tenant/working-set.test.ts#Working Set: sleep, wake and the bounded wait"
        status: pass
      - kind: integration
        ref: "src/tenant/startup.test.ts#no worktree falls asleep while a request or a build of it is in flight"
        status: pass
    human_judgment: false
  - id: D2
    description: "A request waits at most 2,000 ms for a wake; an answer before the wake settled carries reconciling; a request during a sleep wakes the worktree after it"
    requirement: "MAP-14"
    verification:
      - kind: unit
        ref: "src/tenant/working-set.test.ts#an answer waits at most 2,000 ms for a wake (D-05); a second request waits only the rest"
        status: pass
      - kind: integration
        ref: "src/tenant/startup.test.ts#an answer given before the wake settled says reconciling, and the next one after it does not"
        status: pass
    human_judgment: false
  - id: D3
    description: "A compiler starts only for a question that needs one, apart from one warm start of the opener's worktree; sleep ends it"
    requirement: "MAP-14"
    verification:
      - kind: integration
        ref: "src/tenant/startup.test.ts#a question that needs no compiler starts none"
        status: pass
      - kind: integration
        ref: "src/tenant/precise-command.test.ts#the compiler of a worktree starts on need (MAP-14)"
        status: pass
    human_judgment: false
  - id: D4
    description: "A sleep leaves every file of the store as it was, and sleep and wake in a loop leave the number of watchers and compilers unchanged"
    requirement: "MAP-14"
    verification:
      - kind: integration
        ref: "src/tenant/startup.test.ts#sleep keeps the stored overlay, the stored compiler answers and the metrics"
        status: pass
      - kind: integration
        ref: "src/tenant/startup.test.ts#sleep and wake in a loop leave the number of watchers and compilers unchanged"
        status: pass
    human_judgment: false
  - id: D5
    description: "The two prohibitions of the plan: nothing ends under a request, and nothing stored is dropped"
    requirement: "MAP-14"
    verification: []
    human_judgment: true
    rationale: "The plan marks both for judgment. Tests cover requests, builds and the store's files; `maintain` and `freshen` hold their worktree but have no test of their own"

duration: 25min
completed: 2026-12-30
status: complete
---

# Phase 6 Plan 02: Sleep, wake and the bounded wait Summary

A worktree that no request names for 30 minutes now loses its watcher and its compiler while its stored data stays, the next request wakes it within a wait of at most 2,000 ms, and a compiler starts when a question needs one.

## Performance

- Duration: about 25 minutes
- Tasks: 2 of 2
- Commits: 4
- Files changed: 10

## Accomplishments

- `src/tenant/working-set.ts` counts the work in flight in each worktree, puts unused ones to sleep and shares one deadline between the requests that wait for a wake.
- `src/tenant/create.ts` looks for unused worktrees in each idle round and every minute while one is awake. A sleep ends the watcher and then the compiler, and writes nothing to the store.
- The TypeScript tier can end the compiler of one worktree; its counts are kept.

## Task Commits

1. Task 1: `25c5e334` (failing tests), `392b1148` (implementation)
2. Task 2: `6f67921b` (failing tests), `a1795f23` (implementation)

## TDD evidence

`tdd-red-evidence` returned `RED_EVIDENCE_OK` for six targets of each task, before the implementation of that task. Each named test ran and failed on the planned behaviour.

- Task 1: nothing fell asleep, no wait ended at 2,000 ms, and `close` had no timer to cancel.
- Task 2: nothing fell asleep, so a compiler stayed in the pool and watchers stayed open. In two of the six the failure was a `reached` assertion that the worktree falls asleep, ahead of the behaviour the title names.

The extra Task 1 test for `hold` failed with a `TypeError`, as the method did not exist. It is not counted as evidence.

No refactor commit.

## Verification

| Command | Result |
| --- | --- |
| Task 1: `node --test src/tenant/working-set.test.ts && npm run typecheck && npm run lint` | 20 of 20; checks pass |
| Task 2: `node --test` (startup, precise-command, tenant, working-set) with typecheck and lint | 72 of 72; checks pass |
| `node --test "src/**/*.test.ts" scripts/working-set-e2e.test.ts scripts/docs-reference.test.ts` | 5869 tests: 5868 passed, 0 failed, 1 skipped |

The Task 2 verify command was run before the last two changes (the restored start-up wait and the loop test). The full run in the last row was made after them, on the committed source. `npm test` and `npm run schema:check` were not run.

## Decisions Made

- Two bounds for one wait. `startupReconcileDeadlineMs` keeps its meaning for the first open of a store, so a request that arrives while the Indexer is still starting waits at most 1,500 ms. That is within the 2,000 ms of D-05.
- "The first error code is the reason" (plan, Task 2) is met by the fixed word `sleep_failed`, because the reasons are a closed list that no error text may reach.

## Deviations from Plan

**1. [Rule 3 - Blocking] `PreciseTier.release` added** (`src/precise-resolver/typescript/tier.ts`, outside the plan's files). The tier had no way to end the compiler of one worktree. Commit `a1795f23`.

**2. [Rule 2 - Missing function] `hold`, `close` and `startingWaitMs` on the Working Set.** `hold` keeps a build or a maintenance task from losing its watcher or compiler, and waits for a sleep that already runs.

**3. [Rule 1 - Bug] The start-up wait was lost at first.** Replacing the old wait dropped it for a request with nothing to wake, such as a worktree the store does not know. Two tests in `src/tenant/idle-compaction.test.ts` failed, and the bounded wait was restored before the commit.

**4. [Rule 1 - Bug] A race in an existing test.** `the wake of another worktree does not mark an answer reconciling` depended on the start still being pending, and waited forever when that was not so. It now waits for the start, uses the 2,000 ms and always releases its held wake.

**5. [Rule 3 - Blocking] Other test changes.** A shared compiler world in `src/tenant/harness.test.ts`; `src/tenant/idle.test.ts` expects the second timer; `two requests for one worktree share one wake` no longer expects one shared promise, as each request now has its own release.

**6. [Rule 2 - Missing tests] The loop test** for watchers and compilers was added with the implementation, so it was not seen failing.

**Total deviations:** 6 auto-fixed. No scope beyond the plan's behaviour.

## Issues Encountered

One test run hung and was stopped. The likely cause is deviation 4: a failed assertion left a wake held, and `close` waits for every wake.

## User Setup Required

None.

## Known limits

- `atlas_status` and `gsd-atlas health` wake the worktree they are asked from, so a client that polls them keeps it awake (noted in 06-01).
- A follower puts nothing to sleep. A compiler it started ends with the compiler pool's own idle exit.
- `maintain` holds its worktree but does not wake it, as before.
- The idle round's refresh is not counted as work in flight. It runs only shortly after a request, so it does not meet the 30 minute limit in practice.

## Later work

- `docs/reference/mcp.md` and `docs/reference/cli.md` describe neither `states` nor the reasons `idle` and `sleep_failed` (06-09).

## Next Phase Readiness

06-03 and 06-04 can build on `use`, `hold` and `tidy`. `MAP-14` is shared with those plans; `STATE.md`, `ROADMAP.md` and `REQUIREMENTS.md` were left to the orchestrator.

## Self-Check: PASSED
