---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 02
subsystem: api
tags: [zod, json-schema, verdict, guide, eslint, boundaries]

requires: []
provides:
  - "Verdict zod schemas and types, published as schemas/gsd-atlas-verdict.schema.json"
  - "Intents, actions, event kinds, ask and tell schemas, published as schemas/gsd-atlas-guide.schema.json"
  - "eventId"
  - "Degraded codes profile_unconfirmed, no_rules, not_built; EnvelopeExtras.tier"
  - "Lint walls for guide, host-transport, hook-adapters, rulebook"
affects: [04-05, 04-08, 04-09, 04-10, 04-11, 04-16]

actuals:
  tokens: 16386
  tasks: 3
  commits: 7
commits: 7
plan_head_before: 391bbe4b222a56850ffea10d8eb91141b61356cf
plan_head_after: c288db4290fbc607c096e76b0b1fe825e6f75419

tech-stack:
  added: []
  patterns:
    - "Published output schemas are open objects (additive change only); input schemas are strict"
    - "scripts/schema-lib.ts holds one table of generated schemas; a new one is one entry"

key-files:
  created:
    - src/guide/verdict.ts
    - src/guide/schema.ts
    - src/guide/event-id.ts
    - src/guide/index.ts
    - schemas/gsd-atlas-verdict.schema.json
    - schemas/gsd-atlas-guide.schema.json
  modified:
    - src/facts/degraded.ts
    - src/facts/request.ts
    - src/host-client/index.ts
    - scripts/schema-lib.ts
    - eslint.config.js
    - docs/reference/mcp.md

key-decisions:
  - "The published verdict leaves objects open and lists degraded as strings, so a reader holding an older schema accepts a newer verdict"
  - "Each schema's version is carried in $comment as 'schema version 1', which a strict validator accepts"
  - "askRequestSchema has an optional session, so ask can record the consulted mark of ADR 31 decision 2"
  - "before_action and after_action both require an action; other event kinds may carry one"

requirements-completed: [GUIDE-04, GUIDE-16, GUIDE-01]

coverage:
  - id: D1
    description: "Verdict schema published, drift-checked, and refusing a block without rule, approved way and facts"
    requirement: GUIDE-16
    verification:
      - kind: unit
        ref: "src/guide/verdict.test.ts"
        status: pass
      - kind: other
        ref: "npm run schema:check"
        status: pass
    human_judgment: false
  - id: D2
    description: "A Verdict of kind redirect or escalate without rule, approved way or facts is a compile error"
    requirement: GUIDE-04
    verification:
      - kind: other
        ref: "npm run typecheck (six @ts-expect-error lines in src/guide/verdict.test.ts)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Intents, event kinds and event ids defined once and published"
    requirement: GUIDE-01
    verification:
      - kind: unit
        ref: "src/guide/schema.test.ts"
        status: pass
    human_judgment: false
  - id: D4
    description: "Lint walls for the four Phase 4 modules"
    verification:
      - kind: unit
        ref: "src/lint/boundaries.test.ts"
        status: pass
    human_judgment: false

duration: 16min
completed: 2026-12-22
status: complete
---

# Phase 4 Plan 02: Guide contract and module walls Summary

**The verdict and Guide schemas are published and drift-checked, with event ids, three degraded codes, a per-answer tier and lint walls for the four new modules.**

## Performance

- **Duration:** 16 min
- **Started:** 2026-12-22T23:09:07Z
- **Completed:** 2026-12-22T23:25:40Z
- **Tasks:** 3
- **Files modified:** 18

## Task Commits

1. **Task 1: verdict schema and degraded codes** - `6070783` (test), `2eb2be1` (feat)
2. **Task 2: intents, event kinds, event ids** - `5f9edf6` (test), `9cb5130` (feat)
3. **Task 3: lint walls** - `dd1ecac` (test), `80a98f1` (chore)
4. **Task 1 follow-up: second code-count test** - `c288db4` (test)

## TDD evidence

`gsd_run check tdd-red-evidence` returned RED_EVIDENCE_OK for each task before its implementation. In each case the named target ran and failed on its planned assertion.

- **Task 1:** `lists seventeen codes, ...` failed with 14 codes. That test was later folded into the existing count test in src/facts/facts.test.ts.
- **Task 2:** `lists the six intents, seven actions and nine event kinds in order` failed against uncommitted empty stubs, so the file loaded and failed on assertions.
- **Task 3:** `guide: importing node:child_process fails (no process)` reported no violation.

Removing one `@ts-expect-error` line made `npm run typecheck` fail with TS2322; the line was restored.

## Verification

- `npm test`: exit 0, 5244 tests, 5241 pass, 0 fail, 3 skipped.
- `npm run lint`, `npm run typecheck`, `npm run schema:check`: pass.
- Tracer gate: the Task 1 verify command passed again after its commit.

## Notes for later plans

- The text of a proposed change is `proposed_content` on a tell event.
- In `askRequestSchema` only `intent` is required.
- `runSchemaBuild(args, { root })` checks a copy of the schemas; the unused `defaultTarget` export is gone.
- `host-client` re-exports the Guide contract but not the two JSON Schema generators or `Answer`.
- `eventId` treats an empty string as an absent part, and ignores `source` and `payloadSha256` when there is a tool-use id.
- `EnvelopeExtras.tier` is a plain string.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing functionality] Optional `session` on `askRequestSchema`**
- **Found during:** Task 2
- **Issue:** The plan's field list has no session, but plan 04-05 marks a session as having consulted and none of its files can add the field.
- **Fix:** Added it as optional, with the same shape as on a tell event.
- **Committed in:** `9cb5130`

**2. [Rule 3 - Blocking] Reference rows for the new degraded codes**
- **Found during:** Task 1
- **Issue:** scripts/docs-reference.test.ts requires a row in docs/reference/mcp.md for every degraded code, and the plan did not list that file.
- **Fix:** Added three rows, each saying no tool reports the code yet.
- **Committed in:** `2eb2be1`

**3. [Rule 1 - Bug] Two tests still counted fourteen codes**
- **Found during:** Task 1 (src/facts/facts.test.ts) and the Task 3 full suite (src/query/adr.test.ts)
- **Fix:** Both now expect seventeen.
- **Committed in:** `2eb2be1`, `c288db4`

**4. [Rule 3 - Blocking] Deep import reported by the new wall**
- **Found during:** Task 3
- **Issue:** src/guide/schema.test.ts imported `query/tools.ts`.
- **Fix:** It imports `query/index.ts`; the rule is unchanged.
- **Committed in:** `80a98f1`

**Total deviations:** 4 auto-fixed. **Impact:** one additive optional field in the contract; the rest keeps the existing checks true.

## Issues Encountered

The first full-suite run also failed `timeout: kills a slow child within 2 seconds` in scripts/eval/claude-session.test.ts, part of the retired evaluation this plan does not touch. The file passed when run again, and so did the next full run.

## Known Stubs

None. The `history`, `check`, `plan` and `review` intents are in the schema; answering them with `not_built` is the Guide's work in plan 04-05.

## User Setup Required

None.

## Next Phase Readiness

The contract wave 2 plans import is in place. GUIDE-04, GUIDE-16 and GUIDE-01 are shared with later plans: `requirements.ready-ids` reports all three as blocked, so REQUIREMENTS.md is unchanged.

## Self-Check: PASSED
