---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 39
subsystem: code-map
tags: [history, hist-02, atlas_history, since, session, ledger]
status: complete
requires:
  - phase: 06-38
    provides: whenChanged, HISTORY_GAPS, atlas_history as a request with a result
  - phase: 06-14
    provides: ledger step 4
provides:
  - "atlas_history with `since` and gsd-atlas ask history --since: changed files, changed definitions and new commits, uncommitted changes included"
  - "ledger step 5, table session_starts, with Ledger.noteSessionStart and Ledger.sessionStart"
  - "changedSince and workingFiles in src/code-map, createSessionStarts in src/host/session-start.ts"
affects: [06-40, 06-42]
actuals:
  tokens: 42000
  tasks: 3
  commits: 7
plan_head_before: b38aee4b2072af8f852f50a8ed8759cb0df8a5c0
plan_head_after: b9274f51691bcc36c425da8a968265623980e332
requirements-completed: [HIST-02]
tech-stack:
  added: []
  patterns:
    - "a note that must hold the state from before a write is waited for by the reply that lets the write run, never taken afterwards"
    - "a start is a map from path to blob id, so a commit and a session are compared in one way"
key-files:
  created:
    - src/code-map/history/since.ts
    - src/code-map/history/since.test.ts
    - src/code-map/history/working.ts
    - src/host/session-start.ts
    - src/host/session-start.test.ts
  modified:
    - src/guide/ledger.ts
    - src/guide/ledger.test.ts
    - src/guide/index.ts
    - src/guide/schema.ts
    - src/guide/ask.ts
    - src/guide/tools.ts
    - src/code-map/index.ts
    - src/code-map/history/messages.ts
    - src/code-map/history/timeline.ts
    - src/host/guide.ts
    - src/host/guide.test.ts
    - src/host/code-map.ts
    - src/host/host.ts
    - src/cli/tool-commands.ts
    - src/mcp-shim/mcp.test.ts
    - schemas/gsd-atlas-guide.schema.json
    - scripts/timeline-e2e.test.ts
    - scripts/ste100-inventory.ts
    - docs/reference/cli.md
    - docs/reference/mcp.md
key-decisions:
  - "The session start and the event before a command wait for the note (at most 1.5 s); an edit hook starts no process (ADR 32 decision 8, proposed), so a session first heard of there keeps the commit only"
  - "A note that can hold changes of the session keeps the commit and no list of files, and the answer says that the files were not read"
  - "A start commit that is not an ancestor is compared all the same: files by difference of the two states, commits of the checked-out line that the start does not have, gap other_line"
  - "Symbols are compared by the text of each definition, so a definition that only moved is not listed"
  - "session_starts rows are never removed, as verdicts rows are not"
coverage:
  - id: D1
    description: "Each session start is noted once: commit, changed files with hashes, time"
    requirement: HIST-02
    verification:
      - kind: unit
        ref: "src/guide/ledger.test.ts#a session noted twice at once keeps the first commit"
        status: pass
      - kind: unit
        ref: "src/guide/ledger.test.ts#more than 2,000 changed files are noted by number"
        status: pass
      - kind: integration
        ref: "src/host/session-start.test.ts#where the first event is before a command, the start is noted before the reply lets the session go on"
        status: pass
    human_judgment: false
  - id: D2
    description: "A version 4 ledger is upgraded and keeps every row, also when two open it at once or a step is interrupted"
    requirement: HIST-02
    verification:
      - kind: unit
        ref: "src/guide/ledger.test.ts#a version 4 ledger keeps every row"
        status: pass
      - kind: unit
        ref: "src/guide/ledger.test.ts#a version 4 ledger opened by two at once is upgraded once"
        status: pass
      - kind: unit
        ref: "src/guide/ledger.test.ts#an upgrade that fails leaves the version 4 ledger usable"
        status: pass
    human_judgment: false
  - id: D3
    description: "What changed since a commit or a session, by file and by definition, with a defined answer for every kind of noted session"
    requirement: HIST-02
    verification:
      - kind: unit
        ref: "src/code-map/history/since.test.ts#a file changed again or taken back since the start is listed"
        status: pass
      - kind: unit
        ref: "src/code-map/history/since.test.ts#a session without its list of files says so"
        status: pass
      - kind: unit
        ref: "src/code-map/history/since.test.ts#a moved symbol is not a changed one"
        status: pass
    human_judgment: false
  - id: D4
    description: "atlas_history with since and gsd-atlas ask history --since give the same answer"
    requirement: HIST-02
    verification:
      - kind: e2e
        ref: "scripts/timeline-e2e.test.ts#since the start of this session"
        status: pass
    human_judgment: false
  - id: D5
    description: "The new texts that agents read are in Simplified Technical English"
    requirement: HIST-02
    verification:
      - kind: unit
        ref: "node --test scripts/ste100.test.ts"
        status: pass
    human_judgment: true
    rationale: "The test measures length and form only. Words and voice need the reviewer; the rows in 06-STE100-REVIEW.md are open."
duration: 29min or more (first to last task commit)
completed: 2026-12-30
---

# Phase 6 Plan 39: What changed since a commit or a session Summary

**`atlas_history` takes `since` (a commit or a session) and answers with the changed files, the changed definitions and the new commits, uncommitted changes included; the ledger (schema 5) notes where each session began.**

## Task Commits

| Task | RED | GREEN |
| --- | --- | --- |
| 1 Note where a session began | c57a3fe3 | 649272bc |
| 2 Compare with a commit or a session start | 45c2c340 | 9039c64f |
| 3 Ask for it | 61fdaf83 | ba3d238e |
| Fix: no process at an edit hook | | b9274f51 |

## TDD Gate Compliance

Each task has a `test` commit before its `feat` commit, and each RED record passed `check tdd-red-evidence`. Two first RED runs were invalid (a missing import; a reply that was not JSON) and were repaired before the RED commit.

## Verification

| Command | Result |
| --- | --- |
| Task 1: `node --test src/guide/ledger.test.ts src/host/guide.test.ts src/guide/tell.test.ts` | pass on the final code (part of a run of 244, with session-start, ste100 and docs-reference: 244 pass, 0 fail) |
| Task 2: `node --test src/code-map/history/since.test.ts scripts/ste100.test.ts` | pass (in the two full runs below) |
| Task 3: the five files of its verify command | pass, 0 fail (in the end-to-end run below) |
| `npm run schema:check`, `npm run typecheck`, `npm run lint` | pass |
| `node --test "src/**/*.test.ts"` | 6535 tests, 6533 pass, 1 skipped, 1 fail. The failure was "ask leaves the store and the ledger untouched", fixed in b9274f51; that file was then run again and passed. The run had a temporary `node_modules` link, now removed. |
| 34 test files of `scripts/` and three of `src/` | 471 tests, 470 pass, 1 fail: `linter-config.test.ts` reads `node_modules/eslint`, which a worktree does not have. With the link it passed 7 of 7. |

`npm test` was not run.

## Deviations from Plan

**1. [Rule 1 - Bug] The note ran git at an edit hook.** `first-block-e2e` (33 cases) and `host-hook-e2e` (1 case) failed: judging an edit starts no process. An edit hook now starts no note before it lets the edit through. A session first heard of at an edit has `dirty_files` null. The plan's truth "noted at its first event" holds for the commit, but the list of files is present only where the first event is the session start, a command, or a question. Fixed in b9274f51.

**2. [Rule 1 - Bug] A question now writes to the ledger.** The first question of a session notes its start after the answer. The case "ask leaves the store and the ledger untouched" now notes the session first, then holds that later questions write nothing. Changed in b9274f51.

**3. Hashes are not all from the snapshot.** The plan says that no file is read for the note. The snapshot holds indexed files only, and the answer is about all files. So a changed file outside the index is hashed, with kept hashes.

**4. Files outside `files_modified`:** see `key-files`. `src/host/session-start.ts` and `src/code-map/history/working.ts` are new. Nothing was changed in `src/fact-store`, `src/query`, `src/code-map/alpha`, `src/code-map/touch.ts`, `complete.ts`, `src/tenant` or `scripts/code-map-e2e.test.ts`.

## Behavior to know

- Atlas now takes one look (git listing and hashing of changed files) for each new session in every repository where it hears of one, with a confirmed profile or without one. The ledger keeps the paths and hashes of those files. No log, recorder or error text gets them.
- `session_starts` grows by one row for each worktree and session, and nothing removes rows. A row is usually below 1 KB, and about 250 KB at 2,000 paths.
- The MCP server passes no session id, so `since: session` needs `session` in the question. On the command line, `--since session` answers `since_no_session`.
- With MCP only (no hooks), the note runs after the first answer. A write that comes at once after it can be part of the start.
- `ask history --since` needs an index, as `ask history` does.
- `listTree` and blob reads follow `refs/replace`, and the history walk does not.
- A sparse checkout would show files that are not checked out as deleted. This was not tested.
- Definitions cannot be compared where the content at the start was never in git (gap `symbols_uncompared`).

## Texts for the reviewer

Rows with the result "open" are in `06-STE100-REVIEW.md`: 13 new `HISTORY_GAPS`, 7 `SINCE_TEXTS`, the description of `since`, `SINCE_RULE`, one sentence of the `atlas_history` description, the usage line of `ask`, and the new parts of `cli.md` and `mcp.md`.

## Known Stubs

None.

## Later work

- 06-42: parity case for `ask history --since`, CHANGELOG, and the ADR 34 amendment.
- A rule to remove old `session_starts` rows.
- `README.md` and `docs/explanation/` do not say that Atlas keeps paths of changed files in the ledger.

## Self-Check: PASSED

The five new files and the seven commits are present. The coverage block has no error.
