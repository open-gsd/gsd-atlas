---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 11
subsystem: fact-store
tags: [sqlite, answer-sets, collection, maintenance, store-growth, adr]

requires:
  - phase: 06-10
    provides: "the answer sets, their pointers, and a growth script that counts their tables"
  - phase: 06-09
    provides: "scripts/store-growth.ts and the first growth numbers"
provides:
  - "collectAnswerSets in src/fact-store/answer-sets.ts: deletes sets no pointer names, in chunks within a budget"
  - "The collect task (FactStore.collect and maintain) also removes the rows and pointers of snapshots no overlay has"
  - "A second growth measurement on the same gsd-core commit: about 1.33 MB for each further worktree instead of about 13.5 MB"
  - "Dated amendments to ADRs 8 and 65, marked Proposed"
affects: [store-upkeep, maintenance, MAP-18]

actuals:
  tokens: 58000
  basis: touched
  tasks: 2
  commits: 3

tech-stack:
  added: []
  patterns:
    - "Every delete of a set repeats the look for a pointer in the same statement, inside the transaction of its chunk"

key-files:
  created: []
  modified:
    - src/fact-store/answer-sets.ts
    - src/fact-store/maintain.ts
    - src/fact-store/cache.ts
    - src/fact-store/store.ts
    - src/fact-store/answer-sets.test.ts
    - src/fact-store/maintain.test.ts
    - docs/adr/8-sqlite-store.md
    - docs/adr/65-working-set-of-worktrees.md

key-decisions:
  - "The collect task deletes the rows and pointers of gone snapshots itself. Without that, the sets of an edited file stayed until a later question wrote an answer."
  - "FactStore.collect and the collect step of maintain are one function (collectStore), so the Host's path for a taken writer slot collects too."
  - "pruneEdges deletes all rows of one snapshot together and can stop between snapshots, so an asked mark never outlives its answers."
  - "Sets are collected only in a call whose file collection finished, and then at least one chunk."

requirements-completed: [MAP-18]

coverage:
  - id: D1
    description: "Sets no pointer names are deleted in chunks; a set taken into use during collection is kept; a killed writer leaves every set whole"
    requirement: "MAP-18"
    verification:
      - kind: unit
        ref: "src/fact-store/answer-sets.test.ts#a set that is taken into use during collection is kept"
        status: pass
      - kind: unit
        ref: "node --test src/fact-store/answer-sets.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "The upkeep removes the sets and rows of forgotten and gone snapshots, in the earlier tables too; a follower reads the same answers meanwhile"
    requirement: "MAP-18"
    verification:
      - kind: integration
        ref: "node --test src/fact-store/maintain.test.ts src/fact-store/lifecycle.test.ts src/tenant/idle-compaction.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "The growth for each worktree, measured again on the same commit and set beside the first numbers"
    requirement: "MAP-18"
    verification:
      - kind: manual_procedural
        ref: "node scripts/store-growth.ts <fresh clone of gsd-core at 744bc3b4> 12 --json"
        status: pass
    human_judgment: true
    rationale: "One run on one machine with one kind of change. Whether the saving is enough is for the Open GSD team."
  - id: D4
    description: "ADR 8 and ADR 65 record the layout, the collection and the two measurements"
    requirement: "MAP-18"
    verification:
      - kind: other
        ref: "node --test scripts/adr.test.ts scripts/docs-reference.test.ts scripts/ste100.test.ts"
        status: pass
    human_judgment: true
    rationale: "The tests check the shape of the records, not whether the prose says what the code does."

duration: about 10min
completed: 2026-12-30
status: complete
plan_head_before: c03a0155699ff25a6f6394ca9b5746aa4294ec66
plan_head_after: abe1f3b5f1157cfded8b3cab43d0e504a2842a4e
commits: 3
---

# Phase 06 Plan 11: Collect unused answer sets and measure the effect Summary

The upkeep now deletes the compiler answers that no snapshot uses, and on gsd-core a further worktree that differs by one line adds about 1.33 MB of store instead of about 13.5 MB.

## Performance

- Duration: about 10 min
- Completed: 2026-12-30
- Tasks: 2
- Files modified: 8

## Accomplishments

- `collectAnswerSets(parts, budgetMs)` returns `{ removed, complete }`. It deletes unpointed sets in chunks of the store's `chunkSize`.
- The collect task runs after the retired files: first the rows and pointers of snapshots no overlay has, then the unused sets.
- Both growth tables are below, and ADR 8 and ADR 65 have a dated amendment.

## Measured growth

Source: `https://github.com/open-gsd/gsd-core.git`, commit `744bc3b402a930e9331ed815a1326e561a632ac5`. Each linked worktree has one more line in `src/active-workstream-store.cts`. System: Darwin 27.3.0 arm64, Node v26.15.1. Sizes from `dbstat`. These are single runs on one machine, not a target or a limit.

Before (plan 06-09, rows stored again for each snapshot):

| Worktrees | Store file, bytes | Added for each worktree since the row above | Compiler answers for each | Everything else for each |
|-----------|-------------------|---------------------------------------------|---------------------------|--------------------------|
| 1 | 71,639,040 | | | |
| 2 | 85,463,040 | 13,824,000 | 12,550,144 | 1,257,472 |
| 4 | 112,590,848 | 13,563,904 | 12,298,240 | 1,249,280 |
| 8 | 167,419,904 | 13,707,264 | 12,423,168 | 1,267,712 |
| 12 | 221,474,816 | 13,513,728 | 12,207,104 | 1,290,240 |

After (this plan, answer sets):

| Worktrees | Store file, bytes | Added for each worktree since the row above | Compiler answers for each | Everything else for each |
|-----------|-------------------|---------------------------------------------|---------------------------|--------------------------|
| 1 | 64,008,192 | | | |
| 2 | 65,536,000 | 1,527,808 | 77,824 | 1,245,184 |
| 4 | 68,165,632 | 1,314,816 | 65,536 | 1,247,232 |
| 8 | 73,555,968 | 1,347,584 | 75,776 | 1,270,784 |
| 12 | 78,860,288 | 1,326,080 | 70,656 | 1,253,376 |

Rows of the tables that hold answers after, at 1, 2, 4, 8 and 12 worktrees:

| Table | 1 | 2 | 4 | 8 | 12 | Bytes at 12 |
|-------|---|---|---|---|----|-------------|
| `answer_sets` | 312 | 312 | 312 | 312 | 312 | 61,440 |
| `answer_set_edges` | 25,520 | 25,520 | 25,520 | 25,520 | 25,520 | 2,822,144 |
| `answer_set_asked` | 55,170 | 55,170 | 55,170 | 55,170 | 55,170 | 1,814,528 |
| `snapshot_answer_sets` | 312 | 624 | 1,248 | 2,496 | 3,744 | 872,448 |

- The rows of `refs`, `symbols` and `overlay_files`, and the asked sites and edges at one worktree, equal those of the first run. So the two runs hold the same content.
- No compiler pass was left unfinished.
- The change adds a comment at the end of one file, so no answer differs. This is the most favourable case for sharing.
- No upkeep ran during the run and no snapshot went away. The numbers show the sharing alone; the collection is shown by tests only.
- The write cost was not measured. The script shows no time for the compiler pass, so none is set beside the first run.

## Task Commits

1. Task 1, unused sets are collected in slices: `4a0cff56` (test), `7afecb8e` (feat)
2. Task 2, measure again and record it: `abe1f3b5` (docs)

## TDD Gate Compliance

- RED: `4a0cff56`, with `collectAnswerSets` as a stub that removes nothing. All 18 new cases failed on an assertion and the 91 earlier ones passed. `check tdd-red-evidence` gave `RED_EVIDENCE_OK` for `a set that is taken into use during collection is kept` on `node:sqlite`. Semantic assessment: the target ran and failed on the planned assertion, because nothing was collected.
- GREEN: `7afecb8e`. No refactor commit.

## Verification

| Command | Result |
|---------|--------|
| `node --test` answer-sets, maintain, lifecycle, idle-compaction tests | 167 pass, 0 fail |
| `npm run typecheck`, `npm run lint` | pass |
| `node --test scripts/store-growth.test.ts scripts/adr.test.ts scripts/docs-reference.test.ts` | 118 pass, 0 fail |
| `node --test scripts/ste100.test.ts` | 25 pass, 0 fail |
| `npm run schema:check` | pass |
| `node --test` on `src/fact-store`, `src/tenant`, `src/query` | 1225 pass, 0 fail, 1 skipped |
| `node --test` on `src/host`, `src/bin`, `scripts/working-set-e2e.test.ts` | 844 pass, 1 fail |

The one failure is `src/host/linter-config.test.ts` "the names are those of the installed ESLint". A linked worktree has no `node_modules` at its root. With a temporary link the file passed (7 of 7); plans 06-04 and 06-08 saw the same. `npm test` was not run.

## Decisions Made

See `key-decisions` in the frontmatter.

## Deviations from Plan

**1. [Rule 2 - Missing function] The collect task deletes the rows of gone snapshots**
- The plan says that a set no live snapshot points at is removed by the idle upkeep. Pointers of a gone snapshot went only at a later write or at forgetting.
- Effect: after an edit and a return to the earlier content, with an upkeep round between and no question, the compiler is asked again.
- Commit `7afecb8e`.

**2. [Rule 3 - Blocking] Files beyond the plan's list**
- `store.ts` wires `collectStore` into `collect` and `maintain`. `cache.ts`: `pruneEdges` can stop between snapshots. Commit `7afecb8e`.

**3. Task 1 tests do not use a lifecycle hook for the race.** They wrap the database connection, so no hook was added to the source.

**4. Task 2, step 1, needed no change.** Plan 06-10 had taught `scripts/store-growth.ts` the new tables, so the file is unchanged.

**Total deviations:** 2 auto-fixed and 2 departures from the plan's wording. No package was added.

## Known limits

- Each collect call reads the file lists of all live overlays and the snapshot ids of five tables. Its time was not measured.
- The rows of one gone snapshot are deleted in one transaction, so that step is not split by the budget.
- A merge still writes the whole set of a file again, as 06-10 says.

## Later work

- Rows of `resolution_contexts` that no pointer and no earlier row names are never removed.
- The measurement covers one repository, one machine and a change without new answers. A branch that moves or changes references was not measured.

## User Setup Required

None.

## Self-Check: PASSED

The three task commits are ancestors of HEAD, and the coverage block classifies with no error.
