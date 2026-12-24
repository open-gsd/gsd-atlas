---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "63"
subsystem: rulebook
tags: [api-availability, guards, node-version, performance, gap-closure]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plan 05-62: asking is no use, the type rule (D-57) and the whole import for stable members (D-58)"
provides:
  - "A file that asks anywhere whether an API is there makes its unproven uses advice (D-59)"
  - "What is Node's own about tests is one Runtime that the general rules are given"
  - "Large ordinary files with many tests are read again"
affects: [verification of phase 5, the follow-up that splits the rule families]

actuals:
  tokens: 33500
  tasks: 2
  commits: 4
commits: 4
plan_head_before: 4071a85176cbf5f114bf75b4248d2f8767f64d52
plan_head_after: 0de61fea8de341cb87b466ce84a8b3bcc37e7959

tech-stack:
  added: []
  patterns: ["General test rules take a Runtime as data and functions; they name no Node module, key or version text"]

key-files:
  created:
    - src/rulebook/uses/node-runtime.ts
  modified:
    - src/rulebook/uses/guards.ts
    - src/rulebook/uses/guards.test.ts
    - src/rulebook/uses/analyse.ts
    - src/rulebook/uses/analyse.test.ts
    - src/rulebook/uses/queries.ts
    - src/rulebook/families/node.ts
    - src/rulebook/judge.test.ts
    - docs/reference/what-atlas-checks.md
  deleted:
    - src/rulebook/uses/places.ts

key-decisions:
  - "A question is matched by resolved key only. A computed name, a module-only test and an imported helper that is not given the member ask nothing"
  - "A call of a function that ends the program is not an exit for the version rule, as the plan's text lists only exits"
  - "Object.prototype.hasOwnProperty.call counts as a question beside Object.hasOwn and Reflect.has"
  - "A file with no word that can read the version is not searched for comparisons"

requirements-completed: [PROF-06, RULE-05]

coverage:
  - id: D1
    description: "One question in a file makes the other unproven uses of the same API advice; without one they block"
    requirement: PROF-06
    verification:
      - kind: unit
        ref: "src/rulebook/judge.test.ts#one test in a file makes the other uses advice"
        status: pass
      - kind: unit
        ref: "src/rulebook/uses/guards.test.ts#a question about the API makes the uses elsewhere advice, wherever it stands"
        status: pass
    human_judgment: false
  - id: D2
    description: "Large ordinary files with many tests are read, and their missing API still blocks"
    requirement: RULE-05
    verification:
      - kind: unit
        ref: "src/rulebook/uses/guards.test.ts#an ordinary large file with many tests is read, and its missing API still blocks"
        status: pass
    human_judgment: false
  - id: D3
    description: "The reference page says the published forms, the rule of D-59, the version tests and what no question excuses"
    verification:
      - kind: unit
        ref: "scripts/docs-reference.test.ts"
        status: pass
    human_judgment: true
    rationale: "The test checks names and links, not whether a reader can foresee the verdict"

duration: 60min
completed: 2026-12-24
status: complete
---

# Phase 5 Plan 63: One question makes the other uses advice Summary

**The search for which test reaches which use is gone: a file that asks whether an API is there gets advice for its unproven uses, and the large files that 05-62 left unread are read again.**

## Performance

- **Duration:** about 60 minutes
- **Started:** 2026-12-24T19:55Z
- **Completed:** 2026-12-24T20:55Z
- **Tasks:** 2
- **Files modified:** 10, one of them deleted

## Task Commits

1. **Task 1** - `64d88e67` (test), `a65fb6ae` (fix)
2. **Task 2** - `da45bd07` (test), `0de61fea` (fix)

## Lines of `src/` without tests

| Compared with | Added | Removed |
| --- | --- | --- |
| Start of this plan (4071a851) | 414 | 788 |
| Before 05-62 (b01d9d33), which holds what 05-62 kept | 737 | 324 |

`places.ts` (77 lines) is deleted. `guards.ts` went from 1250 lines to 867.

## What is still specific to Node or JavaScript in `src/rulebook/uses/`

| File and line | What |
| --- | --- |
| `node-runtime.ts` (all) | Version tests and reads, other runtimes, `process.exit`, `this.skip`, asserts, `Boolean`, `Function`, has-member calls, test runners, combining version ranges. This is the one place the rules are given |
| `guards.ts:28-52` | `GUARD_FORMS`: the published titles and examples name `process.exit()`, `process.versions.node` and `semver`. Text only, nothing decides by it |
| `guards.ts:362-369`, `guards.ts:540` | JavaScript syntax of a test: `typeof` words, comparisons with nothing, `in` |
| `queries.ts` | The tree-sitter queries are JavaScript and TypeScript syntax, including `require` (lines 71-73) and the `skip` property |
| `analyse.ts:43`, `analyse.ts:682-690` | `process`, `require`, `globalThis` and `node:process` in how a name becomes a key |
| `analyse.ts` near line 1012 | Passes `NODE_RUNTIME` to the conditions. A follow-up that splits the families chooses it here |
| `key.ts` (whole file) | `node:` prefixes and Node's built-in modules |

No key, module name or version text of Node stands in the rule of D-59.

## Changed expectations (break became advice, D-59)

`judge.test.ts`: 13 lines moved from the `break` list to the `advice` list, all because other code in the same file asks for `spin`: an early `process.exit` question, a question in an uncalled function, a test option of a runner, a `console.warn` branch, a `process.exitCode` branch, a use beside `if (widgets.spin)`, `widgets.spin && widgets.spin();`, a flag, a check function, and `export const has = !widgets.spin;`.

`guards.test.ts`: every `[presence, null]` or `[null, presence]` line beside a question about `spin` is now `[presence, unread]` or `[unread, presence]`. These are the lines on: the `else` of a type test, a conditional, a use after the guarded block, early returns under `if (ready)`, `||` sides, loops with `break` or `continue`, `console.warn`, `fail()` branches, a use before the question, `{ skip }` objects and functions that only return.

## Behaviour that is now stricter

Each of these blocks now, because nothing in the file asks for exactly that API. Measured with `fs.globSync` on `>=20.0.0`:

| Code around the use | b01d9d33 | 4071a851 | Now |
| --- | --- | --- | --- |
| `canUse('globSync')` as the test, `supports(fs)` before an early return | advice | advice | break |
| `fs[name]`, `name in fs`, `['globSync'].every((n) => n in fs)` | advice | advice | break |
| `if (fs)`, `Object.keys(fs).length` | advice | advice | break |
| `if (major < 22) fail();` | break | advice | break |

`features.spinSupported` and `hasSpin()` were advice where the spelling matched the member, and break now. With `globSupported` and `hasGlob()` they were a break all along.

D-59 explains each: a question is one about exactly this API, found through bindings, and a call is no exit. The code of these shapes can be correct, and it is refused now. The reference page says so.

## Verdicts that differ from b01d9d33, by cause

| Probe | Result |
| --- | --- |
| Seventh verification `guards`, `guards2`, `guards3` | 3, 11 and 6 lines differ: D-59, or `process.exit()` proven |
| `probes`, `globals` | Asking reads are silent (05-62) |
| `types` | Imports that only types use pass (D-57) |
| `corpus` | Whole imports of `node:async_hooks` pass (D-58) |
| `miss`, `shadow`, `vals` | Same |
| `correct` | Same. Its one break, `util.isArray`, is deprecated on both |
| Both reviews' cases (182) | 94 differ: 72 break to advice (D-59), 17 pass by D-57 or D-58, 2 pass as asking reads, 3 advice to break |
| `oracle.mjs` | Only D-58: 30 names fewer blocked per range becomes 27. Same as at 4071a851 |
| Tracked files of this repository (860, two ranges) | No difference |

The three advice-to-break cases: a parameter spelled like the tested name, a use after `if (!fs.existsSync('src')) return;`, and the computed `every` above.

Not run: `db`, `hook`, `e2e`, `real` and `routes`. They load the main checkout by a fixed path and some download data, so they cannot judge this worktree.

## Time and memory on the hostile files

Processor seconds and peak resident MB, base b01d9d33 against this plan. "Unread" is `parse_failed`.

| Shape | Base | Now |
| --- | --- | --- |
| 6000 tests on 200 keys (268 KB) | 1.42 s, 814 | 0.72 s, 527 |
| the same as a call result | 0.94 s, 668 | 0.63 s, 547 |
| config guard clauses | 1.08 s, 539 | 0.80 s, 531 |
| 5000 functions named 5000 blocks deep | 0.80 s, 483 | 0.72 s, 515 |
| 190 names given 19800 times to a runner | 0.28 s, 461 | 0.35 s, 475 |
| keys, topics | 0.99, 0.95 s | 1.01, 0.93 s |
| stops, asserts, kept, keptchain | 1.06, 0.71, 0.81, 1.25 s | 1.13, 0.68, 0.71, 1.23 s |
| bags | unread 1.33 s | read 0.91 s |
| chosen (1 MB) | 4.33 s, 1570 | 7.03 s, 2363 |
| checks (1 MB) | 4.22 s, 1585 | 6.55 s, 1693 |
| chain2, chainskip | 0.65, 0.66 s | 0.73, 0.72 s |
| flags, flags2 | 1.08 s, unread 3.84 s | 0.60 s, read 4.04 s |
| ifcalls, ifwrites, nest | 3.36, 13.05, 1.85 s | 3.76, 16.91, 2.17 s |
| asserts (1 MB), skips, destr | 2.85, 1.17, 2.53 s | 3.13, 1.87, 2.91 s |
| whole, wholeone, wholepat | 2.13, 16.35, 2.92 s | 2.13, 17.99, 2.55 s |
| types, funcs, plain | 2.71, 3.58, 4.93 s | 2.70, 4.12, 5.09 s |

Nothing takes more than twice the time or memory of the base. No file that the base read is unread.

One shape does not finish: `it.skipIf(x)` followed by 100000 `.a()` calls (400 KB) was stopped after 280 s, on the base and on this code alike. At 100 KB it takes 0.55 s on both. It is in `deferred-items.md`.

## Decisions Made

See `key-decisions`. The rule itself is D-59.

## Deviations from Plan

### Auto-fixed Issues

**1. [Coordinator constraint] One Node runtime outside the planned files**
- **Found during:** Task 1, by a constraint that arrived while the work ran
- **Change:** new `src/rulebook/uses/node-runtime.ts`. `guardedRange` moved into it in Task 2, so `src/rulebook/families/node.ts` and `guards.test.ts` changed one import each. No abstraction for another SDK and no Apple code.
- **Commits:** `a65fb6ae`, `0de61fea`

**2. [Rule 3 - Blocking] A work-bound test lost its premise**
- **Found during:** Task 1
- **Issue:** `analyse.test.ts` expected "one name declared often" to be unread. The quadratic work it bounded, gathering what a name is declared from, no longer exists.
- **Fix:** that shape moved to its own test, which asserts that the file is read with its use. It takes 1.0 s at 40000 lines, and was unread from 10000 lines at the base.
- **Commit:** `a65fb6ae`

**3. [Rule 1 - Bug] A first rewrite was quadratic on a long `&&` chain**
- **Found during:** Task 1, before the commit
- **Issue:** one added query pattern made 5000 sides take 16.7 s.
- **Fix:** the operator capture that was already there is used. 0.48 s.
- **Commit:** `a65fb6ae`

## TDD Gate Compliance

Task 1 has its red commit `64d88e67` and green commit `a65fb6ae`. Task 2's test `da45bd07` passed at once, because Task 1's smaller design had already removed the cost. It was run against 4071a851 and failed there, with the file unread.

## Issues Encountered

The read guard of this machine refused three shell commands on indexed source. The route it names was used each time.

## Known Stubs

None.

## Next Phase Readiness

- The follow-up that splits the families finds Node in the places of the table above. `conditionsOf` already takes the runtime as an argument.
- The check of `node:test` or another runner is by callee text in `node-runtime.ts`.

## Self-Check: PASSED
