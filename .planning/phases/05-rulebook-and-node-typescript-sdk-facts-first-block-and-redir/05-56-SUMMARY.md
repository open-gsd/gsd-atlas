---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "56"
subsystem: rulebook
tags: [removed-apis, node-lines, deprecations, availability, constructors, ask-how, gap-closure]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plan 05-54: rows of kinds deprecated and removed, .new keys, import.meta rows; plan 05-55: construct uses and import.meta uses"
provides:
  - "A new use of an API that Node removed before the lowest version of the range blocks as missing (D-55)"
  - "`linesBefore`: line 20 is downloaded last for a range above it, for replacements only"
  - "`ApiFacts.gone`, `WORDING.gone`, `WORDING.goneFact`, `WORDING.bySize`"
  - "`ask how` reads `new X` and `new X(…)`, and names a class without calling it"
affects: [verification of phase 5]

actuals:
  tokens: 7600
  tasks: 3
  commits: 6
commits: 6
plan_head_before: c63aac3f123fd6631214c188aced765826f18abb
plan_head_after: 2197e34ea1a6d1180890bda3e8dd9c367a027f66

tech-stack:
  added: []
  patterns:
    - "Rows of a key are sorted by kind: a page's rows document it, the list of deprecations speaks alone only without them"

key-files:
  created: []
  modified:
    - src/rulebook/node-range.ts
    - src/rulebook/index.ts
    - src/host/facts.ts
    - src/sdk/build.ts
    - src/host/rulebook.ts
    - src/rulebook/families/index.ts
    - src/rulebook/families/node.ts
    - src/rulebook/families/wording.ts
    - src/host/guide.ts

key-decisions:
  - "A removed name does not borrow the start versions of what holds it: they list every later line and would take its removal back"
  - "An API that only the lists of deprecations still name is never offered as a replacement"
  - "The TypeScript family is unchanged: it passes a key that Node's data says was removed, as it passes a documented one"

requirements-completed: [SDK-01, RULE-01, RULE-06, PROF-06, GUIDE-06]

coverage:
  - id: D1
    description: "Line 20 is built last for a range above it, and a range is ready without it"
    requirement: SDK-01
    verification:
      - kind: unit
        ref: "src/rulebook/node-range.test.ts#the line that is read below a range"
        status: pass
      - kind: integration
        ref: "src/host/facts.test.ts#the line below a range is read last, and a range is ready without it"
        status: pass
    human_judgment: false
  - id: D2
    description: "An API that Node removed is missing from then on, with the replacement as the approved way"
    requirement: PROF-06
    verification:
      - kind: integration
        ref: "src/host/rulebook.test.ts#an API that Node removed is missing from then on"
        status: pass
      - kind: integration
        ref: "src/host/rulebook.test.ts#the page of deprecations speaks only where no line has an entry"
        status: pass
      - kind: unit
        ref: "src/rulebook/judge.test.ts#an API that is gone is a break that names what Node names instead"
        status: pass
    human_judgment: false
  - id: D3
    description: "A constructor finding names both replacements, and ask how answers for constructors and removed APIs"
    requirement: GUIDE-06
    verification:
      - kind: unit
        ref: "src/rulebook/judge.test.ts#a constructor with two replacements names both"
        status: pass
      - kind: integration
        ref: "src/host/guide.test.ts#ask how answers for a constructor, import.meta and a removed API"
        status: pass
    human_judgment: false

duration: 19min
completed: 2026-12-24
status: complete
---

# Phase 5 Plan 56: APIs that Node removed Summary

**`crypto.createCipher` on `>=22.0.0` is now refused with `crypto.createCipheriv` as the approved way, and every other API that Node removed before a range is judged as missing.**

## Performance

- **Duration:** 19 minutes
- **Started:** 2026-12-24T13:31:56Z
- **Completed:** 2026-12-24T13:51:28Z
- **Tasks:** 3 of 3
- **Files modified:** 14, the ones the plan names

## Accomplishments

- A removal that the list of deprecations tells makes an API missing. The verdict needs only the lines of the range; line 20 adds the replacement.
- Rows of the list of deprecations no longer outweigh the headings of older lines. The state plan 05-54 left is ended: `new DatabaseSync('a')` and `new StatementSync()` say the same as at ec55bbc on `>=22.0.0` (two breaks), `>=24.0.0` and `^24.0.0` (one break), compared over the full output.
- `new Buffer(1)` names `Buffer.from`, and `Buffer.alloc` for a size, on `^20.0.0`, `^22.0.0` and `>=24.0.0`.
- `ask how` over the real documents answers for `new Buffer`, `import.meta.main` and `crypto.createCipher` as the hook judges them, and for `Buffer` it speaks of the class.

## Task Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 | c2b918e | test(05-56): read one Node line below the range |
| 1 | 15eb72e | feat(05-56): read one Node line below the range |
| 2 | 6d60e4e | test(05-56): block an API that Node removed before the range |
| 2 | 149ca6f | feat(05-56): block an API that Node removed before the range |
| 3 | 5985ffb | test(05-56): ask how answers for constructors and removed APIs |
| 3 | 2197e34 | feat(05-56): ask how answers for constructors and removed APIs |

## TDD Gate Compliance

Each task has its `test` commit before its `feat` commit, and each of the seven planned cases was classified `RED_EVIDENCE_OK` on an assertion. The range case could not load at first, so it was classified with a temporary stub of `linesBefore` that was not committed. Two assertions were added later (the listed and removed name, and the closed range in `ask how`); each was seen to fail before its fix, and each was committed with the `feat` commit. Three expectations of the new cases were wrong and were corrected in the `feat` commits: two on punctuation and the "Do not use" lead of `ask how`, and one of them in the module page of a test catalog, which now says since when it exists. No refactor commit was needed.

## Verification

- Task 1 verify: 99 of 99 tests, lint, typecheck and schema check pass.
- Task 2 verify: 502 of 502 tests, lint, typecheck and schema check pass. `what else the catalog holds changes nothing of what is said on a range` and the request-counting cases pass unchanged.
- Task 3 verify: 83 of 83 tests, lint, typecheck and schema check pass. `ask how finds an API by each of its names` passes unchanged.
- `src/host`, `src/rulebook`, `src/sdk`, `src/bin`, the boundaries test and four scripts: 1498 of 1498 pass.
- `npm test` was not run. The orchestrator runs it after the merge.

### Over Node's real documents

The documents and tools stay outside the repository.

- `removed`: 75 removed keys, 0 present on Node 26.15.1.
- `corpus`, 3023 files: the findings are identical to the main checkout on `>=20`, `>=22`, `>=24` and `^22`. No finding was lost or added.
- `memory`, 98 uses, silent before and after: `>=20` 51 to 28, `>=22` 56 to 33, `>=24` 59 to 36, `^22` 41 to 30.
- `oracle`: output identical to the main checkout.
- `holes`: it now lists 39, 40, 40, 6 and 40 names on its five ranges, where it listed none before. Every one carries a removed version and is meant: the tool counts a removal row as a row of that line.
- On `>=22.0.0`, `createCipher` and `createDecipher` name `createCipheriv` and `createDecipheriv`. On `>=24.0.0`, `util.isDate` names `util/types#isDate`.

## Decisions Made

See `key-decisions`. All other choices follow the plan.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] A borrowed start version took a removal back**
- **Found during:** Task 2, the comparison over the real documents
- **Issue:** `module._debug` is only listed by the lines that had it, so it took the versions of its module. Those name one version for each line, which counts as added again, and the removal in 25 was lost on `>=20`.
- **Fix:** A removed name borrows nothing. Without a start of its own it is `0.0.0`, as the plan says for one that no document dates.
- **Files modified:** `src/host/rulebook.ts`, `src/host/rulebook.test.ts`
- **Committed in:** `149ca6f`

**2. [Rule 2 - Correctness] A gone API is never a replacement**
- **Found during:** Task 2
- **Issue:** A gone API has no level, so on a range that ends before its removal `usable` would have let another API send an agent to it. Before this plan it had no facts and was refused.
- **Fix:** `usable` refuses facts with `gone`.
- **Files modified:** `src/rulebook/families/node.ts`
- **Committed in:** `149ca6f`

**3. [Rule 1 - Bug] `ask how` stated "added in 0.0.0"**
- **Found during:** Task 3
- **Issue:** For an API with no known start that a closed range still has, the fact named a version that does not exist.
- **Fix:** It says "with no version that added it".
- **Files modified:** `src/host/guide.ts`, `src/host/guide.test.ts`
- **Committed in:** `2197e34`

**Total deviations:** 3. No file outside `files_modified` changed. No dependency was added.

## For the verifier and later plans

- An open range now blocks a name that a later line of it removed, also where no line names a replacement: for example `fs.F_OK`, `util.log` on `>=22`, `process.assert` and `assert.CallTracker`. This is D-07 with D-55.
- A removed API is no longer asked of the installed TypeScript marks, so it gets the availability finding alone. Behind a presence test it gets nothing (D-03).
- Not done here, and as before this plan: `ask how` gives no approved way for `fs.promises`, and says "Use it" for `process.umask`, which Node deprecates without a level of its own.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-24*

## Self-Check: PASSED

The 14 changed files and the six commits exist.
