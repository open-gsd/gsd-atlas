---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "17"
subsystem: rulebook
tags: [tree-sitter, availability, guards, use-analysis, semver]

requires:
  - phase: 05-07
    provides: availabilityOver and the range semantics of engines
  - phase: 05-12
    provides: every proven use of an API in one file, resolved through the bindings
provides:
  - "ApiUse.guard: presence, version with its range, unread, or null"
  - GUARD_FORMS, the published list of eleven forms
  - guardedRange(engines, range)
affects: [05-20, 05-41, 05-44]

actuals:
  tokens: 16500
  tasks: 2
  commits: 4

commits: 4
plan_head_before: 8fd9a266dba07f9273d2cb31ac2d6ad89e37eecf
plan_head_after: 90d732101fbd20fca72ebaec1090fc41d10fabfa

tech-stack:
  added: []
  patterns:
    - "A test leaves behind the spans it guards; a use is looked up in them by position, so nothing is walked per use"

key-files:
  created:
    - src/rulebook/uses/guards.ts
    - src/rulebook/uses/guards.test.ts
  modified:
    - src/rulebook/uses/analyse.ts
    - src/rulebook/uses/queries.ts

key-decisions:
  - "Only a member or a global can be guarded by presence; a missing module fails where it is loaded"
  - "A condition that uses another member of the same module is not about this API; the module standing for itself is"
  - "A read made only for a test that Atlas does not read is unread, not a use without a guard"

requirements-completed: [PROF-06, RULE-05]

coverage:
  - id: D1
    description: "Each published presence form guards the use, and its near miss does not"
    requirement: "PROF-06"
    verification:
      - kind: unit
        ref: "src/rulebook/uses/guards.test.ts#every published form has a case that it guards and a near miss that it does not"
        status: pass
    human_judgment: false
  - id: D2
    description: "A static import is never saved by a guard"
    requirement: "RULE-05"
    verification:
      - kind: unit
        ref: "src/rulebook/uses/guards.test.ts#a static named import has no guard whatever surrounds its uses"
        status: pass
    human_judgment: false
  - id: D3
    description: "A version guard counts only when every version it lets through has the API"
    requirement: "PROF-06"
    verification:
      - kind: unit
        ref: "src/rulebook/uses/guards.test.ts#a version guard below the added version is not enough"
        status: pass
    human_judgment: false
  - id: D4
    description: "A condition or try that could be about the API and cannot be read is unread"
    requirement: "RULE-05"
    verification:
      - kind: unit
        ref: "src/rulebook/uses/guards.test.ts#a helper function cannot be read"
        status: pass
      - kind: unit
        ref: "src/rulebook/uses/guards.test.ts#a read made for a test that Atlas does not read is unread, not a use without a guard"
        status: pass
    human_judgment: true
    rationale: "What a condition could be about is a choice between false blocks and missed blocks; see Deviations."

duration: not recorded
completed: 2026-12-23
status: complete
---

# Phase 5 Plan 17: Availability guards Summary

**Every proven use now says what keeps an older Node away from it: a presence test, a version range, a test Atlas cannot read, or nothing.**

## Performance

- **Duration:** not recorded at the start; the four task commits span 24 minutes.
- **Completed:** 2026-12-23
- **Tasks:** 2
- **Files modified:** 4

## Accomplishments

- `ApiUse.guard` is filled for every use. A static import always has `null`.
- `GUARD_FORMS` lists eight presence forms and three version forms (`semver.gte`, `semver.satisfies`, a major comparison). Each has a passing case and a near miss.
- Nested version tests count together.
- Guard lookup is by position. It does not walk to the root for each use.

## Task Commits

1. **Task 1: presence guards** - `e51c4f0` (test), `7b0bb30` (feat)
2. **Task 2: version guards and unread guards** - `cdb4920` (test), `90d7321` (feat)

## TDD Gate Compliance

Both tasks have a `test` commit before their `feat` commit. Each RED run was classified `RED_EVIDENCE_OK`.

| Task | Target test | RED result | Why the failure is the planned one |
| ---- | ----------- | ---------- | ---------------------------------- |
| 1 | a type test against function, or that it is not undefined, guards the use | 13 tests, 11 failed | expected `presence`, got no guard |
| 2 | a version guard below the added version is not enough | 24 tests, 11 failed | expected a version guard, got no guard |

The cases for reads made for an unread test, and for the module standing for itself, were added during Task 2's GREEN step and seen to fail before the fix. They are in the `feat` commit, not in a separate `test` commit.

## Verification

- `node --test "src/rulebook/uses/*.test.ts" src/rulebook/node-range.test.ts`: 63 of 63 pass.
- `npm run typecheck` and `npm run lint`: clean.
- `node --test scripts/first-block-e2e.test.ts`: 13 of 13 pass.
- `npm test` was not run; the orchestrator runs it.
- Timing: shapes 30,000 deep (conditions, chains, conditionals, exits, versions) each analyse in under 3 s. Nested `switch` is the exception, see Open Issues.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] A guarded program was blocked on the read made for its guard**
- **Found during:** Task 2
- **Issue:** `const { spin } = ns; if (spin) ...`, `ns.spin !== undefined` and `isFunction(ns.spin)` gave no guard on the read itself, so the test would be a break.
- **Fix:** Such reads are `unread`. A name is matched by its text across the file. A call in a test is still a use without a guard.
- **Files modified:** `guards.ts`, `guards.test.ts`, `queries.ts`
- **Commit:** `90d7321`

**2. [Rule 1 - Bug] Deep nesting made the lookup slow**
- **Found during:** Task 1
- **Issue:** Query patterns that waited for a consequence or alternative, and a linear scan of nodes ending at one place, took up to 50 s.
- **Fix:** Parts are matched alone and joined by position, with sorted lists and binary search.
- **Commit:** `7b0bb30`

### Choices the plan did not fix

- **"Its module binding" is read narrowly.** A condition that mentions the module name only to take another member (`ns.existsThing(p)`) is not about this API. Read literally, any such call would turn every block inside it into advice. The cost: `if (ns.supports()) ns.spin()` is a break, although a helper of the same module might be a real guard. `ns` passed on, tested alone or indexed with a variable is unread.
- **A published test joined by `||` guards nothing and is not unread.** `semver.gte(...) || force` and `ns.spin || force` leave the use a break.
- **A name is mentioned by its words.** `isSpinReady` and `'spin'` mention `spin`. Common member names give more advice.
- **Presence compares keys**, after both sides resolve through the same bindings. It does not compare the binding itself.
- **A test of a chain does not check its parents.** `ns.Gear.make` as a test does not ask whether `Gear` exists. A test of `ns.Gear` alone leaves `ns.Gear.make` unread.
- **A global by its own name** is guarded only by `typeof` or `'name' in globalThis`, since reading it throws where it is missing.
- **A declared function cuts off the tests around it.** Arrow functions and function expressions keep them.

## Notes for later plans

- **05-20:** `guardedRange(engines, range)` is exported by `guards.ts` only. A `null` result means no allowed version gets past the guard. Do not hand that `null` to `availabilityOver`, where `engines: null` means no engines are declared. With no declared engines, use `guard.range` itself.
- **05-20:** `guard` matters only for a missing API. Experimental and deprecated are judged without it.
- **05-41:** the docs page has to list all eleven `GUARD_FORMS` titles.

## Open Issues

- Nested `switch` statements are slow at extreme depth. At the base commit 30,000 levels take 35 s, and with this plan 62 s; 16,000 levels take 0.6 s. Past 21,845 levels not every use is returned, at the base commit too. Not fixed here.

## Known Stubs

None.

## User Setup Required

None.

## Self-Check: PASSED
