---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: 16
subsystem: rulebook
tags: [okf, bundle, confinement, approval, symlinks]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: the rule, exception and lowering readers, conceptHash and approvalOf (plan 05-08)
provides:
  - createFolderReader and createTextsReader over one BundleReader interface
  - loadBundle, which loads a repository or shared bundle and names every concept it cannot read
  - inForce, which says whether the current or the committed version of a concept applies
affects: [05-22, 05-24, 05-25, 05-29, 05-33, rulebook]

actuals:
  tokens: 11347
  tasks: 3
  commits: 6
plan_head_before: 73ce2bddb669f17fc3423976e0e2790d36a5ba90
plan_head_after: 58df44cd1776c49f8d6075a6f63933aca8c6aa11
commits: 6

tech-stack:
  added: []
  patterns:
    - "A confined read compares the real path with the joined path, so a link anywhere below the folder is refused"
    - "A problem with a whole bundle is an entry of unreadable, so a reader of that list cannot miss it"

key-files:
  created:
    - src/rulebook/bundle/reader.ts
    - src/rulebook/bundle/reader.test.ts
    - src/rulebook/bundle/load.ts
    - src/rulebook/bundle/load.test.ts
    - src/rulebook/bundle/in-force.ts
    - src/rulebook/bundle/in-force.test.ts
  modified:
    - src/rulebook/bundle/concepts.ts

key-decisions:
  - "root is the bundle's folder among the reader's paths: okf for a reader of a worktree or commit, empty for a reader of the folder itself"
  - "When two files give one id, the one in an Atlas folder keeps it and the other is unreadable with duplicate_id"
  - "Content that differs from the approved commit needs a later approval than that one, so an edit under an approval written by hand does not apply"

patterns-established:
  - "Where a concept was loaded from sets path, scope and class after the reader's value, so a file cannot override them"

requirements-completed: [RULE-02, RULE-04, RULE-15]

coverage:
  - id: D1
    description: "A shared folder is read without following a link below it, within entry, depth and size limits"
    requirement: RULE-02
    verification:
      - kind: unit
        ref: "src/rulebook/bundle/reader.test.ts#a link out of the folder is not followed"
        status: pass
      - kind: unit
        ref: "node --test src/rulebook/bundle/reader.test.ts"
        status: pass
    human_judgment: true
    rationale: "The plan marks its prohibition (never write the shared folder, never follow a link out) for judgment; a swap between check and open is a race that no test shows closed"
  - id: D2
    description: "A bundle loads by folder and by type, and every concept that cannot be read is named"
    requirement: RULE-15
    verification:
      - kind: unit
        ref: "src/rulebook/bundle/load.test.ts#an unreadable file is named and counted"
        status: pass
      - kind: unit
        ref: "src/rulebook/bundle/load.test.ts#this repository's own OKF files all read"
        status: pass
    human_judgment: false
  - id: D3
    description: "The derivation class and scope come from where a file was loaded"
    requirement: RULE-04
    verification:
      - kind: unit
        ref: "src/rulebook/bundle/load.test.ts#a file cannot choose its class"
        status: pass
    human_judgment: false
  - id: D4
    description: "The approved committed version stays in force until a person approves the next"
    requirement: RULE-04
    verification:
      - kind: unit
        ref: "src/rulebook/bundle/in-force.test.ts#an unapproved change keeps the approved version"
        status: pass
      - kind: unit
        ref: "src/rulebook/bundle/in-force.test.ts#a deleted rule file stays in force"
        status: pass
    human_judgment: false

duration: 5min
completed: 2026-12-23
status: complete
---

# Phase 5 Plan 16: Rule bundles and the version in force Summary

**A folder reader that follows no link, a bundle loader that names every concept it cannot read, and one decision that keeps the approved version in force until the next approval**

## Performance

- **Duration:** 5 min
- **Started:** 2026-12-23T21:56:30Z
- **Completed:** 2026-12-23T22:01:12Z
- **Tasks:** 3
- **Files modified:** 7

## Task Commits

1. **Task 1: a confined reader for a folder** - `b177c62` (test), `d1b6c0e` (feat)
2. **Task 2: load a bundle and report what cannot be read** - `58aeff6` (test), `a531d66` (feat)
3. **Task 3: which version is in force** - `7d2ba49` (test), `58df44c` (feat)

## RED evidence

Each record returned `RED_EVIDENCE_OK`, and the named test ran and failed on its planned assertion.

- Task 1: `a link out of the folder is not followed`, 12 of 12 failing against stubs.
- Task 2: `an unreadable file is named and counted`, 14 of 16 failing against an empty bundle.
- Task 3: `an unapproved change keeps the approved version`, 11 of 11 failing against a stub.

## Verification

- `node --test "src/rulebook/**/*.test.ts"`: 167 passed, 0 failed
- `npm run typecheck`, `npm run lint`, `npm run schema:check`: passed
- `npm test` was not run; the orchestrator runs it after the wave is merged

## Facts later plans need

- Nothing is exported from `src/rulebook/index.ts` yet; plan 05-22 does that.
- `loadBundle`'s `root` is the bundle's folder among the reader's paths. Paths outside it are ignored. A folder reader of a whole worktree would walk the whole repository, so give it the `okf` folder with `root: ''`, or give a reader that lists only `okf/` with `root: 'okf'`.
- The paths in a bundle are the reader's paths, so current and committed sides only match when both readers use the same base.
- `BundleProblem` is `ConceptProblem` plus `refused` (too large, a link or not a regular file), `duplicate_id`, `folder_missing` and `folder_incomplete`. The last two describe the whole bundle, with `root` or `.` as path, so they are not files to count.
- `folder_incomplete` covers both limits and a folder that cannot be opened. `BUNDLE_MAX_ENTRIES` and `BUNDLE_MAX_LEVELS` are exported.
- A draft carries `kind` beside the fields of its type. Drafts are only in `drafts`, never in the other lists.
- `inForce` takes `current` as a concept, `'unreadable'` or `undefined`. With `version: 'none'` there is a `concept` only when the current file read. The caller pairs the two sides.
- A link inside a shared folder is left out without a report, as the plan says. A business that links a rule file into its folder gets no rule and no notice.
- Plan 05-25 wants `source_not_allowed` for a repository file of type `SDK Source`. Today the loader only counts it in `other_okf`, so that plan has to change `load.ts`, which its file list does not name.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] A checklist reader was missing**
- **Found during:** Task 2
- **Issue:** `Bundle.checklists` needs a reader, and `concepts.ts`, outside `files_modified`, had none.
- **Fix:** Added `readChecklistConcept`, five lines over the existing shared reader.
- **Files modified:** src/rulebook/bundle/concepts.ts
- **Committed in:** `a531d66`

**2. [Rule 2 - Missing Critical] One id from two files**
- **Found during:** Task 2
- **Issue:** `okf/x.md` and `okf/atlas/rules/x.md` both give the rule id `x`, and ids name rules in exceptions and in the catalog.
- **Fix:** The file in the Atlas folder keeps the id; the other is unreadable with `duplicate_id`.
- **Files modified:** src/rulebook/bundle/load.ts
- **Committed in:** `a531d66`

**3. [Rule 2 - Missing Critical] A missing or incomplete folder is said**
- **Found during:** Tasks 1 and 2
- **Issue:** The planned `Bundle` shape has no place for a truncated listing or a missing shared folder, and a subfolder that cannot be opened would have been skipped in silence.
- **Fix:** A folder that cannot be opened marks the listing truncated, and both cases are entries of `unreadable`.
- **Files modified:** src/rulebook/bundle/reader.ts, src/rulebook/bundle/load.ts
- **Committed in:** `d1b6c0e`, `a531d66`

**4. [Rule 2 - Missing Critical] An edit under an approval written by hand would have applied**
- **Found during:** Task 3
- **Issue:** An approval written by hand records no hash (D-25), so an edited file still reads as approved. The plan's "both approved with different content: current" would then let a shell edit weaken a rule, against D-35 and T-05-35.
- **Fix:** When the content differs from the approved commit, the current approval must be later than the committed one. An older approved version restored in the working tree therefore waits as well.
- **Files modified:** src/rulebook/bundle/in-force.ts
- **Verification:** `a change under an approval written by hand is not approved`, `an older approved version does not come back without a new approval`
- **Committed in:** `58df44c`

---

**Total deviations:** 4 auto-fixed (3 missing critical, 1 blocking)
**Impact on plan:** One file outside the plan's list, by five lines. No new dependency.

TDD mode added a `test` commit before each task's `feat` commit.

## Issues Encountered

The first run of a new permission test left one temporary folder behind, because the cleanup hook ran before the permissions were restored. The test now restores them itself, and the folder was removed.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

The loader and the in-force decision are ready for the rule set (05-22) and the host (05-25). `.planning/REQUIREMENTS.md` is unchanged: `requirements ready-ids` reports all three ids as blocked by sibling plans.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-23*

## Self-Check: PASSED

The six created files exist, and all six task commits are ancestors of HEAD.
