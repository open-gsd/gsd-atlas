---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 06
subsystem: indexer
tags: [reconcile, coalescing-queue, kept-hashes, branch-switch]

requires:
  - phase: 06-05
    provides: "the nested-worktree rule in the queue path and the idle round that lists worktrees"
  - phase: 06-12
    provides: "kept hashes that also work with git older than 2.42"
provides:
  - "`CoalescingQueue.takeCovered` and `giveBack`: a Reconcile takes the paths it is about to index"
  - "Each covered worktree keeps the hashes of unchanged files from one Reconcile to the next"
  - "`IndexerStatus.lastReconcile.hashed`"
  - "`IndexerDeps.keptHashes` (optional, for tests)"
affects: [06-02, 06-03, 06-09]

actuals:
  tokens: 55000
  basis: touched
  tasks: 2
  commits: 4
plan_head_before: 3f4af9a5373ae4d50ec5baf07fc7bda646112fcf
plan_head_after: af335ce691c4ddb7022662e7dba2d5518e26f85d

tech-stack:
  added: []
  patterns:
    - "A test wrapper of the Source Tree also wraps the views `during` gives (`throughLooks` in the harness)"

key-files:
  created: []
  modified:
    - src/indexer/queue.ts
    - src/indexer/indexer.ts
    - src/indexer/reconcile.ts
    - src/indexer/types.ts
    - src/indexer/queue.test.ts
    - src/indexer/reconcile.test.ts
    - src/indexer/ignore.test.ts
    - src/indexer/spawn-count.test.ts
    - src/indexer/harness.test.ts
    - src/indexer/indexer.test.ts

key-decisions:
  - "The queue entries are taken by path, not by hash: the Reconcile reads each file after it took the entry, and a later event makes a new one"
  - "`lastReconcile.hashed` is counted in the Indexer module from the hits of the kept hashes; Source Tree is unchanged"
  - "Kept hashes tell a file's age by the system clock, not by the Indexer's injected clock"

patterns-established: []

requirements-completed: [MAP-08]

coverage:
  - id: D1
    description: "A branch switch that the watch and the Reconcile both see parses each changed file once and takes it up once"
    requirement: "MAP-08"
    verification:
      - kind: integration
        ref: "src/indexer/spawn-count.test.ts#a branch switch parses each changed file once"
        status: pass
    human_judgment: false
  - id: D2
    description: "A later change is still indexed, a failed Reconcile hands the paths back, and an ensureFresh during the run is answered"
    requirement: "MAP-08"
    verification:
      - kind: integration
        ref: "src/indexer/spawn-count.test.ts#the paths a failed reconcile took are back in the queue"
        status: pass
      - kind: unit
        ref: "src/indexer/queue.test.ts#takeCovered takes the follow-up of a path whose batch is running; an event after it makes a new one"
        status: pass
    human_judgment: false
  - id: D3
    description: "A Reconcile of an unchanged covered worktree hashes no file; a restart or a sleep hashes everything once"
    requirement: "MAP-08"
    verification:
      - kind: integration
        ref: "src/indexer/reconcile.test.ts#an unchanged tree is not hashed again"
        status: pass
      - kind: integration
        ref: "src/indexer/reconcile.test.ts#after a restart nothing is kept, and the first Reconcile hashes everything once"
        status: pass
      - kind: integration
        ref: "src/indexer/reconcile.test.ts#a worktree that sleeps loses its kept hashes"
        status: pass
    human_judgment: false
  - id: D4
    description: "A kept hash is not trusted for another inode, a recent file or a file from the future"
    requirement: "MAP-08"
    verification:
      - kind: integration
        ref: "src/indexer/reconcile.test.ts#a file with the same size and a restored time but another inode is hashed"
        status: pass
      - kind: integration
        ref: "src/indexer/reconcile.test.ts#a file changed less than two seconds before the look is hashed at that look and at the next one"
        status: pass
      - kind: integration
        ref: "src/indexer/reconcile.test.ts#a file changed in the future of the look is hashed at that look and at the next one"
        status: pass
    human_judgment: false
  - id: D5
    description: "A batch of 50 events in an ignored folder costs one ignore verdict, and the same paths again none"
    requirement: "MAP-08"
    verification:
      - kind: unit
        ref: "src/indexer/ignore.test.ts#a batch in an ignored folder lists the tree once"
        status: pass
    human_judgment: true
    rationale: "The behaviour held before this plan. One verdict is still two ls-files runs, and the todo item may mean those two."

duration: 16min
completed: 2026-12-30
status: complete
---

# Phase 6 Plan 06: No work done twice Summary

A Reconcile now takes from the queue the paths it is about to index, and a covered worktree keeps its hashes, so an unchanged tree is listed and not hashed.

## Performance

- Duration: about 16 minutes
- Started: 2026-12-30T05:30:34Z
- Completed: 2026-12-30T05:45:49Z
- Tasks: 2 of 2
- Files changed: 10

## Accomplishments

- On a branch switch of 200 files, git was asked to hash each file 3 times; it is now 2 (the look, and once more before the read).
- A Reconcile of an unchanged covered worktree hashes 0 files; before, every file.

## Task Commits

1. Task 1: `bc308905` (failing tests), `78958b1a` (implementation)
2. Task 2: `495f6f6c` (failing tests), `af335ce6` (implementation)

## TDD evidence

`check tdd-red-evidence` returned `RED_EVIDENCE_OK` for both targets, and each failed on the planned assertion.

- `a branch switch parses each changed file once`: the parse counts already passed; the hash count was 3 where 2 is planned.
- `an unchanged tree is not hashed again`: `lastReconcile.hashed` was undefined where 4 is planned after the start. Four more kept-hash cases failed with it.

Guards that passed before the code: the three other branch-switch behaviours, the sleeping worktree and the two ignored-folder cases. The failed-Reconcile and the sleeping-worktree cases were each checked against the code with the guarded line removed, and failed.

## Verification

| Command | Result |
| --- | --- |
| Task 1: `node --test` (queue, spawn-count, indexer), `npm run typecheck`, `npm run lint` | 63 of 63; pass; pass |
| Task 2: `node --test` (reconcile, ignore, spawn-count), `npm run typecheck`, `npm run lint` | 58 of 58; pass; pass |
| `node --test "src/indexer/**/*.test.ts"` | 214 of 214 |
| `node --test` (tenant, query, host, `scripts/working-set-e2e.test.ts`) | 1227 pass, 0 fail, 1 skipped |

`npm test` and `npm run schema:check` were not run.

## Deviations from Plan

**1. [Plan assumption] A branch switch already parsed each file once.** The path lock and `Writer.link` see to that, so step 3 of Task 1 needed no code and `process.ts` is unchanged. What was double was the second pass over each file: ignore check, hash and attributes.

**2. [Plan assumption] `src/indexer/ignore.ts` is unchanged.** A batch of 50 ignored paths already asks one verdict and remembers it, so there is no second check to join. One verdict is two concurrent `ls-files` runs (the tree's list and the tracked defaults, quick task 261021-re7). If the todo's "lists the whole tree twice" means those two, that item is still open; it needs a change in `src/source-tree/real.ts`.

**3. [Rule 3 - Blocking] Test doubles in `harness.test.ts` and `indexer.test.ts`.** The Reconcile now snapshots through `during`, which the doubles did not wrap. The first whole-module run failed one stop case and hung in `worktree.test.ts`; the agent stopped its own two processes and made `makeWorld` wrap the views too. After that the module passed.

**4. [Rule 3 - Blocking] `IndexerDeps.keptHashes` added.** A test cannot make a file's change time old, so it gives the kept hashes its own time.

**5. `reconcile.ts` changed already in Task 1**, because the list of differing paths is there (`hooks.covering`).

## Known limits

- A queue batch whose debounce ends before the Reconcile knows what differs still runs beside it. Each file is parsed once, but hashed again.
- Paths a Reconcile took and has not reached yet are not in `status().queued`; `reconciling` is true meanwhile.
- A Reconcile of a covered worktree starts two more git processes (`var -l`, `config --name-only`). A look with little kept hashes in batches of at most 500 files or 8 MiB, not in one run.
- Each covered worktree can keep up to the larger of 250,000 hashes and its number of files, in memory.
- `build` and a Reconcile of a worktree that is not covered keep nothing.
- A file that failed to index is hashed again by each retry.
- The window in which a file counts as recent is the 3 seconds of `real.ts`, wider than the plan's two.
- `ensureFresh` still does not apply the nested-worktree rule (open from 06-05). This plan did not touch it.

## User Setup Required

None.

## Later work

- `.planning/todos/pending/2026-12-25-host-and-code-map-after-phase-5.md` was not changed. Its branch-switch and rehash items are done here; see deviation 2 for the listing item.

## Self-Check: PASSED

The changed files are there, the four commits are ancestors of HEAD, and the coverage block classifies without errors.
