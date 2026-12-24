---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "48"
subsystem: sdk
tags: [node, sdk-facts, parser, stability, globals, api-keys, gap-closure]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plan 05-10: parseNodeApi over a whole document; plan 05-47: rows below a property or a method, PARTS, NODE_PARSER_VERSION 2"
provides:
  - "The level of a section, class or object counts for each API that stands in it, as `class`"
  - "Rows under each name of a module: path/posix, path/win32, assert/strict, inspector/promises, zlib/iter, sys"
  - "Rows for the members of an object that a class describes (crypto.subtle, test.mock, worker_threads.locks, process.features)"
  - "Rows for globals headed by their bare name, and for the members a global shares with a module's export"
affects: [05-49, 05-50, 05-51, verification of phase 5]

actuals:
  tokens: 9203
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 59ea1a2aee2aed0b039c296420f23e253f84a71b
plan_head_after: 0d5615e

tech-stack:
  added: []
  patterns:
    - "Another name of an API comes only from a fixed table in src/sdk/node/owners.ts, and a row of the document wins over a copy"
    - "A row of a global takes no level but the entry's own"
    - "An extra row for an object, a static or a global heading is not a written name for replacement lookup"

key-files:
  created: []
  modified:
    - src/sdk/node/owners.ts
    - src/sdk/node/parse.ts
    - src/sdk/node/parse.test.ts
    - src/sdk/node/stability.ts
    - src/sdk/node/stability.test.ts
    - src/fact-store/catalog/types.ts

key-decisions:
  - "A module that only members name takes a page level only from members outside a levelled part, and none where pages disagree, so the order of the document does not matter"
  - "In a section about a global object, a dotted member belongs to the object only when its receiver means nothing else, so `process.x` stays a member of node:process"
  - "A global keeps the level its own heading gives, also where an older line marks it experimental"

requirements-completed: [SDK-01, RULE-01]

coverage:
  - id: D1
    description: "A level on a section, class or object is the level of each API in it"
    requirement: SDK-01
    verification:
      - kind: unit
        ref: "src/sdk/node/stability.test.ts#the level of a section is that of what stands in it"
        status: pass
    human_judgment: false
  - id: D2
    description: "A module and an exported object have their facts under each of their names"
    requirement: SDK-01
    verification:
      - kind: unit
        ref: "src/sdk/node/parse.test.ts#a module has its rows under each of its names"
        status: pass
      - kind: unit
        ref: "src/sdk/node/parse.test.ts#the strict names have the facts of the strict functions"
        status: pass
      - kind: unit
        ref: "src/sdk/node/parse.test.ts#the members of an object that a class describes are members of the object"
        status: pass
    human_judgment: false
  - id: D3
    description: "Globals and their members have rows"
    requirement: RULE-01
    verification:
      - kind: unit
        ref: "src/sdk/node/parse.test.ts#a global headed by its bare name has a row"
        status: pass
      - kind: unit
        ref: "src/sdk/node/parse.test.ts#a member of a global that a module exports has the facts of the export"
        status: pass
      - kind: unit
        ref: "src/sdk/node/parse.test.ts#the order of the lists in the document changes no key and no fact"
        status: pass
    human_judgment: false
  - id: D4
    description: "No level or version that the document does not give, no row for a thing that is no API where it could block, and no text of Node's documentation"
    verification: []
    human_judgment: true
    rationale: "The three prohibitions of the plan are marked as judgment. The single-line breaks on `crypto` below are the case to judge."

duration: 11min
completed: 2026-12-24
status: complete
---

# Phase 5 Plan 48: Section levels, second names and globals Summary

**Node's section levels, second module names, class-described objects and bare-named globals now have catalog rows, so that documented names passing without a word fell from 64 to 5 on real documents.**

## Performance

- **Duration:** about 11 min
- **Started:** 2026-12-24T06:40:26Z
- **Tasks:** 3 of 3
- **Files modified:** 6

## Task Commits

| Task | RED | GREEN |
|------|-----|-------|
| 1. The level of a section | `3d45e86` | `639efe1` (fix) |
| 2. Modules and objects under each name | `a1f5e9e` | `cc6579e` (feat) |
| 3. Globals and their members | `05e7440` | `0d5615e` (feat) |

Each RED run was classified `RED_EVIDENCE_OK`: the named test failed on its planned assertion (`['1','class']` expected and `[null,null]` given; no row under `node:path/posix`; no row for `global#cogbox`).

## Verification

The verify commands of the three tasks pass (Task 3: 641 of 641 tests), with lint, typecheck and schema check. `npm test` was not run.

### Against Node's real documents

| Line | posix, win32 | assert/strict | sys | inspector/promises | zlib/iter | crypto subtle | test mock | process features | locks | globals | all rows |
|------|------|------|------|------|------|------|------|------|------|------|------|
| 18 | 16 | 20 | 86 | 6 | - | 12 | 10 | - | - | 119 | 2675 |
| 20 | 17 | 20 | 88 | 11 | - | 12 | 12 | 10 | - | 130 | 2767 |
| 22 | 17 | 23 | 93 | 14 | - | 12 | 13 | 11 | - | 139 | 2980 |
| 24 | 17 | 23 | 84 | 22 | 17 | 17 | 13 | 11 | 2 | 151 | 3302 |
| 26 | 17 | 22 | 84 | 22 | 17 | 17 | 13 | 11 | 2 | 154 | 3535 |

- All inside the plan's ranges. The globals of line 18 are 119 where the plan says 114: the five extra rows are the `require` members that plan 05-47 read from `vars`.
- Keys that are gone were all wrong keys: `node:process#tls…` (now `features.…`), `inspector#domStorage…` (now `DOMStorage.…`), `zlib#compress…` (now `zlib/iter`), `worker_threads#worker#…` (now on the module), `test#assert#…`, `test#snapshot#…`, `stream/web#ReadableStream#from`, and `global#navigator#…`.
- No row changed its kind, versions, note or replacement.
- Reversing every list of each of the eight documents changes no key and no fact.
- `oracle.mjs` (ranges `>=20`, `>=22`, `>=24`): silent although the heading gives a reason 64 to 5; fine but denied 11 to 3 names (the three `async_hooks` methods of before); **no new entry on the second list**.
- `holes.mjs`: 7 and 2 names wrongly called missing before, 0 on all five ranges now.
- `say.mjs`: `module.findSourceMap`, `module.SourceMap` and `inspector.Network.dataSent` are experimental breaks that name the API; `equal` of `node:assert/strict` says nothing.
- The five silent names: `inspector.Session` (the oracle imports `node:inspector`, whose class is stable; the experimental one is `node:inspector/promises`), `process.umask` twice, and `text` and `arrayBuffer` of `node:stream/consumers`.

### Possible false blocks when the range holds one older line

Run with `ONLY=` (headings and facts of one release), the second list of `oracle.mjs` has two entries that the base did not have, on `^20.0.0` and `^22.0.0`:

- `global crypto.getRandomValues`
- `global crypto.randomUUID`

Both come from `global#crypto`, which the documents of 20.20.2 and 22.24.0 head as stability 1. Lines 23 and later head it as stable. So in a Node file of a project whose range holds only 20.x or 22.x, a new use of the global `crypto` is now denied by `atlas/experimental-api`. On `^20.0.0` the same holds for `fetch` and `Response`, and for every other global that the 20.x document marks. Ranges such as `>=22.0.0` are not affected, because the newest line has the word.

The agent kept the plan's behaviour: the level is Node's own for that line, and D-01 denies experimental APIs. The Open GSD team may want to decide whether that is wanted for `crypto`.

## Deviations from Plan

**1. [Rule 1 - Bug] One more existing expectation changed**
- **Found during:** Task 2
- **Issue:** `what stands below a property is reached through it` lists every key of an invented `util` page, which now has the `node:sys` copies too.
- **Fix:** The case expects them. **Committed in:** `cc6579e`

**2. [Rule 2 - Correctness] Two rules the plan did not spell out**
- The level of a module that only members name is taken from the set of page levels, not from the first member read.
- Rows for objects, statics and global headings are not recorded as written names, so that no replacement lookup changes.

**Total deviations:** 2. No file outside `files_modified` changed. No dependency was added.

## For later plans and the verifier

- The new rows of `navigator`, `localStorage`, `URL.parse` and other shared globals block in every file the analyser reads until the rule for D-54 (plan 05-49) is in. The two plans should be merged together.
- A copy carries the versions of the name it is copied from, so a second name that came later (such as `inspector/promises`) is never called missing on the releases before it. That is a miss, not a block.
- `NODE_PARSER_VERSION` stays 2. A catalog written by code between the gap plans is rebuilt as 05-47 says.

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

The six changed files and the six commits exist.
