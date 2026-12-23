---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: 19
subsystem: api
tags: [hook-adapters, claude-code, xcode, block-text, host, escalation]

requires:
  - phase: 05-14
    provides: "several breaks, escalation, and the optional `target`, `key`, `allow` and `draft` of a judged break"
  - phase: 05-15
    provides: "`applyChange(current, change)` in src/host/changes.ts"
  - phase: 05-45
    provides: "`judgeOnce`, the shared and failed judgements, and the first-block end-to-end harness"
provides:
  - "`renderBlock(verdict, { maxChars })` and `cut` in src/hook-adapters/block-text.ts"
  - "`toTellEvent` sends `changes` for `Edit`, `MultiEdit` and Xcode's write tools"
  - "The host judges the file an event would leave behind, and passes path, key and allow command of each break"
affects: ["05-20", "05-30", "05-34", "05-36", "Phase 9"]

actuals:
  tokens: 13400
  tasks: 3
  commits: 6

commits: 6
plan_head_before: 8fd9a266dba07f9273d2cb31ac2d6ad89e37eecf
plan_head_after: bc29442b065fdaddc49e0fa7b1855af5150b5e42

tech-stack:
  added: []
  patterns:
    - "A block's text is rendered to a room: an adapter whose output grows when escaped renders again with less room instead of cutting the finished text"

key-files:
  created:
    - src/hook-adapters/block-text.ts
    - src/hook-adapters/block-text.test.ts
    - src/hook-adapters/__fixtures__/claude-code/pre-tool-use-xcode-write.json
    - src/hook-adapters/__fixtures__/claude-code/pre-tool-use-xcode-update.json
  modified:
    - src/hook-adapters/claude-code.ts
    - src/hook-adapters/claude-code.test.ts
    - src/host/rulebook.ts
    - scripts/first-block-e2e.test.ts

key-decisions:
  - "An edit event sends `changes` and no `proposed_content`, so a large edit is not sent twice over the 1 MiB socket limit"
  - "An edit with an empty old text is sent as a write; further edits of the same call follow as a second change of the same file"
  - "A moved file is compared at its new path with its old text, so a move adds no use (D-02)"
  - "A current file too large to read is listed as unchecked (`file_too_large`) and does not block"
  - "A verdict without `draft_path` names the folder okf/atlas/drafts/exceptions/"

requirements-completed: []

coverage:
  - id: D1
    description: "An Edit, a MultiEdit and synthetic Xcode writes are judged on the resulting file and denied, and the compliant retry passes, with no process started"
    requirement: GUIDE-05
    verification:
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#an Edit is judged on the whole file"
        status: pass
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#a MultiEdit is denied once for all of its edits"
        status: pass
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#Xcode's write tools are judged like file edits"
        status: pass
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#a path outside the worktree is neither read nor judged"
        status: pass
    human_judgment: false
  - id: D2
    description: "A block gives every new break, the approved way first, and is cut after a whole break"
    requirement: GUIDE-06
    verification:
      - kind: unit
        ref: "src/hook-adapters/block-text.test.ts#the approved way comes first"
        status: pass
      - kind: unit
        ref: "src/hook-adapters/block-text.test.ts#a long block is cut after a whole break and says how many are left"
        status: pass
    human_judgment: true
    rationale: "The tests fix the exact text; whether an agent acts well on it needs a reading by a person."
  - id: D3
    description: "The third attempt gives the escalation text and the allow command, also after a restart of the host"
    requirement: GUIDE-05
    verification:
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#the third attempt escalates after a restart"
        status: pass
    human_judgment: false
  - id: D4
    description: "Xcode's write tools are read from payloads whose field names are assumed"
    verification:
      - kind: unit
        ref: "src/hook-adapters/claude-code.test.ts#an Xcode write is an edit"
        status: pass
    human_judgment: true
    rationale: "No real Xcode payload was seen. Phase 9 tries them on a Mac."

duration: 12min
completed: 2026-12-23
status: complete
---

# Phase 05 Plan 19: The whole file is judged, and the block says what to do first Summary

**Every Claude Code file edit, and every Xcode write the adapter can read, is now judged on the file it would leave behind, and one renderer writes the block with the approved way first.**

## Performance

- **Duration:** about 12 min. The start time was not recorded; the first commit is at 22:27Z and the summary at about 22:36Z
- **Completed:** 2026-12-23
- **Tasks:** 3
- **Files modified:** 8

## Task Commits

1. **Task 1: edits and Xcode writes carry what they change** - `b02f86f` (test, RED), `01dc91a` (feat, GREEN)
2. **Task 2: the block text** - `ff8d5ce` (test, RED), `719bacf` (feat, GREEN)
3. **Task 3: the host judges the resulting file** - `eadf77e` (test, RED), `bc29442` (feat, GREEN)

## TDD Gate Compliance

Each task has a `test` commit before its `feat` commit. No refactor commit was needed. Each record gave `RED_EVIDENCE_OK`, and in each the target ran and failed on its planned assertion.

- **Task 1:** target `an Edit carries its old and new text`, 24 tests, 8 failing: the event held a fragment and no changes.
- **Task 2:** target `the approved way comes first`, 7 tests, 7 failing against a stub `renderBlock` that returns an empty text.
- **Task 3:** target `an Edit is judged on the whole file`, 21 tests, 5 failing: the edit went ahead. The cases for an edit that does not fit, a read and a path outside the worktree passed already and guard behaviour that existed.

## Verification

- Task 1 command (`claude-code.test.ts`, `hook-command.test.ts`, typecheck, lint): 35 pass.
- Task 2 command (`block-text`, `claude-code`, `hook-roundtrip` tests, typecheck, lint): 37 pass.
- Task 3 command (`first-block-e2e`, `host-hook-e2e`, `src/host/guide.test.ts`, typecheck, lint): 45 pass. The first-block file holds 21 tests.
- Also: the `hook-adapters`, `host`, `guide`, `bin` and boundary tests with the hook, parity, alpha-verdict and docs-reference scripts: 879 pass. `npm run schema:check`: current.
- `npm test` was not run; the orchestrator runs it after the merge. No test was unstable.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] An edit that creates a file, followed by further edits**
- **Found during:** Task 1
- **Issue:** A change cannot carry an empty old text, so a `MultiEdit` that creates a file and then edits it could not be described.
- **Fix:** A `write` change followed by an `edit` change of the same file; the host applies them in order.
- **Committed in:** `01dc91a`, `bc29442`

**2. [Rule 2 - Missing critical] A current file too large to read**
- **Found during:** Task 3 (noted by plan 05-45)
- **Issue:** It was not judged and nothing was listed as unchecked.
- **Fix:** `atlas/experimental-api` is listed with `file_too_large`. The id is written in `src/host/rulebook.ts`; a later rule that reads file text has to be added there or the reason moved into the judge.
- **Committed in:** `bc29442`

**Total deviations:** 2 auto-fixed (2 missing critical). No file outside `files_modified` changed.

## Left open

- **A file that exists and is not readable for another reason** (a symbolic link, a directory, a file without read permission, a link that leads outside) is still not judged and nothing is listed. No reason of the phase contracts fits.
- **A move from a file the analyser does not read** to one it does (for example `notes.txt` to `notes.ts`) is not seen as adding a use.
- **A removed guard** (D-02) is not tested: guards are not analysed yet (plan 05-17).

## Notes for later plans

- **05-20:** `renderBlock` already uses `draft_path`. With several breaks the exception line names the draft for break 1.
- **05-30:** until the installed matcher includes the Xcode tools, no Xcode call reaches Atlas. The adapter reads `mcp__<server>__Xcode(Write|Update|MV|RM)`. `toPreToolUseResponse` and `renderBlock` are ready for the texts of `PostToolUse`.
- **05-34:** import `renderBlock` from `./block-text.ts`. It keeps its result within `maxChars`; render again with less room if the JSON body is over the host's limit.
- **The message of a cut block** points to `gsd-atlas ask check`, as the plan says. `check` is not among `BUILT_INTENTS` yet, so a later plan has to build it.
- **Phase 9, Xcode:** field names are assumed. If a tool names a file by a path that is not the one on disk, a write is judged as a new file, so a use the real file already holds would block, and an edit is not judged. Check this first on the Mac.

## Issues Encountered

A user guard refused a plain read and a script rewrite of indexed source. The agent looked the files up through CodeGraph and changed them with the edit tools.

## User Setup Required

None.

## Known Stubs

None.

## Next Phase Readiness

GUIDE-05 and GUIDE-06 are shared with plans that have no summary yet, so REQUIREMENTS.md is unchanged.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-23*

## Self-Check: PASSED

The created and modified files exist and the six commits are ancestors of HEAD.
