# Large repositories and many short-lived worktrees: research

Research only. It gives evidence and, at the end, what the evidence suggests (marked as inference). It is not a design or a plan.

All sources were read on 2026-12-25. A date or version after a link is the one the source states. "Undated" means the page states none.

## The two problems

1. Serve one very large repository, from about 2,000 to several 100,000 files.
2. Serve one repository with dozens of worktrees and several agent sessions on one machine. The worktrees are short-lived: an agent makes one for a single defect, feature or pull request review, and many are left behind and never removed.

Already solved in Atlas on paper (see [ADR 8](../adr/8-sqlite-store.md), [ADR 9](../adr/9-tenant-composition.md), [ADR 11](../adr/11-worktree-lifecycle.md), [ADR 16](../adr/16-host-process-model.md)): facts keyed by content hash and shared by worktrees, one writer, an overlay per worktree that maps path to hash, one host per user, and a memory budget. The research looks at what is still open.

## What Atlas has today

The baseline the research is read against (from the repository, not from outside sources):

- The alpha answers for TypeScript and JavaScript on macOS and Linux, on Node 24.16 or newer ([README](../../README.md), [limits](../reference/alpha-limitations.md)).
- The store is SQLite through `node:sqlite`, in the git common directory, so all worktrees share it (ADR 8). ADR 8 records a prototype at 10,000 files.
- The precise tier is a TypeScript compiler worker per worktree, using the project's TypeScript 6 or the bundled one (ADR 9, [limits](../reference/alpha-limitations.md)).
- Retired file versions are collected once git holds the blob or after a grace period (ADR 11).
- The host drops an idle repository after 30 minutes and caps compiler memory at 25% of RAM by default (ADR 9, ADR 16).
- [ADR 34](../adr/34-code-map-routing.md) proposes routing to more than one back-end. A back-end without overlays needs one database per worktree, which changes the worktree costs below.

## Summary

Where most tools agree:

- Key per-file results by content, so an unchanged file is never processed twice (git, Blackbird, stack graphs, IDE stub indexes).
- Answer changes from a small, fresh layer over a large, stable one (clangd, Glean, Zoekt delta builds).
- Cost should follow what was changed or opened, not the repository size (git sparse index, gopls, project loading in tsserver).
- A file watcher is a hint. Events get dropped, so there must be a way to rescan (FSEvents, inotify, git's FSMonitor).
- Bound a cache by a size budget, an age limit, or both, and collect in the background (gopls, Bazel).
- Share one long-lived server between clients, and let it exit when idle (gopls, Bazel, git's per-directory daemon).

Where they differ:

- Where per-checkout state lives: inside the checkout (clangd), keyed by its path (Bazel), or in one shared place (gopls cache, pnpm store).
- How dead data is found: registered roots and mark and sweep (Nix, git), reference checks (pnpm), or age alone (gopls, Watchman).
- Eviction policy: recency, frequency, or cost and size. The strongest published results are on web and block caches, not on compiler processes.

Few of these tools say they were built for checkouts that live minutes. pnpm is the one found that documents agent worktrees directly ([pnpm and git worktrees](https://pnpm.io/git-worktrees), undated).

## 1. Sharing by content

### Git

- A linked worktree shares everything with the repository except per-worktree files such as `HEAD` and `index` ([git-worktree](https://git-scm.com/docs/git-worktree)).
- [Partial clone](https://git-scm.com/docs/partial-clone) fetches missing objects on demand. Fetching them one at a time is slow and needs the network. An indexer that reads blobs from such a clone would trigger those fetches (inference).
- [Sparse checkout](https://git-scm.com/docs/git-sparse-checkout) is marked experimental and can differ per worktree.
- The [sparse index](https://git-scm.com/docs/sparse-index) aims to make command cost follow the populated files rather than all files at `HEAD`. The documentation warns that external tools may not understand it. In one monorepo of over 2 million files with about 100,000 populated, `git status` fell from 1.3 s to under 200 ms ([GitHub, 2021-11-10, updated 2024](https://github.blog/open-source/git/make-your-monorepo-feel-small-with-gits-sparse-index/)).
- The [untracked cache and index version 4](https://git-scm.com/docs/git-update-index) cut the cost of status and the index size.
- [FSMonitor](https://git-scm.com/docs/git-fsmonitor--daemon) runs one daemon per working directory. Measured `git status` with it and the untracked cache: Chromium (393K files) 17.6 s to 0.83 s; a 2 million file synthetic tree 85.1 s to 0.75 s ([GitHub, 2022-06-29](https://github.blog/engineering/infrastructure/improve-git-monorepo-performance-with-a-file-system-monitor/)). The same post says events can be dropped, and a client then rescans. That post is old: it covers macOS and Windows only.
- [Commit-graph](https://git-scm.com/docs/git-commit-graph) Bloom filters speed history of a path. [Scalar](https://git-scm.com/docs/scalar) bundles partial clone, sparse checkout and background maintenance.

### Code search and code graphs

- **Zoekt** keeps a bit mask of branches per unique blob, so many similar branches cost little, and memory-maps its shards ([design](https://github.com/sourcegraph/zoekt/blob/main/doc/design.md), main branch). The same document gives about 3 times corpus size for the index in one place and about 3.5 times for shards in another, and a [2021 post](https://sourcegraph.com/blog/tackling-the-long-tail-of-tiny-repos-with-shard-merging) says 2 to 3 times.
- Zoekt's delta builds add shards with only changed documents and tombstone changed or removed files ([builder source](https://github.com/sourcegraph/zoekt/blob/main/index/builder.go), main branch).
- Merging tiny shards was expected to about halve server memory in first experiments, since trigrams were over 70% of its heap ([2021-11-09](https://sourcegraph.com/blog/tackling-the-long-tail-of-tiny-repos-with-shard-merging)). Production settings merge only shards older than 7 days and vacuum tombstones daily ([search performance](https://sourcegraph.com/docs/self-hosted/deploy/search-performance), undated).
- **Blackbird** (GitHub code search) shards by git blob id, so identical content is indexed once, and orders ingest by repository similarity. It reports 115 TB of content reduced to about 28 TB of unique content and a 25 TB index ([2023-02-06](https://github.blog/engineering/architecture-optimization/the-technology-behind-githubs-new-code-search/)).
- **Stack graphs** analyse each file on its own at index time and join the pieces at query time, so results are reusable per blob ([2021-12-09](https://github.blog/open-source/introducing-stack-graphs/)).
- **SCIP** is an exchange format for indexes, not an incremental store ([SCIP](https://scip-code.org/), 2026; [README](https://github.com/scip-code/scip)).
- **Kythe** defines a flat storage form that is meant to be turned into serving tables later; query speed is an explicit non-goal ([storage model](https://kythe.io/docs/kythe-storage.html), undated).
- **Glean** stacks immutable databases. A layer adds facts or hides facts of the layers below, without changing them, and the stack looks like one database ([Meta, 2024-12-19](https://engineering.fb.com/2024/12/19/developer-tools/glean-open-source-code-indexing/)). Each fact has owning units, so a changed unit's facts can be hidden. Its own design page says ownership costs time and space in proportion to the number of facts, and that incremental derivation on stacked databases was not yet implemented ([incrementality](https://glean.software/docs/implementation/incrementality/), undated). The post also says that for C++ the work follows the fan-out of a change, not its size.

## 2. Incremental and lazy computation

- **clangd** layers a dynamic index of open files over a background index over an optional static one. The background index writes one shard per file and skips unchanged files. A Chrome-sized project takes "multiple hours" and several GB of memory ([indexing design](https://clangd.llvm.org/design/indexing), undated). Shards are kept in the project's own cache folder, so a new worktree starts empty (inference from that location).
- **salsa / rust-analyzer** computes on demand. "Durability" lets it skip revalidating stable inputs such as the standard library ([2023-07-24](https://rust-analyzer.github.io/blog/2023/07/24/durable-incrementality.html); [salsa reference](https://salsa-rs.github.io/salsa/reference/durability.html)). Memoised values are never evicted unless a function declares an LRU capacity ([salsa tuning](https://github.com/salsa-rs/salsa/blob/master/book/src/tuning.md), main branch). It primes caches at start by default ([configuration](https://rust-analyzer.github.io/book/configuration.html)).
- **Per-file stubs**: index each file alone, merge, resolve lazily and memoise. The index cost of an edit follows the number of changed files ([rust-analyzer, 2020-07-20](https://rust-analyzer.github.io/blog/2020/07/20/three-architectures-for-responsive-ide.html)). IntelliJ stub trees depend only on the file's content ([SDK docs, 2026-11-25](https://plugins.jetbrains.com/docs/intellij/stub-indexes.html)). IntelliJ also loads prebuilt shared indexes, for the same IDE version only ([2026-08-17](https://www.jetbrains.com/help/idea/shared-indexes.html)).
- **gopls** 0.12 moved to per-package results saved in a file cache, so memory follows the open packages and their direct imports. Savings averaged about 75% over 28 repositories, and a second gopls instance reuses the cache ([2023-09-08](https://go.dev/blog/gopls-scalability)). It also prunes invalidation when a change does not alter what importers see.
- **TypeScript**:
  - `incremental` keeps a `.tsbuildinfo` file ([docs](https://www.typescriptlang.org/tsconfig/incremental.html)). Project references load a referenced project's declaration files, which lowers editor memory ([handbook](https://www.typescriptlang.org/docs/handbook/project-references.html)). The team's guide suggests 5 to 20 projects ([performance wiki](https://github.com/microsoft/TypeScript/wiki/Performance)).
  - By default an editor loads all projects to answer "find all references". [`disableReferencedProjectLoad`](https://www.typescriptlang.org/tsconfig/disableReferencedProjectLoad.html) loads them as files are opened, and [`disableSolutionSearching`](https://www.typescriptlang.org/tsconfig/disableSolutionSearching.html) takes a project out of those searches.
  - **TypeScript 7** (native). The first post claimed "roughly half" the memory ([2025-03-11](https://devblogs.microsoft.com/typescript/typescript-native-port/)). The 7.0 release measured full-build memory 6% to 26% lower on large projects (VS Code 5.2 to 4.2 GB), 8 to 12 times faster builds, first error in VS Code from 17.5 s to under 1.3 s, and no API ([2026-07-08](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/)). 7.1 adds an API with snapshots over a separate native process, and reports further memory cuts, such as VS Code 8,401 to 6,162 MiB under `--noEmit` ([2026-12-17](https://devblogs.microsoft.com/typescript/announcing-typescript-7-1/)). The two releases' absolute VS Code figures differ widely, so their set-ups evidently differ; do not compare across posts. TypeScript 6.0 is the last JavaScript-based release ([2025-12](https://devblogs.microsoft.com/typescript/progress-on-typescript-7-december-2025/)).
- **Pyright** adds files that are configured, open or imported, and analyses open files and their imports first ([internals](https://github.com/microsoft/pyright/blob/main/docs/internals.md), main branch). No primary source with scale numbers was found.

## 3. Short-lived and stale worktrees

### What a new worktree costs

- Git shares the objects, so a new worktree adds a directory, an index and `HEAD` ([git-worktree](https://git-scm.com/docs/git-worktree)).
- Facts keyed by content hash need no new parsing for unchanged files. What is still computed: the list of paths and hashes, the uncommitted files, links between files under that worktree's project settings, any watcher, and any compiler process (inference from [ADR 11](../adr/11-worktree-lifecycle.md) and the sources in this section).
- A git tree object lists the hashes of its blobs and subtrees ([git internals](https://git-scm.com/book/en/v2/Git-Internals-Git-Objects)). So two commits can be compared without descending into identical directories, and a worktree at a known commit can be described as a difference from a base (inference).

In other words (inference), attaching a worktree splits into work that follows the difference and work that follows the tree:

| Step | Follows | Can it be shared or deferred? |
| --- | --- | --- |
| Parse file contents | changed and uncommitted files | Already shared by hash |
| Map paths to hashes | tree size if listed afresh; difference if based on a commit | A base plus delta map would share it |
| Find uncommitted edits | tracked files (a stat of each, at least) | FSMonitor or the untracked cache cut it, at the cost of a daemon or cache per worktree |
| Link references to definitions | references under that worktree's settings | Deferred until asked |
| Start a watcher | directories | Deferred until the worktree is active |
| Start a compiler | program size | Deferred until a precise question |
- pnpm reaches near-zero cost per agent worktree by keeping only links in the worktree and all content in one store. It warns that one writable store assumes all agents trust each other ([pnpm and git worktrees](https://pnpm.io/git-worktrees), undated).
- Bazel is the contrast: its output base is a hash of the workspace path, so each worktree gets its own output tree and server ([output directories](https://bazel.build/remote/output-directories); [`--output_base`](https://bazel.build/reference/command-line-reference)). Outputs can be shared through a content-addressed [disk or remote cache](https://bazel.build/remote/caching).

### Serving a small difference over a shared base

- clangd: dynamic index over background index, merged at query time ([design](https://clangd.llvm.org/design/indexing)).
- Glean: an immutable stack with hidden units ([2024-12-19](https://engineering.fb.com/2024/12/19/developer-tools/glean-open-source-code-indexing/)).
- Zoekt: delta shards with tombstones ([source](https://github.com/sourcegraph/zoekt/blob/main/index/builder.go)), and branch masks inside one index ([design](https://github.com/sourcegraph/zoekt/blob/main/doc/design.md)).

Each makes the base read-only and pays at query time or at compaction. All three were described for servers or for one long-lived checkout, not for dozens of temporary ones.

### Deciding who gets the expensive things

- Admission: [TinyLFU](https://arxiv.org/abs/1512.00727) (v2, 2015-12-03) lets a newcomer in only if it is used more often than the item it would push out. Its W-TinyLFU form adds a small recency window for bursts.
- Scan resistance: [ARC](https://www.usenix.org/conference/fast-03/arc-self-tuning-low-overhead-replacement-cache) (2003) keeps one-time sequential requests from polluting the cache. [2Q](https://www.vldb.org/conf/1994/P439.PDF) (1994) promotes only what is seen again. [S3-FIFO](https://s3fifo.com/) (undated site) drops one-hit objects early from a small queue and remembers their keys.
- A short-lived worktree touched once is the same shape as a scan, so it should not evict the main checkout's compiler or links (inference).
- tsserver's lazy project loading and gopls's "open packages" rule are admission by activity in practice (inference).

### Noticing that a worktree is gone or stale

- Git marks a worktree prunable when its directory is missing. `git gc` prunes such records after `gc.worktreePruneExpire`, three months by default ([git-gc](https://git-scm.com/docs/git-gc)). [`git worktree lock`](https://git-scm.com/docs/git-worktree) protects one that is only unmounted. Background maintenance has a [`worktree-prune` task](https://git-scm.com/docs/git-maintenance).
- Git therefore says nothing about an **abandoned** worktree whose directory still exists. Only activity or age can (inference).
- Grace periods guard against races: `git gc` keeps unreachable objects for two weeks by default, because immediate pruning risks corruption while another process writes ([git-gc](https://git-scm.com/docs/git-gc)).
- Borrowed data needs care: a `--shared` or `--reference` clone can be corrupted if the source drops objects it uses ([git-clone](https://git-scm.com/docs/git-clone)).
- **Mark and sweep from registered roots**: Nix keeps everything reachable from symlinks in a roots folder; a root that stops pointing at a store path is ignored ([roots](https://nix.dev/manual/nix/latest/package-management/garbage-collector-roots.html), 2.36.1). [`nix-collect-garbage`](https://nix.dev/manual/nix/latest/command-ref/nix-collect-garbage) can stop after a given number of bytes.
- **Project registry**: pnpm records each project that uses the store as a symlink, and `store prune` removes what no project uses. It deliberately keeps data when a project folder has moved or an entry cannot be read, and advises not to prune too often ([pnpm store](https://pnpm.io/cli/store), 12.x).
- **Age and size**: gopls keeps a machine-wide file cache with a soft 1 GB budget, deletes files not accessed for 5 days, and lets any gopls process collect another's garbage. It refreshes access times at most hourly ([filecache source](https://github.com/golang/tools/blob/master/gopls/internal/filecache/filecache.go), master).
- Bazel's disk cache collects by maximum size, maximum age or both, when the server has been idle for 5 minutes by default ([flags](https://bazel.build/reference/command-line-reference)).
- Watchman saves watches across restarts and reaps a watch with no queries, triggers or subscriptions after 5 days by default ([watch-project](https://github.com/facebook/watchman/blob/main/website/docs/cmd/watch-project.md); [config](https://github.com/facebook/watchman/blob/main/website/docs/config.md), main).
- Deleting a watched directory can be hazardous: Atlas's own [parcel-source.ts](../../src/indexer/parcel-source.ts) records a native macOS watcher crash and avoids watching the worktree metadata folder for that reason.

### CI and review checkouts

- GitHub's checkout action fetches one commit by default, cleans before fetching, and offers partial and sparse checkout ([actions/checkout](https://github.com/actions/checkout), v7). It makes checkouts cheap to create; it keeps no index.
- IntelliJ [shared indexes](https://www.jetbrains.com/help/idea/shared-indexes.html) move index cost to a build machine and reuse it.

### Built for long-lived checkouts

The following is inference from where each keeps state or how long it waits; none of these pages says "not for temporary checkouts": clangd's per-project shards, the FSMonitor daemon per working directory, Bazel's output base per path, Watchman's 5-day reap, git's three-month prune.

### Forgetting data safely

| Method | Used by | Works when | Fails when |
| --- | --- | --- | --- |
| Missing directory, after a grace period | git prune | The folder was deleted | The folder is abandoned but still there |
| Lock | git worktree | A disk is unmounted on purpose | Nobody remembers to unlock |
| Registered roots, mark and sweep | Nix, git objects | Every user of the data is a known root | A root is left behind and pins data for ever |
| Registry of projects, reference check | pnpm | Projects register on use | A moved project looks gone, so it keeps on doubt |
| Age since last access | gopls, Watchman, Bazel disk cache | Abandoned data is common and rebuild is cheap | Data needed rarely but costly to rebuild |
| Writer lease | Atlas [ADR 11](../adr/11-worktree-lifecycle.md) | Decides who may collect | Says nothing about which worktrees matter |

Reference counting on writes (as Atlas retires a file version when no overlay maps it) is exact only if every removal of a referrer is seen. A periodic sweep that compares the referrers with `git worktree list` repairs missed removals (inference).

## 4. Storage

### SQLite

- Its own guidance: any number of readers but only one writer at an instant; good for device-local data under about a terabyte; consider a client/server database beyond that or with many concurrent writers ([when to use](https://sqlite.org/whentouse.html), 2025-05-31).
- [WAL](https://sqlite.org/wal.html) (2026-08-25): same host only; reads slow down as the WAL grows; overlapping readers can starve checkpoints; transactions over several attached databases are not atomic. A corruption bug in WAL reset affected 3.7.0 to 3.51.2 and was fixed in 3.51.3 (2026-03-13). Node ships 3.53.0 in [v24.16.0](https://github.com/nodejs/node/blob/v24.16.0/deps/sqlite/sqlite3.h) and 3.51.3 in [v26.0.0](https://github.com/nodejs/node/blob/v26.0.0/deps/sqlite/sqlite3.h), so both have the fix.
- [Memory mapping](https://sqlite.org/mmap.html) (2022-04-18) is off by default; it shares the OS page cache, and an I/O error on a mapped file can crash the process. The default [page cache](https://sqlite.org/pragma.html#pragma_cache_size) (2026-12-04) is about 2 MB per database. [`open.ts`](../../src/sqlite/open.ts) sets neither.
- At most 10 databases can be attached by default, 125 at most ([limits](https://sqlite.org/limits.html), 2026-07-10).
- [`VACUUM`](https://sqlite.org/lang_vacuum.html) can need free space of twice the file size. [`WITHOUT ROWID`](https://sqlite.org/withoutrowid.html) can halve space and nearly double speed in some cases. [Partial indexes](https://sqlite.org/partialindex.html) index a subset of rows.
- [FTS5](https://sqlite.org/fts5.html) external-content tables can silently fall out of step with their content table; contentless-delete tables allow deletes without storing content.
- In Node: `node:sqlite` is built in, synchronous, and "release candidate" in the [v26 documentation](https://nodejs.org/api/sqlite.html).

### Alternatives

| Engine | Fit, from its own documentation | Needed in Node |
| --- | --- | --- |
| SQLite | Read-heavy, one writer, SQL over a graph | Built in (`node:sqlite`) |
| [LMDB](http://www.lmdb.tech/doc/) (1.0) | Memory-mapped key-value; one writer; readers never block; long read transactions grow the file; stale readers need a check; no remote file systems | Third-party native package ([lmdb](https://www.npmjs.com/package/lmdb) 3.5.12) |
| [RocksDB](https://github.com/facebook/rocksdb/wiki/RocksDB-Tuning-Guide) | LSM tree; trades write, read and space amplification; needs compaction tuning. Glean uses it | A third-party native binding; none was examined |
| [DuckDB](https://duckdb.org/docs/2.0/connect/concurrency.html) (2.0) | Analytics ([why](https://duckdb.org/why_duckdb)); one read-write process or many read-only | Native per-platform [bindings](https://github.com/duckdb/duckdb-node-neo) |

Atlas has no native database dependency today. It does have a native module, the file watcher [`@parcel/watcher`](https://github.com/parcel-bundler/watcher).

## 5. Eviction and admission

| Policy | Looks at | Note from source |
| --- | --- | --- |
| LRU | recency | Simple; does badly on database-like access such as scans ([2Q](https://www.vldb.org/conf/1994/P439.PDF)) |
| LFU | frequency | Needs ageing when popularity shifts ([TinyLFU](https://arxiv.org/abs/1512.00727)) |
| [2Q](https://www.vldb.org/conf/1994/P439.PDF) (1994) | second access | Constant time, no tuning claimed |
| [ARC](https://www.usenix.org/conference/fast-03/arc-self-tuning-low-overhead-replacement-cache) (2003) | both, self-tuning | Scan resistant |
| [W-TinyLFU](https://arxiv.org/abs/1512.00727) (2015) | admission by frequency | Small frequency sketch |
| [SIEVE](https://cachemon.github.io/SIEVE-website/) (2024) | one visited bit | Up to 63.2% lower miss ratio than ARC on some web traces, not all |
| [S3-FIFO](https://s3fifo.com/) (undated) | three FIFO queues | Lowest mean miss ratio on 10 of 14 datasets |
| [GreedyDual-Size](https://www.usenix.org/conference/usits-97/cost-aware-www-proxy-caching-algorithms) (1997) | recency, cost to rebuild, size | Built for entries that differ in size and cost |

SIEVE and S3-FIFO each report being best on many traces; those traces are web and key-value workloads with many small objects.

For Atlas (inference):

- Compiler processes are few, large and slow to start. Hit-ratio results from millions of small objects say little about them. GreedyDual-Size's idea, value per byte weighted by rebuild cost, with recency ageing, is the closest published fit.
- Query results and links are many and small. A simple scan-resistant policy is enough, if anything beyond LRU is measured to be needed.

Today [`budget.ts`](../../src/precise-resolver/typescript/budget.ts) evicts idle owners in LRU order, with no weight for size or cost.

## 6. Limits for memory and processor

- **One shared server.** gopls can run one daemon for all editors; each session keeps its own view over a shared cache, so savings equal the overlap. It exits one minute after the last client, by default ([daemon](https://go.dev/gopls/daemon)). Bazel's server exits after 3 idle hours by default ([`--max_idle_secs`](https://bazel.build/reference/command-line-reference)).
- **Bounded workers.** TypeScript 7 runs 4 checkers by default, and more raise memory ([7.0](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/)). rust-analyzer primes with as many threads as physical cores by default ([configuration](https://rust-analyzer.github.io/book/configuration.html)).
- **inotify** watches directories, not trees, so each worktree adds one watch per directory; queues can overflow ([man page](https://man7.org/linux/man-pages/man7/inotify.7.html)). The current kernel source sizes the per-user watch limit from memory, between 8,192 and 1,048,576, with 128 instances and 16,384 queued events ([inotify_user.c](https://github.com/torvalds/linux/blob/master/fs/notify/inotify/inotify_user.c), 7.4 development). git's page still says "typically 8192" ([fsmonitor](https://git-scm.com/docs/git-fsmonitor--daemon)). The sources disagree; distributions and kernel versions differ.
- **FSEvents** can drop events and then asks the client to rescan the subtree ([Apple guide](https://developer.apple.com/library/archive/documentation/Darwin/Conceptual/FSEvents_ProgGuide/UsingtheFSEventsFramework/UsingtheFSEventsFramework.html), archived, 2012).
- **Warm start.** FSEvents keeps event ids across restarts (same guide). `@parcel/watcher` can ask for events since a snapshot, but by brute force on Linux without Watchman ([README](https://github.com/parcel-bundler/watcher)).
- **Watch consolidation.** Watchman merges watches at a project root ([watch-project](https://github.com/facebook/watchman/blob/main/website/docs/cmd/watch-project.md)). Linked worktrees are separate roots, so this does not merge them (inference).

### What the Atlas code does with many worktrees

From reading the source. Nothing was run, so treat each item as a lead to test.

- The host starts indexing only the worktrees the store already holds and git still lists ([`create.ts`](../../src/tenant/create.ts), `beginIndexing`, line 532). ADR 11's amendment says the leader watches all worktrees; the code is narrower.
- Every covered worktree gets a watcher, a reconcile at start and another every 10 minutes ([`indexer.ts`](../../src/indexer/indexer.ts), `armIdle`, line 557). Nothing drops a worktree for being unused.
- A worktree's overlay is dropped only by a running Indexer that was covering it ([`indexer.ts`](../../src/indexer/indexer.ts), line 539; [`worktrees.ts`](../../src/indexer/worktrees.ts), line 50). One removed while no host ran is filtered out at the next start and never dropped. Its file versions then stay referenced and are never collected.
- Warm start asks for a compiler worker for every covered worktree ([`create.ts`](../../src/tenant/create.ts), line 518), while each worker by default reserves the whole memory budget ([`pool.ts`](../../src/precise-resolver/typescript/pool.ts), line 105). So only one fits.

## 7. Public scale numbers

Only numbers the source states.

| System | Size | Time | Memory or disk | Source, date |
| --- | --- | --- | --- | --- |
| git sparse index | over 2M files at `HEAD`, about 100k populated | status 1.3 s to under 0.2 s | index over 180 MB to under 10 MB | [GitHub, 2021](https://github.blog/open-source/git/make-your-monorepo-feel-small-with-gits-sparse-index/) |
| git FSMonitor | 393K files (Chromium) | status 17.6 s to 0.83 s | not stated | [GitHub, 2022](https://github.blog/engineering/infrastructure/improve-git-monorepo-performance-with-a-file-system-monitor/) |
| git FSMonitor | 2M files, synthetic | status 85.1 s to 0.75 s | not stated | same |
| Zoekt | 19,000 repositories, 2.6B lines, 166 GB | not stated | 22 GB live heap to 4 GB | [Sourcegraph, 2021](https://sourcegraph.com/blog/zoekt-memory-optimizations-for-sourcegraph-cloud) |
| Blackbird | 45M repositories, 115 TB, 15.5B documents | about 18 h to re-index | 25 TB index | [GitHub, 2023](https://github.blog/engineering/architecture-optimization/the-technology-behind-githubs-new-code-search/) |
| Glean | monorepos with millions of lines | simple lookup about 1 ms | not stated | [Meta, 2024](https://engineering.fb.com/2024/12/19/developer-tools/glean-open-source-code-indexing/) |
| clangd | Chrome-sized | multiple hours | several GB | [clangd](https://clangd.llvm.org/design/indexing), undated |
| gopls 0.12 | 28 popular repositories | faster start | about 75% less on average | [Go, 2023](https://go.dev/blog/gopls-scalability) |
| TypeScript 7.0 | VS Code | first error 17.5 s to under 1.3 s | full build 5.2 to 4.2 GB | [Microsoft, 2026-07](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/) |
| TypeScript 7.1 | VS Code, `--noEmit` | not quoted here | 8,401 to 6,162 MiB | [Microsoft, 2026-12](https://devblogs.microsoft.com/typescript/announcing-typescript-7-1/) |
| Atlas prototype | 10,000 files, synthetic | build 9.4 s; one file 11.8 ms | store 116 MB | [ADR 8](../adr/8-sqlite-store.md), 2026-10 |

No source found states index time and memory for a single TypeScript repository of several 100,000 files.

## 8. Approaches compared

| Approach | One big repository | Many short-lived worktrees | Main cost or risk |
| --- | --- | --- | --- |
| Facts keyed by content | Cheap re-index of unchanged files | Near-free attach for parsing | Path mapping and links still per worktree |
| Base plus delta layer | Keeps the base stable and compact | Small state per worktree | Query-time merge; compaction |
| Lazy, demand-driven links | Pays only for what is asked | An unused worktree costs little | First query is slow |
| Sparse checkout and sparse index | Cost follows populated files | Applies per worktree | Tools must understand it |
| Watcher per worktree | Fine for one | Watch limits, crashes on churn | Dropped events |
| Reconcile on demand | Scan cost grows with files | No cost while unused | Staleness until asked |
| Per-checkout index folder (clangd, Bazel) | Simple | Cold start and disk per worktree | No sharing |
| Shared daemon (gopls) | One cache | Savings equal overlap | Shared fate |
| Delete by registry or reachability | Exact | Needs a reliable removal check | A moved or unmounted path looks dead |
| Delete by age and size | Simple | Handles abandoned folders | May delete something still wanted |

### Where the sources disagree

- Zoekt index size: about 3 times, about 3.5 times, and 2 to 3 times the corpus (section 1).
- TypeScript 7 memory: "roughly half" in 2025, against 6% to 26% lower full-build memory at the 7.0 release. The 7.0 and 7.1 posts also give very different absolute figures for VS Code, measured differently.
- inotify watch limit: git's page says typically 8,192; the current kernel computes it from memory, up to 1,048,576.
- Eviction: SIEVE and S3-FIFO each report being best on the most traces, on their own trace sets.

## 9. What this suggests for Atlas (inference)

1. **Separate "known" from "active".** Attach a worktree as a path-to-hash map, and give watchers, reconciles and compiler workers only to ones a session has used recently. Evidence: lazy loading in [tsserver](https://www.typescriptlang.org/tsconfig/disableReferencedProjectLoad.html) and [gopls](https://go.dev/blog/gopls-scalability); [FSMonitor](https://git-scm.com/docs/git-fsmonitor--daemon) costs one daemon per directory.
2. **Forget by comparing the store with git, not by events.** On start and periodically, drop overlays whose worktree git no longer lists, with a grace period and respect for `lock`. Evidence: [git-gc](https://git-scm.com/docs/git-gc) grace periods; [pnpm](https://pnpm.io/cli/store) keeps on doubt; the code finding in section 6.
3. **Retire abandoned worktrees by last use.** Git never calls them prunable. Dropping an overlay is cheap to undo, because shared facts remain within the grace period. Evidence: [gopls](https://github.com/golang/tools/blob/master/gopls/internal/filecache/filecache.go) and [Watchman](https://github.com/facebook/watchman/blob/main/website/docs/config.md) age limits.
4. **Treat a first visit as a scan.** A newly seen worktree should not evict the compiler or links of one in steady use. Evidence: [ARC](https://www.usenix.org/conference/fast-03/arc-self-tuning-low-overhead-replacement-cache), [TinyLFU](https://arxiv.org/abs/1512.00727), [S3-FIFO](https://s3fifo.com/).
5. **Make worker sizes reflect the project, and weigh rebuild cost.** A reservation of the whole budget allows one worker. Evidence: [GreedyDual-Size](https://www.usenix.org/conference/usits-97/cost-aware-www-proxy-caching-algorithms); [`pool.ts`](../../src/precise-resolver/typescript/pool.ts).
6. **Keep SQLite.** Its stated range covers this size by a wide margin ([when to use](https://sqlite.org/whentouse.html)). Measure `mmap_size`, `cache_size`, checkpoint behaviour with many readers, and compaction before looking elsewhere.
7. **Look again at the precise tier with TypeScript 7.1's API** ([announcement](https://devblogs.microsoft.com/typescript/announcing-typescript-7-1/)). Snapshots and a native process may change the memory and sharing picture. Nothing read here says one server can share a program between two worktrees.
8. **For very large repositories, bound by project and by what is opened**, not by the whole tree. Evidence: project references, [gopls](https://go.dev/blog/gopls-scalability), [sparse index](https://git-scm.com/docs/sparse-index). ADR 9 already notes a whole-tree `ls-files` for each batch of new files; that is the kind of cost that grows.

## 10. Open questions only a measurement can answer

- How long does attaching a worktree take at 2,000, 20,000 and 200,000 files, split into listing, hashing, overlay writes and linking?
- How large is an overlay per worktree on disk, and what is the difference from a base in a real pull request or defect branch?
- How many worktrees exist, how many are ever queried, and how long between first and last use?
- How much memory does one compiler worker need per repository size, on TypeScript 6 and on 7.1? How long is a cold start?
- How many watches and how much memory do 30 watched worktrees use on Linux and on macOS? What happens when they are deleted under load?
- Does a second worktree of the same commit reuse resolved links, given that the resolution context may name the worktree path?
- How do query latency and WAL size behave with one writer and several sessions reading at once?
- Does `ls-files` with a sparse index give Atlas the file set it expects?

## Not verified

- No primary source was found for memory use of one TypeScript server shared by several checkouts.
- Pyright's large-project behaviour is covered thinly.
- No Node binding for RocksDB was examined.
- The Atlas code findings in section 6 come from reading, not from running.
- Old or archived sources are marked where used: the FSEvents guide (2012), the FSMonitor post (2022), the Zoekt posts (2021), the eviction papers from 1994 to 2003.

## Sources

All read 2026-12-25.

- Git: [worktree](https://git-scm.com/docs/git-worktree), [gc](https://git-scm.com/docs/git-gc), [maintenance](https://git-scm.com/docs/git-maintenance), [clone](https://git-scm.com/docs/git-clone), [partial clone](https://git-scm.com/docs/partial-clone), [sparse checkout](https://git-scm.com/docs/git-sparse-checkout), [sparse index](https://git-scm.com/docs/sparse-index), [update-index](https://git-scm.com/docs/git-update-index), [fsmonitor daemon](https://git-scm.com/docs/git-fsmonitor--daemon), [commit-graph](https://git-scm.com/docs/git-commit-graph), [scalar](https://git-scm.com/docs/scalar), [objects](https://git-scm.com/book/en/v2/Git-Internals-Git-Objects)
- GitHub posts: [sparse index](https://github.blog/open-source/git/make-your-monorepo-feel-small-with-gits-sparse-index/), [FSMonitor](https://github.blog/engineering/infrastructure/improve-git-monorepo-performance-with-a-file-system-monitor/), [code search](https://github.blog/engineering/architecture-optimization/the-technology-behind-githubs-new-code-search/), [stack graphs](https://github.blog/open-source/introducing-stack-graphs/)
- Search and graphs: [Zoekt design](https://github.com/sourcegraph/zoekt/blob/main/doc/design.md), [builder](https://github.com/sourcegraph/zoekt/blob/main/index/builder.go), [memory post](https://sourcegraph.com/blog/zoekt-memory-optimizations-for-sourcegraph-cloud), [shard merging](https://sourcegraph.com/blog/tackling-the-long-tail-of-tiny-repos-with-shard-merging), [performance](https://sourcegraph.com/docs/self-hosted/deploy/search-performance), [SCIP](https://scip-code.org/), [Kythe](https://kythe.io/docs/kythe-storage.html), [Glean post](https://engineering.fb.com/2024/12/19/developer-tools/glean-open-source-code-indexing/), [Glean incrementality](https://glean.software/docs/implementation/incrementality/)
- Language servers: [clangd](https://clangd.llvm.org/design/indexing), [salsa durability](https://salsa-rs.github.io/salsa/reference/durability.html), [salsa tuning](https://github.com/salsa-rs/salsa/blob/master/book/src/tuning.md), [rust-analyzer durability](https://rust-analyzer.github.io/blog/2023/07/24/durable-incrementality.html), [architectures](https://rust-analyzer.github.io/blog/2020/07/20/three-architectures-for-responsive-ide.html), [configuration](https://rust-analyzer.github.io/book/configuration.html), [gopls daemon](https://go.dev/gopls/daemon), [gopls scaling](https://go.dev/blog/gopls-scalability), [gopls filecache](https://github.com/golang/tools/blob/master/gopls/internal/filecache/filecache.go), [Pyright](https://github.com/microsoft/pyright/blob/main/docs/internals.md), [IntelliJ stubs](https://plugins.jetbrains.com/docs/intellij/stub-indexes.html), [shared indexes](https://www.jetbrains.com/help/idea/shared-indexes.html)
- TypeScript: [native port](https://devblogs.microsoft.com/typescript/typescript-native-port/), [7.0](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/), [7.1](https://devblogs.microsoft.com/typescript/announcing-typescript-7-1/), [progress](https://devblogs.microsoft.com/typescript/progress-on-typescript-7-december-2025/), [incremental](https://www.typescriptlang.org/tsconfig/incremental.html), [disableReferencedProjectLoad](https://www.typescriptlang.org/tsconfig/disableReferencedProjectLoad.html), [disableSolutionSearching](https://www.typescriptlang.org/tsconfig/disableSolutionSearching.html), [handbook](https://www.typescriptlang.org/docs/handbook/project-references.html), [performance wiki](https://github.com/microsoft/TypeScript/wiki/Performance)
- Builds and stores: [Bazel caching](https://bazel.build/remote/caching), [output directories](https://bazel.build/remote/output-directories), [flags](https://bazel.build/reference/command-line-reference), [Nix roots](https://nix.dev/manual/nix/latest/package-management/garbage-collector-roots.html), [Nix collect](https://nix.dev/manual/nix/latest/command-ref/nix-collect-garbage), [pnpm store](https://pnpm.io/cli/store), [pnpm worktrees](https://pnpm.io/git-worktrees), [actions/checkout](https://github.com/actions/checkout)
- Storage: SQLite pages linked in section 4, [Node sqlite](https://nodejs.org/api/sqlite.html), [LMDB](http://www.lmdb.tech/doc/), [RocksDB](https://github.com/facebook/rocksdb/wiki/RocksDB-Tuning-Guide), [DuckDB](https://duckdb.org/docs/2.0/connect/concurrency.html)
- Watching: [inotify](https://man7.org/linux/man-pages/man7/inotify.7.html), [kernel source](https://github.com/torvalds/linux/blob/master/fs/notify/inotify/inotify_user.c), [FSEvents](https://developer.apple.com/library/archive/documentation/Darwin/Conceptual/FSEvents_ProgGuide/UsingtheFSEventsFramework/UsingtheFSEventsFramework.html), [Watchman watch-project](https://github.com/facebook/watchman/blob/main/website/docs/cmd/watch-project.md), [config](https://github.com/facebook/watchman/blob/main/website/docs/config.md), [install](https://github.com/facebook/watchman/blob/main/website/docs/install.md), [parcel watcher](https://github.com/parcel-bundler/watcher)
- Eviction: papers linked in section 5.
- Buck2 [key concepts](https://buck2.build/docs/concepts/key_concepts/) was opened and gave nothing on caching, so it supports no claim here.
