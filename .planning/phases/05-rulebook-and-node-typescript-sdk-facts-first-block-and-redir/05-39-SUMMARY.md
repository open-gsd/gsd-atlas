---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "39"
subsystem: docs
tags: [adr, trust-boundaries, command-runner, eslint, rulebook, guide, sdk-catalog, okf, metrics]

requires:
  - phase: 05
    provides: "what plans 05-01 to 05-36, 05-45 and 05-46 built, which the amendments describe, and 05-38-PLAN.md for the counts"
provides:
  - "A dated Proposed amendment at the end of ADR 3, 4, 7, 14, 23, 31, 32 and 33 that says what phase 5 built"
  - "In ADR 32, an invented rule file and an invented exception file that a business can write against"
affects: [05-37, 05-38, 05-40, 05-43, 06]

actuals:
  tokens: 6200
  tasks: 2
  commits: 3

tech-stack:
  added: []
  patterns: []

key-files:
  created: []
  modified:
    - docs/adr/3-trust-boundaries.md
    - docs/adr/4-command-runner.md
    - docs/adr/7-fact-store-interface.md
    - docs/adr/14-value-dashboard.md
    - docs/adr/23-governed-rules-as-okf-concepts.md
    - docs/adr/31-guide-ask-and-tell.md
    - docs/adr/32-rulebook-and-rule-lifecycle.md
    - docs/adr/33-sdk-catalog.md

key-decisions:
  - "Each statement was checked against the source; where a summary and the code differ, the amendment follows the code"
  - "ADR 31 states that Codex hooks belong in the user's own settings, and says nothing of the installer, which plan 05-37 builds in this wave"
  - "An ask about the working tree asks for no approval, so ADR 31 and 32 name it beside the changed ESLint configuration as a difference from the commit hook and CI"

patterns-established: []

requirements-completed: [RULE-08, FOUND-06, SDK-01, RULE-02]

coverage:
  - id: D1
    description: "ADR 3, 4, 7 and 14 carry a Proposed amendment: the nodejs.org read and the shared folder, the ESLint worker and the git reads, the catalog database, the verdict counts"
    requirement: FOUND-06
    verification:
      - kind: other
        ref: "node --test scripts/adr.test.ts scripts/adr-citations-check.test.ts, and the plan's diff check of the four files"
        status: pass
    human_judgment: true
    rationale: "The checks prove that the change is append-only and worded as a proposal. Whether each statement matches the code is for a reader to judge."
  - id: D2
    description: "ADR 23, 31, 32 and 33 carry a Proposed amendment: OKF types and folders, the Guide as built, the rule format and lifecycle, the SDK facts and their limits"
    requirement: RULE-02
    verification:
      - kind: other
        ref: "node --test scripts/adr.test.ts scripts/adr-citations-check.test.ts, and the plan's diff check of the four files"
        status: pass
      - kind: manual_procedural
        ref: "the two example files of ADR 32 read with readRuleConcept and readExceptionConcept, both with no ignored key"
        status: pass
    human_judgment: true
    rationale: "Whether the text describes the built behaviour is for a reader to judge."

duration: 11min
completed: 2026-12-23
status: complete
commits: 3
plan_head_before: 9242d80e2760fae8c6e3bf935dfb7764b0437a87
plan_head_after: 59d3a893ea049584417c4276a6c0bdfd0db7bcd5
---

# Phase 05 Plan 39: Proposed ADR amendments for what phase 5 built Summary

**Eight design records end with a dated Proposed amendment that says what phase 5 built, among them when repository code runs, what is sent to nodejs.org, and the file format of a rule and an exception.**

## Performance

- **Duration:** 11 min
- **Completed:** 2026-12-23
- **Tasks:** 2
- **Files modified:** 8

## Task Commits

1. **Task 1: ADR 3, 4, 7 and 14** - `1432e6f` (docs)
2. **Task 2: ADR 23, 31, 32 and 33** - `53338a4` (docs)
3. **Follow-up: ADR 4, an ignored user configuration leaves the linter on** - `59d3a89` (docs)

## Verification

- Both verify commands of the plan pass. `adr.test.ts`, `adr-citations-check.test.ts` and `docs-reference.test.ts`: 133 pass, 0 fail.
- All eight files only gain lines. No status line changed.
- `npm test` was not run, as the executor brief says. No code changed, so lint and typecheck were not run.

## Sentences that depend on plan 05-38 being merged

All are in the ADR 14 amendment. The closed lists and the storage are merged (plan 05-06); the recording is plan 05-38.

- "Phase 5 built the first of those counts, whether rules are followed."
- Points 1 and 2, which say what is counted.
- Point 4: the file `guide/metrics/<store id>.db` for each repository, and "`gsd-atlas status` shows the counts and `--since` applies to them."
- Point 5, the whole point.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The stated limit of the committed profile did not match the code**
- **Found during:** Task 2
- **Issue:** The dispatch note and `05-29-SUMMARY.md` say that a profile changed and committed in one go is caught only by the check against a base. The check of staged files also asks for the approval (`src/host/check.ts`), so the commit hook catches it where it runs.
- **Fix:** ADR 32 says both: the commit check where the hook runs, and the check against a base for a commit that skips the hook.
- **Committed in:** `53338a4`

**2. [Rule 2 - Missing critical] An off switch with a silent way back**
- **Found during:** the check of Task 1's text against `src/host/config.ts` and `src/host/host.ts`
- **Issue:** A user configuration that does not read is ignored as a whole, so `providers.disabled` then turns off neither the download nor the linter, which runs repository code. ADR 4 did not say so.
- **Fix:** One sentence in ADR 4. ADR 3 already had it for the download.
- **Committed in:** `59d3a89`

**Total deviations:** 2 (1 wording made to match the code, 1 missing limit). **Impact:** documents only.

## Noticed, not done

- **FOUND-06 reads differently from what was built.** Its text says the catalog tables sit behind the fact-level interface. They sit behind their own `Catalog` interface in their own database. The ADR 7 amendment says so. The requirement was marked complete because the ready-ids gate reported it ready.
- **D-50 and D-51 name one difference between an ask and the commit hook and CI.** There is a second one: an ask about the working tree asks for no approval. User documentation that says "one exception" should be read with this.
- **A corrupt catalog with the download off stays.** `gsd-atlas rules refresh` then answers `off` and removes nothing (`src/host/facts.ts`).
- **A misspelled user configuration turns the linter back on**, with a warning only. Keeping the linter off when the file does not read would be a code change and a decision for the team.
- **`docs/adr/README.md` has an amendment log** that does not list these amendments, nor the one of 2026-12-22 for ADR 4. The file is outside this plan.
- `.planning/phases/05-*/05-29-SUMMARY.md` still carries the older wording of the profile limit.

## For later plans

- `RULE-08`, `SDK-01` and `RULE-02` are shared with plans that have no summary yet, so `REQUIREMENTS.md` marks only `FOUND-06`.
- The plans of this wave that change `src/cli/`, `src/host/` and the user documents were not visible here. A change of behaviour in them that an amendment describes needs a line in that record.

## Known Stubs

None.

## User Setup Required

None.

## Self-Check: PASSED

- Found: the eight ADR files, each with a heading `## Amendment 2026-12-23: ... (Proposed)`.
- Found in HEAD: `1432e6f`, `53338a4`, `59d3a89`.
