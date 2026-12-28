# Layered, current data for agents (a video): research

Research only. It says what the source claims, what Atlas already does, and what follows (marked as inference). It is not a design or a plan. Nothing was run on Atlas.

**Source.** IBM Technology, "How Does Medallion Architecture Deliver Real-Time Data to AI Agents?", [YouTube AM5A4yig7UY](https://www.youtube.com/watch?v=AM5A4yig7UY), 8:01, published 2026-12-27, read on 2026-12-28 as a full transcript at the Open GSD team's request. It is a vendor's explainer with one invented example (a bank's fraud assistant) and no measurements. The transcript is not kept here.

## What the video says

1. An agent acts as soon as something changes, so old data does more harm than it did in a report that a person read.
2. Data is refined in three layers: the raw record (bronze), a cleaned and joined version (silver), and a version ready for one use (gold).
3. The layers don't cause delay. The scheduled jobs between them do.
4. A better model doesn't make up for missing or old data, and handing over the raw data doesn't either.
5. Process what changed instead of building everything again.
6. Check quality and access all along the way, not afterwards.
7. Ask, for each decision, how current the data must be.

[Databricks](https://docs.databricks.com/aws/en/lakehouse/medallion) describes the same layers and adds that the raw layer keeps every record, so that the later ones can be built again and audited.

## What measurements add

- **A current and an outdated version side by side mislead a model, and dates fix most of it.** Given the current version of a fact followed by outdated ones, two open models answered 32.7% and 68.4% of questions right. With the year shown on each version they answered 98.3% and 95.7% ([arXiv 2611.19752](https://arxiv.org/html/2611.19752v1), a preprint; facts about people, not code).
- **Stored know-how goes stale.** After changes to a web interface, 23% to 26% of an agent's stored notes were judged out of date. Whether the notes were then worth less is not statistically clear ([arXiv 2612.11614](https://arxiv.org/html/2612.11614v1), a preprint).

## What Atlas already does

| Idea | In Atlas |
|---|---|
| Keep the map current as files change, and process only what changed | Built. Facts are keyed by content, one watcher per worktree feeds a queue, and an answer can wait for named paths ([ADR 9](../adr/9-tenant-composition.md), [ADR 11](../adr/11-worktree-lifecycle.md)) |
| Say how current an answer is | Built for the map: every answer carries a watermark and its stale paths ([ADR 13](../adr/13-mcp-contract.md)). Proposed for every intent: a gap is stated beside the data ([ADR 31](../adr/31-guide-ask-and-tell.md), amendment of 2026-12-27) |
| Never decide on old facts | No facts, no block: when facts stay stale the change goes ahead with the reason ([ADR 31](../adr/31-guide-ask-and-tell.md), decision 4) |
| How current, per kind of data | SDK facts are held per release, carry the date they were read, and are rechecked. Proposed for a changed source: exact facts change at once, and rules read from prose go back up for review ([ADR 33](../adr/33-sdk-catalog.md), [ADR 32](../adr/32-rulebook-and-rule-lifecycle.md)) |
| Check all along the way | A rule applies in its approved version, and an unapproved edit changes nothing ([ADR 32](../adr/32-rulebook-and-rule-lifecycle.md)) |

## What follows (inference)

Three gaps, all in parts that aren't built yet:

1. **Memory can't say how far it has read.** Its writes are queued and GitHub events arrive later, but nothing says that an answer shows through when it is complete. "No decision found" can then mean that the decision hasn't arrived. It also isn't said that a superseded decision is shown as one.
2. **Links between memory and code sit in a file that may be deleted.** [ADR 7](../adr/7-fact-store-interface.md) (amendment of 2026-12-23) puts them in the catalog and calls the catalog a cache that loses nothing a person wrote. A link that a person or an agent made can't be built again from source.
3. **The Improver reviews "since" a point.** A change that is reverted or overruled later than that would be missed if only new changes are read.

They are taken up in the amendments of 2026-12-28 to [ADR 35](../adr/35-memory-beside-mempalace.md) and [ADR 37](../adr/37-self-improvement-and-autonomy.md).

## Not taken

- **A streaming platform.** The watcher and the queue already do this job for one machine, and a platform would be an extra service that solo use doesn't need.
- **A limit in minutes on how old a fact may be.** Atlas compares versions and content instead, and nobody has measured such a limit.
- **The names bronze, silver and gold.** The parts have names already.
- **Changes to the code map.** Its freshness contract already covers the idea.
