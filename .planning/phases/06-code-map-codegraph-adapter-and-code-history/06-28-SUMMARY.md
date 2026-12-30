---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 28
subsystem: api
tags: [code-map, routing, atlas_impact, adr-34]

requires:
  - phase: 06-code-map-codegraph-adapter-and-code-history
    provides: "plans 06-11, 06-14, 06-15 and 06-19, the plan's listed dependencies"
provides:
  - "src/code-map: createCodeMap, the BackEnd seam, the routing table and the alpha back-end"
  - "atlas_impact and ask impact answer with targets, direct users, back_end, tier and gaps (gsd-atlas.code-map-touch/1)"
  - "Tenant.withReader: a reader with the same wake, marks and record as a code request"
affects: [06-29, 06-32, 06-34, 06-35, 06-50, 06-53]

actuals:
  tokens: 62000
  basis: touched
  tasks: 3
  commits: 5
commits: 5
plan_head_before: a6e0171673d59a0f837020822a4580130472cddb
plan_head_after: 0669fb7676367ff2eb086250648e365dae90b737

tech-stack:
  added: []
  patterns:
    - "A back-end is asked through one interface; the routing table, not a caller, says which one"
    - "A back-end that is missing, not ready or in fault is a gap; only NotInRepo and MapClosed are thrown"

key-files:
  created:
    - src/code-map/index.ts
    - src/code-map/types.ts
    - src/code-map/touch.ts
    - src/code-map/routing.ts
    - src/code-map/messages.ts
    - src/code-map/alpha/adapter.ts
    - src/code-map/routing.test.ts
    - src/code-map/touch.test.ts
    - src/host/code-map.ts
    - scripts/code-map-e2e.test.ts
  modified:
    - src/host/guide.ts
    - src/host/host.ts
    - src/tenant/types.ts
    - src/tenant/create.ts
    - src/tenant/index.ts
    - src/query/impact.ts
    - src/query/index.ts
    - src/query/refs.ts
    - src/guide/tools.ts
    - eslint.config.js
    - src/lint/boundaries.test.ts
    - src/host/guide.test.ts
    - scripts/parity.test.ts
    - scripts/ste100-inventory.ts
    - docs/reference/mcp.md
    - docs/how-to/ask-the-guide-before-a-change.md
    - .planning/phases/06-code-map-codegraph-adapter-and-code-history/06-STE100-REVIEW.md

key-decisions:
  - "The Host lends the Code Map a reader through Tenant.withReader, so atlas_impact keeps the freshness, wake marks and flight record of a code request."
  - "BackEnd.resolve takes the worktree and the ref, because one back-end serves all worktrees of a repository."
  - "The language of a question is that of its path; a symbol with no path is asked as TypeScript."
  - "path:line in paths names what is defined at that line."

requirements-completed: [MAP-01, MAP-06]

coverage:
  - id: D1
    description: "atlas_impact gives targets, direct users with a citation, back_end, tier and gaps for a symbol, a path and a path with a line"
    requirement: "MAP-01"
    verification:
      - kind: integration
        ref: "scripts/code-map-e2e.test.ts#atlas_impact gives the targets and their direct users, and code_impact answers as before"
        status: pass
      - kind: unit
        ref: "src/code-map/touch.test.ts#two definitions of one name are both targets, listed by path and line"
        status: pass
    human_judgment: false
  - id: D2
    description: "A table says which back-end answers, by kind and language; a changed table needs no change of a caller"
    requirement: "MAP-06"
    verification:
      - kind: unit
        ref: "src/code-map/routing.test.ts#a changed table needs no change of a caller"
        status: pass
      - kind: unit
        ref: "src/code-map/routing.test.ts#routes, cycles and dead code are not routed yet"
        status: pass
    human_judgment: false
  - id: D3
    description: "code_impact answers as before"
    verification:
      - kind: unit
        ref: "src/query/impact.test.ts"
        status: pass
      - kind: integration
        ref: "scripts/code-map-e2e.test.ts#atlas_impact gives the targets and their direct users, and code_impact answers as before"
        status: pass
    human_judgment: false
  - id: D4
    description: "code-map is held to the module boundaries"
    verification:
      - kind: unit
        ref: "src/lint/boundaries.test.ts"
        status: pass
    human_judgment: false
  - id: D5
    description: "The reference page and the how-to page say what atlas_impact returns now"
    verification:
      - kind: unit
        ref: "scripts/docs-reference.test.ts"
        status: pass
    human_judgment: true
    rationale: "The test compares names of commands, tools and codes with the pages. It does not check that the changed sentences are true."
  - id: D6
    description: "The new texts for agents: the atlas_impact description and seven gap texts"
    verification:
      - kind: unit
        ref: "scripts/ste100.test.ts"
        status: pass
    human_judgment: true
    rationale: "No reviewer has read these texts. Their rows in 06-STE100-REVIEW.md say open."

duration: 3h
completed: 2026-12-30
status: complete
---

# Phase 6 Plan 28: atlas_impact through the Code Map Summary

**`atlas_impact` now answers through a new module `src/code-map` with targets, direct users, the back-end, the tier and gaps, and a table says which back-end answers.**

## Performance

- **Duration:** about 3h
- **Started:** 2026-12-30T11:31Z
- **Completed:** 2026-12-30T14:30Z
- **Tasks:** 3
- **Files changed:** 27 before this summary

## Accomplishments

- `atlas_impact` and `gsd-atlas ask impact` answer from the Code Map over the alpha back-end. `code_impact` answers as before.
- The routing table (ADR 34, Proposed) sends every TypeScript and JavaScript question that the alpha can answer to the alpha. `routes`, `cycles` and `dead_code` are `not_routed`.
- A back-end that is missing, not ready or in fault becomes a gap, and the next one in the entry is asked.
- `code-map` is in `MODULES`, reached only through its `index.ts`.

## Task Commits

1. **Task 1: one target and its direct users** - `0a4ac956` (test), `d2a74233` (feat)
2. **Task 2: routing is a table** - `1cd90fb8` (test), `1698bd2d` (feat)
3. **Task 3: walls around the module, and its pages** - `0669fb76` (chore)

## Verification

| Command | Result |
|---------|--------|
| Task 1: `node --test scripts/code-map-e2e.test.ts scripts/parity.test.ts src/host/guide.test.ts src/query/impact.test.ts` | 94 pass, 0 fail |
| Task 2: `node --test "src/code-map/**/*.test.ts" scripts/ste100.test.ts` | 39 pass, 0 fail |
| Task 3: `node --test src/lint/boundaries.test.ts src/code-map/touch.test.ts scripts/docs-reference.test.ts scripts/ste100.test.ts` | 220 pass, 0 fail |
| `npm run lint`, `npm run typecheck`, `npm run schema:check` | exit 0 |
| Tests of `tenant`, `host`, `query`, `mcp-shim`, `cli`, `guide` and four script tests, before the Task 1 commit | 2101 pass, 0 fail, 1 skipped |

`npm test` was not run, as the brief of this wave says.

## Decisions Made

See `key-decisions` above.

`skills/gsd-atlas/SKILL.md` was read for its line on `atlas_impact` ("what is the effect of a change to these files or symbols?"). It is still true, so the file is unchanged.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The Host had no reader to give the Code Map**
- **Found during:** Task 1
- **Issue:** A Tenant answered requests but lent no reader, so a new answer would have had no wake, marks or record.
- **Fix:** `Tenant.withReader` in `src/tenant/types.ts`, `create.ts` and `index.ts`; `handle` and `withReader` share one path. `src/host/host.ts` sends the `impact` intent through the same gates as a code request.
- **Committed in:** `d2a74233`

**2. [Rule 3 - Blocking] More exports from `src/query`**
- **Found during:** Task 1
- **Issue:** The adapter and the rendering need helpers beside `walkDependents` (citations, line reader, budget, `findTargets`).
- **Fix:** Exports in `src/query/index.ts`; `findTargets` in `refs.ts` asks for less context. No behavior of `code_*` changed.
- **Committed in:** `d2a74233`

**3. [Rule 2 - Missing critical] The tool description promised the old answer**
- **Found during:** Task 1
- **Fix:** New first paragraph of `atlas_impact` in `src/guide/tools.ts`. The shared paragraph on `untrusted_text` is as before. `scripts/ste100-inventory.ts` reads `GAPS`.
- **Committed in:** `d2a74233`

**4. [Rule 2 - Missing critical] A second page described the old answer**
- **Found during:** Task 3
- **Fix:** `docs/how-to/ask-the-guide-before-a-change.md` corrected.
- **Committed in:** `0669fb76`

### Differences from the interface the plan lists

- `BackEnd.resolve(worktree, ref)`, not `resolve(ref)`.
- `BackEnd.answer` is optional. The alpha back-end does not have it yet.
- `codeMapFor(tenant)` returns `{ touch }`.

**Total deviations:** 4 auto-fixed (2 blocking, 2 missing critical). **Impact on plan:** each is necessary for the plan's own answer; no new dependency.

## Issues Encountered

None that stay open.

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

What a later plan has to know:

- `users.items` lists each user, so a file can have a row for its import and a row for the function that calls. Grouping by file is plan 06-29.
- `users.back_end` is one value: the first back-end that answered. A question with paths of two languages can be answered by two back-ends once plan 06-50 routes them apart.
- `atlas_impact` takes `cursor` and does not use it, and its answer has no `more`. A cut answer has the gap `capped`.
- `createCodeMap` checks the table each time it is made, and the Host makes one for each request.
- The flight record of `atlas_impact` is a `code_impact` request with the arguments `repo`, `refs` and `budget_tokens`. A bug bundle counts `refs` in `other_args` and does not show it.
- MAP-01 continues in later plans; this one gives direct users only.

## Later work noticed

- A fault of a back-end, a read error of the store included, gives an `ok` answer with the gap `back_end_failed`, as the plan says. The cause is not recorded anywhere, so a bug report cannot say why.

## Self-Check: PASSED

The ten created files and the five task commits are present. The coverage block parses with six entries.
