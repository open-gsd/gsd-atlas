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
