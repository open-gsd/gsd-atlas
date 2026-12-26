---
status: complete
---

# Quick task 261225-wjd: the two faults of the trial beside gsd-core

## Commits

- 368ed515, d946457f a request that waits for the Indexer holds no slot
- 5204c3ba, 29136548 a worktree that is gone is passed over, and a failed start is told
- faf71b1e, 31f1606c a passed-over worktree is named, and watched once it is back (first review)
- 677ebcc3, c92af2dc a pruned root is forgotten, the Reconcile runs anew after the watch opens, `attach` waits its turn (second review)

## What changed

- **Slots:** four or more hooks at once held all four Governor slots while each waited up to 2 s for a job that needed one. The waits for freshness, for `fresh` questions and for the start-up now come before the slot, and the idle refresh waits without one. The Governor itself is unchanged, and ADR 9 already says that waiting takes no slot.
- **Worktrees:** `Indexer.start` rejected everything when one named worktree was gone. It now passes over it, names it in `indexer.unwatched`, marks its answers `stale`, and looks for it when git's list of worktrees changes and at each idle tick.
- **A failed start** is told as `startup: failed` with `startError`, and its answers carry `stale`.
- `docs/reference/cli.md`, `docs/reference/mcp.md` and the changelog.

## Measured with the built command line on a busy machine

| Hooks at once | Before, worst | After, median / worst |
| --- | --- | --- |
| 3 | 120 ms | 80 / 133 ms |
| 4 | 2,020 ms | 61 / 76 ms |
| 8 | 2 to 4 s | 109 / 198 ms |

Measured at 29136548, before the review fixes, which do not touch the slots.

## Changed tests

- `src/indexer/worktree.test.ts`: `start` no longer rejects a named worktree that may not be watched. The review found this justified, once `unwatched` made it visible.
- `src/tenant/startup.test.ts`: `ready` is now `failed` after a start that failed.

## Tested

- The full suite at 29136548: 7,345 tests, 6 failures at a load of about 100. The four files with failures passed one at a time, 30 of 30. The full suite was not repeated here after the review fixes; the pull request runs it.
- After the last fix: the Indexer, Tenant, slot, missing-worktree and docs-reference tests, 417 of 418 passed and 1 skipped.

## Left

- An existing worktree with a damaged git index stops the start-up Reconcile of the worktrees after it. It is told (`startup: failed`, `stale`), not repaired.
- A watched worktree that is moved away while the host runs is not named in `unwatched` before the next start.
- With a full queue, `busy` can now come after the wait for freshness instead of at once.
