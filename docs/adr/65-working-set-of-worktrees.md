# ADR: A working set of worktrees, and compiler answers stored once

- **Status:** Proposed (2026-12-25). Atlas is alpha; this record is an open proposal.
- **Issue:** [#65](https://github.com/open-gsd/gsd-atlas/issues/65)
- **Part of:** [30-atlas-module-map](30-atlas-module-map.md)
- **Built on:** [8](8-sqlite-store.md), [9](9-tenant-composition.md), [16](16-host-process-model.md)
- **Would change:** [11](11-worktree-lifecycle.md), [13](13-mcp-contract.md), [34](34-code-map-routing.md); see "What this changes in other records"
- **Checked against:** `main` at d6e47704, and a trial of 0.1.0-alpha.1
- **Research:** [large-repositories](../research/large-repositories.md)

## Context

Agents make a worktree for one defect, one feature or one review, and leave many of them behind. Atlas treats every indexed worktree alike for as long as it exists: it watches it, reconciles it at every start and every 10 minutes, and asks for a compiler for it. [11](11-worktree-lifecycle.md) shares parsed files between worktrees, and that works. What is missing is a rule for how much effort a worktree deserves, and a reliable way to forget one.

The trial used a public clone of gsd-core (2,247 indexed files) with up to 12 built worktrees:

| Seen | Value |
| --- | --- |
| A second worktree with the same content | 8 KB of store |
| A worktree that differs by one line | 16 to 22 MB, nearly all of it compiler answers |
| Building a further worktree | 10 to 15 s |
| A quiet host with 12 worktrees | 0.1% of a core, about 1% over a whole reconcile cycle |
| Files written in a worktree nested below a built one | 36 to 40% of a core |
| A worktree removed while no host runs | its file list is never dropped |
| A worktree folder deleted without git while no host runs | nothing is watched any more, in any worktree, and no answer says so |
| A new worktree of an indexed repository | answers `not_indexed` until somebody builds it |

So neither SQLite nor the file lists are the problem at this size. The problems are effort spent on worktrees nobody uses, forgetting that depends on a host being there at the right moment, and compiler answers stored again for every distinct tree.

## Decision

### 1. One module, Working Set, decides how much effort a worktree gets

It lives inside the Tenant and is the only place that starts or stops work for a worktree.

```ts
interface WorkingSet {
  /** Somebody works in this worktree. Settles when it can be answered from, or says why it cannot. */
  use(worktree: string): Promise<Usable>;
  /** Compare with git, put unused worktrees to sleep, forget gone ones. Safe to call at any time. */
  tidy(): Promise<void>;
  /** Each known worktree, its state and the reason for it. */
  status(): readonly WorktreeState[];
}
```

Every request already names its worktree, so the Host calls `use` and nothing else. Agents and people see no new command.

| State | What Atlas holds | Enters it |
| --- | --- | --- |
| asleep | the file list in the store; no watcher, no reconcile, no compiler | known to the store, not used lately |
| awake | watcher and regular reconcile | a request names it |
| forgotten | nothing of its own | git no longer lists it, or its time is up |

- **A start wakes nothing.** Only the worktree of a request is woken. Waking reconciles first, and answers say `reconciling` until that is done, as they do today.
- **A compiler starts when a question needs one,** or for the worktree of the request that started the host. No worktree gets one because it exists.
- **Falling asleep is not a loss.** The next request wakes it, and shared facts are still there.
- **One failing worktree never stops another.** Each is woken by itself. Its failure is in `status` and in the `degraded` list of its own answers.

### 2. Forgetting compares the store with git and needs no event

`tidy` runs at each start and in idle time:

| What it finds | What it does |
| --- | --- |
| git no longer lists the worktree | forgets it at once |
| git lists it, the folder is gone | keeps it asleep; forgets it after `lifecycle.grace` (24 hours) |
| the same, but locked | keeps it asleep; the folder may be on a disk that is not mounted |
| the folder exists, unused for a long time | forgets it; the next request indexes it again |
| git cannot be asked | changes nothing |

**Atlas never deletes, prunes or unlocks a worktree.** It forgets only its own data, which it can build again. Forgetting drops the file list and the compiler answers that no other worktree uses; the collection rule of [11](11-worktree-lifecycle.md) does the rest.

### 3. A new worktree of an indexed repository is indexed when it is first asked about

Whoever built the repository has agreed to indexing it. Most files are known already, so the work is the difference. Until it is done the answer says so, instead of calling the repository unindexed.

### 4. Events inside another worktree are dropped before git is asked

A worktree below `.claude/worktrees/` lies inside the main checkout, so the watcher of the main checkout sees its changes. Each batch then lists the whole tree. The Source Tree knows every worktree's root, so an event below another root is dropped by its path alone.

### 5. Later: compiler answers are stored once per content

Today the answers are stored per snapshot, so one changed line stores all of them again. Two steps, each useful alone:

1. **Store once.** The answers of one file form a set with a hash. A snapshot points at sets. Equal sets are stored once, whichever tree they came from. The compiler still does the same work, and nothing can become wrong by sharing.
2. **Compute once.** Reuse a set without asking the compiler when nothing that could change it has changed: the file, the files it can reach through imports, global declarations, and the configuration. This saves the time as well, but a missed input gives a wrong answer that looks certain. It is built only if measurement shows that the time matters, and is compared with the compiler's own answers first.

Both stay inside the Fact Store and the Precise Resolver. Their interfaces do not change.

### 6. Later: several compilers, and very large repositories

- **A compiler reserves what its project needs,** by the last measured size, instead of the whole budget. Then more than one fits. When one has to go, the choice weighs last use against the time to build it again, and a worktree used once does not push out one in steady use.
- **Very large repositories are bounded by project.** The grammar tier covers the repository. The compiler loads only the projects that a question touches.
- **SQLite stays.** Its makers' own guidance covers far larger databases, and nothing measured points at it.

None of section 6 is designed further before there are numbers for 20,000 and 200,000 files.

## Design of the modules

- **Depth.** Three entry points hide the states, the timers, the comparison with git, the order of starting and stopping watchers, and the failures of single worktrees. Today that knowledge is spread over `beginIndexing`, `warmStart`, `armIdle` and the removal handling.
- **Deletion test.** Without Working Set, the Host, the Tenant and the Indexer would each decide again which worktrees matter. The fault with the deleted folder came from exactly that: one place lists worktrees, another refuses one of them.
- **Seams.** Git, the clock and the Fact Store are already injected. Working Set gets a function that wakes and one that puts to sleep, which the Indexer fills. Tests fill them with a list and move the clock, so every row of the tables above is a test without a real watcher.
- **codegraph.** It keeps one database per worktree ([34](34-code-map-routing.md)), so the same three calls decide when such a database is built, synced and deleted. No second rule is needed for it.

## What this changes in other records

Each of these gets its own dated amendment when the team agrees, not before.

- **[11](11-worktree-lifecycle.md), amendment 2026-10-16, point 3** has the leader watch and index every worktree. It would watch the awake ones.
- **[13](13-mcp-contract.md): only `build` creates a store, and one without a live file list answers `not_indexed`.** The first half stays: a repository that nobody built is never touched. The second half would change, or forgetting the last worktree would make a built repository look unbuilt. The store keeps a mark that it was built, and the read gate asks for that mark.
- **An earlier planning decision (D-11)** says that an unbuilt worktree is never indexed because a request named fresh paths. Section 3 reverses it for repositories that were built. This is question 2 below.
- **[34](34-code-map-routing.md): the Code Map owns freshness, with one watcher per worktree.** The Code Map still says what is fresh. The Working Set only decides for which worktrees that is kept up all the time: one watcher per awake worktree.
- **The [PRD](../PRD.md) (4.4) wants the graph to stay current on every branch and worktree, cheaply enough to run all day.** A sleeping worktree is brought up to date when somebody asks, so every answer is current or says that it is not. The store behind it may be older in between.

## Alternatives considered

- **Repair each fault where it is.** The smallest change, and right for the deleted folder, which should not wait for this record. It leaves the effort for unused worktrees as it is, and the next rule would again be spread over four places.
- **`attach` and `detach` called by whoever makes and removes worktrees.** Exact, if everybody calls it. Agents end without cleaning up, and the leftovers are the very problem.
- **Four levels with a score of recency, frequency and cost, as in web and block caches.** More precise when many worktrees compete. With one compiler and a few active sessions there is little to decide, and nobody could predict the result. Section 6 takes over the one part that matters, the cost of a rebuild.
- **A database per worktree.** Forgetting would be deleting a file. It gives up the sharing that makes a second worktree cost 8 KB.
- **Another storage engine** (LMDB, RocksDB, a server). A native dependency, and none of the faults above would go away. The team store is a question of its own ([39](39-deployments.md)).
- **A shared base with a small difference for each file list,** as clangd and Glean do. The trial shows that file lists cost almost nothing at this size. Worth another look at 200,000 files.

## Limits

- The first question to a sleeping worktree waits for a reconcile. The trial measured it only for twelve at once (about 20 s together), not for one.
- "Used" means that a request reached Atlas. A person editing in a worktree without asking lets it fall asleep; nothing is lost, but its next answer comes later.
- All numbers come from one repository, one Mac and up to 12 built worktrees.
- **This record does not repair the edit hooks that wait for each other** when four arrive at once. That is a fault in how a request holds a place in the Governor's queue, and it needs a fix of its own.

## Open questions for the Open GSD team

1. After how long without a request does a worktree fall asleep, and after how long is one whose folder still exists forgotten? The proposal is 30 minutes, as for an idle repository, and 14 days.
2. Should a new worktree be indexed at its first question (section 3), or only when somebody runs `build`, as today?
3. Which repository of 20,000 files or more may be used for the measurements of section 6?

## First step

Sections 1 to 4 for this repository's own worktrees: start with twelve known ones, ask about one, and see that only that one is awake; delete one folder without git, and see that the others are still answered correctly. Then the growth of the store is measured again before section 5 is planned.

The roadmap has the work in Phase 6: sections 1 to 4 (MAP-14 to MAP-17) before the codegraph adapter, and section 5 step 1 (MAP-18) after that measurement. Section 5 step 2 and section 6 are later requirements without a phase (CMPT-01, SCAL-01, POOL-01).

Sources: the [research](../research/large-repositories.md) with its links; the trial of 0.1.0-alpha.1 beside gsd-core (quick task 261225-u6p); `src/tenant/create.ts`, `src/indexer/indexer.ts`, `src/precise-resolver/typescript/pool.ts`.

## Amendment 2026-12-29: the answers used to plan sections 1 to 4 (Proposed)

The Open GSD team gave these answers so that sections 1 to 4 could be planned. Like the rest of this record they are a proposal. The text above is unchanged.

1. **A new worktree is indexed at its first question (open question 2, section 3).** In a repository that somebody built, a worktree that is new, or that Atlas forgot, is indexed when a question first names it. A repository that nobody built is never touched.
2. **A worktree falls asleep after 30 minutes without a request (open question 1).**
3. **A worktree whose folder still exists is forgotten after 14 days without a request (open question 1).** Atlas forgets its own data for it, which it can build again. It never deletes, prunes or unlocks a worktree.
4. **The first question to a sleeping or a new worktree waits at most 2,000 ms (section 1).** It is then answered with what there is, marked `reconciling`.

Where these values are to live, as the parts of sections 1 to 4 are built:

| Value | Setting |
| --- | --- |
| 30 minutes, 14 days, 2,000 ms | `DEFAULT_TENANT_TUNING` in `src/tenant/defaults.ts` |
| The grace period for a worktree whose folder is gone | `gc.graceMs`, 24 hours by default. Section 2 calls it `lifecycle.grace` |

Open question 3 stays open.

## Amendment 2026-12-29: sections 1 to 4 are built (Proposed)

Like the rest of this record this is a proposal. The text above is unchanged.

Tests that show sections 1 to 4:

| Section | Test file | Tests, by name |
| --- | --- | --- |
| 1, awake and asleep | `src/tenant/working-set.test.ts` | `host start wakes none`; `a request wakes its own worktree and no other`; `a failed wake stops no other worktree`; `falls asleep after 30 minutes without a request (D-03), and not at the limit`; `an answer waits at most 2,000 ms for a wake (D-05); a second request waits only the rest` |
| 2, forgetting | `src/tenant/working-set.test.ts` | `a worktree git no longer lists is forgotten at once, also an awake one, but not under a request`; `a worktree whose folder is gone is asleep, and forgotten one millisecond after the grace period`; `a locked worktree whose folder is gone is kept`; `an unused worktree is forgotten after 14 days`; `nothing is forgotten when git cannot be asked` |
| 3, the first index | `src/tenant/working-set.test.ts` | `a listed worktree the store does not know is indexed at its first request when the repository was built`; `nothing is indexed in a repository nobody built, for a folder git does not list, or by a follower` |
| 4, nested worktrees | `src/indexer/spawn-count.test.ts` | `writes in a nested worktree start no git process for the main checkout` |
| The first step | `scripts/working-set-e2e.test.ts` | `a restarted host wakes none, and one question leaves only its worktree awake`; `twelve worktrees: a question wakes one, a deleted folder stops no other`; `files written in a nested worktree start no git process for the main checkout` |

The growth of the store was measured again with `scripts/store-growth.ts`: a fresh clone of the public repository gsd-core at commit 744bc3b402a930e9331ed815a1326e561a632ac5 (2,277 indexed files at one worktree), 1, 2, 4, 8 and 12 worktrees, each linked worktree one line different in one file, built and resolved to the end, on Darwin 27.3.0 arm64 with Node 26.15.1. These are single runs on one machine, not a target or a limit.

| Worktrees | Store file, bytes | Added for each worktree since the row above, bytes | Of that, compiler answers | Everything else |
| --- | --- | --- | --- | --- |
| 1 | 71,639,040 | | | |
| 2 | 85,463,040 | 13,824,000 | 12,550,144 | 1,257,472 |
| 4 | 112,590,848 | 13,563,904 | 12,298,240 | 1,249,280 |
| 8 | 167,419,904 | 13,707,264 | 12,423,168 | 1,267,712 |
| 12 | 221,474,816 | 13,513,728 | 12,207,104 | 1,290,240 |

The last two columns are the bytes of the tables that grew, divided by the number of worktrees added, so they do not add up to the third column exactly. Compiler answers are about 90% of the growth: each further worktree stored 80,690 rows of them again. Most of the rest is the file list (`overlay_files`), about 1.25 MB for each worktree. That is more than the 8 KB that the trial in "Context" saw for a second worktree with the same content; this run did not look into the difference.

Section 5 is not built. Its first step removes the repeated compiler answers, and this measurement is the one the first step of this record asked for before it is planned.

## Amendment 2026-12-29: section 5, step 1 is built (Proposed)

Like the rest of this record this is a proposal. The text above is unchanged.

The compiler's answers of one file are now a set with a hash, a snapshot points at sets, and equal sets are stored once. The upkeep removes a set that no snapshot points at. The layout and the collection are in the 2026-12-29 amendment of [8](8-sqlite-store.md). The interfaces of the Fact Store and the Precise Resolver did not change.

`scripts/store-growth.ts` was run again on the same commit of gsd-core (744bc3b402a930e9331ed815a1326e561a632ac5), with the same numbers of worktrees, the same one-line change and the same system (Darwin 27.3.0 arm64, Node 26.15.1) as in the amendment above. "Before" is that amendment's measurement, "after" is the new one. These are single runs on one machine, not a target or a limit.

| Worktrees | Store file before, bytes | Store file after, bytes | Added for each worktree before, bytes | Added for each worktree after, bytes | Of that, compiler answers before | Of that, compiler answers after |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 71,639,040 | 64,008,192 | | | | |
| 2 | 85,463,040 | 65,536,000 | 13,824,000 | 1,527,808 | 12,550,144 | 77,824 |
| 4 | 112,590,848 | 68,165,632 | 13,563,904 | 1,314,816 | 12,298,240 | 65,536 |
| 8 | 167,419,904 | 73,555,968 | 13,707,264 | 1,347,584 | 12,423,168 | 75,776 |
| 12 | 221,474,816 | 78,860,288 | 13,513,728 | 1,326,080 | 12,207,104 | 70,656 |

The "added" columns are since the row above, divided by the number of worktrees added.

- A further worktree now adds 312 pointer rows, one for each file with answers, and no row of a set. Before, it added 80,690 rows of answers again. The 312 sets and their 25,520 edges and 55,170 asked sites are the same at 1 and at 12 worktrees.
- The file list is now most of the growth, about 1.25 MB for each worktree, as before.
- This change is the most favourable one for sharing. It adds a comment at the end of one file, so no reference site moves and no answer differs. A worktree with other answers in a file stores another set of that file.
- No upkeep ran during either measurement, and no snapshot went away. So these numbers show the sharing alone, not the collection. Tests show the collection.
- The time and the writes that a set costs were not measured. An answer that adds rows to a set writes the whole set of that file again.

Step 2, compute once, stays open and is not built.
