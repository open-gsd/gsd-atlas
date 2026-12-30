---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 30
subsystem: api
tags: [code-map, atlas_impact, subsystems, sdk-catalog, untrusted-text]

# Dependency graph
requires:
  - phase: 06-code-map-codegraph-adapter-and-code-history (plans 28, 29)
    provides: "`touch` with `targets`, `users`, `tests`, `distant`, `gaps`, and its envelope"
  - phase: 06-code-map-codegraph-adapter-and-code-history (plan 31)
    provides: member reads of a module variable as references with their import path
provides:
  - "`subsystems` and `sdk` in a `touch` answer, so all five groups of D-14 are there"
  - "`subsystemsOf(files, packages)` and `sdkUses(files, deps)`"
  - "`CodeMapDeps.sdk` (`SdkDeps`), and `openSdk` in the host over the SDK catalog"
  - "optional back-end reads `packageFolders` and `sourceOf`"
affects: [06-32 askMap, later back-ends of the Code Map, review of subsystem definition]

actuals:
  tokens: 72000
  basis: touched
  tasks: 2
  commits: 4

commits: 4
plan_head_before: f7c39031f35638b5d46d8aca1d1a693d9eb6fe45
plan_head_after: b7cf8cc22716ccd55ca059687b38180019f87c8b

tech-stack:
  added: []
  patterns:
    - "a section of an answer is made from what the list of files already holds, or from one optional back-end read"
    - "the Code Map takes SDK ids and `lookup` from its caller and imports only types of src/sdk"

key-files:
  created:
    - src/code-map/subsystems.ts
    - src/code-map/subsystems.test.ts
    - src/code-map/sdk-uses.ts
    - src/code-map/sdk-uses.test.ts
  modified:
    - src/code-map/touch.ts
    - src/code-map/types.ts
    - src/code-map/index.ts
    - src/code-map/messages.ts
    - src/code-map/alpha/adapter.ts
    - src/code-map/affected-tests.test.ts
    - src/host/code-map.ts
    - src/host/host.ts
    - src/guide/tools.ts
    - scripts/code-map-e2e.test.ts
    - docs/reference/mcp.md
    - docs/how-to/ask-the-guide-before-a-change.md
    - .planning/phases/06-code-map-codegraph-adapter-and-code-history/06-STE100-REVIEW.md

key-decisions:
  - "The token budget cuts `sdk` first, then `subsystems`, `distant`, `tests`, `users`; each cut is told by the gap `capped`."
  - "The working tree says which folders hold a `package.json`, because the index holds source files only."
  - "One row for each SDK symbol, with its places and what each SDK says; a declaration stands in `untrusted_text`."
  - "`sdk_facts_missing` means that there was no SDK to ask. A package with no type package has `facts: null` and no gap."
  - "`ask impact` reads the SDK catalog as it is: it makes no catalog file, reads no type package and requests nothing."

patterns-established:
  - "`node:` specifiers and Node built-ins ask `node:<version>` SDKs; a package asks only its `types/<folder>` SDKs"

requirements-completed: [MAP-01]

coverage:
  - id: D1
    description: "A `touch` answer names the affected subsystems, with their number of files and smallest hop"
    requirement: "MAP-01"
    verification:
      - kind: unit
        ref: "src/code-map/subsystems.test.ts#the nearest package names the subsystem"
        status: pass
      - kind: e2e
        ref: "scripts/code-map-e2e.test.ts#the five groups come as users, tests, distant files, subsystems and SDK uses"
        status: pass
    human_judgment: true
    rationale: "The plan marks the definition of a subsystem as an assumption that the Open GSD team confirms at review."
  - id: D2
    description: "A `touch` answer lists the SDK symbols that the targets' files and their direct users use, with what the catalog says"
    requirement: "MAP-01"
    verification:
      - kind: unit
        ref: "src/code-map/sdk-uses.test.ts#a use is reported and not judged"
        status: pass
      - kind: unit
        ref: "src/code-map/sdk-uses.test.ts#without a catalog every use is listed, and the facts are said to be missing"
        status: pass
      - kind: e2e
        ref: "scripts/code-map-e2e.test.ts#the five groups come as users, tests, distant files, subsystems and SDK uses"
        status: pass
    human_judgment: false
  - id: D3
    description: "The answer judges no SDK use, and a question downloads nothing (the two prohibitions of the plan)"
    requirement: "MAP-01"
    verification:
      - kind: unit
        ref: "src/code-map/sdk-uses.test.ts#a use is reported and not judged"
        status: pass
    human_judgment: true
    rationale: "Both prohibitions have verification by judgment. No test watches for a request; `openSdk` only reads."
  - id: D4
    description: "The new texts for agents: two sentences of the `atlas_impact` description and the gap `sdk_facts_missing`"
    verification:
      - kind: unit
        ref: "node --test scripts/ste100.test.ts"
        status: pass
    human_judgment: true
    rationale: "The reviewer result in 06-STE100-REVIEW.md is open."

duration: 95min
completed: 2026-12-30
status: complete
---

# Phase 6 Plan 30: subsystems and SDK uses in a touch answer Summary

**`atlas_impact` now ends with the packages or folders that a change reaches and the SDK symbols that the targets and their direct users use, each with the catalog's facts and no judgement.**

## Performance

- **Duration:** about 95 min
- **Started:** 2026-12-30T14:00:11Z
- **Completed:** 2026-12-30T15:35:00Z
- **Tasks:** 2
- **Files modified:** 17

## Accomplishments
- `subsystems`: nearest folder with a `package.json` below the root, else the first two folders of the path; computed over every affected file, also those a section does not show.
- `sdk`: named imports, members read from a whole module, and packages; at most 50 files read and 10 places for each symbol.
- All five groups of D-14 are tested in order through the MCP server, over a made-up catalog.

## Task Commits

1. **Task 1: Subsystems** - `7e8e744e` (test), `93e56c68` (feat)
2. **Task 2: SDK uses, reported and not judged** - `73acdea4` (test), `b7cf8cc2` (feat)

## TDD Gate Compliance

- Task 1 RED: `node --test --test-reporter=tap src/code-map/subsystems.test.ts`, 7 of 7 failed, `RED_EVIDENCE_OK` for `the nearest package names the subsystem`. Semantic assessment: it failed on the assertion, against a stub that gives no subsystem.
- Task 2 RED: `node --test --test-reporter=tap src/code-map/sdk-uses.test.ts`, 11 of 11 failed, `RED_EVIDENCE_OK` for `a use is reported and not judged`. A first run was refused (`no_target_test_failure`): that case passed against the empty stub, so it was given an assertion that the uses are reported.
- Task 2 RED, e2e: both cases of `scripts/code-map-e2e.test.ts` failed on the missing `sdk` field.

## Checks

- Task 1 verify: `node --test src/code-map/subsystems.test.ts src/code-map/touch.test.ts` 20/20; typecheck and lint clean.
- Task 2 verify: `node --test src/code-map/sdk-uses.test.ts scripts/code-map-e2e.test.ts scripts/ste100.test.ts scripts/docs-reference.test.ts` 67/67; typecheck and lint clean.
- Changed modules (code-map, host, guide, mcp-shim, cli, lint boundaries) with `parity` and `verdict-parity`: 1744/1744.
- `npm run schema:check`: current.
- `npm test` was not run, as the brief says.

## Decisions Made

See `key-decisions`. The budget order follows D-14: what stands last is cut first, so the direct users are kept longest.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Package folders do not come from the snapshot's paths**
- **Found during:** Task 1
- **Issue:** the plan says that `package.json` folders come from the snapshot, but the index holds source files only.
- **Fix:** an optional back-end read `packageFolders` asks the working tree with `hashPaths` for `<folder>/package.json` of the folders above the affected files.
- **Files modified:** src/code-map/alpha/adapter.ts, src/code-map/types.ts, src/code-map/touch.ts
- **Commit:** `93e56c68`

**2. [Rule 1 - Bug] A made-up reader of another test lacked `fileFacts`**
- **Found during:** Task 2
- **Fix:** the world of `affected-tests.test.ts` now answers `fileFacts` with no facts. Commit `b7cf8cc2`.

### Differences from the plan's text

- `SdkUse` is one row for each symbol, `{symbol, uses, places, facts}`, not `{sdk, symbol, path, span, facts}`: the behaviour asks for one row with several places. The SDK id stands in each entry of `facts`.
- `lookup` is `lookup(catalog, symbol, id)` in the code; the plan's interface text gives another order.
- Files outside the plan's list: `alpha/adapter.ts`, `index.ts`, `host/host.ts`, `guide/tools.ts`, the reference page, the how-to page, the STE100 record and the two test files named above.
- `atlas_impact` description, reference page and how-to page say what the answer now holds. The description is two paragraphs now, since the STE100 test refuses 8 sentences in one.
- The `made` callback of the host passes the resolved repository, so that `impact` can read its profile and type packages.

## Known Limits

- `sdk` reads the targets' files and the direct users, as the plan says. Tests and distant files are not read.
- Facts of type packages are there only after the running host has read them for a check or a hook. `ask impact` alone leaves them `null`.
- A package alias of a project other than `@/`, `~/` or `#` (for example `src/utils`) and a package of the same workspace are listed as packages, with `facts: null`.
- A reference site does not hold the object of a member. The object is found as the reference directly before the dot. Where a name is taken out of a default import inside a function and a member of it is read, the member is named as one of the module (`node:fs#readFile` for `promises.readFile`). To close this, the Grammar Engine would need to keep the object.
- Under a named import, a member whose object is not directly before it (for example on the next line) is left out.

## Texts for agents (reviewer result: open)

| Text | Rows added to 06-STE100-REVIEW.md |
|------|-----------------------------------|
| `atlas_impact`, the description before the shared paragraphs | yes |
| `src/code-map/messages.ts`, `GAPS.sdk_facts_missing` | yes |

## Issues Encountered

None beyond the deviations.

## User Setup Required

None.

## Next Phase Readiness

- Plan 06-32 can use `Section`, `compareFiles` and `routeFor` as before. `TouchAnswer` has `subsystems` and `sdk` after `distant`, and `BackEnd` has two new optional reads.
- `codeMapFor(tenant, sdkOf)` takes a second argument now.

## Self-Check: PASSED

The 4 commits and the 4 new files are there; `uat.classify-coverage` reports 4 entries, no error and no missing block.
