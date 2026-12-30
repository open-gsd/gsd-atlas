---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 22
subsystem: docs
tags: [ste100, agent-text, rule-exception, node-sqlite, approval]

requires:
  - phase: 06-code-map-codegraph-adapter-and-code-history
    provides: "plans 06-17 to 06-21: the checker, the review record, the glossary terms and an empty pending list"
provides:
  - new text of the node:sqlite exception, approved again by the Open GSD team
  - review record row for that text, with the reviewer result pass
affects: [06-65, verify-work]

actuals:
  tokens: 22800
  basis: touched
  tasks: 3
  commits: 3
plan_head_before: 8cc5976e5e30b93e57d97049c71314c1652a9ead
plan_head_after: 2be179f7ca9b11f192fdba75ec24a3dd00a296fe

tech-stack:
  added: []
  patterns: []

key-files:
  created: []
  modified:
    - okf/atlas/exceptions/node-sqlite.md
    - .planning/phases/06-code-map-codegraph-adapter-and-code-history/06-STE100-REVIEW.md

key-decisions:
  - "The sentence on who uses the module names `src`, because scripts outside `src` import `node:sqlite` too."
  - "The draft has `status: draft`, not the copied `stable`, because `rules approve` accepts no other draft."

requirements-completed: [FOUND-08]

coverage:
  - id: D1
    description: "The new text of the node:sqlite exception passes the measured limits"
    requirement: "FOUND-08"
    verification:
      - kind: unit
        ref: "node --test scripts/ste100.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "The approval by a person is current for the new text, and the check passes"
    requirement: "FOUND-08"
    verification:
      - kind: e2e
        ref: "node src/bin/gsd-atlas.ts check --base 8cc5976e"
        status: pass
      - kind: integration
        ref: 'node --test "src/rulebook/bundle/**/*.test.ts" scripts/check-e2e.test.ts'
        status: pass
    human_judgment: false
  - id: D3
    description: "The new text says the same as the old one, with the same force"
    requirement: "FOUND-08"
    verification: []
    human_judgment: true
    rationale: "A reviewer passed the text. Four changes came after the review, and the reviewer did not read the text again. A person approved the final text."

duration: 110min
completed: 2026-12-30
status: complete
---

# Phase 6 Plan 22: The node:sqlite exception Summary

The exception for `node:sqlite` has a new text in short sentences, and the Open GSD team approved it again.
The pending list of the inventory was empty before this plan and is still empty (`PENDING = []`), so
`scripts/ste100-inventory.ts` did not change.

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 | 07db4bb9 | draft a new text for the node:sqlite exception |
| 1 (review) | 773ff909 | apply the review to the draft of the node:sqlite exception |
| 2 | none | a person ran `rules approve`; the agent ran no approval command |
| 3 | 2be179f7 | a person approved the exception again |

The duration is elapsed time and includes the waits for the review and for the person.

## Review

A reviewer who did not write the text passed it and required no correction. Four optional changes were then made,
and the reviewer did not read the text again after them:

1. The last sentence names `src/sqlite` in place of "that folder".
2. "with the same interface" stands with the second driver.
3. "Only one adapter, in `src/sqlite`," is "In `src`, only the adapter in `src/sqlite`".
4. "selection" is "decision". ADR 8 stays "(Proposed)" in the sentence.

**Why "In `src`":** without these words the third sentence is false for the repository. Scripts in `scripts/` import
`node:sqlite` directly. Inside `src`, the only import is in `src/sqlite`, and lint permits no other one.

## Approval

The Open GSD team approved the draft with `rules approve`. Compared with the committed draft, the approved file differs
only in `status` (now `stable`), `verified` (the earlier entry and a new one) and `x-atlas-approval`. The body and every
other key are the same. The draft is removed in the commit of Task 3.

## Verification

| Command | Result |
|---------|--------|
| Task 1: `node --test scripts/ste100.test.ts` | 25 pass, 0 fail |
| Tasks 2 and 3: `node --test "src/rulebook/bundle/**/*.test.ts" scripts/check-e2e.test.ts scripts/ste100.test.ts` | before the removal of the draft was staged: 97 pass, 3 fail (see Issues). After: 100 pass, 0 fail |
| `node src/bin/gsd-atlas.ts check` | exit 0 |
| `check --staged` before the commit, `check --base 8cc5976e` after it | exit 0; the approval is "renewed", 1 rule checked, 0 rule breaks |
| `status --json` and `rules` | no file waits for an approval, no draft, no unreadable file |
| `npm run typecheck`, `npm run lint`, `npm run schema:check` | pass |

`check`, `status` and `rules` ran with a home and state folder of their own. The host that they started was stopped.
`npm test` was not run.

## Deviations from Plan

**1. [Rule 3 - Blocking] The draft has `status: draft`**
- The plan says to copy `status`. `readDraft` refuses a draft with another status, and `rules approve` writes `stable`.

**2. [Rule 1 - Bug] "In `src`" was added to one sentence**
- See Review. Commit 773ff909.

**3. [Plan text] No entry left the pending list**
- The plan expects the old file on `PENDING`. It passes every measured limit and was not on the list.

The command `gsd-atlas` was not on the path of the agent's shell, so the command for the person was
`node src/bin/gsd-atlas.ts rules approve <draft>`.

## Issues Encountered

- Right after `rules approve`, three tests of `scripts/ste100.test.ts` failed with "no such file". The inventory lists
  the files that git tracks, and the removed draft was still in the index. Staging the removal corrected it.

## Later Work

Nothing of this was changed.

- The exception does not cover the `node:sqlite` imports in `scripts/` (for example `store-growth.ts` and
  `edge-sample.ts`, and some tests). `atlas/experimental-api` can stop an edit of those files.
- `check` and `status` report that the project's files have changed since the environment profile was confirmed.
  This plan changed no file that a profile is read from.
- The inventory test could skip a tracked file that is not on disk.

## Known Stubs

None.

## Next Phase Readiness

The pending list is empty and the approval is current. FOUND-08 is also in other plans of the phase.

## Self-Check: PASSED

The modified files and the three commits exist. The coverage block is accepted, with D3 left to human judgment.
