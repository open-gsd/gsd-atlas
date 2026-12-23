---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: 04
subsystem: api
tags: [zod, json-schema, verdict, guide-events, additive-schema]

requires:
  - phase: 03
    provides: the published verdict and event schemas, the Guide tool table and the host-client seam
provides:
  - "Verdict: several breaks (`more_breaks`, `omitted`), `advice`, `unchecked`, `checked`, `elsewhere`, `draft_path`, `already_written`, `escalation`, and fuller rule and citation fields"
  - "`verdictBreakSchema`, `VerdictBreak`, `UNCHECKED_REASONS` and `UncheckedReason` from src/guide/index.ts"
  - "Events: `changes` (`fileChangeSchema`, `FileChangeInput`), also exported through src/host-client"
  - "Questions: `base` and `include_older`"
affects: [05 judge, 05 hook adapters, 05 check, block message, escalation, exceptions]

actuals:
  tokens: 14985
  tasks: 2
  commits: 4

tech-stack:
  added: []
  patterns:
    - "A date in a published schema is a pattern, not a `format`, so a strict validator compiles it without a format plugin"
    - "A copy of an earlier published schema, kept in a test, proves that a change is additive"

key-files:
  created: []
  modified:
    - src/guide/verdict.ts
    - src/guide/verdict.test.ts
    - src/guide/schema.ts
    - src/guide/schema.test.ts
    - src/guide/index.ts
    - src/host-client/index.ts
    - schemas/gsd-atlas-verdict.schema.json
    - schemas/gsd-atlas-guide.schema.json

key-decisions:
  - "`citation.read_at` is checked with Zod's date pattern instead of `z.iso.date()`: the latter publishes `format: date`, which a strict ajv without a format plugin refuses to compile"
  - "`unchecked[].reason` is published as open text, like `degraded`; `rule.status`, `rule.enforced_as` and `escalation.because` are closed lists"
  - "`omitted`, `checked` and `tried` are whole numbers of zero or more"

requirements-completed: []

coverage:
  - id: D1
    description: "One verdict holds every new break, the unchecked rules, advice and fuller rule and citation fields; old stored verdicts and readers of the earlier schema still work"
    requirement: RULE-03
    verification:
      - kind: unit
        ref: "src/guide/verdict.test.ts"
        status: pass
      - kind: other
        ref: "npm run schema:check"
        status: pass
    human_judgment: false
  - id: D2
    description: "A verdict of every kind lists unchecked rules apart from breaks, each with a reason"
    requirement: RULE-06
    verification:
      - kind: unit
        ref: "src/guide/verdict.test.ts#lists every reason a rule could not be checked, and takes one from a later release"
        status: pass
    human_judgment: false
  - id: D3
    description: "An event describes edits and patches, and a question names a base commit"
    requirement: GUIDE-05
    verification:
      - kind: unit
        ref: "src/guide/schema.test.ts#file changes in an event"
        status: pass
    human_judgment: false

duration: 5min
completed: 2026-12-23
status: complete
commits: 4
plan_head_before: d87b397db1d77c4cc9b50b1e590fdf5a90a5970e
plan_head_after: 8e468835a9d320f2d6799a6a1ab1424bba2983e3
---

# Phase 5 Plan 04: Longer verdict and edit events Summary

**The published verdict and event schemas now carry several breaks, unchecked rules, fuller citations, file edits and patches, all as optional fields under the same ids and version.**

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-23T21:36:13Z
- **Completed:** 2026-12-23T21:41:00Z
- **Tasks:** 2
- **Files modified:** 8

## Accomplishments

- A verdict keeps `rule`, `approved_way` and `facts` for the first break and lists the others in `more_breaks`, each with the same required rule, way and fact.
- A test holds a copy of the schema from before this plan and validates new verdicts of all three kinds with it. The copy was compared once with the file at the base commit and was equal.
- A tell event says what an edit or a patch does to each file; `ask` takes `base` and `include_older`.

## Task Commits

1. **Task 1: several breaks, unchecked rules and fuller citations**
   - `1ea250b` (test, RED)
   - `17a4d57` (feat, GREEN)
2. **Task 2: edit and patch events, base for check**
   - `384db06` (test, RED)
   - `8e46883` (feat, GREEN)

## TDD Gate Compliance

Both tasks have a `test` commit before their `feat` commit. No refactor commit was needed.

- **RED, Task 1:** `check tdd-red-evidence` returned `RED_EVIDENCE_OK` for "breaks keep the order they were given" (22 tests, 11 failing). The target ran and failed on its deep-equal assertion, because the parse dropped the fields the schema did not have.
- **RED, Task 2:** `RED_EVIDENCE_OK` for "parses what each change says and gives it back unchanged" (18 tests, 4 failing). The target ran and failed because the strict event object refused the key `changes`.
- The GREEN commit of Task 1 also rewrote one assertion of a new test (the absent rule fields) in a plainer form.

## Verification

- `node --test src/guide/verdict.test.ts src/guide/ledger.test.ts src/hook-adapters/claude-code.test.ts`: 49 of 49 pass.
- `node --test "src/guide/**/*.test.ts" src/mcp-shim/mcp.test.ts src/cli/tools.test.ts`: 174 of 174 pass.
- `node --test scripts/docs-reference.test.ts src/host/guide.test.ts`: 47 of 47 pass (run because the MCP tool arguments grew).
- `npm run schema:check`, `npm run typecheck`, `npm run lint`: pass.
- The full suite was not run; the orchestrator runs it after the wave is merged.

## Decisions Made

See `key-decisions` above.

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None.

## Threat Flags

| Flag | File | Description |
|------|------|-------------|
| threat_flag: argument_injection | src/guide/schema.ts | `ask.base` is caller text that a later plan hands to git. The schema only requires it to be non-empty, so the reader must resolve it as a revision that cannot be taken for an option. |

## Notes for later plans

- `citation.read_at` accepts `YYYY-MM-DD` only. A full timestamp, such as an SDK record's read time may be, is refused and must be cut to the date.
- A `move` without `to`, `edits` or `hunks` on a `delete` or `write`, and an edit with both `edits` and `hunks` all parse. The host refuses what it cannot apply (plan 05-15).
- `VerdictBreak`, `UNCHECKED_REASONS` and `UncheckedReason` are exported by src/guide only, not by src/host-client. An adapter that needs them by name adds them to the seam.
- The CLI `ask` command has no flag for `base` or `include_older` yet. The `atlas_check` tool accepts both, and still answers `not_built`.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

The judge, the hook adapters and the check can build on these fields. RULE-03, RULE-06 and GUIDE-05 stay open: other plans of the phase declare them too.

## Self-Check: PASSED

The modified files exist and the four commits are ancestors of HEAD.
