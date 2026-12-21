# ADR: gsd‑atlas product boundary

- **Status:** Proposed (was Accepted until 2026-12-19; see the amendment at the end)
- **Issue:** [#2](https://github.com/open-gsd/gsd-atlas/issues/2)
- **Ratified:** 2026-10-15
- **DESIGN.md:** A1, A13, A14, A16
- **Review findings addressed:** P‑1, P‑2, P‑3, O‑1

> Ratification note: ratified together on 2026-10-18 with every other record in this folder (see docs/adr/README.md).

## Context
Live code indexing and platform SDK facts were first drafted as a gsd‑graph feature (gsd‑graph PRD 0.2.0). Absorbing them would have overridden about half a dozen of gsd‑graph's frozen decisions: K1 (product), K4 (JSON store), K13 (no DB), the v1 non‑goal "full code AST/symbol graph", and others. gsd‑graph is the knowledge graph for docs, planning and decisions; code intelligence has a different engine (live index, compilers, grammars, SDK extraction), install footprint and contributor base.

## Decision
1. **gsd‑atlas is its own product**: a local map of a codebase and the platform SDKs it targets, for coding agents. Package `@opengsd/gsd-atlas`, CLI `gsd-atlas`, MCP `gsd-atlas-mcp`.
2. **Sibling of gsd‑graph, not part of it.** gsd‑atlas never writes gsd‑graph's store. It exports code‑to‑decision links through a bridge (gsd‑graph *Atlas bridge* PRD). Neither depends on the other at install time.
3. **No host coupling.** No dependency on gsd‑core, gsd‑graph or `.planning/`. gsd‑core is a validation corpus only.
4. **Borrow, don't depend.** Copy needed gsd‑graph code (provenance types, ids, path safety, lock, redaction, hashing, errors, MCP scaffold) with attribution headers.
5. **License:** MIT, matching gsd‑graph.
6. **Privacy:** no network by default, no telemetry. Feedback comes only through user‑controlled diagnostics: disabled by default, approved per data type, submitted by the user as GitHub issues (user‑controlled‑diagnostics ADR).
7. **Platforms:** macOS, Linux and Windows are 1.0 platforms, tested in CI from the MVP.
8. **MVP = gsd‑core development.** The first usable release indexes gsd‑core (TypeScript, `.cts` → `.cjs`, its ADRs) and serves its agents. Swift, SDK facts, multi‑repo hardening and enforcement hooks follow in later milestones, built on the same ADRs.
9. **Justify against free tools.** The PRD keeps an *Alternatives* section naming the free and open‑source tools evaluated (e.g. MCP servers that wrap language servers, repo‑map tools) and the gap each leaves; it's re‑checked before 1.0.

## Consequences
- The motivation is replacing paid tools (Memtrace and code‑graph tools); the alternatives section keeps that honest against free ones.
- gsd‑graph keeps its frozen K‑table; the code work no longer forces changes there.
- Two packages and two MCP servers to install; agents can use either or both.
- Borrowed code can drift from gsd‑graph; shared fixes are ported by hand.

## Alternatives considered
- **Extend gsd‑graph:** rejected; too many frozen decisions overridden, and docs‑graph users would carry the code engine's footprint.
- **Shared library package for both:** deferred; copy first, extract a shared package only if drift becomes costly.

## Amendment 2026-11-15: Positioning as the code-fact producer layer

Sources: [atlas-vs-omnigraph.md](../eval/atlas-vs-omnigraph.md); the registered eval verdict ([analysis.md](../eval/analysis.md)); [gate-redefinition-proposal.md](../eval/gate-redefinition-proposal.md) §5a.

Decision 1 is refined, not rewritten; the original text stands unedited and this section governs where they differ.

1. **Positioning.** gsd-atlas is positioned as the **code-fact producer layer** for coding agents and for shared agent world models: it produces compiler-precise, fresh, cited code facts (definitions, references, imports, inheritance, ADR citations) and platform-SDK facts. It is **not** positioned as a "cheaper than grep" product, and its value is not claimed on per-question token cost.
2. **Value claim.** The value is **cited exact facts at bounded cost**, amortized over a session or a fleet, not minimized per question. This aligns with the owner decision of 2026-10-22 recorded in [gate-redefinition-proposal.md](../eval/gate-redefinition-proposal.md) §5a; that decision governs the *gate*, this point governs the *positioning*.
3. **Export is a first-class surface.** The `bridge export` (code-to-decision links) and the Phase 9 SCIP import are the means by which gsd-atlas's facts enter a shared world model. Decision 2 (sibling of the docs graph; never writes its store) is unchanged: gsd-atlas **exports** facts it derives; it does not become the world model.
4. **The memory half is a separate decision.** Whether gsd-atlas also provides the writable, branch-coordinated *memory* half (authored knowledge, a branch per agent) is **open** and out of scope for this amendment. It may be satisfied by adopting an external world model (e.g. Omnigraph) or by a later record; it is not assumed here.

## Amendment 2026-12-19: status is Proposed

Atlas is alpha. The Open GSD team said on 2026-12-18 that its ADRs and PRD "are not set yet" and that marking them Accepted "is incorrect and overzealous". This record's status is therefore Proposed: it is an open proposal under review, and its earlier ratification is kept here only as history.

## Amendment 2026-12-21: proposed supersession by the module map

The PRD was rewritten from the start on 2026-12-21 and now describes Atlas as three things behind one interface: the atlas (SDKs and rules), the map (code graph) and the memory. Several decisions here no longer describe that product: Atlas as a sibling of gsd-graph, no network by default (the Open GSD team: "no-network isn't a rule it was a misinterpretation"), and a first release limited to gsd-core development (the first environments are now TypeScript and the full Apple SDK set).

This record is proposed for supersession by [30-atlas-module-map](30-atlas-module-map.md) and the PRD. Its status stays Proposed while that proposal is reviewed. Decisions that still hold carry over there: the MIT licence, never being pinned to gsd-core, and feedback only through user-controlled diagnostics ([15](15-user-controlled-diagnostics.md)).

Sources: [PRD](../PRD.md); [30-atlas-module-map](30-atlas-module-map.md); the Open GSD team's answers of 2026-12-21.
