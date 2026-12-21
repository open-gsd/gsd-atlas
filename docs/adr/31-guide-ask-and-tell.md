# ADR: The Guide asks and tells

- **Status:** Proposed (2026-12-21). Atlas is alpha; this record is an open proposal.
- **Issue:** [#31](https://github.com/open-gsd/gsd-atlas/issues/31)
- **Supersedes (proposed):** [12-query-and-policy](12-query-and-policy.md)
- **Merges (proposed):** [13-mcp-contract](13-mcp-contract.md)
- **Part of:** [30-atlas-module-map](30-atlas-module-map.md)
- **Built on:** [PRD](../PRD.md) sections 4.3, 4.9 and 7
- **Checked against:** `main` at 417b812

## Context

Every surface reaches Atlas: MCP, the CLI, hooks in Claude Code, Codex, Cursor and git, skills, Xcode, gsd-core's planner and Warden. The hot path is a pre-edit hook with a budget near 20 ms; the slow path is grilling a feature request. The Open GSD team settled that when an agent asks, Atlas is the enforcer, and that a hook should "block and redirect to appropriate path, always", the same for solo and enterprise use.

The alpha split answering (Query, `ask(request) → Envelope`) from enforcing (Policy, a pure `decide(event, ledger, answer)` that was never built). Each hook adapter had to fetch the one answer a rule needed and pass it to Policy, so the sequencing lived in every adapter.

## Decision

1. **One module, the Guide, with two entry points.**
   - `ask(question, session) → Answer`: knowledge out. A question has an intent (`how`, `impact`, `history`, `check`, `plan`, `review`), optional text and optional anchors (symbols, files, a diff, SDK symbols, a request id), a token budget and a cursor.
   - `tell(event, session) → Verdict`: something happened, so what now? Events are session start and end, stop, before and after an action (edit, write, search, command, commit, push, pull request), an answer to a grilling question, a decision, and an external event such as a GitHub event.
   - The session names the worktree, the session and agent ids where the host has them, who is calling (an agent or a person), the surface, and the planner if one is in use.
2. **`ask` writes nothing durable.** Its one write is a disposable "consulted" mark in the session. Memory, decisions, answers and checklists change only through `tell`.
3. **A verdict is `proceed`, `redirect` or `escalate`.** `redirect` and `escalate` carry the rule, the approved way and the facts by type, so a block without them cannot be built.
4. **No facts, no block.** A verdict blocks only on a broken rule that may be enforced ([32](32-rulebook-and-rule-lifecycle.md)), with fresh facts and an approved way. The Guide brings touched paths up to date before deciding. If the facts stay stale, or Atlas has no approved way to offer, it answers `proceed` with the context and the reason in `degraded`.
5. **"Always" depends on the change, not on the ledger.** Whether a change is blocked depends on the change, not on whether the agent asked first. A compliant retry passes because it no longer breaks the rule. The session ledger only trims facts already given and counts repeats.
6. **Repeated redirects escalate.** When the same session, rule and target are redirected twice, the next verdict is `escalate`: still a block, now handed to the planner or a person. The Open GSD team accepted (2026-12-21) that this can stall an unattended swarm; it never quietly opens.
7. **No modes.** The same event gets the same verdict on every surface and in every deployment. The surface changes only who receives grilling questions.
8. **Atlas unreachable: fail open.** When a hook cannot reach the Guide, it allows the action; the git pre-commit hook and CI run `tell(before commit)` as the backstop (the Open GSD team, 2026-12-21).
9. **Enforcement state is internal.** The session ledger, consulted marks, open findings and the loop guard live inside the Guide. The alpha's pure `decide` stays as an internal seam for its own tests, not part of the interface.
10. **The response envelope carries over from [13](13-mcp-contract.md):** data, citations, watermark, `degraded`, `truncated`, the `more` cursor and hints; token budgets; fencing of untrusted text. Each answer also names the tier that produced it.
11. **Generated surfaces.** The MCP tools, CLI subcommands and skill routing are generated from a published schema of question intents and event kinds. The MCP adapter exposes one named tool per intent, because agents pick tools by name.
12. **Performance.** `tell` before an action reads stored facts only, with a p99 target of 20 ms. `ask` is cut to the token budget (default 2,000) with a cursor for the rest. Memory writes never sit on the hot path.
13. **Errors.** Domain problems come back in `degraded`, never as throws. The calls reject only `bad_request`, `unknown_worktree`, `not_permitted` (for example an approval sent by an agent) and, for the remote adapter, `unavailable`. Events are idempotent by id.

## Consequences

- Each hook adapter shrinks to a few lines: `proceed` becomes allow with context; `redirect` and `escalate` become a block whose reason is the rule, the approved way and the facts.
- Warden and gsd-core read the same published verdict, so neither is pinned to Atlas.
- Session state makes the Guide stateful; replicas in Kubernetes need sticky routing until a shared ledger exists (a hypothetical seam in [30](30-atlas-module-map.md)).
- `Answer` is a wide type that each intent fills in part, so callers learn which fields each intent returns.

## Alternatives considered (design it twice)

| Design | Interface | Why not picked |
|---|---|---|
| Minimal: `ask` and `tell` | Two calls; verdict types carry rule, way and facts | **Picked**, with the additions below |
| Flexible: `ask`, `judge`, `record`, `catalogue`, open string kinds in a registry | Four calls, surfaces generated from the catalogue | String kinds give up compile-time checks and tend to become a plugin system with stability promises. Its generated surfaces are kept (decision 11) |
| Common caller: one `guide(moment)` taking a union or plain text | One call returning ready-to-paste text | One entry point serving 20 ms hooks and long grilling hides cost in the moment kind, and structured callers (Warden, the planner) learn more interface, not less. Its "no facts, no block" and ledger-free "always" are kept (decisions 4 and 5) |

Sources: PRD sections 4.3, 4.9 and 7; [13-mcp-contract](13-mcp-contract.md); [12-query-and-policy](12-query-and-policy.md); `docs/AGENT-INTEGRATION.md`; the Open GSD team's answers of 2026-12-21.
