---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 42
subsystem: docs
tags: [parity, atlas_impact, atlas_history, reference, adr-34]

requires:
  - phase: 06-code-map-codegraph-adapter-and-code-history (plans 28 to 41)
    provides: the answers of atlas_impact and atlas_history
provides:
  - parity cases for the full atlas_impact answer and for each history question
  - pages for atlas_impact and atlas_history, with checks that fail when a field or gap code is not on the MCP page
  - an amendment to ADR 34
affects: [the block that adds codegraph, the milestone with co-change]

actuals:
  tokens: 19400
  tasks: 3
  commits: 5

tech-stack:
  added: []
  patterns:
    - "A docs test renders an answer from values that have each field, and takes gap codes from the message tables of the code"

key-files:
  created:
    - docs/how-to/see-when-code-changed.md
  modified:
    - docs/reference/mcp.md
    - docs/reference/cli.md
    - docs/reference/alpha-limitations.md
    - docs/how-to/ask-the-guide-before-a-change.md
    - docs/adr/34-code-map-routing.md
    - README.md
    - CHANGELOG.md
    - scripts/parity.test.ts
    - scripts/docs-reference.test.ts
    - src/guide/tools.ts
    - src/mcp-shim/server.ts
    - src/host/code-map.ts

key-decisions:
  - "The amendment of ADR 34 is headed 2026-12-30: the record already had an amendment headed 2026-12-29 on another subject"
  - "The gap codes that only questions by kind or a depth can give are on the MCP page in a table of their own, which says that atlas_impact does not give them"
  - "src/host/code-map.ts changed only to export three renderers for the docs test"

requirements-completed: [MAP-01, MAP-02, HIST-01, HIST-02, HIST-03]

coverage:
  - id: D1
    description: "CLI and MCP give the same answer for touch, history of a file and a symbol, since, rule, cursor, the environment profile and a gap-only answer; there are fourteen tools"
    requirement: "HIST-01"
    verification:
      - kind: integration
        ref: "scripts/parity.test.ts#CLI and MCP parity on touch and history"
        status: pass
    human_judgment: false
  - id: D2
    description: "The MCP page names every field and gap code of an atlas_impact and an atlas_history answer"
    requirement: "MAP-01"
    verification:
      - kind: unit
        ref: "scripts/docs-reference.test.ts#the MCP reference names every field and every gap code of an atlas_impact answer"
        status: pass
      - kind: unit
        ref: "scripts/docs-reference.test.ts#the MCP reference names every field and every gap code of an atlas_history answer"
        status: pass
    human_judgment: false
  - id: D3
    description: "How-to pages, limits page, CLI page, README and changelog say what touch and history give and where they stop"
    requirement: "MAP-02"
    verification:
      - kind: unit
        ref: "node --test scripts/docs-reference.test.ts scripts/ci-scope.test.ts"
        status: pass
    human_judgment: true
    rationale: "The tests check links, flags and names, not that each sentence is true"
  - id: D4
    description: "The description of atlas_history and the server instructions name rules"
    requirement: "HIST-03"
    verification:
      - kind: unit
        ref: "node --test scripts/ste100.test.ts src/guide/**/*.test.ts src/mcp-shim/**/*.test.ts"
        status: pass
    human_judgment: true
    rationale: "The reviewer result of the new rows in 06-STE100-REVIEW.md is open"
  - id: D5
    description: "ADR 34 has a dated amendment on the order of an answer, the line at the top, pending content, freshness, history and co-change"
    verification: []
    human_judgment: true
    rationale: "The ADR is an open proposal of the Open GSD team, and no test reads the sense of the amendment"

duration: 16min
completed: 2026-12-30
status: complete
plan_head_before: e9ca3bc3cf0160f6d0fd879acf6a1ddeefae842b
plan_head_after: 721821f015d1652053489e8216a426338ce67b5c
---

# Phase 6 Plan 42: equal surfaces, pages and the amendment to ADR 34 Summary

**The command line and the MCP server are compared on every touch and history question, the pages give every field and gap code of both answers, and ADR 34 records what the Code Map answers.**

## Performance

- **Duration:** about 16 min
- **Started:** 2026-12-30T20:40:51Z
- **Tasks:** 3 of 3
- `actuals.tokens` counts the diff only (chars/4), so the frontmatter has no `basis` line.

## Task Commits

1. **Task 1: parity of both surfaces** - `c4f995a0` (test)
2. **Task 2: the pages** - `710c14d9` (test, RED), `72e5fe92` (feat: MCP page and the tool texts), `a378b031` (docs: the other pages)
3. **Task 3: ADR 34** - `721821f0` (docs)

## Checks as run

| When | Command | Result |
|------|---------|--------|
| task 1 | `node --test scripts/parity.test.ts scripts/code-map-e2e.test.ts scripts/timeline-e2e.test.ts` | 51 pass, 0 fail, 0 todo |
| task 1 | `npm run typecheck`, `npm run lint` | pass |
| task 2 | `node --test scripts/docs-reference.test.ts scripts/ci-scope.test.ts` | first run 72 pass, 1 fail (README over 70 lines), then 73 pass |
| task 3 | `npm run lint`, `npm run typecheck`, `npm run schema:check` | pass, pass, current |
| end | parity, code-map-e2e, timeline-e2e, docs-reference, ci-scope, ste100, adr, skills, `src/guide`, `src/mcp-shim`, `src/host/guide.test.ts` | 548 pass, 0 fail, 0 skipped |
| end | `node --test scripts/mcp-stdio.test.ts` | 20 pass, 0 fail |

`npm test` of the verify command of task 3 was not run. The dispatch leaves the full suite to the orchestrator, after the merge.

## TDD Gate Compliance

- Task 1: the new parity cases passed at the first run, because plans 38 to 40 had built what they compare. There is no RED run and no `feat` commit. A trial change of one argument made the history case fail, and the committed file was then restored.
- Task 2: `710c14d9` failed on the two new cases (`check tdd-red-evidence`: RED_EVIDENCE_OK), and `72e5fe92` made them pass.

## Deviations from Plan

**1. [Rule 2] `rule` was missing from texts that agents read.** The input table of the MCP page, the description of `atlas_history` and the server instructions now name it (`72e5fe92`).

**2. [Rule 2] Files beyond the list of the plan.** `src/guide/tools.ts`, `src/mcp-shim/server.ts` and `06-STE100-REVIEW.md`. `scripts/code-map-e2e.test.ts` needed no change: it had no `todo` case left.

**3. The date of the amendment.** The heading is `Amendment 2026-12-30`, not `2026-12-29`. The acceptance check of task 3 looks for `COCH-01`, which is there. The `contains: "Amendment 2026-12-29"` line of the plan was already true of the record before this plan.

**4. A sentence that was removed.** The MCP page said "With `depth` 0 no users are asked for". No argument of `atlas_impact` sets a depth.

## Texts for the reviewer

In `06-STE100-REVIEW.md`, "Results of plan 06-42", each with the result `open`: the server instruction on `atlas_history`, three sentences of its description, the new sections of `docs/reference/mcp.md`, the changes of `cli.md` and the new bullets of `alpha-limitations.md`.

## For later plans

- The pages say that a history follows a move and not a copy. That is true only with the fix of `src/source-tree/timeline.ts` that ran beside this plan.
- `skills/gsd-atlas/SKILL.md` gives `atlas_history` for a file or a symbol only; it names neither `since` nor `rule`.
- `code_find`, `code_refs`, `code_context` and `code_impact` show old facts of an indexed file that grew too large or no longer parses, with no mark. The limits page says so.
- `depth_zero`, `depth_reduced`, `needs_symbol`, `precise_tier_missing`, `local_calls_missing`, `bad_cursor` and `list_changed` of the Code Map's gaps reach no tool.

## Known Stubs

None.

## Self-Check: PASSED

The created file exists, the five commits are ancestors of HEAD, and the coverage block has no errors.
