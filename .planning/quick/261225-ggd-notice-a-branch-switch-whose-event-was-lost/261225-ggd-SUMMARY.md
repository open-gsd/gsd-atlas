---
phase: quick-261225-ggd
plan: 01
status: complete
---

# Notice a branch switch whose watcher event was lost

## Cause

As the plan records it: @parcel/watcher 2.6.0 can lose an event that arrives while it hands over an earlier batch
(its issues 265 and 272, fix not released). After `git checkout -b` the event for `index` can arrive while the one for
`HEAD` is lost. The library's source was not read again for this task.

A second gap made it last: `attach` of a worktree never started the regular check, so a host that built the index
itself had nothing to repair a lost event with.

## What changed

- `src/indexer/parcel-source.ts`: every batch of the git directory's watch reads the HEAD files and the names of the
  linked worktrees and reports what differs from the last look. The first look is taken before the watch starts, and
  another follows each renewal of the `worktrees/` watch.
  - A HEAD that is missing or empty keeps the text last read. Its own event, if one arrives at that moment, is
    delivered as before.
  - A HEAD seen for the first time is reported, so a new worktree's HEAD is not missed when it appears before the
    renewal ends.
  - On a watcher error the look is taken too: the problem already covers the HEADs, and a worktree added unseen still
    renews the `worktrees/` watch.
- `src/indexer/indexer.ts`: `attach` of a worktree arms the same timer as `start`.
- Tests: `src/indexer/parcel-source.test.ts` (scripted watcher) and `src/indexer/freshness.test.ts` (test clock). The
  new ones failed on the old code, except the one that pins the unchanged delivery of an unreadable HEAD's own event.
  The test that failed in CI is unchanged.

## Behaviour that differs

- A HEAD event for a HEAD whose text did not change is no longer passed on.
- A HEAD that is unreadable when its own event arrives can be reported a second time at a later look. The second
  report only costs one more Reconcile.

## Limits

- The watch on ordinary files can lose an event in the same way until the library is fixed. The regular check repairs
  it.
- A lost change is noticed only when some other batch of the git directory's watch arrives. Without one, the regular
  check repairs the covered worktrees.
- The regular check does not bring the list of worktrees up to date.
- A HEAD switched away and back between two looks is not reported. So is a linked worktree removed and added again
  under the same name with the same HEAD, when its events are lost.
- The lost event was not reproduced on Linux, and nothing was run on Linux or Windows.
