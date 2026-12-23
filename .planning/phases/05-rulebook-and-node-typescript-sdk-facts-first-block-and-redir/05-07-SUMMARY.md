---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: 07
subsystem: rulebook
tags: [semver, engines, node-availability, back-ports]

requires: []
provides:
  - "availabilityOver({ added, removed, engines }): present, absent with the lacking ranges, or unknown"
  - "effectiveRange({ declared, floor }): the declared engines range at or above the confirmed floor, or null"
  - "linesIn(engines, newestMajor): the Node majors a range reaches"
affects: [05-17, 05-18, 05-20, 05-21]

actuals:
  tokens: 4700
  tasks: 2
  commits: 4
commits: 4
plan_head_before: d87b397db1d77c4cc9b50b1e590fdf5a90a5970e
plan_head_after: 7ac9e19b9892bdc75209a73554a6d0a085a418ef

tech-stack:
  added: []
  patterns:
    - "Where a version list can be read two ways, the reading that reports less is taken"

key-files:
  created:
    - src/rulebook/node-range.ts
    - src/rulebook/node-range.test.ts
  modified:
    - src/rulebook/profile/semver.d.ts

key-decisions:
  - "A Node 0.x entry beside a later one means the API is present from that 0.x version on, parts of later listed lines included"
  - "Two releases on one line, like an entry more than one major below the range, make skipped lines count as available"
  - "The 256-character limit applies to the declared range (repository text); a range that is already narrowed is parsed up to 4096"

requirements-completed: [PROF-06]

coverage:
  - id: D1
    description: "An API's availability over an engines range, with the lacking versions named per Node line"
    requirement: "PROF-06"
    verification:
      - kind: unit
        ref: "node --test src/rulebook/node-range.test.ts (cases of availabilityOver)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The range a repository promises and the Node lines it reaches"
    requirement: "PROF-06"
    verification:
      - kind: unit
        ref: "node --test src/rulebook/node-range.test.ts (cases of effectiveRange and linesIn)"
        status: pass
    human_judgment: false

duration: 6min
completed: 2026-12-23
status: complete
---

# Phase 5 Plan 07: Availability over an engines range Summary

**Three pure functions in `src/rulebook/node-range.ts` say in which Node versions of a repository's `engines` range an API is missing, back-ports included, and answer `unknown` when the data cannot be read.**

## Performance

- **Duration:** about 6 min
- **Started:** 2026-12-23T21:37:12Z
- **Completed:** 2026-12-23T21:43:30Z
- **Tasks:** 2
- **Files modified:** 3

## Accomplishments

- `availabilityOver` names what is missing as `23.x`, `>=24.16.0 <24.18.0` or `>=25.0.0`, lowest line first.
- `effectiveRange` narrows the declared range to the confirmed floor and never widens it.
- `linesIn` lists the majors a range reaches, with the newest known major as a parameter.

## Task Commits

1. **Task 1: Where an API is missing** - `b705959` (test), `f335138` (feat)
2. **Task 2: The effective range and its lines** - `d430fd1` (test), `7ac9e19` (feat)

No refactor commit was needed.

## RED evidence

Each RED commit holds the tests and a stub that answers nothing, so the failures are assertion failures and not load failures. `check tdd-red-evidence` returned `RED_EVIDENCE_OK` for both.

- Task 1: target `added in exactly the floor is available`, 11 of 12 failed. Semantic assessment: the target ran and failed on its assertion (expected `present`, the stub answered `unknown`). The one passing case expects `unknown`.
- Task 2: target `the lines a range reaches, up to the newest known one`, 6 of 18 failed. Semantic assessment: the target ran and failed on its assertion (expected lines 24 to 26, the stub answered an empty list). All 6 failures were the new cases.

## Verification

`node --test src/rulebook/node-range.test.ts` (18 of 18), `npm run typecheck`, `npm run lint` and `npm run schema:check` passed. The full suite was not run here; the orchestrator runs it after the wave is merged.

## Notes for later plans

- `src/rulebook/index.ts` does not export these functions yet, because it is not in this plan's files. The first caller outside `rulebook` (the host) has to add the export.
- A list with `removed` but no `added` is `unknown`, so a removal alone is never reported. 05-20 should know this before it relies on `removed`.
- `engines` of `availabilityOver` is the result of `effectiveRange`; `null` is accepted and gives `unknown`.
- The lower end of every lacking range, the open end included, is the lowest version the `engines` range allows there.
- When the declared range is missing, unreadable or longer than 256 characters, `effectiveRange` gives `>=floor` if a floor was confirmed.

## Decisions Made

See `key-decisions` above.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] A Node 0.x entry also covers parts of later listed lines**
- **Found during:** Task 1
- **Issue:** The task's action filled only skipped lines. A list such as `0.1.92`, `22.16.0` over `>=22.12.0` would then report `>=22.12.0 <22.16.0` as missing, which is the false report that the plan's prohibition and 05-RESEARCH.md (Pattern 2) rule out.
- **Fix:** A 0.x entry beside a later one means present from that version on.
- **Files modified:** src/rulebook/node-range.ts
- **Verification:** `a very old entry means present from there on`
- **Committed in:** `f335138`

**2. [Rule 1 - Bug] Two releases on one line also fill skipped lines**
- **Found during:** Task 1
- **Issue:** The plan's must-have truth says such a list leaves no gaps above its oldest entry; the action named only the far-below-the-range case.
- **Fix:** Both cases fill skipped lines. A part of a listed line below its earliest entry is still reported.
- **Files modified:** src/rulebook/node-range.ts
- **Verification:** `two entries on one line are read as the earliest one`
- **Committed in:** `f335138`

### Smaller differences from the plan's wording

- A line can have two lacking entries: one below the version that added the API and one from a removal on. The plan says one entry per line, but one range text cannot say both.
- A removal is not carried to later lines, or applied within its line, when the API is listed as added again after it.
- A version with a major above 999 is read as no version, which bounds the walk over the lines.
- T-05-16 says 256 characters before parsing. That limit is on the declared range in `effectiveRange`; `availabilityOver` and `linesIn` parse up to 4096, because a narrowed range is longer than its source and refusing it would skip the check.
- `semver.d.ts` gained `intersects`, `coerce` and `compare`. `subset` is not used, so it is not declared.

---

**Total deviations:** 2 auto-fixed (2 bugs), plus the differences above.
**Impact on plan:** The function names and result shapes are the plan's. No file outside the plan changed.

## Issues Encountered

None.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

Ready for 05-17, 05-18 and 05-20. PROF-06 is also declared by later plans of this phase, so `.planning/REQUIREMENTS.md` was left unchanged.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-23*

## Self-Check: PASSED

The 3 files exist and the 4 task commits are in the branch.
