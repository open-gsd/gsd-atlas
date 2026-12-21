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
