---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 11
subsystem: api
tags: [typescript, mcp, cli, guide, parity]

requires:
  - phase: 04-resident-guide-hook-path-and-environment-profile
    provides: "Guide ask and tell served by the resident host, the Claude Code hook route and profile confirmation (04-10)"
provides:
  - "GUIDE_TOOLS and buildGuideRequest: one tool per intent plus atlas_tell, generated from src/guide/schema.ts"
  - "fourteen MCP tools; gsd-atlas ask <intent> and gsd-atlas tell --event <file | ->"
  - "parity tests: identical JSON on CLI and MCP, identical verdicts on hook, MCP and CLI"
affects: [04-12, 04-13, 04-18, 04-20, 04-21]

status: complete
actuals:
  tokens: 14869
  tasks: 3
  commits: 7
commits: 7
plan_head_before: 183561489aa38f1adf044390110e88c7dd621c1d
plan_head_after: fe4d94e286dcbf455bd57d1050d943faec6fc406

tech-stack:
  added: []
  patterns:
    - "Guide tools are one table generated from the zod schemas, registered by the MCP shim and the CLI from the same entries"

key-files:
  created:
    - src/guide/tools.ts
    - src/guide/tools.test.ts
    - scripts/verdict-parity.test.ts
  modified:
    - src/mcp-shim/server.ts
    - src/cli/tool-commands.ts
    - src/cli/index.ts
    - src/host-client/index.ts
    - src/query/tools.ts
    - scripts/parity.test.ts
    - scripts/probes/patch-server.ts
    - docs/reference/mcp.md
    - docs/reference/cli.md

key-decisions:
  - "The alpha tools stay as aliases (research Open Question 1, Q1 = aliases, recorded in 04-19); the code_* descriptions end by pointing to the intent tools"
  - "atlas_tell is annotated as not read-only, not destructive and idempotent; every other tool stays read-only"
  - "gsd-atlas tell reads at most the host's request size and never repeats the text it read"

requirements-completed: [GUIDE-01, GUIDE-11, FOUND-04]

coverage:
  - id: D1
    description: "tools/list has one tool per intent plus atlas_tell, with input schemas generated from the Guide schema"
    requirement: GUIDE-01
    verification:
      - kind: unit
        ref: "src/guide/tools.test.ts"
        status: pass
      - kind: integration
        ref: "scripts/mcp-stdio.test.ts, scripts/package.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "gsd-atlas ask prints the same JSON as the MCP tool for all six intents; tell gives the same verdict on both"
    requirement: FOUND-04
    verification:
      - kind: integration
        ref: "scripts/parity.test.ts#CLI and MCP parity on the Guide"
        status: pass
    human_judgment: false
  - id: D3
    description: "One event gets one verdict on hook, MCP and CLI, with an unconfirmed and with a confirmed profile, and no enforcement mode is read in src"
    requirement: GUIDE-11
    verification:
      - kind: integration
        ref: "scripts/verdict-parity.test.ts#same event, same verdict on hook, MCP and CLI"
        status: pass
      - kind: unit
        ref: "scripts/verdict-parity.test.ts#no enforcement mode is read anywhere"
        status: pass
    human_judgment: false

duration: 20min
completed: 2026-12-23
---

# Phase 4 Plan 11: Guide intent tools, ask and tell on MCP and the CLI Summary

**Six intent tools and `atlas_tell` generated from the Guide schema, the matching `gsd-atlas ask` and `gsd-atlas tell` commands, and tests that hold hook, MCP and CLI to one answer.**

## Performance

- **Duration:** 20 min
- **Tasks:** 3 of 3
- **Commits:** 7
- **Files changed:** 20

## Task Commits

1. **Task 1: tracer, atlas_how and ask how** - `9917c6e` (test), `6ad3f4f` (feat)
2. **Task 2: all intents, tell, alias pointers, server instructions** - `e36bb0c` (test), `37eab7e` (feat)
3. **Task 3: verdict parity** - `d699eff` (test)
4. **Fixes found by the full suite** - `73244e8` (tool list of the installed bin), `fe4d94e` (probe patch anchors)

## Skill names

Every MCP tool and CLI command named in `skills/` now exists, apart from `gsd-atlas profile confirm`, which plan 04-18 adds.

## TDD Gate Compliance

- Tasks 1 and 2 each have a failing-test commit before the implementation commit, and `check tdd-red-evidence` returned `RED_EVIDENCE_OK` for both.
- Task 3 has no RED step. It adds only tests, and both passed on the first run because tasks 1 and 2 and plan 04-10 already give the behaviour. To show the parity case can fail, `src/guide/tell.ts` was changed for one run so the `cli` surface got an extra degraded code; the case failed with "the CLI and the hook differ" and the file was restored.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Tool counts of seven in three tests**
- **Found during:** Task 1, and the full suite in Task 3
- **Fix:** the expected lists in `src/mcp-shim/mcp.test.ts`, `scripts/mcp-stdio.test.ts` and `scripts/package.test.ts` name the fourteen tools; all but `atlas_tell` are still asserted read-only.
- **Commits:** `6ad3f4f`, `73244e8`

**2. [Rule 3 - Blocking] User docs**
- **Found during:** Task 1 (`scripts/docs-reference.test.ts` failed on the new command and flags)
- **Fix:** rows and sections in `docs/reference/mcp.md`, `docs/reference/cli.md`, `docs/reference/alpha-limitations.md` and `docs/how-to/register-the-mcp-server.md`.
- **Commits:** `6ad3f4f`, `37eab7e`

**3. [Rule 3 - Blocking] `src/cli/index.ts`, not in the plan's file list**
- **Found during:** Task 2
- **Fix:** it reads the `tell` event from a file or standard input, bounded by `MAX_BODY_BYTES`, now re-exported through `src/host-client/index.ts`.
- **Commit:** `37eab7e`

**4. [Rule 1 - Bug] The probe patch lost two anchors**
- **Found during:** Task 3 (full suite)
- **Issue:** `scripts/probes/patch-server.ts` patches the built server by its text, and the new registration loop removed two of the texts it looks for.
- **Fix:** the anchors and the test's sample source follow the new code. The real-build case now applies all four patches.
- **Commit:** `fe4d94e`

**Total deviations:** 4 auto-fixed (1 bug, 3 blocking). No dependency was added.

## Verification

- `npm test`, three runs:
  - run 1: 1 failure, `installed tarball runs the bins` (expected seven tools), fixed in `73244e8`
  - run 2: 1 failure, `writes a patched copy of the build that still has the real bin next to it`, fixed in `fe4d94e`
  - run 3: 5348 tests, 5345 passed, 0 failed, 3 skipped
- `npm run lint`, `npm run typecheck`, `npm run schema:check`: exit 0
- No resident host started from this worktree was left running.

## Behaviour to know about

- `--path` is now repeatable. Commands other than `ask` still use the last one.
- Guide `not_built` answers and verdicts carry no `answer_id`, because the host stamps only the alpha tools' answers. The reference page says so.

## Threat Flags

| Flag | File | Description |
|------|------|-------------|
| threat_flag: file-read | src/cli/index.ts | `tell --event <file>` reads a file the caller names. The read is size-bounded and the file's text is not echoed; a schema error can name an unrecognized key. |

## Known Stubs

None added by this plan.

## Issues Encountered

- `scripts/probes/patch-server.test.ts` skips its real-build case when `dist/` is absent, so a run on a clean checkout may not exercise it.

## Next Phase Readiness

- Plan 04-18 adds `gsd-atlas profile` and `gsd-atlas profile confirm`, which the skill already names.

## Self-Check: PASSED
