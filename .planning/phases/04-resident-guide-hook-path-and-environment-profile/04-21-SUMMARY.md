---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 21
subsystem: infra
tags: [evaluation-retirement, corpus, ci, node-test]

requires:
  - phase: 04-01
    provides: "The team's choices A = delete, B = keep, C = same-as-A, and workflows that no longer run a retired gate"
  - phase: 04-17
    provides: "The last change to src/bin/compose.ts before this plan"
provides:
  - "Fourteen retired gate and corpus scripts and tests removed; thirteen listed files kept, each for a recorded importer"
  - "The last commit that holds the removed scripts, for the ci-gates verdict record"
  - "A CI shape test that fails if the grammar budget step is removed"
affects: [04-16, 04-18]

# tokens: chars/4 over the diff of the three edited files. The removed files are not counted
# (the whole diff, removals included, is about 72900 on the same scale).
actuals:
  tokens: 529
  tasks: 2
  commits: 2
commits: 2
plan_head_before: 88539ed505e55241e44456ffd2e97a1fe798b25a
plan_head_after: 715651a3bcc4e3520a7ff9aa54045f2451744bda

tech-stack:
  added: []
  patterns: []

key-files:
  created: []
  modified:
    - scripts/ci-config.test.ts
    - src/lang/test-runner.ts
    - corpora/README.md
  deleted:
    - scripts/eval/freeze-prereg.ts
    - scripts/eval/freeze-prereg.test.ts
    - scripts/recall.ts
    - scripts/recall.test.ts
    - scripts/recall-oracle.ts
    - scripts/corpus-gates.ts
    - scripts/corpus-gates.test.ts
    - scripts/size-gate.ts
    - scripts/size-gate.test.ts
    - scripts/corpus-check.ts
    - scripts/corpus-survey/lib.ts
    - scripts/corpus-survey/lib.test.ts
    - scripts/corpus-survey/survey.ts
    - scripts/corpus-survey/survey.test.ts

key-decisions:
  - "A file on the removal list stays when a kept script or test imports it, starts it as a child process or reads it"
  - "The test of a kept script stays with the script"
  - "The grammar budget step stays in the test job (D-08)"

requirements-completed: [FOUND-01]

coverage:
  - id: D1
    description: "Retired gate and corpus scripts that nothing kept uses are removed, and the tree still builds and tests"
    requirement: "FOUND-01"
    verification:
      - kind: other
        ref: "npm run typecheck && npm run lint && node --test scripts/ci-config.test.ts && npm test"
        status: pass
    human_judgment: false
  - id: D2
    description: "The test job still runs the grammar budget, and a test says so"
    requirement: "FOUND-01"
    verification:
      - kind: unit
        ref: "scripts/ci-config.test.ts#grammar budget step as the team chose"
        status: pass
    human_judgment: false
  - id: D3
    description: "Thirteen files on the removal list are still in the tree because something kept uses them"
    requirement: "FOUND-01"
    verification: []
    human_judgment: true
    rationale: "Removing them means also removing or changing importers that are not on this plan's list, which is the team's choice"

duration: 26min
completed: 2026-12-23
status: complete
---

# Phase 4 Plan 21: Remove the retired gate and corpus scripts Summary

**Fourteen retired scripts and tests are gone; the precise, freshness and pre-registration checks and the corpus fetch stay because kept code still uses them.**

## Performance

- **Duration:** about 26 min
- **Completed:** 2026-12-23
- **Tasks:** 2
- **Files:** 14 deleted, 3 modified

## Last commit that holds the removed scripts

`88539ed505e55241e44456ffd2e97a1fe798b25a`. Plan 04-16's `ci-gates` verdict record can cite it.

## Task Commits

1. **Task 1: retired gate scripts and corpus tooling** - `5d9f0f1` (chore)
2. **Task 2: grammar budget step** - `715651a` (ci)

## Files kept, and what keeps each one

Paths without a folder are in `scripts/eval/` for the pre-registration files and in `scripts/` for the rest.

| Kept file | Kept by |
|-----------|---------|
| `scripts/eval/verify-prereg.ts` and its test | imported by `analyze.ts:27` and `harness.ts:60` |
| `scripts/eval/prereg.ts` | imported by `analyze.ts:20`, `arms.ts:21`, `harness.ts:49`, `scripts/cleanroom/probe.ts:34`, `compare.ts:32`, `cleanroom.test.ts:12` |
| `scripts/precise-gate.ts` and its test | started as a child process by `scripts/precise-e2e.test.ts:177` and `:210` |
| `scripts/freshness-gate.ts` and its test | imported by `precise-gate.ts:96` |
| `scripts/corpus-fetch.ts` and its test | imported by `precise-gate.ts:94`; started by `scripts/eval/prepare-corpus.ts:215` |
| `scripts/corpus.ts` and its test | imported by `corpus-fetch.ts:7` and `scripts/eval/prepare-corpus.ts:10` |
| `corpora/corpora.json` | read by `corpus-fetch.ts:22`, `scripts/eval/prepare-corpus.ts:33`, `scripts/eval/questions.test.ts:121`, `corpus.test.ts:115` |
| `corpora/README.md` | read by `scripts/corpus.test.ts:208` |

`src/tenant/types.ts` and `src/bin/compose.ts` are unchanged: their comments name `precise-gate.ts --lazy`, which still exists.

## Verification

| Command | Result |
|---------|--------|
| `npm run typecheck`, `npm run lint` | exit 0 |
| Task 1: `node --test scripts/ci-config.test.ts` | pass, 49 of 49 |
| Task 1: `npm test` | exit 0: 5295 tests, 5292 passed, 0 failed, 3 skipped |
| Task 2: `node --test scripts/ci-config.test.ts` | pass, 50 of 50 |
| Task 2: the same with the budget step commented out, then restored | 2 failures, one of them the new case |
| Task 2: `npm run lint`, `npm test` | exit 0: 5296 tests, 5293 passed, 0 failed, 3 skipped |
| `npm run schema:check` | exit 0 |
| `scripts/docs-reference.test.ts`, `corpus.test.ts`, `src/lang/test-runner.test.ts` | pass |

`ls` of the five scripts in the acceptance criteria: `corpus-gates.ts` and `size-gate.ts` are absent; `precise-gate.ts`, `freshness-gate.ts` and `eval/verify-prereg.ts` are present for the importers above.

## Decisions Made

None beyond the team's recorded choices and the importer rule in the plan.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Two places pointed at a deleted script**
- **Found during:** Task 1
- **Issue:** a comment in `src/lang/test-runner.ts` named `scripts/recall.ts`, and `corpora/README.md` told the reader to run `scripts/corpus-check.ts`. The plan names neither.
- **Fix:** reworded both.
- **Verification:** typecheck, lint, `corpus.test.ts`, `test-runner.test.ts`.
- **Committed in:** `5d9f0f1`

**Total deviations:** 1 auto-fixed. **Impact:** wording only.

## Issues Encountered

- A local hook blocks shell searches and reads of indexed source files, so the `grep -rl` importer check was done by reading each file through CodeGraph and filtering the lines.
- CodeGraph's "used by" list names importers that do not exist (for example `scripts/angular-pilot/select.ts` for `precise-gate.ts`), so each importer above was confirmed from the import or spawn line.

## Known Stubs

None.

## Work outside this plan (left alone)

- `docs/how-to/run-the-measured-gates-locally.md`: the commands at lines 10, 27, 54 and 68 (`recall:corpus`, `gates:corpus`, `size-gate`, `gates:freshness`) name npm scripts that plan 04-01 removed, and line 131 describes the nightly job.
- Pages that link to it: `README.md:25`, `docs/reference/cli.md:554`, `docs/how-to/contribute-a-change.md:63` (which also says the measured gates block in CI).
- `.github/workflows/ci.yml:68-71`: the `Install ripgrep` step and its comment. No remaining test runs ripgrep.
- `modules/*/fixtures/*.truth.json`: `scripts/recall.ts` was their only reader. They ship in the npm package, and `src/lang/test-runner.ts` still skips them.
- Removing the kept files needs a choice about their importers: the `--trace` tests in `scripts/precise-e2e.test.ts`, and the rest of `scripts/eval/` and `scripts/cleanroom/`.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

FOUND-01 is shared with a plan that has no summary yet, so `requirements ready-ids` reports it blocked and REQUIREMENTS.md is unchanged.

---
*Phase: 04-resident-guide-hook-path-and-environment-profile*
*Completed: 2026-12-23*

## Self-Check: PASSED

The 14 removed files are absent and present at `88539ed`, the three edited files and this summary exist, and commits `5d9f0f1` and `715651a` are ancestors of HEAD.
