---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 29
subsystem: code-map
tags: [touch, atlas_impact, affected-tests, text-search, ordering]

requires:
  - phase: 06 plan 28
    provides: touch(), MapUse with hop, Section, Gap, GAPS, BackEnd.dependents
provides:
  - "atlas_impact answer in files, in the order users, tests, distant (D-14)"
  - "orderFiles and compareFiles (hop, number of uses, path)"
  - "Reader.files(): path and content hash of every file in the index"
  - "BackEnd.snapshot and BackEnd.searchText on the alpha back-end"
  - "affectedTests and isTestPath"
affects: [06-30, 06-32, 06-33, 06-34, 06-50]

actuals:
  tokens: 172000
  basis: touched
  tasks: 3
  commits: 9
commits: 9
plan_head_before: 835655050f4a1de3dc783cb394e956063db94a85
plan_head_after: 4d370ed61c7b6a828dd6a7caaacd00e505fb8a16

tech-stack:
  added: []
  patterns:
    - "A section of a touch answer is a list of files, each once, at its smallest hop"
    - "A text search takes the snapshot of its caller and asks for the hashes after the reads"

key-files:
  created:
    - src/code-map/affected-tests.ts
    - src/code-map/affected-tests.test.ts
    - src/code-map/alpha/search.ts
    - src/code-map/alpha/search.test.ts
  modified:
    - src/code-map/touch.ts
    - src/code-map/types.ts
    - src/code-map/messages.ts
    - src/code-map/alpha/adapter.ts
    - src/fact-store/reader.ts
    - src/tenant/follower-overlay.ts
    - src/host/code-map.ts
    - src/guide/tools.ts
    - docs/reference/mcp.md

key-decisions:
  - "Default depth 2, maximum 5, at most 50 files in each section (the limits of src/query/defaults.ts)"
  - "A question waits 5000 ms by default; the test search reads at most 2000 files and 16 MiB. These three numbers are not from an approved table of constants"
  - "A row shows at most 5 places and 5 lines; `uses` has the full number of uses"
  - "A target that is a test file is not searched for by name"
  - "A name that several indexed files have is searched for with as many folders as it takes; test files count among them; a file in the root keeps its ending"

patterns-established:
  - "The ranking rule is written once, on orderFiles"

requirements-completed: [MAP-01]

coverage:
  - id: D1
    description: "A touch answer lists files, each once, in the order users, tests, distant, with bounded depth, files and time"
    requirement: "MAP-01"
    verification:
      - kind: unit
        ref: "src/code-map/touch.test.ts#direct users come first, then tests, then distant files"
        status: pass
      - kind: e2e
        ref: "scripts/code-map-e2e.test.ts#atlas_impact gives the targets and the files that use them, and code_impact answers as before"
        status: pass
    human_judgment: false
  - id: D2
    description: "A whole-word text search over one snapshot gives its watermark and names every searched file that changed"
    requirement: "MAP-01"
    verification:
      - kind: unit
        ref: "src/code-map/alpha/search.test.ts#every file that changed since the snapshot is listed"
        status: pass
      - kind: unit
        ref: "src/fact-store/store.test.ts#files lists every path with its content hash"
        status: pass
    human_judgment: false
  - id: D3
    description: "Affected tests from the walk and from the names of target files in the text of test files, with words that the list may miss one"
    requirement: "MAP-01"
    verification:
      - kind: unit
        ref: "src/code-map/affected-tests.test.ts#a test that names the file only in text is found"
        status: pass
      - kind: unit
        ref: "src/code-map/affected-tests.test.ts#test-kit is no test"
        status: pass
      - kind: unit
        ref: "src/code-map/affected-tests.test.ts#a name that two files have is searched for with its folder"
        status: pass
    human_judgment: false
  - id: D4
    description: "New and changed texts for agents, and the pages that describe the answer"
    verification:
      - kind: unit
        ref: "node --test scripts/ste100.test.ts scripts/docs-reference.test.ts"
        status: pass
    human_judgment: true
    rationale: "The reviewer result of each text in 06-STE100-REVIEW.md is open; a test cannot judge the wording"

duration: 19min
completed: 2026-12-30
status: complete
---

# Phase 6 Plan 29: Order of a touch answer, text search and affected tests Summary

**`atlas_impact` now answers in files, ordered users, tests, distant; the tests come from the walk and from a text search over one snapshot of the index.**

## Performance

- **Duration:** about 19 min, with one correction after the first report
- **Started:** 2026-12-30T14:44:36Z
- **Completed:** 2026-12-30T15:04Z
- **Tasks:** 3
- **Files modified:** 30

## Accomplishments

- Uses are grouped by file, with their number and smallest hop, and ordered by one written rule.
- The alpha back-end gives a snapshot of the index and searches its text for whole words, with caps.
- A new `tests` section lists the tests that a change may break and says that one can be missing.

## Task Commits

1. **Task 1: Group by file, count and order** - `b8074e0e` (test), `6ed61a85` (feat)
2. **Task 2: A text search over one snapshot** - `a33d6051` (test), `734d7e58` (feat)
3. **Task 3: Affected tests** - `c49cff32` (test), `885c477e` (feat)
4. **Correction of task 3: shared file names** - `e7b1d82d` (test), `4d370ed6` (fix)

## Verification

| Command | Result |
|---------|--------|
| Task 1: `node --test src/code-map/touch.test.ts && npm run typecheck && npm run lint` | pass, 12 of 12 |
| Task 2: `node --test` of the five files of the plan, then typecheck and lint | pass, 230 of 230 |
| Task 3: `node --test` of the four files of the plan, then typecheck and lint | pass, run together with `scripts/ste100.test.ts`: 78 of 78 |
| `node --test` over code-map, host, tenant, fact-store, query, guide, lint, mcp-shim, parity, docs-reference, ste100, code-map-e2e | 2469 tests, 2467 pass, 1 skipped (present before this plan), 1 fail |
| `node --test src/host/linter-config.test.ts`, with a temporary `node_modules` link | pass, 7 of 7 |
| `npm run schema:check` | pass |
| After the correction: the four files of task 3, `alpha/search.test.ts`, `scripts/ste100.test.ts`, typecheck, lint | pass, 94 of 94 |
| After the correction: `src/code-map/**`, `src/host/guide.test.ts`, `scripts/parity.test.ts` | pass, 125 of 125 |

The one failure of the full run is `the names are those of the installed ESLint`: it reads a file under `node_modules` of the checkout, and this worktree has none. With a link it passes. The link is removed. The run over the changed modules (2469 tests) was made before the correction.

`npm test` was not run, as the brief of this execution says.

## TDD Gate Compliance

Each task, and the correction, has its `test(06-29)` commit before its `feat(06-29)` or `fix(06-29)` commit. The RED evidence check gave `RED_EVIDENCE_OK` for each. One case of task 1, `equal files are ordered by path`, passed at RED, because the order by path was there before. The correction's case for a name that one file has passed at RED, because that behavior stays.

Two test files changed in a GREEN commit: the case on line ends in `search.test.ts` needed a runner that may run `git init`, and the two expected notes in `affected-tests.test.ts` follow the final words.

## Decisions Made

See `key-decisions`. Also: the tier of the envelope is the weakest tier of the sections that hold a file, so an empty section lowers nothing.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] An empty section lowered the tier of the whole answer**
- **Found during:** Task 1
- **Fix:** the tier is taken over the sections that hold a file
- **Files modified:** `src/host/code-map.ts`
- **Committed in:** `6ed61a85`

**2. [Rule 3 - Blocking] A fifth `Reader` object**
- **Found during:** Task 2
- **Issue:** the plan names four objects of type `Reader`; `src/tenant/empty-reader.ts` is a fifth
- **Fix:** it got `files()`
- **Committed in:** `734d7e58`

**3. [Rule 3 - Blocking] Files outside the list of the plan**
- `src/host/code-map.ts`, `src/tenant/types.ts`: the host renders the new sections and gives the back-end a tree that reads
- `src/query/impact.ts`: the walk takes a signal, so the time limit can stop it
- `src/code-map/index.ts`: exports of the new types
- `src/host/guide.test.ts`, `scripts/parity.test.ts`, `scripts/code-map-e2e.test.ts`: the shape of `users` changed
- `src/guide/tools.ts`, `docs/reference/mcp.md`, `docs/how-to/ask-the-guide-before-a-change.md`: they must still say what the answer holds
- `scripts/ste100-inventory.ts`, `06-STE100-REVIEW.md`: the new texts

**4. [Rule 1 - Bug] A common file name filled the test list**
- **Found during:** review of the first report
- **Issue:** the search for the bare name `index` listed most tests of the repository
- **Fix:** a name that several files of the snapshot have is searched for with its folders. In such a path a hyphen is part of a name, and backslashes are read as `/`
- **Files modified:** `src/code-map/affected-tests.ts`, `src/code-map/touch.ts`, `src/code-map/alpha/search.ts`, `docs/reference/mcp.md`
- **Committed in:** `4d370ed6`

Tests of this repository, asked through the real Host with the limit of 50 files lifted:

| Question about | From the walk | By text before | By text after |
|----------------|---------------|----------------|---------------|
| `src/code-map/index.ts` | 5 | 285 | 1 (`src/lint/boundaries.test.ts`, line 236) |
| `src/facts/index.ts` | 184 | 111 | 12 |

For `src/facts/index.ts` the walk stops at its row cap (gap `capped` about `users`). Two of the 12 files whose lines were read (`src/tenant/messages.test.ts`, `src/tenant/tenant.test.ts`) import that file, so there the text search gives back tests that the cap dropped, marked `named_in_text`.

---

**Total deviations:** 4 auto-fixed (2 bugs, 2 blocking)
**Impact on plan:** no work outside the three tasks.

## Texts for agents, reviewer result "open"

- the description of `atlas_impact`
- `GAPS.capped` (changed), `GAPS.depth_zero`, `GAPS.depth_reduced`
- `TEST_NOTES.may_be_missing`, `TEST_NOTES.not_searched`

## Issues Encountered

- `atlas_impact` has no argument for the depth or the number of files. The words of `capped` name only ways that work: a smaller question, a larger `budget_tokens` and `code_impact`.
- A name that only one file has is searched for bare, so a common word as a file name (`types`, where no other file has that name) can still list tests that have nothing to do with the target.
- Where the name is shared, a test is not found by its text when it writes the path without the folder, such as `./index.ts` from the same folder, or builds it from parts, such as `path.join('code-map', 'index.ts')`.
- A whole path that is the end of another one, such as `lib/index` beside `x/lib/index`, matches both.
- A test file that the index does not hold is not searched.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 06-30 adds its sections after `distant`; the field order is `targets`, `users`, `tests`, `distant`, `gaps`.
- 06-32 can sort its pages with `compareFiles`.
- 06-33 can call `snapshot` and `searchText` of the alpha back-end; `TextHits.watermark` is that of the snapshot.

## Later work

- A file that the walk drops at its row cap can come back as `named_in_text`, although it imports the target; the `tests` section then has no `capped` gap of its own.
- `linter-config.test.ts` fails in a worktree without its own `node_modules`.

---
*Phase: 06-code-map-codegraph-adapter-and-code-history*
*Completed: 2026-12-30*

## Self-Check: PASSED

The commits and the four new files are present, and the coverage block is read without error.
