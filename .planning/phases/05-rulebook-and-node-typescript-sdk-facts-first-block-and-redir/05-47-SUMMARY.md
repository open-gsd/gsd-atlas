---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "47"
subsystem: sdk
tags: [node, sdk-facts, parser, api-keys, rulebook, gap-closure]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plan 05-10: parseNodeApi over a whole document; plan 05-12: the use analyser; plan 05-22: hand-written rules"
provides:
  - "Catalog rows for what Node documents below a property or a method: members, overloads and classes"
  - "One key for a member of an exported part: util.types.x and node:util/types are node:util/types#x"
  - "ApiUse.loaded, so that a ban on a module still finds a part taken through it"
  - "NODE_PARSER_VERSION 2"
affects: [05-48, 05-50, verification of phase 5]

actuals:
  tokens: 9142
  tasks: 3
  commits: 8
commits: 8
plan_head_before: 96e73e73f95d716caaa1340a1f4544c4a5e86fcb
plan_head_after: a9afd12e2d94395ee8a3a6e4bcc4ad90427b6434

tech-stack:
  added: []
  patterns:
    - "A member below a property or a method only gets a key below its holder's key, or of the holder's own part (PARTS)"
    - "A bare heading below a member is not a written name for replacement lookup"

key-files:
  created: []
  modified:
    - src/sdk/node/parse.ts
    - src/sdk/node/owners.ts
    - src/sdk/build.ts
    - src/rulebook/uses/key.ts
    - src/rulebook/uses/analyse.ts
    - src/rulebook/authored.ts
    - scripts/first-block-e2e.test.ts
    - src/sdk/node/parse.test.ts
    - src/sdk/build.test.ts
    - src/rulebook/uses/analyse.test.ts
    - src/rulebook/authored.test.ts

key-decisions:
  - "A part that is a module of its own gives the one key: node:util/types#x"
  - "A ban on a module matches the key of a use or the module that was loaded"
  - "Classes are read below a property, not below a method"
  - "require listed under vars is read; the other vars entries are not"

requirements-completed: [SDK-01, RULE-01, RULE-06]

coverage:
  - id: D1
    description: "A Write that uses a function of util.types above the engines floor is denied through all three imports, and passes on a range that has it everywhere"
    requirement: SDK-01
    verification:
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#a function of a module's part is denied through both of its names"
        status: pass
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#a function of a module's part passes on a range that has it everywhere"
        status: pass
    human_judgment: false
  - id: D2
    description: "A hand-written ban on a module finds a part of it that is taken through the module"
    requirement: RULE-01
    verification:
      - kind: unit
        ref: "src/rulebook/authored.test.ts#a ban on a module finds a part of it that is taken through the module"
        status: pass
      - kind: unit
        ref: "src/rulebook/uses/analyse.test.ts#a use of a part that is taken through the module says which module is loaded"
        status: pass
    human_judgment: false
  - id: D3
    description: "Rows for every shape below a property or a method, and the loader's members under the global require"
    requirement: SDK-01
    verification:
      - kind: unit
        ref: "src/sdk/node/parse.test.ts#what stands below a property is reached through it"
        status: pass
      - kind: unit
        ref: "src/sdk/node/parse.test.ts#what stands below a method is an overload or a member of it"
        status: pass
      - kind: unit
        ref: "src/sdk/node/parse.test.ts#the loader's members are members of the global require"
        status: pass
    human_judgment: false
  - id: D4
    description: "A catalog that parser 1 wrote is downloaded and read again"
    requirement: SDK-01
    verification:
      - kind: unit
        ref: "src/sdk/build.test.ts#a release that parser 1 read is downloaded and read again"
        status: pass
    human_judgment: false
  - id: D5
    description: "No row for a thing that is no API where it could block correct code, and no text of Node's documentation in the repository"
    verification: []
    human_judgment: true
    rationale: "Both prohibitions of the plan are marked as judgment. The broadcast rows below are the one case to judge."

duration: 11min
completed: 2026-12-24
status: complete
---

# Phase 5 Plan 47: Members below a property or a method Summary

**`util.types.isFloat16Array` above the `engines` floor is now denied through all three ways of importing it, and Node's members below a property or a method have catalog rows under one key each.**

## Performance

- **Duration:** about 11 min
- **Started:** 2026-12-24T06:26:10Z
- **Tasks:** 3 of 3
- **Files modified:** 11

## Accomplishments

- The parser walks the members of every property and method, to the depth it already had for sections.
- `util.types.x`, `require('util').types.x` and `node:util/types` share the key `node:util/types#x`, in uses and in rules.
- A `banned_import` or `banned_symbol` on a module still finds a use of one of its parts. A ban on `node:fs` now also finds `require('fs').promises.readFile`.
- `global#require.cache`, `.main`, `.extensions`, `.resolve` and `.resolve.paths` have rows.
- Parser version 2 makes a machine read its releases again.

## Task Commits

1. **Task 1 (tracer):** `3f517e3` (test), `4e10748` (feat). The tracer verify passed again after the commit.
2. **Task 2:** `bf5d2d1` (test), `e65702f` (fix).
3. **Task 3:** `2af720a` (test), `9d187cd` (feat), then `1171fee` (test) and `a9afd12` (fix) for the loader under `vars`.

Each RED run was classified `RED_EVIDENCE_OK`: the named test failed on its planned assertion (deny expected and no decision given; no finding for a ban; nine rows expected below a property; no rows from the `vars` list).

## Verification

The verify commands of the three tasks pass, with lint, typecheck and schema check. After the last parser change: 201 of 201 tests of Task 3's command. Before it, a further 576 of 576 rulebook, host and end-to-end tests. `npm test` was not run.

### Against Node's real documents (8 releases)

| Release | Rows before → after | `node:util/types#` | `performance.` | `report.` | `global#require…` |
|---------|--------------------|------------------|----------------|-----------|-------------------|
| 18.20.8 | 2300 → 2388 | 42 | 16 | 9 | 6 |
| 20.20.2 | 2362 → 2453 | 42 | 16 | 9 | 6 |
| 21.7.3 | 2328 → 2418 | 41 | 16 | 9 | 6 |
| 22.24.0 | 2596 → 2691 | 43 | 16 | 10 | 6 |
| 23.11.1 | 2433 → 2527 | 42 | 16 | 10 | 6 |
| 24.24.0 | 2884 → 2992 | 43 | 16 | 10 | 6 |
| 25.9.0 | 2767 → 2876 | 43 | 16 | 10 | 6 |
| 26.15.1 | 3127 → 3237 | 43 | 16 | 10 | 6 |

- No row for `options.detached` or `options.stdio`, and none left under `node:util#types.`.
- `util.types.isFloat16Array` on `>=22.0.0` is a break naming `>=22.0.0 <22.16.0, 23.x` through all three imports; behind a `typeof` test it is silent.
- Documented names (`oracle`, about 1,425): silent although the heading gives a reason, 69 → 64, with none new. Too new and denied, 171 → 174 (`>=20.0.0`) and 142 → 145 (`>=22.0.0`). Deprecated and silent, 7 → 5 on each range. Fine but denied is unchanged at 10, 4 and 3.
- Names wrongly called missing (`holes`): 7 on `>=20.0.0`, 2 on `>=22.0.0`, 0 on the other three ranges. All are globals or `worker_threads.isMarkedAsUntransferable`, none of them a row this plan changed.
- Rows that existed and changed: `net.connect` and `net.createConnection` (and some `net` instance methods) gained `added` from their overloads, all 0.1.x; `global#require` gained `added` 0.1.13; `process.permission.has` gained 20.0.0; `process.permission.drop` gained its own level 1.1 and versions; `util.isDate` and `util.isError` gained a replacement.
- `require.main`, `require.cache`, `performance.now()`, `process.report.getReport()`, `util.inspect.custom` and `net.connect()` stay silent on `>=20.0.0` and `>=24.0.0`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The part's module is listed already in Task 1**
- **Issue:** The analyser folds a part only when the catalog lists its module, which the plan put in step 4 of Task 3. The tracer could not pass without it.
- **Fix:** Added with the walk of Task 1. **Committed in:** `4e10748`

**2. [Rule 1 - Bug] The loader is listed under `vars` in lines 18, 20, 21 and 23**
- **Found during:** the check over the real documents after Task 3
- **Issue:** Those documents list `require(id)` under `vars`, which the parser never read, so `require.*` had no rows there. The plan expects 6 rows from line 22 on, and line 23 had 1.
- **Fix:** On the `modules` page, `require` is read from `vars` too. The other entries of that list stay unread. **Files:** src/sdk/node/parse.ts, parse.test.ts. **Committed in:** `1171fee`, `a9afd12`

**3. [Rule 2 - Missing Critical] A bare heading below a member names nothing in a note**
- **Issue:** Recording `edge`, `main` or `custom` as written names could make a note's replacement ambiguous or wrong.
- **Fix:** Only a dotted heading below a member is recorded. **Committed in:** `9d187cd`

**Total deviations:** 3 auto-fixed. No file outside `files_modified` changed.

## For later plans and the verifier

- `util.isDate` is now **denied** with "Use node:util/types#isDate instead", because the named replacement has a row. This is part of the second gap. `util.isError` gained a replacement in lines 18 to 22 (`isNativeError`, which line 24 deprecates) but stays advice on `>=22.0.0` and `>=24.0.0`.
- `node:stream/iter#broadcast.push`, `.cancel` and `.consumerCount` have rows. Node writes them below the function `broadcast()` with its name, but they belong to an object that it returns. The module is experimental, so its import is already flagged.
- An approved exception for a whole module (`node:util`) does not cover a part's key (`node:util/types#x`), the same as `node:fs` and `node:fs/promises` before. An exception that names the key or the part does.
- `node:worker_threads#locks#Lock` and `#LockManager` are rows under keys that no import produces; plan 05-48 connects such a class with its object.
- A catalog written by code between the gap plans says parser 2 and is not read again. To rebuild it, end the resident host and delete `catalog/catalog.db` in Atlas's cache folder.

## Issues Encountered

None.

## User Setup Required

None - no external service configuration required.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-24*

## Self-Check: PASSED

The changed files and the eight commits exist.
