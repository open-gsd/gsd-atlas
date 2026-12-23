---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: 06
subsystem: database
tags: [metrics, sqlite, migration, closed-vocabulary, privacy]

requires:
  - phase: 02-metrics
    provides: the Metrics module, metrics.db and migrations 1 and 2
provides:
  - closed lists and event types for verdicts, findings, unchecked reasons, shadow comparisons and grilling answers
  - migration 3, the `rule_counts` table
  - "`MetricsReport.rules`, with rollup, reset and noop behaviour"
affects: [05-38 (producers and status), 05-39 (ADR 14 amendment)]

actuals:
  tokens: 15565
  tasks: 2
  commits: 4
plan_head_before: d87b397db1d77c4cc9b50b1e590fdf5a90a5970e
plan_head_after: 6ff032f858e906d3e13f8a51e61191148e9cf839
commits: 4

tech-stack:
  added: []
  patterns:
    - "A rule count row is (metric, a, b): both dimensions hold only members of closed lists, and only validated events are written"
    - "A Metrics migration re-reads user_version inside its write transaction before it applies"

key-files:
  created: []
  modified:
    - src/metrics/types.ts
    - src/metrics/validate.ts
    - src/metrics/migrations.ts
    - src/metrics/store.ts
    - src/metrics/rollup.ts
    - src/metrics/report.ts
    - src/metrics/index.ts
    - src/metrics/metrics.test.ts

key-decisions:
  - "`VerdictEvent.unchecked` keeps repeats, one entry per unchecked rule, so the report counts unchecked rules and not distinct reasons"
  - "The schema checks `rule_counts.metric` but not `a` and `b`, so a closed list can grow without a migration"
  - "`rules.verdicts`, `rules.findings` and `rules.unchecked` omit zero counts, like `degraded`; `shadow` and `grilling` always carry both numbers"

patterns-established:
  - "New Metrics event kinds: list in types.ts, exact-membership validator in validate.ts, deltas in store.ts"

requirements-completed: []

coverage:
  - id: D1
    description: "The new event kinds accept only members of closed lists; paths, symbols, rule ids, extra keys and bad counts are refused and counted as rejected"
    requirement: MEAS-01
    verification:
      - kind: unit
        ref: "src/metrics/metrics.test.ts#a verdict event with a path is refused"
        status: pass
      - kind: integration
        ref: "src/metrics/metrics.test.ts#a refused rule event is counted as rejected and stores nothing"
        status: pass
    human_judgment: false
  - id: D2
    description: "A version 2 database upgrades to version 3 with its rows; a version 4 database is left alone with newer_schema"
    requirement: MEAS-01
    verification:
      - kind: integration
        ref: "src/metrics/metrics.test.ts#migration 3 keeps the ratings"
        status: pass
      - kind: integration
        ref: "src/metrics/metrics.test.ts#a migration that another process applied first is not applied again"
        status: pass
    human_judgment: false
  - id: D3
    description: "Rule counts are stored, rolled up, reported over a window and cleared by reset"
    requirement: MEAS-01
    verification:
      - kind: integration
        ref: "src/metrics/metrics.test.ts#rule counts survive the rollup"
        status: pass
      - kind: integration
        ref: "src/metrics/metrics.test.ts#allowed by a person and committed unchanged are two counts"
        status: pass
    human_judgment: false

duration: 9min
completed: 2026-12-23
status: complete
---

# Phase 5 Plan 06: Rule counts in local Metrics Summary

**Local Metrics now stores and reports counts of verdicts, findings, unchecked rules, shadow comparisons and grilling answers, from closed lists only, in a new `rule_counts` table (schema 3).**

## Performance

- **Duration:** about 9 min
- **Started:** 2026-12-23T21:36:56Z
- **Completed:** 2026-12-23T21:45:54Z
- **Tasks:** 2
- **Files modified:** 8

## Accomplishments

- Four new event kinds (`verdict`, `finding`, `shadow`, `grilling`), checked by exact membership and own keys. No field can hold free text.
- Migration 3 adds `rule_counts`. Migrations 1 and 2 are unchanged.
- `MetricsReport.rules` reads the counts back by moment and verdict, family and outcome, and reason, with the shadow and grilling numbers.
- Stated limit from the plan: the shadow and grilling counts have no producer in this phase.

## Task Commits

1. **Task 1: Closed event kinds and migration 3** - `3abcc69` (test), `69acff2` (feat)
2. **Task 2: Storage, rollup and report** - `1a0e039` (test), `6ff032f` (feat)

## TDD Gate Compliance

Both tasks have a `test(05-06)` commit before the `feat(05-06)` commit. No refactor commit.

- **RED 1:** target `a verdict event with a path is refused`, classified `RED_EVIDENCE_OK` (20 of 127 failing). It failed because the same event without the path was refused as an unknown kind, which is the planned assertion.
- **RED 2:** target `noop takes rule events and reports zero rule counts in the same shape`, classified `RED_EVIDENCE_OK` (21 of 146 failing). It failed because the report had no `rules` part.

## Verification

- `node --test "src/metrics/**/*.test.ts"`: 146 of 146 pass, on both `node:sqlite` and `better-sqlite3`. With `src/query/status.test.ts`: 177 of 177.
- `npm run typecheck`, `npm run lint`, `npm run schema:check`: pass.
- Tenant tests, host recording, diagnostics, host and two-tenant tests, CLI diagnostics, tools and bug tests, boundaries and docs-reference: 553 pass, 0 fail, 1 skipped.
- One-off upgrade check, not committed: 25 version 2 databases written by the code at `d87b397`, each opened at once by 6 new processes while an older instance stayed open. All ended at version 3 with their rows, every process recorded, and the older code then reported `newer_schema`.
- The full suite was not run. The orchestrator runs it after the wave is merged.

## Decisions Made

See `key-decisions` above. A finding with `count: 0` is accepted and writes no row. `unchecked` is bounded at 10,000 entries and `count` must be a safe integer.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] Two processes upgrading at once left one without Metrics**
- **Found during:** Task 1
- **Issue:** `migrate` read `user_version` before the write transaction, so a second process applied the same step again, failed with `table rule_counts already exists` and turned recording off (`open_failed`).
- **Fix:** `migrate` reads `user_version` again inside the transaction and skips a step already applied.
- **Files modified:** src/metrics/migrations.ts
- **Verification:** new unit test on both drivers. The upgrade check found 79 problems without the fix and none with it.
- **Committed in:** `69acff2`

**2. [Rule 3 - Blocking] Task 1 also touched src/metrics/store.ts**
- **Found during:** Task 1
- **Issue:** `writeBatch` treated every other event as index health, so the wider event union did not typecheck.
- **Fix:** the gauge branch now names `index_health`. Task 2 added the rule branch.
- **Committed in:** `69acff2`

`src/metrics/noop.ts` is listed in the plan and did not need a change: it returns `emptyReport`, which now has `rules`. Existing schema tests moved from version 2 to 3, and their injected later versions from 3 to 4.

**Total deviations:** 2 auto-fixed (1 missing critical, 1 blocking). No scope added.

## Issues Encountered

None.

## User Setup Required

None.

## Next Phase Readiness

For plan 05-38:

- `UNCHECKED_CODES`, the other lists and the event types are exported from `src/metrics/index.ts`.
- Send one `unchecked` entry per unchecked rule, repeats included.
- In `rules.verdicts`, `rules.findings` and `rules.unchecked`, an absent key means zero.
- `gsd-atlas status` already passes the whole report through, so its JSON now holds `data.report.rules`. The diagnostics report reads named fields only and does not include it.

`MEAS-01` is not marked complete: plan 05-38 also declares it. Nothing here sends a count anywhere.

## Self-Check: PASSED

The four task commits are ancestors of HEAD, and the four test titles named in the acceptance criteria exist and pass.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-23*
