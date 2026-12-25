---
phase: quick-261225-et7
plan: 01
status: complete
---

# A branch switch is cheap for the code map

## What changed

- Collect (`13c27084`): names that nothing uses are looked for once, by the call that completes a pass. That a search is
  owed is kept in the store (`meta`, `names_pending`, written in the transaction that deletes the files), so a stopped
  pass is made up for, also after a restart. Git is asked about all files of a chunk in one `cat-file --batch-check` run
  (`SourceTree.hasObjects`). A failed call keeps the files.
- Hashes (`21593fdd`): `FactStore.hashesAt` answers for many paths with one query. It replaces `fileFacts` in
  `applyTouched`, in the hash of a failed path and in the check whether a removed path is indexed.
- Stop (`86c3dfcf`): a Reconcile looks between its stages and chunks whether the Indexer is stopping, and a batch starts
  no further file. A stopped run writes no overlay and rejects with `stopped`, so `build` says so. A closing Tenant tells
  the Indexer before it waits for the idle round.

## Measurements

macOS, one real resident host for each run, the code before (`d7977f66`) and after (`86c3dfcf`) over copies of the same
repository, mostly side by side. The load of the machine was 7 to 101 from other work, so wall times vary. Cells are
wall seconds / host CPU seconds, without the CPU of git children. A dash means "before to after" is one number each.

| | copy of this repository (865 sources, 618 changed) | 2,000 x 39 KB (1,000 changed) | 20,000 x 4 KB (5,000 changed) | 20,000 x 39 KB (5,000 changed) |
|---|---|---|---|---|
| switch, before | 6.1 / 6.3 | 20.3 / 22.2 | 162.6 / 82.7 (a) | 739 / 657 (a) |
| switch, after | 5.6 / 5.8 | 18.8 / 20.2 | 10.2 / 14.0 | 129 / 124 (a) |
| idle round after it, before | 9.0 / 1.0 | 22.1 / 10.4 | in the row above | in the row above |
| idle round after it, after | 1.0 / 0.4 | 3.0 / 2.1 | 4.5 / 2.2 | in the row above |
| switch back, before | 3.3 / 5.1 | 16.9 / 18.9 | 19.8 / 23.8 | 94 / 108 |
| switch back, after | 2.3 / 4.9 | 14.8 / 17.2 | 17.1 / 18.4 | 79 / 89 |
| idle round after it, before | 8.5 / 1.0 | 26.1 / 12.6 | 151 / 51 | not run |
| idle round after it, after | 0.5 / 0.3 | 3.5 / 2.6 | 5.5 / 2.8 | not run |
| stop during a switch, seconds, before - after | 2.4 - 0.1 | 11.5 - 0.2 | 28.4 - 0.1 | 97.2 - 0.4 (b) |
| stop during an idle round, seconds, before - after | 0.3 - 0.1 | 1.4 - 0.4 | 1.1 - 0.2 | 15.8 - 0.1 |

(a) The idle round armed by the earlier request ran inside the window of the switch, so the cell holds both.
(b) A switch to a branch whose 5,000 files had to be parsed, stopped after 30 s. The next start took 104 s to finish
what was left (the old code had finished it while it was being stopped).

Git processes for `cat-file` when 5,000 retired files are collected: 5,000 before, 100 after (one for each chunk of
50). The first build is unchanged (380 s / 406 s before, 380 s / 404 s after at the largest size).

A stop during a switch back was quick in both versions in most runs, because the old versions were still in the store
and the switch back was over before the stop.

## After the review

- `reconciling` (`38875ef2`): the Tenant looks at the start-up state before and after the query, and the status snapshot
  does the same around its store read. Before, the start-up could end while a query held what it had read, and the
  answer carried no flag. A stop can leave a first build partial, so such an answer could also miss symbols. MCP tools
  answer through the same method. The edit hook (`freshen`) speaks only for the paths it names and was not changed.
- Contract (`4629c5f5`): `Indexer` says what `build`, `start`, `attach`, `reconcile` and `stop` do on a stop.
- Writer slot (`3da4b9cc`): an idle round during a pending start-up could hold the writer slot when the start asked for
  it. The start failed with `lease_held` and answers stayed old with no flag. The round now takes the route it already
  takes while an Indexer holds the slot.

A random test of a whole Tenant, closed at random moments and compared with a new index, 10 rounds for each seed:

- Seeds 2014 and 2042 (6 times each) and 3000 to 3029 (3 times each) on `3da4b9cc`: no wrong answer without a flag, no
  `lease_held` at start, no answer that depended on when the start-up ended. One of the 102 runs did not finish, because
  a `git add` of the test itself failed; that seed passed in its other runs and in 3 more.
- Before the fixes, seeds 2014 and 2042 gave answers that were wrong only until the start-up had ended, without a flag
  (4 in 6 runs). The one incomplete answer the review saw after a stopped first build was not seen again as such.
- Seed 3021 with a probe: the start failed with `lease_held` in 12 of 100 runs, each time while the idle round held the
  slot, and in 0 of 100 with the fix. The test uses an idle time of 1 to 20 ms, far shorter than a real one.

## Checks

- `node --test` over indexer, fact-store, tenant, source-tree, host and `scripts/host-drain.test.ts`: 1922 tests,
  1921 passed, 1 skipped, 0 failed.
- `npm run lint`, `npm run typecheck`, `npm run schema:check`: passed.
- The full suite afterwards, on Node 26.15.1 (macOS): 7,257 passed, 0 failed, 2 skipped.
- Equal to an index built anew: the tests in `src/indexer/stop-sync.test.ts` compare `fileFacts` with a fresh build
  after a stop at several files and a new start. In the measurements a digest of each overlay (path, hash, symbol names)
  was the same before and after the change at every point, and after a switch back the same as after the first build.
  References, imports and exports are not in that digest.

## Limits

- An idle round that began upkeep before a taken-over lease started indexing could still hold the writer slot. Not seen.

- A request in flight is still waited for when a host drains, also a `build` or a `maintain` reconcile that a request
  asked for. A stop ends those only through the Indexer: a lost lease or a closing Tenant.
- The snapshot of a Reconcile (the git listings and hashes of the whole tree), the name search and `quick_check` can not
  be interrupted.
- A full Reconcile still costs time that grows with the repository, also when nothing changed.
- Not measured on Linux or Windows. Not shown that this was the slowdown seen on a developer machine.
- Fixes 5 to 9 of the diagnosis were not built. Seen again while measuring: the idle round starts while a sync is still
  running.

## Deviations

- `hashesAt` is on `FactStore`, not on `Reader`: the follower's overlay Reader would otherwise need it too.
- `StoreDeps.gitHasAll` is optional and stands beside `gitHas`, so the other users of the store did not change.
- Also changed although the plan's file list does not name them: `fact-store/types.ts`, `source-tree/fake.ts` and
  `contract.ts`, and `isIndexed` in `indexer/process.ts`.
- `Tenant.close` now tells the Indexer to stop before it waits for the idle round. Without that a refresh in the round
  ran to its end.
- `start`, `attach` and `ensureFresh` settle without an error when a stop ends their work; `ensureFresh` names the paths
  it did not reach as stale.
- The stop tests are in a new file, `stop-sync.test.ts`.
