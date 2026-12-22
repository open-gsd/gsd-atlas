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
  tokens: 6400
  tasks: 2
  commits: 4
commits: 4
plan_head_before: ff9b2601a18a77ad3c472d81985fafec103d1bc5
plan_head_after: c1724890fe1ef1e6cdf0b1536f0bbd0458504e7c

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

key-decisions:
  - "The router skill keeps the guidance on reading code_* answers, which the existing tests require and Q1 = aliases keeps valid"

requirements-completed: []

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
        status: fail
    human_judgment: true
    rationale: "One retired-evaluation test pins the old skill hash; the Open GSD team has to choose how to change that."

duration: 11min
completed: 2026-12-22
status: halted
---

# Phase 4 Plan 06: Ask-then-follow skills Summary

**Both skills now hold process only and the skill tests enforce it. The plan is halted because `npm test` has one failure that needs a team decision.**

## Halted on one decision

`scripts/cleanroom/cleanroom.test.ts:1109` (`probe atlas arm adds the plugin, the settings, the Skill tool and the atlas tools`) fails with `the skill file ... does not match the registered Stage B hash`.

- The test runs the retired evaluation's probe against the real `skills/gsd-atlas/SKILL.md`.
- `docs/eval/preregistration.md:217` records the hash of the old skill. The file at the base commit matched it, so this plan's rewrite is the cause.
- Plan 04-01 removed the pre-registration step from CI. No Phase 4 plan changes or removes `scripts/cleanroom/`.
### First decision, and what happened

The Open GSD team chose to adjust the test: give it a temporary copy of the pre-registration without `stageB.skillSha256`, passed through `--prereg`, keeping every assertion and changing nothing else.

The agent made that change and ran `node --test scripts/cleanroom/cleanroom.test.ts scripts/skills.test.ts`: 72 pass, 1 fail. The probe rejects the copy with `stageB.skillSha256: Invalid input: expected string, received undefined`, because the parser requires the hash whenever `stageB` is present (`scripts/eval/prereg.ts:104`). The agent restored the test file. Nothing from this attempt is committed, and `npm test` was not run again because no tracked code changed.

### Choices now

1. **Recommended.** The test's temporary copy drops the whole `stageB` block and sets `"stage": "A"`. Still one file, and every assertion stays. A scratch check showed that `readPrereg` accepts such a record; the probe test itself has not been run with it. The probe then skips the hash check.
2. The test passes its own copy of the pre-registration with `stageB.skillSha256` set to the hash of the current skill file, computed in the test. Still one file; `stage` stays `B`. Untried.
3. `scripts/cleanroom/` is retired with the other evaluation tooling (D-07).

After one of these, `npm test` must pass and `status` here becomes `complete`. GUIDE-15 is then ready to mark; REQUIREMENTS.md is unchanged for now.

## Performance

- **Duration:** about 11 min
- **Completed:** 2026-12-22
- **Tasks:** 2 implemented
- **Files modified:** 4

## Task Commits

1. **Task 1: router skill** - `937443c` (test), `19d4ad2` (docs)
2. **Task 2: module-author skill** - `c39d089` (test), `c172489` (docs)

## TDD evidence

`gsd_run check tdd-red-evidence` returned RED_EVIDENCE_OK for both tasks.

- **Task 1:** `routes to every intent tool` failed on its assertion (11 pass, 4 fail).
- **Task 2:** `process only: no facts or rules in skill text` failed on one line of the module-author skill, the grammar rule about third-party bundles (14 pass, 1 fail).

Tracer gate: `node --test scripts/skills.test.ts` passed again after the Task 1 commit.

## Verification

- `node --test scripts/skills.test.ts`: 15 pass, 0 fail.
- `node --test scripts/skills.test.ts scripts/docs-reference.test.ts` (Task 1): 43 pass, 0 fail.
- `npm test`: exit 1, 5244 tests, 5240 pass, 1 fail (above), 3 skipped.
- `npm run lint`, `npm run typecheck`, `npm run schema:check`: exit 0.

## Deviations from Plan

**1. [Rule 3 - Blocking] Skill row in the install guide**
- **Found during:** Task 1
- **Issue:** scripts/docs-reference.test.ts requires the first sentence of each skill description in docs/how-to/install-the-skills.md, which the plan did not list.
- **Fix:** Updated that one table row.
- **Committed in:** `19d4ad2`

**Total deviations:** 1 auto-fixed. **Impact:** one table row.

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

The four modified files exist, the four task commits are ancestors of HEAD, and the failing suite run is reported above.
