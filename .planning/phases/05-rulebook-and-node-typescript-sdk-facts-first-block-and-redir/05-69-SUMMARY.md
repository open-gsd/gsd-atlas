---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "69"
subsystem: host
tags: [diff-check, shell-commands, git-processes, deadline, caching, hashing, command-runner, gap-closure]
status: complete

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plan 05-68: the diff check that keeps what it judged and the files it did not reach"
provides:
  - "The git processes of a look end with the look, at its deadline at the latest"
  - "The host keeps file hashes from one look to the next, so a large repository is completed by a few looks and an unchanged file is not read again"
  - "RunContext.signal, CommandResult.stopped, SourceTree.during and createKeptHashes"
affects: [verification of phase 5, the live test of shell commands, command-runner ADR 4]

actuals:
  tokens: 21600
  tasks: 2
  commits: 4
commits: 4
plan_head_before: 7a4c13f21582a406fab49194ab194fe0f621a470
plan_head_after: 52ca90cb2fc4db0ea6ca2bfc5fe95d53d1583d9b

tech-stack:
  added: []
  patterns:
    - "A caller that has a time limit hands an AbortSignal down to the runner, which kills the child"
    - "A kept value counts only under the same basis (configuration), file stamp and attribute stamps; what can not be told cheaply keeps nothing"

key-files:
  created:
    - src/source-tree/kept-hashes.ts
    - src/source-tree/kept-hashes.test.ts
  modified:
    - src/command-runner/spec.ts
    - src/command-runner/real.ts
    - src/command-runner/fake.ts
    - src/command-runner/decide.ts
    - src/source-tree/types.ts
    - src/source-tree/index.ts
    - src/source-tree/real.ts
    - src/source-tree/fake.ts
    - src/host/diff-check.ts
    - src/host/guide.ts
    - docs/reference/what-atlas-checks.md
    - docs/adr/4-command-runner.md
    - src/command-runner/real.test.ts
    - src/command-runner/decide.test.ts
    - src/source-tree/source-tree.test.ts
    - src/host/diff-check.test.ts
    - scripts/diff-check-e2e.test.ts
    - src/indexer/harness.test.ts
    - src/indexer/indexer.test.ts

key-decisions:
  - "git var -l is added to the git allowlist in that one form, to tell a changed configuration (ADR 4 amendment of 2026-12-25, Proposed). Without it no kept hash can be told to be safe"
  - "A hash is held under the size, both times in ns, inode and device of its file, the stamps of the .gitattributes above it, and a digest of the whole configuration and the attribute files outside the worktree"
  - "A file, or attribute file, whose change time is within 3 s of the read is not kept"
  - "Nothing is kept with git older than 2.42 or with attributes read from a tree (attr.tree, GIT_ATTR_SOURCE)"
  - "Missing hashes are asked for in batches of at most 500 files or 8 MiB, small files first, and each finished batch is kept"
  - "The memory holds at most 250,000 hashes and 32 worktrees; a worktree unused for an hour is dropped at the next use of the memory"

requirements-completed: [GUIDE-09]

coverage:
  - id: D1
    description: "No git process of a look is alive after its answer: before a command, after it, at Stop, and with twenty looks at once"
    requirement: GUIDE-09
    verification:
      - kind: integration
        ref: "src/host/diff-check.test.ts#a look that passes its time leaves no git process of hash-object: before a command, after it and at Stop"
        status: pass
      - kind: integration
        ref: "src/host/diff-check.test.ts#twenty looks at once in one repository leave no git process"
        status: pass
      - kind: unit
        ref: "src/command-runner/real.test.ts#ends a running child at once"
        status: pass
    human_judgment: false
  - id: D2
    description: "An unchanged file is hashed once; a changed file, attribute or setting is hashed again; answers equal those of a call that keeps nothing"
    requirement: GUIDE-09
    verification:
      - kind: integration
        ref: "src/source-tree/kept-hashes.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "In a repository too large for one look, the looks are complete within a few commands and a break a command writes is told"
    requirement: GUIDE-09
    verification:
      - kind: integration
        ref: "src/host/diff-check.test.ts#in a large repository the looks are complete within a few commands, and a break a command writes is told"
        status: pass
      - kind: e2e
        ref: "scripts/diff-check-e2e.test.ts#in a repository of 20,000 files a command that changes nothing brings no line, and a break it writes is told"
        status: pass
    human_judgment: false
  - id: D4
    description: "In an agent session on a large repository the machine stays usable and a shell write of a break is told"
    requirement: GUIDE-09
    verification: []
    human_judgment: true
    rationale: "The measurements post hook payloads to a host of their own; no live agent session was run, and the repository of the report was not read."

duration: 31min
completed: 2026-12-25
---

# Phase 5 Plan 69: Git processes that outlive the shell check Summary

**A look around a shell command now ends its git processes when its time is over, and the host keeps file hashes, so a 780 MB repository of 20,000 files that no look ever got through is checked from the second command on.**

## Commits

| Commit | Subject |
| ------ | ------- |
| 10ac52fa | test(05-69): a look that passes its time leaves no git process |
| 0c6f34d8 | fix(05-69): end the git processes of a look with its time |
| 2f6a3f9d | test(05-69): an unchanged file is hashed once |
| 52ca90cb | fix(05-69): hash an unchanged file once |

## Verification

The verify command of task 2 (901 tests), `npm run lint`, `npm run typecheck` and `npm run schema:check` passed. `npm test` was not run, as the executor brief says. No test was seen to be unstable.

## Measurements

One resident host of its own for each run, its own HOME and XDG directories, ten shell commands. "Before" is the source of 7a4c13f2, "after" is 52ca90cb. The 1-minute load average of the machine was 14 to 17 at the end of the runs. CPU is user plus system time of the whole run (host, git children and the driver) less that of a run with no commands.

| Repository | Figure | Before | After |
| ---------- | ------ | ------ | ----- |
| 20,000 files of about 39 KB | looks that were complete | none | all after the first command |
| | breaks told, of 3 written | 0 | 2 (commands 4 and 10); the break of command 1 came before the first complete look |
| | look before / after a command | 1504-1507 / 1503-1507 ms, each stopped at the limit | 172-242 / 216-368 ms from command 2 on (command 1: 1506 / 1037 ms) |
| | CPU for ten commands | about 54 s | about 12 s |
| | git processes alive 1 s after the answer | 2 after command 1, else 0 | 0 after each |
| Copy of this repository as in plan 05-68 (384 uncommitted code files) | look before a command | 1064-1538 ms (commands 1-8), then 314-485 ms | 1212-1299 ms (commands 1-6), then 142-439 ms |
| | look after a command | 328-451 ms | 134-417 ms |
| | CPU for ten commands | about 20 s | about 16 s |
| | git processes alive 1 s after the answer | 0 | 0 |

The look before a command in the second repository spends its time reading uncommitted files through the rules (plan 05-68), which this plan does not change. A first 20,000-file repository of 600-byte files (12 MB) was already complete before this plan, at 620-1210 ms for each look: the failure needs content as well as a file count.

## What a kept hash depends on

- **The file.** Size, modification and change time in ns, inode and device. No program can set the change time back.
- **`.gitattributes`.** The stamps of those above the file, so an edit voids only what is below it.
- **The configuration.** `git var -l`, which includes included files, and the system, global and `info` attribute files. A digest of it is kept, not the text, which can hold credentials.
- **Verified by experiment (git 2.54.0).** `hash-object --stdin-paths` does not consult the index, for line endings or for a removed `.gitattributes`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] One git read shape added to the permission gate. Please review this one.**

- **Found during:** Task 2
- **Issue:** `config` is allowed with `--name-only` only, so a changed value of `core.autocrlf`, `core.attributesFile` and the like could not be seen. Keeping hashes without that would hide changes.
- **Fix:** `decide` allows `var -l` in exactly that form, with the usual overrides and pinned environment. ADR 4 has a dated amendment (Proposed). Tests deny every other form, and show that a repository naming `pager.var`, `core.pager`, `core.editor`, `core.fsmonitor` and others runs nothing.
- **Files:** src/command-runner/decide.ts, src/command-runner/decide.test.ts, docs/adr/4-command-runner.md (none in `files_modified`)
- **Commit:** 52ca90cb

### Files outside `files_modified`

- src/source-tree/kept-hashes.ts and its test: new, for the memory.
- src/host/guide.ts: creates the memory and hands it to the diff check.
- src/command-runner/fake.ts: the recording runner starts nothing for a raised signal, as the real one does.
- src/indexer/harness.test.ts, src/indexer/indexer.test.ts: two lines each, since `SourceTree` has a new member.

### TDD notes

- The RED commit of task 2 has a `createKeptHashes` that keeps nothing, so that its tests fail on their assertions and not on a missing import.
- The 1,200-file test in diff-check.test.ts was run failing before the host was wired, and was committed with the fix. The 20,000-file end-to-end test is an acceptance check: its small files can pass on the old code on a fast machine.

## TDD Gate Compliance

Both tasks have a `test(05-69)` commit before a `fix(05-69)` commit. `check tdd-red-evidence` answered RED_EVIDENCE_OK for each.

## What later work must know

- Right after the host starts, after a configuration change and after a command that rewrites many files, the first look of a large repository still reports `look_unfinished`, and what that command wrote is left to commit and CI. The page says so.
- Where listing and stat of the files alone take longer than 1.5 s, or one file takes longer to hash, no look completes. Not measured above 20,000 files, nor on Linux. The memory use at the 250,000 limit was not measured.
- With git older than 2.42 nothing is kept, and the kept-hashes tests would fail there.
- A git setting changed and changed back within one look would not be seen.
- A new way to start git during a look has to go through the `run` wrapper of src/source-tree/real.ts, or a stopped run can be read as an answer.

## Known Stubs

None.

## Threat Flags

| Flag | File | Description |
| ---- | ---- | ----------- |
| threat_flag: permission-gate | src/command-runner/decide.ts | `git var -l` is a new allowed read; it prints the whole configuration, which Atlas hashes and drops |

## Self-Check: PASSED

The four commits are ancestors of HEAD, the created files exist, and the commit count matches.
