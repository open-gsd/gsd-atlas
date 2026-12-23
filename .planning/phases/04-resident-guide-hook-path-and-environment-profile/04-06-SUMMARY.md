---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 06
subsystem: skills
tags: [skills, guide, ask-then-follow, tests]

requires:
  - phase: 04-02
    provides: "INTENT_TOOL_NAMES and TELL_TOOL_NAME through src/host-client/index.ts"
  - phase: 04-19
    provides: "Q1 = aliases: the code_* tools stay"
provides:
  - "gsd-atlas skill rewritten as ask-then-follow, process only"
  - "Skill tests that fail on versions, API names and rules in any skill folder"
affects: [04-13, 04-14, 04-21]

actuals:
  tokens: 6700
  tasks: 2
  commits: 7
commits: 7
plan_head_before: ff9b2601a18a77ad3c472d81985fafec103d1bc5
plan_head_after: aa705dad7b9ac30ba779d7c11d990441439eb383

tech-stack:
  added: []
  patterns:
    - "Skill text is checked line by line against fact patterns; fenced examples of Atlas tool calls are exempt"

key-files:
  created: []
  modified:
    - skills/gsd-atlas/SKILL.md
    - skills/gsd-atlas-module-author/SKILL.md
    - scripts/skills.test.ts
    - docs/how-to/install-the-skills.md
    - scripts/cleanroom/cleanroom.test.ts

key-decisions:
  - "The router skill keeps the guidance on reading code_* answers, which the existing tests require and Q1 = aliases keeps valid"
  - "The Open GSD team chose to adjust the one retired-evaluation test: it reads a temporary copy of the record with no skill hash; the frozen record is unchanged"

requirements-completed: [GUIDE-15]

coverage:
  - id: D1
    description: "The gsd-atlas skill teaches ask-then-follow and names the six intent tools and atlas_tell"
    requirement: GUIDE-15
    verification:
      - kind: unit
        ref: "scripts/skills.test.ts#routes to every intent tool"
        status: pass
    human_judgment: false
  - id: D2
    description: "No skill folder states a version, an API name or a rule"
    requirement: GUIDE-15
    verification:
      - kind: unit
        ref: "scripts/skills.test.ts#process only: no facts or rules in skill text"
        status: pass
    human_judgment: false
  - id: D3
    description: "The full suite is green with the rewritten skill"
    verification:
      - kind: other
        ref: "npm test"
        status: pass
    human_judgment: false

duration: 25min
completed: 2026-12-22
status: complete
---

# Phase 4 Plan 06: Ask-then-follow skills Summary

**Both skills now hold process only, the skill tests enforce it, and the full suite is green.**

## Performance

- **Duration:** about 25 min, including two stops for a decision
- **Completed:** 2026-12-22
- **Tasks:** 2
- **Files modified:** 5

## Task Commits

1. **Task 1: router skill** - `937443c` (test), `19d4ad2` (docs)
2. **Task 2: module-author skill** - `c39d089` (test), `c172489` (docs)
3. **Retired-evaluation test, by team decision** - `aa705da` (test)

The other two commits counted above record this plan's two halted states (`26501b6`, `0cd8305`).

## TDD evidence

`gsd_run check tdd-red-evidence` returned RED_EVIDENCE_OK for both tasks.

- **Task 1:** `routes to every intent tool` failed on its assertion (11 pass, 4 fail).
- **Task 2:** `process only: no facts or rules in skill text` failed on one line of the module-author skill, the grammar rule about third-party bundles (14 pass, 1 fail).

Tracer gate: `node --test scripts/skills.test.ts` passed again after the Task 1 commit.

## The retired-evaluation test

After Task 2, `npm test` had one failure: `probe atlas arm adds the plugin, the settings, the Skill tool and the atlas tools` in `scripts/cleanroom/cleanroom.test.ts`. The probe refused the skill file because it no longer matched the hash that `docs/eval/preregistration.md` records. The file at the base commit matched it, so this plan's rewrite was the cause. Plan 04-01 had already removed the pre-registration step from CI, and no Phase 4 plan changes `scripts/cleanroom/`.

**Decision (Open GSD team):** change only that test. It reads a temporary copy of the record with no skill hash, keeps every assertion, and the frozen record stays as it is.

- **Attempt 1:** the copy dropped only `stageB.skillSha256`. The probe rejected it with `stageB.skillSha256: Invalid input: expected string, received undefined`, because the parser requires the hash whenever `stageB` is present (`scripts/eval/prereg.ts:104`). 72 pass, 1 fail. The test file was restored and nothing was committed.
- **Attempt 2:** the copy drops the whole `stageB` block and sets `"stage": "A"`. 73 pass, 0 fail.

With this change the probe test no longer compares the shipped skill with the registered hash. No assertion changed.

## Verification

- `node --test scripts/cleanroom/cleanroom.test.ts scripts/skills.test.ts`: 73 pass, 0 fail.
- `npm test`, first run after the test change: exit 1, 5244 tests, 5239 pass, 2 fail, 3 skipped. The static checks ran alongside it.
  - `scripts/adr-e2e.test.ts`, the citation-handle `explain` case: the CLI and MCP answers differed, one marked `reconciling`.
  - `scripts/eval/claude-session.test.ts`, the timeout case: the init event was not kept.
- Each of those two files run once more on its own: 11 pass and 52 pass, 0 fail.
- `npm test`, second run, alone: exit 0, 5244 tests, 5241 pass, 0 fail, 3 skipped.
- `npm run lint`, `npm run typecheck`, `npm run schema:check`: exit 0.

## Deviations from Plan

**1. [Rule 3 - Blocking] Skill row in the install guide**
- **Found during:** Task 1
- **Issue:** scripts/docs-reference.test.ts requires the first sentence of each skill description in docs/how-to/install-the-skills.md, which the plan did not list.
- **Fix:** Updated that one table row.
- **Committed in:** `19d4ad2`

**2. [Team decision] One retired-evaluation test adjusted**
- **Found during:** Task 2
- **Issue:** The plan rewrites a skill whose hash the retired evaluation pins, and did not list the test that reads it.
- **Fix:** As described above.
- **Files modified:** scripts/cleanroom/cleanroom.test.ts
- **Committed in:** `aa705da`

**Total deviations:** 2 (1 auto-fixed, 1 by team decision). **Impact:** one table row and one test's input.

## Issues Encountered

The two failures in the first run after the test change did not repeat. Both cases depend on timing. An earlier plan in this phase recorded the same timeout case failing once.

## Notes for later plans

- The skill names `gsd-atlas profile confirm` (plan 04-18) and the intent tools and `atlas_tell` (plan 04-11). Neither exists yet.
- The skill says a `not_built` decision event adds nothing to memory, as plan 04-05 describes. Change it when Memory is built.
- `scripts/skills.test.ts` still reads `scripts/eval/questions/gsd-core.answers.json`. A change that removes that folder has to handle the test `no answer key item is named in the skill`.
- docs/how-to/install-the-skills.md still says `init` copies no skills, and its plugin section refers to the retired evaluation. Plan 04-13 changes the first.

## Known Stubs

None.

## User Setup Required

None.

## Self-Check: PASSED

The five modified files exist, the five task and test commits are ancestors of HEAD, and the final suite run passed.
