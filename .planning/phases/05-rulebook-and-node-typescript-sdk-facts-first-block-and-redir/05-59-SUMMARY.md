---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "59"
subsystem: rulebook
tags: [experimental-api, api-availability, approved-way, gap-closure]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plan 05-58: the way for a member of a module that the range lacks"
provides:
  - "Where the approved way of a missing member loads an experimental module, the first refusal names the module too"
  - "A family's decision can carry a second finding of the same rule (`Found.also`)"
affects: [verification of phase 5]

actuals:
  tokens: 6100
  tasks: 1
  commits: 4
commits: 4
plan_head_before: 1fc1d5f4a9b0c91f28b4fe140db4f9ef2793815f
plan_head_after: 380b4c4030fc98c25db9eef1c219150fe4afe217

tech-stack:
  added: []
  patterns: []

key-files:
  created: []
  modified:
    - src/rulebook/families/node.ts
    - src/rulebook/families/index.ts
    - src/rulebook/judge.ts
    - src/rulebook/judge.test.ts
    - src/host/rulebook.test.ts
    - docs/reference/what-atlas-checks.md

key-decisions:
  - "The module is named also beside a member's own experimental level: the printed way loads the module all the same"
  - "One function, `wayElsewhere`, says which ways lead away from the module; no wording is compared"
  - "Nothing is added where availability is unchecked or finds nothing"

requirements-completed: [GUIDE-05, PROF-06]

coverage:
  - id: D1
    description: "A missing member of an experimental module is told with the module at the first refusal, and the printed way written back is refused only by what was named"
    requirement: GUIDE-05
    verification:
      - kind: unit
        ref: "src/rulebook/judge.test.ts#a missing member names the level of the module that its way loads"
        status: pass
      - kind: integration
        ref: "src/host/rulebook.test.ts#a member that only a later line has names the level of the module that its way loads"
        status: pass
    human_judgment: false
  - id: D2
    description: "Over Node's real documents and ten ranges, no written-back way is refused by a rule and key that the first refusal did not name"
    requirement: GUIDE-05
    verification:
      - kind: other
        ref: "a script outside the repository, over Node's documents; counts below"
        status: pass
    human_judgment: true
    rationale: "The script and Node's documents are not in the repository"
  - id: D3
    description: "A module that is not experimental, a global, a replacement and a member that the whole range has gain no finding"
    requirement: PROF-06
    verification:
      - kind: unit
        ref: "src/rulebook/judge.test.ts#a missing member names the level of the module that its way loads"
        status: pass
    human_judgment: false
  - id: D4
    description: "The page says when the finding on the module comes with the availability finding"
    verification:
      - kind: unit
        ref: "node --test scripts/docs-reference.test.ts"
        status: pass
    human_judgment: true
    rationale: "The test compares commands, codes and links, not the meaning of the sentence"

duration: 12min
completed: 2026-12-24
status: complete
---

# Phase 5 Plan 59: Every reason at the first refusal Summary

**A missing member of an experimental module is now refused with both reasons at once, so writing back the printed way brings no new one.**

## Performance

- **Duration:** about 12 minutes
- **Tasks:** 1 of 1
- **Files modified:** 6

## Accomplishments

- `import { bytes } from 'node:stream/consumers'` on `^20.0.0` gets `atlas/api-availability` on the member and `atlas/experimental-api` on the module. The printed example is then refused by the module finding alone. `node:sqlite#SQLTagStore` on `^22.0.0` likewise.
- The same holds for a member that has an experimental level of its own, under its own key, beside the module's.

## Task Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 | 9b0928d | test(05-59): name the level of the module that an approved way loads |
| 1 | daa4825 | fix(05-59): name the level of the module that an approved way loads |
| 1 | 218036d | test(05-59): name the module beside a level of the member's own |
| 1 | 380b4c4 | fix(05-59): name the module beside a level of the member's own |

## TDD Gate Compliance

Each `fix` commit follows its `test` commit. The three RED runs were classified `RED_EVIDENCE_OK`: both new cases lacked the module finding, and the extended case lacked it beside the member's own level.

## Verification

- Plan verify command on the final source: 725 of 725 tests, lint, typecheck and schema check pass.
- `npm test` was not run. The orchestrator runs it after the merge.

## Over Node's real documents

The script, the documents and the base snapshot stay outside the repository. The base is 1fc1d5f.

For every catalog key, the script writes first texts in up to ten load forms (whole, default, `require`, `await import()`, inline, named, destructured, re-export). For each first refusal it writes back the way of every finding: the example, the whole import with a test, `await import()` behind a version test, a `typeof` test or a version test around the first text, and each named replacement. It then judges that text.

| Range | First texts | Refused | Write-backs | Unnamed second refusals | Still unavailable | Findings added |
|-------|------------:|--------:|------------:|------------------------:|------------------:|---------------:|
| `^18.0.0` | 16349 | 6792 | 12417 | 0 | 0 | 281 |
| `>=18.0.0` | 16349 | 6367 | 13537 | 0 | 0 | 94 |
| `^20.0.0` | 16349 | 5543 | 9639 | 0 | 0 | 99 |
| `>=20.0.0` | 16349 | 5238 | 10620 | 0 | 0 | 159 |
| `^22.0.0` | 16330 | 4613 | 8475 | 0 | 0 | 99 |
| `>=22.0.0` | 16330 | 4726 | 9302 | 0 | 0 | 159 |
| `>=22.5.0` | 16330 | 4602 | 8728 | 0 | 0 | 159 |
| `^24.0.0` | 16270 | 4201 | 6496 | 0 | 0 | 215 |
| `>=24.0.0` | 16270 | 4276 | 6533 | 0 | 0 | 139 |
| `>=20.0.0 <23.0.0` | 16349 | 4923 | 9793 | 0 | 0 | 99 |

Against the base, on every range: no finding lost or changed, no text newly refused, and every added finding is `atlas/experimental-api` on a module beside an `atlas/api-availability` finding of one of its members. The modules that gained one are `async_hooks`, `inspector/promises`, `sea`, `sqlite`, `stream/consumers`, `stream/iter`, `stream/web`, `test` and `zlib/iter`.

After the first `fix` commit, members with a level of their own still gave unnamed second refusals: 20 to 189 write-backs on seven of the ten ranges (`zlib/iter`, `stream/iter`, `inspector/promises`, `async_hooks`). The second `fix` commit closed them.

Other tools: `oracle` (1425 names) is identical before and after. `holes` gives 39, 40, 40, 6 and 40 names, the counts of 05-58. `say` with a `.mts` name shows the two examples above, on the base and after.

## Decisions Made

See `key-decisions`.

## Deviations from Plan

**1. [Rule 2 - Missing functionality] A member with a level of its own also names its module**
- **Found during:** Task 1, step 4
- **Issue:** The plan's behaviour list says such a member keeps "the findings of today". Its action adds the module finding only where the use has no level of its own. Both contradict the plan's second truth and its acceptance criterion: `import { RunScope } from 'node:async_hooks'` was told about the member, and the printed example was refused on `node:async_hooks`.
- **Fix:** The truth and the criterion were followed. The module finding comes beside the member's. Where the member's level is its page's, it is the one finding it was.
- **Committed in:** 218036d, 380b4c4

**2. [Rule 3 - Blocking] Two files outside `files_modified`**
- `src/rulebook/families/index.ts`: `Decision` gained `Found`, with an optional second finding.
- `src/rulebook/judge.ts`: `inFile` counts both findings of one use.
- A second family part under the same id was not used: it would overwrite the module's count in `builtin`.

**3. [Rule 3 - Blocking] One more Node document**
- The two `18` ranges need line 19. Without it availability is unchecked there and the check proves nothing. `19.9.0` was downloaded from nodejs.org into the scratch folder, not into the tools folder.

**Total deviations:** 3. No dependency was added.

## For the verifier and later plans

- **Where the prohibition does not hold.** "No use is refused that is not refused today" holds with no exception and no lowering, which is what the comparison ran with. Where a person had excepted or lowered `atlas/api-availability` for a missing member of an experimental module, a new use of it was let through and is now refused by `atlas/experimental-api` on the module. A second exception opens it. This follows from the plan's first truth. It was not tried over the real documents.
- **Seen beside it, same on the base, not changed:** two nested version tests around a destructured member are read by their order. On `>=18.0.0`, `if (narrow) if (wide) { const { it } = require('node:test'); it.MockFunctionContext(); }` is refused for availability, and it passes with the two tests swapped. One test with the narrow range passes, which is what the check writes. No printed way asks for nesting.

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

The seven files and the four commits exist.
