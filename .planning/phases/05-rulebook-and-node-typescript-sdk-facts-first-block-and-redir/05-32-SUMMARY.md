---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "32"
subsystem: cli
tags: [cli, check, exit-codes, commit-hook, ci, report]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "05-26 profile and rules commands, 05-31 request kind check with reply schema gsd-atlas.check/1"
provides:
  - "gsd-atlas check [--staged | --base <commit>] [--rules-dir <folder>] [--commit-hook] [--older] [--json]"
  - "Exit codes 4 (rule break) and 5 (nothing checked), and checkExitCode"
  - "check --staged --commit-hook ends with 0 and a warning when the run can not judge the change or breaks off"
affects: [05-36, 05-40, 05-43]

actuals:
  tokens: 17699
  tasks: 2
  commits: 4
commits: 4
plan_head_before: f03ef0c33075a43b704ac1444b4a9fb6788f21ab
plan_head_after: 0e4dbe68f8bc5bf56d19d03a6d0e90e34e4c937f

tech-stack:
  added: []
  patterns:
    - "The command reads the check reply through its own schema and repeats the block text layout, because an adapter imports only host-client; an end-to-end test compares the report with renderBlock"
    - "Crash handlers are registered in the bin only for check with --commit-hook"

key-files:
  created:
    - src/cli/check.ts
    - src/cli/check.test.ts
    - scripts/check-e2e.test.ts
  modified:
    - src/cli/exit.ts
    - src/cli/exit.test.ts
    - src/cli/tool-commands.ts
    - src/cli/index.ts
    - src/bin/gsd-atlas.ts
    - docs/reference/cli.md

key-decisions:
  - "In the commit hook a run without a judgement prints only the one warning line on stderr and no error envelope"
  - "checkExitCode lives in exit.ts and is exported again by check.ts"
  - "Text from the repository is escaped, never starts a line of the report, and CI command marks inside a line are escaped too"

requirements-completed: [GUIDE-13, RULE-06]

coverage:
  - id: D1
    description: "check sends one request, prints the report in the planned order and picks the exit code"
    requirement: "GUIDE-13"
    verification:
      - kind: unit
        ref: "src/cli/check.test.ts, src/cli/exit.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "The real bin on real repositories: breaks against a base and in the index, a shared rules folder, the report holding the block text"
    requirement: "GUIDE-13"
    verification:
      - kind: e2e
        ref: "scripts/check-e2e.test.ts#a break against the base exits 4 and its correction exits 0"
        status: pass
    human_judgment: false
  - id: D3
    description: "A change that could not be checked is never reported as clean; documentation alone passes"
    requirement: "RULE-06"
    verification:
      - kind: e2e
        ref: "scripts/check-e2e.test.ts#a change of documentation alone passes in CI and in the commit hook"
        status: pass
    human_judgment: false
  - id: D4
    description: "Under --commit-hook a crash lets the commit through, a found break and a refused command line do not"
    verification:
      - kind: e2e
        ref: "scripts/check-e2e.test.ts#a crash under --commit-hook lets the commit through"
        status: pass
    human_judgment: false
  - id: D5
    description: "The command-line reference describes check, its report and exit codes 0 to 5"
    verification:
      - kind: integration
        ref: "scripts/docs-reference.test.ts"
        status: pass
    human_judgment: false

duration: 40min
completed: 2026-12-23
status: complete
---

# Phase 05 Plan 32: gsd-atlas check Summary

**`gsd-atlas check` judges the working tree, the index or a branch, tells a break in the words of a block, ends with 4 for a rule break and 5 when nothing could be checked, and in a commit hook never stops a commit because Atlas failed.**

## Performance

- **Duration:** about 40 minutes
- **Tasks:** 2
- **Files:** 3 created, 6 changed

## Task Commits

| Task | Commit | Subject |
| ---- | ------ | ------- |
| 1 RED | 2b1fcca | test(05-32): add failing tests for gsd-atlas check |
| 1 GREEN | 62663a0 | feat(05-32): gsd-atlas check judges a diff |
| 2 RED | f6e6843 | test(05-32): add failing end-to-end test for check as a process |
| 2 GREEN | 0e4dbe6 | feat(05-32): check on real repositories, and a crash does not stop a commit |

## TDD Gate Compliance

Both tasks have a `test` commit before their `feat` commit. No separate refactor commit.

- Task 1: `check tdd-red-evidence` gave `RED_EVIDENCE_OK`. Semantic assessment: the target `nothing checked has its own exit code` ran and failed on its planned assertion (exit 1 instead of 5) because the command did not exist.
- Task 2: `RED_EVIDENCE_OK`. Semantic assessment: the target `a crash under --commit-hook lets the commit through` failed on its planned assertion (Node's exit 1 instead of 0). The other seven end-to-end cases already passed on Task 1's command, so they are integration coverage and not RED evidence.

## Verification

- Task 1: `node --test src/cli/check.test.ts src/cli/exit.test.ts src/cli/cli.test.ts src/cli/rules.test.ts` 108 of 108.
- Task 2: `scripts/check-e2e.test.ts`, `scripts/docs-reference.test.ts`, `scripts/cli-e2e.test.ts`, the four files above, `src/lint/boundaries.test.ts` and `src/bin/cli-main.test.ts` 320 of 320.
- `npm run typecheck`, `npm run lint`, `npm run schema:check` pass.
- `npm test` was not run, as the executor brief says.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Security] Escaping covers what a CI system reads as a command**
- **Found during:** Task 1
- **Issue:** Escaping control characters still left an indented example line that begins with `::`, and `##[` or `##vso[` inside a line, both of which some CI systems act on.
- **Fix:** Such an example line gets a `| ` mark, and the `##` marks are escaped. The unit test covers both.
- **Files modified:** src/cli/check.ts, src/cli/check.test.ts
- **Commit:** 62663a0

No file outside the plan's `files_modified` changed.

## For later plans

- 05-36: with `--commit-hook` the command ends only with 0, 1 or 4. Exit 1 is a refused command line, or a program that could not be loaded.
- The reply of `check` carries the profile's status and no `pending`, so the report can not say that a change of the profile file waits for a person. It says when the project's files changed since the confirmation, and prints the approval notes. A later plan would have to add `pending` to `CheckResult`.
- `approvals` is empty in the host until 05-33. Its printing is tested with a made-up reply only.
- The report repeats the layout of `src/hook-adapters/block-text.ts`. A change there also needs the change in `src/cli/check.ts`; the parity assertion in `scripts/check-e2e.test.ts` covers a single break.
- GUIDE-13 and RULE-06 are shared with plans that are still open, so the agent did not mark them in REQUIREMENTS.md.

## Known limits

- A failure while Node is still loading the modules ends with exit 1 and no warning. The git hook of 05-36 tells it apart.
- The crash cases rely on Node's `http.client.request.start` diagnostics channel. Their runs without `--commit-hook` fail if it stops firing.

## Known Stubs

None.

## Self-Check: PASSED

The created files are present and the four task commits are in the history of HEAD.
