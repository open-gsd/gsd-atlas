---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "51"
subsystem: rulebook
tags: [guide, ask-how, api-keys, docs, adr, browser-globals, node-lines, gap-closure]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plans 05-47 to 05-50 and 05-52: rows below members, second names, browser-global advice, built-in replacements and the lines a range needs"
provides:
  - "`ask how` finds an API by each of its names and counts a function of a copied module once"
  - "User pages that describe browser globals, built-in replacements, parts of a module and the lines of a range"
  - "Dated amendments of ADR 32 and ADR 33 (Proposed)"
affects: [verification of phase 5]

actuals:
  tokens: 9553
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 1a313a17bf5915facc89c1fc1e06d05c771f0172
plan_head_after: 61e3e62d804e22c6c804386562cdf930f2aedf7e

tech-stack:
  added: []
  patterns:
    - "A name in a question and the `api` of an exception are folded with `foldKey`, as a use is"

key-files:
  created: []
  modified:
    - src/host/guide.ts
    - src/host/guide.test.ts
    - src/rulebook/index.ts
    - src/sdk/index.ts
    - src/sdk/node/owners.ts
    - docs/reference/what-atlas-checks.md
    - docs/reference/alpha-limitations.md
    - docs/reference/rule-files.md
    - docs/reference/cli.md
    - docs/how-to/confirm-the-environment-profile.md
    - docs/explanation/how-atlas-decides-what-to-block.md
    - docs/adr/32-rulebook-and-rule-lifecycle.md
    - docs/adr/33-sdk-catalog.md
    - docs/adr/README.md

key-decisions:
  - "A symbol is matched against exceptions both as written and as `foldKey` spells it, so an exception is still listed when the catalog holds no facts"
  - "The reference names every global that 05-52-SUMMARY.md lists for lines 20 and 22, under the newest line a range reaches"
  - "The page and ADR 32 say that a deprecation mark of the TypeScript library or a type package blocks whatever a file loads"

requirements-completed: [SDK-01, RULE-01, RULE-06, PROF-06]

coverage:
  - id: D1
    description: "A question finds an API by each of its names, with its exceptions"
    requirement: RULE-01
    verification:
      - kind: integration
        ref: "src/host/guide.test.ts#ask how finds an API by each of its names"
        status: pass
    human_judgment: false
  - id: D2
    description: "The user pages say what blocks, what only advises and which Node lines are read"
    requirement: RULE-06
    verification:
      - kind: unit
        ref: "node --test scripts/docs-reference.test.ts scripts/sdk-content.test.ts"
        status: pass
    human_judgment: true
    rationale: "The tests check form, links and content rules. Whether each sentence matches the code is a judgment."
  - id: D3
    description: "ADR 32 and ADR 33 each end with a Proposed amendment, with one log line each"
    requirement: SDK-01
    verification:
      - kind: unit
        ref: "node --test scripts/adr.test.ts scripts/adr-citations-check.test.ts and the append-only check of Task 3"
        status: pass
    human_judgment: true
    rationale: "The records are proposals that the Open GSD team reviews."

duration: 6min
completed: 2026-12-24
status: complete
---

# Phase 5 Plan 51: Questions, user pages and decision records Summary

**`ask how` now answers `util.types.x`, `util#types.x` and a bare name like the hook does, and the user pages and ADR 32 and 33 describe what the gap plans built.**

## Performance

- **Duration:** about 6 minutes from the recorded start, after the context was read
- **Started:** 2026-12-24T07:42:26Z
- **Completed:** 2026-12-24T07:48:09Z
- **Tasks:** 3 of 3
- **Files modified:** 14, the ones the plan names

## Accomplishments

- `originalOf` says which key a copied key comes from. A bare name drops the copies before the limit of three is compared.
- What `ask how` says of a browser global already ends with the condition, through the judge of plan 05-49. A test now holds it.
- Six pages and two decision records are updated.

## Task Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 | 5a243e3 | test(05-51): ask how finds an API by each of its names |
| 1 | a2e74d1 | fix(05-51): ask how finds an API by each of its names |
| 2 | 9319b07 | docs(05-51): say when a browser global blocks and which Node lines are read |
| 2 | c192091 | docs(05-51): word the replacement and missing-line conditions precisely |
| 2 | 7967e2e | docs(05-51): the advice for browser globals is about Node's data only |
| 3 | 61e3e62 | docs(05-51): amend ADR 32 and ADR 33 with what the gap plans built |

## TDD Gate Compliance

Task 1 has a RED commit before its GREEN commit. The RED run was classified `RED_EVIDENCE_OK`: the named test ran and failed on its first assertion, no approved way for `util.types.isCog`. No refactor commit was needed.

## Verification

- Task 1 verify: 192 of 192 tests, lint, typecheck and schema check pass.
- The rulebook, host, guide and lint tests: 1369 of 1369 pass.
- Task 2 verify: 38 of 38 tests pass.
- Task 3 verify: 133 of 133 tests pass, and the append-only check exits 0.
- `npm test` was not run. The orchestrator runs it after the merge.

### Over Node's real documents

This plan changes no row, key or family. The documents and tools stay outside the repository.

- `oracle`, 1425 names: 5 silent although the document gives a reason, 3 breaks although the heading gives none. Both as after plan 05-50.
- `holes`: 0 names wrongly called missing on each of the five ranges.
- Copies on lines 18, 20, 22, 24 and 26 (169 to 188 copy keys each): every `originalOf` is a row of the same document. Bare names that more than three modules have fall from 7 to 4 (8 to 5 on line 26), and no name loses all its answers.
- No row of any of the eight documents has a part spelt through its module, such as `node:util#types.x`.
- `say`, the examples of the pages: a browser global is advice in a file without a Node module and a break with one; `events`, `buffer`, `path` and `url` count, `events-polyfill` and a type-only import do not; on `^20.0.0` all 28 globals of 05-52-SUMMARY.md are experimental breaks, on `^22.0.0` the four `crypto` names alone; `util.isDate` on `>=24.0.0` gets nothing.

## Deviations from Plan

**1. [Rule 1 - Bug] The test's `util.types.isCog` is listed as the document lists it**
- **Found during:** Task 1
- **Issue:** A method headed `util.types.isCog(value)` directly on the invented page gives the key `node:util#types.isCog`, which no real document has.
- **Fix:** The fixture has a property `util.types` with the method below it. **Committed in:** `5a243e3`

**2. [Rule 2 - Correctness] Statements on the pages narrowed or added to match the code**
- The advice for a browser global is about findings from Node's data. A TypeScript or type-package mark blocks in every file.
- While a needed line is missing, no Node API is named as a replacement.
- The sentence on `path.win32` also says that Windows is not supported in the alpha, because `scripts/docs-reference.test.ts` asks that of a sentence with `win32`.
- ADR 33 names a third known limit, an API removed before the range.

**Total deviations:** 2. No file outside `files_modified` changed. No dependency was added.

## For later plans and the verifier

Other work worth doing, not done here:

- The log in `docs/adr/README.md` is introduced by an earlier sentence that calls the records "Accepted ADRs". This plan changed no earlier line.
- The TypeScript marks are not range-checked for built-ins (recorded in 05-50-SUMMARY.md).

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-24*

## Self-Check: PASSED

The fourteen changed files and the six commits exist.
