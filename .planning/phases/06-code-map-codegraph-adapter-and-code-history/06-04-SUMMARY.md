---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 04
subsystem: tenant
tags: [worktrees, working-set, fact-store, forgetting]

requires:
  - phase: 06-01
    provides: "the Working Set, sleep and wake"
  - phase: 06-03
    provides: "the first index of a worktree the store does not know (D-02)"
  - phase: 06-06
    provides: "the plan's stated dependency"
provides:
  - "Table `worktree_use` and `FactStore.worktreeUse`, `recordUse`, `forgetWorktree`"
  - "`verdictFor` and `tidy` in `src/tenant/working-set.ts`: the four rules of ADR 65 section 2"
  - "Reasons `folder_gone`, `folder_gone_locked`, `unused_too_long`; `TenantTuning.worktreeForgetAfterMs`"
  - "`IndexerDeps.onUnlisted`: the Indexer reports a removed worktree and drops no overlay"
affects: [06-09]

actuals:
  tokens: 162683
  basis: touched
  tasks: 2
  commits: 4
plan_head_before: 483556c2c8c62458f33ae44a6a1d5b21d508c4c1
plan_head_after: 6546f25ad8298352dd9d8b1af841d861fe89606e

tech-stack:
  added: []
  patterns:
    - "A judgement is a pure function; nothing is awaited between it and the start of the action it allows"

key-files:
  created: []
  modified:
    - src/fact-store/schema.ts
    - src/fact-store/open.ts
    - src/fact-store/lifecycle.ts
    - src/fact-store/writer.ts
    - src/fact-store/store.ts
    - src/fact-store/types.ts
    - src/fact-store/index.ts
    - src/tenant/working-set.ts
    - src/tenant/create.ts
    - src/tenant/types.ts
    - src/tenant/defaults.ts
    - src/indexer/indexer.ts
    - src/indexer/worktrees.ts
    - src/indexer/types.ts

key-decisions:
  - "A worktree git calls prunable counts as one whose folder is gone, also when a folder is still at the path"
  - "A stored worktree without a record counts as used at the first look, so an upgraded store forgets nothing for lack of use for 14 days"
  - "No request writes: a look writes a use that is 60 seconds or more newer than the stored one, and sleep and close write what is left"
  - "The first look runs before the Indexer's start, at open and at a takeover"
  - "A follower notes in memory what it was asked about, so that it counts as used if the process takes over"

patterns-established: []

requirements-completed: [MAP-15]

coverage:
  - id: D1
    description: "The store knows when each worktree was last used, across restarts and in an older store, and forgets one in one transaction"
    requirement: "MAP-15"
    verification:
      - kind: integration
        ref: "src/fact-store/lifecycle.test.ts#forgetting a worktree keeps what another one uses"
        status: pass
      - kind: integration
        ref: "src/fact-store/lifecycle.test.ts#a store made before the record existed gains it on the next open, with its rows and version kept"
        status: pass
    human_judgment: false
  - id: D2
    description: "Each row of the table of ADR 65 section 2, with the edges at 24 hours and 14 days"
    requirement: "MAP-15"
    verification:
      - kind: unit
        ref: "src/tenant/working-set.test.ts#Working Set: forgetting (ADR 65 section 2)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The Indexer reports a worktree git no longer lists, and keeps the overlay of one that is listed and cannot be watched"
    requirement: "MAP-15"
    verification:
      - kind: integration
        ref: "src/indexer/worktree.test.ts#a covered worktree that git calls prunable loses its watch and keeps its overlay"
        status: pass
      - kind: integration
        ref: "src/indexer/worktree.test.ts#a list without a single worktree is not believed"
        status: pass
    human_judgment: false
  - id: D4
    description: "Through the Host: a folder deleted without git is forgotten by a later Host after the grace period, and git's list is as before"
    requirement: "MAP-15"
    verification:
      - kind: integration
        ref: "src/host/missing-worktree.test.ts#is forgotten by a later Host once its folder has been gone longer than the grace period, with git left as it is"
        status: pass
    human_judgment: false

duration: 135min
completed: 2026-12-30
status: complete
---

# Phase 06 Plan 04: Forget worktrees by comparing the store with git Summary

**Atlas now compares its store with `git worktree list` and the disk, and forgets its own data for a worktree that is unlisted (at once), gone (after `gc.graceMs`, never while locked) or unused for 14 days.**

## Performance

- **Duration:** about 135 min
- **Completed:** 2026-12-30
- **Tasks:** 2
- **Files modified:** 14 source files and 8 test files

## Accomplishments

- An additive table keeps the last use and the gone-since time of each worktree; the schema version stays 2.
- The rule for a removed worktree left the Indexer and has one home, the Working Set.
- A list git cannot give, or one with no worktree in it, changes nothing.

## Task Commits

1. **Task 1: the record of use** - `2bd9ebc5` (test), `34cbfbb9` (feat)
2. **Task 2: the four rules** - `5296fd92` (test), `6546f25a` (feat)

## TDD Gate Compliance

Each task has its `test` commit before its `feat` commit, and `check tdd-red-evidence` gave `RED_EVIDENCE_OK` for a
target case of each. In Task 2 four Working Set cases passed before the change; each asserts that nothing is forgotten.

## Verification

- Task 1 command: 616 pass, 0 fail; typecheck and lint pass.
- Task 2 command: 275 pass, 0 fail; typecheck and lint pass. `schema:check` passes.
- Tests of tenant, host, fact-store, bin, lint and the docs reference: 1898 tests, 1 fail, 1 skipped. The failure is
  `src/host/linter-config.test.ts:162`, which reads `node_modules/eslint` below the checkout root; a linked worktree has
  none. The missing-worktree file was run again after its new case (8 pass).
- `dropOverlay(` is no longer called in `src/indexer/indexer.ts`.
- `npm test` was not run.

## Deviations from Plan

**1. [Rule 2 - Missing critical] A follower that takes over an older store makes the table**
- A takeover does not run `createSchema`, so `src/fact-store/open.ts` creates `worktree_use` there.
- Commit `34cbfbb9`.

**2. [Rule 3 - Blocking] Files outside the plan's list**
- `src/fact-store/{open,writer,index}.ts`, `src/indexer/types.ts`, `src/tenant/{types,defaults}.ts`: the table at takeover,
  a drop that runs inside the caller's transaction, the export of the default grace period, the new dependency and tuning
  field.
- Tests: `src/fact-store/{contract,fact-store.test}.ts`, `src/indexer/harness.test.ts`, `src/host/missing-worktree.test.ts`.

**3. [Rule 1 - Test of the old rule] Cases changed to the new rule**
- `src/indexer/worktree.test.ts`: six cases expected the Indexer to drop overlays.
- `src/tenant/idle.test.ts`: the gauge case planted an overlay for a worktree git does not list, which is now forgotten; it
  uses a real worktree.
- `src/fact-store/fact-store.test.ts`: the list of exports gained `DEFAULT_GC_GRACE_MS`.

**Total deviations:** 3. No package was added.

## Known limits and later work

- A read-only follower in another process records no use, so the lease holder can forget a worktree that only the
  follower serves. The next request to the lease holder indexes it again.
- The grace period counts from the first look that finds the folder gone, not from the removal. Looks run at open, in an
  idle round after a request, every minute while a worktree is awake, and when the Indexer reports a removal.
- A folder on a disk that is not mounted is gone. `git worktree lock` keeps its data.
- The user docs do not yet name the three new reasons.
- `MAP-15` was not marked in `REQUIREMENTS.md`; that file is left to the orchestrator.

## Next Phase Readiness

`status` can show the three new reasons; plan 06-09 documents them.

---
*Phase: 06-code-map-codegraph-adapter-and-code-history*
*Completed: 2026-12-30*

## Self-Check: PASSED

The four task commits and the files named above are present, and the coverage block parses with no error.
