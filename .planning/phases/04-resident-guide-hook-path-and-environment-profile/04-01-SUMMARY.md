---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 01
subsystem: infra
tags: [ci, github-actions, evaluation-retirement, node-test]

requires: []
provides:
  - "No workflow runs a retired gate script or fetches an evaluation corpus"
  - "CI shape tests that fail if a retired gate or a corpus fetch returns (RETIRED_GATE_SCRIPTS)"
  - "Team choices on the gate scripts, corpus tooling, grammar checks, verdict records and hook round trip, for plans 04-16 and 04-21"
affects: [04-16, 04-21, ci, release]

actuals:
  tokens: 5462
  tasks: 3
  commits: 2
commits: 2
plan_head_before: 391bbe4b222a56850ffea10d8eb91141b61356cf
plan_head_after: af50e96ea5f66e303df3ee60e74f62dc4c2b8a59

tech-stack:
  added: []
  patterns: ["Retired CI behavior is guarded by inverted shape tests over every workflow file"]

key-files:
  created: []
  modified:
    - scripts/ci-config.test.ts
    - .github/workflows/ci.yml
    - .github/workflows/release.yml
    - package.json
  deleted:
    - .github/workflows/nightly.yml

key-decisions:
  - "Gate scripts: A = delete, B = keep, C = same-as-A, D = okf-decisions, E = default (D-07 to D-11)"
  - "Required status checks: none-required (D-15), confirmed by a second read"

requirements-completed: [FOUND-01]

coverage:
  - id: D1
    description: "No workflow runs a retired gate script or fetches a corpus; the gates job, nightly.yml and both pre-registration steps are gone"
    requirement: "FOUND-01"
    verification:
      - kind: unit
        ref: "scripts/ci-config.test.ts#no workflow runs a retired gate"
        status: pass
      - kind: unit
        ref: "scripts/ci-config.test.ts#no workflow fetches a corpus"
        status: pass
      - kind: unit
        ref: "scripts/ci-config.test.ts#nightly.yml is gone"
        status: pass
    human_judgment: false
  - id: D2
    description: "package.json has no recall, recall:corpus, size-gate, gates:corpus, gates:freshness or gates:precise script"
    requirement: "FOUND-01"
    verification:
      - kind: other
        ref: "grep -cE '\"(recall|recall:corpus|size-gate|gates:corpus|gates:freshness|gates:precise)\"' package.json prints 0"
        status: pass
    human_judgment: false
  - id: D3
    description: "The team choices and the required-status-check reading are recorded under Team decisions"
    requirement: "FOUND-01"
    verification:
      - kind: other
        ref: "gh api repos/open-gsd/gsd-atlas/rules/branches/main and branches/main --jq .protection.required_status_checks"
        status: pass
    human_judgment: false

duration: 15min
completed: 2026-12-22
status: complete
---

# Phase 4 Plan 01: Retire the registered evaluation from CI Summary

**Every GitHub workflow and package script stopped running the retired evaluation gates, and the CI shape tests now fail if a retired gate or a corpus fetch comes back.**

## Performance

- **Duration:** 15 min
- **Started:** 2026-12-22T23:08:36Z
- **Completed:** 2026-12-22T23:22:40Z
- **Tasks:** 3
- **Files modified:** 5 (one deleted)

## Accomplishments

- ci.yml has exactly the jobs `grammar`, `static` and `test`; nightly.yml is deleted; the static job and the release verify job no longer run the pre-registration step.
- Six package scripts are removed. No file under `scripts/` is deleted or moved (plan 04-21 applies parts A and C).
- The seven required checks keep their job names.

## Task Commits

1. **Task 1 (RED): inverted CI shape tests** - `126c40d` (test)
2. **Task 1 (GREEN): workflows and package scripts** - `af50e96` (ci)
3. **Task 2: record the team decision** - no commit of its own (recorded below)
4. **Task 3: read the required status checks** - no commit of its own (recorded below)

## TDD record

- **RED:** `node --test --test-reporter=tap scripts/ci-config.test.ts`, exit 1, 58 tests, 52 passed, 6 failed. Target `no workflow runs a retired gate` failed with `ci.yml line 39 runs the retired scripts/eval/verify-prereg.ts`. `check tdd-red-evidence` returned `RED_EVIDENCE_OK` (`target_test_failed`). Semantic assessment: the target ran and failed on the planned assertion.
- **GREEN:** the same file passed 49 of 49 (the gate job and nightly tests are removed).
- The GREEN commit uses the type `ci`, as the plan's commit message says, so a gate that looks only for `feat(04-01)` or `fix(04-01)` will not count it.

## Verification

| Command | Result |
|---------|--------|
| `node --test scripts/ci-config.test.ts` | pass, 49 of 49 |
| `npm test`, first run (before the GREEN commit, same content) | exit 1: 5188 tests, 5182 passed, 3 failed, 3 skipped |
| the three failing files, run once more | pass: `adr-e2e` 11 of 11, `eval/claude-session` 52 of 52, `parity` 12 of 12 |
| tracer gate: `node --test scripts/ci-config.test.ts && npm test` on `af50e96` | exit 0: 5188 tests, 5185 passed, 0 failed, 3 skipped |
| `npm run lint && npm run typecheck && npm run schema:check` | exit 0 |
| Task 1 acceptance greps (ci.yml, release.yml, package.json counts; nightly.yml absent) | all as expected |
| Task 2 decision count in 04-CONTEXT.md | 5 |

The three first-run failures came under a load average near 60:

- `scripts/adr-e2e.test.ts` (CLI and MCP same JSON): one surface carried `"degraded":["reconciling"]` and the other did not.
- `scripts/parity.test.ts` (budget cursor): the CLI line and the MCP result text differed.
- `scripts/eval/claude-session.test.ts` (kill within 2 seconds): the init event was not kept.

## Team decisions

### Gate scripts (FOUND-01)

The team's reply, verbatim, as recorded in 04-CONTEXT.md: "ok on the decision points." Every recommended pick stands:

- **D-07:** Delete the retired eval scripts and their tests; git history keeps them. `A = delete`
- **D-08:** Keep both grammar checks in CI; they are not part of the old eval. `B = keep`
- **D-09:** Delete the corpus tooling too, except files a remaining test reads. `C = same-as-A`
- **D-10:** Record each verdict on alpha code as a draft OKF decision in `okf/decisions/`. `D = okf-decisions`
- **D-11:** Report hook speed as first call (cold) versus later calls (warm), never as a pass/fail gate. `E = default`

Resolved values: A = delete, B = keep, C = same-as-A, D = okf-decisions, E = default.

### Required status checks (FOUND-01)

`none-required` (D-15).

Second read on 2026-12-22, read-only, not refused. The ruleset on `main` requires: "Static checks", "Test (ubuntu-latest, Node 24.16.0)", "Test (ubuntu-latest, Node 26)", "Test (macos-latest, Node 24.16.0)", "Test (macos-latest, Node 26)", "Grammar rebuild (ubuntu-latest)", "Grammar rebuild (macos-latest)". Classic branch protection lists none (`enforcement_level: off`). No required check starts with "Gates (" or names the nightly strict job. No setting was changed.

## Decisions Made

None beyond the team decisions above.

## Deviations from Plan

None in what was built. Two notes on how it was checked:

- The first full `npm test` run did not exit 0 (see Verification); the run on the committed tree did.
- In `scripts/ci-config.test.ts`, the spawn-trace test lost its freshness-gate assertion and was retitled, and the helpers `maxMsOf` and `namedStep` were removed with the tests that used them.

## Issues Encountered

A local hook blocks shell reads of indexed source files, so the agent built a CodeGraph index in the worktree and read through it.

## Known Stubs

None.

## Work for later plans (left alone)

- `docs/how-to/run-the-measured-gates-locally.md` still tells the reader to run the removed npm scripts and describes nightly.yml. No plan in this phase names the page; plan 04-21 is the natural place.
- The `Install ripgrep` step in the ci.yml test job exists for `scripts/corpus-survey/survey.test.ts`, which plan 04-21 lists for deletion. Plan 04-21 does not mention the step.
- The CLI and MCP agreement tests can fail on a loaded machine when only one surface reports `reconciling`.
- FOUND-01 is shared with plan 04-21, so `requirements ready-ids` reports it blocked and REQUIREMENTS.md is unchanged.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

Plans 04-16 and 04-21 can read the team's choices above. Plan 04-16's CI step goes into the `test` job as it now stands.

---
*Phase: 04-resident-guide-hook-path-and-environment-profile*
*Completed: 2026-12-22*

## Self-Check: PASSED

The four modified files and this summary exist, nightly.yml is absent, and commits 126c40d and af50e96 are ancestors of HEAD.
