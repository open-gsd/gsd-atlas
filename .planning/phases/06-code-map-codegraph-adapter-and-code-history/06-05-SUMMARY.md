---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 05
subsystem: indexer
tags: [worktrees, file-events, git-spawns, reconcile]

requires:
  - phase: 06-01
    provides: "a start that covers no worktree, and `detach`"
provides:
  - "`belongsToAnother` and `indexRoots` in `src/indexer/paths.ts`: a change below another listed worktree is dropped before git is asked"
  - "`IndexerStatus.nestedDropped`"
  - "Each idle round lists the worktrees again"
  - "`readIfChanged` in `src/indexer/git-dir.ts`: a look at the git directory reads only changed files"
affects: [06-02, 06-03, 06-04, 06-09]

actuals:
  tokens: 94201
  basis: touched
  tasks: 2
  commits: 4
plan_head_before: db29eb978dce773352af5c5ef7f51688d7843746
plan_head_after: 2855438dad0ea2930fd049719bea1c584a7e0f88

tech-stack:
  added: []
  patterns:
    - "A folded path (NFC, no case) is only a first test; the file system is asked whether two spellings are one folder"

key-files:
  created: []
  modified:
    - src/indexer/indexer.ts
    - src/indexer/paths.ts
    - src/indexer/types.ts
    - src/indexer/git-dir.ts
    - src/indexer/parcel-source.ts
    - src/indexer/spawn-count.test.ts
    - src/indexer/worktree.test.ts
    - src/indexer/indexer.test.ts
    - src/tenant/harness.test.ts

key-decisions:
  - "The rule sits in `submit`, so watcher events and the start-up hint both pass it, and it is applied again when a queued batch is taken"
  - "The walk of a Reconcile needed no call: git lists a nested worktree as `dir/` and `snapshot` already skips that entry"
  - "A prunable entry does not count as a worktree root: its folder is gone, so a folder at that path is an ordinary one"
  - "A read of the worktree list that ends after a later one does not replace the list"

patterns-established:
  - "A test that holds a call releases it in `finally`, so that `stop()` cannot wait for ever"

requirements-completed: [MAP-17, MAP-08]

coverage:
  - id: D1
    description: "Writes in a nested worktree start no git process for the main checkout, also when queued before the worktree was listed"
    requirement: "MAP-17"
    verification:
      - kind: integration
        ref: "src/indexer/spawn-count.test.ts#writes in a nested worktree start no git process for the main checkout"
        status: pass
      - kind: integration
        ref: "src/indexer/spawn-count.test.ts#writes queued before the worktree was listed start no git process either"
        status: pass
    human_judgment: false
  - id: D2
    description: "Only roots git lists count, by whole segments; a removed worktree gives its folder back; paths dropped during a read are looked at again"
    requirement: "MAP-17"
    verification:
      - kind: integration
        ref: "src/indexer/worktree.test.ts#events below a nested worktree are dropped by their path (MAP-17)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The regular check finds an added or removed worktree without an event, at one git process for a sleeping repository"
    requirement: "MAP-08"
    verification:
      - kind: integration
        ref: "src/indexer/worktree.test.ts#a worktree added without an event is found by the regular check"
        status: pass
      - kind: integration
        ref: "src/indexer/spawn-count.test.ts#with no worktree awake, one round starts one git process, however many worktrees there are"
        status: pass
    human_judgment: false
  - id: D4
    description: "A look at the git directory with 300 linked worktrees opens only the file that changed"
    requirement: "MAP-08"
    verification:
      - kind: unit
        ref: "src/indexer/worktree.test.ts#with 300 linked worktrees it opens only the file that changed, and reports that HEAD"
        status: pass
    human_judgment: false

duration: 18min
completed: 2026-12-30
status: complete
---

# Phase 6 Plan 05: Nested worktrees and the regular check Summary

A change below another listed worktree is now dropped by its path before any git process starts, and each idle round lists the worktrees again.

## Performance

- Duration: about 18 minutes
- Started: 2026-12-30T04:12:13Z
- Completed: 2026-12-30T04:30:09Z
- Tasks: 2 of 2
- Files changed: 9

## Accomplishments

- A write in a worktree below the main checkout costs the main checkout no git process; before, it cost two `ls-files` runs for a new file.
- A worktree added or removed with its event lost is found by the idle round.
- A look at the git directory costs one `lstat` for each unchanged file.

## Task Commits

1. Task 1: `166fe6df` (failing tests), `db54e316` (implementation)
2. Task 2: `6ebb626d` (failing tests), `2855438d` (implementation)

## TDD evidence

`check tdd-red-evidence` returned `RED_EVIDENCE_OK` for the targets below. Each was also read: it failed on the planned assertion.

- `writes in a nested worktree start no git process for the main checkout`: two `ls-files` runs where none are allowed. A first RED was rejected by that reading: the test matched processes by `cwd` instead of `-C`, and passed its headline assertion with no code.
- `paths dropped while the list was read are looked at again`: queued, not dropped.
- `a worktree added without an event is found by the regular check`: never indexed.
- `with 300 linked worktrees it opens only the file that changed, and reports that HEAD`: every file was opened.

Two Task 2 tests are guards that passed before the code: a HEAD change without an event, and a list that cannot be read. Each idle Reconcile of a covered worktree already listed the worktrees and read its HEAD.

## Verification

| Command | Result |
| --- | --- |
| Task 1: `node --test` (spawn-count, worktree), `npm run typecheck`, `npm run lint` | 45 of 45; pass; pass |
| Task 2: `node --test "src/indexer/**/*.test.ts"`, `npm run typecheck`, `npm run lint` | 198 of 198; pass; pass |
| `node --test` (tenant, query, host, `scripts/working-set-e2e.test.ts`) | 1190 pass, 2 fail, 1 skipped |
| The two failing files alone, with `node_modules` linked at the root | 26 of 26 |

The two failures were `src/host/linter-config.test.ts` (no `node_modules` at the worktree root) and one session-context case of `src/host/status-guide.test.ts`, which passed alone. `npm test` and `npm run schema:check` were not run.

## Deviations from Plan

**1. [Rule 3 - Blocking] `src/indexer/parcel-source.ts` changed, though the plan did not list it.** The look at the git directory (`lookAtGit`) is there; `git-dir.ts` holds the new `readIfChanged`, and the look calls it.

**2. [Rule 3 - Blocking] Exact status objects in two test files gained `nestedDropped`.** `src/tenant/harness.test.ts` (one line; plan 06-02 also works in `src/tenant`) and `src/indexer/indexer.test.ts` (two assertions). The second file was found by the Task 2 run: it fails at commit `db54e316` alone, because the Task 1 verify command does not run it.

**3. [Rule 2 - Missing function] A second look when a queued batch is taken.** `git worktree add` writes its files before git can be asked for the list, so those paths are queued under the old list.

**4. `scheduleReturn` removed.** The idle round now runs the worktree sync, which already retries passed-over roots.

## Known limits

- The regular check now applies the whole sync, not only the retry of passed-over roots. A covered worktree that is prunable or not eligible at that moment loses its watch and overlay then, as it did before only on a worktree event.
- The sync still opens the `.git` file of every listed worktree to judge eligibility, once each round. "Reads only what changed" holds for the look at the git directory, not for this.
- A file of a new worktree whose debounce ends before the list is read again is still processed once for the outer checkout.
- `ensureFresh` does not apply the rule: a caller that names a nested path is handled as before.

## Issues Encountered

One test run hung because a held `worktrees()` call was not released after a failed assertion; the agent stopped its own processes and released the call in `finally`.

## User Setup Required

None.

## Later work

- Keeping the eligibility verdict while a `.git` file is unchanged would remove the reads named above.
- `.planning/STATE.md`, `ROADMAP.md` and `REQUIREMENTS.md` were left to the orchestrator. The todo item on 300 linked worktrees (`todos/pending/2026-12-25-host-and-code-map-after-phase-5.md`) is answered by D4 for the look; the file was not changed.

## Self-Check: PASSED
