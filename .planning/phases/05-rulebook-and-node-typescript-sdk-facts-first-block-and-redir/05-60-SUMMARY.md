---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "60"
subsystem: rulebook
tags: [experimental-api, node-sqlite, gap-closure]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plan 05-59: the module finding beside a missing member whose approved way loads the module"
provides:
  - "A member of a module that only newer documents describe has the level of its module on the range"
  - "Such a member is no replacement to name"
  - "A reverse check over Node's raw documents, with every silent name grouped by cause"
affects: [verification of phase 5, parsing of the node:stream/iter document]

actuals:
  tokens: 3500
  tasks: 1
  commits: 2
commits: 2
plan_head_before: f604aa98c9c9a03387b82c55275e9f912581fce1
plan_head_after: 917434da8e393064c4879e2b07376d0c774b6539

tech-stack:
  added: []
  patterns: []

key-files:
  created: []
  modified:
    - src/host/rulebook.ts
    - src/host/rulebook.test.ts
    - src/rulebook/families/index.ts
    - src/rulebook/families/node.ts
    - src/rulebook/judge.test.ts
    - docs/reference/what-atlas-checks.md
    - docs/adr/33-sdk-catalog.md

key-decisions:
  - "The module's level is taken only when every line of the range is held, since a missing line might describe the member"
  - "`loadedByWay` became `onModule`, one function for the finding on a member's module"
  - "A member that only newer documents describe, in an experimental module, is no replacement to name"

requirements-completed: [RULE-01, SDK-01, GUIDE-13]

coverage:
  - id: D1
    description: "A new use of a member that no line of the range describes is one break of `atlas/experimental-api` on its module, plain and behind a test"
    requirement: RULE-01
    verification:
      - kind: integration
        ref: "src/host/rulebook.test.ts#a member that no line of the range describes has the level of its module"
        status: pass
      - kind: unit
        ref: "src/rulebook/judge.test.ts#a member that no line of the range describes is told with its module's level"
        status: pass
    human_judgment: false
  - id: D2
    description: "`import { Database } from 'node:sqlite'` is stopped at the edit, after a shell command, at Stop, at the commit and in CI on `^24.0.0` and `^22.13.0 || ^24.0.0`"
    requirement: GUIDE-13
    verification:
      - kind: e2e
        ref: "a script outside the repository, over Node's documents; result below"
        status: pass
    human_judgment: true
    rationale: "The script downloads Node's documents and is not in the repository"
  - id: D3
    description: "Over Node's real documents, every new break is of a module that is experimental in the range, and the silent names have the causes listed below"
    requirement: SDK-01
    verification:
      - kind: other
        ref: "a reverse check outside the repository; counts below"
        status: pass
    human_judgment: true
    rationale: "The script and the documents are not in the repository, and a person should judge the causes that stay"
  - id: D4
    description: "The page and point 6 of the ADR 33 amendment of 2026-12-24 (Proposed) say where the level comes from"
    verification:
      - kind: unit
        ref: "node --test scripts/docs-reference.test.ts"
        status: pass
    human_judgment: true
    rationale: "The test compares commands, codes and links, not the meaning of the sentences"

duration: 10min
completed: 2026-12-24
status: complete
---

# Phase 5 Plan 60: A name that only newer documents describe Summary

**A new use of `Database` or `Statement` of `node:sqlite` is now refused on a range where the module is experimental, because a member that no line of the range describes has the level of its module.**

## Performance

- **Duration:** about 10 minutes
- **Tasks:** 1 of 1
- **Files modified:** 7

## Accomplishments

- The facts say `undescribed` of an API that no line of the range documents.
- `atlas/experimental-api` then finds the module, with the module's key, fact and citation. No guard excuses it. Where `atlas/api-availability` finds something for the same use, the module finding follows that finding, as before.
- Such a member is not named as a replacement.

## Task Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 | 067e9eb | test(05-60): give a member that the range does not describe the level of its module |
| 1 | 917434d | fix(05-60): give a member that the range does not describe the level of its module |

## TDD Gate Compliance

The `fix` commit follows the `test` commit. Both RED runs were classified `RED_EVIDENCE_OK`: each new case got no finding where one break of `atlas/experimental-api` was expected. The `fix` commit also repairs one fixture of the host case: the variant without the module needed another module for its document to parse.

## Verification

- Plan verify command: 772 of 772 tests; lint, typecheck and schema check pass.
- `npm test` was not run. The orchestrator runs it after the merge.

## Over Node's real documents

The scripts, documents and results stay outside the repository. The base is f604aa9.

**Every route.** With Node's data downloaded from nodejs.org, `Database` and `DatabaseSync` give the same on `^24.0.0` and `^22.13.0 || ^24.0.0`: the edit is denied, the shell command is told, Stop holds, `check --staged` and `--base` exit 4, and the commit is stopped. On the base, `Database` got no finding from the judge.

**Write-back check of 05-59**, over 12 ranges (`^18.0.0`, `>=18.0.0`, `^20.0.0`, `>=20.0.0`, `^22.0.0`, `>=22.0.0`, `>=22.5.0`, `^24.0.0`, `>=24.0.0`, `>=20.0.0 <23.0.0`, `>=22.5.0 <23.0.0`, `^22.13.0 || ^24.0.0`):

- No write-back is refused for availability, or by a rule and key that the first refusal did not name.
- Against the base, no finding is lost or changed. Three ranges have 12 new refusals each (`^24.0.0`, `>=22.5.0 <23.0.0`, `^22.13.0 || ^24.0.0`), all `atlas/experimental-api` on `node:sqlite`: the six load forms of `Database` and of `Statement` that do not take the whole module.

`oracle` (1425 names) is identical before and after. `say` with a `.mts` name shows the finding after and nothing on the base.

**Reverse check.** It walks the raw documents of 18.20.8 to 26.15.1 by itself and takes 1146 documented names. For each of the nine ranges of the plan it judges a named import plus a use. Against the base: 6 findings added (2 names on 3 ranges), none lost or changed, every one of a module that the documents call experimental in the range, none of a member that a line of the range describes.

Silent names that have a documented reason, as pairs of range and name:

| Range | Base | Now |
|-------|-----:|----:|
| `^20.0.0` | 25 | 25 |
| `>=20.0.0` | 47 | 47 |
| `^22.0.0` | 21 | 21 |
| `>=22.0.0` | 38 | 38 |
| `>=22.5.0 <23.0.0` | 23 | 21 |
| `^22.13.0 \|\| ^24.0.0` | 35 | 33 |
| `^24.0.0` | 33 | 31 |
| `>=24.0.0` | 33 | 33 |
| `>=18.0.0` | 50 | 50 |

None has the cause of this plan. The 299 pairs by cause (58 names; a name can stand under two causes on different ranges):

| Cause | Pairs | Names | Example |
|-------|------:|------:|---------|
| **Gap:** a static export of `node:stream/iter` is keyed as an instance member (`Stream#toStreamable`, `Broadcast#from`), so the written name has no row. The module is experimental. | 45 | 7 | `stream/iter#Stream.toStreamable` |
| **Gap:** no row for a documented export of a stable module, on `>=18.0.0` only | 4 | 4 | `test#skip`, `fs/promises#constants` |
| By design (point 8 of the amendment): no document of a line of the range names it, and a newer one gives it an older date. Stable modules or modules without a level. | 66 | 13 | `crypto#Cipheriv` |
| By design (point 4): the level of the `node:module` page is also a part's, so it is dropped | 17 | 5 | `module#builtinModules` |
| The check placed the name too high. It is written `process.features.x`, which has a row. | 33 | 11 | `process#require_module` |
| The check placed the name too high. It is written `inspector.DOMStorage.x`, which has a row and is judged; `params` is a parameter list. | 54 | 6 | `inspector#registerStorage` |
| Not a module export: a member of an object that a function returns | 66 | 10 | `trace_events#tracing.enable` |
| Not a module export: a loader hook that a user's module exports | 10 | 3 | `module#load` |
| Not exported by Node 26, and no row on `^24.0.0` and `>=24.0.0` | 4 | 2 | `crypto#Cipher` |

## Decisions Made

See `key-decisions`.

## Deviations from Plan

**1. [Rule 2 - Missing functionality] No agent is sent to such a member**
- **Found during:** Task 1, step 2
- **Issue:** A replacement is named only when no level speaks against it. An undescribed member of an experimental module has no level of its own, so it could be named and then refused when written.
- **Fix:** `usable` refuses it. The judge case covers it. No replacement in the real documents changed.
- **Committed in:** 917434d

**Total deviations:** 1. No dependency was added.

## For the verifier and later plans

- **The one gap worth a plan:** `node:stream/iter` is experimental, and `import { Stream } from 'node:stream/iter'; Stream.toStreamable` and `Broadcast.from()` get nothing on `^24.0.0`. The cause is in how `src/sdk/node/` keys these headings, the same on the base. It was not changed.
- **"Removed" is judged as before only where availability finds something**, and for a name that only the list of deprecations gives. A name that only newer documents describe and that a later line removes again, still present on the range, would get its module's level. The real documents have no such name.
- **Not seen in the data, but possible:** a module can have a page of its own beside another one that fills it, as `async_hooks` (experimental) has with `AsyncLocalStorage` from the stable page of `async_context`. A member that only newer documents put on the stable page would be refused by the experimental module.
- **`ask facts`** still prints "stability not given" for such a member (`stated` in `src/host/guide.ts`), while the verdict refuses it on the module.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- The full suite still has to run once after the merge.
- `.planning/STATE.md`, `.planning/ROADMAP.md` and `.planning/REQUIREMENTS.md` are unchanged.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-24*

## Self-Check: PASSED

The eight files and the two commits exist.
