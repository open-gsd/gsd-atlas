---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "64"
subsystem: rulebook
tags: [policy, sdk-description, guards, node, typescript, gap-closure]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plan 05-63: one test in a file makes the other uses advice (D-59), and tests are read through a Runtime"
provides:
  - "What the built-in families decide is written once, in families/policy.ts, over an SDK description (families/sdk.ts)"
  - "Node and TypeScript's marks are descriptions; the decision on deprecation exists once"
  - "A table of cases that an SDK invented in the test passes with the same verdicts as Node"
  - "A test by a computed name, and a version branch that ends in a call, make the unproven uses they are about advice"
affects: [verification of phase 5, the next SDK to be described]

actuals:
  tokens: 28800
  tasks: 3
  commits: 4
commits: 4
plan_head_before: ea3325cf88846b774c21b330508d24fb6311cc56
plan_head_after: 192592007ae1a0bae033b6018930029363827556

tech-stack:
  added: []
  patterns:
    - "policy.ts holds every decision of the built-in families; an SDK gives facts through FactsPort and describes them with data and readers"
    - "A second source of deprecations is a Marks object given to the one deprecation decision"

key-files:
  created:
    - src/rulebook/families/policy.ts
    - src/rulebook/families/sdk.ts
    - src/rulebook/families/policy.test.ts
    - src/rulebook/kept.ts
  modified:
    - src/rulebook/families/node.ts
    - src/rulebook/families/typescript.ts
    - src/rulebook/families/index.ts
    - src/rulebook/families/wording.ts
    - src/rulebook/judge.ts
    - src/rulebook/index.ts
    - src/host/rulebook.ts
    - src/rulebook/uses/guards.ts
    - src/rulebook/uses/guards.test.ts
    - src/rulebook/uses/node-runtime.ts
    - src/rulebook/uses/queries.ts
    - src/rulebook/judge.test.ts
    - docs/reference/what-atlas-checks.md
    - docs/adr/32-rulebook-and-rule-lifecycle.md

key-decisions:
  - "A comparison whose branch is for the newer versions is not counted as a possible exit when the branch ends in a call, so `if (major >= 22) enable();` still blocks"
  - "The judge takes the families and the description of the platform it is given; a platform with no built-in family lists none of them as checked"
  - "The sentences the policy says are written once with the nouns of an SDK; the words about a missing API's import are Node's description"

requirements-completed: [PROF-06, RULE-01, RULE-05]

coverage:
  - id: D1
    description: "A computed test, or a call in a condition that is given the exact name, makes the other uses of that member advice; a version branch that ends in a call of a plain name does too"
    requirement: PROF-06
    verification:
      - kind: unit
        ref: "src/rulebook/judge.test.ts#a computed test, or a call in a condition that is given the name, makes the other uses advice"
        status: pass
      - kind: unit
        ref: "src/rulebook/uses/guards.test.ts#a version branch that ends in a call of a plain name may end the program, which is advice"
        status: pass
    human_judgment: false
  - id: D2
    description: "Every finding about Node and TypeScript is what it was before the split"
    requirement: RULE-05
    verification:
      - kind: other
        ref: "whole findings recorded before and after the split, compared line for line; see Verification"
        status: pass
      - kind: unit
        ref: "node --test \"src/rulebook/**/*.test.ts\" with no expectation changed by Task 2"
        status: pass
    human_judgment: false
  - id: D3
    description: "One table of cases gives the same verdicts for Node and for an invented SDK"
    requirement: RULE-01
    verification:
      - kind: unit
        ref: "src/rulebook/families/policy.test.ts#the same cases for every SDK"
        status: pass
    human_judgment: false

duration: 23min
completed: 2026-12-24
status: complete
---

# Phase 5 Plan 64: One rule logic for every SDK Summary

**What a built-in rule decides is now written once in `families/policy.ts`; Node and TypeScript's marks are descriptions of their facts, and an invented SDK passes the same table of cases.**

## Performance

- **Duration:** about 23 minutes from the first commit; setup and reading before it are not counted
- **Started:** 2026-12-24T21:11:40Z (first commit ledger)
- **Completed:** 2026-12-24T21:35:00Z
- **Tasks:** 3 of 3

## Task Commits

1. **Task 1 (tests by a computed name, version branches that end in a call)**: `b13b3a23` (test), `4642efe7` (fix)
2. **Task 2 (one policy, descriptions of Node and TypeScript)**: `ae5931ee` (refactor)
3. **Task 3 (the same cases for a second SDK)**: `19259200` (test)

## What a later plan needs to know

- A new SDK is an `Sdk` object (`families/sdk.ts`), its facts as a `FactsPort`, and an entry in `SDKS` and `FAMILIES` in `families/index.ts`. Add its row to `policy.test.ts`.
- The members of `Sdk` beyond the plan's list of what a description says: `targetOf` and `noTarget` (so that `policy.ts` holds no `engines`), `sharedWords`, and `keepWay` (the words that keep a missing API are about JavaScript imports).
- Since when a built-in is there (D-53) stays on the facts port as `builtinSince`, not on the description.
- `Family.knows` lets a source of marks say that it has a key, so the judge imports neither description.

## Verification

- Task 1: `src/rulebook/**/*.test.ts` with `scripts/docs-reference.test.ts`, 497 pass; lint and typecheck clean.
- Task 2: the plan's command, 929 pass, 0 fail; lint, typecheck and schema check clean.
- Task 3: the plan's command, 92 pass; lint and typecheck clean.
- At the end: the rulebook, SDK, host and guide tests with the boundaries, docs, first-block and verdict-parity tests, 1662 pass, 0 fail. The full suite was not run.

**Findings before and after Task 2** (baseline `4642efe7`):

| What was recorded | Records | Differ |
|---|---|---|
| Family decisions for every documented and marked key, and judgements of the tracked code files (about 3.4 million decisions; the records are those that found something, and every file) | 109437 | 0 |
| Every documented name of the gap oracle over three ranges | 4275 | 0 |
| Probe scripts of earlier reviews | 822 | 0 |
| Judgements made by the tests | 1921 | 1 |

The one that differs is a test judgement for platform `ios`. Its findings are the same; `checked` no longer names the three Node rules, which follows from the judge taking the families of its platform. Every caller in `src/host` passes `node`.

**Real documents:** the oracle and the holes script give the same output on this tree as on the base commit, after Task 1 and after Task 2. The oracle reads 1425 of 1425 names: fine and silent 1044, 1068, 1104; fine and advice 81, 83, 85; too new and break 221, 187, 111; experimental and break 17, 24, 62; deprecated and advice 22, 23, 20 (ranges from 20, 22 and 24).

With real documents and `>=20.0.0`, Task 1 turns seven probed shapes from a break to advice. `if (fs)`, a `Set`'s `has`, a `console.warn` branch and `if (major >= 22) enable();` still break.

**Large files:** all shapes are still read. A new shape with 4000 computed tests took 529 to 690 ms of CPU against 502 to 575 ms on the base; the other shapes are within about 10 percent.

## TDD Gate Compliance

- Task 1: the tests were committed failing (`b13b3a23`, 5 failures) before the code (`4642efe7`). The evidence check read one of them as a valid RED: `canUse('spin')` gave no guard where `unread` was expected.
- Task 3: the table passed on its first run, because Task 2 had already made the seam. In place of a RED run, a copy of the tree was changed in six ways. Five changed decisions in `policy.ts` each failed the matching case for both SDKs, and a Node key form put into the policy failed the invented SDK alone.

## Deviations from Plan

**1. [Rule 2 - Correctness] A direction rule for version branches that end in a call**
- **Found during:** Task 1
- **Issue:** Counting every such branch as a possible exit would turn `if (major >= 22) enable();` into advice for what follows it, which the table of plan 05-63 holds as a break.
- **Fix:** Only a branch that is not for the newer versions counts. `Runtime` has a new reader, `newer`, for this. An awaited plain call counts as a plain call does.
- **Files modified:** `src/rulebook/uses/guards.ts`, `src/rulebook/uses/node-runtime.ts`
- **Committed in:** `4642efe7`

**2. Expectations of plan 05-63 changed, as Task 1 asks**
- In `guards.test.ts`, three "a call in a branch is no exit" cases and `canUse('spin')` now expect `unread` in place of no guard. The `judge.test.ts` table of 05-63 is unchanged.

**3. `checked` for a platform with no built-in family** (see Verification). Committed in `ae5931ee`.

`typescript.test.ts` is in the plan's file list and needed no change.

## Other logic written twice or tied to Node

Left as it is, because it is outside the files of the task or would add to the seam what only Node uses:

- `src/rulebook/uses/key.ts:31` and `src/host/rules.ts:657`: the same line that writes a built-in module with `node:`.
- `src/host/rulebook.ts:153`, `src/host/guide.ts:571`, `src/host/rule-status.ts:32`: the built-in families filtered by `'node'` three times.
- `src/host/rulebook.ts:174` (`holdersOf`) and `holdersOf` in `src/rulebook/families/node.ts`: two splittings of a Node key, which differ in whether the module is a holder. `src/rulebook/uses/guards.ts:403` and `src/host/guide.ts:470` split keys too.
- `src/rulebook/judge.ts:238-257` (`environmentOf`): without facts, the modules are those this Node has, and a global's name is read with a rule for `import.meta`.
- `src/rulebook/families/wording.ts:59-75`: the titles of the built-in families name Node.

## Issues Encountered

None that remain.

## Known Stubs

None.

## User Setup Required

None.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-24*

## Self-Check: PASSED
