---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "01"
subsystem: rules
tags: [rulebook, sdk-catalog, node-api, guide, hooks, sqlite, tree-sitter, tracer]

requires:
  - phase: 04
    provides: the resident host's hook route, the Guide's `tell`, the verdict schema, the session ledger and the confirmed environment profile
provides:
  - SDK Catalog store (`openCatalog`, `catalogFile`) with tables `sdks`, `sdk_symbols`, `sdk_availability`
  - "`parseNodeApi` in the new `src/sdk` module: modules and their methods from one page of Node's API data"
  - "`createUseAnalyser`: named imports of Node modules in TypeScript and JavaScript text"
  - "`judge` with `atlas/experimental-api`, blocking only what a change adds"
  - "`GuideDeps.judge` and a `redirect` verdict with rule, approved way and cited fact"
  - "`composeRulebook` in the resident host"
affects: [05-10, 05-11, 05-12, 05-14, 05-18, 05-19, 05-22, 05-27, 05-45]

actuals:
  tokens: 15569
  tasks: 1
  commits: 2

tech-stack:
  added: []
  patterns:
    - "The Guide owns its own `Judged` types and imports no rule code; the host maps the Rulebook's findings onto them"
    - "A judge that cannot judge says why in `unchecked` and the action proceeds"
    - "The judge reads with Atlas's built-in grammars only"

key-files:
  created:
    - src/fact-store/catalog/types.ts
    - src/fact-store/catalog/store.ts
    - src/sdk/index.ts
    - src/sdk/node/parse.ts
    - src/rulebook/judge.ts
    - src/rulebook/uses/analyse.ts
    - src/host/rulebook.ts
    - scripts/first-block-e2e.test.ts
  modified:
    - src/fact-store/index.ts
    - src/rulebook/index.ts
    - src/guide/guide.ts
    - src/guide/tell.ts
    - src/host/guide.ts
    - src/host/host.ts

key-decisions:
  - "A specifier without `node:` counts as Node's only when the running Node resolves it as a built-in, so an npm package such as `sqlite` is not blocked"
  - "`no_rules` leaves `degraded` when at least one rule was decided; `degraded` is omitted when it would be empty"
  - "A catalog with a newer schema is refused with `SchemaTooNew` and left unchanged"

patterns-established:
  - "Findings are counted per (rule, key) before and after; only growth can block"

requirements-completed: [GUIDE-05, RULE-01, SDK-01]

coverage:
  - id: D1
    description: "A Claude Code Write that adds an experimental Node API is denied through the resident host's hook route, in TypeScript and in JavaScript"
    requirement: GUIDE-05
    verification:
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#a Write that adds an experimental API is denied"
        status: pass
    human_judgment: false
  - id: D2
    description: "The deny names the rule, the approved way, the API, its stability, the Node version and the source"
    requirement: SDK-01
    verification:
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#the deny cites the fact with its version and source"
        status: pass
    human_judgment: false
  - id: D3
    description: "A compliant retry, a stable API, a type-only import and an import the file already holds are not denied; no hook answer allows"
    requirement: RULE-01
    verification:
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#the compliant retry passes"
        status: pass
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#an import the file already holds does not block"
        status: pass
    human_judgment: false

duration: 18min
completed: 2026-12-23
status: complete
commits: 2
plan_head_before: d87b397db1d77c4cc9b50b1e590fdf5a90a5970e
plan_head_after: e28e411f3dc12adeb7276f0789b9783110be091a
---

# Phase 05 Plan 01: First block and redirect Summary

**A Claude Code `Write` that adds an experimental Node API under a confirmed profile is now denied by the resident host, citing the API, its stability, the Node version and the source; the retry without it passes.**

## Performance

- **Duration:** 18 min
- **Started:** 2026-12-23T21:28:25Z
- **Completed:** 2026-12-23T21:46:00Z
- **Tasks:** 1 of 1
- **Files:** 14

## Task Commits

1. **Task 1, RED:** `ac8d3de` test(05-01): add failing test for the first block and redirect
2. **Task 1, GREEN:** `e28e411` feat(05-01): first block and redirect through the resident host

## Verification

- The plan's verify command (`node --test` on the four files, then `typecheck` and `lint`): 226 tests, 226 pass, both static checks clean.
- Tracer gate: the same command was run again after the commit and passed. The tracer is verified end to end.
- Also run: `npm run schema:check` (current), and the guide, host and hook-adapter tests with `host-hook-e2e`, `verdict-parity`, `hook-command-e2e`, `alpha-verdicts`, `docs-reference` and `profile-cli-e2e`: 467 pass.
- `npm test` was not run; the orchestrator runs it after the wave is merged.

## TDD Gate Compliance

RED before GREEN. The RED run failed on the planned assertion (no `deny` arrived) with the profile confirmed and the catalog filled, and `check tdd-red-evidence` returned `RED_EVIDENCE_OK`. The catalog and the parser were written before RED, so the test could fill the catalog and fail on an assertion rather than on an import.

## For later plans

- `Catalog.modules(platform)` returns names without `node:`.
- `JudgedBreak` is `{ rule, approved_way, facts }`. `src/guide/index.ts` does not export it or `Judged` yet (05-14), so `src/host/rulebook.ts` derives `Judged` from `GuideDeps`.
- `src/host/guide.ts` now exports `fromRoot`; `src/host/rulebook.ts` imports it, and `guide.ts` imports only a type back.
- A redirect carries the first break only. Advice is returned by the judge and not yet shown.
- Only `write` is judged; `edit` returns undefined (05-19).
- The catalog file is created by the first judged write, also when it holds no SDK.
- A hook call with a `tool_use_id` already seen is answered from the ledger. A test that posts twice needs two ids.

## Decisions Made

See `key-decisions` above.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The end-to-end test reused one `tool_use_id`**
- **Issue:** Every post took the fixture's id, so the ledger replayed the first verdict and two cases failed after the implementation.
- **Fix:** Each post has its own id. No assertion was changed.
- **Files modified:** scripts/first-block-e2e.test.ts
- **Committed in:** `e28e411`

**2. [Rule 2 - Missing critical] A bare specifier could block an npm package**
- **Issue:** Matching a specifier against the catalog's module names alone would treat an npm package named like a `node:`-only module as Node's.
- **Fix:** A specifier without `node:` must also be a built-in of the running Node.
- **Committed in:** `e28e411`

**3. [Rule 2 - Missing critical] A catalog written by a newer build**
- **Fix:** `openCatalog` refuses it with `SchemaTooNew`. No test covers this yet; 05-11 adds the contract suite.
- **Committed in:** `e28e411`

**Total deviations:** 3 auto-fixed (1 bug, 2 missing critical). No file outside the plan's list was changed.

## Known Stubs

None blocks the plan's goal. The parser does not read these yet and plan 05-10 extends it:

- `src/sdk/node/parse.ts`: `replacement` and `privacyReason` are null, `deprecated` and `removed` are empty; properties, classes, events and nested sections are not read.

The judge takes `lane` and `engines` as the phase contract says and reads neither until the rules that need them exist.

## Issues Encountered

None.

## User Setup Required

None. No SDK data is fetched by this plan, so outside the test the catalog is empty and edits proceed with `no_rules` as before.

## Self-Check: PASSED

Every created file exists and both commits are on the branch.
