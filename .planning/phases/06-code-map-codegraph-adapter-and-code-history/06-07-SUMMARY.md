---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 07
subsystem: indexer
tags: [reconcile, stop, git-index, source-tree, degraded]

requires:
  - phase: 06-06
    provides: "the Reconcile with kept hashes, and the Source Tree doubles that cover `during`"
  - phase: 06-04
    provides: "the Working Set reasons and the stale mark of an unwatched worktree"
provides:
  - "`IndexerStatus.unreadable`: the covered worktrees git cannot read, each with `git_index_unreadable` or `git_unavailable`"
  - "The worktree reason `git_unreadable` in `atlas_status`, and the `stale` mark for such a worktree"
  - "No writer slot is taken once the Indexer is stopping"
  - "A file that goes away between the listing and the hash is reported as gone, and the look goes on"
affects: [06-08, 06-09]

actuals:
  tokens: 140800
  basis: touched
  tasks: 3
  commits: 6
plan_head_before: 7ed77a821688d5044c59b8edf7861846dac5226a
plan_head_after: 7f45225cc93e879b926fedae3ddf23b018c5b3a6

tech-stack:
  added: []
  patterns:
    - "A test changes the worktree between two git calls through a runner that wraps the real one"

key-files:
  created: []
  modified:
    - src/indexer/indexer.ts
    - src/indexer/types.ts
    - src/indexer/index.ts
    - src/indexer/reconcile.test.ts
    - src/indexer/stop.test.ts
    - src/indexer/indexer.test.ts
    - src/source-tree/real.ts
    - src/source-tree/types.ts
    - src/source-tree/source-tree.test.ts
    - src/tenant/status-port.ts
    - src/tenant/create.ts
    - src/tenant/working-set.ts
    - src/tenant/startup.test.ts
    - src/tenant/harness.test.ts
    - src/query/status.ts
    - src/query/status.test.ts

key-decisions:
  - "An `ls-files` that git refuses with exit 128 is read as an index git cannot read; `SourceTreeError.code` stays `git_failed` and carries the difference in a new `unreadable` property"
  - "Every other git failure of a Reconcile is told as `git_unavailable`"
  - "The writer slot is guarded in one place, `takeWriter`, so no caller can take it after a stop"
  - "A failed `hash-object` is answered by vetting the paths again, and the rest is hashed once more"

patterns-established: []

requirements-completed: [MAP-08, MAP-14]

coverage:
  - id: D1
    description: "An awake worktree with a damaged git index is marked stale and named in status until git can read it; no other worktree is"
    requirement: "MAP-14"
    verification:
      - kind: integration
        ref: "src/indexer/reconcile.test.ts#a damaged git index is told and clears once it is readable"
        status: pass
      - kind: integration
        ref: "src/tenant/startup.test.ts#marks an awake worktree stale and names it in status while git cannot read it, and no other one"
        status: pass
    human_judgment: false
  - id: D2
    description: "A git that cannot start is told as git_unavailable, and a worktree that is no longer covered is not told"
    requirement: "MAP-14"
    verification:
      - kind: integration
        ref: "src/indexer/reconcile.test.ts#a git that cannot start is told as git_unavailable"
        status: pass
      - kind: integration
        ref: "src/indexer/reconcile.test.ts#a worktree that is no longer covered is not told as unreadable"
        status: pass
    human_judgment: false
  - id: D3
    description: "A stop ends a requested build at its next step, and an ensureFresh still starting takes no writer slot"
    requirement: "MAP-08"
    verification:
      - kind: integration
        ref: "src/indexer/stop.test.ts#stop does not wait for a build that a request asked for"
        status: pass
      - kind: integration
        ref: "src/indexer/stop.test.ts#a build asked for just before a stop takes no look at the tree"
        status: pass
      - kind: integration
        ref: "src/indexer/stop.test.ts#ensureFresh still starting when the Indexer stops takes no writer slot"
        status: pass
    human_judgment: false
  - id: D4
    description: "A file that goes away between the listing and the hash is reported as gone; one that may not be read still fails"
    requirement: "MAP-08"
    verification:
      - kind: integration
        ref: "src/source-tree/source-tree.test.ts#a file that vanished between listing and hashing is gone, not an error"
        status: pass
      - kind: integration
        ref: "src/source-tree/source-tree.test.ts#a file that may not be read still fails the look, and is not taken as gone"
        status: pass
      - kind: integration
        ref: "src/indexer/reconcile.test.ts#a Reconcile in which a file vanishes ends, and removes it"
        status: pass
    human_judgment: false
  - id: D5
    description: "The new words an agent reads in status for a worktree git cannot read: 'git cannot read it'"
    requirement: "MAP-14"
    verification:
      - kind: unit
        ref: "src/query/status.test.ts#the text form is one line for each worktree: its name, its state and why"
        status: pass
    human_judgment: true
    rationale: "The test fixes the words. Whether they follow the writing standard needs a reviewer."

duration: about 30 min
completed: 2026-12-30
status: complete
---

# Phase 6 Plan 7: A damaged git index, a vanished file and a stop without waiting Summary

A worktree git cannot read is now marked stale and named in status, a file deleted during a sync no longer fails the sync, and a stop takes no new writer slot and starts no new look.

## Tasks

| Task | Test commit (RED) | Implementation commit (GREEN) |
| ---- | ----------------- | ----------------------------- |
| 1. Tell when git cannot read a worktree | 575db911 | a7b1a6c4 |
| 2. Stopping waits for the current step only | 129b207b | 1bbdaf6b |
| 3. A file deleted during a sync does not stop it | eb8f9b4c | 7f45225c |

Each RED run was checked with `check tdd-red-evidence` and gave RED_EVIDENCE_OK.

## New texts that an agent reads

For the wording review:

- Status text, reason of a worktree: `git cannot read it` (`src/query/status.ts`).
- Values: the worktree reason `git_unreadable`, and the codes `git_index_unreadable` and `git_unavailable`.

No hint, tool description or error message was added or changed.

## Verification

| Command | Result |
| ------- | ------ |
| `node --test src/indexer/reconcile.test.ts src/tenant/tenant.test.ts src/query/status.test.ts` | 103 passed, 0 failed |
| `node --test src/indexer/stop.test.ts src/indexer/stop-sync.test.ts` | 16 passed, 0 failed |
| `node --test src/source-tree/source-tree.test.ts src/source-tree/kept-hashes.test.ts src/indexer/reconcile.test.ts` | 305 passed, 0 failed |
| indexer, source-tree, tenant, query and `scripts/docs-reference.test.ts` | 1131 passed, 0 failed, 1 skipped (skipped in the test file itself) |
| host, cli, bin, diagnostics and lint tests | 1613 passed, 1 failed, then see below |
| `npm run typecheck`, `npm run lint`, `npm run schema:check` | pass |

The one failure was `the names are those of the installed ESLint` in `src/host/linter-config.test.ts`. The worktree has no `node_modules` of its own. With a link to the dependencies at the root, that file passed (7 of 7), and the link was removed. `npm test` was not run.

## Deviations from Plan

**1. [Rule 3 - Blocking] Files outside the plan's list**

- `src/source-tree/types.ts`: two codes, and the `unreadable` property of `SourceTreeError`.
- `src/indexer/index.ts`: two type exports.
- `src/query/status.ts` and its test: the words for the new reason.
- `src/tenant/create.ts`: two lines (the import, and `unwatched` now uses `mayBeBehind`). Plan 06-08 changes this file at the same time.
- `src/tenant/startup.test.ts`, `src/tenant/harness.test.ts`, `src/indexer/indexer.test.ts`: a tenant case, and the new status field.

**2. [Rule 1 - Bug] The Task 1 commit left one test failing**

- **Found during:** Task 2, when all indexer tests ran.
- **Issue:** a case in `src/indexer/indexer.test.ts` compares the whole status and did not expect `unreadable`. It was not in the Task 1 verify command.
- **Fix:** commit 1bbdaf6b. Commit a7b1a6c4 alone fails that one case.

**3. [Rule 1 - Bug] A new test changed the tree twice**

- **Found during:** Task 3.
- **Issue:** the folder case ran its change at both hash calls and failed in the test code.
- **Fix:** the change now runs once (commit 7f45225c).

**Listed files that needed no change:** `src/indexer/reconcile.ts` (a gone path already leaves the overlay) and `src/indexer/stop-sync.test.ts`.

## Cases that did not fail before the change

- The 2,000-file stop in the middle of a build, and two `stop()` calls sharing one promise, already worked (quick task 261225-et7). They are guards. The RED cases of Task 2 are a stop just after a build was asked for, and an `ensureFresh` still starting.
- A file that may not be read, and a failure with nothing gone, were already told. They are guards.
- The new check before each chunk of `refresh` has no test of its own. Before it, a stopped refresh still ended at the next chunk, after one more hash.

## What later plans must know

- `IndexerStatus` has a new required field, `unreadable`. A scripted Indexer must give it.
- The mark is set when a Reconcile fails, so it shows from the next event or idle check, and it clears at the next Reconcile that succeeds. A build does not clear it.
- A worktree whose first Reconcile fails at start is still `unwatched` (code `git_failed`) and stale. Status does not give it the reason `git_unreadable`.
- `health` in status stays as it was for `git_unreadable`. Only `wake_failed` adds a health reason.
- A Reconcile that fails for one file that may not be read names the whole worktree `git_unavailable`, because the whole look fails there.
- An `ls-files` refused with exit 128 for another cause than the index is also told as `git_index_unreadable`.
- `REQUIREMENTS.md`, `STATE.md` and `ROADMAP.md` were not changed.

## Self-Check: PASSED

The six commits are ancestors of HEAD and the changed files exist. The coverage block is checked with `uat.classify-coverage`.
