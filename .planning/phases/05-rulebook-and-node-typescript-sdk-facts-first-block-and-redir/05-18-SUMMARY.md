---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "18"
subsystem: sdk
tags: [node, sdk-facts, network, fetch, catalog-build, conditional-requests]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "05-07 catalog sources and symbols, 05-10 whole-document parser and stabilityAcross, 05-11 SDK barrel, 05-13 TypeScript provider"
provides:
  - "fetchNodeJson: bounded, conditional downloads from nodejs.org only"
  - "newestPerLine and releasesByLine over the release index"
  - "buildNodeFacts: the Node facts of the lines a range needs, with a failure per source"
  - "Catalog.symbolCount"
  - "SDK barrel exports for the build, the TypeScript provider and stabilityAcross"
affects: [05-20, 05-21, 05-23]

actuals:
  tokens: 10900
  tasks: 2
  commits: 4
commits: 4
plan_head_before: 8fd9a266dba07f9273d2cb31ac2d6ad89e37eecf
plan_head_after: c01716ec0a1989902450e625bd931db6fc220dab

tech-stack:
  added: []
  patterns:
    - "A network client takes `fetch` as an option, accepts only known path shapes and follows no redirect"
    - "One build per catalog at a time; a second caller takes its report when the build covers its lines"

key-files:
  created:
    - src/sdk/node/fetch.ts
    - src/sdk/node/releases.ts
    - src/sdk/node/fetch.test.ts
    - src/sdk/build.ts
    - src/sdk/build.test.ts
  modified:
    - src/sdk/index.ts
    - src/fact-store/catalog/types.ts
    - src/fact-store/catalog/store.ts
    - src/fact-store/catalog/contract.ts

key-decisions:
  - "The releases the index named are kept in the catalog as platform `node-releases`, so an unchanged index still says what a missing line should hold"
  - "A release the catalog already holds is not downloaded or parsed again"
  - "A path that is not one of the two known shapes is a RangeError, not a failure reason"
  - "An empty release list is `no_releases`, and a range with no released line is `no_released_line`, both listed against the index URL"
  - "The two replacement lookups give different answers and stay separate"

requirements-completed: []

coverage:
  - id: D1
    description: "Downloads reach nodejs.org only, carry nothing about the project, follow no redirect and are limited in size and time"
    requirement: SDK-01
    verification:
      - kind: unit
        ref: "src/sdk/node/fetch.test.ts#only nodejs.org is ever asked"
        status: pass
      - kind: unit
        ref: "src/sdk/node/fetch.test.ts#a redirect is not followed"
        status: pass
      - kind: unit
        ref: "src/sdk/node/fetch.test.ts#a request says nothing about the project"
        status: pass
    human_judgment: false
  - id: D2
    description: "The lines a range needs are built, rechecked with one request and kept whole on failure or abort"
    requirement: SDK-01
    verification:
      - kind: unit
        ref: "src/sdk/build.test.ts#an unchanged index costs one request"
        status: pass
      - kind: unit
        ref: "src/sdk/build.test.ts#aborting between two lines leaves complete lines only"
        status: pass
    human_judgment: false
  - id: D3
    description: "A failed source is listed with its own reason, keeps its earlier facts and does not stop the other lines"
    requirement: RULE-16
    verification:
      - kind: unit
        ref: "src/sdk/build.test.ts#one failed line does not stop the others"
        status: pass
      - kind: unit
        ref: "src/sdk/build.test.ts#a failed line keeps its earlier facts"
        status: pass
    human_judgment: false
  - id: D4
    description: "No request carries a repository name, a path, a symbol or an identifier of the person or the machine"
    verification: []
    human_judgment: true
    rationale: "The plan marks this prohibition for judgment. The test covers the URL and the headers Atlas sets; Node's fetch adds its own fixed headers (`user-agent: node`, `accept-language: *`, `accept-encoding`, `sec-fetch-mode`, `connection`)"

duration: 9min
completed: 2026-12-23
status: complete
---

# Phase 05 Plan 18: Node facts download and build Summary

**The newest release of each needed Node line is downloaded from nodejs.org, parsed and written to the catalog; a recheck is one conditional request, and each failing source is listed by itself and keeps its earlier facts.**

## Performance

- **Duration:** about 9 min (the start was not recorded; measured from the base commit's time)
- **Completed:** 2026-12-23
- **Tasks:** 2 of 2
- **Files:** 9

## Task Commits

1. **Task 1, RED:** `8b6d4f4` test(05-18): add failing test for bounded downloads from nodejs.org
2. **Task 1, GREEN:** `74bc465` feat(05-18): bounded, conditional downloads from nodejs.org only
3. **Task 2, RED:** `6b39455` test(05-18): add failing test for building the Node facts a range needs
4. **Task 2, GREEN:** `c01716e` feat(05-18): build the Node facts a range needs

## Verification

- `node --test "src/sdk/**/*.test.ts" scripts/first-block-e2e.test.ts scripts/sdk-content.test.ts scripts/docs-reference.test.ts`: 139 pass, 0 fail
- With the catalog and boundary tests (`src/fact-store/catalog/catalog.test.ts`, `src/lint/boundaries.test.ts`, `src/sdk/**`): 292 pass, 0 fail
- `npm run typecheck`, `npm run lint`, `npm run schema:check`: pass
- `npm test`: not run, as instructed (the orchestrator runs it)
- One manual run against the real nodejs.org with a temporary catalog, deleted afterwards. Three lines (22, 24, 26) were built in about 1.2 s with 2,367 to 2,884 symbols each. No document was redirected. The second pass made one request, answered 304. No text or data from the documents is in the repository.
- No automated test uses the network.

## TDD Gate Compliance

Each task has a `test(05-18)` commit before its `feat(05-18)` commit, and `check tdd-red-evidence` returned `RED_EVIDENCE_OK` for both.

| Task | Target test | RED result | Why it counts |
|------|-------------|------------|---------------|
| 1 | `only nodejs.org is ever asked` | 12 of 13 failed | The target failed on the planned assertion against a stub. The one that passed expects `offline`, which the stub returned |
| 2 | `an empty catalog gets one SDK per asked line, ...` | 17 of 17 failed | The target failed on the planned assertion: the stub built nothing |

No refactor commit was made.

## The two replacement lookups

`replacementIn` (`src/sdk/node/replacement.ts`) and the lookup in `src/sdk/typescript/deprecated.ts` were run over the same invented notes. They do not give the same answers, so they were not merged.

| Note | Node lookup | Declaration lookup |
|------|-------------|--------------------|
| ``Use `turn()` instead.``, ``Replaced by `turn`.``, ``In favor of `turn`.`` | named | named |
| `Use turn() instead.` (bare name), `Use {@link turn} instead.` | none | named |
| ``Superseded by `turn`.``, ``Switch to `turn`.``, ``You can use `turn`.`` | none | named |
| ``Check `turn` instead.``, ``Please prefer the new method `turn`.`` | named | none |
| ``Do not use `turn`.`` | none | none |

The last two "named by Node only" rows are gaps in the declaration lookup: it has no `check ... instead` cue and does not skip words such as "new method". They were left as they are.

## For later plans

- **05-21, newest major:** `catalog.sdks('node-releases')[0]?.version` is the newest released version the last index named. `linesIn(range, major)` needs that major, for example in `state(range)`.
- **05-20 and 05-23:** the platform `node-releases` holds release lines, not API facts. Do not read it as an SDK of symbols.
- **05-21, report:** failure reasons are `offline`, `timeout`, `too_large`, `status`, `redirected`, `not_json`, `not_an_api_document`, `no_releases` and `no_released_line`. When the index fails, `built` and `kept` are empty although the catalog still holds its facts.
- **05-21, errors:** a catalog write error (a locked or full disk) is thrown, not listed. The keeper has to catch it.
- **05-21, abort:** an aborted build resolves with what was complete and lists no failure for the line it was reading.
- **05-21, docs:** `README.md` says indexing and answering use no network. That stays true, but once the host calls the build, the docs need to name the nodejs.org download and `providers.disabled`.
- Behind a proxy that Node's `fetch` does not know, the reason is `offline` and the facts stay missing (the plan's flagged assumption A6). This was not tried behind a proxy.

## Known limits

- A release already in the catalog is not read again, so a later Atlas that parses it differently does not rewrite it. The catalog is a cache and can be deleted.
- A range with a low floor asks for every line it reaches. `>=8` means about twenty documents, and a line without `all.json` fails again at every recheck.
- The row-count check compares a new release with the older one of the same line only. A line read for the first time is accepted as parsed.

## Decisions Made

See `key-decisions` above.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `Catalog.symbolCount` added**
- **Found during:** Task 2
- **Issue:** The plan refuses a document with fewer than half of the rows the line had, and the catalog had no way to count the rows of an SDK.
- **Fix:** Added `symbolCount(sdkId)` with a conformance case on both drivers.
- **Files modified:** `src/fact-store/catalog/types.ts`, `store.ts`, `contract.ts` (outside the plan's list)
- **Committed in:** `6b39455` (stub and case), `c01716e`

**2. [Rule 2 - Missing critical] Rules the plan did not spell out**
- A validator is sent or stored only when it has the form of an HTTP entity tag.
- An older release left behind by an interrupted build is removed by the next one.
- A build that waited for an aborted one runs itself.

**Total deviations:** 2 auto-fixed (1 blocking, 1 missing critical).

## Issues Encountered

The user's read guard blocked a whole-file overwrite of the `build.ts` stub, and then a `Read` without a span. The stub was looked up with CodeGraph, read by span and changed with `Edit`. A few small changes to `types.ts`, `store.ts`, `contract.ts` and `index.ts` had been made with a short script before the guard said that it wants `Edit`; the tests, lint and typecheck cover them.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Requirements

SDK-01 and RULE-16 are not marked complete: `requirements.ready-ids` reports both blocked until the other plans that declare them have finished.

## Self-Check: PASSED

The listed source files exist and the four commits are on the branch.
