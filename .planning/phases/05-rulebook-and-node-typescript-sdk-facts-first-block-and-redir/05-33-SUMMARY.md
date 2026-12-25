---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "33"
subsystem: rulebook
tags: [rulebook, approval, okf, diff-check, ci]

requires:
  - phase: 05 (plan 08)
    provides: conceptHash and approvalOf
  - phase: 05 (plan 16)
    provides: the bundle loader, which says what counts as a rule
  - phase: 05 (plan 29)
    provides: the protected types and paths, and the committed profile staying in force
  - phase: 05 (plan 31)
    provides: runCheck and its `approvals` field
provides:
  - "approvalFindings: the rule atlas/unreviewed-approval and the approval notes over the texts before and after"
  - "A staged or base check lists every approval a change gives, lacks or takes away, and fails on a missing or outdated one"
  - "rules allow and rules lower refuse atlas/unreviewed-approval"
affects: [05-32, 05-35, check in CI, commit hook]

actuals:
  tokens: 15400
  tasks: 2
  commits: 4
commits: 4
plan_head_before: f03ef0c33075a43b704ac1444b4a9fb6788f21ab
plan_head_after: 4565cb03f6fcad2f805f75db8085f849e2c32cdd

tech-stack:
  added: []
  patterns:
    - "What counts as a rule on each side of a diff is what loadBundle says, so the check and the host agree"

key-files:
  created:
    - src/rulebook/approvals.ts
    - src/rulebook/approvals.test.ts
  modified:
    - src/rulebook/index.ts
    - src/host/check.ts
    - src/host/check.test.ts
    - src/rulebook/apply.ts
    - src/rulebook/apply.test.ts

key-decisions:
  - "A new verification counts only if it is dated at or after the content and later than every earlier one, as the version in force is chosen"
  - "A rule or checklist that no longer loads is taken away, whether it was deleted, retyped, moved or made unreadable"
  - "A plain check of the working tree asks for no approval; staged and base checks do"
  - "Approval findings lead the verdict; with no confirmed profile they are advice"

requirements-completed: [RULE-14, RULE-11]

coverage:
  - id: D1
    description: "Every state of an approval note over a diff, moves, removals, unreadable files and drafts"
    requirement: RULE-14
    verification:
      - kind: unit
        ref: "src/rulebook/approvals.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "Committed edits, deletions, retypes and moves of rules, exceptions, lowered rules, checklists and the profile are found against a base"
    requirement: RULE-14
    verification:
      - kind: integration
        ref: "src/host/check.test.ts#every change of a protected file that was committed is found against the base"
        status: pass
      - kind: integration
        ref: "src/host/check.test.ts#a rule changed without approval fails the check"
        status: pass
    human_judgment: false
  - id: D3
    description: "A lifecycle or verification line alone keeps the approval"
    requirement: RULE-11
    verification:
      - kind: unit
        ref: "src/rulebook/approvals.test.ts#lifecycle lines alone need none"
        status: pass
    human_judgment: false
  - id: D4
    description: "No message says or suggests that an approval proves who typed an id"
    verification:
      - kind: unit
        ref: "src/rulebook/approvals.test.ts#the way of a break names the command, and no message claims to know who typed an id"
        status: pass
    human_judgment: true
    rationale: "The plan marks this prohibition for judgment: the test looks for a few wordings only"

duration: 9min
completed: 2026-12-24
status: complete
---

# Phase 5 Plan 33: Approvals in the check of a diff Summary

**A staged or base check now fails when a rule, exception, lowered rule, checklist or the profile changed without a new approval, or an approved rule was taken away, and lists every approval in the change.**

## Performance

- **Duration:** about 9 min
- **Started:** 2026-12-24T01:31:11Z
- **Completed:** 2026-12-24T01:39:55Z
- **Tasks:** 2
- **Files:** 2 created, 5 changed

## Task Commits

1. **Task 1: Approval findings over a diff** - `75582e3` (test), `1e4b9c6` (feat)
2. **Task 2: In the check** - `12f70dc` (test), `4565cb0` (feat)

## TDD Gate Compliance

Each task has a `test(05-33)` commit before its `feat(05-33)` commit, and `check tdd-red-evidence` returned `RED_EVIDENCE_OK` for both. Task 1: `an approved rule cannot just be deleted` failed on its assertion, 10 of 12 failing against a stub. Task 2: `a new exception is listed with who allowed it` failed on its assertion, 8 of 41 failing.

## Verification

- Both plan verify commands pass; `npm run typecheck`, `npm run lint` and `npm run schema:check` pass.
- `src/host`, `src/rulebook`, `src/lint`, `src/guide`, and the docs-reference, sdk-content, rules, protected-files, verdict-parity and first-block scripts: 1276 of 1276.
- `npm test` was not run; the orchestrator runs it.

## Deviations from Plan

**1. [Rule 2 - Missing critical] `rules allow` and `rules lower` accepted `atlas/unreviewed-approval`**
- **Issue:** the findings take no exception and no lowered rule, so a person's approval of either would have had no effect.
- **Fix:** refused as `protected_rule`; the existing test covers both rules.
- **Files outside the plan's list:** `src/rulebook/apply.ts`, `src/rulebook/apply.test.ts`
- **Commit:** `1e4b9c6`

**2. Shape of `approvalFindings`.** It is async, because it asks `loadBundle` which files count. It also returns `concerned`, which decides whether the rule counts as checked. It is given the unchanged OKF files too (before equal to after), so that a new file which takes the name of an approved rule is held to that rule.

**3. One existing expectation changed.** In `the rules in force are those of the approved versions`, the branch that drops an approval now also gets the approval break.

## For later plans

- **05-32:** `ApprovalNote` kept its shape. `by` is on one line; `path` is raw repository text, so strip control characters before printing it.
- A check verdict rendered as hook block text would offer an exception for `atlas/unreviewed-approval`: `takesException` in `src/hook-adapters/block-text.ts` leaves out only `atlas/protected-files` and shared rules.

## Known limits

1. `gsd-atlas rules approve` cannot sign a deprecated file, and says nothing is pending for a committed edit under an approval written by hand. In both cases a person adds the `verified` entry by hand; the break says so.
2. A staged check compares with HEAD. Merging a branch that deprecated and later removed a rule, into one that still holds the stable rule, breaks at commit time although the check against the base passes.
3. A profile edited with a matching hash and the old verification still reads as confirmed, so the code of that branch is judged under its values. The check fails on the profile all the same.
4. A check of the working tree alone lists no approvals.

## Issues Encountered

None.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model (T-05-74, T-05-75).

## Self-Check: PASSED

- Found: `src/rulebook/approvals.ts`, `src/rulebook/approvals.test.ts`.
- Found in HEAD: `75582e3`, `1e4b9c6`, `12f70dc`, `4565cb0`.
