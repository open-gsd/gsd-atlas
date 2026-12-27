# ADR: Atlas is the guide in a three-role software factory

- **Status:** Proposed (draft, 2026-12-19). Atlas is alpha; this record and the records it touches are open proposals.
- **Issue:** [#22](https://github.com/open-gsd/gsd-atlas/issues/22)
- **Touches:** [2-product-boundary](2-product-boundary.md), [12-query-and-policy](12-query-and-policy.md), [13-mcp-contract](13-mcp-contract.md), `docs/AGENT-INTEGRATION.md` (R0 to R4)
- **Checked against:** `main` at 7147e43

## Context

The Open GSD team (2026-12-18 and 2026-12-19) describes an autonomous software factory with three roles that develop in parallel: a **builder**, which takes the best concepts of Sandcastle, GSD Core and GSD Path and runs each build in its own container; a **guide**, which is gsd-atlas; and a **maintainer**, which is Warden of the Gate. In his words, "atlas is the guide and adr/prd/rules enforcer", and "Core and atlas work in tandem with warden not developed by warden". Atlas has no model, so it cannot read prose and judge code against it; it enforces what can be checked deterministically.

## Decision

1. **Atlas is the guide.** In the builder's session it supplies the brief (R0), the edit gate on protected rules and checked decisions (R2), checks after each edit (R3) and the done gate on open violations (R4), as `AGENT-INTEGRATION.md` describes today.
2. **Atlas answers the maintainer.** For triage and review, Warden asks Atlas where symbols live, who calls them, which decisions and governed rules cover the changed code, and for per-rule results (`check --governed`). The answer is the existing envelope; no new trust is granted.
3. **Tandem, never pinned.** Atlas, Warden and the builder develop in parallel. None pins another's version; each run records the versions it used.
4. **Requirements reach Atlas as checks.** A PRD's acceptance criteria become frozen acceptance tests run by the maintainer; its structural requirements become governed rules that Atlas checks.
5. **Candidate rules arrive as proposals.** Rules proposed by the maintainer's retro or its optional dreaming loop arrive as draft governed rules and take effect only when a person promotes them.
6. **Solo and enterprise.** Everything here runs on one machine with local models and local embedding models (an NVIDIA gaming card or an Apple M-series Mac), and also in enterprise setups. Atlas itself needs no hosted service.

## Consequences

- No change to Atlas's code until the governed-rules work lands; this record names the role the code must serve.
- Languages beyond TypeScript and Swift, and how strictly Atlas enforces outside them, stay open.

## Amendment 2026-12-21: Apple's agentic coding practice

From Apple Developer's *Agentic coding practice* Episodes 3 to 5 (speakers' recommendations, adopted as proposals at the Open GSD team's request, 2026-12-21):

1. **The brief stays short.** R0 gives a few sentences (why the project exists, where its knowledge lives) and points at the OKF bundle, rather than loading the archive into every session.
2. **Done conditions become checks.** Where a plan's "how we know it is done" is structural, it becomes a governed rule Atlas checks; behaviour stays with the maintainer's frozen tests.
3. **Guardrails the compiler enforces.** Governed rules may require type-state boundaries and, for Swift, structured concurrency, so wrong code fails to compile and R3 reports it within the edit loop.
4. **Two output forms.** Atlas's answers keep the token-budgeted envelope for agents and a readable form for people on the CLI.
5. **Earn its place.** Each Atlas rule kind and hook is kept only while the maintainer's replay shows the work goes better with it than without it.

## Amendment 2026-12-21: block and redirect, and success measures

1. **Block and redirect replaces the rules R1 to R4 and their modes.** The Open GSD team: "block and redirect to appropriate path, always. does not differ." The Guide's verdicts ([31](31-guide-ask-and-tell.md)) carry the rule, the approved way and the facts; repeated redirects escalate to the planner or a person.
2. **"Atlas has no model" no longer holds in full.** Memory search uses an embedded local model, and grilling researches unanswered points ([35](35-memory-beside-mempalace.md), [36](36-spec-grilling-and-completeness.md)). Enforcement still rests on checkable rules.
3. **Earning its place** is measured by the PRD's success measures (section 12), not by the maintainer's replay alone.
4. The guide role is the Guide module of [30-atlas-module-map](30-atlas-module-map.md); it stays never pinned to the builder or Warden.

Sources: [PRD](../PRD.md); [30-atlas-module-map](30-atlas-module-map.md); the Open GSD team's answers of 2026-12-21.

## Amendment 2026-12-27: the guide's place in an agent design pattern (Proposed)

From Google Cloud's [guide to choosing a design pattern for an agentic AI system](https://docs.cloud.google.com/architecture/choose-design-pattern-agentic-ai-system) (last reviewed 2026-11-13), read at the Open GSD team's request together with the measured evidence behind the patterns. The guide gives no numbers and cites no measurements, so it is used as experience and not as proof. This section holds the shared evidence; [31](31-guide-ask-and-tell.md), [36](36-spec-grilling-and-completeness.md), [37](37-self-improvement-and-autonomy.md) and [38](38-multi-agent-coordination.md) carry what follows from it. The decisions above stand unedited.

1. **Atlas is a tool that agents use, not an agent and not a coordinator.** The guide itself points predictable, structured work to solutions without agents. A lookup, a rule check and a verdict are such work, so they stay code. Atlas gives no agent work, starts none and doesn't tell a builder which pattern to use.
2. **The same answers under every pattern.** One agent, a fixed sequence, agents side by side, a loop, a writer with a critic, or a swarm: each asks the same `ask` and `tell` and gets the same verdict for the same change.
3. **What a pattern does change is what Atlas has to be careful about:**

   | Where the agent works | What can go wrong | Where Atlas answers it |
   |---|---|---|
   | A loop of thinking, calling a tool and reading the result | A wrong result that looks right is carried into every later step | [31](31-guide-ask-and-tell.md), 2026-12-27, points 1 and 2 |
   | A loop that repeats | The same blocked change again and again | [31](31-guide-ask-and-tell.md), 2026-12-27, point 3 |
   | Several agents side by side | Two agents change the same code, or bring back answers that disagree | [38](38-multi-agent-coordination.md) and [36](36-spec-grilling-and-completeness.md), 2026-12-27 |
   | A person approving at set points | Approval becomes a habit | [37](37-self-improvement-and-autonomy.md), 2026-12-27 |

4. **The evidence, with its limits.** All but the last item are preprints. None of them tested Atlas or anything like it.
   - Agents recovered from 81% of temporary tool errors that said so, and from 28% of temporary ones that returned plausible wrong data. A 27B open model finished 44.5% of its tasks with sound tools, and 11.3% or 8.3% with plausible wrong output. These were not coding tasks ([arXiv 2606.05806](https://arxiv.org/abs/2606.05806)).
   - An 8B open model repeated a call with the same arguments and the same result in 29.0% of runs, and in 57.3% once its history was summarized. Blocking the repeat or reminding the model did not help it succeed ([arXiv 2610.19376](https://arxiv.org/abs/2610.19376)).
   - On 300 repository tasks, groups of agents scored 1.2 to 3.0 points below one agent for all four models tested. Only one of the four intervals leaves out zero, so this shows no gain rather than harm ([arXiv 2612.28759](https://arxiv.org/abs/2612.28759)).
   - People approved 97% of one-step permission prompts and turned down 39% of plans. This is a vendor's data in support of its own product default ([Anthropic](https://claude.com/blog/auto-mode-default-in-claude-code)).

Sources: the pages linked above, read on 2026-12-27, the papers in part; [PRD](../PRD.md) sections 2, 3 and 4.
