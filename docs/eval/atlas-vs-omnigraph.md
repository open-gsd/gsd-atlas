# gsd-atlas vs Omnigraph — category analysis and positioning proposal

**Status:** Analysis recorded 2026-11-15. The decisions in §9 (P1–P3) are **applied** as of 2026-11-15 on the owner's instruction: dated amendments to [ADR 2](../adr/2-product-boundary.md), [ADR 13](../adr/13-mcp-contract.md) and [ADR 14](../adr/14-value-dashboard.md); an in-place reframe of `DESIGN.md` A32 and the two "beats grep" lines in [PROJECT.md](../../.planning/PROJECT.md); and an additive different-category entry in [free-alternatives.md](free-alternatives.md). The registered eval verdict `OVERALL: MVP not met` ([analysis.md](analysis.md)) is a historical record of the 2026-10 run and is unchanged; these amendments change the *claim* and positioning, not that recorded outcome.

**Date:** 2026-11-15 · **Trigger:** the public launch of [ModernRelay/omnigraph](https://github.com/ModernRelay/omnigraph) (repo created 2026-04-10; launch video 2026-11-12) and the question: *what was gsd-atlas attempting, why is it not working, how does Omnigraph claim to do what we wanted, and what did we miss or fail to explain?*

**Scope note.** Omnigraph is a public, MIT-licensed external project. Comparing gsd-atlas against it is within the mandate of [ADR 2 decision 9](../adr/2-product-boundary.md) and EVL-01 (the free-alternatives evaluation). It is a *different category* from the code tools in [free-alternatives.md](free-alternatives.md) (a completed five-tool scan covering LSP wrappers, repo-maps, codegraph and Memtrace), so it is recorded here rather than in that table.

---

## 1. What gsd-atlas is — as built, and as claimed

From [PROJECT.md](../../.planning/PROJECT.md) and [PRD §1](../PRD.md):

- **As built:** a local, MIT map of *one* codebase and the platform SDKs it targets. It derives facts from git (blob hashes) and the compiler, keeps them fresh per branch/worktree, and serves cited answers over MCP/CLI/skill. It is a **retrieval layer**: it reflects source; it does not hold knowledge an agent produces.
- **As claimed (original):** "Agents get correct, cited, current answers … instead of guessing from stale training data or sweeping the repo with grep." The success metric was *beats grep = fewer tokens consumed* at non-inferior accuracy, with verifiable file:line citations ≥ 80%.
- **As it stands:** the registered eval returned `MVP not met` — accuracy met (0.800 vs 0.751), tokens **not** met (47,375 vs 29,393 billable/session), citations **not** met (72.7% vs 73.7%, threshold 80%). The owner redefined the claim on 2026-10-22 to **cited exact facts at bounded cost** (tokens reported, not a goal; new gate N1–N4). Phase 4 is blocked on the owner's decision (D-04); the engineering fixes are not yet built.

## 2. What Omnigraph claims (their words; not independently verified)

From the [README](https://github.com/ModernRelay/omnigraph), the launch video, and Modern Relay's ["graph as code"](https://www.modernrelay.com/articles/graph-as-code) manifesto (read 2026-11-15). These are the vendor's claims; the architecture is taken at face value from their docs, not measured here.

- **Premise — "agents collapse the trinity."** Every database assumes you are one of three roles (user / workflow / operator). An agent is *all three at once*. Omnigraph therefore makes **six surfaces declarative** — schema, context (queries), writes (branches), policy, UI, deployment — "graph as code," one definition that fits in an agent's context.
- **What it is:** an object-storage-native graph database (Rust, MIT) with a **typed ontology** (`.pg` schemas enforced on every write), **unified retrieval** (graph traversal + vector ANN + BM25 + Reciprocal Rank Fusion in one query), **git-style branching** (a branch per agent/task, three-way merge, time travel), **Cedar policy as code** (enforced server-side on every mutation; the actor is resolved server-side, so a client cannot forge identity), and an open **Lance** format on S3/MinIO/local disk.
- **The stated workload:** "multiple agents sharing a typed world model to continuously retrieve and update context and coordinate work. Agents and UIs can become **thin stateless consumers of durable state**."
- **Use cases:** company brain · agentic memory (a versioned branch per agent or task) · context graph (decision traces and tribal knowledge) · dev graph (issues & dependencies coding agents read **and write**) · R&D/ML data layer.
- **Scale claim (marketing):** "In a typical hour, three agents working on one task read 34,000 nodes … propose four schema migrations … save fourteen traversals as queries … request six permissions … open eight branches, creating 4,100 nodes and 8,400 edges."
- **Operating principle:** "Accepted throughput — counted at acceptance: the work that passes review and is kept, not the work produced."

## 3. The category distinction: an index is not a record

This is the load-bearing insight, and it reframes everything else.

| | **gsd-atlas** | **Omnigraph** |
|---|---|---|
| **What it is** | A derived, rebuildable **index** of one repo | An authored, durable **record** (a world model) |
| **Source of truth** | git + compiler — the graph is *derived* and can be deleted and rebuilt | The graph itself (plus whatever feeds it) — a **system of record** |
| **Read / write** | Read-only over the repo (writes go to git) | Writable; every agent writes on its own branch, merged on review |
| **Scale axis** | 1,000 concurrent **readers**, read p99 ≤ 100 ms | Many agents **writing** and reconciling (branches, merge, policy) |
| **Scope** | One repo, per user, local | A domain/company graph shared across a fleet |
| **Retrieval** | Structural (compiler-precise) + fuzzy; **vector deferred to post-1.0** | Vector + BM25 + graph + RRF **in one query, core** |
| **Code precision** | ✅ Compiler-precise refs, `.cts`→`.cjs` emit map, ADR cites, file:line spans | ❌ General graph DB; needs an importer (SCIP/etc.) for code facts |
| **Freshness** | ✅ File watcher, re-index < 1 s | ❌ Does not watch a repo; freshness = what writes to it |
| **Privacy** | ✅ Fully local, no network, no server required | Runs a server (can embed); designed to be shared |
| **New knowledge** | ❌ Nowhere to put a fact an agent discovers | ✅ A branch — "an agent discovers it has nowhere to put a fact" |

An **index** can be wrong and is rebuilt; it reflects source. A **record** must be right or corrected; it accumulates authored knowledge. gsd-atlas was specified and built as an index, but its *motivation* ("replacing paid code-**memory** tools") and the user's intent were for a **memory**. That is the gap Omnigraph fills natively.

## 4. Why gsd-atlas is not working — two distinct failures

**(a) The eval failure (measurement/positioning).** The "beats grep = fewer tokens" gate was nearly unwinnable by construction: a fixed MCP context cost (tool definitions ≈ 34% of session tokens; cache *creation* is 64–75% of cost) is paid in every session whether or not the tool is called, so a per-question token comparison mostly measures *definition size*, not answer quality. Adoption was low (registered run 34–38%; Angular pilot 46.9% registered / **6.3%** with ToolSearch deferral) and attribution is weak (sessions that *called* atlas were *less* accurate, 73.3% vs 94.1%; only **64%** of cited lines equal a row atlas returned). This is the failure already being addressed by the N1–N4 gate redefinition.

**(b) The category failure (strategy).** Even if the new gate passes, gsd-atlas remains a read-only, per-repo index being sold as "code-memory." The capability that separates a *memory* from a *grep* — **coordinated, durable, writable shared state** — was scoped out because atlas does not write. Fixing the eval does not fix this. This is what §5 and §7 address, and it is the part Omnigraph's framing matches.

## 5. How Omnigraph claims to do what we were shooting for

| What gsd-atlas wanted (PRD) | Omnigraph's claim |
|---|---|
| "Persistent, shared, cited facts across sessions and agents" | Durable graph + branch-per-agent + time travel |
| "One host for many agents" / uncapped agents | Thin stateless consumers of one shared graph |
| Replace Memtrace (code-**memory**) | "Agentic memory: durable, versioned, a branch per agent or task" |
| Assemble high-precision context | One query: graph + vector + full-text + RRF |
| Decisions / tribal knowledge (the sibling docs graph) | "Context graph: decision traces and codified tribal knowledge" |
| Safe autonomous agents at scale | Branches make mistakes cheap + Cedar policy as code |

## 6. What was missed or not explained (the six gaps)

1. **An index was built where a memory was wanted — and there is no write path.** The PRD says "replacing paid code-memory tools," but the product is a derived, rebuildable index. When an agent discovers a fact not in code, gsd-atlas has *nowhere to put it*. That exact sentence is Omnigraph's opening line. The write path was never explained because atlas was scoped to reads — and that scoping *is* the strategic gap.
2. **The value was measured on an axis its own design loses.** Per-question tokens are dominated by fixed context cost. The real value is **amortized** — paid once, reused across a long session or a fleet. This was discovered late (the multi-question arm in [gate-redefinition-proposal.md](gate-redefinition-proposal.md) §4). Omnigraph is built on the amortized/fleet axis from day one.
3. **Readers were optimized; the valuable problem is coordinated writers.** The "1,000 agents" goal is 1,000 *readers*. The hard, differentiating problem for long-horizon agents is **concurrent writes** (branches, merge, policy). It was omitted because atlas does not write — but that omission is precisely what makes it "a fancy grep" rather than "a memory."
4. **The world was split into two stores plus a bridge, and the seam was never explained.** code (atlas) / decisions (the sibling docs graph), joined by a bridge an agent must cross. Omnigraph's **one typed graph** is simpler for the consumer. The reason for the split (the sibling's frozen decisions) was never stated, and an unexplained seam is friction.
5. **Semantic retrieval was punted to post-1.0.** The only edge over grep was structural precision; vector/semantic — the thing that actually beats grep at "assemble context" — was deferred (DESIGN A15). So 1.0 had no semantic edge, and the structural edge was eaten by fixed cost. Omnigraph ships vector+BM25+graph as core.
6. **The amortization / fleet value proposition was never stated — so the dashboard measures the wrong thesis.** Phase 8's dashboard reports per-session cost and "what atlas saved." The real pitch (and Omnigraph's) is: **pay the context cost once; many agents/sessions reuse it.** The meter was built for a per-question thesis already abandoned.

## 7. Where gsd-atlas still wins (the honest counterweight)

Do not read this as "Omnigraph replaces gsd-atlas." It does not do the product's actual strength:

- **Compiler-precise code facts** — the real TypeScript symbol table, `.cts`→`.cjs` emit mapping, ADR citations, file:line spans. Omnigraph is a general graph DB; it has no TypeScript compiler tier and would need an importer to get code facts.
- **File-watcher freshness** (< 1 s). Omnigraph does not watch a repository.
- **Fully local, no server** — cleaner for the privacy stance (ADR 2 decision 6) than a server-first design.

Their "34k nodes/hour, 8 branches" figures are **marketing claims** from their own docs; the architecture is taken at face value, not measured.

## 8. Recommendation: keep the engine, change the frame

The durable asset is the **producer**: compiler-precise, fresh, cited code facts. What failed is the **positioning** (cheaper-grep, per-question, read-only index). The pivot is already ~80% present in the roadmap:

- **Phase 9's SCIP importer + `bridge export` to the sibling docs graph** is exactly the adapter that turns code facts into graph-shaped records a shared world model (Omnigraph *or* our own) can consume.
- **Re-frame gsd-atlas as the code-fact producer layer** feeding a shared, writable world model — and stop gating it on per-question token cost. Gate it on the N1–N4 already defined (correctness + citations, cost *bounded*, adoption).
- The **memory** half (authored knowledge, branches, fleet coordination) is where we either **adopt** Omnigraph or build the write/branch layer — the piece never explained, and the piece that separates "memory" from "grep."

## 9. Decisions (applied 2026-11-15)

> Applied on the owner's instruction ("apply all", 2026-11-15). **P1** is a dated amendment to [ADR 2](../adr/2-product-boundary.md). **P2** is the already-decided claim reframe (owner 2026-10-22) applied to [ADR 13](../adr/13-mcp-contract.md), [ADR 14](../adr/14-value-dashboard.md), `DESIGN.md` A32 and [PROJECT.md](../../.planning/PROJECT.md). **P3** is an additive entry in [free-alternatives.md](free-alternatives.md). The ADR amendments are logged in the [amendment log](../adr/README.md). The text below is what was applied.

**P1 — Positioning (applied; amends [ADR 2](../adr/2-product-boundary.md)).**

> **Amendment 2026-11-15: Positioning as the code-fact producer layer.**
> Sources: [atlas-vs-omnigraph.md](../eval/atlas-vs-omnigraph.md); the registered eval verdict ([analysis.md](../eval/analysis.md)); [gate-redefinition-proposal.md](../eval/gate-redefinition-proposal.md) §5a.
> Decision 1 is refined, not rewritten; the original text stands unedited and this section governs where they differ.
> 1. **Positioning.** gsd-atlas is positioned as the **code-fact producer layer** for coding agents and for shared agent world models: it produces compiler-precise, fresh, cited code facts (definitions, references, imports, inheritance, ADR citations) and platform-SDK facts. It is **not** positioned as a "cheaper than grep" product, and its value is not claimed on per-question token cost.
> 2. **Value claim.** The value is **cited exact facts at bounded cost**, amortized over a session or a fleet, not minimized per question. (This aligns with the owner decision of 2026-10-22 recorded in [gate-redefinition-proposal.md](../eval/gate-redefinition-proposal.md) §5a; that decision governs the *gate*, this point governs the *positioning*.)
> 3. **Export is a first-class surface.** The `bridge export` (code-to-decision links) and the Phase 9 SCIP import are the means by which gsd-atlas's facts enter a shared world model. Decision 2 (sibling of the docs graph; never writes its store) is unchanged: gsd-atlas **exports** facts it derives; it does not become the world model.
> 4. **The memory half is a separate decision.** Whether gsd-atlas also provides the writable, branch-coordinated *memory* half (authored knowledge, a branch per agent) is **open** and out of scope for this amendment. It may be satisfied by adopting an external world model (e.g. Omnigraph) or by a later record; it is not assumed here.

**P2 — Claim reframe (applied; owner-decided 2026-10-22).** The "cheaper path" premise in [ADR 13](../adr/13-mcp-contract.md) Context, [ADR 14](../adr/14-value-dashboard.md) Context, `DESIGN.md` A32 and [PROJECT.md](../../.planning/PROJECT.md) is amended to *cited exact facts at bounded cost* per [gate-redefinition-proposal.md](gate-redefinition-proposal.md) §5a. Applied as dated amendments (the ADRs) and in-place reframes (`DESIGN.md` A32, `PROJECT.md`).

**P3 — Free-alternatives record (applied).** Omnigraph is added to [free-alternatives.md](free-alternatives.md) as a labelled different-category entry (shared world model / graph DB), distinct from the code-tool rows, so EVL-01's "re-checked before 1.0" covers it.

## 10. What this does not do

- It changes no registered verdict, replication, or pilot result; the 2026-10 eval outcome is a historical record and stands.
- It does not make the MVP met; only a registered run meeting the N1–N4 gate would, and only against that gate.
- It does not claim gsd-atlas wins on the new framing; it identifies where the category has moved and what that implies.
- The §9 decisions are applied (dated amendments / in-place reframes); they change the claim and positioning, not the recorded 2026-10 eval outcome.

## Sources

**External (Omnigraph; read 2026-11-15):** [GitHub README](https://github.com/ModernRelay/omnigraph) · [launch video](https://www.youtube.com/watch?v=FeAysJe6FGA) (2026-11-12) · ["graph as code" manifesto](https://www.modernrelay.com/articles/graph-as-code) (2026-07-24) · [omnigraph.dev](https://www.omnigraph.dev/) · [Modern Relay](https://modernrelay.com/).

**Internal (gsd-atlas):** [analysis.md](analysis.md) (registered verdict + figures) · [gate-redefinition-proposal.md](gate-redefinition-proposal.md) (N1–N4, §5a owner decisions) · [free-alternatives.md](free-alternatives.md) (EVL-01, plus the additive Omnigraph entry) · [offline-confirmation-2026-10.md](offline-confirmation-2026-10.md) · [priced-cost-and-baseline-regression.md](priced-cost-and-baseline-regression.md) · [PROJECT.md](../../.planning/PROJECT.md) · [PRD §1](../PRD.md) · [ADR 2](../adr/2-product-boundary.md), [ADR 13](../adr/13-mcp-contract.md), [ADR 14](../adr/14-value-dashboard.md).
