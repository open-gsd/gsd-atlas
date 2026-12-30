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
  tokens: 66000
  basis: touched
  tasks: 3
  commits: 15
plan_head_before: a6e0171673d59a0f837020822a4580130472cddb
plan_head_after: be994034bedcfd8e17c5916b2a2ee3771ac8e277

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
  - "The walk requires `--root` right after `--no-renames`, the file form requires it right before `--follow`, and the line range requires `-M` right after `--no-patch` (decision of the orchestrator)."
  - "A very small `diff.renameLimit` is a known limit; the gate gets no new `-c` key for it (decision of the orchestrator)."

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
    description: "log.showRoot=false and diff.renames=false change none of the three forms on a history with a first commit and a rename, and diff.renames=copies changes none either"
    requirement: "HIST-04"
    verification:
      - kind: integration
        ref: "src/command-runner/git-allowlist.test.ts#log.showRoot=false: the walk names the files of a first commit"
        status: pass
      - kind: integration
        ref: "src/command-runner/git-allowlist.test.ts#log.showRoot=false: the history of a file reaches a first commit"
        status: pass
      - kind: integration
        ref: "src/command-runner/git-allowlist.test.ts#log.showRoot=false: a line range reaches a first commit"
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

duration: 21min
completed: 2026-12-30
status: complete
---

# Phase 6 Plan 36: History forms in the gate Summary

**The Command Runner now lets `git log` run in three exact forms, for one file, a line range and the walk over past commits, and a hostile repository starts no program during any of them.**

## Performance

- Duration: about 21 min over three rounds (plan, then two rounds on settings that change an answer)
- Started: 2026-12-30T14:07Z (worktree created)
- Completed: 2026-12-30T14:29Z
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
| one file | `-n` `<count>` `--root` `--follow` `<commit>` `--` `<path>` |
| a line range | `-n` `<count>` `--no-patch` `-M` `-L<start>,<end>:<path>` `<commit>` |
| the walk | `--no-merges` `--no-renames` `--root` `--raw` `-z` `--no-abbrev` `<commit>` |
| the walk with a limit | `-n` `<count>`, then the walk's tokens |

`<commit>` is 40 or 64 lower-case hex characters. `<count>` is one to six digits. `<start>` and `<end>` are 1 or more, at most nine digits, with start not after end. `<path>` is not empty and has no NUL byte. The environment must hold `GIT_LITERAL_PATHSPECS=1`.

## Accomplishments

- `matchLog` compares the arguments token by token. `log` has no entry in the table of options.
- The hostile fixture has a signed commit with a stand-in for gpg, a merge, and drivers, settings and a config hook that each write their own marker. All forms, with the final flags, leave no marker.
- `log.showRoot=false` and `diff.renames=false` no longer change an answer of any form.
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
   - `2efc38f1` docs (this summary)
6. A first commit in the history of one file
   - `a96c198f` test (RED)
   - `89dae08b` fix (GREEN)
   - `be994034` docs (the amendment)

## TDD record

- Task 1 RED: 4 of 36 tests failed. `check tdd-red-evidence` gave RED_EVIDENCE_OK for `a history question runs no program of the repository`; it failed because the gate denied `log`.
- Task 2 RED: 6 of 100 tests failed. RED_EVIDENCE_OK for `the history of a line range passes, with a start and an end line and one path`; it failed on the assertion that the gate allows it.
- Gaps RED: 12 of 106 tests failed. RED_EVIDENCE_OK for `diff.renames=false: a line range follows its lines across a rename`; the gate refused the form with `-M`. `diff.renames=false: the history of a file follows a rename` passed before the change, as expected.
- File form RED: 10 of 108 tests failed. RED_EVIDENCE_OK for `log.showRoot=false: the history of a file reaches a first commit`; the gate refused the form with `--root`. `log.showRoot=false: a line range reaches a first commit` passed before the change, so the line range takes no `--root`.
- The tracer gate: the Task 1 verify passed on the committed code (mode end-of-phase, automated only), so the run was not repeated and the expansion went on.

## Verification

On the final code:

- Task 1 and 2 verify (git-allowlist, git-spec, hostile-repo, decide): 281 pass, 0 fail, 0 skipped. `npm run typecheck` and `npm run lint`: exit 0.
- Task 3 verify (`node --test scripts/adr.test.ts`): 83 pass, 0 fail, 0 skipped.
- All of `src/command-runner` with `scripts/adr.test.ts`: 531 pass, 0 fail, 0 skipped. `npm run schema:check`: current.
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

## Known limit: a very small `diff.renameLimit`

A repository that sets a very small `diff.renameLimit` can end the history of a file or of a line range at a rename with edits. No program runs, and the answer names no commit of another file. The last commit of such an answer is the rename itself. The line range form names it even where that commit did not change the lines, so there it shows a commit that the default settings do not show.

Seen with the value 1 on git 2.54.0, on a history where the renaming commit left git other files to compare. The walk is not affected. In the range form, `-l0` and `-l1000` did not restore the answer. `-c diff.renameLimit=0` before `log` restored both forms (run by hand), but the gate does not let a command set that key, and it was not widened (decision of the orchestrator).

Each final form was also run under one setting at a time, on a small history with a rename and a merge. No other setting tried changed a result, among them `log.showRoot`, `diff.renames`, `diff.algorithm`, `log.follow`, `log.diffMerges`, `diff.noPrefix`, `diff.relative`, `log.date`, `color.ui`, `core.abbrev`, `i18n.logOutputEncoding`, `format.pretty`, and a `binary` attribute on the files. This is not a full list of git's settings.

## What 06-37 has to do

- Send the forms in the table above. `-M` is part of the line range; `--root` is part of the walk and of the file form.
- Pass `GIT_LITERAL_PATHSPECS: '1'` in the `env` option of `gitSpec`. The builder does not set it.
- Use `LOG_FORMATS` from `src/command-runner/index.ts`.
  - `timeline`: `id NUL date NUL subject NUL LF` for each commit.
  - `walk`: `NUL id NUL date NUL subject`, then git's `-z` record end, then the raw entries. The first raw entry of a commit starts with a line feed. The leading NUL gives an empty field where a commit starts.
- With `--root`, the walk names every file of a first commit as added, and the history of one file reaches that commit.
- A missing path differs by form. The file form answers with nothing and exit code 0. The line range form ends with exit code 128, `There is no path ... in the commit`.
- The subject is git's `%s`: the first paragraph with its lines joined by a space, not always the first line.
- An answer must not claim completeness beyond what git gave: the history of a file or of a line range can end early at a rename with edits (see the known limit above).

## Decisions Made

Those in the frontmatter.

## Deviations from Plan

### Decision of the orchestrator

**1. Required flags added after the three tasks were done**
- The plan's forms let `log.showRoot=false` hide the files of a first commit from the walk, and `diff.renames=false` stop a line range at a rename. HIST-04 promises history across renames, and the forms had no users yet.
- The walk now requires `--root` and the line range requires `-M`. In a further round the file form got `--root` too, for the same setting. A form without its flag is refused, as is a doubled or moved one. Nothing else got wider.
- Files: `src/command-runner/decide.ts`, the three test files, `docs/adr/4-command-runner.md`.
- Commits: `ff2feac7`, `f3fa8c3d`, `7e61ae11`, `1fa80aee`, `a96c198f`, `89dae08b`, `be994034`.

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

06-37 can build on the gate. HIST-04 is shared with 06-37 and is not complete with this plan alone. The rename limit is recorded as a known limit; nothing is open for a decision.

## Self-Check: PASSED

The changed files are there, the commits named above are ancestors of HEAD, and the coverage block classifies without errors.
