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

- `src/indexer/parcel-source.ts`: every batch of the git directory's watch reads the HEAD files and the linked
  worktrees and adds what differs from the last look to what the events said. The first look is taken before the watch
  starts, and another follows each renewal of the `worktrees/` watch.
  - An event that arrives is always passed on, as before. Each change is delivered once per batch.
  - A HEAD that is missing or empty keeps the text last read.
  - A HEAD seen for the first time is reported, so a new worktree's HEAD is not missed when it appears before the
    renewal ends.
  - A linked worktree's `gitdir` text is part of the look, so a move, or a removal and an add elsewhere under the same
    name, gives a `worktrees` report.
  - A HEAD that is a symlink (`core.preferSymlinkRefs`) is read as its target. No link is followed, only a regular file
    is read, at most 4096 bytes of it, and a FIFO does not block.
  - On a watcher error the look is taken before the problem is reported, and what it found is reported too.
- `src/indexer/git-dir.ts`: the bounded read is now `readShortFile`, shared with the `.git` file's reader.
- `src/indexer/indexer.ts`: `attach` of a worktree arms the same timer as `start`.
- Tests: `src/indexer/parcel-source.test.ts` (scripted watcher, real git for the symlink HEAD) and
  `src/indexer/freshness.test.ts` (test clock). The test that failed in CI is unchanged.

## Behaviour that differs

- A change found by a look can be reported again by its own event in a later batch. The second report costs one more
  look by the Indexer.

## Limits

- The watch on ordinary files can lose an event in the same way until the library is fixed. The regular check repairs
  it.
- A lost change is noticed only when some other batch of the git directory's watch arrives. Without one, the regular
  check repairs the covered worktrees.
- The regular check does not bring the list of worktrees up to date.
- When its events are lost, a HEAD switched away and back between two looks is not reported, and neither is a linked
  worktree removed and added again at the same directory with the same HEAD.
- Each batch reads two small files per linked worktree. With 300 linked worktrees a batch took about 9 ms on the
  development machine.
- On Linux a batch takes longer: about 32 ms with 300 linked worktrees, 1.3 ms with 10 and 0.1 ms with none.
- Checked on Linux with a copy of the library whose gap was widened: the test that failed in CI failed 16 of 80 times on the old code and 0 of 160 times on the new. Nothing was run on Windows.
