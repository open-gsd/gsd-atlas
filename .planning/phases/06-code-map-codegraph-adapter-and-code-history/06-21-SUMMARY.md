---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 21
subsystem: docs
tags: [ste100, agent-text, decision-concepts, environment-profile]

requires:
  - phase: 06-code-map-codegraph-adapter-and-code-history
    provides: "plans 06-17 to 06-20: the checker, the pending list, the review record and the glossary terms"
provides:
  - rewritten evidence, open questions and body of the 13 alpha verdict records
  - new text of the environment profile, in the template and in this repository's profile
  - tests that a new profile text keeps the confirmation
  - review record rows for 14 texts, with the reviewer result open
  - an empty pending list
affects: [06-22, 06-65, verify-work]

actuals:
  tokens: 28600
  tasks: 2
  commits: 5
plan_head_before: b153a87dff30084aab05f4d9eed8ab53c2382428
plan_head_after: d3287e56009e69aed168c9e55a36477e0103998a

tech-stack:
  added: []
  patterns: []

key-files:
  created:
    - src/rulebook/profile/concept.test.ts
  modified:
    - okf/decisions/ (the 13 alpha-verdict records)
    - okf/atlas/environment-profile.md
    - src/rulebook/profile/concept.ts
    - scripts/ste100-inventory.ts
    - .planning/phases/06-code-map-codegraph-adapter-and-code-history/06-STE100-REVIEW.md

key-decisions:
  - "The profile text changes without a new confirmation, because the confirmation hash does not cover the body."
  - "The two quoted answers of the Open GSD team stay word for word and are marked in the inventory."
  - "No glossary term was added."

requirements-completed: [FOUND-08]

coverage:
  - id: D1
    description: "The 13 verdict records pass the measured limits, keep status draft and their verdict, and are off the pending list"
    requirement: "FOUND-08"
    verification:
      - kind: unit
        ref: "node --test scripts/ste100.test.ts scripts/alpha-verdicts.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "A profile written now has the new text, and a confirmed profile with the earlier text stays confirmed"
    requirement: "FOUND-08"
    verification:
      - kind: unit
        ref: "src/rulebook/profile/concept.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "A reader who did not write the 14 texts checks their words and their meaning"
    requirement: "FOUND-08"
    verification: []
    human_judgment: true
    rationale: "No review has happened. The writer compared the statements with the old texts, which is not a review."

duration: 14min
completed: 2026-12-30
status: blocked
---

# Phase 6 Plan 21: The decision concepts and the profile text Summary

The 13 alpha verdict records and the environment profile text are rewritten and pass the measured limits. The plan is blocked for one reason only: the independent review of Task 3 is not done.

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 | da1a8c7f | rewrite the decision concepts in short sentences |
| 2 (RED) | f2d78ec9 | add failing tests for a new profile text that keeps the confirmation |
| 2 (GREEN) | 95fb5d03 | rewrite the text of the environment profile |
| 1 (correction) | da172a21 | say in full what each installation tells the other host |
| 3 | d3287e56 | review rows, with the reviewer result open |

## Verification

| Command | Result |
|---------|--------|
| Task 1: `node --test scripts/alpha-verdicts.test.ts scripts/ste100.test.ts "src/rulebook/bundle/**/*.test.ts"` | first run 109 pass, 1 fail (six texts passed and were still pending). After the pending list was emptied: 110 pass, 0 fail |
| Task 2 RED: `node --test --test-reporter=tap src/rulebook/profile/concept.test.ts` | 1 pass, 2 fail, as expected. `RED_EVIDENCE_OK` for `a new text keeps the confirmation` |
| Task 2: `node --test "src/rulebook/profile/**/*.test.ts" scripts/ste100.test.ts && npm run typecheck && npm run lint` | 95 pass, 0 fail. Typecheck and lint pass |
| Task 3: `node --test scripts/ste100.test.ts scripts/alpha-verdicts.test.ts` | 44 pass, 0 fail |
| Extra: CLI and host profile tests, the two profile end-to-end tests, `docs-reference.test.ts` | 73 pass, 0 fail |
| Extra: `node --test "src/rulebook/**/*.test.ts"` | 496 pass, 15 fail, all in `linter/worker.test.ts` (see Issues) |
| `src/rulebook/linter/worker.test.ts` with the packages linked into the worktree for the run | 20 pass, 0 fail |
| `npm run schema:check` | pass |

`npm test` was not run.

## Length

The 14 texts had 1694 words and 11535 characters. They now have 2112 words and 13562 characters. The count covers titles, evidence, open questions and bodies of the records, and the title and body of the profile. The growth comes from splitting long sentences and from replacing short words that are not allowed with longer phrases.

## For the reviewer

Compare these points first, because a change of strength or scope is most likely there:

- "no longer" is "previously ..., but not at this time" (`bin`, `cli`, `ci-gates`, `skills`).
- "Should ...?" is "Is it better to ...?". "must" would be stronger.
- `host`: the two points of D-20 now have "must". "with different powers" is "lets each do different operations". "answered in part" is "has an answer for only a part of it".
- `host-client`: "drain each other when requests alternate" is now two sentences about each installation that tells the other host to complete its requests and stop.
- `command-runner`: "kept its approval model" is "The approval model of this part did not change".
- `query`: "unchanged in kind" is "did not change in type". "busy machine" is "the computer has much work".

## Open words

These words stay although the standard does not allow them, or gives them a different sense: "exact" (`command-runner`), "real" (`cli`), "registers" and "registered", "retire" and "retired" (verdict value), "word" in "Word for word", "surface", "shape", "process", "request", "question" and "answer" for a question to the team. Software names such as resident host, socket, seam, shim, envelope, cursor, citation, hook, wrapper, launcher and marker are technical names with no glossary entry.

## Decisions Made

- The body of this repository's profile changed, and no front matter key changed. `readConfirmed` accepts the profile, and the new test checks that.
- No approval or confirmation command was run on the repository. The new tests confirm only temporary copies of a fixture.

## Deviations from Plan

**1. [Rule 3 - Blocking] The pending entries left the list in Task 1, not in Task 3**
- The inventory test fails while a text that passes is still pending, so the Task 1 verify could not pass with the six entries. Commit da1a8c7f.

**2. [Plan text] `PENDING` is empty**
- The plan's acceptance names `okf/atlas/exceptions/node-sqlite.md` as the one entry that stays. That file passes every measured limit and was not on the list. It was not touched.

**3. [Rule 2] The host record's quoted answer is marked in the inventory**
- The plan asks that a quotation is marked there. Commit da1a8c7f.

**TDD:** RED is f2d78ec9 and GREEN is 95fb5d03. GREEN has the type `docs`, as the plan gives the message. No refactor commit.

## Issues Encountered

- `linter/worker.test.ts` reads `node_modules/eslint/package.json` at the repository root, so 15 of its tests fail in a worktree without its own packages. This plan changes no file under `src/rulebook/linter/`. It was not fixed.
- A profile concept that already exists keeps its body when a person confirms again (`buildProfileConcept` in `src/rulebook/profile/concept.ts`). Projects with a confirmed profile therefore keep the earlier text. This is the behavior from before this plan, and it was not changed.

## Known Stubs

None.

## Next Phase Readiness

The reviewer must check the 14 rows in `06-STE100-REVIEW.md`. After the findings are applied, the reviewer results and the status of this summary can change. Plan 06-22 has `node-sqlite.md`.

## Self-Check: PASSED

The created files and the five commits exist. The coverage block is accepted, with D3 left to a reviewer.
