---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "28"
subsystem: rulebook
tags: [rulebook, linter, eslint, typescript-eslint, full-lane, command-runner]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "05-09 linter worker and runLinter, 05-22 rule sets in the judge, 05-24 verdict reasons, 05-25 rule sets in the resident host"
provides:
  - "A required_lint_rule is judged in the full lane: before and after are linted and counted like any other finding"
  - "linterFindings and lintChanges, with the LintPort that the judge takes as JudgeDeps.lint"
  - "createLinterPort, with the typescript-eslint off switch in providers.disabled"
  - "eslintWorkerShape among the built-in shapes of the resident host and the in-process composition"
  - "folders on a required_lint_rule"
affects: [05-31]

actuals:
  tokens: 14800
  tasks: 2
  commits: 4
commits: 4
plan_head_before: 47653035edd27d9b67867799789446392f7b56e4
plan_head_after: 4f9ca1a3f76901d8da6d0ff728cad122d41de97b

tech-stack:
  added: []
  patterns:
    - "The judge starts no process: a linter run goes through a port that only the caller of the full lane gives it"
    - "One linter run for each distinct set of options of one linter rule"

key-files:
  created:
    - src/rulebook/linter/findings.ts
    - src/rulebook/linter/findings.test.ts
    - src/host/linter.ts
    - src/host/linter.test.ts
  modified:
    - src/rulebook/judge.ts
    - src/rulebook/judge.test.ts
    - src/rulebook/authored.ts
    - src/rulebook/index.ts
    - src/rulebook/bundle/concepts.ts
    - src/rulebook/linter/protocol.ts
    - src/rulebook/linter/worker.ts
    - src/host/host.ts
    - src/bin/compose.ts
    - src/bin/compose.test.ts
    - scripts/first-block-e2e.test.ts

key-decisions:
  - "A file that the linter configuration ignores leaves its rule unchecked with linter_config_error, because no reason of the phase contracts fits better"
  - "A full-lane judgement that is given no lint port says full_lane_only, as the fast lane does"
  - "A linter finding carries the rule's own words and citations, and no line number or linter message, so that its fact hash holds when lines move"

requirements-completed: [RULE-08, RULE-05]

coverage:
  - id: D1
    description: "In the full lane a finding that the change adds is a break with the rule's approved way; only named linter rules are reported; every linter failure is a reason"
    requirement: RULE-08
    verification:
      - kind: unit
        ref: "src/rulebook/linter/findings.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "The fast lane never starts the linter and lists the rule as full_lane_only"
    requirement: RULE-08
    verification:
      - kind: unit
        ref: "src/rulebook/judge.test.ts#the fast lane never starts the linter"
        status: pass
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#no edit starts the linter"
        status: pass
    human_judgment: false
  - id: D3
    description: "The linter port: the off switch, a missing linter, a finding with a stand-in and with this repository's ESLint"
    requirement: RULE-08
    verification:
      - kind: integration
        ref: "src/host/linter.test.ts#createLinterPort"
        status: pass
    human_judgment: false
  - id: D4
    description: "The resident host's and the in-process composition's runners start the linter worker by its exact shape only"
    requirement: RULE-08
    verification:
      - kind: integration
        ref: "src/host/linter.test.ts#a Host's own runner starts it by its exact shape and nothing beside it"
        status: pass
      - kind: integration
        ref: "src/bin/compose.test.ts#starts it by its exact shape for either origin, and refuses any other argument"
        status: pass
    human_judgment: false
  - id: D5
    description: "No path from a hook event may start the linter (the plan's prohibition)"
    verification: []
    human_judgment: true
    rationale: "The plan marks it for judgment. The hook's judgement is built without a lint port and one end-to-end test records no start, which does not prove it for every path."

duration: 9min
completed: 2026-12-24
status: complete
---

# Phase 5 Plan 28: The project's linter in the full lane Summary

**A hand-written rule that requires a typescript-eslint rule now breaks a change in the full lane when the change adds a finding, through a host port with an off switch; nothing hands that port to a judgement yet, which plan 05-31 does.**

## Performance

- **Duration:** about 9 min, measured from the end of the first reading
- **Started:** 2026-12-24T00:18:40Z
- **Completed:** 2026-12-24T00:28:00Z
- **Tasks:** 2
- **Files modified:** 17

## Task Commits

1. **Task 1: linter findings in the judge**
   - `b86acb8` (test)
   - `c2a5261` (feat)
2. **Task 2: the linter port and the worker's shape**
   - `7d7f702` (test)
   - `4f9ca1a` (feat)

## Checks

- Both verify commands of the plan, `npm run lint`, `npm run typecheck` and `npm run schema:check` pass.
- `src/rulebook/**`: 343 of 343. `src/host`, `src/host-client`, `src/bin`, `src/command-runner` and `src/lint` together: 1078 of 1078.
- `npm test` was not run, as the executor brief directs.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `required_lint_rule` had no `folders`**
- **Found during:** Task 1
- **Issue:** The plan's behaviour limits a linter rule to its folders, and the rule reader refused the key.
- **Fix:** Added optional `folders` to the check.
- **Files modified:** src/rulebook/bundle/concepts.ts, concepts.test.ts
- **Commit:** c2a5261

**2. [Rule 2 - Correctness] An ignored file counted as checked**
- **Found during:** Task 1
- **Issue:** ESLint returns no result for a file its configuration ignores, which read as a clean file.
- **Fix:** The worker replies `ignored: true`, and the rule is unchecked with `linter_config_error`.
- **Files modified:** src/rulebook/linter/protocol.ts, worker.ts, worker.test.ts
- **Commit:** c2a5261

**3. [Rule 3 - Blocking] Changes in `src/rulebook/authored.ts`**
- **Issue:** The linter findings need `findingOf`, and `concerns` and `applies` had to know a linter rule's file types and folders.
- **Commit:** c2a5261

Tests for the composed runner and for the hook path went into `src/bin/compose.test.ts` and `scripts/first-block-e2e.test.ts`, which are not in the plan's `files_modified`.

**Total deviations:** 3 auto-fixed. No dependency was added.

## TDD Gate Compliance

Both tasks have a `test(05-28)` commit before the `feat(05-28)` commit, and `check tdd-red-evidence` returned `RED_EVIDENCE_OK` for each.

- **Task 1:** target `a linter rule nobody named is not reported`. It ran and failed on the planned assertion against a stub. That test commit does not typecheck by itself, because `JudgeDeps` had no `lint` yet.
- **Task 2:** target `the setting turns it off`. It ran and failed on the reason, `linter_config_error` from the stub instead of `linter_disabled`. The hook-path test `no edit starts the linter` passed from the start; it guards behaviour that already held.

## Notes for Plan 05-31

- Build the port with `createLinterPort({ runner, disabled: config.providers?.disabled ?? [], repoDir })` from `src/host/linter.ts`, and pass it as `lint` to a judgement with `lane: 'full'`. Until then the off switch has no caller.
- The port does not make a second run of one repository wait for the first.
- The ESLint stand-in is inside `src/host/linter.test.ts` and is not exported.
- One unknown linter rule id gives `linter_config_error` for every rule of that run.
- A run has its own reason for all its rules; a parse error on either side leaves the rule unchecked and its findings only advise.
- Only ESLint 10.17.0 has been run for real. The `eslint` package may resolve from a parent folder; only the configuration is confined to the repository, and that is unchanged.
- `.tsx` files are sent to the linter, which reads them itself.

## Issues Encountered

No user document mentions `required_lint_rule` or the `typescript-eslint` entry of `providers.disabled`. That is left for the documentation work of the phase.

## Known Stubs

None.

## Threat Flags

None. The one new process path, the linter worker among the built-in shapes, is T-05-62 and T-05-63 of the plan's threat model.

## User Setup Required

None.

## Self-Check: PASSED

The four created source files are present and `b86acb8`, `c2a5261`, `7d7f702` and `4f9ca1a` are ancestors of HEAD.
