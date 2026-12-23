---
phase: quick-261223-g1j
plan: 01
status: complete
subsystem: guide, cli, docs
key-files:
  modified:
    - src/guide/schema.ts
    - src/guide/context.ts
    - src/guide/context.test.ts
    - src/guide/tell.ts
    - src/guide/index.ts
    - src/host/guide.ts
    - src/host/guide.test.ts
    - src/cli/init.ts
    - src/cli/init-targets.ts
    - src/cli/init-xcode.test.ts
    - docs/reference/cli.md
    - docs/reference/alpha-limitations.md
    - docs/how-to/register-the-mcp-server.md
key-decisions:
  - "BUILT_INTENTS in src/guide/schema.ts is the one list of built intents; the session context is written from it and the Host's back-ends are typed by it."
completed: 2026-12-23
actuals:
  tokens: 3400
  tasks: 3
  commits: 4
commits: 4
plan_head_before: 1bd42053ae7c9ddbbfc11b225bb169493b881853
plan_head_after: 58b5ccaa9ffe131ade874cadfa8053ffe55abec4
---

# Quick 261223-g1j: Three texts from the Phase 4 human checks Summary

The session context now names the four Guide tools that are not built, the Xcode MCP registration is no longer called
untested, and the CLI reference says when a failed hook call shows a notice.

## Commits

| Task | Commit | Subject |
| --- | --- | --- |
| 1 (RED) | 33de1bf | test: add failing tests for the tools that are not built yet |
| 1 (GREEN) | 82c2538 | fix: say which Guide tools are not built yet in the session context |
| 2 | 41c3d3d | docs: stop calling the Xcode registration untested |
| 3 | 58b5cca | docs: say what a person sees when a hook call fails |

## The new session context lines

```
Atlas tools: atlas_how, atlas_impact
Not built yet: atlas_history, atlas_check, atlas_plan, atlas_review
```

The second line is left out when nothing is unbuilt.

## How the split stays in step with the answers

- `tell` writes both lines from `BUILT_INTENTS`.
- The Host's back-end record is typed `Record<BuiltIntent, AskBackend>`, so a back-end added without the list, or a
  list entry without a back-end, does not typecheck.
- A test in `src/host/guide.test.ts` asks all six intents of the real Host and compares the context lines with which
  replies carry `not_built`.

## TDD evidence

- RED, `src/guide/context.test.ts`, "the context states the profile, the open work and the tool names":
  `RED_EVIDENCE_OK`. It failed on the planned assertion: no "Not built yet" line was rendered.
- RED, `src/host/guide.test.ts`, "the session context calls a tool not built exactly when the Host answers its question
  with not_built": `RED_EVIDENCE_OK`. It failed on the planned assertion: all six tools were on the usable line.
- GREEN: 82c2538. No refactor commit.

## Verification

| Command | Result |
| --- | --- |
| `node --test "src/guide/**/*.test.ts" "src/hook-adapters/**/*.test.ts" "src/host/**/*.test.ts"` | 404 pass, 0 fail |
| `node --test "src/cli/**/*.test.ts" scripts/docs-reference.test.ts` | 432 pass, 0 fail |
| `node --test scripts/docs-reference.test.ts` (after Task 3) | 28 pass, 0 fail |
| `npm run lint`, `npm run typecheck`, `npm run schema:check` | pass |
| `npm test` | not run; the orchestrator runs it after the merge |

## Deviations from Plan

**1. [Rule 3] Files outside the plan's list, for the single source.** `src/guide/index.ts` exports `BuiltIntent`,
`src/host/guide.ts` types its back-end record with it, and `src/host/guide.test.ts` holds the drift test. Commits
33de1bf and 82c2538.

**2. [Rule 1] Task 3 wording differs where the plan's premise did not hold.**

- A `malformed` hook call is answered with status 200 and an empty body, which Claude Code treats as success, so no
  notice is shown. The page says so.
- A refused call is counted and not recorded as an outage, so the next session context does not tell the agent of it.
  The page says that Atlas tells the agent at the next session start or compaction only for a host that was not running.
- "Nothing shows an outage until a host runs" now reads "Atlas shows no outage until a host runs", because Claude Code
  shows its own notice. Commit 58b5cca.

## Left alone, worth doing

- `src/mcp-shim/server.ts` and `src/guide/tools.ts` also state which tools are not built, by hand and not from
  `BUILT_INTENTS`.
- A comment in `src/bin/gsd-atlas-host.ts` (above `hookRefusals`) still says an agent host treats a refused hook call as
  nothing.

## Self-Check: PASSED

The four commits are ancestors of HEAD, the listed files exist, and no commit deletes a file.
