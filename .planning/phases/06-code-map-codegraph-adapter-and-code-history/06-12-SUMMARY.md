---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 12
subsystem: host
tags: [diff-check, source-tree, git, hashing, performance]

requires: []
provides:
  - Kept file hashes with git older than 2.42
  - A look around a command that leaves a file it cannot hash in time out alone
  - Bounds on kept hashes and kept answers that follow the number of files
affects: [06-13, 06-36]

actuals:
  tokens: 108000
  basis: touched
  tasks: 2
  commits: 6
plan_head_before: 27fe100cd6fe398a5cd8222e7f56f8448f8a0288
plan_head_after: 3e7960753b8f58b8fa6b48c61ef51682539e9b8d

tech-stack:
  added: []
  patterns:
    - A look hands the Source Tree the time it has left, and each hash batch gets a share of it

key-files:
  created:
    - src/host/kept-answers.ts
    - src/host/kept-answers.test.ts
  modified:
    - src/source-tree/real.ts
    - src/source-tree/kept-hashes.ts
    - src/source-tree/types.ts
    - src/source-tree/index.ts
    - src/host/diff-check.ts
    - src/host/rulebook.ts
    - src/host/guide.ts
    - src/host/warm.ts
    - src/source-tree/kept-hashes.test.ts
    - src/host/diff-check.test.ts

key-decisions:
  - "With git older than 2.42, the check-attr values of the conversion attributes are part of a kept hash's key when the outside attribute files cannot be stamped."
  - "The info diagnostic hashes_not_kept is given only when git cannot be asked, not where keeping is turned off on purpose."
  - "A slow file changed by the command is unchecked, counts no use, and withholds new breaks elsewhere when it held content before."
  - "The answer bound is the files of the last look of each worktree plus sessions' changed files, plus a quarter for replaced texts, never below 8,192."
  - "A hash batch gets at least 250 ms."

requirements-completed: [MAP-08]

coverage:
  - id: D1
    description: "Hashes of unchanged files are kept with a git older than 2.42 (simulated git 2.34)"
    requirement: "MAP-08"
    verification:
      - kind: integration
        ref: "src/source-tree/kept-hashes.test.ts#git 2.34 keeps hashes too"
        status: pass
    human_judgment: false
  - id: D2
    description: "A file that cannot be hashed in time leaves only itself unchecked, and a use is not new where the file was not looked at before the command"
    requirement: "MAP-08"
    verification:
      - kind: integration
        ref: "src/host/diff-check.test.ts#one slow file leaves only itself unchecked"
        status: pass
      - kind: integration
        ref: "src/host/diff-check.test.ts#a use is not new in a file that could not be hashed before the command"
        status: pass
    human_judgment: false
  - id: D3
    description: "A look with 9,000 uncommitted code files keeps every answer it needs for the next look"
    requirement: "MAP-08"
    verification:
      - kind: integration
        ref: "src/host/diff-check.test.ts#9,000 uncommitted files keep their answers"
        status: pass
    human_judgment: false

duration: 30min
completed: 2026-12-29
status: complete
---

# Phase 6 Plan 12: The check around a command finishes in large repositories and with older git Summary

**Kept hashes now work with git older than 2.42, a file that cannot be hashed in time leaves only itself unchecked, and the bounds on kept hashes and answers follow the number of files.**

## Performance

- Tasks: 2 of 2
- Files: 12 changed

## Task commits

1. Task 1: keep hashes with git older than 2.42
   - `55edecb6` test (RED)
   - `e4e997c4` fix (GREEN)
2. Task 2: one slow file and very many files do not keep a look unfinished
   - `67eaa34c` refactor: the kept answers moved into their own module, no change in behaviour
   - `1e5b1637` test (RED)
   - `35831824` fix (GREEN)
   - `3e796075` fix: the least time of a batch raised from 100 ms to 250 ms

## TDD record

- Task 1 RED: 6 of 40 tests of `kept-hashes.test.ts` failed on their assertions; `check tdd-red-evidence` gave RED_EVIDENCE_OK for `git 2.34 keeps hashes too`.
- Task 2 RED: 5 diff-check tests, 5 kept-answers tests and 4 kept-hashes tests failed. RED_EVIDENCE_OK for `one slow file leaves only itself unchecked` (the look rejected at its deadline) and `9,000 uncommitted files keep their answers` (all 9,000 judged again).
- The evidence records are under `.gsd/tdd-evidence/06-12/`, which git ignores.

## Accomplishments

- A git older than 2.42 keeps hashes too.
- Hash batches get a share of the look's time. A batch that runs out is split where git stopped, and a file that runs out alone is in `slowPaths`.
- The diff check records a slow file under `/slow/<path>` with its lstat stamp, so an unchanged one raises nothing.
- The answer cache keeps room for every uncommitted code file of a look.

## Verification

- Task 1 verify (kept-hashes, spawn-stages, source-tree, typecheck, lint): 264 pass, 0 fail; typecheck and lint clean.
- Task 2 verify (diff-check, kept-hashes, timeouts, typecheck, lint): 121 pass, 0 fail; typecheck and lint clean.
- `npm run schema:check`: the three schemas are current.
- `src/host`, `src/source-tree`, `src/query`, `src/lint` tests with `scripts/docs-reference.test.ts`: 1486 tests, 1485 pass, 1 fail (see Issues).
- `npm test` was not run; the orchestrator runs it.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Files outside `files_modified`**
- `src/source-tree/types.ts` and `index.ts`: `timeLeft`, `slowPaths`, `KEPT_HASHES_MAX`, `stampOf`, the `hashes_not_kept` code.
- `src/host/rulebook.ts`, `guide.ts`, `warm.ts`: the answer bound has to reach the rulebook that owns the cache.
- `src/host/kept-answers.ts` (new, with its test): the cache has its own module so that the 9,000-file case is testable with stand-in rules.

**2. [Rule 2 - Correctness] Room beyond "files plus changed files"**
- With no room to spare, one new text pushes out the answer the same look asks for next, and the look judges nearly everything again. The bound has a quarter more.

**Total:** 2 deviations, both needed for the planned behaviour. No dependency and no version changed, and no new git command shape.

## Known limits

- No git older than 2.42 was run. The tests simulate git 2.34.
- With an old git, a change to an outside attribute file between `check-attr` and `hash-object` of one look is not seen by that look.
- An `unchecked` entry names a rule and a reason, not a path.
- A look after a command reports a slow file only when it changed, or when that cannot be told. One written within 3 s before the command counts as "cannot be told".
- A slow file that a command newly wrote is not noted as the session's, so a later look that can hash it says once that it changed elsewhere.

## Issues Encountered

- One test fails in the module run: `the names are those of the installed ESLint`. It is in `src/host/linter-config.test.ts`, which reads `node_modules/eslint` inside the checkout; this worktree has no `node_modules`, so it ends with ENOENT. The plan changes neither that test nor ESLint. It was not run in a checkout that has the install.

## For later plans

- `SourceTreeLook.timeLeft`, `LookResult.slowPaths` (absent when empty), `HostRulebook.keepAnswersFor`, `DiffCheckDeps.expecting`, record keys `/slow/<path>`.
- The fake Source Tree never gives `slowPaths`.

## Self-Check: PASSED

The created and changed files are there, the six commits are ancestors of HEAD, and the coverage block classifies without errors. After the last code commit, the Source Tree tests with the diff-check, kept-answers and rulebook tests gave 446 pass, 0 fail.
