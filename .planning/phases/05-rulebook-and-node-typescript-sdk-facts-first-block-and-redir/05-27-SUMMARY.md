---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "27"
subsystem: guide
tags: [diff-check, resident-host, rulebook, stop-hold, ledger]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "05-03 readBlobs, 05-05 session ledger records, 05-14 verdict blocks, 05-19 judgement of file changes, 05-22 rule sets in the judge, 05-25 rules in the resident host"
provides:
  - "createDiffCheck: before and after a command, at Stop, and noting what a let-through edit leaves"
  - "HostRulebook.judgeChanges and HostRulebook.findingsOf (every use in a text, one entry each)"
  - "after_action redirect with already_written, escalation another_way, one hold at Stop, then still_open_at_stop"
  - "OpenBreak.baseline and JudgedBreak.baseline and moment"
affects: [05-29, 05-30, 05-31, 05-34, 05-38]

actuals:
  tokens: 17200
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 47653035edd27d9b67867799789446392f7b56e4
plan_head_after: 06b87c9adb9709eeb20f3cb682da407bc29f96ef

tech-stack:
  added: []
  patterns:
    - "A break after a change is a use of a rule and key that grew over all files the command changed and in the file itself"
    - "An open break carries how many uses the file held before, and is open only while the file holds more"
    - "What a session left is told apart by a hash of the text, so noting an edit starts no git"

key-files:
  created:
    - src/host/diff-check.ts
    - src/host/diff-check.test.ts
  modified:
    - src/host/guide.ts
    - src/host/guide.test.ts
    - src/host/rulebook.ts
    - src/host/warm.ts
    - src/guide/tell.ts
    - src/guide/tell.test.ts
    - src/guide/guide.ts
    - src/guide/blocks.ts
    - src/guide/ledger.ts
    - src/guide/ledger.test.ts

key-decisions:
  - "A file that matches HEAD after a command brings no break: it was committed or restored, and commit and CI judge it"
  - "A file the rules cannot read, before or after, is held against nobody"
  - "The diff check takes findingsOf, not judgeChanges, because an already changed file is compared by counts and its old text is not kept"
  - "A deadline or an error inside the diff check answers proceed with the existing degraded code no_rules; no code was added"

requirements-completed: []

coverage:
  - id: D1
    description: "A command is held only to uses it added, in a clean, dirty, new, deleted or renamed file, on a fake and a real linked worktree"
    requirement: GUIDE-09
    verification:
      - kind: integration
        ref: "src/host/diff-check.test.ts#a dirty file is held only to what was added"
        status: pass
      - kind: integration
        ref: "src/host/diff-check.test.ts#on a real source tree, a command is held to what it wrote in its own worktree"
        status: pass
    human_judgment: false
  - id: D2
    description: "A denied change written through the shell escalates at once, and Atlas changes no file"
    requirement: GUIDE-08
    verification:
      - kind: integration
        ref: "src/host/guide.test.ts#a shell write of a denied change escalates"
        status: pass
    human_judgment: false
  - id: D3
    description: "One hold at Stop, then an escalation, also for an equal payload and after a restart"
    requirement: GUIDE-09
    verification:
      - kind: unit
        ref: "src/guide/tell.test.ts#the second Stop lets the session end"
        status: pass
      - kind: unit
        ref: "src/guide/tell.test.ts#the hold and the open breaks survive a restart"
        status: pass
      - kind: integration
        ref: "src/host/guide.test.ts#two equal stops are decided twice"
        status: pass
    human_judgment: false
  - id: D4
    description: "Foreign changes, missing facts, an unconfirmed profile and a failing ledger or diff check hold no session"
    requirement: GUIDE-09
    verification:
      - kind: unit
        ref: "src/guide/tell.test.ts#a foreign change never holds a session"
        status: pass
      - kind: unit
        ref: "src/guide/tell.test.ts#missing facts never hold a session"
        status: pass
      - kind: integration
        ref: "src/host/guide.test.ts#a break written after the last command does not hold the session"
        status: pass
    human_judgment: false

duration: "about 15 min of implementation, plus reading before it"
completed: 2026-12-24
status: complete
---

# Phase 5 Plan 27: The diff check after commands and at Stop Summary

**The resident host now records the files before a shell command, redirects or escalates what the command added, holds a session once at Stop for breaks still open, and lists foreign changes without holding anyone for them.**

## Task commits

| Task | RED | GREEN |
| ---- | --- | ----- |
| 1. What changed between before and after | 2f336cf | d5e5a15 |
| 2. Held once at Stop | 10216da | 3b8c743 |
| 3. The Host runs the diff check | 506b228 | 06b87c9 |

Each RED run was recorded and checked (`check tdd-red-evidence`: `RED_EVIDENCE_OK`).

## Verification

- The three verify commands of the plan passed, each with typecheck and lint.
- `schema:check` passed.
- `src/guide`, `src/host`, `src/hook-adapters`, `verdict-parity`, `host-hook-e2e` and `first-block-e2e`: 673 of 673 passed.
- The full `npm test` was not run.

## What later plans must know

- **05-30:** the record of a command is keyed by the event `id`. The `after_action` event must carry the same `id` as the `before_action` command event. `eventId` hashes the event name, so the adapter must not pass `PostToolUse` to it unchanged.
- **05-29:** files a person or the host writes outside an edit event, such as the profile, are listed once as not from this session. `DiffCheck.letThrough` is the way to note a file as the session's own.
- **05-31:** `HostRulebook.judgeChanges(repo, changes, profile, lane)` judges given texts.
- `stop` and `after_action` are decided on every call. Both answer with `breaks` in the usual block shape, `already_written` and `elsewhere`.

## Decisions Made

See `key-decisions`. In addition:

- The record of a command holds the hash of every listed file. A clean file has no counts, and its old text is read from git by that hash. A changed file has its counts.
- `HEAD` is that of the worktree of the session, so a linked worktree is compared with its own commit.
- A named import is one use however often it is called, as in the judgement of an edit. A second call of an already imported name is not a new break.

## Deviations from Plan

**1. [Rule 1 - Bug] An open break keeps a baseline** (stated in the dispatch notes)
- **Issue:** a file with one old use, which a command added to and then corrected again, would still hold the key and would hold the session at Stop for the old use.
- **Fix:** optional `baseline` on `OpenBreak` in `src/guide/ledger.ts` and on `JudgedBreak`. A record without it keeps the old meaning. Tests in `ledger.test.ts`, `diff-check.test.ts` and `guide.test.ts`.
- **Commit:** d5e5a15

**2. [Rule 3 - Blocking] Files outside the plan's list**
- `src/host/warm.ts`: the wrapper around the rulebook passes `findingsOf` through behind the same bounded wait.
- `src/guide/blocks.ts`: `blockVerdict` takes the escalation threshold and reason, and `alreadyWritten`.
- `src/host/host.ts` was not changed.

**3. Interface differences from the plan's artifacts**
- `createDiffCheck` takes `findingsOf` where the plan named `judgeChanges`.
- `after` also returns `breaks`, `open` and `unread`; `atStop` also returns `unread` (open breaks in a file the rules cannot read now; they stay recorded and hold nobody).

The variable `failed` named in the dispatch notes is declared inside `guideFor`, which runs once per request, so two calls of `tell` at the same time do not share it. No change was needed.

## Known limits

- A single shell call that writes a break and commits it is not held by the diff check, because the file matches `HEAD` afterwards. Commit and CI judge it. The same rule keeps a pull or a checkout from being held against the session.
- An edit let through while the grammars are still loading is not noted, so its file is listed once at Stop as not from this session.
- The diff check compares the working tree. Changes outside a recorded command are listed and left to commit and CI.

## Threat surface

T-05-59, T-05-60 and T-05-61 are mitigated as the plan's threat model says. No new surface outside it. No package was installed.

## Known Stubs

None.

## TDD Gate Compliance

Each task has a `test(05-27)` commit before its `feat(05-27)` commit. The test commit of task 1 does not load without the module, which the recorded RED run replaced with an empty stub so that the tests failed on their assertions.

## Self-Check: PASSED

- `src/host/diff-check.ts` and `src/host/diff-check.test.ts` exist.
- 2f336cf, d5e5a15, 10216da, 3b8c743, 506b228 and 06b87c9 are ancestors of HEAD.
