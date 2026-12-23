---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: 02
subsystem: testing
tags: [sdk-07, packaging, npm-pack, git-ls-files]

requires: []
provides:
  - "findSdkContent: recognises SDK content by file name, SQLite signature or JSON shape"
  - "a suite check over tracked files and one over the unpacked npm tarball"
affects: [phase-5 plans that add fixtures, data files or packaged files]

actuals:
  tokens: 3632
  tasks: 2
  commits: 3

commits: 3
plan_head_before: d87b397db1d77c4cc9b50b1e590fdf5a90a5970e
plan_head_after: 33957a9602b554fc4caf986efafb08da9d6de6bf

tech-stack:
  added: []
  patterns:
    - "A large tracked JSON file is allowed by one exact path and a reason in LARGE_JSON_ALLOWED"

key-files:
  created:
    - scripts/sdk-content.ts
    - scripts/sdk-content.test.ts
  modified:
    - scripts/package.test.ts

key-decisions:
  - "A test refuses a LARGE_JSON_ALLOWED entry that is not a tracked file above the limit, so the list cannot keep stale entries."
  - "The named list spares a file from the size limit only; a listed file that has the Node API shape is still refused."
  - "The package case also asserts that the unpacked files equal npm's own file list, so no packed file escapes the check."

requirements-completed: [SDK-07]

coverage:
  - id: D1
    description: "Tracked files hold no SDK content, and each refused kind has a refused and an accepted example"
    requirement: SDK-07
    verification:
      - kind: unit
        ref: "node --test scripts/sdk-content.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "The unpacked npm tarball holds no SDK content and only the package's declared top-level entries"
    requirement: SDK-07
    verification:
      - kind: integration
        ref: "scripts/package.test.ts#the package holds no SDK content"
        status: pass
    human_judgment: false

duration: 2min
completed: 2026-12-23
status: complete
---

# Phase 5 Plan 02: SDK content check Summary

**One detector, run by the suite over every tracked file and over the unpacked npm tarball, that fails on a TypeScript library file, an `@types` declaration, a Node API document, a database or an unlisted large JSON file**

## Performance

- **Duration:** about 2 min, measured from the first file written to the last task commit
- **Started:** 2026-12-23T21:37:22Z
- **Completed:** 2026-12-23T21:39:04Z
- **Tasks:** 2
- **Files changed:** 3

## Accomplishments

- `findSdkContent` in `scripts/sdk-content.ts` gives one of five reasons per refused file. It reads a file only when the name does not decide.
- Atlas's own wording about Node and TypeScript is accepted, including a TypeScript source that names the `stabilityText` field.
- Both checks are green on this repository and were seen red on invented content.

## Task Commits

1. **Task 1, RED: failing cases for the check** - `8c47845` (test)
2. **Task 1, GREEN: the detector and the tracked-file check** - `2fbc0b3` (feat)
3. **Task 2: the same detector over the packed tarball** - `33957a9` (test)

## RED evidence

The records under `.gsd/tdd-evidence/05-02/` are ignored and go with the worktree, so this is the durable entry.

- **Task 1:** `node --test --test-reporter=tap scripts/sdk-content.test.ts` against a stub that reported nothing. Exit 1, 9 tests, 6 failed. Classifier: `RED_EVIDENCE_OK` for "a database is refused by its signature, whatever its extension". Semantic assessment: it failed on its own assertion, two database findings expected and none returned.
- **Task 2:** the package case with a planted invented document inside the "must be empty" assertion. Exit 1, 2 tests, 1 failed. Classifier: `RED_EVIDENCE_OK` for "the package holds no SDK content". Semantic assessment: only the planted entry was reported, so every real packed file passed.
- **Tracked-file check on planted files:** an invented `lib.invented.d.ts` and an invented document were added to a throwaway git index. The check failed and named both with `typescript_lib` and `node_api_document`. The real index was not changed.

## Verification

| Command | Result |
|---------|--------|
| `node --test scripts/sdk-content.test.ts` | 9 passed |
| `node --test --test-name-pattern="pack contents\|SDK content" scripts/package.test.ts` | 2 passed |
| `npm run typecheck`, `npm run lint`, `npm run schema:check` | passed |

`npm test` was not run; the orchestrator runs it after the wave merges.

## Decisions Made

See `key-decisions` above.

## Deviations from Plan

**1. Task 1 has a RED commit and a GREEN commit, not one commit.** The plan names the single message `test(05-02): refuse SDK content in tracked files`. The TDD reference and the dispatch brief ask for RED then GREEN, so the work is `8c47845` (`test`) and `2fbc0b3` (`feat(05-02): refuse SDK content in tracked files`).

No auto-fixed issues. No file outside `files_modified` changed.

## Issues Encountered

None.

## Next Phase Readiness

For later plans of this phase:

- A committed `.json` file (any name) with a `stabilityText` key is refused, synthetic or not. So is a committed `lib.*.d.ts`, `lib.d.ts`, a declaration file under an `@types` folder, and any SQLite file. Build such examples in test code or write them into a temporary folder when the test runs.
- A new tracked `.json` above 256 KiB needs its own entry in `LARGE_JSON_ALLOWED`.
- `requirements-completed` copies the plan's field. SDK-07 is not marked complete in REQUIREMENTS.md because plan 05-44 also declares it.

Noticed, not done:

- The header rule catches a copied `@types` declaration only while it still carries the `// Type definitions for` line. A copy without it, outside an `@types` folder, is left to review, as the file header of `scripts/sdk-content.ts` says.
- The allowed spike result files hold Apple SDK symbol names and header positions as ranked ids. The agent sampled strings from one round 2 and one round 3 file and saw no declaration or documentation text; the others were not opened. Whether identifiers of this kind belong in the repository is a question for the Open GSD team.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-23*

## Self-Check: PASSED

The three task commits are ancestors of HEAD, and the created files exist.
