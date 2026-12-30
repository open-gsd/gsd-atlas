---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 34
subsystem: code-map
tags: [code-map, atlas_impact, pending-content, overlay, tenant, mcp]

requires:
  - phase: 06-11
    provides: the working set, whose hold a lent read takes
  - phase: 06-33
    provides: completeness(), computed loads with a fixed end and Reader.computedImports
provides:
  - the argument pending of the Guide's tools, read by atlas_impact only
  - createPendingReader, a reader and a text port over content that is not written
  - Tenant.withPending
  - the fields pending of an atlas_impact answer and of a file in it
  - the gaps pending_not_read and pending_answered_by_alpha
affects: [code-map, atlas_impact, routing of another back-end, flight recorder]

actuals:
  tokens: 200800
  basis: touched
  tasks: 3
  commits: 9
commits: 9
plan_head_before: d1deadc63d3e4b76735059f139ab7fa3ccddb1e8
plan_head_after: 5bc79672f5336e390df8c8379368d77766143504

tech-stack:
  added: []
  patterns:
    - a read over given content is the overlay reader of a follower, with the given paths as its patch
    - the recorder is given the paths and sizes of given files, not their content

key-files:
  created:
    - src/facts/pending.ts
    - src/code-map/pending.test.ts
  modified:
    - src/guide/schema.ts
    - src/guide/ask.ts
    - schemas/gsd-atlas-guide.schema.json
    - src/tenant/follower-overlay.ts
    - src/tenant/create.ts
    - src/tenant/types.ts
    - src/tenant/record.ts
    - src/tenant/messages.ts
    - src/code-map/types.ts
    - src/code-map/touch.ts
    - src/code-map/messages.ts
    - src/host/code-map.ts
    - src/host/guide.ts
    - scripts/code-map-e2e.test.ts
    - docs/reference/mcp.md

key-decisions:
  - "A tsconfig or package.json given as pending content is not used. The answer names it in the gap pending_not_read and reads the disk."
  - "A question with pending content never asks codegraph. Where the routing table names it, the alpha answers in its place and the gap says so."
  - "pending with an intent other than impact is refused, so that an answer about the disk is not read as one about the content."
  - "The test that the store does not change compares the bytes of the store files, the database and its log among them, not a hash of each table."

requirements-completed: [MAP-09]

coverage:
  - id: D1
    description: A caller passes the content of files that are not written and atlas_impact answers as if they were, with a mark on what it read from that content.
    requirement: MAP-09
    verification:
      - kind: unit
        ref: "src/code-map/pending.test.ts#a user in pending content has the mark"
        status: pass
      - kind: integration
        ref: "scripts/code-map-e2e.test.ts#atlas_impact answers over files that are not written yet, and the next answer is as before"
        status: pass
    human_judgment: false
  - id: D2
    description: The content is not stored. The store files, the watermark, the next answer and the flight recorder have none of it.
    requirement: MAP-09
    verification:
      - kind: unit
        ref: "src/code-map/pending.test.ts#the store and the watermark do not change"
        status: pass
      - kind: unit
        ref: "src/code-map/pending.test.ts#the record holds no content"
        status: pass
      - kind: unit
        ref: "src/tenant/answer-record.test.ts#pending content is not recorded"
        status: pass
    human_judgment: false
  - id: D3
    description: A new file, a changed file and a file taken away can be given, and the completeness line reads the given text.
    requirement: MAP-09
    verification:
      - kind: unit
        ref: "src/code-map/pending.test.ts#a file that pending content takes away is not searched and not listed as changed"
        status: pass
      - kind: unit
        ref: "src/code-map/pending.test.ts#the completeness line reads pending text"
        status: pass
      - kind: unit
        ref: "src/tenant/overlay.test.ts#pending content is read instead of the file"
        status: pass
    human_judgment: false
  - id: D4
    description: The answer names the paths that it answered from the content, and says that codegraph was not asked where the routing table names it.
    requirement: MAP-09
    verification:
      - kind: unit
        ref: "src/code-map/pending.test.ts#a question with pending content does not ask codegraph, and says so"
        status: pass
      - kind: unit
        ref: "src/code-map/pending.test.ts#a path that Atlas does not read pending content for is named in a gap, and the disk is used"
        status: pass
    human_judgment: false
  - id: D5
    description: docs/reference/mcp.md lists the argument with its limits.
    requirement: MAP-09
    verification:
      - kind: unit
        ref: "node --test scripts/docs-reference.test.ts"
        status: pass
    human_judgment: true
    rationale: The test compares names with the code. It does not check that the new sentences are correct.
  - id: D6
    description: The corrections of the review of plans 06-28 to 06-33 are made.
    verification:
      - kind: unit
        ref: "node --test scripts/ste100.test.ts"
        status: pass
    human_judgment: true
    rationale: One correction has another form than the reviewer gave, and no reviewer has read that form or the new texts of this plan.
---

# Phase 6 Plan 34: Questions over content that is not written Summary

`atlas_impact` takes `pending`, the files as they will be, answers through a reader that lives for that one question, marks what it read from the content, and keeps none of it.

## Commits

| Task | Commit | What |
|------|--------|------|
| ordered, outside the plan | f158db1a | `fix(06)`: the corrections of the review of plans 06-28 to 06-33 |
| 1 RED | 03700d8b | failing tests for content that is not written |
| 1 GREEN | 353883da | read through content that is not written |
| 2 RED | 96590884 | failing tests for the reader that a tenant lends |
| 2 GREEN | ccf032b8 | lend a reader for content that is not written |
| 3 RED | 9bef9070 | failing tests for the answer |
| 3 fix | d95345fd | close the store when the indexer settings can not be read |
| 3 GREEN | 990da57f | answer over content that is not written |
| record | 5bc79672 | the new texts, with the reviewer result "open" |

## Checks as run

| When | Command | Result |
|------|---------|--------|
| task 1 | `node --test` on overlay, schema, ask, tools and ste100 tests | 118 of 118 pass |
| task 1 | `npm run schema:check`, `npm run typecheck`, `npm run lint` | current, pass, pass |
| task 2 | `node --test` on overlay, answer-record and tenant tests | 69 of 69 pass |
| task 3 | the verify command of the plan | 90 of 90 pass, typecheck and lint pass |
| end | code-map, tenant and guide tests, host guide, code-map e2e, parity and ste100 | 772 tests: 770 pass, 1 skipped, 1 fail |
| after the fix d95345fd | create-failure, overlay and answer-record tests, typecheck, lint | 54 of 54 pass, pass, pass |

The one failure of the run at the end was a real defect of task 2 (below). The other 770 tests were not run again after its fix. `npm test` was not run.

## TDD Gate Compliance

Each of the three tasks has its `test(06-34)` commit before its `feat(06-34)` commit. `check tdd-red-evidence` gave RED_EVIDENCE_OK for each.

## Deviations from Plan

### Ordered work outside the plan

f158db1a applies the review of plans 06-28 to 06-33 and records it in 06-STE100-REVIEW.md. One text has another form than the reviewer gave. `INCOMPLETE_WHY.name_found_in_text` is "Some files contain a name of a target, but the lists do not show that they use it." The reviewer's sentence is not true when the only such file is a test that `tests` lists.

### Auto-fixed Issues

**1. [Rule 1 - Bug] A failure to read the indexer settings left the store open**
- **Found during:** the test run at the end. `src/tenant/create-failure.test.ts` failed.
- **Issue:** ccf032b8 moved the read of the settings out of the block that closes the store.
- **Fix:** the settings are read in the block again, and only the file size limit is kept for later.
- **Commit:** d95345fd

**2. [Rule 2 - Correctness] `pending` with another intent is refused**
- **Found during:** task 1. All question tools share one schema, so each accepts the argument.
- **Fix:** the Guide refuses it for each intent but `impact`, and names the field and the rule.
- **Commit:** 353883da

### Other differences

- `Tenant.withPending` is `(request, worktree, turn, pending, use)`, as `withReader` is, not `(worktree, pending, use)`.
- The store test compares the bytes of the store files, not a hash of each table. Lint lets only the owner modules open SQLite, and a test in `src/code-map` is not one. Equal bytes of the database and its log cover each table, also a table that a later plan adds. The test also shows that a write changes the bytes.
- The plan lists no end-to-end test. `scripts/code-map-e2e.test.ts` has one more case, because lint does not let a code-map test reach the Host.
- A path of `pending` is made a path from the worktree's root as `paths` are.

## What a later plan must know

- **`package.json` and tsconfig files.** Atlas reads no pending content for them. The gap `pending_not_read` names the path, and the answer uses the disk, also for resolution and for packages.
- **Ignore rules.** They do not apply to a new file, because the path filter keeps a path that does not exist. Generated and vendored attributes are not checked for given content.
- **The Host's body limit is lower than it looks.** `MAX_BODY_BYTES` is 1048576 (`src/host-transport/defaults.ts:20`) and counts JSON escapes, and the content limit is the same number. A probe through MCP sent 1048000 bytes of plain letters and got an answer. It sent 900000 bytes of line breaks and got `body_too_large`. The plan did not ask for a change of the transport limit, so none was made. The reference page says this. A decision on the two limits is open.
- **No target, no read.** A question with `pending` and without `symbols` and `paths` answers `no_target` and reads none of the content.
- **The store is written on a first question.** The writer can store compiled answers on the first question of a kind, with or without `pending`. A test that compares the store must ask once first.
- **No command line flag.** `gsd-atlas ask` got no way to give `pending`.

## Texts that wait for a review

06-STE100-REVIEW.md, "Results of plan 06-34": the description of `pending`, the two rules of `src/guide/ask.ts`, the four rules of `src/tenant/follower-overlay.ts`, `pendingRefusedEnvelope`, the two new `GAPS` texts and the new text of `docs/reference/mcp.md`.

## Known Stubs

None.

## Self-Check: PASSED

The 9 commits are ancestors of HEAD, the two new files are there, and the coverage block has no errors.
