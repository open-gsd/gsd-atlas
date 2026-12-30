---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: "31"
subsystem: code-map
tags: [tree-sitter, grammar-tier, commonjs, imports, references, staleness]

requires:
  - phase: 06-code-map-codegraph-adapter-and-code-history
    provides: "plan 06-11, the typescript and javascript modules and the extractor this plan extends"
provides:
  - "Member reads and destructured names of a variable that holds a module are reference sites with the module as their origin"
  - "A require() or import() with a computed path is an import site with no path, marked computed"
  - "A new module version marks the stored facts behind and extracts the files again"
affects: [code-map, query context, language modules, store upgrades]

actuals:
  tokens: 180662
  tasks: 2
  commits: 7
commits: 7
plan_head_before: a6e0171673d59a0f837020822a4580130472cddb
plan_head_after: 30a7d40cb72b0cc840a866f7f7730e74baead3a5

tech-stack:
  added: []
  patterns:
    - "The version facts carry is the grammar ref plus the module version, so a change to a module's queries is visible on each stored fact"

key-files:
  created:
    - modules/typescript/fixtures/module-members.ts
    - modules/javascript/fixtures/module-members.cjs
  modified:
    - src/grammar-engine/extract.ts
    - modules/typescript/queries/refs.scm
    - modules/typescript/queries/imports.scm
    - modules/javascript/queries/refs.scm
    - modules/javascript/queries/imports.scm
    - src/facts/file-facts.ts
    - src/lang/module-files.ts
    - src/indexer/indexer.ts
    - src/fact-store/writer.ts

key-decisions:
  - "Member reads are captured as member.name with member.object, so a member call keeps its old pattern and no capture is added for a member of an expression"
  - "A name destructured from a namespace binding (import * as, const m = require(path)) is added to that import's bindings, so the store resolves it like a named import"
  - "The computed mark needs no new column: the extractor keeps an empty specifier only for a computed import, and the reader derives the mark from it"
  - "An upstream module's version is <grammar ref>+<module version>; an Indexer marks every other value stale when it takes the writer"

requirements-completed: [MAP-19]

coverage:
  - id: D1
    description: "A member read from a module variable is a reference in both modules; a member of another object is none"
    requirement: MAP-19
    verification:
      - kind: unit
        ref: "src/grammar-engine/extract.test.ts#a member read from a module variable is a reference"
        status: pass
      - kind: unit
        ref: "src/grammar-engine/extract.test.ts#a member of another object is none"
        status: pass
    human_judgment: false
  - id: D2
    description: "A destructured name is a reference, uses of its alias follow it, and the store lists these sites as references of the export"
    requirement: MAP-19
    verification:
      - kind: unit
        ref: "src/grammar-engine/extract.test.ts#a name taken out of a module variable by destructuring is a reference, and uses of its alias follow it"
        status: pass
      - kind: integration
        ref: "src/indexer/indexer.test.ts#the references of an export then include the member read, the destructured name and the uses of its alias"
        status: pass
    human_judgment: false
  - id: D3
    description: "A require() or import() with a computed path is an import site with no path and no guessed target"
    requirement: MAP-19
    verification:
      - kind: unit
        ref: "src/grammar-engine/extract.test.ts#a require or import() with a computed path is an import site with its span and no path"
        status: pass
      - kind: integration
        ref: "node src/bin/gsd-atlas.ts lang test modules/typescript and modules/javascript"
        status: pass
    human_judgment: false
  - id: D4
    description: "A store built by the older module version answers that it is behind and then extracts each file again"
    requirement: MAP-19
    verification:
      - kind: integration
        ref: "src/indexer/indexer.test.ts#answers that the index is behind until each file is extracted again"
        status: pass
      - kind: integration
        ref: "src/indexer/indexer.test.ts#a build extracts each of those files again and attaches no old facts"
        status: pass
      - kind: unit
        ref: "src/fact-store/contract.ts#link refuses facts marked stale, a retired file is marked too, and its next commit replaces them"
        status: pass
    human_judgment: false

duration: 28min
completed: 2026-12-30
status: complete
---

# Phase 6 Plan 31: Names read from a module variable, and computed imports Summary

**The grammar tier now records members read or destructured from a variable that holds a module, and imports with a computed path; a store built by the older modules is marked behind and extracted again.**

## Performance

- **Duration:** about 28 min, measured from the first index of the worktree; reading before that is not in it
- **Tasks:** 2
- **Files changed:** 35, before this summary

## Accomplishments

- `limits.MAX`, `const { MAX } = limits` and `const { MAX: most } = limits` are reference sites with the module as their origin. `obj.MAX` on another object is none. A member call stays a site on any object, as before.
- `require(name)`, `require('./' + name)`, a template with a value and `import(name)` are imports with `computed: true` and an empty path. No target is guessed.
- Both modules are version 0.2.0. A store built before is marked behind and each of its typescript and javascript files is extracted again.

## Task Commits

1. **Task 1: names read from a module variable** - `56551511` (test, RED), `ea826d78` (feat), `9a41b0ce` (refactor)
2. **Task 2: computed imports and re-extraction** - `a111e250` (test, RED), `7e1b7488` (feat), `e78ffe24` and `30a7d40c` (tests)

## Decisions Made

See `key-decisions` above. The open choice in the plan was how an older store notices the new modules; the next section gives it.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The module version did not cause a new extraction**
- **Found during:** Task 2
- **Issue:** The plan says the module version is part of the extraction key. It was not: facts of an upstream grammar carried the grammar ref alone. Also, `markStale` had no caller outside tests, `Writer.link` attached stale facts to a path, and `markStale` skipped retired rows.
- **Fix:** `grammarVersionOf` returns `<ref>+<module version>`. The Indexer marks other versions when it takes the writer slot. `link` rejects stale facts with `facts_stale`. Retired rows are marked too. No schema change and no migration.
- **What changes for a user:** the extractor string of a fact is now, for example, `grammar:javascript@0.25.0+0.2.0`. After the update the whole typescript and javascript index is marked behind until it is extracted again. A later grammar upgrade uses the same path.
- **Files modified:** src/lang/module-files.ts, src/indexer/indexer.ts, src/indexer/modules.ts, src/indexer/process.ts, src/fact-store/writer.ts, src/fact-store/types.ts, src/fact-store/reader.ts
- **Committed in:** `7e1b7488`

**2. [Rule 1 - Bug] Tests and the author skill that the new captures and version made false**
- **Found during:** Task 2
- **Issue:** `scripts/skills.test.ts` requires the module author skill to name each capture family; it did not know `member`, and it failed from the task 1 commit on (task 1's verify command does not run it). `scripts/explain-e2e.test.ts` expected the old version format.
- **Fix:** The skill names `member.name`, `member.object`, `member.local` and `import.computed`; both tests are updated.
- **Committed in:** `7e1b7488`

**3. [Rule 1 - Bug] The tenant test for refresh expected stale facts after a question**
- **Found during:** the run of all source tests after task 2
- **Issue:** `src/tenant/tenant.test.ts` asked a question and expected the files to stay stale until refresh. A question wakes the worktree, and its Reconcile now extracts stale files, because a link no longer attaches them.
- **Fix:** The test reads the stale mark from the store and asks for refresh before the first question.
- **What changes for a user:** stale files are extracted again by the next Reconcile, not only by refresh.
- **Committed in:** `30a7d40c`

---

**Total deviations:** 3 auto-fixed (1 blocking, 2 bugs).
**Impact on plan:** Deviation 1 goes into files the plan did not list. None of them belongs to plans 06-28 or 06-36.

## Golden files and schemas

- Older goldens that changed, all by added captures of the new patterns: `modules/typescript/fixtures/constructs.ts`, `modules.ts`; `modules/javascript/fixtures/adr.cjs`, `basic.cjs`, `constructs.cjs` (each `.golden.json`). The added captures are `member.name` and `member.object`: every member read of a named variable is captured, and the extractor keeps it only for a module variable.
- The truth files of `module-members` were written from the fixture text.
- `npm run schema:check` passes; no schema or snapshot file changed.
- `docs/`: no sentence became false, so nothing changed there.

## Extraction time

A measurement, not a limit. Other executors ran at the same time and the load average was between about 15 and 40, so wall times vary by far more in some sets than the difference between the versions. Each run extracts the 899 claimed files (11.8 MB) of this repository at commit `a6e01716`; there are no failed files.

| Set | Code measured | Before (ms, 3 runs) | After (ms, 3 runs) |
|---|---|---|---|
| 1 | first version of task 1 | 5107, 4998, 4421 | 5387, 5606, 5013 |
| 2 | task 1 as committed | 6185, 5675, 14421 | 6118, 9342, 12173 |
| 3 | task 1 as committed, wall | 8558, 11483, 6405 | 10728, 11633, 6010 |
| 3 | the same runs, CPU time | 5531, 5576, 5543 | 5807, 5848, 5760 |
| 4 | final code, with computed imports, wall | 4957, 5076, 4401 | 5559, 5361, 4772 |
| 4 | the same runs, CPU time | 5002, 5127, 4483 | 5565, 5430, 4881 |

Set 4 is the one for the committed code, at a load average of about 16 to 22: the final code takes about 9 percent longer on average. It records 194,952 reference sites (193,851 before) and 5 computed imports.

The parse budget of both modules is unchanged and `npm run grammar:budget` passes (0 error bytes in all fixtures).

## Verification

- Task 1 verify command (`node --test src/grammar-engine/extract.test.ts src/grammar-engine/grammar-engine.test.ts && npm run typecheck && npm run lint`): passed.
- Task 2 verify command (`node --test src/grammar-engine/extract.test.ts src/lang/lang-test.e2e.test.ts src/lang/golden.test.ts src/lang/registry.test.ts scripts/skills.test.ts && npm run typecheck && npm run lint`): the first run had 1 failure (the skill test, deviation 2); passed after the fix.
- `gsd-atlas lang test` for both modules, `npm run schema:check`, `npm run grammar:budget`, `scripts/docs-reference.test.ts`, `scripts/explain-e2e.test.ts`: passed.
- All source tests, once (`node --test "src/**/*.test.ts"`, 6143 tests): 6123 passed, 1 skipped, 19 failed. 18 failed only because the worktree has no `node_modules` folder, and they passed with a link to it. The other one is deviation 3, fixed and passed.
- 15 end-to-end files of `scripts/` that index code (117 tests): passed. The package and release-check tests were not run.
- `npm test` was not run; the orchestrator runs the full suite.

## TDD Gate Compliance

RED commits `56551511` and `a111e250` come before their `feat` commits. The task 1 RED run was classified `RED_EVIDENCE_OK`.

## Known limits and later work

- `context` lists a computed import with an empty name and no mark (`src/query/context.ts`, about line 381; plan 06-28 has that folder now). `docs/reference/mcp.md` does not say what `computed` is.
- `` require(`./a`) `` (a template with no value) and `import('./a')` with a literal give no import at all. This is as before the plan; both are silent misses.
- The match is by name, not by scope: a parameter or local with the name of a module variable reads as that module.
- Not covered: `({ MAX } = limits)`, `limits['MAX']`, `limits.Type` in a type position, a second level of destructuring, and `require('./x').y` without a variable.
- A name destructured from a default or named import is not bound to the module (member reads of it still have the origin).

## User Setup Required

None.

## Self-Check: PASSED

The two new fixtures with their golden and truth files exist, the seven commits are in the branch, and the coverage check reports 4 deliverables, no missing block and no errors.
