---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "58"
subsystem: rulebook
tags: [approved-way, availability, missing-module, type-assertion, gap-closure]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plans 05-55 to 05-57: import.meta and construct uses, removed APIs, the pages of what Atlas checks"
provides:
  - "A member of a module that a part of the range lacks takes the way of the module: `WORDING.loadThenTest`, with no static import as example"
  - "A value under a TypeScript assertion in angle brackets is read like one under `as`"
affects: [verification of phase 5]

actuals:
  tokens: 2200
  tasks: 2
  commits: 4
commits: 4
plan_head_before: ab622430fb78e246fa174b7009db61cb5f37c567
plan_head_after: b45daaf3a3bfbb8ea8d6d712317ef87d01715d31

tech-stack:
  added: []
  patterns: []

key-files:
  created: []
  modified:
    - src/rulebook/families/node.ts
    - src/rulebook/judge.test.ts
    - src/host/guide.test.ts
    - src/rulebook/uses/queries.ts
    - src/rulebook/uses/analyse.test.ts
    - docs/reference/what-atlas-checks.md

key-decisions:
  - "Whether a module is in the range comes from the API facts of its own key; an unknown module and a global keep the way of before"
  - "The module is asked about in the range that the use is judged with, so under a version test a later member keeps its own way"

requirements-completed: [PROF-06, GUIDE-05, RULE-01]

coverage:
  - id: D1
    description: "The approved way for a member of a module that the range lacks names no static import, and passes when written back"
    requirement: PROF-06
    verification:
      - kind: unit
        ref: "src/rulebook/judge.test.ts#a member of a module that the range lacks is not sent to a static import"
        status: pass
      - kind: integration
        ref: "src/host/guide.test.ts#ask how names what the hook enforces, the exceptions that matter and what is only advice"
        status: pass
    human_judgment: false
  - id: D2
    description: "A type assertion in angle brackets hides no use and no guard"
    requirement: RULE-01
    verification:
      - kind: unit
        ref: "src/rulebook/uses/analyse.test.ts#a member of an imported name is a use"
        status: pass
    human_judgment: false
  - id: D3
    description: "The page names a name that is declared first and assigned later as not judged"
    verification:
      - kind: unit
        ref: "node --test scripts/docs-reference.test.ts"
        status: pass
    human_judgment: true
    rationale: "The test compares commands, codes and links, not the meaning of the sentence"

duration: 10min
completed: 2026-12-24
status: complete
---

# Phase 5 Plan 58: An approved way that works where the module is missing Summary

**A denial of a member of `node:sqlite` on Node 20 now says to load the module with `await import()` behind a version test, and no longer prints a static import that fails there.**

## Performance

- **Duration:** about 10 minutes; the recorded start (2026-12-24T15:17:28Z) is after most of the reading
- **Tasks:** 2 of 2
- **Files modified:** 6

## Task Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 | a151cbb | test(05-58): the way for a member of a module that the range lacks |
| 1 | c2a9d07 | fix(05-58): name a way that works where the module is missing |
| 2 | 681ee41 | test(05-58): a value under a type assertion in angle brackets |
| 2 | b45daaf | fix(05-58): read a value under a type assertion |

## TDD Gate Compliance

Each task has its `test` commit before its `fix` commit, and both RED runs were classified `RED_EVIDENCE_OK`.

- Task 1: the case failed on its first assertion, a static import as the way for `import { turn } from 'node:gears'`. Three expectations of the case were wrong and were corrected in the `fix` commit: `require('node:gears').turn()`, `(await import('node:gears')).turn()` and `.spun()` give a use of the member alone, not of the module too. Forms that bind the module to a name were added for both findings.
- The `ask how` line in `guide.test.ts` passed before the fix: the module finding of the written use comes first and already had that way. It pins the behaviour and proves no change.
- Task 2: the case failed on the angle-bracket form. The `let u; u = require('widgets')` row passed before the change, as the plan says it stays silent.

## Verification

- Task 1 verify: 557 of 557 tests, lint, typecheck and schema check pass.
- Task 2 verify: 469 of 469 tests, lint, typecheck and schema check pass.
- `npm test` was not run. The orchestrator runs it after the merge.

### Over Node's real documents

The documents and tools stay outside the repository.

- `node:sqlite`, `node:stream/iter` and `node:zlib/iter` each have facts of their own module key.
- Every verdict and way for a use of each catalog key, in four import forms, on `^20.0.0`, `>=20.0.0`, `^22.0.0`, `>=22.0.0` and `>=24.0.0` (14472 rows), before and after Task 1: range, rule, verdict and key are the same in every row. 2556 rows changed their way, all to `loadThenTest`.
- Members of a lacking module that printed a static import: 121 rows on `^20.0.0`, 113 on `>=20.0.0`, 121 on `^22.0.0`, 113 on `>=22.0.0` and 105 on `>=24.0.0` before; none after. The modules were `node:bench`, `node:dtls`, `node:ffi`, `node:sqlite`, `node:stream/iter`, `node:vfs`, `node:zlib/iter` and `node:zlib_iter`.
- `oracle`, 1425 names: the output is identical before Task 1, after Task 1 and after Task 2.
- `holes` after Task 1: 39, 40, 40, 6 and 40 names on its five ranges, the counts that 05-56 reports.
- `say`, `.mts`, on `^20.0.0`: the written-back `await import('node:sqlite')` behind `semver.gte(..., '22.5.0')` gets nothing. On `>=22.0.0`, `(<any>sqlite).DatabaseSync` and `(sqlite as any).DatabaseSync` get the same three breaks.

## Decisions Made

See `key-decisions`. All other choices follow the plan.

## Deviations from Plan

**1. [Rule 3 - Blocking] A file outside `files_modified`**
- **Found during:** Task 2
- **Issue:** The wrappers of a value are queries in `src/rulebook/uses/queries.ts`, not code in `analyse.ts`.
- **Fix:** One query for `type_assertion` among the typed ones. `analyse.ts` did not change.
- **Committed in:** `b45daaf`

**Total deviations:** 1. No dependency was added.

## For the verifier and later plans

Seen over the real documents and not changed here:

- Where the module is also experimental, the written-back load is still refused by `atlas/experimental-api`: on `>=20.0.0` and `>=22.0.0` this holds for `node:sqlite`. The first half of the way, an API that the whole range has, still works.
- On `>=20.0.0`, `import { DatabaseSync } from 'node:sqlite'` gets the availability finding alone, while the load behind the version test then gets the experimental one. An agent hears of the second reason only on its retry.
- The catalog holds a module key `node:zlib_iter` beside `node:zlib/iter`.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- The full suite still has to run once after the merge.
- `.planning/STATE.md`, `.planning/ROADMAP.md` and `.planning/REQUIREMENTS.md` are unchanged.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-24*

## Self-Check: PASSED

The six changed files and the four commits exist.
