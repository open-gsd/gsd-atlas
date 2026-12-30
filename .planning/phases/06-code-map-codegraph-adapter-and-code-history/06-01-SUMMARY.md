---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 01
subsystem: tenant
tags: [working-set, worktrees, indexer, status]

requires: []
provides:
  - "Working Set (`use`, `tidy`, `status`): the only starter of work for one worktree"
  - "Indexer `detach(root)`; `start` accepts an empty list; `attach` passes a failing root over"
  - "`atlas_status` field `states`, health reason `worktree_failed`, text lines from `gsd-atlas health`"
  - "ADR 65 amendment with the worktree rulings"
affects: [06-02, 06-03, 06-04, 06-09]

actuals:
  tokens: 107263
  basis: touched
  tasks: 3
  commits: 6
plan_head_before: 27fe100cd6fe398a5cd8222e7f56f8448f8a0288
plan_head_after: 88fe7fc14b34b1e4dda70dd04793df296a194090

tech-stack:
  added: []
  patterns:
    - "A module that starts work takes the functions that wake and put to sleep, and imports no Indexer"
    - "A worktree is compared by the file system's real path and kept as the store spells it"

key-files:
  created:
    - src/tenant/working-set.ts
    - src/tenant/working-set.test.ts
    - src/cli/health-text.test.ts
    - scripts/working-set-e2e.test.ts
  modified:
    - src/tenant/create.ts
    - src/tenant/status-port.ts
    - src/indexer/indexer.ts
    - src/indexer/types.ts
    - src/query/status.ts
    - src/query/types.ts
    - src/cli/index.ts
    - docs/adr/65-working-set-of-worktrees.md

key-decisions:
  - "The Working Set takes a `leader()` function besides the five in the plan, so that a follower can say why nothing wakes"
  - "A gone worktree is named to the empty start, so `status` still names it and it is still dropped once git no longer lists it"
  - "The request waits for its wake and for a start that is under way, both within the same deadline"
  - "A build marks its worktree awake without a second Reconcile"

patterns-established:
  - "Worktree state and reason are words from closed lists; no error text reaches them"

requirements-completed: [MAP-14]

coverage:
  - id: D1
    description: "A start wakes no worktree and a question wakes only its own, over a real host and real git worktrees"
    requirement: "MAP-14"
    verification:
      - kind: e2e
        ref: "scripts/working-set-e2e.test.ts#a restarted host wakes none, and one question leaves only its worktree awake"
        status: pass
      - kind: unit
        ref: "src/tenant/working-set.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "Status lists each worktree with state and reason; a failed wake is the health reason worktree_failed; health writes one line for each"
    requirement: "MAP-14"
    verification:
      - kind: unit
        ref: "src/query/status.test.ts#atlas_status worktree states (ADR 65)"
        status: pass
      - kind: unit
        ref: "src/cli/health-text.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "The Indexer covers nothing at an empty start, ends one worktree with detach, and drops a removed one that nothing covered"
    requirement: "MAP-14"
    verification:
      - kind: integration
        ref: "src/indexer/worktree.test.ts#a start that covers no worktree, and one worktree at a time"
        status: pass
      - kind: integration
        ref: "src/tenant/startup.test.ts#the wake of another worktree does not mark an answer reconciling"
        status: pass
    human_judgment: false
  - id: D4
    description: "ADR 65 has a dated amendment with the four rulings; its status line is unchanged"
    verification:
      - kind: unit
        ref: "scripts/adr.test.ts"
        status: pass
    human_judgment: true
    rationale: "A test checks the record's form, not whether the wording says what the Open GSD team ruled"

duration: 36min
completed: 2026-12-29
status: complete
---

# Phase 6 Plan 01: A question wakes one worktree Summary

A host start now wakes no worktree, a question wakes only the one it names, and status lists every known worktree as asleep, waking or awake with the reason.

## Performance

- Duration: about 36 minutes of work after context loading
- Tasks: 3 of 3
- Commits: 6
- Files changed: 20

## Accomplishments

- `src/tenant/working-set.ts` holds the state of each worktree and shares one wake between requests that arrive together.
- The Tenant starts the Indexer covering nothing, then attaches the worktree a request names. Idle refresh runs for awake worktrees only.
- `atlas_status` carries `states`; `gsd-atlas health` also writes them as text on stderr.
- ADR 65 has the amendment of 2026-12-29.

## Task Commits

1. Task 1 (tracer): `c8526ed5` (failing tests), `7177ce82` (implementation)
2. Task 2: `6490cd3f` (failing tests), `5ea4ad29` (implementation)
3. Task 3: `30324a8c`
4. Added coverage after the implementation: `88fe7fc1`

## TDD evidence

`tdd-red-evidence` returned `RED_EVIDENCE_OK` for the three failing targets:

- the end-to-end test failed because the start watched all three worktrees;
- the status test failed because no health reason existed for a failed wake;
- the health text test failed because nothing was written to stderr.

Tracer gate: the verify command of Task 1 was run again after its commit. 204 of 206 passed; the 2 failures are real-watcher tests that also fail on the base commit, so the work went on to the next task.

## Verification

| Command | Result |
| --- | --- |
| Task 1: `node --test` (working-set, startup, indexer, end to end) | 204 of 206; 2 pre-existing |
| Task 2: `node --test` (status, tenant, docs-reference, health text) | 95 of 95 |
| Task 3: `node --test scripts/adr.test.ts scripts/docs-reference.test.ts` | 112 of 112 |
| `node --test "src/**/*.test.ts"` | 5777 passed, 3 failed (pre-existing), 1 skipped |
| `node --test "scripts/*-e2e.test.ts" scripts/docs-reference.test.ts` | 257 of 258; 1 pre-existing |
| `node --test src/indexer/worktree.test.ts src/tenant/startup.test.ts` (after the last commit) | 48 of 48 |
| `npm run typecheck`, `npm run lint` | pass |

The full runs were made before the last commit, which adds tests only. `npm test` and `npm run schema:check` were not run.

Pre-existing failures, each also seen on the base commit (a `git archive` copy of `27fe100c`), all waiting for events from the real file watcher on this machine:

- `src/indexer/freshness.test.ts`: find returns the new definition after a save
- `src/indexer/parcel-source.test.ts`: the two real-watcher delivery tests (the HEAD one passed in some runs)
- `scripts/product-e2e.test.ts`: a save reaches code_find within the CI ceiling

Failures seen only while two test runs shared the machine, and passing when run alone: 9 end-to-end tests (hook command, host outage, SIGHUP, Codex hook, protected files, diff check) and `src/host/verdict-metrics.test.ts`.

## Deviations from Plan

**1. [Rule 3 - Blocking] Status fields built in Task 1.** The end-to-end test of Task 1 reads the states from status, so `states` and the port were added there, not in Task 2.

**2. [Rule 2 - Missing function] A `leader()` input of the Working Set.** The five functions in the plan give no way to report `follower`.

**3. [Rule 2 - Missing function] The text form is printed by `gsd-atlas health`.** Files outside the plan: `src/cli/index.ts`, `src/query/index.ts`, `src/host-client/index.ts`, `src/cli/health-text.test.ts`.

**4. [Rule 1 - Bug] Removed and gone worktrees.** With an empty start, a removed worktree that nothing covered kept its overlay, and a new worktree at the same path was answered without a build. `syncNow` now also drops stored roots that git no longer lists, and the start is given the gone roots. `src/host/host.ts` needed no change.

**5. [Rule 3 - Blocking] Tests that expected the old start.** Changed: `startup.test.ts`, `takeover.test.ts`, `harness.test.ts` (scripted `detach`), `status.test.ts`, and `src/host/missing-worktree.test.ts`. In the last one, a worktree that came back is no longer expected to answer `stale` first: the question wakes it.

**6. [Rule 2 - Missing tests] Coverage added after the code** (`88fe7fc1`), so those tests were not seen failing first.

## Issues Encountered

None beyond the test results above.

## User Setup Required

None.

## Known limits until later plans

- A worktree the store does not know is not woken (06-03).
- Nothing falls asleep or is forgotten yet (06-02 to 06-04). The first wait is still `startupReconcileDeadlineMs`, 1,500 ms.
- A worktree whose folder is gone is not in `states`; `indexer.unwatched` names it as `gone`. If it comes back, the Indexer's idle retry watches it before any request, while `states` still says asleep (06-04).
- `atlas_status` and `health` are requests of a worktree, so they wake the one they are asked from. A tool that polls status keeps that worktree awake.

## Later work

- `docs/reference/cli.md` and `docs/reference/mcp.md` list the health reasons without `worktree_failed`, and do not describe `states`. Plan 06-09 covers both files.
- The reason table in `docs/how-to/keep-the-store-healthy.md` also lacks `worktree_failed`; no plan seen here names that page.
- The real-watcher tests fail on this machine before any change of this plan.
- `.planning/STATE.md`, `ROADMAP.md` and `REQUIREMENTS.md` were left to the orchestrator. MAP-14 is shared with later plans of the phase.

## Next Phase Readiness

06-02 can move the wait into `use` and add falling asleep. The Indexer already has `detach`, and the Working Set already takes `sleep`.

## Self-Check: PASSED
