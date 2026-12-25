---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "61"
subsystem: rulebook
tags: [experimental-api, node-inspector, typescript-types, gap-closure]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plan 05-60: a name that no line of the range describes has the level of its module"
provides:
  - "A module that a page describes in a section of its own has the date and the level of the section"
  - "A name without an entry, in a TypeScript file, blocks only where the file uses it as a value"
  - "`ApiUse.maybe_type`, set on an import or a new export that no value of the file shows"
affects: [verification of phase 5]

actuals:
  tokens: 5900
  tasks: 2
  commits: 4
commits: 4
plan_head_before: a8225afce23bf74ff095cc33671378cee79de276
plan_head_after: aae5415b207a72a24a1f4feb61077cf1bea4222a

tech-stack:
  added: []
  patterns: []

key-files:
  created: []
  modified:
    - src/sdk/node/parse.ts
    - src/sdk/node/owners.ts
    - src/sdk/node/parse.test.ts
    - src/rulebook/uses/analyse.ts
    - src/rulebook/uses/queries.ts
    - src/rulebook/uses/analyse.test.ts
    - src/rulebook/families/node.ts
    - src/rulebook/judge.test.ts
    - src/host/rulebook.test.ts
    - docs/reference/what-atlas-checks.md
    - docs/adr/33-sdk-catalog.md

key-decisions:
  - "A module of a section has a row only from a document that has the section, and its copies take the section's level and no date before the module's"
  - "Only a name without an entry becomes advice where it may be a type; a name with an entry is judged alike in every file"
  - "A name that is only given on (`export default x`, `export = x`, `import y = x`) and the base of a declared class show no value"

requirements-completed: [RULE-01, SDK-01]

coverage:
  - id: D1
    description: "`node:inspector/promises` has the date and the level of its section, and only in documents that have it"
    requirement: SDK-01
    verification:
      - kind: unit
        ref: "src/sdk/node/parse.test.ts#a module in a section has the date and the level of the section"
        status: pass
      - kind: integration
        ref: "src/host/rulebook.test.ts#a module in a section has the date and the level of the section"
        status: pass
    human_judgment: false
  - id: D2
    description: "A name without an entry blocks only as a value in a TypeScript file"
    requirement: RULE-01
    verification:
      - kind: unit
        ref: "src/rulebook/judge.test.ts#a name without an entry blocks only as a value"
        status: pass
      - kind: unit
        ref: "src/rulebook/uses/analyse.test.ts#an imported name of a TypeScript file that no value shows may be a type"
        status: pass
    human_judgment: false
  - id: D3
    description: "Over Node's real documents, the only changes are the two that the plan names"
    requirement: SDK-01
    verification:
      - kind: other
        ref: "checks outside the repository; counts below"
        status: pass
    human_judgment: true
    rationale: "The scripts and the documents are not in the repository"
  - id: D4
    description: "Correct code of a stable API, or a type of an experimental module, is not refused (the prohibition of the plan)"
    requirement: RULE-01
    verification:
      - kind: other
        ref: "every type name of the experimental modules in the installed type package; 3 names with an entry stay refused"
        status: unknown
    human_judgment: true
    rationale: "The plan keeps names with an entry as they are, and 3 of them are types that are still refused"

duration: 17min
completed: 2026-12-24
status: complete
---

# Phase 5 Plan 61: A module in a section, and types of experimental modules Summary

**A use of `node:inspector/promises` is now judged by its own section (experimental, since 19.0.0), and a TypeScript file may import a type that Node's documents have no entry for from an experimental module.**

## Performance

- **Duration:** about 17 minutes
- **Tasks:** 2 of 2
- **Files modified:** 11

## Accomplishments

- A second-name module that is a section of a page gets its row, and the copies of the page's members, from the section. A document without the section has no such module.
- The analyser says of a named import and of a new export in a TypeScript file whether a value shows it. Where none does, a finding about a name without an entry is advice. JavaScript files, `require`, `await import()` and names with an entry are judged as before.
- The page and point 6 of the ADR 33 amendment of 2026-12-24 (Proposed) say what holds for such a name.

## Task Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 | a5c657d | test(05-61): give a module in a section the date and the level of the section |
| 1 | f14f0ab | fix(05-61): give a module in a section the date and the level of the section |
| 2 | 5fe9b35 | test(05-61): a name without an entry blocks only as a value |
| 2 | aae5415 | fix(05-61): a name without an entry blocks only as a value |

## TDD Gate Compliance

Each `fix` commit follows its `test` commit. The RED runs were classified `RED_EVIDENCE_OK`, each on an assertion. The two cases of a declared base class were added to the test of Task 2 after its first RED run; the test was seen to fail on the first of them before the query for them was written.

## Verification

- Plan verify command of Task 1: 651 of 651 tests; lint, typecheck and schema check pass.
- Plan verify command of Task 2: 640 of 640 tests; lint, typecheck and schema check pass. `src/sdk/node/parse.test.ts`: 44 of 44.
- `npm test` was not run. The orchestrator runs it after the merge.

## Over Node's real documents

The scripts, documents and results stay outside the repository. The base is a8225af.

**Rows, 8 releases.** Only rows of `node:inspector/promises` change. On 18.20.8 its 6 rows are gone (the module, `close`, `console`, `open`, `url`, `waitForDebugger`). On each of the other 7 releases 6 rows change: the module is added in 19.0.0 and not 9.0.0, and `close`, `console`, `open`, `url` and `waitForDebugger` have level 1.

**Task 1 acceptance.** `import { open, url } from 'node:inspector/promises'` is refused as experimental on `>=18.0.0`, `>=20.0.0` and `>=24.0.0`, and also as missing on `>=18.0.0`. `new Session()` is refused as missing on `^18.0.0`. `import { open } from 'node:inspector'` stays silent.

**Type names.** Every type and interface that the installed `@types/node` 24.19.5 declares, with no value of the same name, in a module that is experimental on the range, imported without `type` and used as a type:

| Range | Modules | Names | Without an entry | Refused at the base | Refused now |
|-------|--------:|------:|-----------------:|--------------------:|------------:|
| `^20.0.0` | 5 | 43 | 42 | 43 | 1 |
| `>=18.0.0`, `>=20.0.0`, `^22.0.0`, `>=22.0.0`, `^24.0.0`, `>=24.0.0`, `>=26.0.0` (each) | 5 | 25 | 22 | 25 | 3 |

No name without an entry is refused. The ones that stay refused have an entry: `AsyncHook` of `node:async_hooks`, and `Session` and `SQLTagStore` of `node:sqlite`.

**Places of a type.** `AsyncResourceOptions` in 40 places of TypeScript, in `.ts`, `.mts` and `.cts`, on `>=20.0.0`, `^22.0.0` and `>=24.0.0`: none refused. `Broadcast.from([])` in a `.mts` file is refused on `>=26.0.0`.

**Write-back check of 05-59**, over the 12 ranges of 05-60: no write-back is refused for availability, or by a rule and key that the first refusal did not name. Against the base, no finding is added, lost or changed. This check gives both sides the rows of the new parser and writes only `.mjs`, so it compares the judge alone.

**Reverse check of 05-60**, 1146 documented names over its nine ranges: against the base 2 findings added, none lost or changed. Both are of `Session` of `node:inspector/promises` on `>=18.0.0` (missing, and experimental), which Task 1 intends.

**`oracle`** (1425 names): only the 5 lines of `node:inspector/promises` differ. It now lists the module finding twice there, because that tool does not merge findings; the judge gives it once. **`holes`**: identical to the base.

## Decisions Made

See `key-decisions` above.

## Deviations from Plan

**1. [Rule 3 - Blocking] `src/rulebook/uses/queries.ts` changed, outside `files_modified`**
- **Found during:** Task 2
- **Reason:** `export default x`, `export = x` and `import y = x` give a name on that may be a type. Only a query can tell these places from a value.
- **Commit:** aae5415

**2. [Rule 2 - Missing] The base of a declared class shows no value**
- **Found during:** Task 2, the search for other correct TypeScript
- **Issue:** `declare class Fast extends spin {}` was refused, although it loads nothing.
- **Fix:** one query and two test cases.
- **Commit:** 5fe9b35, aae5415

**3. Existing test cases adjusted**
- `judge.test.ts`: a bare import and a bare new export left the case list of an earlier test, since both are advice in a TypeScript file now.
- `host/rulebook.test.ts`: one case now calls the imported name.
- `parse.test.ts`: one case expects the level of the section.

**4. `.tsx` not covered.** The plan's list names `.tsx` and a JSX element. Atlas does not parse `.tsx` files, so neither applies.

**5. The page says more than the plan asked:** that a name with an entry and `import * as` are judged alike in every file, so `import type` is the way where a file takes only types.

## Issues Encountered

The plan's item 4 asks that every type name of an experimental module passes, and its settled list keeps names with an entry as they are. The two disagree for the 3 names above. The agent followed the settled list and changed nothing for them.

## Noticed, not changed

Correct TypeScript that is still refused:

- `import { AsyncLocalStorage, AsyncHook } from 'node:async_hooks'` with `AsyncHook` as a type, and the same for `Session` and `SQLTagStore` of `node:sqlite`. These have entries. Making them advice where they may be types would use the same `maybe_type` mark; the settled list of this plan says no.
- `import * as hooks from 'node:async_hooks'` used only for types. `import type * as hooks` passes. T-05-147 relies on the whole-module form being refused.
- `declare namespace N { class C extends x {} }`, where `x` has no entry: the inner class has no `declare` of its own.

Also seen: a type parameter with `in out` is reported as `parse_failed`.

## Known Stubs

None.

## User Setup Required

None.

## Self-Check

PASSED. The 4 commits are ancestors of HEAD, and the files named above are there.
