---
status: complete
---

# Quick task 261226-0sl: one damaged worktree no longer holds up the others at the start

## Commits

- e6d32b15, 8f44513d the error of one worktree no longer keeps the others from their turn; `unwatched` says why
- 6c0acf85, 4dff4660 a start does not fail because worktrees failed; its turns run one after the other with builds and git events (review)
- 06502dc3, e4d5adef a turn does nothing when its root is no longer covered (review)

## What changed

- `Indexer.start` rejected at the first worktree whose Reconcile failed, for example with a damaged git index, and those after it were not brought up to date. Each worktree now has a turn of its own.
- One that failed is named in `indexer.unwatched` as `{ worktree, code }`, with `gone` or the error's code such as `git_failed`. Its answers carry `stale`. It is tried again when git's list of worktrees changes and at each idle tick, and leaves the list after a Reconcile that succeeded.
- `start` rejects only when git cannot list the worktrees or for an error about the Indexer itself.
- `docs/reference/cli.md`, `docs/reference/mcp.md` and the changelog.

## Tested

- Each new behaviour was seen failing first. An independent review repeated the original case with a repaired index afterwards, and ran stress tests for deadlocks. It did not look at the last commit, which it had suggested.
- The plan's verify list at 4dff4660: 428 of 429 passed, 1 skipped. After the last commit: the Indexer, start-up and missing-worktree tests, 199 of 199; lint, type check and schema check.
- The full suite was not run here; the pull request runs it.

## Left

- An index that is damaged while its worktree is already watched is not told reliably: a file whose event was missed is named nowhere and answers carry no `stale`. Older than this task; proved in the review.
- A build made during the start waits for the turn that is running.
- A worktree removed while the start is still opening its watches can be named `gone` until git's list changes again. Read from the code, not tested.
