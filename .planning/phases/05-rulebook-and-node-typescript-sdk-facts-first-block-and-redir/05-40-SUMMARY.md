---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "40"
subsystem: infra
tags: [ci, github-actions, check, pull-request]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "05-32 gsd-atlas check and its exit codes, 05-33 approvals in the check of a diff"
provides:
  - "Job atlas-check in .github/workflows/ci.yml: gsd-atlas check --base on every pull request, not a required check"
  - "Assertions on the job in scripts/ci-config.test.ts"
affects: [ci, check]

actuals:
  tokens: 1311
  tasks: 1
  commits: 2
commits: 2
plan_head_before: 9242d80e2760fae8c6e3bf935dfb7764b0437a87
plan_head_after: 8b45c1ca35382ff890bd64e2df48306fe45c28d9

tech-stack:
  added: []
  patterns:
    - "A value of the pull request reaches a run step through env only"

key-files:
  created: []
  modified:
    - .github/workflows/ci.yml
    - scripts/ci-config.test.ts

key-decisions:
  - "The job is exactly npm ci, build and check, so the command's exit code is the job's result"
  - "The test allows the job only actions that the static job already uses, at the same pins"

requirements-completed: [GUIDE-13]

coverage:
  - id: D1
    description: "The atlas-check job runs on pull requests only, with full history, reads only, takes the base commit through an environment variable and is needed by no job"
    requirement: "GUIDE-13"
    verification:
      - kind: unit
        ref: "scripts/ci-config.test.ts#ci.yml: the atlas check runs on pull requests, reads only and is needed by no job"
        status: pass
    human_judgment: false
  - id: D2
    description: "With no confirmed profile the job's command passes in this repository and its first line says that nothing is enforced; documentation alone passes without Node's data"
    requirement: "GUIDE-13"
    verification:
      - kind: e2e
        ref: "scripts/check-e2e.test.ts#a change of documentation alone passes in CI and in the commit hook"
        status: pass
      - kind: manual_procedural
        ref: "node dist/bin/gsd-atlas.js check --base HEAD~1 with a scratch HOME: exit 0"
        status: pass
    human_judgment: false
  - id: D3
    description: "The job runs on GitHub for a pull request"
    requirement: "GUIDE-13"
    verification: []
    human_judgment: true
    rationale: "Nothing was pushed, so the job has not run on GitHub; only a pull request shows it"
  - id: D4
    description: "The job is not a required check"
    verification: []
    human_judgment: true
    rationale: "The plan marks this prohibition for judgment; which checks are required is a repository setting, which this plan did not change or read"

duration: 4min
completed: 2026-12-24
status: complete
---

# Phase 05 Plan 40: gsd-atlas checks its own pull requests Summary

**Every pull request of gsd-atlas now gets an `Atlas check` job that runs `gsd-atlas check --base <base commit>`, read-only, and that no other job waits for. The job has not run on GitHub yet.**

## Performance

- **Duration:** about 4 minutes
- **Tasks:** 1
- **Files:** 2 changed

## Task Commits

| Task | Commit | Subject |
| ---- | ------ | ------- |
| 1 RED | 19745e4 | test(05-40): add failing assertions for the atlas-check job |
| 1 GREEN | 8b45c1c | ci(05-40): gsd-atlas checks its own pull requests |

## TDD Gate Compliance

`check tdd-red-evidence` gave `RED_EVIDENCE_OK`. Semantic assessment: the target `ci.yml: the atlas check runs on pull requests, reads only and is needed by no job` ran and failed on its first planned assertion, the missing job. The GREEN commit has the type `ci`, as the plan's action says, and not `feat`, so a search for a `feat` or `fix` commit of 05-40 finds none.

## Verification

- `node --test scripts/ci-config.test.ts scripts/check-e2e.test.ts`: 61 of 61.
- `npm run build`, then `check --base HEAD~1` with a scratch HOME: exit 0, first line "Nothing is enforced until a person confirms the environment profile ...". The host that this run started was stopped.
- The same command in a temporary clone checked out as a detached merge of the branch into its base: exit 0, same report.
- `src/fact-store/location.test.ts` 26 of 26; `npm run lint`, `npm run typecheck`, `npm run schema:check` pass. `ci.yml` parses as YAML.
- `npm test` was not run; the orchestrator runs it.

## Deviations from Plan

**1. [Rule 3 - Blocking] The local run used a scratch HOME with a set hook port.** The plan's command throws away the path of its HOME, so the host it starts could not be stopped, and it would take the default hook port, which belongs to the person's own host. The command was otherwise the same.

The existing assertion on the list of jobs now includes `atlas-check`. No file outside the plan's list changed.

## For later plans

- The report of this repository today: nothing enforced, and `atlas/api-availability`, `atlas/deprecated-api` and `atlas/experimental-api` not checked for lack of Node's data.
- Once a person confirms the profile, `check` waits for Node's data before it judges, so a fresh runner downloads it inside the job. If that fails and rules apply, the job ends with 5.
- The job compares with `github.event.pull_request.base.sha`, as planned. If that commit is older than the base GitHub merged into the checkout, changes of the base branch since then are judged too. The agent did not test this on GitHub. Comparing with the first parent of the merge commit would avoid it.

- GUIDE-13 is shared with a plan that has no summary yet, so the agent did not mark it in REQUIREMENTS.md.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model (T-05-87, T-05-88).

## Self-Check: PASSED

Both changed files are present, and 19745e4 and 8b45c1c are in the history of HEAD.
