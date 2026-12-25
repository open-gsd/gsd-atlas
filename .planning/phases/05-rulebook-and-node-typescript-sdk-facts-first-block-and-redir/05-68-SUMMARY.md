---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "68"
subsystem: host
tags: [diff-check, shell-commands, deadline, caching, look_unfinished, gap-closure]
status: complete

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plan 05-67: the judgement of a file that findingsOf gives the diff check"
provides:
  - "A look before a command that runs out of time keeps what it read, so a break in a new file is told from the first command on"
  - "The host keeps what it found in a file, so an uncommitted file is judged once and every file is known after some commands"
affects: [verification of phase 5, the live test of shell commands]

actuals:
  tokens: 15915
  tasks: 2
  commits: 4
commits: 4
plan_head_before: 39a18068bdf9177d49fa25f064ab8251b68e9deb
plan_head_after: ba9e56977536ac4c77cd5a50a8b73c581b260986

tech-stack:
  added: []
  patterns:
    - "A record of a look marks the files it did not reach, and only their rules are unchecked"
    - "An answer is kept under one value for the rules and one for the facts, not under a list of what they depend on"

key-files:
  created: []
  modified:
    - src/host/diff-check.ts
    - src/host/rulebook.ts
    - src/host/guide.ts
    - src/host/warm.ts
    - src/host/diff-check.test.ts
    - src/host/rulebook.test.ts
    - src/host/guide.test.ts
    - scripts/diff-check-e2e.test.ts
    - docs/reference/what-atlas-checks.md

key-decisions:
  - "The rules are one value: the digest of the rule set as JSON. The facts are one value: which kept Node facts they are, with id, digest and read time of each installed types SDK"
  - "An answer that lists sdk_facts_missing or catalog_unavailable, or whose judgement failed, is not kept. One that lists typescript_facts_missing is kept, since the facts value changes when types arrive"
  - "The rules are read once for the calls of one request, not once for each file"
  - "A break that may come from a changed file the look did not reach is not told as new; its rule is unchecked"

requirements-completed: [GUIDE-09]

coverage:
  - id: D1
    description: "With many uncommitted files a break of the first command is told, and only the files not reached are unchecked"
    requirement: GUIDE-09
    verification:
      - kind: unit
        ref: "src/host/diff-check.test.ts#with many uncommitted files a break of the first command is told, and nothing is unchecked"
        status: pass
      - kind: e2e
        ref: "scripts/diff-check-e2e.test.ts#with hundreds of uncommitted files a break is told from the first command on, and soon far into them"
        status: pass
    human_judgment: false
  - id: D2
    description: "An unchanged file is judged once; a change of its text, path, rules, facts, range or day has it judged again"
    requirement: GUIDE-09
    verification:
      - kind: unit
        ref: "src/host/rulebook.test.ts#a file is judged again when its text, its path or what it is judged by changes"
        status: pass
      - kind: unit
        ref: "src/host/rulebook.test.ts#the second look at an unchanged file asks the judge nothing"
        status: pass
    human_judgment: false
  - id: D3
    description: "In an agent session on a project with an uncommitted install, a shell command that writes a break is told of it"
    requirement: GUIDE-09
    verification: []
    human_judgment: true
    rationale: "The measurement posts the hook payloads to a host of its own; a live agent session was not run."

duration: 40min
completed: 2026-12-25
---

# Phase 5 Plan 68: A shell check in a project with many uncommitted files Summary

**With 384 uncommitted files of 12 MB, a break that the first shell command writes to a new file is now told, each file is judged once, and after ten commands every file is known.**

## Commits

| Task | Commit | What |
| ---- | ------ | ---- |
| 1 | `d80d93f7` (test), `861a62fa` (fix) | A look before a command keeps what it could read |
| 2 | `3df2df0c` (test), `ba9e5697` (fix) | An uncommitted file is judged once |

Each test commit was run and failed for the planned reason before the fix (`check tdd-red-evidence`: RED_EVIDENCE_OK).

## Verification

- On the tree of `ba9e5697`: `diff-check`, `guide`, `rulebook`, `check`, `diff-check-e2e`, `verdict-parity`, `first-block-e2e` and `docs-reference` tests, 256 of 256 pass. Lint, typecheck and `schema:check` exit 0.
- The large-worktree e2e test fails when the number of kept answers is set to 0.
- `npm test` was not run; the orchestrator runs it after the merge.

## Measurement

A copy of this repository with its untracked `.claude` folder (384 uncommitted code files, 12,061,255 bytes), its own host, HOME, XDG and user folders, and Node data for 24.24.0, 25.9.0 and 26.15.1. The machine had a load average of about 30 to 40. Command 1 writes a new file with a break. Commands 4 and 10 add a break to a file that is reached last.

Before this plan (`39a18068`), no record held anything (all unread) and no break was told:

| Command | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
| ------- | - | - | - | - | - | - | - | - | - | -- |
| Look before, ms | 1513 | 1711 | 1514 | 1857 | 1813 | 1596 | 1507 | 1556 | 1719 | 1920 |
| Look after, ms | 485 | 668 | 754 | 1123 | 964 | 980 | 803 | 588 | 513 | 677 |
| Processor time after, ms | 5116 | 5383 | 5342 | 6274 | 6660 | 7210 | 6283 | 6963 | 6079 | 6343 |

After this plan (`ba9e5697`):

| Command | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
| ------- | - | - | - | - | - | - | - | - | - | -- |
| Look before, ms | 1345 | 1445 | 1223 | 1264 | 1220 | 1221 | 1273 | 1221 | 1315 | 1185 |
| Look after, ms | 359 | 438 | 392 | 415 | 367 | 366 | 408 | 361 | 370 | 356 |
| Processor time after, ms | 18 | 2 | 23 | 57 | 2 | 2 | 20 | 1 | 2 | 2 |
| Files not yet judged | 334 | 301 | 279 | 255 | 224 | 183 | 139 | 68 | 26 | 0 |

- Command 1's break is told. Command 4's is not: its file was not reached, so three rules are unchecked (`look_unfinished`). Command 10's is told.
- Commands 11 to 30 take 377 to 1242 ms before and 341 to 629 ms after, with nothing unjudged.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] An uncommitted file that a command renamed or deleted told its old uses as new**
- **Found during:** Task 1
- **Issue:** The recorded counts of a file that was never committed were skipped when the command removed it.
- **Fix:** `compare` counts them. A test covers the rename.
- **Files:** `src/host/diff-check.ts`, `src/host/diff-check.test.ts`
- **Commit:** `861a62fa`

**2. [Rule 3 - Blocking] `src/host/warm.ts` is not in the plan's files**
- **Issue:** The wrapper around the rulebook passes each call on, and dropped the new `look` argument.
- **Fix:** It passes it on.
- **Commit:** `ba9e5697`

### Readings of the plan

- "A judgement that failed, or whose facts were missing, is not kept": applied to missing SDK facts and an unreadable catalog. An answer that lists `typescript_facts_missing` is kept. A project without installed types lists it for every script file, so nothing would be kept there. When types facts arrive, the facts value changes and the file is judged again.
- "The rules are one value": no existing value stands for them. A digest of the rule set as JSON is used, made once for a request.
- The e2e test asks for a file a quarter of the way up from the one reached last, not for the last one. With the test files run side by side, one earlier run needed 29 of 40 commands to reach the last file, and a look then fell one file short. The measurement above reaches the last file.

## Limits that remain

- A look still has 1.5 s. Listing and hashing the files took about 400 ms of it here. On a slower machine or a larger worktree, a look may not get over every kept answer, and the files it does not reach are unchecked for a command that changes them.
- Where the facts of a Node line in the project's range are not in the catalog (`sdk_facts_missing`), no answer is kept, and each look judges the files again.
- The kept answers are in memory. After a restart of the host they are built again over some commands.

## TDD Gate Compliance

Both tasks have a `test(05-68)` commit before their `fix(05-68)` commit. No refactor commit.

## Known Stubs

None.

## Self-Check: PASSED

The four commits and the modified files are present.
