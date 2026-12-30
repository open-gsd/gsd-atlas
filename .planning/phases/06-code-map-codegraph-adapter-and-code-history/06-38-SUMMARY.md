---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 38
subsystem: code-map
tags: [history, hist-01, atlas_history, symbols, cursor]
status: complete
requires:
  - phase: 06-37
    provides: SourceTree.timeline, the commits of a file or a line range
provides:
  - "atlas_history and gsd-atlas ask history: the 10 newest commits of a file or a symbol, with a cursor"
  - "whenChanged, definitionsIn, HISTORY_GAPS and CURSOR_REFUSED in src/code-map"
  - "answer schema gsd-atlas.when-changed/1, as the result of gsd-atlas.answer/1"
affects: [06-39, 06-42]
actuals:
  tokens: 140000
  basis: touched
  tasks: 3
  commits: 7
plan_head_before: fa66d5c376aa169417f3c4d374762dac5be4fe2a
plan_head_after: 53f1aaf6490ae74f270dfaf8a856d90aa9784b39
requirements-completed: [HIST-01]
tech-stack:
  added: []
  patterns:
    - "a cursor picks one list of the question it was made for; no path is read from it"
    - "the lines of a symbol are taken from the file of the commit, not of the working tree"
key-files:
  created:
    - src/code-map/history/timeline.ts
    - src/code-map/history/timeline.test.ts
    - src/code-map/history/messages.ts
    - scripts/timeline-e2e.test.ts
  modified:
    - src/code-map/index.ts
    - src/host/code-map.ts
    - src/host/guide.ts
    - src/host/host.ts
    - src/guide/schema.ts
    - src/guide/tools.ts
    - src/guide/tools.test.ts
    - src/mcp-shim/server.ts
    - src/cli/tool-commands.ts
    - scripts/parity.test.ts
    - scripts/ste100-inventory.ts
    - skills/gsd-atlas/SKILL.md
    - docs/reference/cli.md
    - docs/reference/mcp.md
    - docs/reference/alpha-limitations.md
    - README.md
key-decisions:
  - "A symbol list starts at the commit where the qualified name is new; git follows the lines into the older name, and those commits are left out"
  - "atlas_history is a request kind of its own that is not recorded and gets no answer_id, so the tool and the command line print equal text"
  - "Where the answer is larger than budget_tokens, each list shows fewer than 10 commits and its cursor goes on after them"
  - "A commit message stands in untrusted_text under the full id of its commit, cut at 200 characters and marked cut"
coverage:
  - id: D1
    description: "atlas_history gives the 10 newest commits of a file with id, date and message, the total and a cursor that a later commit does not move"
    requirement: HIST-01
    verification:
      - kind: integration
        ref: "scripts/timeline-e2e.test.ts#atlas_history gives the latest commits of a file, ten at a time"
        status: pass
    human_judgment: false
  - id: D2
    description: "Uncommitted, staged, deleted, renamed, untracked and unknown files each say what the list does not have"
    requirement: HIST-01
    verification:
      - kind: integration
        ref: "scripts/timeline-e2e.test.ts#a file with an uncommitted change says so"
        status: pass
      - kind: integration
        ref: "scripts/timeline-e2e.test.ts#a file that is not committed has no commit, and the answer says it"
        status: pass
    human_judgment: false
  - id: D3
    description: "A symbol is followed by the lines it has in the commit; rename, two files, two of one name, no commit and git without line history"
    requirement: HIST-01
    verification:
      - kind: integration
        ref: "src/code-map/history/timeline.test.ts#the span is the one in the commit"
        status: pass
      - kind: integration
        ref: "src/code-map/history/timeline.test.ts"
        status: pass
      - kind: integration
        ref: "scripts/timeline-e2e.test.ts#atlas_history follows a symbol by the lines it has in the commit"
        status: pass
    human_judgment: false
  - id: D4
    description: "gsd-atlas ask history prints the same text as atlas_history, for a file, a next page and a symbol"
    requirement: HIST-01
    verification:
      - kind: e2e
        ref: "scripts/timeline-e2e.test.ts#tool and CLI give the same history answer"
        status: pass
    human_judgment: false
  - id: D5
    description: "Two questions at once each get the whole answer that they get alone"
    requirement: HIST-01
    verification:
      - kind: integration
        ref: "scripts/timeline-e2e.test.ts#two questions at once each get a whole answer"
        status: pass
    human_judgment: false
  - id: D6
    description: "No author name or address is in an answer, a long message that poses as an instruction is cut and fenced, and a cursor of another question is refused (T-06-84 to T-06-86)"
    verification:
      - kind: integration
        ref: "scripts/timeline-e2e.test.ts#atlas_history gives the latest commits of a file, ten at a time"
        status: pass
      - kind: integration
        ref: "src/code-map/history/timeline.test.ts#pages a symbol ten at a time"
        status: pass
    human_judgment: false
  - id: D7
    description: "A history that git cut, a shallow clone, and git that gives no history are said (stubbed git and clone state)"
    verification:
      - kind: integration
        ref: "src/code-map/history/timeline.test.ts#says that git did not give all commits, and that a clone is shallow"
        status: pass
      - kind: integration
        ref: "src/code-map/history/timeline.test.ts#says that git gave no history"
        status: pass
    human_judgment: false
  - id: D8
    description: "New and changed texts that agents read"
    verification:
      - kind: unit
        ref: "scripts/ste100.test.ts"
        status: pass
    human_judgment: true
    rationale: "The test measures form only. The reviewer result of the rows in 06-STE100-REVIEW.md is open."
---

# Phase 6 Plan 38: atlas_history tells when a file or a symbol changed

`atlas_history` and `gsd-atlas ask history` give the 10 newest commits of a file or a symbol, newest first, with a
cursor, the number of commits where git gave all of them, and a sentence for each thing the list does not have.

## Tasks

| Task | Commits |
|------|---------|
| 1 (tracer): a file | 35ebefba (RED), 1e83666d |
| 2: a symbol | 389e8721 (RED), 305381c3 |
| 3: the command line, server instructions, skill, pages | 14309dc0 |
| Own fix after the tasks, and the review rows | 269f5722, 53f1aaf6 |

Tracer gate: the verify command of Task 1 passed on the content of 1e83666d. Tracer verified end-to-end.

## TDD record

- Task 1: `check tdd-red-evidence` gave `RED_EVIDENCE_OK` (4 tests, 4 failed). The target failed because
  `atlas_history` answered `not_built`, so the failure was the absent behavior.
- Task 2: `RED_EVIDENCE_OK` (11 tests, 9 failed). The target failed because a symbol gave no list. The 2 tests that
  passed are about gaps of a file, which Task 1 had made.
- No refactor commit.

## Verification

- Task 1 command and `scripts/ste100.test.ts`: 134 pass, 0 fail; typecheck clean.
- `src/guide/context.test.ts`, `ask.test.ts`, `tell.test.ts`, `src/code-map/*.test.ts`, boundaries: 449 pass, 0 fail.
- Task 2 command: 41 pass, 0 fail; typecheck and lint clean.
- Task 3 command: 148 pass, 0 fail; `schema:check` current; typecheck and lint clean.
- `scripts/parity.test.ts`, `mcp-stdio.test.ts`, `cli-e2e.test.ts` after Task 3: 47 pass, 0 fail.
- After 269f5722: `timeline-e2e` 6 pass; `timeline.test.ts`, `ste100`, `src/host/guide.test.ts`, boundaries 259 pass; typecheck
  and lint clean.
- `npm test` was not run: the orchestrator runs it.

## Deviations from Plan

**1. [Rule 3] `src/host/host.ts`** (not in `files_modified`): the wiring to the Tenant, the kept Source Tree and the
module host is there.

**2. [Rule 2] `scripts/ste100-inventory.ts`**: the two new tables are in it, so the test measures them.

**3. [Rule 2] `README.md` and `docs/reference/alpha-limitations.md`**: each said that `atlas_history` answers
`not_built`, which is false after this plan.

**4. [Rule 1] 269f5722**: the kept Source Tree now goes when the module host goes; a gap of a symbol list names its
file.

**5. Schema**: `npm run schema:build` changed nothing, so no schema file was committed.

**6. Beyond the behaviors of the plan**: the answer is cut to `budget_tokens`; gaps for a folder, a path outside the
repository, a line number, a branch without commits and a shallow clone.

## New and changed texts for agents

All are in `06-STE100-REVIEW.md` with reviewer result `open`: the description of `atlas_history`, the 21 sentences of
`HISTORY_GAPS`, `CURSOR_REFUSED`, two server instructions, `skills/gsd-atlas/SKILL.md`, two usage lines, and the changed
places in `docs/reference/mcp.md`, `cli.md`, `alpha-limitations.md` and `README.md`.

## Limits that stay

- The file of a commit is read with `readMany`, which follows `refs/replace`; `git log` does not. In a repository with a
  replace ref, the lines of a symbol can be taken from another content than the one git walks.
- The history of a line range leaves out a commit that only renames the file.
- The shallow-clone sentence is tested with a stub, not against a real shallow clone.
- No signal stops a history question. git is bounded by `TIMELINE_LIMITS.waitMs`, and the answer is built whole or not
  at all. No test stops one.
- In a sparse checkout, a committed file that is not checked out is reported with `not_in_working_tree` and
  `uncommitted: true`.
- With symbols and several paths, the paths do not restrict the symbols (`refsOf`, as for `atlas_impact`).
- `uncommitted` on a later page is compared with the commit checked out then, while the list is of the commit of the
  first page.

## For later plans

- 06-39: `WhenQuestion` (src/host/code-map.ts) and `ChangeQuestion` (src/code-map/history/timeline.ts) are where `since`
  goes. New gap codes go into `HISTORY_GAPS`, which the text inventory already reads. The wrapper in `whenChangedRequest`
  (src/host/host.ts) keeps the module host alive for the whole question.
- 06-42: the reference pages say only what the tool answers. The fields of the result (`lists[]` with `path`, `symbol`,
  `commits[]` of `id`, `date`, `text_ref`, `cut`, then `total`, `uncommitted`, `cursor`; and `gaps[]`), the parity cases,
  the CHANGELOG entry and the ADR 34 amendment are not written here.

## Known Stubs

None.

## Self-Check: PASSED
