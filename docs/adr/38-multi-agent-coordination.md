# ADR: Multi-agent coordination

- **Status:** Proposed (2026-12-21). Atlas is alpha; this record is an open proposal.
- **Issue:** [#38](https://github.com/open-gsd/gsd-atlas/issues/38)
- **Part of:** [30-atlas-module-map](30-atlas-module-map.md)
- **Built on:** [PRD](../PRD.md) section 4.8
- **Checked against:** `main` at 417b812

## Context

The Open GSD team ranked the features Atlas takes from Memtrace's ideas: "multi-agent coordination is focus, code review second, and fingerprint last", built from codegraph plus Atlas's own features wherever they can be.

## Decision

1. **One module, Coordination,** with `claim(intent) → Lease` and `release(leaseId)`.
2. **An intent** names the session, the agent and the targets it means to change. Coordination asks the Code Map's `touch` ([34](34-code-map-routing.md)) what those targets reach and records the lease in Memory's event log ([35](35-memory-beside-mempalace.md)).
3. **Conflicts reach agents through the Guide.** When an edit touches what another agent's lease covers, the Guide's verdict carries the conflict and the other intent, under the same block-and-redirect rules ([31](31-guide-ask-and-tell.md)).
4. **Leases expire** when their session ends or after a configured idle time.
5. **The lease store** is the Fact Store for one machine. A shared store for team deployments is a hypothetical seam until the team store is evaluated (PRD section 14.2).
6. **Code review and the style fingerprint are not separate modules.** Review is the Guide's `check` intent over a diff, with Warden acting on the verdict. The style fingerprint is a prose-interpreted rule source in the Rulebook ([32](32-rulebook-and-rule-lifecycle.md)).

## Consequences

- Coordination is built after the Guide, Rulebook and Code Map exist.
- Its quality depends on how complete the Code Map's dependents are, which the evaluation measures.

Sources: PRD sections 4.8 and 14.2; the Open GSD team's answers of 2026-12-21.

## Amendment 2026-12-27: keeping agents apart, not directing them (Proposed)

From Google Cloud's guide to agent design patterns, Microsoft's [guide to agent orchestration](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/guide/ai-agent-design-patterns), the MCP project's [security guidance](https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices) and the evidence in [22](22-guide-role-in-the-software-factory.md), amendment of 2026-12-27. The decisions above stand unedited.

1. **Coordination keeps agents apart. It doesn't direct them.** It tells an agent that another one holds a target. It assigns no work, ranks no agent and settles no dispute; the builder, the planner or a person does.
2. **It is for agents that already run side by side.** Atlas doesn't recommend more agents. The evidence shows no gain from a group on repository tasks, so running several is the user's choice, and Atlas makes that choice safer.
3. **One writer for each target; readers claim nothing.** Asking, reading and reviewing need no lease and are never held up by one. Microsoft's guide lists changeable state shared between agents that run at the same time as a common mistake.
4. **Agents inside one session.** A lease names the session and, where the host gives one, the agent (decision 2). Where the host gives no agent id, the lease belongs to the session, and the answer says that Atlas can't tell the agents in it apart.
5. **Knowing a lease's id proves nothing.** MCP keeps no sessions, so a lease id travels as an ordinary argument, and MCP's guidance says that holding such a handle must not count as proof of who is calling. `release` therefore checks the caller's session, and an unknown or expired id gets an answer that says which it is.
6. **It has to earn its place** ([22](22-guide-role-in-the-software-factory.md), amendment of 2026-12-21).

**Measures, none based on time.** Edits redirected because of another agent's lease, how many of those were real overlaps, and leases that never met another agent. If real overlaps are rare, the module is reconsidered.

Sources: the pages linked above, read on 2026-12-27; [PRD](../PRD.md) section 4.8.
