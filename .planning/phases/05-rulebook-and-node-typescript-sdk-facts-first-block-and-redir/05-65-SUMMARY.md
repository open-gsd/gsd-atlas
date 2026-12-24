---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "65"
subsystem: rulebook
tags: [policy, guards, version-comparison, sdk-description, guide, node, gap-closure]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plan 05-64: what the built-in families decide is written once, over an SDK description"
provides:
  - "A comparison of the running version anywhere in a file, with a number high enough for an API, makes its unproven uses advice (D-61)"
  - "A string is a test of a member only with its module, or as the one argument of a plain function"
  - "A policy table of cases for both SDKs that fails for every changed branch of the policy that type-checks"
  - "The Guide, the status and an allow ask the same functions as the judge"
affects: [verification of phase 5, the next SDK to be described]

actuals:
  tokens: 40500
  tasks: 3
  commits: 4
commits: 4
plan_head_before: 3c52ffd0377d1bc08c8d7d177c7682a88e99406f
plan_head_after: 96066a774b2783f1e4ab8b82158fc773eaf81ca0

tech-stack:
  added: []
  patterns:
    - "The reader of files says what a file compares the version with (ApiUse.versions); policy.ts decides which API that covers"
    - "An SDK description gives the words for each way that keeps a missing API; the policy chooses the way"
    - "A surface asks policy.ts (usable, linesReady, allHeld) and families/index.ts (uncheckedBy) instead of deciding"

key-files:
  created: []
  modified:
    - src/rulebook/uses/guards.ts
    - src/rulebook/uses/node-runtime.ts
    - src/rulebook/uses/queries.ts
    - src/rulebook/uses/analyse.ts
    - src/rulebook/uses/key.ts
    - src/rulebook/families/policy.ts
    - src/rulebook/families/policy.test.ts
    - src/rulebook/families/sdk.ts
    - src/rulebook/families/node.ts
    - src/rulebook/families/index.ts
    - src/rulebook/families/wording.ts
    - src/rulebook/judge.ts
    - src/rulebook/index.ts
    - src/rulebook/node-range.ts
    - src/host/guide.ts
    - src/host/rules.ts
    - src/host/rule-status.ts
    - src/host/rulebook.ts
    - docs/reference/what-atlas-checks.md
    - docs/adr/32-rulebook-and-rule-lifecycle.md

key-decisions:
  - "For an API that Node removed, a compared number that names the removal or a later version also covers it, where the target still has versions with the API"
  - "A module's own hasOwnProperty with the member's name counts as Object.hasOwn does"
  - "The status without a range still tells the oldest day of what the catalog holds, although the policy calls no facts complete without a range"

requirements-completed: [PROF-06, RULE-01, RULE-05]

coverage:
  - id: D1
    description: "A comparison with a high enough number makes unproven uses advice; a lower number or a mention leaves a break"
    requirement: RULE-05
    verification:
      - kind: unit
        ref: "src/rulebook/judge.test.ts#a comparison of the version that is high enough for an API makes its unproven uses advice (D-61)"
        status: pass
      - kind: unit
        ref: "src/rulebook/uses/guards.test.ts#a comparison of the version names the newest version it says, on whichever side it stands"
        status: pass
    human_judgment: false
  - id: D2
    description: "A string counts only with the module or as the one argument of a plain function"
    requirement: PROF-06
    verification:
      - kind: unit
        ref: "src/rulebook/judge.test.ts#a string is a question about a member only with its module, or as the one argument of a plain function"
        status: pass
    human_judgment: false
  - id: D3
    description: "Every branch of the policy has a case for two SDKs"
    requirement: RULE-01
    verification:
      - kind: unit
        ref: "src/rulebook/families/policy.test.ts#the same cases for every SDK"
        status: pass
    human_judgment: false
  - id: D4
    description: "The Guide and an allow decide as the judge does"
    requirement: RULE-01
    verification:
      - kind: integration
        ref: "src/host/guide.test.ts#the Guide says to use an API only where the policy would send an agent to it"
        status: pass
      - kind: integration
        ref: "src/host/rules.test.ts#an allow reads the API it names as the judge does, so a part of a module has its fact"
        status: pass
    human_judgment: false

completed: 2026-12-24
status: complete
---

# Phase 5 Plan 65: One rule for tests of the running version Summary

A file that compares the running Node version with a number high enough for an API now gets advice, not a break, for the uses it covers. The policy decides which number covers which API, and the Guide, the status and an allow ask the same policy.

## Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 (failing tests) | 7b0a3e63 | test(05-65): one comparison of the version, and strings that test something |
| 1 | c2106abd | fix(05-65): one comparison of the version makes the uses it covers advice |
| 2 | 00fbb488 | test(05-65): a case for every branch of the policy |
| 3 | 96066a77 | refactor(05-65): ask the policy instead of deciding again |

Every task's tests were seen to fail for the plan's reason before the change. Tasks 2 and 3 have one commit each, as the plan names one.

## What changed for a user

- Advice instead of a break: an exit or throw behind a version test in a function, a method, a getter or on exports; `if (major >= 22) enable(); spin();`; `semver.satisfies`, a home-made `atLeast`, a `switch`, a skip option.
- A break instead of advice: `send(process.version)`, a version in a path or an object, `args.includes('spin')`, `Object.keys(fs).includes('globSync')`, `existsSync(join(dir, 'glob'))`, and a comparison with too low a number.
- The Guide no longer says to use an API that Node removed, or a member that no line of the range describes in an experimental module.
- An allow of `fs#promises.glob` now records the hash of the fact. The API is written as before.

## Source lines

`src/` without tests: 318 lines removed, 416 added, 98 more than before. The aim of less code was not reached. Task 1 removed the logic of where a test stands (exits, branches, skips, lists of the file), but reading a compared version through names, properties, calls and `switch` costs more lines than that. Tasks 2 and 3 are mostly moves.

## Old table lines whose result changed

`src/rulebook/uses/guards.test.ts`, where `compared X` means no guard and a compared version that the policy weighs:

- semver table: `if (gte 24.9.0) {} else spin()` was unread, now compared 24.9.0. `if (gte 24.9.0) {}` then `spin()` had no guard, now compared 24.9.0.
- "a version test that cannot be read is unread" (renamed): all eleven rows and the `./semver.ts` row were unread, now compared 25, ?, ?, 24.9.0, 24.9.0, 24.9.0, 24, 24.9.0, 25, 25, 25 and 24.9.0.
- stored and destructured versions: three rows were unread, now compared 25, 25 and ?.
- "a branch that runs where something is there" (renamed): the three `>= 22) enable()` rows had no guard, now compared 22.
- The test "a version branch that ends in a call of a plain name" is removed. Its rows that had no guard are now compared 22, like its advice rows.
- `features.supports(1, 'spin')` was unread, now no guard.

`src/rulebook/judge.test.ts`:

- `if (major >= 22) enable();` then `spin()` was a break, now advice.
- `if (major < 22) console.warn('x');` was a break, now advice.
- The old version rows use an API with no gap between lines. With a later-line gap, `if (major < 22) fail();` is now a break, and it was advice.

The policy table's old cases say the same; only the name of the way changed from `keep` to `whole`.

## Task 2: changes tried on the policy

A scratch copy of `policy.ts` was changed once per branch, 92 times, and the table run for each. The changes covered: both completeness tests; holders and their order; the module's level (undescribed, lines held, level of the holder); built-ins; every condition of `usable`; the replacement; citation, shared mark, page level; the module lacked; the way elsewhere and the way that keeps; every term of the compared version; every early return and every sentence of a missing API; unchecked reasons; every condition of the module's finding, of a whole import and of a second finding; every condition of both deprecation sources; the by-size pair; what each family leaves unchecked.

Cases that had to be added because a change passed: an undescribed replacement in a stable module; a gone replacement with no target; a removal the target does not reach; a removed API behind a version test the target does not reach; a whole import of stable members of a missing experimental module; a behind-a-test case where only the member is lacking; the sentences themselves, word for word from the facts.

One change passes for Node only: without `if (reached === null) return 'pass'`. The type check rejects that change.

## Real Node documents

- The documented names: 1425 names, 1425 read, with the same counts per outcome as at the base commit. The list of holes is also the same.
- Tracked code files of this repository, 432 files at two ranges: the same findings as before this plan.
- Of 927 APIs that a part of `>=20` lacks and that were not removed, 196 have a line whose major alone does not cover them, because the next line got them later. There `major >= N` is still a break, as the plan's "every newer one" says, and the next line does lack the API.
- Time on the large files of earlier reviews is the same or lower. A new file of about 20,000 different comparisons in 1 MB takes about 4.3 s, against 3.8 s before.

## Deviations from Plan

**1. [Rule 2] A removed API and a compared version.** The plan's "high enough" never covers a removed API, so `if (major < 22) crypto.createCipher()` would have blocked correct code. The number may also name the removal or a later version. Commit c2106abd.

**2. [Rule 2] The module's own `hasOwnProperty`.** The rule that a method asks nothing made `fs.hasOwnProperty('globSync')` a break. It counts as `Object.hasOwn` does. Commit c2106abd.

**3. [Rule 3] One file outside the list.** `src/rulebook/node-range.ts` holds the one constant for "there from the start". Commit 96066a77.

## Status without a range

The status asks `allHeld`, the same function as the policy's completeness. Without a range it passes the held lines, because the policy needs no line then and would call nothing complete, and a reader still sees the oldest day of what the catalog holds, as before.

## What a later plan should know

- A list of names is no longer a test: `Object.keys(fs).includes('globSync')` and a stored key list block. The plan's text says a method does not count.
- A call that is given the version and any number counts as a comparison, such as `send(process.version, 30)`. A regular expression on the version names nothing.
- `src/rulebook/uses/guards.ts` and `src/host/guide.ts` still split keys themselves. `environmentOf` in `judge.ts` and the family titles in `wording.ts` are still tied to Node.

## Issues Encountered

Three tests failed once while four test groups ran at the same time on a loaded machine (two files, on a time limit). Both files passed alone, 26 of 26. The last full runs: rulebook, SDK, guide and fact store 1406 of 1406; host 607 of 608; boundaries, docs and end-to-end scripts 255 of 257; lint, type check and schema check clean. `npm test` was not run, as instructed.

## Known Stubs

None.

## User Setup Required

None.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-24*

## Self-Check: PASSED
