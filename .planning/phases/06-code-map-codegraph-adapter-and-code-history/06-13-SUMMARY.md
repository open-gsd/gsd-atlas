---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 13
subsystem: host
tags: [diff-check, shell-command, advice, line-endings, performance]

requires:
  - phase: 06-12
    provides: kept file hashes, `slowPaths` and the `/slow/<path>` record entry that a file changed during a look now uses
provides:
  - A shell command waits 300 ms at most for the look before it, and the rest of the look goes on beside the command
  - A file whose bytes are those HEAD has is unchanged, also where git would convert its line endings
  - Advice for a use that a command added, told once after the command
affects: [06-36]

actuals:
  tokens: 84000
  basis: touched
  tasks: 2
  commits: 4
plan_head_before: db29eb978dce773352af5c5ef7f51688d7843746
plan_head_after: 396b3920ef3f199ad1abdfe08ce42ebea0315eb0

tech-stack:
  added: []
  patterns:
    - A look that outlives its request is kept in a map the host owns (`LooksUnderWay`), and `close` waits for it

key-files:
  created: []
  modified:
    - src/host/diff-check.ts
    - src/host/guide.ts
    - src/host/rulebook.ts
    - src/host/types.ts
    - src/host/host.ts
    - src/bin/compose.ts
    - src/bin/gsd-atlas-host.ts
    - src/host/diff-check.test.ts
    - src/guide/tell.test.ts
    - scripts/diff-check-e2e.test.ts
    - src/host/guide.test.ts
    - src/host/rulebook.test.ts
    - src/host/verdict-metrics.test.ts

key-decisions:
  - "A file read after the command was let go, and changed since (mtime or ctime, 20 ms slack; for a file that is gone, its nearest folder), is recorded as not reached."
  - "`before` returns `{ rest }`, which settles when the whole look has ended."
  - "Commands of one session share a look only until the first of them is let go or the session has an edit let through."
  - "A file is compared with HEAD byte for byte only where it holds a carriage return, its id differs from HEAD's and it is at most 2 MiB."
  - "`findingsOf` also gives the uses of advising and lowered rules, marked `advice_only`."

requirements-completed: [MAP-08]

coverage:
  - id: D1
    description: "A command is let go after 300 ms while the look goes on, and the record is complete when the look ends"
    requirement: "MAP-08"
    verification:
      - kind: integration
        ref: "src/host/diff-check.test.ts#a command starts after 300 ms while the look goes on"
        status: pass
    human_judgment: false
  - id: D2
    description: "A file changed or removed while the look before the command still read is unchecked, never unchanged"
    requirement: "MAP-08"
    verification:
      - kind: integration
        ref: "src/host/diff-check.test.ts#a command that ends before the look before it waits for it, and a file not reached by then is unchecked"
        status: pass
      - kind: integration
        ref: "src/host/diff-check.test.ts#a file that a command removed before the look listed it is unchecked, not unchanged"
        status: pass
      - kind: integration
        ref: "src/host/diff-check.test.ts#a file that the command changed before the look judged it is unchecked, not unchanged"
        status: pass
    human_judgment: false
  - id: D3
    description: "Two commands that begin at once share one look; after an edit or a started command the next looks for itself"
    requirement: "MAP-08"
    verification:
      - kind: integration
        ref: "src/host/diff-check.test.ts#two commands at once share one look when no file changed between their starts"
        status: pass
      - kind: integration
        ref: "src/host/diff-check.test.ts#a command that begins after an edit of the session or after another command started looks for itself"
        status: pass
    human_judgment: false
  - id: D4
    description: "A fresh clone with core.autocrlf=true does not name a file with mixed line endings that nobody changed"
    requirement: "MAP-08"
    verification:
      - kind: integration
        ref: "src/host/diff-check.test.ts#mixed line endings in a fresh clone are nobody's change"
        status: pass
    human_judgment: false
  - id: D5
    description: "Advice for a use that a command added is told after the command, once, also beside a break"
    requirement: "MAP-08"
    verification:
      - kind: e2e
        ref: "scripts/diff-check-e2e.test.ts#what a command added and a rule only advises on is told after it, once"
        status: pass
      - kind: integration
        ref: "src/host/diff-check.test.ts#a use that only advises and that a command added is advice, and only once"
        status: pass
      - kind: unit
        ref: "src/guide/tell.test.ts#advice is told after a shell command"
        status: pass
    human_judgment: false
  - id: D6
    description: "The trade of the short wait: in a large repository or on a busy machine, what a quick command changes while the look still lists the files is not checked"
    requirement: "MAP-08"
    verification: []
    human_judgment: true
    rationale: "Whether this loss is acceptable for a shorter wait is a product decision; no test decides it."

duration: 36min
completed: 2026-12-29
status: complete
---

# Phase 6 Plan 13: The check around a shell command is quicker and more complete Summary

**A shell command now waits 300 ms at most for the look before it, a mixed-line-ending file that nobody changed is no longer named, and advice for what a command added is told after it.**

## Performance

- Duration: about 36 min
- Tasks: 2 of 2
- Files: 13 changed

## Task commits

1. Task 1: a command waits 300 ms at most
   - `75007314` test (RED)
   - `0ee37cc5` perf (GREEN)
2. Task 2: mixed line endings and advice after a command
   - `f68d09d2` test (RED)
   - `396b3920` feat (GREEN)

## TDD record

- Task 1 RED: 8 new tests failed on their assertions, 75 old ones passed. `check tdd-red-evidence` gave RED_EVIDENCE_OK for `a command starts after 300 ms while the look goes on`. The target failed on `the command starts while the look goes on`, the planned behaviour.
- Task 2 RED: 4 new tests failed on their assertions. RED_EVIDENCE_OK for `mixed line endings in a fresh clone are nobody's change` (the file was listed). `advice is told after a shell command` passed already in RED: `tell` passed advice on, and only the diff check gave none.

## Verification

- Task 1 verify (diff-check tests, typecheck, lint): 83 pass, 0 fail; typecheck and lint clean.
- Task 2 verify (diff-check, tell, diff-check e2e, typecheck, lint), run with the rulebook and guide tests: 268 pass, 0 fail.
- `src/host`, `src/guide`, `src/bin`, `src/lint`, the hook and host end-to-end scripts and `docs-reference`: 1293 pass, 0 fail.
- `npm run schema:check`: current. `npm test` was not run; the orchestrator runs it.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] A test override for the wait**
- **Found during:** Task 1
- **Issue:** On a busy machine a look took more than 300 ms, so tests that change files the moment a command is let go got `look_unfinished` in place of a redirect (guide, verdict-metrics and end-to-end tests).
- **Fix:** `diffBeforeWaitMs` beside the existing `diffDeadlineMs` (`types.ts`, `host.ts`, `guide.ts`, `compose.ts`, `gsd-atlas-host.ts`); those tests set it to 60 s. The default stays 300 ms, and the held cases of `diff-check.test.ts` cover it.
- **Committed in:** `0ee37cc5`

**2. [Rule 2 - Correctness] Advising rules in `findingsOf`**
- **Found during:** Task 2
- **Issue:** `src/host/rulebook.ts`, not in `files_modified`, gave the diff check only breaks and browser-shared uses, so a lowered or advising rule could never give advice after a command.
- **Fix:** It now gives every advised use the judge counted. One assertion of `rulebook.test.ts` changed with it.
- **Committed in:** `396b3920`

**3. `src/guide/tell.ts` is not changed**
- The plan's artifact list says it `contains: "command_after"`. No such name exists in the code, and `tell` already passed advice on after a command. A check of that marker will fail; no text was added only to satisfy it.

### Existing tests changed on purpose

- `twenty looks at once` uses twenty sessions, since commands of one session now share a look.
- The browser-global end-to-end case now expects advice for a page that loads no Node module, as the edit hook already gives. It was silent before.

## Known limits

- A look that lists the files for longer than 300 ms records a file that was changed in that time as not reached: its rules are unchecked (`look_unfinished`), Stop holds nothing for it, and commit and CI judge it. New breaks in other files of that command are then withheld too. On a generated repository of 20,000 files at load average 22 to 28, listing took 1,374 ms the first time and 210 to 328 ms after that.
- An uncommitted file that git never had, removed before the look listed it, is not known of.
- A protected file removed before the look listed it is reported as unchecked, not as a break.
- Advice from a record that only Stop finishes is not told. Two overlapping commands can both be told the same advice.
- A file over 2 MiB with mixed line endings can still be named.
- Each look reads every changed tracked file that holds a carriage return and asks git for those blobs.

## For later work

- `docs/reference/what-atlas-checks.md` (the limits rows "Before a shell command" and "After a shell command and at Stop", "A large repository", and `look_unfinished`) does not yet say that a command runs after 300 ms beside the look, or that a file changed in that time is unchecked. No plan of the phase names the page.
- The items on waiting, mixed line endings and advice in the todo of 2026-12-25 can be closed.

## For later plans

- `BEFORE_WAIT_MS`, `DiffResult.advice`, `DiffCheck.before` returns `Started`, `LooksUnderWay` / `LookUnderWay`, `DiffCheckDeps.looks` and `beforeWaitMs`, `HostOptions.diffBeforeWaitMs`.

## Self-Check: PASSED

The changed files are there, the four commits are ancestors of HEAD, and the coverage block classifies without errors.
