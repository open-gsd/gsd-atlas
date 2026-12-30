---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 33
subsystem: code-map
tags: [code-map, text-search, completeness, atlas_impact, computed-imports]

requires:
  - phase: 06-29
    provides: snapshot and whole-word text search of the alpha back-end
  - phase: 06-31
    provides: imports with the mark computed
  - phase: 06-32
    provides: askMap and MapAnswer
provides:
  - completeness(), which compares a list of users with a text search
  - the field complete of TouchAnswer and MapAnswer
  - the field incomplete, first in an atlas_impact answer
  - Reader.computedImports and BackEnd.computedImports (both optional)
affects: [code-map, atlas_impact, code-map routing of another back-end]

actuals:
  tokens: 30655
  tasks: 2
  commits: 5
commits: 5
plan_head_before: facb8c7553a8dcb498d77bbc3ecc6429d31876b5
plan_head_after: d5ff3eb8f775a379b6aed30c7dfa0578ed471708

tech-stack:
  added: []
  patterns:
    - snapshot before the list, one new try when the index moved on
    - one pass of the text search for the affected tests and the line

key-files:
  created:
    - src/code-map/complete.ts
    - src/code-map/checked.ts
    - src/code-map/comments.ts
    - src/code-map/complete.test.ts
    - src/code-map/__fixtures__/complete/published-cases.json
  modified:
    - src/code-map/touch.ts
    - src/code-map/ask.ts
    - src/code-map/messages.ts
    - src/host/code-map.ts
    - src/fact-store/reader.ts
    - docs/reference/mcp.md

key-decisions:
  - "The files that hold a searched name are chosen first for the 20 places of check. Files that only load from a computed path fill the rest. The chosen files are in path order."
  - "The store gives the computed loads of all files in one read. Without it, a question on gsd-core took 1.4 to 3.1 s longer."
  - "callees of the alpha back-end always has the gap local_calls_missing and is never told as the last, whole list."

requirements-completed: [MAP-19, D-15]

coverage:
  - id: D1
    description: A list of users is compared with a text search, and the files that it does not hold are told as places to examine, never as users.
    requirement: MAP-19
    verification:
      - kind: unit
        ref: "src/code-map/complete.test.ts#a computed require is told"
        status: pass
      - kind: unit
        ref: "src/code-map/complete.test.ts#a complete list has no line"
        status: pass
    human_judgment: false
  - id: D2
    description: The line is first in atlas_impact, references and callers, and a cut search or a change during the search never gives a complete list.
    requirement: D-15
    verification:
      - kind: integration
        ref: "src/code-map/complete.test.ts#a change during the search does not mix two snapshots"
        status: pass
      - kind: integration
        ref: "src/code-map/complete.test.ts#every file that changed is listed"
        status: pass
      - kind: e2e
        ref: "scripts/code-map-e2e.test.ts#atlas_impact puts the files to check first, when its users may be incomplete"
        status: pass
      - kind: e2e
        ref: "scripts/code-map-e2e.test.ts#a token budget that leaves out users makes the list one that files are missing from"
        status: pass
    human_judgment: false
  - id: D3
    description: In fixtures in the form of the eight published cases, each file that uses the name is in the list or in the line.
    requirement: MAP-19
    verification:
      - kind: integration
        ref: "node --test src/code-map/complete.test.ts (published case b1 to published case b8)"
        status: pass
    human_judgment: false
  - id: D4
    description: callees and a class whose heritage is an expression are no longer told as whole.
    verification:
      - kind: integration
        ref: "src/code-map/ask.test.ts#callees are never told as the whole list, because a call of an own name is not in it"
        status: pass
      - kind: integration
        ref: "src/code-map/ask.test.ts#without the compiler, a class whose heritage is an expression says precise_tier_missing"
        status: pass
    human_judgment: false
  - id: D5
    description: The new and changed texts that agents read.
    verification:
      - kind: unit
        ref: "node --test scripts/ste100.test.ts"
        status: pass
    human_judgment: true
    rationale: The reviewer result of each text in 06-STE100-REVIEW.md is open.

duration: 33min
completed: 2026-12-30
status: complete
---

# Phase 6 Plan 33: The completeness line Summary

**An answer with users now says first when files can be missing, why, and which files to examine by text search.**

## Performance

- **Duration:** about 33 min
- **Started:** 2026-12-30T16:11:00Z
- **Completed:** 2026-12-30T16:44:00Z
- **Tasks:** 2 of 2
- **Files modified:** 22

## Accomplishments

- `completeness()` compares a list with a whole-word text search and names what the list does not hold.
- `atlas_impact` gives `incomplete` as its first field. `references`, `callers` and `impact` of `askMap` give `complete` first.
- The fixtures for the eight published cases pass.
- `callees` and a heritage that is an expression are no longer told as whole.

## Task Commits

1. **Task 1: Compare the list with a text search** - `92526021` (test), `6dc8ed56` (feat)
2. **Task 2: Put it first in the answers, and check the published cases** - `6b9a83e3` (test), `2f23c024` (test), `d5ff3eb8` (feat)

## Time on gsd-core

Public repository https://github.com/open-gsd/gsd-core at commit `9e3f6ecab8e04929e501d6beb802b3e89abcd8d7`, in a new clone. Each of the eight published cases was asked one time through the MCP server, with the code of the base commit and with the new code. The store held 2,142 files. The load average of the machine was 10 to 16.

| Case | Before (ms) | After (ms) | Added (ms) |
|------|-------------|------------|------------|
| b1 | 4885 | 4812 | -73 |
| b2 | 2033 | 2068 | 35 |
| b3 | 3198 | 3308 | 110 |
| b4 | 774 | 1217 | 443 |
| b5 | 1368 | 1330 | -38 |
| b6 | 1436 | 1463 | 27 |
| b7 | 1099 | 1364 | 265 |
| b8 | 1720 | 2051 | 331 |

- In all eight cases, each file of the published answer was in the list or in `check`. In b3, one file was in `check` only.
- `check_total` was 253 to 266 in each case, mostly from files that load from a computed path. Thus each question on gsd-core has the reason `computed_path`, and `check` shows 20 of those files.
- A first form of the code added 1.4 to 3.1 s, two questions went past their time, and one file of b3 was not named. Deviations 2 and 3 removed this.

## How `named_in_text` and `incomplete` fit together

`named_in_text` in `tests` says that a test holds the name of a target's **file**. `check` says that a file holds a name of a **symbol** (or an export) and is in no list. One test file can be in both, with the lines of each word. In `check` it then has no `in_text_only` mark, so that the two fields do not tell of it in different words.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2] The alpha `sourceOf` also gives the exports of a file**
The plan says that src/code-map/alpha does not change. No other port gives the names that a file target exports. Commit `d5ff3eb8`.

**2. [Rule 3] One new read in the store**
The plan says that src/fact-store does not change. A read of each file for its computed imports took 1.8 s on gsd-core. `Reader.computedImports` is optional and reads one time. The merged reader of a process that follows a store does not have it, and reads each file. Commit `d5ff3eb8`.

**3. [Rule 2] Files that hold a name are chosen first for `check`**
With path order alone, the 20 places held files with computed paths, and a file that used the name was not named. Commit `d5ff3eb8`.

**4. [Rule 1] One pass of the text search**
When names are searched, the search of the affected tests reads all indexed files with the limits of the line, and the line uses the same result. On gsd-core the old limit of 16 MiB cut the test search; it now reads all test files.

**5. [Rule 2] Lacks that the dispatch named**
New gap `local_calls_missing` for `callees`. `precise_tier_missing` for a class or interface hierarchy with no compiler item. The words of the gap `capped` no longer name `code_impact`.

**6. Two older tests have another set-up**
Two cases of `src/code-map/affected-tests.test.ts` count each file read of a question. They now use a back-end that does no comparison. Their assertions did not change.

**7. Order in `touch`**
The comparison runs before the SDK uses are read. When the time of a question ends, the SDK uses are left out first.

**8. A process rule was not followed**
In Task 1, `src/code-map/types.ts` was changed with a script and the first stub of `complete.ts` with a heredoc. The dispatch asked for the edit tools. All later source changes used them.

**Total deviations:** 8. No dependency and no version changed.

## Known limits

- The search reads indexed files only. A file that the index does not hold, such as a shell script or a JSON file, is not examined, also when the answer says nothing is missing.
- A file that takes a symbol through a re-export with a new name is not found by the new name. The re-export itself holds the old name.
- A default export with no name of its own is not searched; the reason is `names_not_searched`.
- The token budget keeps the files of `check` longer than the lists of users, so a small budget shows fewer users and says `list_capped`.

## Later work

- Tell a computed path that is built only from fixed parts, so that fewer files of a large repository set `computed_path`.
- `code_refs` and `code_impact` have no completeness line. `askMap` gives it, but no MCP tool calls `askMap` yet.

## Texts for the reviewer

Each has a row in `06-STE100-REVIEW.md` with the reviewer result open: `GAPS.capped` (changed), `GAPS.local_calls_missing`, `INCOMPLETE_LINE.files`, `INCOMPLETE_LINE.no_files`, and `INCOMPLETE_WHY` for `name_found_in_text`, `computed_path`, `name_too_short`, `names_not_searched`, `more_names`, `list_capped`, `search_cut`, `files_changed` and `snapshot_moved`.

## Checks

- The verify command of Task 2 with `ste100.test.ts` and `affected-tests.test.ts`: 167 tests, 0 failures.
- `src/code-map/**/*.test.ts`: 148 tests, 0 failures.
- `typecheck`, `lint` and `schema:check`: exit 0.
- `fact-store`, `tenant`, `host`, boundaries, docs-reference and ste100 tests: 1,912 tests, 1 failure in this worktree (`linter-config.test.ts` opens `node_modules` at the root, which a worktree does not have). With a temporary link, that file passed 7 of 7.
- `npm test` was not run.

## TDD Gate Compliance

RED commits come before their feat commits: `92526021` before `6dc8ed56`, and `6b9a83e3` and `2f23c024` before `d5ff3eb8`.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

A new back-end gets the line without more work: `touch` and `askMap` compare each list with the alpha snapshot.

## Self-Check: PASSED

The five commits and the created files are present, and the coverage block has no errors.
