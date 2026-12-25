---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: 15
subsystem: api
tags: [apply-patch, codex, edits, hook-adapters, host]

requires:
  - phase: 05
    provides: "plan 05-04: `changes`, `fileChangeSchema` and `FileChangeInput` in the event schema"
provides:
  - "`parsePatch(text)` and `PATCH_MAX_BYTES` in src/hook-adapters/patch.ts"
  - "`applyChange(current, change)` and `AppliedChange` in src/host/changes.ts"
affects: [05-19 judging the resulting file, 05-34 Codex adapter]

actuals:
  tokens: 9383
  tasks: 2
  commits: 4

tech-stack:
  added: []
  patterns:
    - "Work on untrusted texts has a counted limit, and a change over it is left unjudged"

key-files:
  created:
    - src/hook-adapters/patch.ts
    - src/hook-adapters/patch.test.ts
    - src/host/changes.ts
    - src/host/changes.test.ts
  modified: []

key-decisions:
  - "The patch reader and the hunk matcher follow the source of Codex tag rust-v0.180.0, read for this plan and not copied into the repository"
  - "A patch that only moves a file, and a patch with two changes of one file, are refused, as Codex refuses them"
  - "A patch part marked as the end of the file matches only there, as Codex's code does"
  - "Text edits in a file with Windows line endings are matched and written with those endings"
  - "A change that would take too much work or grow by more than 16 MiB characters is `not_applicable`, so it is not judged"

requirements-completed: [INTG-01, GUIDE-05]

coverage:
  - id: D1
    description: "A Codex patch becomes a list of described file changes, and a text Codex would refuse becomes none"
    requirement: INTG-01
    verification:
      - kind: unit
        ref: "node --test src/hook-adapters/patch.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "The file an edit, a multi-edit, a patch part, a write, a delete or a move would leave behind is worked out from the current text"
    requirement: GUIDE-05
    verification:
      - kind: unit
        ref: "node --test src/host/changes.test.ts"
        status: pass
    human_judgment: false

duration: 4min
completed: 2026-12-23
status: complete
commits: 4
plan_head_before: 73ce2bddb669f17fc3423976e0e2790d36a5ba90
plan_head_after: acf4ca29d2fd6e91458a5b25c98ded242981dbaf
---

# Phase 5 Plan 15: Edits and patches as whole files Summary

**A Codex `apply_patch` text is read into one described change per file, and a described change applied to the current text gives the file it would leave behind.**

## Performance

- **Duration:** about 4 min from the recorded start, which was taken after the setup reading
- **Started:** 2026-12-23T21:56:56Z
- **Completed:** 2026-12-23T22:00:26Z
- **Tasks:** 2
- **Files modified:** 4 (all new)

## Accomplishments

- `parsePatch` takes the leniency Codex has: white space around markers, a heredoc wrapper, an environment id line and Windows line endings.
- `applyChange` matches patch parts in Codex's four passes, keeps the file's own text and line endings for lines a part leaves alone, and never throws.

Nothing calls either function yet. Plan 05-19 judges the resulting file and plan 05-34 adds the Codex adapter. INTG-01 and GUIDE-05 stay open, so REQUIREMENTS.md is unchanged.

## Task Commits

1. **Task 1: read an apply_patch text**
   - `844094e` (test, RED)
   - `100f1d4` (feat, GREEN)
2. **Task 2: apply a described change to the current text**
   - `679e2f2` (test, RED)
   - `acf4ca2` (feat, GREEN)

## TDD Gate Compliance

Both tasks have a `test` commit before their `feat` commit. No refactor commit was needed. Each RED commit holds a stub that refuses everything, so the tests fail on assertions.

- **RED, Task 1:** `RED_EVIDENCE_OK` for "a patch over three files keeps its order" (17 tests, 12 failing). The target ran and failed on the assertion that the text is a patch.
- **RED, Task 2:** the report of the whole file (24 tests, 22 failing) was rejected as `invalid_record` ("Non-TAP data in report"). The target was run again alone with `--test-name-pattern`, and that record returned `RED_EVIDENCE_OK` for "edits apply in order" (1 test, 1 failing). It failed on its deep-equal assertion: the stub answered `not_applicable` where the edited text was expected.

## Verification

- `node --test src/host/changes.test.ts src/hook-adapters/patch.test.ts`: 41 of 41 pass.
- `node --test "src/hook-adapters/**/*.test.ts" "src/host/**/*.test.ts" src/lint/boundaries.test.ts`: 494 of 494 pass.
- `npm run typecheck`, `npm run lint`: pass.
- The full suite was not run; the orchestrator runs it after the wave is merged.

## Decisions Made

See `key-decisions` above.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] A move with no part is refused by the reader**
- **Found during:** Task 1
- **Issue:** One behaviour line of the plan implies that a move without hunks is read. Codex rust-v0.180.0 refuses such a patch, and the plan requires that a patch Codex refuses is not judged.
- **Fix:** `parsePatch` returns `ok: false`. `applyChange` still applies a move without hunks, for other hosts that move a file.
- **Committed in:** `100f1d4`

**2. [Rule 2 - Missing critical] Two changes of one file are refused**
- **Found during:** Task 1
- **Issue:** Codex refuses a patch that names one source file twice. Reading it would judge a change that is never made.
- **Fix:** Paths are compared after `path.posix.normalize`.
- **Committed in:** `100f1d4`

**3. [Rule 1 - Bug] `at_end` has no second search**
- **Found during:** Task 2
- **Issue:** The plan says a part marked as the end of the file matches at the end first. Codex's code searches only there, although its comment speaks of a fallback.
- **Fix:** The code follows Codex.
- **Committed in:** `acf4ca2`

**4. [Rule 2 - Missing critical] Limits on the apply work**
- **Found during:** Task 2
- **Issue:** T-05-32 covers slow matching. Texts built to double a file over and over would also exhaust memory or throw.
- **Fix:** Limits on line comparisons (10 million), characters searched by edits (256 Mi) and growth (16 Mi characters).
- **Committed in:** `acf4ca2`

---

**Total deviations:** 4 auto-fixed (2 bugs, 2 missing critical)
**Impact on plan:** No file outside `files_modified` changed.

## Issues Encountered

The user's source-read guard refused a Bash command that ran `cat` on the new source files to count characters, and then its retry. The files were looked up with `codegraph node`, as the guard directs, and the count was taken from the diff.

## Notes for later plans

- **05-34, shell heredocs:** `parsePatch` takes the patch itself, or the patch inside a bare `<<EOF` wrapper. It does not take a shell line such as `apply_patch <<'EOF'` or `cd dir && apply_patch <<'EOF'`. The adapter has to cut the patch out of the command, and take the `cd` into account.
- **05-34, paths:** paths come as the patch writes them, relative or absolute, and are not confined to the worktree. One file named once relatively and once absolutely is not caught as a double.
- **05-19, results:** a `move` gives `path` (new) and `moved_from` (old). An edit, delete or move of a missing file is `not_applicable`.
- **05-19, Claude Code edits:** the event schema refuses an empty `old_text`, so an `Edit` that creates a file has to be sent as a write. When Claude Code deletes text it may also remove the line ending after it; `applyChange` removes only the old text.
- A byte order mark is part of the first line for a patch part, as in Codex, so a part that changes line 1 without it does not match. Text edits are not affected.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

Both functions are ready for plans 05-19 and 05-34.

## Self-Check: PASSED

The four files exist and the four commits are ancestors of HEAD.
