# ADR: Atlas modules and seams

- **Status:** Proposed (2026-12-21). Atlas is alpha; this record is an open proposal.
- **Issue:** [#30](https://github.com/open-gsd/gsd-atlas/issues/30)
- **Supersedes (proposed):** [2-product-boundary](2-product-boundary.md), [9-tenant-composition](9-tenant-composition.md)
- **Built on:** [PRD](../PRD.md) (rewritten 2026-12-21), sections 1, 3, 9 and 10
- **Checked against:** `main` at 417b812

## Context

The PRD now describes Atlas as three things behind one interface: the atlas (SDKs and rules), the map (code graph) and the memory. The older records describe the alpha's runtime (a host, tenants, a fact store, a query module) rather than these product parts, and several of them no longer match what the Open GSD team wants: no network, a sibling of gsd-graph, an MVP limited to gsd-core.

The Open GSD team asked for the new architecture to be mapped with the codebase-design method (github.com/mattpocock/skills, `skills/engineering/codebase-design`), not written freehand. That method's words are used exactly here:

- a **module** has an **interface** (everything a caller must know: types, invariants, ordering, error modes, configuration, performance) and an **implementation**;
- **depth** is the leverage a caller gets per unit of interface;
- a **seam** is where an interface lives, and an **adapter** fills it;
- "one adapter means a hypothetical seam; two adapters means a real one";
- the **deletion test**: imagine deleting the module; if its complexity reappears across several callers, it earns its keep.

## Decision

1. **Seven product modules.** Each passed the deletion test.

   | Module | Interface | What it hides |
   |---|---|---|
   | Guide ([31](31-guide-ask-and-tell.md)) | `ask`, `tell` | Composing rules, map, SDK facts and memory per question; answer shaping; enforcement state; spec grilling and the completeness checklist |
   | Rulebook ([32](32-rulebook-and-rule-lifecycle.md)) | `judge`, `apply` | Rule sources, the environment profile, the rule lifecycle and sign-off, scoping, linter mapping, redirects, OKF reading and writing |
   | SDK Catalog ([33](33-sdk-catalog.md)) | `lookup`, `build` | SDK providers, SDK ids, symbol keys, availability across platforms, refresh |
   | Code Map ([34](34-code-map-routing.md)) | `touch`, `ask`, `status` | Routing questions to graph back-ends, identity mapping, freshness on every worktree, precise tiers, history from git |
   | Memory ([35](35-memory-beside-mempalace.md)) | `record`, `recall`, `link` | MemPalace's tools, palace per repository, links from its records to symbols, rules and decisions |
   | Improver ([37](37-self-improvement-and-autonomy.md)) | `review` | Turning verdict history, dismissals, repeated questions and changed sources into proposals; autonomy levels |
   | Coordination ([38](38-multi-agent-coordination.md)) | `claim`, `release` | Intents and leases built on the Code Map and Memory |

2. **Kept modules underneath.** The Fact Store ([7](7-fact-store-interface.md), [8](8-sqlite-store.md)) holds facts, SDK catalog tables, rule families and links. The Command Runner ([4](4-command-runner.md)) stays the one place a child process starts. Metrics stays local, with the opt-in usage counts of [15](15-user-controlled-diagnostics.md).

3. **Not modules.** These failed the deletion test or have one caller and nothing that varies:
   - **Review** is `guide.ask` with a diff, plus Warden acting on the verdict.
   - **The environment profile** exists only to scope rules, so it lives in the Rulebook.
   - **The style fingerprint** produces rules, so it is a Rulebook source.
   - **Spec grilling** has one caller, the Guide, and stays inside it ([36](36-spec-grilling-and-completeness.md)).
   - **Host, Tenant and Governor** are the solo runtime ([16](16-host-process-model.md)), not product modules.

4. **Real seams.** Each has at least two adapters today.

   | Seam | Module | Adapters |
   |---|---|---|
   | Surfaces | Guide | MCP, CLI, Claude Code hooks, Codex and Cursor forwarder, git pre-commit, skills, Xcode, gsd-core's planner, Warden |
   | Guide transport | Guide | In-process; socket or HTTP for Docker Compose and Kubernetes |
   | Rule sources | Rulebook | Apple docs and HIG JSON, App Store Review Guidelines, swift.org, linter catalogues, OKF bundles, style fingerprint; recorded fixtures in tests |
   | Check runners | Rulebook | Fact lookup; linters through the Command Runner; tree-sitter queries |
   | SDK providers | SDK Catalog | Apple (local SDK, docs JSON, Xcode MCP), Node and TypeScript; a Mac runner snapshot for servers |
   | Graph back-ends | Code Map | codegraph at a locked version, the alpha pipeline, a recorded fixture |
   | Refiners | Code Map | Swift (sourcekit-lsp and IndexStoreDB), TypeScript compiler |
   | Swift index transport | Code Map | Local on a Mac with Xcode; a Mac runner for servers |
   | Memory port | Memory | MemPalace over MCP; an in-memory fake |
   | SQL driver | Fact Store | `node:sqlite`, `better-sqlite3` |
   | Command Runner | Command Runner | The real runner; a recording fake |

5. **Hypothetical seams, not built until a second adapter is needed:** the team store (per-repository SQLite or a server database, PRD section 14.2), the coordination lease store and a shared session ledger for replicas, and an autonomy policy engine (configuration data until then).

6. **Deployments are compositions,** not a seam of their own ([39](39-deployments.md)).

7. **Unchanged principles from the PRD:** never pinned to gsd-core or Warden; OKF is the documentation engine; network access is allowed; success is never time-bound.

## Consequences

- The older records that described Atlas through its runtime are superseded or become the design of one adapter: [2](2-product-boundary.md) and [9](9-tenant-composition.md) by this record, [12](12-query-and-policy.md) by [31](31-guide-ask-and-tell.md), [5](5-language-modules.md) and [11](11-worktree-lifecycle.md) inside the Code Map's alpha back-end.
- The graph back-end seam is real only while the evaluation of codegraph against the alpha runs. If one back-end wins every kind of question, the deletion test is run again and the seam is removed.
- New modules land behind the interfaces above, so the alpha's code is kept where it fits and replaced where it doesn't, as the PRD's section 11 asks.

## Alternatives considered

The three key interfaces (Guide, Rulebook, Code Map) were each designed three ways, by separate designers with different constraints: a minimal interface, maximum flexibility, the most common caller first, and for the Code Map ports and adapters. The comparisons and picks are recorded in [31](31-guide-ask-and-tell.md), [32](32-rulebook-and-rule-lifecycle.md) and [34](34-code-map-routing.md).
