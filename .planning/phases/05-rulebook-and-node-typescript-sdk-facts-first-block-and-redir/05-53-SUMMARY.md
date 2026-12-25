---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "53"
subsystem: host
tags: [diff-check, stop, escalation, unchecked, deprecated-api, shared-rules, gap-closure]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "the diff check after a command and at Stop, and the rules' unchecked reasons"
provides:
  - "A finding is counted after a command and at Stop when the facts it rests on were there"
  - "A rule file or shared folder that cannot be read ends no break and makes none new"
affects: [verification of phase 5]

actuals:
  tokens: 4896
  tasks: 2
  commits: 4
commits: 4
plan_head_before: ec55bbc67bd3ad60724ddc18f4960af37f3e3906
plan_head_after: b6a3cdace9f37bf5cb814497c1548d931b1cb9ae

tech-stack:
  added: []
  patterns:
    - "`FileFindings.decides` answers per rule, key and missing reasons, about no file"

key-files:
  created: []
  modified:
    - src/host/diff-check.ts
    - src/host/diff-check.test.ts
    - src/host/rulebook.ts
    - src/host/guide.test.ts

key-decisions:
  - "`compare` asks one `decides` for all files of a command, after every text is read, since a deleted file brings none"
  - "The bundles unread before a command are taken from the whole record, so that a use that moves to another file is not new"
  - "`known` takes the `decides` function itself, which may be absent"

requirements-completed: [GUIDE-09, GUIDE-08, RULE-06, RULE-01]

coverage:
  - id: D1
    description: "A deprecated Node API written by a command is told, held at Stop and escalated without TypeScript in the repository"
    requirement: RULE-06
    verification:
      - kind: integration
        ref: "src/host/guide.test.ts#a deprecated Node API is told after a command and holds Stop where no TypeScript is installed"
        status: pass
    human_judgment: false
  - id: D2
    description: "A key of Node's data is counted and a key only a mark could decide is not, under one rule id"
    requirement: GUIDE-09
    verification:
      - kind: unit
        ref: "src/host/diff-check.test.ts#a rule with one source of facts missing is counted for what the other one decides"
        status: pass
    human_judgment: false
  - id: D3
    description: "A use that moves while a source of facts is missing is not new"
    requirement: GUIDE-09
    verification:
      - kind: unit
        ref: "src/host/diff-check.test.ts#a use that moves while a source of facts is missing is not new"
        status: pass
    human_judgment: false
  - id: D4
    description: "A break of a bundle that cannot be read is neither resolved nor new"
    requirement: GUIDE-09
    verification:
      - kind: unit
        ref: "src/host/diff-check.test.ts#a break of a bundle that cannot be read is neither gone nor new"
        status: pass
    human_judgment: false

duration: 9min
completed: 2026-12-24
status: complete
---

# Phase 5 Plan 53: Counting per source of facts Summary

**After a shell command and at Stop, a finding is left out only when its own facts were missing, and a rule file or shared folder that cannot be read no longer resolves an open break.**

## Performance

- **Duration:** about 9 minutes, from the worktree setup
- **Started:** 2026-12-24T13:13:44Z
- **Completed:** 2026-12-24T13:22:10Z
- **Tasks:** 2 of 2
- **Files modified:** 4, the ones the plan names

## Task Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 | 6318474 | test(05-53): show findings dropped when another source of facts is missing |
| 1 | fd3f8bf | fix(05-53): count a finding whose own facts were there |
| 2 | fd240db | test(05-53): show a break ended by a rule file that cannot be read |
| 2 | b6a3cda | fix(05-53): a rule file that cannot be read ends no break |

## Accomplishments

- `findingsOf` returns `decides`. Without TypeScript, `atlas/deprecated-api` still counts the keys that Node's data documents, so such a use written by a command is told, held and escalated.
- A told break with no finding left goes to the unread ones when its bundle is unread. A bundle that was unread before a command and is read after it adds no new break.

## TDD Gate Compliance

Each task has a RED commit before its GREEN commit. All three target tests were classified `RED_EVIDENCE_OK`, and each failed on the planned assertion.

- `a rule with one source of facts missing ...`: no break where the module key's break was expected.
- `a deprecated Node API is told after a command ...`: `proceed` after the command where `redirect` was expected.
- `a break of a bundle that cannot be read ...`: unread 0 and resolved 1 at Stop where unread 1 and resolved 0 were expected.

`a use that moves while a source of facts is missing is not new` passed before the change, because the whole rule was then left out. It guards the change and is not RED evidence. No refactor commit was needed.

## Verification

- Task 1 verify: 98 of 98 tests, lint, typecheck and schema check pass.
- Task 2 verify: 93 of 93 tests, lint, typecheck and schema check pass.
- `src/host/**`, `src/query/fixtures.test.ts`, `src/lint/boundaries.test.ts` and the two end-to-end scripts: 762 of 762 pass.
- What a verdict lists as `unchecked` is built as before.
- `npm test` was not run. The orchestrator runs it after the merge.
- This plan changes no row or key, so the document tools were not run.

## Deviations from Plan

**1. [Rule 1 - Bug] One `decides` serves every file of a command**
- **Found during:** Task 1
- **Issue:** Asked file by file, a deleted file has no `decides`, so what it held before would be left out while the file it moved to counted it. A move would be told as a new break (D-02).
- **Fix:** `compare` keeps the first `decides` of any look and filters after all texts are read. A test holds a move out of a clean file and out of a changed one. **Committed in:** `fd3f8bf`

**2. [Rule 1 - Bug] "Unread before" is read from the whole record**
- **Found during:** Task 2
- **Issue:** Read per file, a use that moved into a new file would be told once the bundle could be read again, since a new file has no look before.
- **Fix:** The bundles unread before are those of any file in the record. The Task 2 case also covers the move. **Committed in:** `b6a3cda`

**Total deviations:** 2. No file outside `files_modified` changed. No dependency was added.

## Issues Encountered

The user's read guard refused one Bash command that would have copied `src/host/diff-check.ts` for an optional mutation check. Nothing in it ran, and the mutation check was not done another way.

## For later plans and the verifier

- While a bundle is unread before a command and read after it, a new use of that bundle written by that command is not told either. This is the side that does not block.
- An open break of an unread bundle holds nobody at Stop. It stays listed as unread and unchecked.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-24*

## Self-Check: PASSED

The four changed files and the four commits exist.
