---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 18
subsystem: api
tags: [mcp, tool-descriptions, ste100, agent-text]

requires:
  - phase: 06-code-map-codegraph-adapter-and-code-history
    provides: "plan 06-17: the checker, the inventory with its pending list and the review record"
provides:
  - rewritten texts of the 14 MCP tools, their described arguments, the server instructions and the failure text
  - guard tests for tool names, argument names, intents, event kinds, actions, verdict words and the data warning
affects: [06-09, 06-19]

actuals:
  tokens: 56000
  basis: touched
  tasks: 2
  commits: 6
plan_head_before: db29eb978dce773352af5c5ef7f51688d7843746
plan_head_after: 0c5027f7d6721afddc739fb06f35012f104b0e19

tech-stack:
  added: []
  patterns:
    - "A tool description is a list of paragraphs, one on each line, and code words stand in code marks"

key-files:
  created: []
  modified:
    - src/guide/tools.ts
    - src/query/tools.ts
    - src/mcp-shim/server.ts
    - scripts/ste100-inventory.ts
    - docs/reference/mcp.md
    - .planning/phases/06-code-map-codegraph-adapter-and-code-history/06-STE100-REVIEW.md
    - src/guide/tools.test.ts
    - src/mcp-shim/mcp.test.ts
    - src/query/adr.test.ts

key-decisions:
  - "Code words in tool texts stand in code marks, as the glossary says for agent text."
  - "No reviewer result is filled in by the writer of the texts. The words of all 16 rows stay open."
  - "A question tool without a back-end says that its answer names the profile status only."

requirements-completed: []

coverage:
  - id: D1
    description: "Every MCP tool description, argument description, the server instructions and the failure text pass the measured limits"
    requirement: "FOUND-08"
    verification:
      - kind: unit
        ref: "scripts/ste100.test.ts (node --test, with the pending entries of these texts removed)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The same texts pass a review by a reader who did not write them"
    requirement: "FOUND-08"
    verification: []
    human_judgment: true
    rationale: "In part. A reviewer checked each point but the choice of words, and has not seen the corrected texts. The words are open."
  - id: D3
    description: "No tool name, argument name, intent, event kind, action or verdict word changed"
    requirement: "FOUND-08"
    verification:
      - kind: unit
        ref: "src/mcp-shim/mcp.test.ts#tool and argument names are the written list"
        status: pass
      - kind: unit
        ref: "src/guide/tools.test.ts#intents, event kinds, actions and verdict words are the written list"
        status: pass
    human_judgment: false
  - id: D4
    description: "Each description of a tool that returns repository text still says that it is data and no instruction"
    requirement: "FOUND-08"
    verification:
      - kind: unit
        ref: "src/mcp-shim/mcp.test.ts#each description of a tool that returns repository text says it is data and no instruction (T-06-40)"
        status: pass
    human_judgment: false
  - id: D5
    description: "The MCP reference page repeats the new texts"
    requirement: "FOUND-08"
    verification:
      - kind: other
        ref: "node --test scripts/docs-reference.test.ts"
        status: pass
    human_judgment: true
    rationale: "The test does not compare the description sentences of the page with the code."

duration: 8min
completed: 2026-12-30
status: blocked
---

# Phase 6 Plan 18: The MCP tool descriptions, rewritten

**The texts of the 14 MCP tools and the server are in short sentences, pass the measured limits and have the corrections of a review. The review of word choice is still open, so the plan is not complete.**

## What is left

Task 2, step 4, the choice of words. A reviewer checked each other point of the checklist for the 16 rows of `06-STE100-REVIEW.md`. The copy of the standard was not at its place, so no word was checked. A reader with a copy checks the words of the corrected texts. Then the rows get their result and this summary can say `status: complete`.

## Performance

- **Duration:** 8 min
- **Started:** 2026-12-30T04:12:31Z
- **Completed:** 2026-12-30T04:20:00Z
- **Tasks:** 2 run, one step of task 2 open
- **Files modified:** 9, and this summary

## Accomplishments

- The seven Guide tools, the seven lookups, their described arguments, the server instructions and the failure text are rewritten.
- 16 texts left the pending list: 9 in task 1 and 7 in task 2.
- Guard tests hold the names and the warning on repository text.
- `docs/reference/mcp.md` repeats the new texts.

## Task Commits

1. **Task 1: the guard** - `51e8e244` (test)
2. **Task 1: the Guide's tools and the server** - `b0671586` (docs)
3. **Task 2: the lookups** - `7e3d0506` (docs)
4. **Summary** - `64ae8afd` (docs)
5. **Correction, the failing test** - `4f2ad8dc` (test)
6. **Corrections after the review** - `0c5027f7` (fix)

## Corrections after the review

Each finding was checked in the code before the change. All ten were right.

| Text | Correction |
|------|------------|
| `atlas_check` | The comparison with `base` names `HEAD`, as `sidesOf` in `src/host/check.ts` does it. The sentence on a question is in the active voice. |
| `code_find.mode` | `auto` uses `fuzzy` only for a name of 3 or more characters. |
| `atlas_history`, `atlas_plan`, `atlas_review` | No promise of rules, the approved way or facts. A new test holds this. |
| Titles of `atlas_check` and `atlas_history` | "Ask to check a change" and "Ask about code history". The reference page has them too. |
| Unbuilt tools and server instructions | "Atlas does not have this tool yet", in place of "not built yet". |
| `code_find` and server instructions | "the definition of a symbol". |
| `code_explain` | "if the store has a precise edge". |
| `atlas_tell` | The examples of an event are one sentence. |

The RED record of the new test gave `RED_EVIDENCE_OK`: 10 tests, 1 failed on its own assertion for `atlas_history`.

## The statements, before and after

Each statement of the old texts is still there, with one exception. `atlas_history`, `atlas_plan` and `atlas_review` no longer say that their answer names the rules, the approved way and the facts. Their answer holds the profile status only. `code_find.mode` now states the condition for `fuzzy`, and `atlas_check` names `HEAD`.

| Text | Statements |
|------|------------|
| Shared by the question tools | What the answer names. Advice only until a person confirms the profile. `worktree`, else the working directory. Source text only in `untrusted_text`, with a new nonce for each answer, data and never instructions. |
| `atlas_how` | Ask before writing or changing code. Name symbols. Definition, container, imports and exports of the file, direct references. |
| `atlas_impact` | Ask before changing code. Callers, referrers and importing files, directly or indirectly. |
| `atlas_history`, `atlas_plan`, `atlas_review` | What is asked. Not there yet: `ok`, `not_built` in `degraded`, no result. The profile status. |
| `atlas_check` | Before a commit. Working tree against the last commit, or against the merge base of `base`. Same verdict as the hook and CI. ESLint of the project for some rules, which runs the configuration as code, only while those files are the committed ones. Blocks nothing, not counted. |
| `atlas_tell` | An event and its examples. Two kinds need an action. The reply is the verdict. An id is decided once in a session, a repeat gets the first verdict, a new event needs a new id. |
| `code_find`, `code_refs`, `code_context`, `code_impact` | What is returned, as before. The warning on source text, the limit of the fence, and the intent tool to use instead. |
| `atlas_status`, `lang_list` | The four status facts. The modules with their tiers. |
| `code_explain` | Handle or `answer_id`. The seven facts and the compiler. Read-only, no resolver, no compiler. Repository names only as fact fields. The warning. Explains an answer already given, else `atlas_how`. |
| Server instructions | All statements of the old text, in the same order. |

## Size

The sentences are shorter, but the texts in total are longer. An agent reads more at each start than before.

| Characters | Before | After |
|------------|--------|-------|
| The 14 tool descriptions | 6134 | 6894 |
| Server instructions | 1451 | 1563 |
| Descriptions with input schemas | 19605 | 21260 |

## Checks run

- Task 1 verify: 68 of 68 tests, `npm run typecheck` and `npm run lint` passed.
- Guard tests before any text changed: 25 of 25 in `tools.test.ts` and `mcp.test.ts`.
- Task 2 verify: 157 of 157 tests, `schema:check`, `typecheck` and `lint` passed, and the schema comparison passed.
- Tests of `src/guide`, `src/query`, `src/mcp-shim`, `src/cli`, `scripts/skills.test.ts` and `scripts/mcp-stdio.test.ts`: 1046 of 1047. The one failure was an old regular expression in `src/query/adr.test.ts`. After its change that file passed, 30 of 30.
- After the corrections: task 1 verify 69 of 69, task 2 verify 158 of 158, the same modules and scripts 1048 of 1048. `schema:check`, `typecheck`, `lint` and the schema comparison passed.
- `npm test` was not run.

## Deviations from Plan

**1. Review done in part (task 2, step 4)**
- **Issue:** The step needs a reviewer who did not write the texts, with a copy of the standard. This executor cannot start a fresh agent, and the copy was not at its place for the reviewer.
- **Result:** Each row says what was checked and that the words are open. The second acceptance criterion of task 2 is not met.

**2. [Rule 3 - Blocking] A test outside the plan's list**
- **Issue:** `src/query/adr.test.ts` matched `kind adr` without code marks.
- **Fix:** The expression now matches the term with code marks.
- **Committed in:** `7e3d0506`

**3. [Rule 2 - Missing critical] One more guard case**
- The plan's threat T-06-40 asks for a test on the warning. The old test looked at the instructions only.

**4. Two listed files are not changed**
- The one description in `src/guide/schema.ts` passed and stays. `schemas/gsd-atlas-guide.schema.json` is current and holds no changed value.

## Later work

- `atlas_impact` has a back-end, but `ask` in `src/guide/ask.ts` reads rules for `atlas_how` only. The description of `atlas_impact` still ends with the sentence that promises rules, the approved way and facts, and its answer holds none. The review did not name it, so it is not changed.
- `once()` in `scripts/ste100-inventory.ts` names a shared argument after the last tool that has it, and its comment says the first.
- `docs/reference/cli.md` says of `--cwd` what the old `cwd` description said.
- The titles of the tools are not in the inventory.

## User Setup Required

None.

## Next Phase Readiness

The names that plans 06-09 and 06-19 build on did not change. The word review can still change sentences.

## Self-Check: PASSED

The listed files exist and the commits above are ancestors of `HEAD`. The check covers what is claimed here. It does not cover the open review.

---
*Phase: 06-code-map-codegraph-adapter-and-code-history*
*Completed: not complete, review open*
