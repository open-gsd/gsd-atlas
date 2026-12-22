---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 19
subsystem: planning
tags: [decisions, guide, profile, resident-host]
requires: []
provides:
  - "Team rulings on research Open Questions 1, 5, 6, 7, 11 and 12, with the resolved values the dependent plans read"
affects: [04-03, 04-05, 04-06, 04-07, 04-09, 04-10, 04-11, 04-15, 04-17, 04-18, 04-20, 04-22]
key-files:
  created:
    - .planning/phases/04-resident-guide-hook-path-and-environment-profile/04-19-SUMMARY.md
    - .planning/phases/04-resident-guide-hook-path-and-environment-profile/04-CONTEXT.md
  modified: []
key-decisions:
  - "Q1: the five alpha code_* tools stay as aliases"
  - "Q7: profile at okf/atlas/environment-profile.md, type Environment Profile, id typed by the person, engines sets the Node floor"
  - "Q5, Q6, Q11, Q12: built-in launcher, CLI through the host, drain on upgrade, ledger persisted in Phase 4"
# This plan only records rulings. Its requirements are delivered by the plans that build them.
requirements-completed: []
completed: 2026-12-22
status: complete
---

# Phase 4 Plan 19: Team rulings before dependent work Summary

The Open GSD team ruled on the two published surfaces and on how the resident host runs, taking the recommended default each time, before any plan builds on them.

## Team decisions

The six questions were put to the team on 2026-12-22 as items 1 to 6 of a list of thirteen, each with its recommended pick. One reply covered the whole list. The full list is in 04-CONTEXT.md.

### Published surfaces (Open Questions 1 and 7)

Reply, verbatim: "ok on the decision points."

- `Q1 = aliases`
- `Q7.path = okf/atlas/environment-profile.md`
- `Q7.type = Environment Profile`
- `Q7.human_id = typed`
- `Q7.floor = engines`

### Resident host runtime (Open Questions 5, 6, 11 and 12)

Reply, verbatim: "ok on the decision points." (the same reply)

- `Q5 = builtin`
- `Q6 = through-host`
- `Q11 = drain`
- `Q12 = persist`

## Deviations from Plan

The questions were asked in the project conversation before the build instead of at the two checkpoints during it. The tasks are otherwise done as written.

## Verification

- Both replies are recorded with every resolved value the plan names.
- No source file changed.

## Known Stubs

None.

## Self-Check: PASSED
