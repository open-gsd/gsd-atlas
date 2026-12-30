---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 37
subsystem: source-tree
tags: [git, history, hist-04, cache, streaming, backpressure]
requires:
  - phase: 06-36
    provides: the three git log forms of the Command Runner gate and LOG_FORMATS
  - phase: 06-12
    provides: the Source Tree seam that this plan extends
provides:
  - "SourceTree.timeline: the commits of a file or a line range, newest first, across renames, kept in memory"
  - "SourceTree.walk: one stream over the commits that are not merges, with each file's blob before and after"
  - "CommandSpec.maxUnreadBytes: a bound on the output of stream() that waits for its reader"
  - "TIMELINE_LIMITS and the types PastCommit, Timeline, TimelineQuestion, WalkedCommit, ChangedFile, WalkQuestion"
affects: [06-38, 06-39, replay, commit-cases]
actuals:
  tokens: 241799
  basis: touched
  tasks: 2
  commits: 8
plan_head_before: 835655050f4a1de3dc783cb394e956063db94a85
plan_head_after: 9544cd99ba28ee61161c90015bfa5093ccb4bc59
tech-stack:
  added: []
  patterns:
    - "one shared run for equal questions, ended only when the last caller stops"
    - "NUL-delimited git output parsed as a stream; a commit is given when it is known to be whole"
    - "backpressure by pausing the child's stdout pipe, never the process"
key-files:
  created:
    - src/source-tree/timeline.ts
    - src/source-tree/timeline.test.ts
    - src/source-tree/walk.ts
    - src/source-tree/walk.test.ts
  modified:
    - src/source-tree/types.ts
    - src/source-tree/real.ts
    - src/source-tree/fake.ts
    - src/source-tree/contract.ts
    - src/source-tree/index.ts
    - src/command-runner/real.ts
    - src/command-runner/real.test.ts
    - src/command-runner/spec.ts
    - src/command-runner/index.ts
    - src/indexer/harness.test.ts
    - src/indexer/indexer.test.ts
key-decisions:
  - "History runs set GIT_NO_REPLACE_OBJECTS=1 beside GIT_LITERAL_PATHSPECS=1; the gate allows it, so a replace ref does not change what a commit id shows"
  - "A line range of a path that the commit does not have is told apart by the commit's tree, not by git's words; every other refusal is an error"
  - "The history cache is one per Source Tree and is shared by the views of during()"
  - "A stream is bounded only when its spec says so (maxUnreadBytes); the walk sets 1 MiB, and every other stream behaves as before"
  - "In the walk a link or a submodule side counts as no file, as listTree skips both"
requirements-completed: [HIST-04]
coverage:
  - id: D1
    description: "Commits of a file or a line range, newest first, across renames, with the limit and ended"
    requirement: HIST-04
    verification:
      - kind: integration
        ref: "src/source-tree/timeline.test.ts#a rename is followed"
        status: pass
      - kind: integration
        ref: "src/source-tree/source-tree.test.ts#timeline contract cases, real and fake"
        status: pass
    human_judgment: false
  - id: D2
    description: "Answers kept in memory by commit; equal questions share one git run; a stopped question keeps nothing"
    requirement: HIST-04
    verification:
      - kind: integration
        ref: "src/source-tree/timeline.test.ts#two equal questions at once start git once"
        status: pass
      - kind: integration
        ref: "src/source-tree/timeline.test.ts#a stopped question leaves nothing half kept"
        status: pass
    human_judgment: false
  - id: D3
    description: "One walk over past commits that are not merges, with blobs before and after, the same for real and fake"
    requirement: HIST-04
    verification:
      - kind: integration
        ref: "src/source-tree/walk.test.ts"
        status: pass
      - kind: integration
        ref: "src/source-tree/source-tree.test.ts#walk contract cases, real and fake"
        status: pass
    human_judgment: false
  - id: D4
    description: "6,000 commits are read as a stream and memory does not grow with the number of commits (backstop)"
    requirement: HIST-04
    verification:
      - kind: unit
        ref: "src/source-tree/walk.test.ts#memory does not grow with the number of commits"
        status: pass
      - kind: integration
        ref: "src/source-tree/walk.test.ts#reads a history of 6,000 commits whole"
        status: pass
      - kind: integration
        ref: "src/source-tree/walk.test.ts#a reader that is slower than git keeps what waits bounded"
        status: pass
      - kind: integration
        ref: "src/command-runner/real.test.ts#holds no more than the bound and one chunk while the caller waits, and gives every byte in the end"
        status: pass
    human_judgment: false
  - id: D5
    description: "No name or address of a person is read"
    verification:
      - kind: integration
        ref: "src/source-tree/timeline.test.ts#no name of a person is read"
        status: pass
      - kind: integration
        ref: "src/source-tree/walk.test.ts#reads no name of a person, and works with 64-character ids"
        status: pass
    human_judgment: false
  - id: D6
    description: "No history answer is written to disk"
    verification: []
    human_judgment: true
    rationale: "By construction: timeline.ts and walk.ts import no file system or store module and keep answers in a Map. No test observes the disk."
duration: 25min
completed: 2026-12-30
status: complete
---

# Phase 06 Plan 37: Timeline and walk in the Source Tree Summary

**Source Tree now answers when a file or a line range changed, and streams one walk over past commits with blob ids, both from the gate's three git log forms.**

## Task Commits

1. **Task 1: commits of a file and of a line range** - `900b99bd` (test), `8fd80395` (feat)
2. **Task 2: the walk, one contract for real and fake** - `74bf1d56` (test), `71156c9b` (feat), `4866dca4` (test)
3. **Follow-up: a bound on unread stream output** (asked by the orchestrator, to close the memory must-have) - `63ed437b` (test), `9544cd99` (feat)

## TDD Record

| Task | RED run | Verdict | semanticAssessment |
|------|---------|---------|--------------------|
| 1 | timeline.test.ts: 15 tests, 15 fail | RED_EVIDENCE_OK | The target failed on the assertion that Source Tree has a timeline method, which was missing |
| 2 | walk.test.ts: 11 tests, 11 fail | RED_EVIDENCE_OK | The target failed on the assertion that Source Tree has a walk method, which was missing |
| Follow-up | real.test.ts, the target case alone: 1 fail | RED_EVIDENCE_OK | 8,388,608 bytes were held for a bound of 262,144: the runner had no bound |

The contract cases were committed with each RED commit and were first run in GREEN. No REFACTOR commit.

In the follow-up's RED run, two more cases failed: leaving the loop did not end a child (ended by the test's timeout), and a slow reader of the walk had 8,279,182 bytes waiting. The first evidence record, over the whole file, was rejected (`invalid_record`) because of that timeout; the accepted one runs the target case alone. The other six new cases already passed and guard behavior that must stay.

## Verification

At `9544cd99`:

- Task 1 verify: `node --test src/source-tree/timeline.test.ts src/source-tree/source-tree.test.ts` 259 pass, 0 fail.
- Task 2 verify: `node --test src/source-tree/walk.test.ts src/source-tree/source-tree.test.ts src/source-tree/timeline.test.ts` 271 pass, 0 fail.
- Tests of source-tree, indexer and lint: 775 pass, 0 fail.
- `npm run typecheck` and `npm run lint` exit 0; `npm run schema:check` reports all three schemas current.
- Tests of command-runner (456) and precise-resolver (247) pass, run on the same runner code before the walk test's last case was added.
- Plan key link and the three artifacts verified with gsd-tools (before the follow-up).
- Only Node 26.15.1 on macOS was run here; CI's Node 24, Linux and Windows were not.
- `npm test` was not run, as the dispatch brief says.

Measured peaks of unread output: 327,680 bytes for a bound of 262,144 (the bound and one 64 KiB chunk); 1,052,100 bytes for the walk's bound of 1,048,576, of 8,348,893 bytes printed.

## Deviations from Plan

**1. [Rule 3 - Blocking] Two test wrappers of SourceTree**
- **Found during:** Tasks 1 and 2 (typecheck)
- **Issue:** `recordingTree` in `src/indexer/harness.test.ts` and `src/indexer/indexer.test.ts` lists every method of the interface.
- **Fix:** each passes `timeline` and `walk` on. Both files are outside `files_modified`.

**2. Follow-up outside the plan's files: src/command-runner**
- The orchestrator asked for it after the first report, to make the truth "memory does not grow with the number of commits" hold for a reader that is slower than git.
- `bufferedStdoutBytes` is now exported by `src/command-runner/index.ts`, because the walk's test may not import `real.ts`.

**3. [Rule 2] Replace refs switched off for history runs**
- The dispatch notes asked for this where the gate allows it. No other git read of Atlas does it (see Known Limits 6).

## Known Limits

1. **A walk taken by hand.** git now waits for its reader. A caller that stops reading a walk without `return()` (which `for await` calls) leaves a waiting git until the look's signal is raised or the process ends.
2. **`ended: true` means git's output ended,** not that nothing came before: a very small `diff.renameLimit` can end a history at a rename with edits, and a shallow clone ends where it was cut. The type's comment says so.
3. **Shallow clone:** the oldest commit of the walk has every file as added.
4. **Merges:** a change made only in a merge commit is in no walked commit. The order is git's own (by commit date).
5. **Cache:** bounded by 500 answers, not by bytes. It is not dropped when a shallow clone is deepened or a diff setting changes while the process lives.
6. **Replace refs:** `readMany`, `readBlobs` and `listTree` still follow them; the history runs do not.
7. **Paths that are not UTF-8** come with replacement characters, as from `listTree`.
8. The fake follows a rename only when the content stayed the same.

## What Later Plans Must Know

- **06-38:** a line range does not list a commit that only renamed the file. A span that starts after the last line, or a directory with a span, throws `git_failed`; a path that the commit does not have gives an empty list. The span's line numbers come from a blob that may differ from what git reads under a replace ref (limit 6). `subject` is untrusted text of any length: cap it where it is shown (T-06-82). `commits.length` is at most 1,000, and with `ended: false` it is not the total.
- **06-39, Replay, Commit Cases:** leave the walk with `for await` or call `return()`. The walk has no `since`; a caller leaves the loop, which is not the same as a `since..until` range once history has branches. A rename is a deleted and an added path. The walk has no time limit.

## For Later Work

- An ADR 4 amendment could record `maxUnreadBytes`; no page says how unread stream output is held, so none was changed.
- `GIT_NO_REPLACE_OBJECTS` for the other Source Tree reads.

## Issues Encountered

The Memtrace-first guard blocked direct reads of indexed source files and no Memtrace tool was available; CodeGraph was used, as the guard says.

## User Setup Required

None.

## Self-Check: PASSED

- The four created files exist.
- `900b99bd`, `8fd80395`, `74bf1d56`, `71156c9b`, `4866dca4`, `63ed437b` and `9544cd99` are ancestors of HEAD.
