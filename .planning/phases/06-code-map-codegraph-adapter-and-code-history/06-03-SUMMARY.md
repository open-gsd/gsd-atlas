---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 03
subsystem: tenant
tags: [working-set, worktree, fact-store, first-index, not-indexed]

requires:
  - phase: 06-code-map-codegraph-adapter-and-code-history (plan 02)
    provides: the Working Set, which wakes a worktree when a request names it
provides:
  - a built mark in the Fact Store (meta row `built`), `FactStore.markBuilt()`, `StoreStatus.built`, probe value `built_empty`
  - a first index of a new worktree of a built repository at its first question
  - the worktree reason `first_index` and the texts `worktreeBeingIndexed()` and `firstIndexFailed()`
affects: [06-09 docs and amendments, any plan that reads `not_indexed`, any plan that reviews agent texts]

actuals:
  tokens: 158863
  basis: touched
  tasks: 2
  commits: 4

plan_head_before: 3f4af9a5373ae4d50ec5baf07fc7bda646112fcf
plan_head_after: ca2685fa9453895bf5e0cb4f26e8495e6c6c38c8

tech-stack:
  added: []
  patterns:
    - a store wrapper reads a worktree as empty while its first index runs

key-files:
  created:
    - src/tenant/empty-reader.ts
  modified:
    - src/fact-store/open.ts
    - src/fact-store/store.ts
    - src/fact-store/probe.ts
    - src/fact-store/types.ts
    - src/tenant/create.ts
    - src/tenant/working-set.ts
    - src/tenant/messages.ts
    - src/host/host.ts

key-decisions:
  - "The mark is a meta row, so the schema version stays 2 and an older store needs no migration."
  - "A writer that opens or takes over a store with a live overlay adds the mark. A follower never writes it."
  - "A rebuild keeps the mark when the damaged file can still say that it was built."
  - "Every request that names a new worktree starts its first index, atlas_status included, as every request wakes a sleeping one."
  - "Only a code_* question is replaced by the first-index failure text. atlas_status shows the reason in `states`."

patterns-established:
  - "The Working Set keeps a root that awaits its first index until one index succeeds, so a failed one is tried again."

requirements-completed: [MAP-16]

coverage:
  - id: D1
    description: The store remembers that somebody built it, also with no live worktree, and an older store gets the mark at its next open.
    requirement: MAP-16
    verification:
      - kind: unit
        ref: "src/fact-store/probe.test.ts#a built store without a live worktree is built_empty"
        status: pass
      - kind: unit
        ref: 'node --test "src/fact-store/**/*.test.ts"'
        status: pass
    human_judgment: false
  - id: D2
    description: A new worktree of a built repository is indexed once at its first question, and the answer says reconciling instead of not_indexed.
    requirement: MAP-16
    verification:
      - kind: integration
        ref: "src/host/index-state.test.ts#a new worktree of a built repository is indexed at its first question"
        status: pass
      - kind: integration
        ref: "src/host/index-state.test.ts#the first index uses the canonical path"
        status: pass
      - kind: integration
        ref: "src/host/index-state.test.ts#a new worktree without source files answers with an empty result"
        status: pass
      - kind: unit
        ref: "src/tenant/working-set.test.ts#two first requests share one index, its state is waking with first_index, and each waits no longer than a wake"
        status: pass
    human_judgment: false
  - id: D3
    description: A repository that nobody built is never indexed by a question, and no store file and no lease are made for it.
    requirement: MAP-16
    verification:
      - kind: integration
        ref: "src/host/index-state.test.ts#a repository that nobody built is never touched"
        status: pass
    human_judgment: true
    rationale: The plan marks this prohibition as a judgment check. The tests cover no store and an empty store, and a person decides that no other path counts as consent.
  - id: D4
    description: A worktree whose git directory does not belong to the named repository is not indexed.
    requirement: MAP-16
    verification:
      - kind: unit
        ref: "src/tenant/working-set.test.ts#nothing is indexed in a repository nobody built, for a folder git does not list, or by a follower"
        status: pass
    human_judgment: true
    rationale: The plan marks this prohibition as a judgment check. The guard is the existing eligibleWorktrees filter on the list the Working Set is given. No new test plants a foreign .git file.
  - id: D5
    description: The two new texts that agents read pass the STE100 limits that a script can measure.
    verification:
      - kind: unit
        ref: "node --test scripts/ste100.test.ts"
        status: pass
    human_judgment: true
    rationale: D-23 also needs a reviewer who did not write the text. That review is not done.

duration: 19min
completed: 2026-12-30
status: complete
---

# Phase 6 Plan 03: first index of a new worktree Summary

**A new worktree of a built repository is now indexed at the first question that names it, and the store keeps a mark that somebody built it.**

## Performance

- **Duration:** about 19 min
- **Started:** 2026-12-30T05:26:32Z
- **Completed:** 2026-12-30T05:45:13Z
- **Tasks:** 2
- **Files modified:** 19

## Accomplishments

- The Fact Store keeps the mark `built`. The probe answers `built_empty` for a built store with no live overlay.
- A question about a new worktree starts one index. While it runs, the answer is `ok`, marked `reconciling`, with a fixed hint.
- A failed first index answers `not_indexed` with `wake_failed`, and the next question tries again.
- A follower indexes nothing and names the process that holds the writer.
- The read gate and `index_state` treat a `built_empty` store as indexed.

## Task Commits

1. **Task 1: the store remembers that it was built** - `f9062035` (test), `3c279006` (feat)
2. **Task 2: index a new worktree at its first question** - `b94bfeb5` (test), `ca2685fa` (feat)

## TDD Gate Compliance

- Task 1 RED: 13 tests in `probe.test.ts`, 8 pass and 5 fail. Four of the five failures were classified `RED_EVIDENCE_OK`. The fifth was not submitted.
- Task 2 RED: three of the four new Working Set cases and six of the seven new host cases failed. All nine were classified `RED_EVIDENCE_OK`.
- Two new cases passed at RED. Both pin behaviour that must not change: nothing is indexed where nobody built, by a follower or for an unlisted folder.
- Each `test(06-03)` commit comes before its `feat(06-03)` commit.

## Verification

| Command | Result |
|---------|--------|
| `node --test "src/fact-store/**/*.test.ts" && npm run typecheck && npm run lint` | 600 pass, 0 fail, exit 0 |
| `node --test src/tenant/working-set.test.ts src/tenant/tenant.test.ts src/tenant/messages.test.ts src/host/index-state.test.ts src/host/read-only.test.ts && npm run typecheck && npm run lint` | 85 pass, 0 fail, exit 0 |
| `src/{cli,bin,mcp-shim,host-client,hook-adapters}`, `working-set-e2e`, `docs-reference` and `ste100` tests | 810 pass, 0 fail |
| `npm run schema:check` | current |

The schema version is still 2. The full suite (`npm test`) was not run.

## Deviations from Plan

**1. [Rule 1 - Bug] A contract test expected that reopening changes no row**
- **Found during:** Task 1
- **Fix:** `src/fact-store/contract.ts` now expects the mark at the first reopen and no change at the second.
- **Committed in:** `3c279006`

**2. [Rule 3 - Blocking] Status fakes lacked `built`**
- **Found during:** Task 1
- **Fix:** `src/query/status.test.ts` sets `built: true`.
- **Committed in:** `3c279006`

**3. [Rule 1 - Bug] Three host tests asserted the rule that D-02 replaces**
- **Found during:** Task 2
- **Issue:** `host.test.ts`, `missing-worktree.test.ts` and `recording.test.ts` expected `not_indexed` for a new worktree of a built repository.
- **Fix:** The first two now expect the first index. The recording case gets its `ok: false` answer from a first index that fails, and its title says so.
- **Committed in:** `ca2685fa`

**4. [Rule 2 - Missing functionality] Pieces outside `files_modified`**
- `src/tenant/empty-reader.ts`: without it, a read before the first file is committed answers `not_indexed`.
- `firstIndexFailed()` in `messages.ts`: the plan asks for the reason in the answer, so it needs a fixed text.
- `src/tenant/index.ts` and `scripts/ste100-inventory.ts`: export and measure the new texts.
- **Committed in:** `ca2685fa`

**Total deviations:** 4. No dependency was added and no version changed.

## Issues Encountered

- One run of the tenant, host, fact-store and query tests together failed `tenant/recording.test.ts`, "a burst larger than the recorder queue". The first answer of a reopened tenant said `reconciling` and a later one did not. The file passed alone.
- `host/linter-config.test.ts` reads `node_modules` by path and fails in a worktree without it. It passed with a temporary link, which was removed.
- The same four modules run together on the final commit, with that link: 1837 pass, 0 fail, 1 skipped.

## Later work

- Plan 06-09: `docs/reference/mcp.md` line 440 still says that a worktree that was never built answers `not_indexed`.
- Plan 06-09: `docs/reference/cli.md` line 398 still says that a worktree added at a removed path needs a build.
- Plan 06-09: list the reason `first_index`, the hint text and the first-index failure text.
- D-23: a reviewer must check `worktreeBeingIndexed` and `firstIndexFailed` and add their rows to `06-STE100-REVIEW.md`.
- The compiler pass of `build` does not run for a first index, as the plan says.

## Next Phase Readiness

MAP-16 behaviour for a new worktree is in place. No blocker.

## Self-Check: PASSED

The four task commits are ancestors of HEAD, `src/tenant/empty-reader.ts` exists, and `uat.classify-coverage` reports no error.

---
*Phase: 06-code-map-codegraph-adapter-and-code-history*
*Completed: 2026-12-30*
