---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: 36
subsystem: cli
tags: [git-hook, pre-commit, husky, lefthook, pre-commit-framework]

requires:
  - phase: 05-32
    provides: "`gsd-atlas check --staged --commit-hook` and its exit codes"
provides:
  - "`gsd-atlas git-hook install [--repo <dir>] [--cwd <dir>]`"
  - "Request kind `git_hook_install`, from the command line only, schema `gsd-atlas.git-hook/1`"
  - "`hookScript`, `hookEntryFor` and `COMMIT_HOOK_ARGS` in src/host/git-hook.ts"
affects: [ci-check, init, upgrade, docs]

actuals:
  tokens: 17895
  tasks: 3
  commits: 5

tech-stack:
  added: []
  patterns:
    - "A file Atlas writes into a repository is renewed only when its whole content is a script Atlas wrote"

key-files:
  created:
    - src/host/git-hook.ts
    - src/host/git-hook.test.ts
    - src/cli/git-hook.ts
    - src/cli/git-hook.test.ts
    - scripts/git-hook-e2e.test.ts
  modified:
    - src/host/host.ts
    - src/cli/index.ts
    - src/cli/tool-commands.ts
    - docs/reference/cli.md

key-decisions:
  - "The script counts as Atlas's own only when the whole file matches the template with any two quoted paths. A script with a line added or changed is a hook of the person and is never written over."
  - "A hook manager is named before a hooks path or a pre-commit file, because the manager is what set those up."
  - "The pre-commit framework text is one list item, so it can be pasted under an existing `repos:`."
  - "The line with this machine's paths, shown for an existing hook, is a comment, so the whole printed text can be pasted."

patterns-established:
  - "The script text is kept literally in scripts/git-hook-e2e.test.ts. A version that changes it must also keep the old text in OWN (src/host/git-hook.ts), so that installed scripts can still be renewed."

requirements-completed: [GUIDE-13]

coverage:
  - id: D1
    description: "A hook is written only where the repository has none; every hook, manager, hooks path and linked hooks folder is left as it is"
    requirement: "GUIDE-13"
    verification:
      - kind: integration
        ref: "src/host/git-hook.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "`gsd-atlas git-hook install` tells the hook's path, or what was found and the text to add"
    requirement: "GUIDE-13"
    verification:
      - kind: unit
        ref: "src/cli/git-hook.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "Real commits are stopped for a break and go ahead with a warning when the check can not run, with the script and with each printed text"
    requirement: "GUIDE-13"
    verification:
      - kind: e2e
        ref: "scripts/git-hook-e2e.test.ts"
        status: pass
    human_judgment: false
  - id: D4
    description: "The printed texts work under husky, lefthook and the pre-commit framework themselves"
    verification: []
    human_judgment: true
    rationale: "The tests stand in for each manager by doing with the text what the manager does; none of the three is installed or run."

duration: about 20min
completed: 2026-12-23
status: complete
commits: 5
plan_head_before: db2eac61d587739968719960931f4265e7c9e65c
plan_head_after: 80e6d78b8e3d653a756545fb392805d864d93572
---

# Phase 05 Plan 36: the git pre-commit hook Summary

**`gsd-atlas git-hook install` puts `check --staged --commit-hook` in front of every commit where a repository has no hook, and otherwise prints the text to add without writing anything.**

## Performance

- **Duration:** about 20 min
- **Completed:** 2026-12-23
- **Tasks:** 3
- **Files:** 9

## Accomplishments

- The script stops a commit for a rule break (exit 4), and for words that a running Atlas refuses (exit 1 with `--version` answering). A missing Node or entry, modules that do not load, a host that can not start, a crash and any other exit code are warnings.
- The text for husky, lefthook and the pre-commit framework warns where `gsd-atlas` is missing or does not start.
- A request from an agent's server or hook is refused with `not_permitted` before its arguments are read.

## Task Commits

1. **Task 1: the installer in the host** - `d3ec18f` (test), `75a9b6e` (feat)
2. **Task 2: `gsd-atlas git-hook install`** - `dcc7ab5` (test), `2e1fdd5` (feat)
3. **Task 3: real commits through the hook** - `80e6d78` (test)

## Verification

- `node --test src/host/git-hook.test.ts src/host/host.test.ts`: 75 pass.
- `node --test src/cli/git-hook.test.ts src/cli/cli.test.ts scripts/docs-reference.test.ts`: 69 pass.
- `node --test scripts/git-hook-e2e.test.ts scripts/check-e2e.test.ts`: 30 pass.
- `npm run typecheck`, `npm run lint`, `npm run schema:check`: clean.
- `npm test` was not run; it is left to the orchestrator after the merge.

## TDD Gate Compliance

- Tasks 1 and 2: a `test` commit, then a `feat` commit. Both RED runs were classified `RED_EVIDENCE_OK` (42 of 42 and 13 of 13 failing on assertions). The task 1 RED commit holds a stub module, so that the tests load.
- Task 3 has no RED: it tests behavior that tasks 1 and 2 had built, and src/host/git-hook.ts needed no change. The first run's failures were mistakes in the tests' own assertions.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Error handling] Three diagnostic codes for the failures the plan did not name**
- **Issue:** git may be unable to say where its hooks are, the hooks may not be readable or writable, and the command may get a reply it can not read.
- **Fix:** `git_hook_failed`, `git_hook_reply_unreadable` and `git_hook_unavailable`, each exit 2 and listed in docs/reference/cli.md. In the first two cases of the host nothing is written.
- **Commits:** `75a9b6e`, `2e1fdd5`

One assertion of src/cli/git-hook.test.ts was corrected in the `feat` commit of task 2: its pattern could not match the sentence it was meant to match.

## Issues Encountered

None.

## Notes for later plans

- `COMMIT_HOOK_ARGS` and the script text are contracts with scripts already installed on people's machines.
- In a repository without TypeScript installed, the check's report lists `atlas/deprecated-api` as not checked at every commit. It is report text, not the "not checked" warning.
- The reference documents the command. No how-to page or README line about installing the hook was added.
- `GUIDE-13` stays unchecked in REQUIREMENTS.md: `requirements.ready-ids` reports it blocked by sibling plans.

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

The hook is ready for the plans that add the CI check or offer the hook during setup.

## Self-Check: PASSED

The five created files and the five commits were found.
