---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 27
subsystem: precise-resolver
tags: [typescript, bundled-compiler, decision, adr, packaging]

requires:
  - phase: 06-26
    provides: the report of the trial of TypeScript 6.0.3 and 7.1.2 on gsd-core
provides:
  - the choice of the bundled compiler, 6.0.3 (keep-6), in a proposed amendment to ADR 5 and in the reference page
  - a test that the version constants, the declared dependency and the installed compiler agree
  - the repeat of the trial on a quiet machine, in the trial report
affects: [compiler tier, later releases]

actuals:
  tokens: 3650 # chars/4 over the diff alone; files read and check output were not counted, so there is no basis line
  tasks: 3
  commits: 2

tech-stack:
  added: []
  patterns: []

key-files:
  created: []
  modified:
    - docs/adr/5-language-modules.md
    - docs/reference/typescript-support.md
    - src/precise-resolver/typescript/resolver.test.ts
    - .planning/phases/06-code-map-codegraph-adapter-and-code-history/06-TYPESCRIPT-TRIAL.md

key-decisions:
  - "keep-6: the Open GSD team chose to keep TypeScript 6.0.3 as the bundled compiler. No dependency, version constant or lock file changed."

requirements-completed: [MAP-20]

coverage:
  - id: D1
    description: "The bundled version is 6.0.3 in both constants, in the declared dependency and in the installed package"
    requirement: MAP-20
    verification:
      - kind: unit
        ref: "src/precise-resolver/typescript/resolver.test.ts#the bundled version is the installed one"
        status: pass
    human_judgment: false
  - id: D2
    description: "The decision and its grounds in a proposed amendment to ADR 5, and in the reference page with what differs between 7.1 and 6.x"
    requirement: MAP-20
    verification:
      - kind: unit
        ref: "scripts/adr.test.ts and scripts/docs-reference.test.ts"
        status: pass
    human_judgment: true
    rationale: "The tests check record status, links and names, not whether the sentences describe the trial and the product."
  - id: D3
    description: "The repeat of the trial on a quiet machine, as a dated section of the report"
    requirement: MAP-20
    verification: []
    human_judgment: true
    rationale: "No test reads the report. The numbers were copied from the output of the repeat."
  - id: D4
    description: "The packed package declares typescript 6.0.3, no typescript-7, and answers a reference question with its bundled compiler"
    requirement: MAP-20
    verification:
      - kind: manual_procedural
        ref: "npm pack, install of the tarball in a scratch folder, then build and refs through the installed bin: precise row, compiler_fallback naming 6.0.3"
        status: pass
    human_judgment: false

duration: not recorded
completed: 2026-12-30
status: complete
commits: 2
plan_head_before: b153a87dff30084aab05f4d9eed8ab53c2382428
plan_head_after: f5de5503d6c5ecd730cc1ccee5eaf43e6e2330d9
---

# Phase 6 Plan 27: the bundled TypeScript version Summary

**The Open GSD team chose keep-6: Atlas keeps shipping TypeScript 6.0.3 for projects without a usable compiler of their own, so no dependency or version changed, and ADR 5 and the reference page record the choice.**

## Task 1: the decision

**keep-6** ("Keep 6.0.3"), decided by the Open GSD team. The question came with the path of `06-TYPESCRIPT-TRIAL.md` and both options. The team also saw a repeat of the trial with nothing else running, which the report now holds.

## Accomplishments

- ADR 5 has `Amendment 2026-12-29: the bundled compiler (Proposed)`, with the choice, its grounds and its cost. The status line and the earlier text are unchanged.
- The reference page names the bundled version, says that a 7.0.x project is answered by 6.0.3 with a message, and lists where a project's own 7.1 or later differs from 6.x. That includes the missing edges for `module.exports = { name }` in CommonJS JavaScript.
- `resolver.test.ts` has the case `the bundled version is the installed one`.
- The trial report has the section `Repeat on a quiet machine (2026-12-30)`. The first numbers stay.

## Task Commits

1. **Task 1:** no commit (a decision).
2. **Task 2:** `cb2ceffd` (docs, with the test)
3. **Task 3:** `f5de5503` (the repeat in the trial report). The reference page needed no correction after packing, so there is no `correct the TypeScript page` commit.

## What is shipped

| Item | Value |
|---|---|
| Tarball | 1,347,527 bytes, 5,969,389 bytes unpacked, 740 files |
| `dependencies` | `@modelcontextprotocol/server` 2.6.0, `@parcel/watcher` 2.6.0, `jsonc-parser` 3.3.1, `semver` 7.8.6, `typescript` 6.0.3, `web-tree-sitter` 0.27.3, `yaml` 2.9.1, `zod` 4.6.7 |
| `peerDependencies` | `better-sqlite3` 13.2.0 |
| Install of the tarball (macOS, arm64) | 17 packages, 60,652 KB on disk, no `typescript-7` |

Nothing was published.

## Checks

| Command | Result |
|---|---|
| Task 2 verify, without a `node_modules` folder in the checkout root | 239 tests: 237 passed, 2 failed (`ENOENT` on `node_modules` in the root); `typecheck` and `lint` did not run |
| Task 2 verify, with the temporary link | 239 passed, 0 failed; `typecheck` and `lint` exit 0 |
| Task 3 verify: `lint`, `typecheck`, `schema:check`, `npm test`, with the link | exit 0; 7,728 tests: 7,725 passed, 0 failed, 3 skipped |
| Packed package: `build` and `refs` through the installed bin | precise answer; `the project has no TypeScript compiler; the bundled 6.0.3 was used` |

The link was removed after the full suite, before the tarball was installed.

No task is marked `tdd="true"`. The new test passed on its first run, because keep-6 changes no behavior.

## Deviations from Plan

**1. A file outside the plan's list.** `06-TYPESCRIPT-TRIAL.md` got the repeat, and the sentences that said the amounts could not be read were corrected. The orchestrator asked for this. Commit `f5de5503`.

**2. [Rule 1] A sentence of the reference page was no longer true.** It said that one difference shows in JavaScript files (`@implements`). The trial found more. The page now also names the export entry and the members assigned onto `module.exports` or a prototype. Commit `cb2ceffd`.

**3. [Rule 2] A compiler question to the packed package.** The plan says to run the compiler end-to-end test against the packed package through the full suite. The suite's compiler end-to-end test runs the source bins, and its tarball test asks no compiler question. So one question was asked of an install of the tarball, with a script in a scratch folder that is not committed.

**4. Files of the plan left as they are.** `compiler.ts`, `install.ts`, `package.json` and `package-lock.json` did not change (keep-6).

The amendment has the date that the plan's criterion gives, 2026-12-29. The trial and its repeat are dated 2026-12-30.

## Later Work

- **7.1 and CommonJS exports.** Projects with their own TypeScript 7.1 or later miss these edges today. Whether the 7.x worker can follow the missing step was not tried.
- **No automated test asks the packed package a compiler question.**

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

The TypeScript block (D-01) has its last decision, and the full suite passed on this branch. Linux was not run here.

---
*Phase: 06-code-map-codegraph-adapter-and-code-history*
*Completed: 2026-12-30*

## Self-Check: PASSED

- `cb2ceffd` and `f5de5503` are ancestors of HEAD.
- The coverage block passes `gsd-tools query uat.classify-coverage`.
- No process of this plan was left running.
