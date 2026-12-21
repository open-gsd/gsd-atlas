# ADR: Governed rules and decisions are Open Knowledge Format concepts

- **Status:** Proposed (draft, 2026-12-19). Atlas is alpha; this record and the records it touches are open proposals.
- **Issue:** [#23](https://github.com/open-gsd/gsd-atlas/issues/23)
- **Touches:** [6-fact-model](6-fact-model.md) (no change to facts), [12-query-and-policy](12-query-and-policy.md) (Policy reads rules), [3-trust-boundaries](3-trust-boundaries.md) (who may turn enforcement on)
- **Checked against:** `main` at 7147e43; Open Knowledge Format v0.3 (`open-knowledge-format/open-knowledge-format` at `dfef2d1`, Apache-2.0)

## Context

The Open GSD team's rule (2026-12-18): "I want to use okf as the documentation engine not write our own." The factory shares rules, decisions, requirements and compliance packs between people who don't write code, the maintainer, the builder and Atlas. OKF is a directory of Markdown files with YAML frontmatter; only `type` is required, and it already defines provenance (`sources`), trust (`generated`, `verified` with `human:` actors), lifecycle (`status`, `superseded_by`, `stale_after`) and `x-` extension keys. Its validator and scanner are standard-library Python.

## Decision

1. **A governed rule is an OKF concept** with `type: Governed Rule`, its prose in the body for people, and the deterministic check in an extension key `x-atlas-check` that Atlas's Policy runs.
2. **Decisions (ADRs) may also be OKF concepts** with `type: Decision`, so a rule can link to the decision it enforces with a normal Markdown link.
3. **Lifecycle maps to enforcement.** `status: draft` is advisory only; a rule is enforced only when its status is `stable` and it carries a current `verified` event from a `human:` actor (OKF's human-reviewed tier). `deprecated` stops enforcement and follows `superseded_by`.
4. **Bundles live in the repository** (`okf/` or a path set in config), and teams may add a shared governance bundle. Atlas reads them; it never writes or weakens a stable rule.
5. **Compliance packs are bundles** of governed rules with an owner role, so approval of a pack's rules is limited to people who hold that role.
6. **Proposed rules from agents are written as `status: draft`** with `generated.by` naming the agent, so the trust tier always shows that no person has confirmed them.

## Consequences

- Atlas gains an OKF reader in the Policy path; facts and the store are unchanged.
- The `x-atlas-check` schema, and whether packs also export as NIST OSCAL, are open.

## Amendment 2026-12-21: performance budgets and skills

From Apple Developer's *Agentic coding practice* Episodes 4 and 5 (the Open GSD team's request, 2026-12-21):

1. **Performance budgets are OKF concepts.** A budget is a concept with `type: Attested Computation` that names the sanctioned measurement; a governed rule links to it. The builder and the maintainer run the measurement, on real hardware where the platform allows; Atlas records which rules a change was held to and does not judge performance by reading code.
2. **Knowledge goes in concepts, not skills.** Facts about the project belong in OKF concepts, types and API docs; agent skills carry process only.

## Amendment 2026-12-21: the settled sign-off split and rule families

1. **Decision 3 is proposed to be replaced** by the split the Open GSD team settled on 2026-12-21 ([32](32-rulebook-and-rule-lifecycle.md)): exact facts from the installed SDK and structured web data are enforced as soon as Atlas builds them, with the installed SDK winning where they disagree; rules Atlas interprets from prose need a person's sign-off before enforcement, and a signed rule keeps its signed meaning, flagged, when its source changes; people-written rules follow the configured autonomy levels.
2. **Rule families.** Exact-fact rules are a handful of OKF concepts over the SDK Catalog's tables, not one OKF file per fact.
3. **Decisions from memory.** A decision recorded in Memory can be promoted to a `type: Decision` concept once a person approves it ([35](35-memory-beside-mempalace.md)).
4. **Which source class a rule belongs to** is declared by its source adapter, never by the rule file itself.

Sources: [PRD](../PRD.md); [30-atlas-module-map](30-atlas-module-map.md); the Open GSD team's answers of 2026-12-21.
