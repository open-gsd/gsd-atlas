---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "12"
subsystem: rulebook
tags: [tree-sitter, typescript, javascript, use-analysis]

requires:
  - phase: 05-01
    provides: the first block and the earlier use analyser
provides:
  - every proven use of an imported module's API or of a global in one file's text
  - in_error marks and the uses of a text that does not parse
affects: [05-10, 05-17, 05-20, 05-22, 05-45]

actuals:
  tokens: 16500
  tasks: 3
  commits: 6

commits: 6
plan_head_before: 73ce2bddb669f17fc3423976e0e2790d36a5ba90
plan_head_after: 94af49aa599221f7ef831c58a051b85e7edf2e78

tech-stack:
  added: []
  patterns:
    - "A query pattern must not wait for a sibling after a child of any depth; match the parts alone and join them by position"

key-files:
  created:
    - src/rulebook/uses/queries.ts
    - src/rulebook/uses/bindings.ts
    - src/rulebook/uses/analyse.test.ts
  modified:
    - src/rulebook/uses/analyse.ts

key-decisions:
  - "A text that does not parse stays unchecked parse_failed and now carries its uses, each with in_error"
  - "isGlobal is an optional input; without it no global# key is produced"
  - "Members of an undeclared process or globalThis.process key as node:process#name"

requirements-completed: [RULE-05, RULE-06]

coverage:
  - id: D1
    description: "Every import, re-export, require and literal awaited import gives its catalog key and form"
    requirement: "RULE-05"
    verification:
      - kind: unit
        ref: "src/rulebook/uses/analyse.test.ts#every import and require form gives the catalog key and its form"
        status: pass
    human_judgment: false
  - id: D2
    description: "A member counts only while the name still means the import; no member is matched by its name alone"
    requirement: "RULE-05"
    verification:
      - kind: unit
        ref: "src/rulebook/uses/analyse.test.ts#a shadowed name is not the import"
        status: pass
      - kind: unit
        ref: "src/rulebook/uses/analyse.test.ts#a computed member proves nothing"
        status: pass
    human_judgment: true
    rationale: "The plan marks the prohibition on matching by name alone as verified by judgment"
  - id: D3
    description: "An undeclared global the environment has is a use"
    requirement: "RULE-05"
    verification:
      - kind: unit
        ref: "src/rulebook/uses/analyse.test.ts#a declared name is not the global"
        status: pass
    human_judgment: false
  - id: D4
    description: "Uses in broken code are marked; size, time limit and engine failures give a reason"
    requirement: "RULE-06"
    verification:
      - kind: unit
        ref: "src/rulebook/uses/analyse.test.ts#a use inside broken code is marked"
        status: pass
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts"
        status: pass
    human_judgment: false

duration: 23min
completed: 2026-12-23
status: complete
---

# Phase 5 Plan 12: Use analysis Summary

**The analyser reports each import, require, bound member and undeclared global that one file's text proves, as a catalog key, and marks uses that stand in code that does not parse**

## Performance

- **Duration:** 23 min
- **Started:** 2026-12-23T21:58:42Z
- **Tasks:** 3
- **Files modified:** 4

## Task Commits

1. **Every import form** - `adc61a4` (test), `35dc517` (feat)
2. **Members while the name is the import** - `933a9e5` (test), `1847726` (feat)
3. **Globals, broken code and size** - `30da3d6` (test), `94af49a` (feat)

## TDD Gate Compliance

Each task has a `test(05-12)` commit before its `feat(05-12)` commit. The failing test of each was classified `RED_EVIDENCE_OK`. No refactor commit.

One test, `a long chain and a deep nest are read as fast as any code`, was added with its fix in `94af49a` and has no RED commit. It was not run against the earlier queries; their cost was timed directly (16,000 member links took 1.4 s, 16,000 `!` links 2.4 s).

## Verification

- `node --test src/rulebook/uses/analyse.test.ts scripts/first-block-e2e.test.ts`: 23 pass
- `npm run typecheck` and `npm run lint`: clean
- `node --test "src/rulebook/**/*.test.ts" "src/lint/**/*.test.ts"`: 305 pass
- `npm test`: not run, as the dispatch directed

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Query cost grew with the square of nesting depth**
- **Found during:** Task 3, a timing run on large inputs
- **Issue:** the member pattern from Task 2 and the wrapper patterns for parentheses and `!` stayed open down the whole tree
- **Fix:** a member's object, property and literal index are matched one by one and joined by end position; the wrapper patterns are anchored to the first child
- **Files modified:** `queries.ts`, `analyse.ts`, `analyse.test.ts`
- **Commit:** `94af49a`

### Interface choices

- `Analysis` is `{ uses }` or `{ unchecked, uses? }`. The judge reads only `unchecked` for a broken file, so it still never blocks on one. The plan's "advice, never a break" holds as `unchecked` until the judge reads `uses`.
- `require.resolve(...)` loads nothing, and gives `global#require.resolve` when `isGlobal` knows `require`.

## Open Issues

- **T-05-26 is only partly met.** The byte cap, parse deadline and match limit are in place, but none bounds query time on a tree nested deeper than about 65,535 levels (a parsing library limit). A 70,000-link member chain took 8 s, a 200,000-link one over 20 s, and 40,000 nested calls 9 s. A query deadline in `src/grammar-engine/` would close this; that folder is outside this plan.
- The pinned TypeScript grammar cannot parse `export type * from`, and two files in this repository (`src/source-tree/list-directory.ts`, `src/precise-resolver/typescript/update.test.ts`) read as `parse_failed`. Such files are unchecked.
- Not followed, so silent: `require` made by `createRequire`, a name handed on to another name, `.call`, and a value in parentheses that begins with two comments.

## Wishes for later plans

- Judge: pass `isGlobal`, or no `global#` use reaches a rule.
- Judge: read `uses` of a broken file, report `in_error` ones as advice and decide the others.
- 05-10 and 05-22: confirm that catalog keys for statics of a global take the form `global#JSON.parse` (use form `member`, beside `global#JSON`).
- `USE_MAX_BYTES` is exported by `uses/analyse.ts` and not re-exported by `src/rulebook/index.ts`.

## Known Stubs

None.

## User Setup Required

None.

## Self-Check: PASSED
