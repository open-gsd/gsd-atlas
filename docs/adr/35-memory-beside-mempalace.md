# ADR: Memory beside MemPalace

- **Status:** Proposed (2026-12-21). Atlas is alpha; this record is an open proposal.
- **Issue:** [#35](https://github.com/open-gsd/gsd-atlas/issues/35)
- **Part of:** [30-atlas-module-map](30-atlas-module-map.md)
- **Built on:** [PRD](../PRD.md) sections 4.5, 4.6 and 6.3
- **Checked against:** `main` at 417b812; MemPalace 3.12.0

## Context

Agents ignore PRDs and ADRs kept as files. The Open GSD team wants shared memory of actions, "so past issue/triage/pr by agents and humans can be reviewed for diag or finding reasons. When did this change? When was this decided?" The team decided to "run it beside for now, we'll rebuild if it becomes a problem": MemPalace (MIT) runs beside Atlas as its own MCP server, with one palace per repository.

## Decision

1. **One module, Memory.**
   - `record(event)`: an action or decision with its source, written verbatim.
   - `recall(question)`: answers questions such as "when did this change?" and "when was this decided?", with citations.
   - `link(record, atlasRef)`: ties a memory record to a symbol, rule or decision.
2. **Memory port, a real seam:** MemPalace over MCP, and an in-memory fake in tests. A rebuild inside Atlas would be a third adapter.
3. **MemPalace keeps** verbatim records, the timeline of facts with valid-from and valid-to, the event log and hybrid search with an embedded local model, so there is no per-use cost.
4. **Atlas keeps** the links between MemPalace's records and its own code, rule and decision facts, in the Fact Store.
5. **One palace per repository.** Linking projects is not built; the team will evaluate it.
6. **Capture.** MemPalace's own hooks capture sessions in Claude Code, Codex and Cursor. Atlas adds verdicts, GitHub events (issues, triage, pull requests, reviews) and explicit decisions, all arriving through the Guide's `tell` ([31](31-guide-ask-and-tell.md)). Writes are queued; a verdict never waits on Memory.
7. **Decisions become OKF.** A recorded decision can be promoted to an OKF Decision concept once a person approves it ([23](23-governed-rules-as-okf-concepts.md)), so it becomes something Atlas checks against.
8. **Upgrades** are evaluated against the team's definition of breakage: "this feature went away" or "this feature was completely rewritten". A security change such as a required token is not breakage.

## Consequences

- MemPalace adds a Python runtime: a local install for one person, its own container in the reference deployments ([39](39-deployments.md)).
- The port hides MemPalace's tool names, so their churn changes one adapter.
- If MemPalace becomes a problem, its small core (action log, timeline, verbatim records, search, capture hooks) is rebuilt behind the same port.

Sources: PRD sections 4.5, 4.6 and 6.3; the Open GSD team's answers of 2026-12-21.

## Amendment 2026-12-28: how far memory has read, what is superseded, and where links live (Proposed)

From a [video on layered, current data for agents](../research/video-medallion-real-time-data.md) and the measurements listed there. Memory isn't built yet, so this adds to what it should do. The decisions above stand unedited.

1. **`recall` says how far it has read.** Records arrive by different ways and not at once: session hooks, GitHub events and Atlas's own queued writes (decision 6). For each of them an answer names the last thing taken in, and says whether writes are still queued or a source couldn't be read. This is what Memory gives the Guide so that it can state a gap beside the data ([31](31-guide-ask-and-tell.md), amendment of 2026-12-27, points 1 and 2).
2. **"No decision found" names what it covers.** When a source is behind or unread, the answer says that a decision may exist there. It isn't given as "never decided".
3. **A superseded record is shown as superseded.** `recall` puts the date and the state (in force, or superseded by which record) on every decision it returns, from the valid-from and valid-to of decision 3. The one in force comes first. Older ones are left out unless the question is about history, and the answer says how many there are. In one benchmark, two open models given the current version followed by undated older ones answered 32.7% and 68.4% right, and 98.3% and 95.7% with dates.
4. **A link's lasting copy lives with the record (changes decision 4).** Decision 4 keeps the links in the Fact Store. As built, their table is in the catalog, which is a cache that may be deleted and built again ([7](7-fact-store-interface.md), amendment of 2026-12-23, point 5). A link that a person or an agent made can't be built again from source. So `link` writes it to the repository's palace as a record of its own, with who made it and when. The table in the catalog is a copy for quick lookup, and deleting the catalog loses no link.
5. **Verbatim records stay the source.** Anything made from them, such as a link table, a summary or a count, can be built again from them and isn't recorded as evidence of its own.

**Open.** Whether MemPalace's tools can hold a link as a record that `recall` finds by its target, or whether Atlas needs a small file of its own for links that is not a cache.

**Measures, none based on time.** Answers of "not found" where the record existed or arrived later; and links lost or no longer resolving after a rebuild.

Sources: the research note linked above; [7](7-fact-store-interface.md), amendment of 2026-12-23; [PRD](../PRD.md) section 4.6.
