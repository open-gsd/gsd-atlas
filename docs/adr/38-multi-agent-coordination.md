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
