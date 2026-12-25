---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: 03
subsystem: infra
tags: [git, source-tree, command-runner, allow-list, pre-commit, merge-base, hooks]

requires: []
provides:
  - "SourceTree.listStaged: the staged paths and blob ids, also from the temporary index git gives a pre-commit hook"
  - "SourceTree.readBlobs: blobs by id with a size cap"
  - "SourceTree.mergeBase: the commit two full commit ids last had in common"
  - "SourceTree.hooksPath: the hooks directory and whether it is a configured one"
  - "Two new exact shapes on the git allow-list: merge-base and rev-parse --git-path hooks"
affects: [05-27, 05-31, 05-39, git-hook installer, CI check, diff check]

actuals:
  tokens: 17783
  tasks: 3
  commits: 6
commits: 6
plan_head_before: d87b397db1d77c4cc9b50b1e590fdf5a90a5970e
plan_head_after: f3ab809056849f2993858995659c41c00679dbfb

tech-stack:
  added: []
  patterns:
    - "A git read that needs its own environment or config is one exact shape in the gate, written out by value"
    - "An index file from a caller is confined to the worktree's own git directory before git starts"

key-files:
  created: []
  modified:
    - src/source-tree/types.ts
    - src/source-tree/real.ts
    - src/source-tree/fake.ts
    - src/source-tree/contract.ts
    - src/source-tree/index.ts
    - src/source-tree/source-tree.test.ts
    - src/command-runner/decide.ts
    - src/command-runner/git-spec.ts
    - src/command-runner/git-spec.test.ts
    - src/command-runner/git-allowlist.test.ts
    - src/indexer/harness.test.ts
    - src/indexer/indexer.test.ts

key-decisions:
  - "readBlobs returns { blobs, diagnostics }, as readMany does, so source_too_large has a place to go"
  - "gitSpec builds exactly rev-parse --git-path hooks through gitHooksPathSpec, so the command-runner barrel did not need a new export"
  - "An index file below worktrees/ or modules/ of the git directory belongs to another worktree or submodule and is refused"
  - "hooksPath null means git could not say, which is different from no hook"

patterns-established:
  - "SourceTreeWorld can describe an index (staged) and side branches (branches), realised in git with plumbing"

requirements-completed: []

coverage:
  - id: D1
    description: "Staged listing and blob reads, also from the index git gives a hook for commit -a and commit <path>"
    requirement: "GUIDE-09"
    verification:
      - kind: integration
        ref: "src/source-tree/source-tree.test.ts#commit -a is read from the index git gives the hook"
        status: pass
      - kind: integration
        ref: "src/source-tree/contract.ts#lists what is staged, not what is in the working tree"
        status: pass
    human_judgment: false
  - id: D2
    description: "Merge base of two commits, behind an exact allow-list shape"
    requirement: "GUIDE-13"
    verification:
      - kind: unit
        ref: "src/command-runner/git-allowlist.test.ts#merge-base takes two full commit ids and nothing else"
        status: pass
      - kind: integration
        ref: "src/source-tree/contract.ts#on branches that both moved after they split, returns the commit they split from"
        status: pass
    human_judgment: false
  - id: D3
    description: "Hooks path read without the hooks-path override, running no hook"
    requirement: "GUIDE-09"
    verification:
      - kind: unit
        ref: "src/command-runner/git-allowlist.test.ts#only the hooks-path read may leave out the hooks-path override"
        status: pass
      - kind: integration
        ref: "src/source-tree/source-tree.test.ts#runs no hook and no monitor, in two rev-parse starts"
        status: pass
    human_judgment: false

duration: 12min
completed: 2026-12-23
status: complete
---

# Phase 5 Plan 03: Git reads for the commit hook, CI check, diff check and hook installer Summary

**Source Tree now lists the staged content, reads blobs by id, finds a merge base and reports the hooks directory, with two new exact shapes on the git allow-list.**

## Performance

- **Duration:** about 12 min
- **Started:** 2026-12-23T21:35:57Z (worktree setup)
- **Completed:** 2026-12-23T21:48:00Z
- **Tasks:** 3
- **Files modified:** 12

## Accomplishments

- `listStaged(worktree, { indexFile? })` returns path to blob id, `conflicted` and diagnostics for links and submodules. A real pre-commit hook test shows that the index git names holds the new bytes and the normal index holds the old ones.
- `readBlobs` shares the size check and capped batch with `readMany`.
- `mergeBase(a, b)` takes two full ids only; unrelated histories give null.
- `hooksPath(worktree)` returns `{ dir, configured }` and runs no hook.

## Task Commits

| Task | RED | GREEN |
| ---- | --- | ----- |
| 1: Staged listing and blob reads | `af09ad8` | `d318cef` |
| 2: Merge base of two commits | `0fac795` | `5c68fd6` |
| 3: Where git takes its hooks from | `b0b7e9c` | `f3ab809` |

## RED evidence

The classifier (`check tdd-red-evidence`) returned `RED_EVIDENCE_OK` for each task. The records are ignored files and are removed with the worktree.

- Task 1, target `commit -a is read from the index git gives the hook`: the hook failed with `tree.listStaged is not a function`, so the commit was refused. Semantic assessment: the planned method was missing; not a load or fixture fault.
- Task 2, target `merge-base takes two full commit ids and nothing else`: assertion `false !== true` on the allowed two-id spec. Planned reason.
- Task 3, target `only the hooks-path read may leave out the hooks-path override`: assertion `false !== true` on the spec without the override. Planned reason. In the same RED state `git-spec.test.ts` failed to load, because `gitHooksPathSpec` did not exist yet.

No refactor commits.

## Verification

- `node --test "src/command-runner/**/*.test.ts" "src/source-tree/**/*.test.ts" src/host/hostile-config.test.ts`: 704 pass, 0 fail (hostile-config: 6 tests).
- `node --test "src/indexer/**/*.test.ts"` after Task 1: 137 pass, 0 fail.
- `npm run lint`, `npm run typecheck`, `npm run schema:check`: pass.
- `npm test` was not run; the orchestrator runs it after the wave is merged.

## Decisions Made

See `key-decisions` above.

## Deviations from Plan

**1. [Rule 3 - Blocking] `readBlobs` returns `ReadManyResult`, not a bare map**
- **Found during:** Task 1
- **Issue:** The artifact list gives `Promise<ReadonlyMap<...>>`, but the behaviour list wants `source_too_large` in the diagnostics channel `readMany` uses, which a bare map cannot carry.
- **Fix:** It returns `{ blobs, diagnostics }`. Callers use `.blobs`.

**2. [Rule 3 - Blocking] Two indexer test wrappers gained the new methods**
- **Found during:** Tasks 1 to 3
- **Issue:** `src/indexer/harness.test.ts` and `src/indexer/indexer.test.ts` implement `SourceTree` member by member, so typecheck failed.
- **Fix:** One forwarding line per new method. Both files are outside `files_modified`.

**3. [Rule 3 - Blocking] `real.ts` reaches `gitHooksPathSpec` through `gitSpec`**
- **Found during:** Task 3
- **Issue:** The key link expects `real.ts` to use `gitHooksPathSpec`, which would need a new export in `src/command-runner/index.ts`. The dispatch said to leave that file alone because plan 05-09 edits it in parallel.
- **Fix:** `gitSpec` hands exactly `rev-parse --git-path hooks` to `gitHooksPathSpec`. `real.ts` names the function in a comment only. An export can be added to the barrel after the merge if a direct call is preferred.

**4. Small additions beyond the listed cases**
- `SourceTreeWorld` gained `branches` next to `staged`, because the merge-base contract needs a history that splits.
- The index file check also refuses other worktrees' and submodules' indexes below the git directory, and a `worktree` that is not a worktree root.

**Total deviations:** 3 blocking, 1 addition. **Impact:** no new dependency, no change to a lint rule or module boundary.

## Notes for later plans

- `hooksPath` null means git could not answer. The installer must change nothing then. `configured: false` does not rule out a hook manager: `.husky/`, lefthook and pre-commit config files still need their own check.
- A file marked with `git add -N` is listed with the empty blob id.
- `listStaged` with an `indexFile` that does not exist throws `invalid_argument`.
- `mergeBase` with a commit that is not in the repository throws `git_failed`.
- The ADR 4 amendment of plan 05-39 has three things to record, all proposed: the `merge-base` shape, the hooks-path read without the override, and `GIT_INDEX_FILE` set by Atlas for the one staged listing.
- GUIDE-13 and GUIDE-09 are shared with plans that have no summary yet (`requirements.ready-ids` reports both blocked), so REQUIREMENTS.md is unchanged.

## Issues Encountered

None.

## User Setup Required

None - no external service configuration required.

## Self-Check: PASSED

The six commits `af09ad8`, `d318cef`, `0fac795`, `5c68fd6`, `b0b7e9c` and `f3ab809` are ancestors of HEAD. The four case titles named by the acceptance criteria are present and pass. No stubs were added.
