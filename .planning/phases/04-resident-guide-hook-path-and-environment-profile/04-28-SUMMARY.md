---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 28
subsystem: rulebook
tags: [environment-profile, drift, status, gap-closure, full-suite]

requires:
  - phase: 04-24
    provides: the outage lines of status, part of the gap set checked here
  - phase: 04-27
    provides: docs/reference/cli.md and the registered Node path, part of the gap set checked here
  - phase: 04-29
    provides: the held-connection cases, part of the gap set checked here
provides:
  - "ProfileValueName and sourceValues(evidence) in src/rulebook/profile/concept.ts"
  - "a changed profile status only when a value read from the files moved away from the confirmed one"
  - "typescript_declared and types_node_declared in the difference and in difference_from_confirmed"
  - "one full local check over plans 04-24 to 04-29"
affects: [phase-04-verification, PROF-07]

actuals:
  tokens: 7062
  tasks: 3
  commits: 4
commits: 4
plan_head_before: a8cf3a7fcb4203072f2bc5f45b34a4d4f994368f
plan_head_after: 2341f001304d6879de5a4ff5dfdfffa41f9a923f

tech-stack:
  added: []
  patterns:
    - "A stored confirmation is compared by the values its stored evidence gives and the values the files give now, not by file hashes"

key-files:
  created: []
  modified:
    - src/rulebook/profile/status.ts
    - src/rulebook/profile/concept.ts
    - src/rulebook/profile/propose.ts
    - src/rulebook/profile/drift.test.ts
    - src/host/status-guide.test.ts
    - src/query/status.ts
    - src/query/status.test.ts
    - src/query/types.ts
    - src/cli/profile.ts
    - docs/reference/cli.md

key-decisions:
  - "A profile is changed only when a value read from the files moved since confirmation and differs from the confirmed one (D-27)"
  - "The target and the lib list are compared as written, so a respelling in another letter case or order counts as a change"

requirements-completed: [PROF-07]

coverage:
  - id: D1
    description: "An edit that changes no profile value leaves a confirmed profile confirmed, also over edited values and for a concept from an earlier build"
    requirement: "PROF-07"
    verification:
      - kind: unit
        ref: "src/rulebook/profile/drift.test.ts#a new description in package.json leaves the profile confirmed"
        status: pass
      - kind: unit
        ref: "src/rulebook/profile/drift.test.ts#a profile confirmed by an earlier build needs no new confirmation"
        status: pass
    human_judgment: false
  - id: D2
    description: "A change to a value or to a declared range gives changed with a difference that is not empty; no person can set the ranges"
    requirement: "PROF-07"
    verification:
      - kind: unit
        ref: "src/rulebook/profile/drift.test.ts#a new declared range is a change on its own"
        status: pass
      - kind: unit
        ref: "src/rulebook/profile/drift.test.ts#a new engines floor over an edited value is a change from what the person confirmed"
        status: pass
      - kind: unit
        ref: "src/rulebook/profile/drift.test.ts#the declared ranges are not for a person to set"
        status: pass
    human_judgment: false
  - id: D3
    description: "status, the profile command and the CLI reference say that a value changed, not a file"
    requirement: "PROF-07"
    verification:
      - kind: integration
        ref: "src/host/status-guide.test.ts#an unrelated edit leaves the profile confirmed, and a new .nvmrc line is shown as a change (D-27)"
        status: pass
      - kind: integration
        ref: "scripts/docs-reference.test.ts"
        status: pass
    human_judgment: true
    rationale: "The tests do not check the new wording. A reader has to judge whether it is clear and complete."
  - id: D4
    description: "Lint, type check, schema check and the full suite pass over the six gap plans"
    verification:
      - kind: other
        ref: "npm run lint && npm run typecheck && npm run schema:check && npm test, at 2341f00"
        status: pass
    human_judgment: false

duration: 6min
completed: 2026-12-23
status: complete
---

# Phase 4 Plan 28: Only a differing profile value makes a confirmed profile changed Summary

**An edit such as a new `description` in `package.json` no longer marks a confirmed profile as changed, a new declared `typescript` or `@types/node` range now shows by name, and the six gap plans pass every local check together.**

## Performance

- **Duration:** about 6 min
- **Started:** 2026-12-23T14:04:34Z
- **Completed:** 2026-12-23
- **Tasks:** 3
- **Files modified:** 10

## Task Commits

1. **Task 1 (tracer)**: `ba42c6d` (test), `77ca549` (fix)
2. **Task 2**: `ffbab09` (test), `2341f00` (fix)
3. **Task 3**: no commit, because the checks found nothing to correct

The tracer's verify is automated only. It was run again after `77ca549` and passed (62 of 62, type check exit 0), so no checkpoint was raised.

## Verification

- Task 1 command: 62 of 62 passed; `npm run typecheck` exit 0.
- Task 2 command: 83 of 83 passed; `npm run typecheck` exit 0. `grep -c 'has changed; the confirmed profile applies' docs/reference/cli.md`: 0.
- Task 3, on `2341f00`: `npm run lint`, `npm run typecheck` and `npm run schema:check` exit 0. `npm test`, run once with a temporary `HOME` and XDG directories, exit 0: 5611 tests, 5608 passed, 0 failed, 3 skipped.
- `git diff --stat 0887a4d -- eslint.config.js package.json package-lock.json`: empty.
- `git diff 0887a4d -- src/rulebook/profile/types.ts src/rulebook/profile/confirm.ts`: empty.
- `npx eslint` on the changed files under `src/`: exit 0.
- Each of D-20, D-21, D-26 and D-27 has a test that failed before its fix. For D-27 the run was made here, and `src/rulebook/profile` at the base of this plan is the same as at `0887a4d`. For the other three this rests on the RED records in the summaries of plans 04-24, 04-26 and 04-27; they were not run again against `0887a4d`.

## TDD Gate Compliance

`ba42c6d` comes before `77ca549`. RED was classified `RED_EVIDENCE_OK`: 21 cases ran and 8 failed on their assertions (the status was `changed` where `confirmed` was planned, and the difference for a declared range was empty).

The cases in `ffbab09` passed at once, because the comparison from Task 1 already satisfies them, as the plan expected. The wording change in `2341f00` had no failing test of its own.

## Decisions Made

See `key-decisions`.

## Deviations from Plan

None in behaviour. The existing assertions that changed are the two the plan names: the case for a file that changed without changing a field is now the `.nvmrc` comment case that expects `confirmed`, and the check of the removed wording in `src/query/status.test.ts` is gone.

## Issues Encountered

The repository's read guard refused direct reads of indexed source and no Memtrace tool was available in this session, so the agent built a CodeGraph index in the worktree and read through it, the route the guard names.

## Found, not changed

- `docs/reference/cli.md` line 12 was reported by plan 04-26 as still saying that the command starts no background service. This plan did not touch it.

## Known Stubs

None.

## User Setup Required

None. A profile confirmed earlier needs no new confirmation.

## Self-Check: PASSED

The four task commits are ancestors of HEAD and the ten files are in their diff.
