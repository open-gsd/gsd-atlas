# ADR: Self-improvement and autonomy levels

- **Status:** Proposed (2026-12-21). Atlas is alpha; this record is an open proposal.
- **Issue:** [#37](https://github.com/open-gsd/gsd-atlas/issues/37)
- **Part of:** [30-atlas-module-map](30-atlas-module-map.md)
- **Built on:** [PRD](../PRD.md) sections 3 (principle 7), 4.7 and 12
- **Checked against:** `main` at 417b812

## Context

Atlas reviews its own activity and improves. On autonomy the Open GSD team said: "User configurable, must approve everything to allow self resolution as with varying levels of autonomy granted."

## Decision

1. **One module, the Improver,** with one entry point: `review(since) → Proposal[]`.
2. **What it reads:** verdict history and repeats from Memory, findings people dismissed or overruled, questions agents ask often, canonical sources that changed, and local Metrics.
3. **What it proposes:**
   - a hook for a rule agents keep breaking;
   - a skill for a question asked often;
   - a review of a rule people keep dismissing, which may mean the rule is wrong;
   - a refresh of rules whose source changed.
4. **Proposals go through the Rulebook's `apply` as proposed rules,** never as stable ones ([32](32-rulebook-and-rule-lifecycle.md)).
5. **Autonomy levels.**
   - **Default:** a person approves every change.
   - **Higher levels** let Atlas apply chosen kinds of change itself, for example refreshing exact facts from a canonical source.
   - Every change Atlas applies itself is recorded in Memory and can be reversed.
   - Stable prose-interpreted rules and business rules never change without a person.
6. **The autonomy policy is configuration data,** not a seam, until a second policy engine is needed.

## Consequences

- The PRD's measure of dismissed findings feeds this module directly.
- The Improver is small; if it turns into a scheduler that only calls other modules, the deletion test is run again.

Sources: PRD sections 3, 4.7 and 12; the Open GSD team's answers of 2026-12-21.
