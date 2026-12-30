---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 36
subsystem: command-runner
tags: [git-log, allowlist, hostile-repo, history, gpg, textconv]

requires:
  - phase: 06-11
    provides: the plan this one depends on
provides:
  - Three exact forms of `git log` in the gate (one file, a line range, the walk)
  - "`LOG_FORMATS`, exported from src/command-runner/index.ts"
  - "`GIT_LITERAL_PATHSPECS=1` required for every `log`"
  - A hostile-repository fixture for history questions
  - A dated, Proposed amendment to ADR 4
affects: [06-37, history answers, commit cases, replay]

actuals:
  tokens: 52000
  basis: touched
  tasks: 3
  commits: 6
plan_head_before: a6e0171673d59a0f837020822a4580130472cddb
plan_head_after: 2f5eca01a62fdba9b284ee24de73743d9ff25298

tech-stack:
  added: []
  patterns:
    - A git command that is safe only with all of its flags is an exact form in the gate, never a set of options

key-files:
  created: []
  modified:
    - src/command-runner/decide.ts
    - src/command-runner/index.ts
    - src/command-runner/git-allowlist.test.ts
    - src/command-runner/git-spec.test.ts
    - src/command-runner/hostile-repo.test.ts
    - docs/adr/4-command-runner.md

key-decisions:
  - "The walk takes `-n <count>` right after the format, as the other two forms do, and nowhere else."
  - "Either of the two formats passes with any of the three forms."
  - "A line number of `-L` has at most nine digits; a count has one to six."
  - "`LOG_FORMATS` is exported from the module index so that Source Tree can use the gate's two texts."

requirements-completed: [HIST-04]

coverage:
  - id: D1
    description: "`git log` passes in three exact forms; every other form of log, and diff-tree, diff, show and shortlog, are refused"
    requirement: "HIST-04"
    verification:
      - kind: unit
        ref: "src/command-runner/git-allowlist.test.ts#production git rule: log is exact forms and nothing else"
        status: pass
      - kind: unit
        ref: "src/command-runner/git-spec.test.ts#denies diff-tree, diff, show, shortlog, log -p and the other ways to a patch"
        status: pass
    human_judgment: false
  - id: D2
    description: "No program that a repository names in its settings runs during a history question, in any form, also in a partial clone"
    requirement: "HIST-04"
    verification:
      - kind: integration
        ref: "src/command-runner/hostile-repo.test.ts#a history question runs no program of the repository"
        status: pass
      - kind: integration
        ref: "src/command-runner/hostile-repo.test.ts#a history question in a partial clone starts no transport"
        status: pass
    human_judgment: false
  - id: D3
    description: "A path is taken by its letters: src/[id].ts gets its own history and no other"
    requirement: "HIST-04"
    verification:
      - kind: integration
        ref: "src/command-runner/git-allowlist.test.ts#src/[id].ts gets its own history and no other"
        status: pass
    human_judgment: false
  - id: D4
    description: "ADR 4 has a dated, Proposed amendment on the history forms"
    verification:
      - kind: other
        ref: "node --test scripts/adr.test.ts"
        status: pass
    human_judgment: true
    rationale: "The test checks that the older text is unchanged, not that the amendment says the right things."

duration: 12min
completed: 2026-12-30
status: complete
---

# Phase 6 Plan 36: History forms in the gate Summary

**The Command Runner now lets `git log` run in three exact forms, for one file, a line range and the walk over past commits, and a hostile repository starts no program during any of them.**

## Performance

- Duration: about 12 min
- Started: 2026-12-30T14:07Z (worktree created)
- Completed: 2026-12-30T14:19Z
- Tasks: 3 of 3
- Files modified: 6

## Accomplishments

- `matchLog` compares the arguments token by token. `log` has no entry in the table of options.
- The common arguments are `--no-ext-diff --no-textconv --no-show-signature --encoding=UTF-8 --format=<one of LOG_FORMATS>`.
- The hostile fixture has a signed commit with a stand-in for gpg, a merge, and drivers, settings and a config hook that each write their own marker.
- `diff-tree`, `diff` and `show` stay refused.

## Task commits

1. Task 1 (tracer): the history of one file
   - `90bb39df` test (RED)
   - `855e43e7` feat (GREEN)
2. Task 2: the line range and the walk
   - `1cce2133` test (RED)
   - `f0de0630` feat (GREEN)
3. Task 3: ADR 4
   - `c8e7e9ad` docs
4. A test for the must-have on literal paths, after the three tasks
   - `2f5eca01` test

## TDD record

- Task 1 RED: 4 of 36 tests failed. `check tdd-red-evidence` gave RED_EVIDENCE_OK for `a history question runs no program of the repository`; it failed because the gate denied `log`.
- Task 2 RED: 6 of 100 tests failed. RED_EVIDENCE_OK for `the history of a line range passes, with a start and an end line and one path`; it failed on the assertion that the gate allows it.
- The tracer gate: the Task 1 verify passed on the committed code (mode end-of-phase, automated only), so the run was not repeated and the expansion went on.

## Verification

- Task 1 verify (hostile-repo, git-allowlist, decide, typecheck, lint): 210 pass, 0 fail, 0 skipped; typecheck and lint exit 0.
- Task 2 verify (git-allowlist, git-spec, hostile-repo, decide, typecheck, lint): 273 pass, 0 fail, 0 skipped; typecheck and lint exit 0.
- Task 3 verify (`node --test scripts/adr.test.ts`): 83 pass, 0 fail.
- At the end, all of `src/command-runner` with `scripts/adr.test.ts`: 524 pass, 0 fail, 0 skipped. `npm run schema:check`: current.
- `npm test` and `gsd-atlas check` were not run; the orchestrator runs them.

## The markers without the protection

git was run directly in the test's own repository.

| Setting | Fires without protection | With which command |
|---------|--------------------------|--------------------|
| `gpg.program` with `log.showSignature` | yes | `log -1` |
| `diff.<driver>.textconv` | yes | `log -p` |
| `diff.external`, `diff.<driver>.command` | only when asked for | `log -p --ext-diff`; plain `log -p` starts neither |
| `merge.<driver>.driver` with `log.diffMerges=remerge` | yes | `log -p --remerge-diff` |
| `core.sshCommand` in a partial clone | yes | `log -p` |
| filter driver | yes, not through `log` | `cat-file --filters` |
| `core.fsmonitor` | yes, not through `log` | `ls-files -o` |
| hook named in the configuration | yes, not through `log` | `commit`, with `core.hooksPath` at the null device |
| `core.pager`, `pager.log` | **no** on a pipe | By hand under a terminal (`script`), `pager.log` ran. The runner always pipes. |
| `alias.log` | **no**, never | git does not read an alias that has the name of its own command |

The test asserts that the last two rows do not fire.

## Against plan 06-37

The three forms are the ones 06-37 describes. These points differ from what its behaviour list expects, and 06-37 does not list `decide.ts` among its files:

1. **A first commit can come without its files.** With `log.showRoot=false` in the settings, the walk names no file for it (checked on git 2.54.0). 06-37 expects all its files as added. `--root` in the walk form would settle it.
2. **A line range can stop at a rename.** With `diff.renames=false`, `-L` reports the rename commit and nothing older. 06-37 and HIST-04 speak of following renames. `-M` in the line range form would settle it. The file form (`--follow`) is not affected.
3. **A missing path differs by form.** The file form answers with nothing and exit code 0. The line range form ends with exit code 128, `There is no path ... in the commit`.
4. **The subject is git's `%s`:** the first paragraph with its lines joined by a space, not always the first line.

Neither 1 nor 2 starts a program. The forms were built as the plan says and were not widened.

## What 06-37 has to do

- Pass `GIT_LITERAL_PATHSPECS: '1'` in the `env` option of `gitSpec`. The builder does not set it.
- Use `LOG_FORMATS` from `src/command-runner/index.ts`.
  - `timeline`: `id NUL date NUL subject NUL LF` for each commit.
  - `walk`: `NUL id NUL date NUL subject`, then git's `-z` record end, then the raw entries. The first raw entry of a commit starts with a line feed. The leading NUL gives an empty field where a commit starts.
- Put `-n <count>` right after the format.

## Decisions Made

Those in the frontmatter.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] A file outside `files_modified`**
- `src/command-runner/index.ts` exports `LOG_FORMATS`, one line, so that a module outside the folder can use it.

**2. [Rule 2 - Missing test] The must-have on literal paths had no test**
- `src/command-runner/git-allowlist.test.ts` runs `src/[id].ts` beside `src/i.ts` against real git.
- Committed in `2f5eca01`.

**Total:** 2, both small. No dependency and no version changed. The process list in `builtins.ts` is unchanged.

The amendment's heading carries the date the plan names, 2026-12-29.

## Known limits

- The gate checks the shape of a commit id, not the object. In a SHA-1 repository a 64-character hex text is read by git as a name. `merge-base` has the same limit.
- Only git 2.54.0 was run. An older git was not tried with `-L` and `--no-patch`.
- The stand-in for gpg signs as OpenPGP. SSH and X.509 signatures were not tried; `--no-show-signature` is the same flag for them.

## For later work

- git 2.54 runs hooks named in the configuration (`hook.<name>.command`), and `core.hooksPath` does not switch them off. No command the gate allows is known to raise a hook event, but the comment in `git-spec.ts` reads as if hooks were off.
- `refs/replace/*` can make git answer for a commit id with another object. 06-37 keeps answers by commit id.

## Next Phase Readiness

06-37 can build on the gate. HIST-04 is shared with 06-37 and is not complete with this plan alone. Points 1 and 2 above need a decision before or during 06-37.

## Self-Check: PASSED

The changed files are there, the six commits are ancestors of HEAD, and the coverage block classifies without errors.
