---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: 08
subsystem: rulebook
tags: [okf, yaml, zod, approval, content-hash]

requires:
  - phase: 04-resident-guide-hook-path-and-environment-profile
    provides: the OKF frontmatter reader and the canonical form of the profile concept
provides:
  - readRuleConcept, readExceptionConcept and readLoweringConcept with named refusals
  - conceptHash and approvalOf
  - one verification written as a mapping counts as current
affects: [05-16, 05-22, 05-24, 05-33, 05-41, rulebook]

actuals:
  tokens: 10014
  tasks: 3
  commits: 6
plan_head_before: d87b397db1d77c4cc9b50b1e590fdf5a90a5970e
plan_head_after: e6e12f0f094ec0492a62a8bfce20c90c0292ac5e
commits: 6

tech-stack:
  added: []
  patterns:
    - "Strict zod shapes for the keys Atlas owns, loose ones for the other OKF keys"
    - "A refused file is a value with a problem and an Atlas key name, never the file's text"

key-files:
  created:
    - src/rulebook/bundle/concepts.ts
    - src/rulebook/bundle/concepts.test.ts
  modified:
    - src/rulebook/okf/frontmatter.ts
    - src/rulebook/okf/frontmatter.test.ts
    - src/rulebook/profile/concept.ts

key-decisions:
  - "A concept with no status is stable, as OKF v0.3 says; approval still needs a current verification by a person"
  - "Frontmatter values that are not plain data (sets, dates, bytes, cycles, .nan, .inf) are refused as invalid_yaml, because the content hash would not see a change in them"
  - "A recorded hash that differs or cannot be read is outdated, whatever the status; a draft or deprecated concept is otherwise none"

patterns-established:
  - "approvalOf takes anything with frontmatter and body: a reader's value or parseConcept's result"

requirements-completed: [RULE-02, RULE-03, RULE-11, RULE-15]

coverage:
  - id: D1
    description: "One verification written as a mapping is current; a repeated key does not parse"
    requirement: RULE-15
    verification:
      - kind: unit
        ref: "src/rulebook/okf/frontmatter.test.ts#one verification written as a mapping is current"
        status: pass
      - kind: unit
        ref: "src/rulebook/okf/frontmatter.test.ts#a repeated key is refused"
        status: pass
    human_judgment: false
  - id: D2
    description: "Rules, exceptions and lowerings read as OKF concepts, with named refusals"
    requirement: RULE-02
    verification:
      - kind: unit
        ref: "node --test src/rulebook/bundle/concepts.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "A file cannot give itself a derivation class; the key is ignored and listed"
    verification:
      - kind: unit
        ref: "src/rulebook/bundle/concepts.test.ts#a rule cannot set its own derivation class"
        status: pass
    human_judgment: true
    rationale: "The plan marks this prohibition for judgment: no loader reads the class from a file yet, so a test cannot show that none ever will"
  - id: D4
    description: "An approval is current only for the content it saw, and lifecycle writes keep it"
    requirement: RULE-11
    verification:
      - kind: unit
        ref: "src/rulebook/bundle/concepts.test.ts#a lifecycle key keeps the approval"
        status: pass
      - kind: unit
        ref: "src/rulebook/bundle/concepts.test.ts#a changed text outdates the approval"
        status: pass
    human_judgment: false

duration: 6min
completed: 2026-12-23
status: complete
---

# Phase 5 Plan 08: Rule, exception and lowering concepts Summary

**Three strict OKF readers for rules, exceptions and lowered rules, with a pinned content hash that keeps a person's approval current only for the content it saw**

## Performance

- **Duration:** 6 min
- **Started:** 2026-12-23T21:38:18Z
- **Completed:** 2026-12-23T21:44:18Z
- **Tasks:** 3
- **Files modified:** 5

## Task Commits

1. **Task 1: one verification and repeated keys** - `c28246b` (test), `32defe7` (fix)
2. **Task 2: the three concept shapes** - `928e7e6` (test), `5f437c1` (feat)
3. **Task 3: content hash and current approval** - `7522f1b` (test), `e6e12f0` (feat)

## RED evidence

Each record passed `check tdd-red-evidence` (`RED_EVIDENCE_OK`), and the named test failed on its planned assertion.

- Task 1: `one verification written as a mapping is current`, 1 of 7 failing. The repeated-key case passed at once: the YAML library already refuses repeated keys, so no parser option was added (research assumption A5 holds).
- Task 2: `a rule without a check is guidance`, 15 of 16 failing against a stub that refused every file.
- Task 3: `a lifecycle key keeps the approval`, 6 of 24 failing against stubs.

## Verification

- `node --test "src/rulebook/**/*.test.ts"`: 83 passed, 0 failed
- `npm run typecheck`, `npm run lint`, `npm run schema:check`: passed
- `npm test` was not run; the orchestrator runs it after the wave is merged

## Facts later plans need

- Nothing is exported from `src/rulebook/index.ts` yet (left alone for plan 05-01; plan 05-22 adds the exports).
- A reader returns `{ ok, value }` or `{ ok: false, problem, field? }`. A value holds `id`, `status`, `frontmatter`, `body` as written and `ignored_keys`.
- Ids, and the rule ids inside exceptions and lowerings, allow only `a-z`, `0-9`, dot, dash and slash. A rule file with a capital letter or an underscore in its name is refused with field `id` (plans 05-16 and 05-24).
- An exception has `until` (the date) and `expires_at` (the first millisecond after that day in UTC). It holds while now is less than `expires_at`.
- Absent values are null: `check`, `approved_way`, `folders`, `options`, `in`, `until`, `fact_sha256`. `platforms` and `sources` are empty lists.
- `ignored_keys` lists every `x-atlas-*` key without an effect on that type, not only `x-atlas-derivation`. Lifecycle keys and `x-atlas-approval` are not listed.
- A symbol key may be a bare module (`example-logger`, `node:widgets`).
- `generated` and `verified` have no shape check in the readers; `approvalOf` decides what they are worth.
- `CONCEPT_TYPES` also names `Checklist`, which has no reader yet.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] Values the content hash cannot see are refused**
- **Found during:** Task 2
- **Issue:** YAML tags such as `!!set` and `!!timestamp` give objects that hash as empty, `.nan` and `.inf` hash as null, and a self-referring alias cannot be hashed. A change inside such a value would have kept an approval current.
- **Fix:** The readers refuse frontmatter that is not plain data (`invalid_yaml`), and `approvalOf` returns `none` rather than throwing on a value it cannot hash.
- **Files modified:** src/rulebook/bundle/concepts.ts
- **Verification:** `a file that cannot be read is a named problem and never a throw`, `a concept that cannot be hashed has no approval`
- **Committed in:** `5f437c1`, `e6e12f0`

**2. [Rule 3 - Blocking] `canonical` exported from the profile concept**
- **Found during:** Task 3
- **Issue:** The plan asks for the same canonical form as the profile concept, and the function was private to a file outside `files_modified`.
- **Fix:** Added the `export` keyword; nothing else changed.
- **Files modified:** src/rulebook/profile/concept.ts
- **Committed in:** `e6e12f0`

---

**Total deviations:** 2 auto-fixed (1 missing critical, 1 blocking)
**Impact on plan:** No change of scope.

TDD mode added a `test` commit before each task's `fix` or `feat` commit.

## Issues Encountered

Work noticed and left alone: a `generated.at` or `verified.at` written without a time zone is read as local time, so two machines can disagree about whether such a verification is current. This was so before this plan.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

The file format and the approval check are ready for the bundle loader (05-16), the rule engine (05-22), the person commands (05-24) and the approval findings (05-33). `.planning/REQUIREMENTS.md` is unchanged: all four requirement ids are shared with plans that have no SUMMARY yet.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-23*

## Self-Check: PASSED

Both created files exist, and all six task commits are ancestors of HEAD.
