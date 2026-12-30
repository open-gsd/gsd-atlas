# ADR: Code Map routes questions to graph back-ends

- **Status:** Proposed (2026-12-21). Atlas is alpha; this record is an open proposal.
- **Issue:** [#34](https://github.com/open-gsd/gsd-atlas/issues/34)
- **Merges (proposed):** [5-language-modules](5-language-modules.md), as the alpha back-end's design
- **Amends (proposed):** [11-worktree-lifecycle](11-worktree-lifecycle.md)
- **Part of:** [30-atlas-module-map](30-atlas-module-map.md)
- **Built on:** [PRD](../PRD.md) sections 4.4, 4.5, 6 and 11
- **Checked against:** `main` at 417b812; codegraph's `CodeGraph` class (`src/index.ts`)

## Context

Before an agent starts, Atlas must answer what a change touches: definitions, references, calls, imports, inheritance and conformance, routes, blast radius, affected subsystems and tests, cycles, dead code, the SDK symbols in use, and when code changed. Answers must stay current on every branch and worktree and say which tier answered.

The Open GSD team decided that codegraph (MIT) is reached only through Atlas's own adapter, with its version locked between Atlas releases and updated out of sequence only for a needed fix, and that the alpha's own indexer is evaluated side by side, keeping whichever answers each kind of question better. Precise Swift comes from sourcekit-lsp and IndexStoreDB on a Mac with Xcode.

## Decision

1. **One module, the Code Map, with three entry points.**
   - `touch(target, {depth, waitMs}) → Touch`: the default call. A target is a path, a path and line, a symbol name, a set of paths or a diff. The answer holds the resolved targets, dependents to the given depth, affected subsystems and tests, SDK uses, files that tend to change together, which back-end and tier answered each section, and gaps (stale, ambiguous, not found, capped, back-end failed, precise tier missing).
   - `ask(question) → Answer`: definitions, references, callers, callees, hierarchy, paged impact, routes, cycles, dead code, SDK uses, history and co-change.
   - `status()`: tiers active, the routing table, back-end versions and the watermark per back-end.
2. **Unsaved edits.** A caller may pass pending content for paths not yet written; it is answered on a throw-away overlay that is never stored and never moves the watermark.
3. **Each kind of question goes to a whole back-end.** The Code Map does not feed one back-end's facts into another's store: reproducing codegraph's resolver and its route, test and dead-code queries over a schema it changes often would be a fork without the name.
4. **Graph back-ends are a real seam:** codegraph (at the locked version, its usage tracking off, its own watcher off), the alpha pipeline (Source Tree, Indexer, Grammar Engine, Fact Store; [5](5-language-modules.md), [6](6-fact-model.md), [7](7-fact-store-interface.md), [11](11-worktree-lifecycle.md)), and a recorded fixture in tests. The adapter refuses any codegraph version but the locked one and drops out of routing rather than throwing.
5. **Routing is configuration.** A table maps each question kind and language to an ordered list of back-ends, with an optional shadow back-end whose disagreements go to Metrics. The side-by-side evaluation then runs continuously, with no caller changes.
6. **Refiners are a real seam.** Precise tiers rebind name-matched edges at the same span over any back-end's results: the Swift tier (sourcekit-lsp and IndexStoreDB, started through the Command Runner) and the TypeScript compiler tier.
7. **Swift index transport.** A local adapter on a Mac with Xcode, and a Mac runner adapter for Docker Compose and Kubernetes. A remote answer is at a commit; uncommitted files fall back to the parser tier and the answer says so.
8. **The Code Map owns freshness.** Source Tree's snapshot (path to git blob id) is the truth; each back-end reports what it has synced; the watermark compares the two. There is one watcher per worktree.
9. **Identity.** Every result carries Atlas's symbol identity ([6](6-fact-model.md)); back-end ids never leak out. Joining results across back-ends uses symbol identity and span.
10. **History and co-change** come from git through Source Tree, cached per commit.
11. **SDK uses are reported, not judged.** Judging them against the profile is the Rulebook's job, so the Code Map knows nothing about profiles.
12. **Errors.** Only `NotInRepo` and `MapClosed` are thrown. Missing data, a failed back-end, a missing Xcode and an ambiguous name come back as gaps.

## Consequences

- Choosing the winning back-end per kind of question is a configuration change.
- **The deletion test is run again after the evaluation.** If one back-end wins every kind of question, the back-end seam drops to one adapter and is removed.
- **Worktree cost on codegraph.** codegraph has no overlays, so each worktree needs its own codegraph database, which [11](11-worktree-lifecycle.md) avoided for the alpha. Seeding a new worktree's database from a sibling and syncing the difference may soften it; whether codegraph's `sync` works on a copied database is unchecked and is part of the evaluation.
- **Identity mapping** from codegraph node ids and Swift USRs is the hard part and gets its own contract tests, because drift breaks memory links quietly.

## Alternatives considered (design it twice)

All three designers placed the seam at the question, not at fact production.

| Design | Interface | Why not picked |
|---|---|---|
| Minimal: `ask(question, where)` with pending content | One call, 14 question kinds | No single call for the common case. Its pending overlay is kept (decision 2) |
| Common caller: `touch`, `ask`, `status` | One call answers what a change touches | **Picked**, with the additions from the other two |
| Ports and adapters: `ask`, `notify`, `status`, a `GraphBackend` port and a Swift index transport | Explicit ports for every cross-seam dependency | Its Swift index transport with a Mac runner is kept (decision 7); events come from Source Tree rather than a `notify` call |

Sources: PRD sections 4.4, 4.5, 6 and 11; codegraph `src/index.ts`; [5](5-language-modules.md), [6](6-fact-model.md), [7](7-fact-store-interface.md), [11](11-worktree-lifecycle.md); the Open GSD team's answers of 2026-12-21.

## Amendment 2026-12-29: one watcher for each awake worktree (Proposed)

Sources: [65-working-set-of-worktrees](65-working-set-of-worktrees.md), "What this changes in other records", and its amendments of 2026-12-29. Like the rest of this record this is a proposal. The text above is unchanged.

Decision 8 says that there is one watcher per worktree. As built there is one for each awake worktree. The Code Map still says what is fresh: Source Tree's snapshot is the truth, each back-end reports what it has synced, and the watermark compares the two. The Working Set only decides for which worktrees that is kept up all the time. A sleeping worktree is brought up to date when a request wakes it, and an answer given before that is done says so.

## Amendment 2026-12-30: the Code Map over the alpha back-end (Proposed)

Sources: decisions D-14, D-15 and D-16 of the Open GSD team, and the Code Map as built. Like the rest of this record this is a proposal. The text above is unchanged.

The Code Map answers over one back-end, the alpha. The codegraph back-end of decision 4 is not built, and it is work of a later block. Until then there are no routes, cycles or dead code, and `ask` by kind of question has no tool or command.

**Order of an answer.** `touch`, which `atlas_impact` asks, gives: `incomplete`, `pending`, the targets, the files that use a target directly, the affected tests, the more distant files, the subsystems, the SDK uses and the gaps. A list of users is a list of files. Each list says which back-end and tier answered it. The token budget cuts from the end.

**The line at the top.** The index does not follow each way in which code takes a name. So the Code Map compares its lists with a whole-word text search over the indexed files. When a list can miss files, `incomplete` comes first: why, and which files to examine. `check_total` counts them, and `computed_total` counts the files, beside those, that load a module from a calculated path whose end is not known. Where the end of such a path is certain, the load counts only when that name could load a file of the targets. The line is about searched text. It does not see a file that the index does not hold, such as a shell script or a JSON file, or a use by a new name that a re-export gave. Thus no answer is called complete.

**Content that is not written.** Decision 2 holds: `atlas_impact` takes `pending`, reads it through a reader that lives for one question, stores none of it and moves no watermark.

**Freshness.** `status` and `atlas_status` give `code_map`: the back-ends, the routing table, and for each back-end what it has `synced`, with its watermark. An answer of a back-end that has not read all changes has the gap `stale`. A question is answered from one state of the store. The Indexer commits file by file, so during a new index that state can hold new facts of some files and old facts of others. The alpha back-end keeps the rows of one state of a worktree between reads, until a write to the store or until the worktree sleeps.

**History.** The git reads lie in Source Tree: the history of a file or a line range, and one walk over past commits, each through a form that the Command Runner allows. What a list means lies in the Code Map. A file history follows a move and not a copy, and lists no merge commit. As D-16 says, an answer gives the 10 newest commits, the total when it is known and a way to ask for more, and no author. `atlas_history` also answers what changed since a commit or since a session began (`since`), and when a rule or the environment profile changed (`rule`). For `since`, the session ledger keeps the commit and the paths and hashes of changed files of each session, on the developer's machine. The ledger keeps this record for 30 days from the start of the session, and a later question about a removed record answers that no start is recorded.

**Files that change together** are not in `touch` and are no history answer. Decisions 1 and 10 name them; they stay for a later milestone (COCH-01).
