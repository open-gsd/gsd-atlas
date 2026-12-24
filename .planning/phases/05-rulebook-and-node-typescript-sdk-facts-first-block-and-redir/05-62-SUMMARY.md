---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "62"
subsystem: rulebook
tags: [api-availability, experimental-api, guards, type-imports, gap-closure]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plan 05-61: the guard kinds `presence`, `version` and `unread`, and a name without an entry that blocks only as a value"
provides:
  - "A read that only asks whether a member is there gives no finding"
  - "What a test about the API may protect without proof is advice"
  - "An import that only types use is advice (D-57)"
  - "The import of a whole module for its stable members passes the module's level (D-58)"
affects: [verification of phase 5, ADR 33, cost of reading a large file]

actuals:
  tokens: 17400
  tasks: 3
  commits: 6
commits: 6
plan_head_before: b01d9d33226c29e567707055cef930bd06d03b8d
plan_head_after: 98eb1ac36b8a32187959b2f43f925a4d39dfd26c

tech-stack:
  added: []
  patterns: []

key-files:
  created: []
  modified:
    - src/rulebook/uses/guards.ts
    - src/rulebook/uses/guards.test.ts
    - src/rulebook/uses/queries.ts
    - src/rulebook/uses/analyse.ts
    - src/rulebook/uses/analyse.test.ts
    - src/rulebook/families/node.ts
    - src/rulebook/judge.ts
    - src/rulebook/judge.test.ts
    - docs/reference/what-atlas-checks.md
    - docs/adr/33-sdk-catalog.md

key-decisions:
  - "Asking excuses only a missing API: an experimental or deprecated API, a static import and a missing module are judged as before"
  - "A call that may end the program counts only in a branch that runs where the API may be missing, so `if (args.spin) usage();` protects nothing"
  - "A type-only import is downgraded in the judge, in one place for the three rules, and not in each family"
  - "A member in a type counts for a whole import only where no member is taken as a value"

requirements-completed: [PROF-06, RULE-05, RULE-01]

coverage:
  - id: D1
    description: "Correct ways to ask for an API are not refused, and an unguarded use beside them still is"
    requirement: PROF-06
    verification:
      - kind: unit
        ref: "src/rulebook/judge.test.ts#correct ways to ask for an API do not block"
        status: pass
      - kind: unit
        ref: "src/rulebook/uses/guards.test.ts#a test about the API reaches, as advice, what Atlas cannot prove it guards"
        status: pass
    human_judgment: true
    rationale: "The family of idioms is open; a person should judge which forms are advice and which block"
  - id: D2
    description: "An imported name that only types use is advice, and a later value use is a new break"
    requirement: RULE-05
    verification:
      - kind: unit
        ref: "src/rulebook/judge.test.ts#an import that only types use is advice"
        status: pass
    human_judgment: false
  - id: D3
    description: "The import of a whole experimental module passes for stable members alone"
    requirement: RULE-01
    verification:
      - kind: unit
        ref: "src/rulebook/judge.test.ts#a whole import passes where only stable members are used"
        status: pass
      - kind: other
        ref: "`node:async_hooks` on Node's real documents, outside the repository; result below"
        status: pass
    human_judgment: false

duration: 30min
completed: 2026-12-24
status: complete
---

# Phase 5 Plan 62: Correct code is left alone Summary

**Code that asks whether an API is there, names a type, or loads a whole module for its stable classes is no longer refused, and a plain unguarded use still is.**

## Performance

- **Duration:** about 30 minutes
- **Tasks:** 3 of 3
- **Files modified:** 10

## Accomplishments

- A read that only asks (`!x`, `!!x`, `Boolean(x)`, a comparison with nothing, `typeof`, `instanceof Function`) gives no finding.
- `process.exit()` ends a block as `return` does. A flag, a call that may end the program, an assertion, a skipped test and a function declared inside, below or above a test give advice.
- In a TypeScript file an imported name that types use and no value does is advice.
- A whole import passes the module's level where every member taken is stable.

## Task Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 | 1b803502 | test(05-62): asking whether an API is there is no use of it |
| 1 | cc4794c1 | fix(05-62): asking whether an API is there is no use of it |
| 2 | 744862a8 | test(05-62): an import that only types use does not block |
| 2 | 66a641d1 | fix(05-62): an import that only types use does not block |
| 3 | 4f692350 | test(05-62): a whole import passes for stable members |
| 3 | 98eb1ac3 | fix(05-62): a whole import passes for stable members |

## TDD Gate Compliance

Each `fix` commit follows its `test` commit, and each RED run failed on the assertions of the new cases. The first `fix` commit also adds cases to `judge.test.ts` for faults that the agent found while writing the rule.

## Changed Expectations

All are in `src/rulebook/uses/guards.test.ts`. No other existing expectation changed.

| Case | Was | Is | Why |
|------|-----|----|-----|
| `later` declared inside `if (widgets.spin)` | use blocks | advice | function inside a test |
| `function* later` inside the same test | blocks | advice | same |
| `later()` declared after an early exit and called before it | blocks | advice | function below a test |
| `if (!widgets.spin) log(); widgets.spin();` | blocks | advice | `log` may end the program |
| `if (!widgets.spin) { retry(...); } widgets.spin();` | blocks | advice | same |
| `!widgets.spin \|\| widgets.spin()`, `!== undefined`, `== null`, `undefined !==` | both reads advice | the asking read is silent | it is no use |

## Verification

- The verify command of each task passes: 607, 505 and 604 tests; lint, typecheck and schema check pass.
- `npm test` was not run. The orchestrator runs it after the merge.

## Over Node's real documents

The scripts, documents and results stay outside the repository. The base is b01d9d33.

**Probes of the seventh verification, before and after.**

- Guard probes: every refused correct form is now silent or advice. The one refusal that stays is a use that is unguarded.
- Type names: 33 findings on type-only imports on `>=18.0.0` and 23 on `>=20.0.0` before, none on any of the four ranges after.
- Corpus: the only changes are the namespace, default and `require` imports of `node:async_hooks`, which now pass.
- List of 42 correct programs: one refusal before and after, a deprecated `node:util` function.

**Further idioms.** 32 other correct forms: none refused. 23 unguarded uses: all refused. A table of the plan's and the agent's idioms mapped to `fs.globSync` on `>=20.0.0`: 108 of 108 as expected.

**Whole import.** `import * as ah from 'node:async_hooks'; new ah.AsyncLocalStorage();` gives nothing on `>=20.0.0` and `>=24.0.0`. With `ah.createHook({})` it is a break.

**Oracle, before and after.** Three verdicts changed, on each of three ranges: `AsyncLocalStorage.bind`, `AsyncLocalStorage.snapshot` and `AsyncResource.bind` of `node:async_hooks` are no longer refused. Cause: D-58.

**Write-back check of 05-59, over 12 ranges.** No write-back is refused. Against the base no finding is added or changed. 16 are lost on `^18.0.0` and `>=18.0.0` and 24 on each other range. The 24 of `>=24.0.0`, listed one by one, are all the four whole-import forms of `node:async_hooks` with `AsyncLocalStorage`, `AsyncResource` or a member of one.

**Reverse check of 05-60.** No finding added, lost or changed.

## Cost on a large file

CPU time of one analysis of a file of 1 MB with 12,000 to 20,000 tests, base to now:

| Shape | Base | Now |
|-------|------|-----|
| `if` with an exit | 2.7 s | 3.0 s |
| `if` with a call | 2.1 to 2.6 s | 2.8 to 3.3 s |
| Flags | 2.5 s | 2.7 s |
| Skipped tests | 1.9 s | 2.6 s |
| Check functions | 2.1 s | 2.7 s |
| Plain tests beside a plain use | 2.3 to 2.7 s | 3.2 to 3.7 s |

No shape reaches the work bound. A profile puts the largest share in `matchesOf`, which grows with the number of captures and runs more than once for a file.

## Decisions Made

See `key-decisions` above. Asking is decided by the API's name, as the plan sets: what is about the API did not get wider.

## Deviations from Plan

**1. [Rule 2] Idioms that the plan did not list**

- `instanceof Function`; `x || process.exit(1)`, `!x && process.exit(1)` and `x || fail()`.
- A value put in place of a missing member under a test, and `??=` or `||=`.
- A function of the file that ends the program behind a test, then called.
- An `else` branch that leaves; `main` or an arrow function declared above an exit.
- `this.skip()`, the shorthand `{ skip }`, `it.skipIf(c).each(...)`, and helpers named `itIf`, `testIf` or `describeIf`.

**2. [Rule 1] `src/rulebook/judge.ts` changed, which the plan does not name**

A type-only import is downgraded there, so that one line covers the three rules and the finding on the module. Commit 66a641d1.

**3. [Rule 1] The title of the early-exit guard changed**

`GUARD_FORMS` and the page now name `process.exit()`.

## Known Limits

Each of these still blocks correct code:

- An answer kept by assignment, not by a declaration: `this.has = !!widgets.spin;` or `let s; s = !!widgets.spin;`, tested later.
- A skip in a suite hook, as `before(function () { if (!widgets.spin) this.skip(); })`, for the tests of the suite.
- A test in a constructor, for a use in another method.
- A use in a function declared above a test whose branch may or may not end the program.
- A whole import beside `'turn' in ns`, or any other use of the name that is no literal member.

Each of these is advice and not a refusal, and can fail at run time:

- With `verbatimModuleSyntax`, or where Node runs the TypeScript file itself, a class that is imported without `type` and used only in types stays in the output, and fails to load on a Node without it (D-57).

As before this plan: the finding on an experimental module still comes with a missing stable member of it, also where the whole import would now pass.

## For Later Plans

- ADR 33 records D-58. It does not record D-57.

## Issues Encountered

None.

## User Setup Required

None.

## Self-Check: PASSED

- FOUND: src/rulebook/uses/guards.ts
- FOUND: src/rulebook/uses/analyse.ts
- FOUND: src/rulebook/families/node.ts
- FOUND: src/rulebook/judge.ts
- FOUND: docs/reference/what-atlas-checks.md
- FOUND: docs/adr/33-sdk-catalog.md
- FOUND: 1b803502
- FOUND: cc4794c1
- FOUND: 744862a8
- FOUND: 66a641d1
- FOUND: 4f692350
- FOUND: 98eb1ac3
