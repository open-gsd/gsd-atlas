---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 09
subsystem: testing
tags: [working-set, worktrees, e2e, store-growth, dbstat, docs, adr]

requires:
  - phase: 06-code-map-codegraph-adapter-and-code-history
    provides: "plans 06-01 to 06-08: wake, sleep, first index, forgetting, nested worktrees and idle work of the Working Set"
provides:
  - "End-to-end cases for the worktree block: twelve worktrees with one awake, a deleted folder, a nested worktree"
  - "scripts/store-growth.ts: rows and bytes of each table of the store for each further worktree"
  - "Docs for awake, asleep and forgotten worktrees, and dated amendments to ADRs 11, 13, 34 and 65, marked Proposed"
  - "A first measurement of the growth on gsd-core: about 13.5 MB for each worktree that differs by one line, about 90% of it compiler answers"
affects: [06-10, MAP-18, store-upkeep]

tech-stack:
  added: []
  patterns:
    - "A growth measurement clones into its own temporary folder with hooks off and uses the production composition of the host"

key-files:
  created:
    - scripts/store-growth.ts
    - scripts/store-growth.test.ts
  modified:
    - scripts/working-set-e2e.test.ts
    - docs/explanation/how-freshness-and-the-writer-lease-work.md
    - docs/reference/cli.md
    - docs/reference/mcp.md
    - docs/reference/alpha-limitations.md
    - docs/how-to/keep-the-store-healthy.md
    - docs/adr/11-worktree-lifecycle.md
    - docs/adr/13-mcp-contract.md
    - docs/adr/34-code-map-routing.md
    - docs/adr/65-working-set-of-worktrees.md

key-decisions:
  - "The growth script builds each worktree and runs `maintain resolve` to the end, so the compiler answers are complete at each step."
  - "The compiler answers dominate the growth, so this measurement asks for no decision of the Open GSD team before plan 06-10."

patterns-established:
  - "A number of processes started is asserted with a recording runner passed to the host, with a positive control in the same case"

requirements-completed: [MAP-14, MAP-15, MAP-16, MAP-17, MAP-08]

coverage:
  - id: D1
    description: "With twelve linked worktrees a question wakes one; a folder deleted without git stops no other; it is forgotten after the grace period; a new worktree is indexed at its first question"
    requirement: MAP-14
    verification:
      - kind: e2e
        ref: "scripts/working-set-e2e.test.ts#twelve worktrees: a question wakes one, a deleted folder stops no other"
        status: pass
      - kind: e2e
        ref: "scripts/working-set-e2e.test.ts#a restarted host wakes none, and one question leaves only its worktree awake"
        status: pass
    human_judgment: false
  - id: D2
    description: "Files written in a nested worktree start no git process for the main checkout"
    requirement: MAP-17
    verification:
      - kind: e2e
        ref: "scripts/working-set-e2e.test.ts#files written in a nested worktree start no git process for the main checkout"
        status: pass
    human_judgment: false
  - id: D3
    description: "The growth script reports rows and bytes of each table and the file size for each step, shows the compiler answers apart and writes only below a new temporary folder"
    requirement: MAP-15
    verification:
      - kind: integration
        ref: "scripts/store-growth.test.ts#an equal worktree adds only its file list"
        status: pass
      - kind: integration
        ref: "scripts/store-growth.test.ts#reads the named repository and writes only below a new temporary folder"
        status: pass
      - kind: integration
        ref: "scripts/store-growth.test.ts#shows the compiler answers of one changed line apart"
        status: pass
    human_judgment: false
  - id: D4
    description: "The growth of the store on gsd-core for 1, 2, 4, 8 and 12 worktrees, reported as single runs and not as a target or a limit"
    verification:
      - kind: manual_procedural
        ref: "node scripts/store-growth.ts https://github.com/open-gsd/gsd-core.git 12"
        status: pass
    human_judgment: true
    rationale: "The plan declares the prohibition against reading the sizes as a target or a limit as judgment-tier, and the run was made once."
  - id: D5
    description: "Explanation and reference pages and four amendments describe awake, asleep and forgotten worktrees and their limits"
    requirement: MAP-16
    verification:
      - kind: other
        ref: "node --test scripts/docs-reference.test.ts scripts/adr.test.ts scripts/ci-scope.test.ts"
        status: pass
    human_judgment: true
    rationale: "The tests check the shape of the pages and records, not whether the prose says what the code does."

actuals:
  tokens: 135000
  basis: touched
  tasks: 3
  commits: 6
commits: 6
plan_head_before: b153a87dff30084aab05f4d9eed8ab53c2382428
plan_head_after: 1a42ea71af8262b529ba41dbd489f3f6f1b90a11

duration: 13min
completed: 2026-12-30
status: complete
---

# Phase 06 Plan 09: The worktree block, proved, measured and written down Summary

Twelve real worktrees show that only the one asked about wakes, a new script measured about 13.5 MB of store for each worktree that differs by one line (about 90% of it compiler answers), and the docs and four ADR amendments describe what the block does.

## Performance

- Duration: about 13 min (started 2026-12-30T07:39:48Z)
- Tasks: 3
- Files modified: 12

## Accomplishments

- End-to-end cases for twelve worktrees, a folder deleted without git, the grace period, a new worktree and a nested worktree, against real hosts with their own home and state folders.
- `scripts/store-growth.ts`: `measureGrowth(options)` and `measureStore(file)`, with a command line `node scripts/store-growth.ts <folder or https address> <worktrees> [--json]`.
- The explanation and reference pages describe the states, their reasons, the limits and the changed meaning of `not_indexed`. ADRs 11, 13, 34 and 65 have a dated amendment, marked Proposed, with no line removed.

## Measured growth

Source: `https://github.com/open-gsd/gsd-core.git`, commit `744bc3b402a930e9331ed815a1326e561a632ac5`, cloned by the script into a temporary folder. Each linked worktree has one more line in `src/active-workstream-store.cts`. System: Darwin 27.3.0 arm64, Node v26.15.1. Sizes from `dbstat`. These are single runs on one machine, not a target or a limit.

| Worktrees | Store file, bytes | Added for each worktree since the row above | Compiler answers for each | Everything else for each |
|-----------|-------------------|---------------------------------------------|---------------------------|--------------------------|
| 1 | 71,639,040 | | | |
| 2 | 85,463,040 | 13,824,000 | 12,550,144 | 1,257,472 |
| 4 | 112,590,848 | 13,563,904 | 12,298,240 | 1,249,280 |
| 8 | 167,419,904 | 13,707,264 | 12,423,168 | 1,267,712 |
| 12 | 221,474,816 | 13,513,728 | 12,207,104 | 1,290,240 |

Rows of the tables that grew, at 1, 2, 4, 8 and 12 worktrees:

| Table | 1 | 2 | 4 | 8 | 12 | Bytes at 12 |
|-------|---|---|---|---|----|-------------|
| `resolved_asked` | 55,170 | 110,340 | 220,680 | 441,360 | 662,040 | 84,856,832 |
| `resolved_edges` | 25,520 | 51,040 | 102,080 | 204,160 | 306,240 | 63,344,640 |
| `overlay_files` | 2,277 | 4,554 | 9,108 | 18,216 | 27,324 | 15,110,144 |
| `refs` | 871,999 | 872,186 | 872,560 | 873,308 | 874,056 | 48,713,728 |
| `symbols` | 41,690 | 41,740 | 41,840 | 42,040 | 42,240 | 2,248,704 |

- Each further worktree added 80,690 rows of compiler answers again. The growth is dominated by the compiler answers, so plan 06-10 needs no decision of the Open GSD team on that account.
- The file list costs about 1.25 MB for each worktree here. ADR 65 reports 8 KB for a second worktree with the same content. This run did not measure an equal worktree of gsd-core and did not look into the difference.
- The clone has no `node_modules`, so the bundled TypeScript answered. No compiler pass was left unfinished. No idle upkeep ran, so nothing was collected or compacted.

## Task Commits

1. Task 1, twelve worktrees and one awake: `4c70d2c8` (test)
2. Task 2, the growth script: `8e6972f9` (test), `f914a95a` (test), `4a136524` (feat)
3. Task 3, docs and four amendments: `72c5c1f2` (docs), `1a42ea71` (docs)

## Verification

| Command | Result |
|---------|--------|
| `node --test scripts/working-set-e2e.test.ts` | 3 pass, 0 fail |
| `node --test scripts/store-growth.test.ts` | 6 pass, 0 fail |
| `node --test scripts/docs-reference.test.ts scripts/adr.test.ts scripts/ci-scope.test.ts` | 154 pass, 0 fail |
| `node --test scripts/docs-reference.test.ts` after the last docs commit | 29 pass, 0 fail |
| `node --test scripts/ste100.test.ts` | 25 pass, 0 fail |
| `npm run typecheck`, `npm run lint`, `npm run schema:check` | pass |

`npm test` was not run; the orchestrator runs it after the merge.

## TDD Gate Compliance

- Task 2: the failing test was committed first (`8e6972f9`, 1 pass and 5 fail; `check tdd-red-evidence` answered `RED_EVIDENCE_OK`), then the implementation (`4a136524`). The one case that passed against the stub is the guard that nothing is written in the source. `f914a95a` corrects two mistakes of the RED tests (the configuration file is not in the file list; the wording of a refusal).
- Task 1 has no GREEN commit: it changes tests only, and they passed at once because plans 06-01 to 06-08 had built the behaviour. To see that they can fail, the agent turned off the nested drop and the forgetting of a gone folder for one run each. The nested case and the twelve-worktree case failed, and the sources were restored unchanged.

## Decisions Made

See `key-decisions` in the frontmatter.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing function] Pages and passages beyond the plan's wording**
- `docs/how-to/keep-the-store-healthy.md` lacked `worktree_failed`; one table row was added. The file is not in the plan's list.
- `docs/reference/mcp.md` and `cli.md` said that only `build` adds anything to the index, that a worktree added later needs a build, and that `gc.graceMs` is for file versions only. These passages now state what the code does.
- `gsd-atlas status` passes the Indexer's status through, so `indexer.unreadable` and `indexer.nestedDropped` are visible there and are listed in `cli.md` (`1a42ea71`).

**2. [Rule 1 - Bug] The plan's description of an equal worktree**
- The plan says an equal worktree adds rows to `overlays` and `overlay_files` only. `worktree_use` (plan 06-04) grows by one row too. The test allows exactly these three tables.

**Total deviations:** 2 (1 missing function, 1 bug in an expectation). No source file under `src/` changed.

## Known limits

- The limits of the worktree handling are on `docs/reference/alpha-limitations.md`.
- The measurement covers one repository, one machine and one kind of change.

## Later work

- `WORKTREE_REASON_WORDS` in `src/query/status.ts:255` has no words for `first_index`, `idle`, `sleep_failed`, `folder_gone`, `folder_gone_locked` and `unused_too_long`, so `gsd-atlas health` prints those codes as they are.
- Measure an equal worktree of a large repository, to explain the difference to the 8 KB of ADR 65.

## User Setup Required

None.

## Next Phase Readiness

The measurement that plan 06-10 builds on is in the table above and in the amendment of ADR 65.

---
*Phase: 06-code-map-codegraph-adapter-and-code-history*
*Completed: 2026-12-30*

## Self-Check: PASSED

The created files and the six commits were found, and the coverage block classifies with no error.
