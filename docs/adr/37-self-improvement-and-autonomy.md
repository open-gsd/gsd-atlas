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

## Amendment 2026-12-27: what a person sees before they approve (Proposed)

From Google Cloud's guide to agent design patterns and the evidence in [22](22-guide-role-in-the-software-factory.md), amendment of 2026-12-27. A person's approval is the default here, so it matters whether the person is still looking. People approved almost every one-step prompt in the data cited there, and turned down far more whole plans. The decisions above stand unedited.

1. **Proposals come as one list, not one prompt each.** A review ends in a short list that a person goes through in one sitting, and each proposal is approved or refused on its own.
2. **A proposal shows its effect, not only its argument.** Beside the evidence, a proposed rule change shows which past changes it would newly block and which it would let through, where the replay of [55](55-measure-wrong-blocks-by-replay.md) can tell. Where it can't, the proposal says so.
3. **Always approving is not, by itself, a reason for more autonomy (extends decision 5).** The Improver may point out that a kind of change is always approved. It then also shows how many of those changes were later reverted or overruled, and how many are too recent to tell. A person sets the level; Atlas never raises it.
4. **An approval covers what was shown.** When a proposal changes after it was shown, it is shown again.

**Measure, not based on time.** Approved proposals that were later reverted or overruled, by kind of change.

Sources: [22](22-guide-role-in-the-software-factory.md), amendment of 2026-12-27; [32](32-rulebook-and-rule-lifecycle.md); [PRD](../PRD.md) sections 4.7 and 12.

## Amendment 2026-12-28: a late outcome counts as new (Proposed)

From the same [research note](../research/video-medallion-real-time-data.md) as the amendment of 2026-12-28 to [35](35-memory-beside-mempalace.md). The decisions above stand unedited.

1. **`review(since)` reads what changed since then, not only what happened since then (narrows decision 1).** A verdict, a rule change or a finding is read again when its outcome was added or changed after `since`: a change was reverted, a finding was dismissed, a person overruled a rule. How old the first record is makes no difference. Otherwise a revert that comes after the review of its change is never seen.
2. **The outcome is written to the record it belongs to,** with its own date. The count that goes with an offer of more autonomy (amendment of 2026-12-27, point 3) then stays right for older changes too.
3. **The Improver reads records, not its own proposals.** An earlier proposal can stop a duplicate. It isn't evidence for a new one.

**Measure, not based on time.** Proposals that rested on an outcome recorded after its change had been reviewed.

Sources: [35](35-memory-beside-mempalace.md); [PRD](../PRD.md) section 4.7.
