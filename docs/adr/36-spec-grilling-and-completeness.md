# ADR: Spec grilling and completeness

- **Status:** Proposed (2026-12-21). Atlas is alpha; this record is an open proposal.
- **Issue:** [#36](https://github.com/open-gsd/gsd-atlas/issues/36)
- **Part of:** [30-atlas-module-map](30-atlas-module-map.md), inside the Guide ([31](31-guide-ask-and-tell.md))
- **Built on:** [PRD](../PRD.md) sections 4.9 and 12
- **Checked against:** `main` at 417b812

## Context

The Open GSD team measures success by code completeness ("all features delivered in a feature request, all enhancements delivered") and by vagueness grilled before work starts. Grilling follows the `grill-with-docs` skill in github.com/mattpocock/skills (MIT): the plan is mapped as a design tree, each round asks every question whose prerequisites are settled, each question is numbered with a recommended answer, facts are looked up rather than asked, and decisions go to the person. On ownership the team answered: "if planner is used, send back to planner, if direct conversation atlas owns."

## Decision

1. **Grilling lives inside the Guide.** It has one caller and no dependency that varies, so it is not a module of its own. It is reached through `ask({intent: 'plan'})` and `tell({kind: 'answer'})`.
2. **Who asks.** When gsd-core's planner or another planner is in use, Atlas returns its questions to the planner, which asks the person. In a direct conversation Atlas asks them itself. This is a property of the session, not an adapter.
3. **Each question** is numbered, carries Atlas's recommended answer and the environment's rules and facts as context.
4. **Unanswered points are researched.** When an answer is `unknown` or doesn't come, Atlas researches the point through the Code Map, Memory and canonical sources, and reports the pitfalls and the issues that need resolution. It never silently guesses.
5. **What settles becomes OKF.** Answers and decisions become OKF concepts (Decisions and glossary terms) linked to the request, written as proposals a person approves.
6. **The request becomes a checklist** of its features and enhancements. On stop, commit and pull request events, the Guide redirects while an item is neither delivered nor removed from scope by a person.

## Consequences

- Completeness is checked against the checklist, not against an agent's own report.
- A person can remove an item from scope; an agent cannot.
- The measure "vague points that reached code unresolved" (PRD section 12) is counted from the checklist and Memory.

Sources: PRD sections 4.9 and 12; github.com/mattpocock/skills `grill-with-docs`; the Open GSD team's answers of 2026-12-21.

## Amendment 2026-12-23: item IDs and research that isn't told the goal

From BMAD-METHOD 7.3.0 (github.com/bmad-code-org/BMAD-METHOD, MIT), read at the Open GSD team's request: it carries requirement IDs word for word from plan to result, and it researches existing code without saying what will be built. The ideas are used with credit; no text or code is copied. The decisions above stand unedited.

1. **Every checklist item has a permanent ID (extends decision 6).** An item is a feature, an enhancement or something the request says must not happen. Its ID is given when a person approves the checklist, is stored with the item in OKF, and is never reused. A reworded item keeps its ID; an item whose meaning changes gets a new one, and the old one stays on record with a link to it.
2. **Tests and evidence name the ID.** The builder's or maintainer's tests say which IDs they cover, and each result is recorded against those IDs as passed, failed or not verified. An item that no evidence names is not verified, which counts as not delivered. Atlas checks that the evidence exists and is current; whether a test really proves the behaviour stays with the maintainer's frozen tests.
3. **Gaps are found in both directions.** The Guide reports items that no test names, and tests that name an ID the checklist doesn't hold. This needs no model. An item a person removes from scope keeps its ID, with the reason.
4. **IDs are shared, not copied.** Warden of the Gate's proposed ADR 0046 keeps the IDs of a request that already has them, so one ID can follow an item from the request to the merge. Neither project waits for the other.
5. **Research into existing code isn't told the goal (narrows decision 4).** When an unanswered point turns on how the code works today, and a model has to read code to answer it, the question goes to a session that is asked only that question. It isn't given the request or the planned change, so that it describes the code as it is and not as the plan needs it to be. Facts the Code Map answers directly don't need this.
6. **Citations are checked at the commit that was read.** Each claim from that session cites a file, a line and a commit. A script confirms that the cited text is there at that commit. A claim that fails is reported as unconfirmed and doesn't settle the point.

**Where point 5 pulls against decision 4.** Decision 4 researches a point because a known request needs it, and it reports pitfalls, which can't be judged without knowing the request. So the work is split: how the code behaves today is researched without the goal, and the Guide, which holds the request, then works out the pitfalls from the confirmed answers. SDK documents, Memory and other sources are still researched with the request in view.

**Measures, none based on time.** Items that reached delivery not verified, or that were neither delivered nor removed by a person; and wrong claims about current behaviour in research, with the goal withheld and with it given. Points 5 and 6 are kept only if withholding the goal does better ([22](22-guide-role-in-the-software-factory.md), amendment of 2026-12-21, point 5).

Sources: BMAD-METHOD 7.3.0 at commit `2047f07` (`docs/reference/ticket-tree.md`, `skills/core-tools/bmad-deep-recon`), read and not run; [31-guide-ask-and-tell](31-guide-ask-and-tell.md); [34-code-map-routing](34-code-map-routing.md); PRD sections 4.9 and 12.

## Amendment 2026-12-27: how grilling ends, and answers that disagree (Proposed)

From Google Cloud's guide to agent design patterns ([22](22-guide-role-in-the-software-factory.md), amendment of 2026-12-27). Grilling is a loop, and the guide's first warning about loops is an end that isn't defined. The decisions above stand unedited.

1. **Grilling ends when no point is open.** A point is closed in one of three ways: a person answered it, it was researched and its pitfalls were reported (decision 4), or a person removed it from scope. There is no limit on the number of rounds.
2. **A round that settles nothing isn't asked again.** Its open points go to research at once, so the same questions never come back unchanged. What research can't settle is listed as an issue that needs resolution, and grilling still ends.
3. **An agent saying it is satisfied ends nothing.** The end is read from the points, not from a model's opinion of the plan.
4. **Answers that disagree are shown, not merged.** Research may be done by several sessions side by side, or find two sources that differ. The Guide shows both with their sources. An exact fact from a canonical source settles it where there is one (PRD section 8); otherwise the person decides. No model blends them into one answer.

**Measures, none based on time.** Points still open when work started, and points where the sources disagreed and nobody was told.

Sources: [22](22-guide-role-in-the-software-factory.md), amendment of 2026-12-27; [PRD](../PRD.md) section 4.9.

## Amendment 2026-12-29: a change is held for the items it names (Proposed)

Decision 6 redirects a stop, a commit or a pull request while any item of the request is neither delivered nor removed. A request is often delivered in several pull requests, and a maintainer such as Warden commits the tests before the change that makes them pass. Read literally, the first of those would be held until the last is done.

1. **A change says which item IDs it is for** (IDs are in the amendment of 2026-12-23). The Guide holds it for those items only.
2. **The whole list is checked once,** when the request itself is closed. An item that no change names is found there and is not lost.
3. **A change that names no item** is shown as such. It is not held for the whole list.

Not built, like the rest of the checklist.

**Measure, not based on time.** Requests closed with an item that was neither delivered nor removed by a person.

Sources: [PRD](../PRD.md) sections 4.9 and 12; decision 6 above.
