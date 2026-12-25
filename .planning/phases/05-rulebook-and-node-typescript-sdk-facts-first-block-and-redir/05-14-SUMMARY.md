---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: 14
subsystem: api
tags: [guide, verdict, escalation, session-ledger, advice, unchecked]

requires:
  - phase: 05-01
    provides: "the judge port, `Judged`, `JudgedBreak` and the first redirect"
  - phase: 05-04
    provides: "the verdict fields for several breaks, advice, unchecked rules and escalation"
  - phase: 05-05
    provides: "`Ledger.settle` and `Ledger.repeats`"
provides:
  - "`blockVerdict`, `ESCALATE_AFTER`, `VERDICT_MAX_BREAKS`, `ADVICE_MAX`, `ESCALATION_INSTRUCTION`, `report` and `judgementContext` in src/guide/blocks.ts"
  - "`tell` settles redirects per rule and file, and escalates from the third attempt on"
  - "A proceed verdict with advice, unchecked rules, the number of decided rules and a context that names them"
  - "`Judged`, `JudgedBreak`, `Snapshot` and `OpenBreak` exported from src/guide/index.ts"
affects: ["05-19", "05-20", "05-27", "05-31", "05-42", "05-46"]

actuals:
  tokens: 6818
  tasks: 2
  commits: 4

commits: 4
plan_head_before: 73ce2bddb669f17fc3423976e0e2790d36a5ba90
plan_head_after: b071a192fc06dd99b5fc798e7ac128dcd0589986

tech-stack:
  added: []
  patterns:
    - "A block is built by a pure function; the caller reads the repeat counts and writes them with the verdict, with no await between"

key-files:
  created:
    - src/guide/blocks.ts
    - src/guide/blocks.test.ts
  modified:
    - src/guide/tell.ts
    - src/guide/tell.test.ts
    - src/guide/guide.ts
    - src/guide/index.ts

key-decisions:
  - "`target`, `key`, `allow` and `draft` of a judged break are optional, so the host's current port still type-checks"
  - "A break with no `target` is counted on the paths of its event, so the third attempt escalates before the host fills the field"
  - "The `advice` list of a verdict is cut to five, as its context lines are"
  - "The context names every rule the judge lists as unchecked: which rules could have applied is the judge's to say"
  - "An escalation is counted like a redirect, so `tried` grows with each further attempt"

requirements-completed: []

coverage:
  - id: D1
    description: "One verdict holds all new breaks; two redirects per session, rule and file, then escalate, also after a ledger reopen and across subagents; a replay is not counted"
    requirement: GUIDE-08
    verification:
      - kind: unit
        ref: "src/guide/tell.test.ts#the third attempt escalates"
        status: pass
      - kind: unit
        ref: "src/guide/tell.test.ts#a restart does not reset the count"
        status: pass
      - kind: unit
        ref: "src/guide/tell.test.ts#a subagent does not reset the count"
        status: pass
      - kind: unit
        ref: "src/guide/blocks.test.ts#further attempts stay an escalation, however many there are"
        status: pass
    human_judgment: false
  - id: D2
    description: "Whether a change is blocked depends on the change alone, and only an edit or a write is judged"
    requirement: GUIDE-06
    verification:
      - kind: unit
        ref: "src/guide/tell.test.ts#asking first does not change the verdict"
        status: pass
      - kind: unit
        ref: "src/guide/tell.test.ts#a search is never judged"
        status: pass
    human_judgment: false
  - id: D3
    description: "A verdict of any kind lists the rules that could not be checked, apart from breaks; advice is said and not enforced"
    requirement: RULE-06
    verification:
      - kind: unit
        ref: "src/guide/tell.test.ts#rules that could not be checked are listed with their reasons and are no breaks"
        status: pass
      - kind: unit
        ref: "src/guide/tell.test.ts#a block lists the rules that could not be checked too"
        status: pass
      - kind: unit
        ref: "src/guide/tell.test.ts#a rule for the full lane says who judges it"
        status: pass
    human_judgment: false
  - id: D4
    description: "The fixed escalation text of D-19 tells an agent what to do"
    verification:
      - kind: unit
        ref: "src/guide/blocks.test.ts#after two redirects the next verdict is an escalation that says what to do"
        status: pass
    human_judgment: true
    rationale: "A test checks which words are there; whether an agent acts on them needs a reading by a person."

completed: 2026-12-23
status: complete
---

# Phase 5 Plan 14: Every break at once, then a person Summary

**The Guide now tells all new breaks in one verdict, redirects twice per session, rule and file, escalates from the third attempt on, and says which advice it did not enforce and which rules it could not check.**

## Performance

- **Duration:** the start time was not recorded; the first commit is at 21:56Z and the summary at about 22:00Z
- **Tasks:** 2
- **Files modified:** 6

## Accomplishments

- `blockVerdict` puts repeated breaks first, holds at most 50 and counts the rest in `omitted`. All of them are counted in the ledger.
- `tell` reads the repeats and calls `settle` with no await between.
- A proceed verdict carries `advice`, `unchecked`, `checked` and a context of one line per item. While Atlas only advises, a break is advice and nothing is counted.
- `no_rules` is now told only when no rule was checked and none was listed as unchecked.

## Task Commits

1. **Task 1: several breaks and the third attempt**
   - `fec0b44` (test, RED)
   - `cba9c72` (feat, GREEN)
2. **Task 2: what a verdict says when nothing blocks**
   - `f081cae` (test, RED)
   - `b071a19` (feat, GREEN)

## TDD Gate Compliance

Both tasks have a `test` commit before their `feat` commit. No refactor commit was needed.

- **RED, Task 1:** `node --test --test-reporter=tap src/guide/tell.test.ts`, exit 1, target `the third attempt escalates`, `RED_EVIDENCE_OK` (55 tests, 8 failing). The target failed on its assertion that the third verdict is `escalate`. The RED commit holds a stub `blocks.ts`, so that `blocks.test.ts` loads and fails on assertions (9 of 10).
- **RED, Task 2:** same command, target `advice is said and not enforced`, `RED_EVIDENCE_OK` (66 tests, 7 failing). The target failed on its deep-equal assertion: no advice was in the verdict. The cases for a search and for asking first passed already, as they guard behaviour that existed.

## Verification

- `node --test src/guide/blocks.test.ts src/guide/tell.test.ts src/guide/ledger.test.ts`: 95 pass.
- `node --test "src/guide/**/*.test.ts" scripts/first-block-e2e.test.ts`: 179 pass.
- `src/host`, `src/hook-adapters`, the host, parity, hook and docs tests of `scripts/`, `src/lint/boundaries.test.ts`, `src/mcp-shim/mcp.test.ts`, `src/cli/tools.test.ts`: 547 pass.
- `npm run typecheck`, `npm run lint`, `npm run schema:check`: pass.
- `npm test` was not run; the orchestrator runs it after the merge.

## Decisions Made

See `key-decisions` above.

## Deviations from Plan

The plan was carried out as written, with two choices the plan did not spell out:

- The new fields of `JudgedBreak` are optional. Required fields would have needed a change in `src/host/rulebook.ts`, which plan 05-45 was editing.
- A break without `target` falls back to the event's paths for counting.

No file outside `files_modified` was changed except the new `src/guide/blocks.test.ts` and `src/guide/blocks.ts`, which the plan lists.

## Issues Encountered

A user guard refused a plain read of `eslint.config.js` and of indexed source. The agent read them through CodeGraph, the route the guard names.

## User Setup Required

None - no external service configuration required.

## Notes for later plans

- **The host does not pass the new fields yet.** `told` in `src/host/rulebook.ts` gives only `rule`, `approved_way` and `facts`. Until it also gives `target` (the finding's `path`), `key` and `allow`, a real verdict has no `path`, `key` or `escalation.allow_command`. Plan 05-19 edits that file and expects the allow command in the third message, but its text does not name these fields. `draft` comes with `Finding.draft` of plan 05-20.
- **The hook message of an escalation** does not show the instruction or the command until plan 05-19 renders them.
- **Unchecked rules in the context:** the current judge also lists a rule as unchecked for a file it never reads, such as Markdown (`language_not_supported`), so the context names it there. Plan 05-20 gives empty lists for such files; keep it that way.
- **Counting is per rule and file, not per API** (plan 05-05). A third change that breaks the same rule in the same file with another API also escalates.
- **Cut advice** is counted in the context of a proceed verdict only. A block verdict has no field for the number.
- GUIDE-06, GUIDE-08 and RULE-06 are shared with plans that have not finished, so REQUIREMENTS.md is not changed.

## Known Stubs

None.

## Next Phase Readiness

Plan 05-19 can render the block text from these verdicts, and plans 05-27 and 05-46 can import `JudgedBreak`, `Snapshot` and `OpenBreak` from the Guide.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-23*

## Self-Check: PASSED

The two created and four modified files exist, and the four commits are ancestors of HEAD.
