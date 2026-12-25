---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "50"
subsystem: rulebook
tags: [node, sdk-facts, rulebook, deprecation, javascript-builtins, browser-globals, gap-closure]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plan 05-47: members below a property; plan 05-48: global rows; plan 05-49: browser globals advise outside Node files"
provides:
  - "A deprecated API whose note names Array.isArray, Object.assign or Error.isError has that built-in as its replacement"
  - "The built-in is the approved way only where every version of the engines range has it"
  - "End-to-end cases for D-53 and D-54, and the comparison over Node's real documents"
affects: [05-51, 05-52, verification of phase 5]

actuals:
  tokens: 4354
  tasks: 3
  commits: 5
commits: 5
plan_head_before: b071fd1e3ae25df4501bf4fb06b957be1e9e7709
plan_head_after: dccdd64ca05345bf99cd5d38228e1cd520dcb321

tech-stack:
  added: []
  patterns:
    - "A replacement without a catalog row is usable only through FactsPort.builtinSince, checked against the whole range"

key-files:
  created: []
  modified:
    - src/sdk/node/replacement.ts
    - src/sdk/node/parse.ts
    - src/sdk/index.ts
    - src/rulebook/families/index.ts
    - src/rulebook/families/node.ts
    - src/host/rulebook.ts
    - src/sdk/node/parse.test.ts
    - src/rulebook/judge.test.ts
    - src/host/rulebook.test.ts
    - scripts/first-block-e2e.test.ts
    - scripts/verdict-parity.test.ts
    - scripts/test-helpers/rule-world.ts

key-decisions:
  - "The table of built-ins is closed: Array.isArray from 0.1.14 (as the plan gives it), Object.assign from 4.0.0, Error.isError from 24.0.0"
  - "When the range lacks the first built-in a note names, no later name is tried and the finding is advice"

requirements-completed: [SDK-01, RULE-01, PROF-06]

coverage:
  - id: D1
    description: "A note may name a JavaScript built-in, a nested Node API or a member of a global"
    requirement: SDK-01
    verification:
      - kind: unit
        ref: "src/sdk/node/parse.test.ts#a note that names a JavaScript built-in gives it as the replacement"
        status: pass
      - kind: unit
        ref: "src/sdk/node/parse.test.ts#a note that names a nested API or a member of a global gives its key"
        status: pass
    human_judgment: false
  - id: D2
    description: "The approved way is a built-in only where the range has it"
    requirement: PROF-06
    verification:
      - kind: unit
        ref: "src/rulebook/judge.test.ts#a JavaScript built-in is the approved way where every allowed Node has it"
        status: pass
      - kind: unit
        ref: "src/host/rulebook.test.ts#two ranges that are judged at once each get their own approved way"
        status: pass
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#a deprecated function is denied in favour of the JavaScript built-in its note names"
        status: pass
    human_judgment: false
  - id: D3
    description: "A browser global gets one verdict on every surface"
    requirement: RULE-01
    verification:
      - kind: e2e
        ref: "scripts/verdict-parity.test.ts#a global that browsers have too blocks on every surface in a file that loads a Node module, and on none in another"
        status: pass
    human_judgment: false
  - id: D4
    description: "No built-in the range lacks is recommended, and no expression in a note is read as naming an API"
    verification: []
    human_judgment: true
    rationale: "Both prohibitions of the plan are marked as judgment. The TypeScript-mark path below is the one to judge."

duration: 7min
completed: 2026-12-24
status: complete
---

# Phase 5 Plan 50: Built-ins as the approved way Summary

**A new `util.isArray` or `util._extend` is now denied with `Array.isArray` or `Object.assign` as the approved way, and a browser global gets the same verdict from every surface.**

## Performance

- **Duration:** about 7 min
- **Started:** 2026-12-24T06:55:48Z
- **Completed:** 2026-12-24T07:02:21Z
- **Tasks:** 3 of 3
- **Files modified:** 12, the ones the plan names

## Task Commits

| Task | RED | GREEN |
|------|-----|-------|
| 1. A note may name a built-in | `2dec0c7` | `0c26c02` (feat) |
| 2. Only where the range has it | `819a1e9` | `44a3aa8` (feat) |
| 3. Every surface | none (see below) | `dccdd64` (test) |

Each RED run was classified `RED_EVIDENCE_OK`: the named test failed on its planned assertion (a null replacement where `global#Array.isArray` was expected; advice where a break was expected; no `builtinSince` on the port).

## TDD Gate Compliance

Task 3 has no RED commit, as the plan intends: its two cases prove the work of plans 05-47 to 05-50 and passed at once. Both were seen to fail instead:

- without `builtinSince` in the port, the first-block case fails (advice where a denial is expected);
- without the `shared` mark in the Node families, the parity case fails (no advice for the page file).

Both files were restored before the verify run.

## Verification

The verify commands of the three tasks pass: 132 of 132, 454 of 454 and 79 of 79 tests, with lint, typecheck and schema check. `npm test` was not run.

### Over Node's real documents

**Names that still pass without a word** (of 1425 documented names, ranges `>=20.0.0`, `>=22.0.0`, `>=24.0.0`): five, the ones the plan expects.

| Name | Heading gives | Why it stays silent |
|------|---------------|---------------------|
| `node:inspector` `Session` | experimental | the document has a second, experimental class of that name in `node:inspector/promises` |
| `node:process` `umask` | deprecated | one of two entries is deprecated, which plan 05-10 leaves unmarked |
| global `process.umask` | deprecated | the same two entries |
| `node:stream/consumers` `arrayBuffer` | too new, experimental | the name stands a second time, experimental, in `node:stream/iter` |
| `node:stream/consumers` `text` | too new, experimental | the same |

**Breaks without a reason in the heading:** three names, all imports of the whole `node:async_hooks` (`AsyncLocalStorage.bind`, `AsyncLocalStorage.snapshot`, `AsyncResource.bind`).

**Names wrongly called missing** (`holes.mjs`): 0 on each of `>=20.0.0`, `>=22.0.0`, `>=24.0.0`, `^22.0.0` and `^24.0.0 || ^26.0.0`.

**Named replacements** (`say.mjs`):

| Use | `>=22.0.0` | `>=24.0.0` |
|-----|------------|------------|
| `util.isArray` | break, `global#Array.isArray` | same |
| `util._extend` | break, `global#Object.assign` | same |
| `util.isDate` | break, `node:util/types#isDate` | same |
| `process.mainModule` | break, `global#require.main` | same |
| `util.types.isNativeError` | advice | break, `global#Error.isError` |
| `Array.isArray`, `Object.assign`, `Error.isError`, `require.main` | nothing | nothing |

`notes.mjs` shows no replacement for any note that gives only an expression (`typeof`, `===`, `instanceof`).

**One release line alone** (`ONLY=22.24.0`, `^22.0.0`): three silent names (`Session` and `umask` twice), and beside the three `async_hooks` names `crypto.getRandomValues` and `crypto.randomUUID` are breaks. Plan 05-48 recorded this: the 22.x document marks the global `crypto` as experimental. Since plan 05-49 it blocks only in a file that loads a Node module.

## Deviations from Plan

**1. [Rule 2 - Correctness] A built-in is not listed as an unshown deprecation**
- **Found during:** Task 1
- **Issue:** `keyFor` also serves the list of deprecations that only the deprecations page marks. A built-in has no row, so it would have entered that list.
- **Fix:** The list takes only keys that have a row. **Files:** src/sdk/node/parse.ts. **Committed in:** `0c26c02`

A second parser case (nested names and members of a global) was added beside the planned one.

**Total deviations:** 1. No file outside `files_modified` changed. No dependency was added.

## For later plans and the verifier

- **TypeScript's marks are not range-checked for built-ins.** `usableInstead` in `src/rulebook/families/typescript.ts` accepts a name that Node does not document and that no type mark covers. An `@deprecated` note of a library or type package that names `Error.isError` would be given on any range. The plan found only two such notes, both decided by Node's data. Not changed here.
- `NODE_PARSER_VERSION` stays 2. A catalog written by code between the gap plans holds no built-in replacements and is not read again. To rebuild it, end the resident host and delete `catalog/catalog.db` in Atlas's cache folder, as plan 05-47 says.
- The acceptance criterion "no file under src/rulebook imports from src/sdk" holds for every source file. `src/rulebook/families/typescript.test.ts` imported from it before this plan.

## Issues Encountered

None.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-24*

## Self-Check: PASSED

The changed files and the five task commits exist.
