---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 10
subsystem: fact-store
tags: [sqlite, resolved-edge-cache, answer-sets, content-hash, worktrees]

requires:
  - phase: 06-04
    provides: "a follower that takes the lease over makes the tables an older store lacks"
  - phase: 06-09
    provides: "scripts/store-growth.ts and the growth numbers of the old layout"
provides:
  - "The compiler's answers of one file are stored once for each content (answer_sets), with a pointer for each snapshot, context and file (snapshot_answer_sets)"
  - "src/fact-store/answer-sets.ts: answerSetHash, mergeIntoSet, readSet, hasAnswerSets, STORED_ROWS"
affects: [06-11, store-growth, maintenance]

actuals:
  tokens: 169000
  basis: touched
  tasks: 2
  commits: 4

tech-stack:
  added: []
  patterns:
    - "A set is immutable and found by the sha256 of its canonical rows; a merge makes another set and moves one pointer"
    - "A read takes the pointed set first and the earlier tables second"

key-files:
  created:
    - src/fact-store/answer-sets.ts
    - src/fact-store/answer-sets.test.ts
  modified:
    - src/fact-store/schema.ts
    - src/fact-store/cache.ts
    - src/fact-store/resolve.ts
    - src/fact-store/open.ts
    - src/fact-store/resolve.test.ts
    - src/fact-store/contract.ts
    - src/fact-store/maintain.test.ts
    - scripts/store-growth.ts
    - scripts/store-growth.test.ts
    - scripts/edge-sample.ts
    - scripts/edge-sample.test.ts
    - scripts/relations-check.ts

key-decisions:
  - "The rows of a set do not repeat the file path. The pointer names the file, and the path is in the hash, so two files never share a set."
  - "answer_sets has a relations_asked column, so the relation marker of a file is part of its set."
  - "mergeIntoSet deletes the set it replaces when no other pointer names it, so merging one question after another leaves no trail."
  - "Two resolution contexts with equal answers can point at one set. A fact about how an answer was made (for example compiler_fallback) must go on the pointer or into the hash, not on the set row."
  - "The schema version stays 2. The five tables are additive."

requirements-completed: [MAP-18]

coverage:
  - id: D1
    description: "Equal sets are stored once; the hash does not depend on row order; an interrupted or killed write keeps the previous set"
    requirement: "MAP-18"
    verification:
      - kind: unit
        ref: "node --test src/fact-store/answer-sets.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "The cache writes sets only and reads sets first; references, callers, relations and provenance are the same bytes as from the earlier tables; a second worktree adds sets only for files whose answers differ"
    requirement: "MAP-18"
    verification:
      - kind: integration
        ref: "src/fact-store/resolve.test.ts#answers are equal before and after answer sets"
        status: pass
      - kind: integration
        ref: "node --test \"src/fact-store/**/*.test.ts\" \"src/query/**/*.test.ts\""
        status: pass
    human_judgment: false
  - id: D3
    description: "A store of an earlier build keeps and answers from its rows, in a writer and in a follower that takes the lease over; an earlier build opens a store that has sets"
    requirement: "MAP-18"
    verification:
      - kind: integration
        ref: "src/fact-store/resolve.test.ts#a follower reads a store of an earlier build without adding to it, and adds the tables when it takes the lease over"
        status: pass
      - kind: integration
        ref: "src/fact-store/resolve.test.ts#a store of an earlier build, opened by a writer of this one: the tables are added and its rows stay and answer"
        status: pass
      - kind: manual_procedural
        ref: "one-time run of the base commit's build and this build on the same store directory (script not committed)"
        status: pass
    human_judgment: false

duration: 19min
completed: 2026-12-30
status: complete
plan_head_before: 8cc5976e5e30b93e57d97049c71314c1652a9ead
plan_head_after: eb60464a3aa5aaa5715fa533183b659b47639fab
commits: 4
---

# Phase 06 Plan 10: Answer sets Summary

**The compiler's answers of a file are now stored once for each content, and a further worktree with equal answers adds one pointer for each file instead of the rows again.**

## Performance

- **Duration:** about 19 min
- **Started:** 2026-12-30T11:46:20Z
- **Completed:** 2026-12-30T12:05:07Z
- **Tasks:** 2
- **Files:** 2 created, 12 modified

## Accomplishments

- Five additive tables: `answer_sets`, `answer_set_edges`, `answer_set_asked`, `answer_set_relations`, `snapshot_answer_sets`.
- Writes go to sets only. Reads take the snapshot's sets first and the four earlier tables second.
- The Fact Store and Precise Resolver interfaces are unchanged. `types.ts` is byte for byte the same.

## Task Commits

1. **Task 1: tables, hash and merge** - `3ff92758` (test), `1ec900e3` (feat)
2. **Task 2: the cache reads and writes sets** - `63c2d3a4` (test), `eb60464a` (feat)

## TDD Gate Compliance

Each task has a `test` commit before its `feat` commit. Both RED records ended at `RED_EVIDENCE_OK` before any production edit of the task.

- Task 1: the report of the whole test file was rejected as malformed. The record of the target test alone passed.
- Task 2: the first check said `INVALID_RED (no_target_test_failure)`, because the test title is in both driver suites. The `test` commit was already made. The check of the same code for one driver passed.

## Verification

- `node --test "src/fact-store/**/*.test.ts" "src/query/**/*.test.ts"`: 940 passed, 0 failed.
- `node --test` on the store-growth, edge-sample and relations-check tests: 39 passed, 0 failed.
- `npm run typecheck`, `npm run lint`, `npm run schema:check`: exit 0.
- `git diff` of `src/fact-store/types.ts` from before the plan: empty.
- `npm test` was not run. The orchestrator runs it.

## Store compatibility (checked)

- **Earlier build, then this build:** this build answered from the earlier rows with no new compiler call, and the answers were equal.
- **This build, then the earlier build:** the earlier build ignores the new tables, asks the compiler again and gives equal answers. `quick_check` is `ok`.
- The earlier build does not prune the new pointers. This is harmless: a pointer is keyed by the contents of the snapshot.
- **Follower of a store without the tables:** it reads the earlier tables and adds nothing. A takeover makes the tables.
- **A writer killed between a set and its pointer:** the previous set and pointer remain, with no rows of the new set.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `open.ts` makes the tables on takeover** (not in `files_modified`). A follower never runs `createSchema`, so without this a new leader could not write. Commit `eb60464a`.

**2. [Rule 3 - Blocking] Tests that read rows with SQL.** `contract.ts` and `resolve.test.ts` counted rows in the earlier tables, which new writes leave empty. Their SQL now reads both places (`STORED_ROWS`). No assertion or expected number changed. One tamper step deletes from `answer_set_asked`. So the contract suite passes with its cases unchanged, but its file is edited.

**3. [Rule 3 - Blocking] Scripts that read rows with SQL.** `edge-sample.ts`, `relations-check.ts` and `store-growth.ts` and their tests needed the new tables. `edge-sample.ts` reads sets only, which fits its need for a freshly built index. One expectation of the growth test changed: a changed comment line used to add the full set again, and now adds pointers and no row. Commit `eb60464a`.

**4. [Rule 1 - Bug] One fixture of `maintain.test.ts` was on a boundary.** The nine new root pages (625 to 634) moved the unused fraction of its setup from 0.326 to 0.335, past one third. The setup is now 660 files with 594 edits instead of 600 with 540. Its assertions are unchanged. Commit `eb60464a`.

**5. `resolve.ts` calls one new writer, `writeAnswers`,** so each file is merged once for each answer. `writeEdges`, `writeAsked`, `writeRelations` and `writeRelationsAsked` are still exported, but no production code calls them.

**Total deviations:** 4 auto-fixed (3 blocking, 1 bug) and 1 change of calls. No new dependency.

## Known limits

- **Write cost, not measured:** a merge reads the file's whole set and writes another. A file that is asked one name at a time over many calls rewrites its rows each time. Before this plan, only the new rows were inserted. The replaced rows also leave free space in the file for maintenance to reclaim.
- **Empty store:** nine pages (36 KiB) larger. Small stores were already past the one-third-empty line before this plan.

## What stays behind until plan 06-11

- When a snapshot goes, its pointers go, but the sets only it used stay. A set is unused when no `snapshot_answer_sets` row has its `set_id`. A later answer with the same content points at it again.
- Rows in the four earlier tables stay until their snapshot goes. They are not moved into sets.
- `scripts/store-growth.ts` counts the new tables, but the growth measurement was not run again.
- Answers read from the store after a compiler fallback still carry no `compiler_fallback`. This plan did not change that.

## Known Stubs

None.

## User Setup Required

None.

## Self-Check: PASSED

Both new files exist, the four task commits are ancestors of HEAD, and the coverage block classifies with no error.
