---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: 05
subsystem: database
tags: [sqlite, session-ledger, migration, guide]

requires: []
provides:
  - "Session ledger schema 3, reached from version 2 by CREATE TABLE statements only"
  - "Ledger.settle and Ledger.repeats: redirect counts per rule and target, and per rule, without the agent id"
  - "Pre-command snapshots, open breaks, the Stop hold, session files, one-time notices and surfaces seen, all on disk"
affects: ["05-14", "05-27", "05-38", "05-46"]

actuals:
  tokens: 9548
  tasks: 2
  commits: 4

commits: 4
plan_head_before: d87b397db1d77c4cc9b50b1e590fdf5a90a5970e
plan_head_after: c8bc037ccbb8db7abe6a84dcabcc766615b0ec3e

tech-stack:
  added: []
  patterns:
    - "Ledger upgrades are ordered steps in STEPS, each in one transaction that re-reads the version under the write lock"
    - "Stored JSON is written and read through a zod schema: unnamed fields are not stored, a wrong shape reads as absent"

key-files:
  created: []
  modified:
    - src/guide/ledger.ts
    - src/guide/ledger.test.ts

key-decisions:
  - "All seven new tables are made in the first commit that writes version 3, so version 3 has one definition"
  - "One event counts a rule and target once, so two breaks under one rule in one file are one attempt"
  - "A snapshot file has breaks: null when it matched the last commit and a list (maybe empty) when it did not"
  - "surfaces() gives the last time seen; the first time is stored in the table only"

requirements-completed: [GUIDE-08]

coverage:
  - id: D1
    description: "A version 2 ledger upgrades to 3 with every verdict kept; two openers upgrade once; a failed step leaves version 2; a newer file is refused unchanged"
    requirement: "GUIDE-08"
    verification:
      - kind: unit
        ref: "src/guide/ledger.test.ts#a version 2 ledger keeps its verdicts"
        status: pass
      - kind: unit
        ref: "src/guide/ledger.test.ts#a version 2 ledger opened by two at once is upgraded once"
        status: pass
      - kind: unit
        ref: "src/guide/ledger.test.ts#an upgrade that fails leaves the version 2 ledger as it was"
        status: pass
      - kind: unit
        ref: "src/guide/ledger.test.ts#a ledger written by a newer Atlas is refused, not changed"
        status: pass
    human_judgment: false
  - id: D2
    description: "Repeat counts written with the verdict in one transaction, kept across a reopen, shared by subagents, not added to by a replay"
    requirement: "GUIDE-08"
    verification:
      - kind: unit
        ref: "src/guide/ledger.test.ts#repeats survive a reopen"
        status: pass
      - kind: unit
        ref: "src/guide/ledger.test.ts#a replayed event is not counted"
        status: pass
      - kind: unit
        ref: "src/guide/ledger.test.ts#a verdict and its counts are written together"
        status: pass
    human_judgment: false
  - id: D3
    description: "Snapshots, open breaks, Stop hold, session files, notices and surfaces kept on disk, with no source text"
    verification:
      - kind: unit
        ref: "src/guide/ledger.test.ts#a snapshot is taken once"
        status: pass
      - kind: unit
        ref: "src/guide/ledger.test.ts#open breaks survive a reopen"
        status: pass
      - kind: unit
        ref: "src/guide/ledger.test.ts#a session knows the files it left"
        status: pass
      - kind: unit
        ref: "src/guide/ledger.test.ts#only the named fields of a snapshot and of an open break are stored, so no source text gets in"
        status: pass
    human_judgment: false

completed: 2026-12-23
status: complete
---

# Phase 5 Plan 05: Session ledger schema 3 Summary

**The session ledger now keeps repeat counts, pre-command snapshots, open breaks and what was already said across a host restart, upgrading a version 2 file without touching its verdicts.**

## Performance

- **Duration:** the start time was not recorded; the first commit is at 21:39Z and the last at about 21:43Z
- **Tasks:** 2
- **Files modified:** 2

## Accomplishments

- Schema 3 adds `redirects`, `snapshots`, `open_breaks`, `stop_holds`, `session_files`, `notices` and `surfaces`.
- `settle` stores a verdict and its counts in one transaction; `put` calls it with no redirects.
- The methods the plan lists are on `Ledger`, with types `Redirected`, `Repeats`, `Snapshot`, `OpenBreak` and `SessionFile`.

## Task Commits

1. **Task 1, RED** - `c63f3fb` (test)
2. **Task 1, GREEN** - `7e5caf4` (feat)
3. **Task 2, RED** - `fba3ed9` (test)
4. **Task 2, GREEN** - `c8bc037` (feat)

## TDD evidence

- **Task 1 RED:** `node --test --test-reporter=tap src/guide/ledger.test.ts`, exit 1, target `a version 2 ledger keeps its verdicts`, `RED_EVIDENCE_OK`. It failed on the planned assertion (`user_version` 2, expected 3).
- **Task 2 RED:** same command, exit 1, target `a snapshot is taken once`, `RED_EVIDENCE_OK`. It failed at the call to the planned method, which did not exist.
- **GREEN:** 30 of 30 ledger tests pass. No refactor commit.

## Verification

- `node --test src/guide/ledger.test.ts`: 30 pass.
- `npm run typecheck`, `npm run lint`, `npm run schema:check`: pass.
- `src/guide`, `src/host`, `scripts/host-hook-e2e.test.ts`, `scripts/verdict-parity.test.ts`, `src/lint/boundaries.test.ts`: 573 pass.
- The two-openers test was checked against a deliberately removed version re-read: it failed with `table redirects already exists`, then passed five times with the code restored.
- `npm test` was not run; the orchestrator runs it after the merge.

## Deviations from Plan

- **Two openers are two threads, not two processes.** Lint allows `child_process` only in `src/command-runner`, test files included. The test uses `node:worker_threads`, each with its own connection, waiting on one write lock.
- **Two existing tests were updated for the new version:** the version they expect is 3, and the "newer" file is 4.
- **One extra check was not run.** The agent tried to open a file with the previous `ledger.ts` and upgrade it with the new one. A user guard refused `git show` of indexed source, and the agent did not work around it. The literal version 2 statements in the test cover the upgrade.
- **The guard also refused one test run** over a `grep` pattern it read as a file path. The agent did the lookup the guard named and ran the command without that `grep`.

**Total deviations:** none auto-fixed under Rules 1 to 3. **Impact:** no change in scope.

## Notes for later plans

- The upgrade is one way. An Atlas from before this plan refuses a version 3 file.
- The new types are exported from `src/guide/ledger.ts` only, not yet from `src/guide/index.ts` (left to the plans that edit it). 05-27 works in `src/host` and will need `Snapshot` and `OpenBreak` there.
- `OpenBreak` is `{ rule, target, key }`, with `rule` as the rule id. Other fields are not stored. It holds no baseline count, so 05-27 cannot tell from the ledger whether a break of the same key was in the file before the command.
- Nothing clears a redirect count: a compliant edit in between does not reset it (the plan's flagged assumption).
- Rows of old sessions are never removed. Only snapshots are capped, at 32 per session.
- GUIDE-08 is also in 05-14, 05-27 and 05-42, so REQUIREMENTS.md is not marked here.

## Known Stubs

None.

## Next Phase Readiness

05-14 can call `repeats` then `settle` with no await between them. All ledger calls are synchronous.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-23*

## Self-Check: PASSED

Both modified files and the four commits are present on the branch.
