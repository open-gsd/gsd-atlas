---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "54"
subsystem: sdk
tags: [node-docs, parser, deprecations, removed-apis, import-meta, commonjs, mirrors, gap-closure]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plan 05-51 and the gap plans before it: second names of modules, originalOf, parser version 2"
provides:
  - "Rows from the deprecations page: kinds `deprecated` and `removed` (LISTED_KIND, REMOVED_KIND), and `.new` keys for deprecated constructors"
  - "Rows `global#import.meta.*` and `global#module.*`"
  - "Members of events, module, stream and test under the module's export of itself"
affects: [05-55 analyser keys, 05-56 judging of the new kinds, verification of phase 5]

actuals:
  tokens: 8976
  tasks: 2
  commits: 4
commits: 4
plan_head_before: ec55bbc67bd3ad60724ddc18f4960af37f3e3906
plan_head_after: bd1f8403e3d614121f8e3614456aea6dda4f590e

tech-stack:
  added: []
  patterns:
    - "A row that only the deprecations page gives has its own kind, so a later judge can weigh it apart from a page's row"

key-files:
  created: []
  modified:
    - src/sdk/node/parse.ts
    - src/sdk/node/parse.test.ts
    - src/sdk/node/owners.ts
    - src/sdk/node/replacement.ts
    - src/sdk/index.ts

key-decisions:
  - "A heading with one span called a class may be led by `the`, which is how the entry of `assert.CallTracker` is headed"
  - "`test` and `it` are both the export of node:test, so neither is copied under either"
  - "An entry without a known `Type:` line gives no row, and a removal that the change limits to some use gives none"

requirements-completed: [SDK-01, SDK-03, RULE-01]

coverage:
  - id: D1
    description: "Deprecated constructors and removed APIs of the deprecations page have rows"
    requirement: SDK-01
    verification:
      - kind: unit
        ref: "src/sdk/node/parse.test.ts#the deprecations page gives rows to the names that no other page has"
        status: pass
    human_judgment: false
  - id: D2
    description: "import.meta and the CommonJS module object have rows under keys that code can write"
    requirement: SDK-01
    verification:
      - kind: unit
        ref: "src/sdk/node/parse.test.ts#import.meta and the module object of a file have rows that code can reach"
        status: pass
    human_judgment: false
  - id: D3
    description: "A module that is its own export has its members under that export"
    requirement: SDK-01
    verification:
      - kind: unit
        ref: "src/sdk/node/parse.test.ts#a module that is its own export has its members under that export"
        status: pass
    human_judgment: false

duration: about 10min
completed: 2026-12-24
status: complete
---

# Phase 5 Plan 54: Rows for deprecations, file objects and self-named exports Summary

**The catalog now has rows for deprecated constructors (`Buffer.new`), for APIs that Node says it removed, for `import.meta` and `module`, and for members written on a module's export of itself.**

## Performance

- **Duration:** about 10 minutes, taken from the commit times (the start was not recorded)
- **Completed:** 2026-12-24T13:23:03Z
- **Tasks:** 2 of 2
- **Files modified:** 5

## Task Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 | fbb66e7 | test(05-54): rows from Node's list of deprecations |
| 1 | 784b480 | feat(05-54): read deprecated constructors and removed APIs from Node's list |
| 2 | 1533709 | test(05-54): rows for import.meta, module and self-named exports |
| 2 | bd1f840 | feat(05-54): rows for import.meta, module and self-named exports |

## TDD Gate Compliance

Each task has its `test` commit before its `feat` commit. The three new cases failed before the code, and each run was classified `RED_EVIDENCE_OK` (the target case ran and failed on its row assertion, because the rows were not there). Both halves of a task were committed after its code passed. The later expectation for the `the ... class` heading was also seen to fail before the pattern changed.

## Verification

- Task 1 verify: 180 of 180 tests, lint, typecheck and schema check pass.
- Task 2 verify: 197 of 197 tests, lint, typecheck and schema check pass. `ask how finds an API by each of its names` passes unchanged.
- `NODE_PARSER_VERSION` is 2.
- `npm test` was not run. The orchestrator runs it after the merge.

### Over Node's real documents (18 to 26)

The documents and tools stay outside the repository.

- Rows, against the state before this plan: the only changed row is `node:sys` (level 2 to 0), in every document. Gone are only the keys that no use could reach, `node:esm#esm#meta*` and `node:modules#modules#*` / `node:modules#module#require`, whose APIs are now under `global#import.meta` and `global#module`.
- Rows per document: 18: 2675 to 2832; 20: 2767 to 2951; 21: 2724 to 2890; 22: 2980 to 3176; 23: 2835 to 3064; 24: 3302 to 3531; 25: 3174 to 3403; 26: 3535 to 3769.
- `removed`: 75 keys, 0 present on Node 26.15.1.
- Copies under a self export on 26: 142. The 23 that Node 26.15.1 lacks are all absent under their original key too.
- `oracle`, 1425 names: silent although the document gives a reason 5, break although the heading gives none 30, both as before. `fine -> advice` rose from 14 to 81, 83 and 85 on the three ranges, and `fine -> silent` fell by as much. The new advice is `node:sys` being deprecated, said of the import of each of its members.
- `holes`: 0 names wrongly called missing on each of the five ranges.

## Deviations from Plan

**1. [Rule 1 - Bug] A class heading may start with `the`**
- **Found during:** Task 1
- **Issue:** The plan's grammar, read strictly, rejects the entry headed "the `assert.CallTracker` class", and the comparison gave 73 removed keys instead of 75.
- **Fix:** `the` is allowed before one span that ends with `class`, and nowhere else.
- **Committed in:** `784b480`

**2. [Rule 1 - Bug] The two `test` mirrors leave out both `test` and `it`**
- **Found during:** Task 2
- **Issue:** With each leaving out only its own name, the second mirror would copy the copies of the first (`it.test.x`).
- **Fix:** `Mirror.without` is a list. `test.it` and `it.test` get no row, which stays silent.
- **Committed in:** `bd1f840`

**3. Smaller choices**
- The rows of the two file objects are added after the walk, so that the order of the document changes none.
- "publicly documented" is in `WORDS`, which `typescript/deprecated.ts` shares, so it applies to TypeScript notes too.
- The five character references of the deprecations text are decoded, so that a note reads plainly.

**Total deviations:** 2 auto-fixed, 3 smaller choices. No file outside `files_modified` changed. No dependency was added.

## For later plans and the verifier

- **Until plan 05-56, a row of the newest document outweighs the pages of older lines.** `new DatabaseSync()` from `node:sqlite` on `>=22.0.0` gives advice where the state before gave two breaks (availability and experimental). Node 26.15.1 names `DatabaseSync` only on the deprecations page. The same holds for `StatementSync`. The rule of plan 05-56, that `deprecated` rows count only where no line documents the key, has to restore this. Check it on the real documents.
- `originalOf` returns a key for any member under a self export, also for one that the document heads itself. Its one caller looks at bare names only, so nothing changes today.
- `node:sys` has the kind `deprecated`, not `module`.
- `.new` keys are not yet produced by the analyser (plan 05-55).

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-24*

## Self-Check: PASSED

The five changed files and the four commits exist.
