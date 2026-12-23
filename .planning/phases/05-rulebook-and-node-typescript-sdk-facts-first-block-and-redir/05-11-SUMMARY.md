---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "11"
subsystem: database
tags: [sdk-catalog, sqlite, node-sqlite, better-sqlite3, rules, memory-links, lookup]

requires:
  - phase: 05-01
    provides: the catalog database with tables `sdks`, `sdk_symbols`, `sdk_availability`, `openCatalog` and `parseNodeApi`
provides:
  - "Tables `rule_families`, `rules`, `memory_links` and `sources` in the catalog database, with typed methods on `Catalog`"
  - "`catalogContract(open)`, run on `node:sqlite` and `better-sqlite3`"
  - "`lookup(catalog, symbol, sdkId)`, `sdkId` and `parseSdkId` in `src/sdk`"
affects: [05-18, 05-20, 05-25, 05-39]

actuals:
  tokens: 15226
  tasks: 2
  commits: 4

tech-stack:
  added: []
  patterns:
    - "A read of more than one statement runs in a savepoint: one moment, and no write lock"
    - "A stored JSON column is shape-checked on the way out, and a row that fails is absent"

key-files:
  created:
    - src/fact-store/catalog/contract.ts
    - src/fact-store/catalog/catalog.test.ts
    - src/sdk/lookup.ts
    - src/sdk/lookup.test.ts
  modified:
    - src/fact-store/catalog/types.ts
    - src/fact-store/catalog/store.ts
    - src/fact-store/index.ts
    - src/sdk/index.ts

key-decisions:
  - "The catalog keeps schema version 1: a complete file is opened with reads only, and a file missing a table gains it"
  - "`replaceRules` throws on a row of another scope and writes nothing (T-05-24)"
  - "`introduced`, `deprecated` and `obsoleted` in a lookup are lists, since one change can reach several release lines"
  - "`putFamilies`, `putMemoryLinks` and `putSource` add or replace by key; `replaceSdk` and `replaceRules` replace the whole set"

patterns-established:
  - "Catalog cases go in `catalogContract`; cases that need the file itself go in `catalog.test.ts`, inside the driver loop"

requirements-completed: [FOUND-06, SDK-03]

coverage:
  - id: D1
    description: "SDK tables, rule families, rules with their scope, memory links and sources are typed tables behind one interface, and one suite passes on both drivers"
    requirement: FOUND-06
    verification:
      - kind: integration
        ref: "node --test \"src/fact-store/catalog/*.test.ts\""
        status: pass
    human_judgment: false
  - id: D2
    description: "Writing twice equals writing once, an interrupted write keeps the old rows, a reader sees old or new rows, and a second writer waits"
    requirement: FOUND-06
    verification:
      - kind: integration
        ref: "src/fact-store/catalog/contract.ts#writing twice equals writing once"
        status: pass
      - kind: integration
        ref: "src/fact-store/catalog/contract.ts#an interrupted write keeps the old rows"
        status: pass
      - kind: integration
        ref: "src/fact-store/catalog/catalog.test.ts#reads a symbol and its versions from one moment, although another connection writes between"
        status: pass
      - kind: integration
        ref: "src/fact-store/catalog/catalog.test.ts#a second writer waits for the first"
        status: pass
    human_judgment: false
  - id: D3
    description: "`lookup` returns the declaration, availability with its replacement, the privacy reason category, the source and the date read, or says which of SDK and symbol is missing"
    requirement: SDK-03
    verification:
      - kind: unit
        ref: "src/sdk/lookup.test.ts#gives the facts of a symbol with where and when they were read"
        status: pass
      - kind: unit
        ref: "src/sdk/lookup.test.ts#a variant never answers for another"
        status: pass
    human_judgment: false

duration: 8min
completed: 2026-12-23
status: complete
commits: 4
plan_head_before: 73ce2bddb669f17fc3423976e0e2790d36a5ba90
plan_head_after: 8c23183837ec35dbec000f77cbef565ffb7362c2
---

# Phase 05 Plan 11: Catalog tables and lookup Summary

**The catalog database now holds rules, rule families, memory links and sources beside the SDK tables, passes one conformance suite on both SQLite drivers, and answers `lookup(symbol, sdkId)` for exactly one SDK.**

## Performance

- **Duration:** 8 min
- **Started:** 2026-12-23T21:52:36Z
- **Completed:** 2026-12-23T22:00:00Z
- **Tasks:** 2 of 2
- **Files:** 8

## Task Commits

1. **Task 1, RED:** `f38e8b5` test(05-11): add failing conformance suite for the whole catalog
2. **Task 1, GREEN:** `abb4ca6` feat(05-11): rules and memory links beside the SDK tables, on both drivers
3. **Task 2, RED:** `21a3481` test(05-11): add failing test for SDK ids and lookup
4. **Task 2, GREEN:** `8c23183` feat(05-11): look a symbol up in one SDK

## Verification

- Task 1 verify (`catalog` tests, boundary lint, typecheck, lint): 202 tests pass, both checks clean. The suite names both drivers.
- Task 2 verify (`src/sdk` and `catalog` tests, typecheck, lint): 52 tests pass, both checks clean.
- Also run: `scripts/sdk-content.test.ts`, `scripts/first-block-e2e.test.ts`, `src/fact-store/fact-store.test.ts`, the boundary lint (179 pass) and `npm run schema:check` (current).
- `npm test` was not run; the orchestrator runs it after the wave is merged.
- No test was unstable.

## TDD Gate Compliance

RED before GREEN in both tasks, and `check tdd-red-evidence` returned `RED_EVIDENCE_OK` for each.

- Task 1: target `replaces a scope of rules without touching another scope`. The new methods were declared and did nothing, so the case failed on its assertion about the rules returned. The cases for a newer schema, a corrupt file and two writers already passed: they cover behaviour of 05-01 that had no test.
- Task 2: target `gives the facts of a symbol with where and when they were read`. A stub `lookup` answered `missing: 'sdk'`, so the case failed on the planned facts.

## For later plans

- `RuleClass` is `exact_fact`, `prose_interpreted` or `authored`. `RuleRow.check` accepts the `RuleCheck` of `src/rulebook/bundle/concepts.ts` as it is.
- `approvedWay` is `{ text, example? }` or null, for rules and for families. A family sentence of 05-20 goes in `text`.
- `putFamilies` never removes a family. A family that leaves the package stays in the catalog until something removes it; no method does yet.
- `symbolAcross(platform, key)` gives one entry for every SDK of the platform, with `symbol` undefined where the key is absent.
- `SourceRow.readAt`, `etag` and `sha256` are null for a source that was never read (05-18).
- `sdkId` throws `RangeError` on an empty part or one holding `:`, `+` or `~`. `parseSdkId` returns undefined.
- `openCatalog` rejects a corrupt file and leaves it in place. Nothing deletes and rebuilds it yet, which the threat register (T-05-25) expects of a refresh.
- No feature writes memory links (stated limit of the plan). No Node source fills the privacy reason category, so it is null for Node.

## Decisions Made

See `key-decisions` above.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] A symbol could be read half old and half new**
- **Found during:** Task 1
- **Issue:** `symbol()` of 05-01 read the symbol row and its versions in two statements, so another process could replace the SDK between them. The plan asks that a reader never sees a mix.
- **Fix:** `symbol`, `symbolAcross` and `rules` run in a savepoint, which takes no write lock. A test writes from a second connection between the two statements.
- **Files modified:** src/fact-store/catalog/store.ts, src/fact-store/catalog/catalog.test.ts
- **Committed in:** `abb4ca6`

**2. [Rule 1 - Bug] `lookup` reads through `symbolAcross`, not `symbol`**
- **Found during:** Task 2
- **Issue:** `sdks()` and then `symbol()` could give the facts of one read of an SDK with the date of another.
- **Fix:** `lookup` takes the SDK record and the symbol from one `symbolAcross` call.
- **Files modified:** src/sdk/lookup.ts
- **Committed in:** `8c23183`

**Total deviations:** 2 auto-fixed (2 bugs). No file outside the plan's list was changed, apart from this summary and the SDK-03 mark in REQUIREMENTS.md.

## Requirements

SDK-03 is marked complete. FOUND-06 is also declared by 05-39, so the ready-ids gate holds it until that plan has its summary.

## Known Stubs

None.

## Issues Encountered

None.

## User Setup Required

None.

## Self-Check: PASSED

The four created files exist, the four commits are on the branch, and the acceptance criteria of both tasks hold.
