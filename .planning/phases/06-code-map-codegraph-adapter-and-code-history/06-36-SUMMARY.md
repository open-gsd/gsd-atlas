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
  tokens: 61000
  basis: touched
  tasks: 3
  commits: 11
plan_head_before: a6e0171673d59a0f837020822a4580130472cddb
plan_head_after: 1fa80aee9c3a9b4016e5bad3b68183e0ba480719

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
  - "The walk requires `--root` right after `--no-renames`, and the line range requires `-M` right after `--no-patch` (decision of the orchestrator)."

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
  - id: D5
    description: "log.showRoot=false does not change the walk, diff.renames=false changes neither the line range nor the file form across a rename, and diff.renames=copies changes none of the three"
    requirement: "HIST-04"
    verification:
      - kind: integration
        ref: "src/command-runner/git-allowlist.test.ts#log.showRoot=false: the walk names the files of a first commit"
        status: pass
      - kind: integration
        ref: "src/command-runner/git-allowlist.test.ts#diff.renames=false: a line range follows its lines across a rename"
        status: pass
      - kind: integration
        ref: "src/command-runner/git-allowlist.test.ts#diff.renames=false: the history of a file follows a rename"
        status: pass
      - kind: integration
        ref: "src/command-runner/git-allowlist.test.ts#diff.renames=copies changes no result of the three forms"
        status: pass
    human_judgment: false

duration: 17min
completed: 2026-12-30
status: complete
---

# Phase 6 Plan 36: History forms in the gate Summary

**The Command Runner now lets `git log` run in three exact forms, for one file, a line range and the walk over past commits, and a hostile repository starts no program during any of them.**

## Performance

- Duration: about 17 min over two rounds (plan, then the two gaps)
- Started: 2026-12-30T14:07Z (worktree created)
- Completed: 2026-12-30T14:25Z
- Tasks: 3 of 3
- Files modified: 6

## The final forms

Every form is `log` followed by these tokens in this order. The gate (`matchLog`) refuses a missing, doubled, moved or added token.

Common to all three:

1. `--no-ext-diff`
2. `--no-textconv`
3. `--no-show-signature`
4. `--encoding=UTF-8`
5. `--format=%H%x00%cI%x00%s%x00` (`LOG_FORMATS.timeline`) or `--format=%x00%H%x00%cI%x00%s` (`LOG_FORMATS.walk`)

Then:

| Form | Tokens 6 onward |
|------|-----------------|
| one file | `-n` `<count>` `--follow` `<commit>` `--` `<path>` |
| a line range | `-n` `<count>` `--no-patch` `-M` `-L<start>,<end>:<path>` `<commit>` |
| the walk | `--no-merges` `--no-renames` `--root` `--raw` `-z` `--no-abbrev` `<commit>` |
| the walk with a limit | `-n` `<count>`, then the walk's tokens |

`<commit>` is 40 or 64 lower-case hex characters. `<count>` is one to six digits. `<start>` and `<end>` are 1 or more, at most nine digits, with start not after end. `<path>` is not empty and has no NUL byte. The environment must hold `GIT_LITERAL_PATHSPECS=1`.

## Accomplishments

- `matchLog` compares the arguments token by token. `log` has no entry in the table of options.
- The hostile fixture has a signed commit with a stand-in for gpg, a merge, and drivers, settings and a config hook that each write their own marker. All forms, with the final flags, leave no marker.
- `log.showRoot=false` and `diff.renames=false` no longer change the walk or the line range.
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
   - `f61809e8` docs (first form of this summary)
5. The two gaps
   - `ff2feac7` test (RED)
   - `f3fa8c3d` fix (GREEN)
   - `7e61ae11`, `1fa80aee` docs (the amendment, corrected in place; it was not published)

## TDD record

- Task 1 RED: 4 of 36 tests failed. `check tdd-red-evidence` gave RED_EVIDENCE_OK for `a history question runs no program of the repository`; it failed because the gate denied `log`.
- Task 2 RED: 6 of 100 tests failed. RED_EVIDENCE_OK for `the history of a line range passes, with a start and an end line and one path`; it failed on the assertion that the gate allows it.
- Gaps RED: 12 of 106 tests failed. RED_EVIDENCE_OK for `diff.renames=false: a line range follows its lines across a rename`; the gate refused the form with `-M`. `diff.renames=false: the history of a file follows a rename` passed before the change, as expected.
- The tracer gate: the Task 1 verify passed on the committed code (mode end-of-phase, automated only), so the run was not repeated and the expansion went on.

## Verification

After the two gaps were closed:

- Task 1 and 2 verify (git-allowlist, git-spec, hostile-repo, decide): 279 pass, 0 fail, 0 skipped. `npm run typecheck` and `npm run lint`: exit 0.
- Task 3 verify (`node --test scripts/adr.test.ts`): 83 pass, 0 fail, 0 skipped.
- All of `src/command-runner` with `scripts/adr.test.ts`: 529 pass, 0 fail, 0 skipped. `npm run schema:check`: current.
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

## Settings that still change an answer

Found by running each final form under one setting at a time, on a small history with a rename and a merge (git 2.54.0). Nothing was widened for these. None starts a program.

1. **`log.showRoot=false`, file form.** `--follow` leaves out the first commit of the repository, also when that commit added the file. `--root` in the file form restores it (run by hand). The line range form and the walk are not affected.
2. **A small `diff.renameLimit`, file form and line range.** With the value 1, both stop at a commit that renamed and edited the file while other files were candidates. The walk is not affected. In the range form, `-l0` and `-l1000` did not restore the answer; `-c diff.renameLimit=0` before `log` restored both forms (run by hand). The gate does not allow that setting today.

The other settings tried changed no result, among them `diff.algorithm`, `log.follow`, `log.diffMerges`, `diff.noPrefix`, `diff.relative`, `log.date`, `color.ui`, `core.abbrev`, `i18n.logOutputEncoding`, `format.pretty`, and a `binary` attribute on the files. This is not a full list of git's settings.

## What 06-37 has to do

- Send the forms in the table above. `-M` is part of the line range and `--root` is part of the walk.
- Pass `GIT_LITERAL_PATHSPECS: '1'` in the `env` option of `gitSpec`. The builder does not set it.
- Use `LOG_FORMATS` from `src/command-runner/index.ts`.
  - `timeline`: `id NUL date NUL subject NUL LF` for each commit.
  - `walk`: `NUL id NUL date NUL subject`, then git's `-z` record end, then the raw entries. The first raw entry of a commit starts with a line feed. The leading NUL gives an empty field where a commit starts.
- With `--root`, the walk names every file of a first commit as added.
- A missing path differs by form. The file form answers with nothing and exit code 0. The line range form ends with exit code 128, `There is no path ... in the commit`.
- The subject is git's `%s`: the first paragraph with its lines joined by a space, not always the first line.
- Do not promise that the file and line range histories are complete in every repository (see the two settings above). `decide.ts` is not among the files of 06-37, so closing them needs a change to its plan.

## Decisions Made

Those in the frontmatter.

## Deviations from Plan

### Decision of the orchestrator

**1. Two more required flags, after the three tasks were done**
- The plan's forms let `log.showRoot=false` hide the files of a first commit from the walk, and `diff.renames=false` stop a line range at a rename. HIST-04 promises history across renames, and the forms had no users yet.
- The walk now requires `--root` and the line range requires `-M`. A form without its flag is refused, as is a doubled or moved one. Nothing else got wider.
- Files: `src/command-runner/decide.ts`, the three test files, `docs/adr/4-command-runner.md`.
- Commits: `ff2feac7`, `f3fa8c3d`, `7e61ae11`, `1fa80aee`.

### Auto-fixed Issues

**1. [Rule 3 - Blocking] A file outside `files_modified`**
- `src/command-runner/index.ts` exports `LOG_FORMATS`, one line, so that a module outside the folder can use it.

**2. [Rule 2 - Missing test] The must-have on literal paths had no test**
- `src/command-runner/git-allowlist.test.ts` runs `src/[id].ts` beside `src/i.ts` against real git.
- Committed in `2f5eca01`.

No dependency and no version changed. The process list in `builtins.ts` is unchanged.

The amendment's heading carries the date the plan names, 2026-12-29.

## Known limits

- The gate checks the shape of a commit id, not the object. In a SHA-1 repository a 64-character hex text is read by git as a name. `merge-base` has the same limit.
- Only git 2.54.0 was run. An older git was not tried with `-L` and `--no-patch`.
- The stand-in for gpg signs as OpenPGP. SSH and X.509 signatures were not tried; `--no-show-signature` is the same flag for them.

## For later work

- git 2.54 runs hooks named in the configuration (`hook.<name>.command`), and `core.hooksPath` does not switch them off. No command the gate allows is known to raise a hook event, but the comment in `git-spec.ts` reads as if hooks were off.
- `refs/replace/*` can make git answer for a commit id with another object. 06-37 keeps answers by commit id.

## Next Phase Readiness

06-37 can build on the gate. HIST-04 is shared with 06-37 and is not complete with this plan alone. The two settings that still change an answer are open for a decision.

## Self-Check: PASSED

The changed files are there, the commits named above are ancestors of HEAD, and the coverage block classifies without errors.
