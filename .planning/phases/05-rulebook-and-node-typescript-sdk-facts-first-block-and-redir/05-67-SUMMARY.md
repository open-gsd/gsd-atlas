---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "67"
subsystem: rulebook
tags: [experimental-api, createRequire, dynamic-import, version-comparison, tree-sitter, node, gap-closure]
status: complete

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plan 05-66: version comparisons and the policy that both the judge and the Guide ask"
provides:
  - "An API that is experimental on the project's lines and stable in a newer line is advice that says since which line (D-62)"
  - "What createRequire, import() without await and a .then load is judged as require and await import() are (D-63)"
  - "A semver range keeps its lower bound, and a version written into a property is read as the version (D-61)"
affects: [verification of phase 5, the next SDK to be described]

actuals:
  tokens: 31314
  tasks: 3
  commits: 7
commits: 7
plan_head_before: 4003c93760ff308b38ccb27fff059f2a0965f95b
plan_head_after: 03d01e290edc24d1398c283f8d32d42b3ce4738e

tech-stack:
  added: []
  patterns:
    - "Facts carry what each newer line says (ApiFacts.later), and policy.ts decides for every SDK"
    - "A call is joined with what it is given by where both end, so no query waits below a chain"
    - "Load queries are asked only of a file whose words call for them (waysOf)"

key-files:
  created: []
  modified:
    - src/rulebook/families/policy.ts
    - src/rulebook/families/index.ts
    - src/rulebook/families/sdk.ts
    - src/rulebook/families/wording.ts
    - src/host/rulebook.ts
    - src/rulebook/uses/analyse.ts
    - src/rulebook/uses/bindings.ts
    - src/rulebook/uses/queries.ts
    - src/rulebook/uses/guards.ts
    - src/rulebook/uses/node-runtime.ts
    - src/rulebook/judge.ts
    - docs/reference/what-atlas-checks.md
    - docs/adr/32-rulebook-and-rule-lifecycle.md

key-decisions:
  - "A newer line that has the API and states no level takes nothing back; a line that lacks it ends the run of stable lines"
  - "A property counts only on this, or on a name that the file declares and did not load from a module"
  - "The catch of a promise is read in analyse.ts, since a try region of guards.ts does not reach into a function"

requirements-completed: [PROF-06, RULE-01, RULE-05]

duration: 90min
completed: 2026-12-25
---

# Phase 5 Plan 67: What became stable, loads not looked at, and two version checks Summary

**An API that a newer Node line calls stable is now advice, `createRequire` and promises of `import()` are judged like `require` and `await import()`, and a semver range or a version held in a property no longer blocks correct code.**

## Commits

| Task | Commit | What |
| ---- | ------ | ---- |
| 1 | `a0d34fce` (test), `25191e33` (fix) | Experimental here and stable later is advice |
| 2 | `92fe0abd` (test), `d556360d` (fix) | createRequire and a promise of `import()` are read |
| 3 | `e04c4986` (test), `63f03534` (fix) | The lower bound of a range, and a version in a property |
| 2 | `03d01e29` (perf) | Each file is asked only the load queries that its words call for |

Each test commit was run and failed for the planned reason before the fix (`check tdd-red-evidence`: RED_EVIDENCE_OK).

## Verification

- Last run, on `03d01e29`'s tree: `src/rulebook/**`, `docs-reference`, `verdict-parity` and `first-block-e2e`, 579 of 579 pass. Lint, typecheck and `schema:check` exit 0.
- Task 1's own command: 592 of 592 pass.
- `npm test` was not run; the orchestrator runs it after the merge.

### Real documents (Task 1)

- 127 names (215 name and range pairs) changed from a block to advice: 125 on `^18`, 81 on `^20`, 9 on `^22`. The `>=` ranges did not change.
- 133 names are told as stable since a line. None of them is experimental or deprecated on the newest page.

### Two repositories (Tasks 2 and 3)

Every tracked script file of this repository and of a gsd-core clone, judged as new on `^20.0.0` and `>=22.0.0`: 6,126 judgements.

- Two differ from before Task 2, both in `scripts/diagnostics/trace-spawns.mjs`. It loads `node:sqlite` by `createRequire(import.meta.url)('node:sqlite')`, which was not read. It is now a block of `experimental-api` on `>=22.0.0`, and advice of `api-availability` on both ranges. The use is real.
- Task 3 changed no judgement there.
- The files that were not read in full are the same as before (parse errors and unsupported languages), three large ones among them.

### Cases of the ninth verification, on `>=20.0.0`

- From a block to advice: `info.major < MIN` and `this.version` with an unreadable minimum, the other property shapes, and `semver.satisfies` ranges such as `'>=22 <27'` and `'>=22 <=26'`.
- Still blocks: `'<27'`, `major > 26`, a destructured `major`, a parameter or a default parameter, a `major` imported from another file, and `isNodeVersionAtLeast(22)`.
- A load by `createRequire`, `.then` or `Promise.all` now gives the same findings as `require` or `await import()`.

### Time on large files

232 files over 60,000 characters, the least of 5 runs each, both trees in turns in one process, against the tree before this plan:

- Total: 1.8 percent longer.
- Single files reached 1.18 times in 5 runs. The worst ones, run again 30 to 120 times, gave 0.99 to 1.11. The old tree against itself reached 1.12.
- The machine was loaded (load average 10 to 80), so "none takes more than a tenth longer" is shown only to within that noise.

## Deviations from Plan

1. **[Rule 3] `src/rulebook/families/sdk.ts` is outside `files_modified`.** `levelOf` now takes only the stability of an entry, so that a later line can be weighed.
2. **[Real documents] Newer Node pages drop the stability mark from some stable APIs.** `fetch` is stated stable in lines 21 and 23 and unmarked after, `crypto` only in 23. A rule that read the newest line alone left both as blocks on `^20`. The last stated level now counts, and `LaterLine.absent` marks a line that lacks the API.
3. **[D-63] Two older tests expected nothing of an `import()` that is not awaited.** They now expect what the plan says: a promise that is handed on is a load of the whole module.
4. **[Rule 1] The first form of the Task 2 queries cost the square of a long chain.** A chain of 4,000 `.then` took 3.3 s against 0.26 s before. The queries now start at the arguments, and the walks are kept. The same chain takes under 0.4 s.
5. **`guards.ts` did not change for Task 2, and `policy.ts` not for Task 3.** The catch is read where the loads are, and the range is added where the comparisons are read.
6. **Two rows of `guards.test.ts` changed for Task 3.** `'>=18 <22'` and `'<=21'` are now compared as ranges too.
7. **The gsd-core clone was the one of the ninth verification, not a new one.**

## What stays out (for a later plan)

- **Loads:** a computed name, a promise that other code is given, a second `.then`, a list kept under one name, and a `createRequire` result that is given another value.
- A `require` of `createRequire` that is used in a declaration above the line that makes it: the module is judged whole, and its members are not seen.
- A `.catch` also covers a function that is nested in the chain, where a `try` would not. The result is advice.
- **Property versions:** destructuring, parameter patterns, `info['major']`, a property that another file writes, and an object that is global, undeclared or loaded from a module. A name that is declared from any call counts as the file's own, also when the call fetches the object from elsewhere.
- **D-62:** on `^18`, `SubtleCrypto.supports` has no availability finding. It blocked before only through its class's experimental level.

## Known Stubs

None.

## Self-Check: PASSED

- All 18 changed files are tracked at `03d01e29`, and `git status` was clean before this file was written.
- All 7 commits above are ancestors of HEAD.
