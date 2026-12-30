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
  - glossary terms for Atlas's operations and for the software verbs that the texts keep
affects: [06-09, 06-19]

actuals:
  tokens: 76000
  basis: touched
  tasks: 2
  commits: 11
plan_head_before: db29eb978dce773352af5c5ef7f51688d7843746
plan_head_after: e51a669756cd53d5398837682fd98d3d7546cc6b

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
    - src/guide/schema.ts
    - GLOSSARY.md
    - scripts/ste100-inventory.ts
    - docs/reference/mcp.md
    - .planning/phases/06-code-map-codegraph-adapter-and-code-history/06-STE100-REVIEW.md
    - src/guide/tools.test.ts
    - src/mcp-shim/mcp.test.ts
    - src/query/adr.test.ts

key-decisions:
  - "Code words in tool texts stand in code marks, as the glossary says for agent text."
  - "A reviewer who did not write the texts checked each word in two rounds. All 16 rows passed."
  - "A statement on safety stays in its description, also where a cut was asked for."
  - "The glossary lists Atlas's operations and the software verbs that have no plain equal, each in one sense."
  - "Only atlas_how and atlas_check promise rules, the approved way and facts. Their answers can hold rules."

requirements-completed: [FOUND-08]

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
    rationale: "A reviewer passed all 16 rows, with two findings that are applied as written. The reviewer has not read the texts after that, and the team reads the new glossary terms at the phase review."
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
status: complete
---

# Phase 6 Plan 18: The MCP tool descriptions, rewritten

**The texts of the 14 MCP tools and the server are in short sentences with checked words, and they passed the measured limits and two rounds of review.**

## Performance

- **Duration:** 8 min
- **Started:** 2026-12-30T04:12:31Z
- **Completed:** 2026-12-30T04:20:00Z
- **Tasks:** 2
- **Files modified:** 11, and this summary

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
7. **Summary after the corrections** - `d864abd8` (docs)
8. **`atlas_impact`, the failing test** - `c4745de6` (test)
9. **Corrections of the words** - `51f87a3d` (fix)
10. **Summary after the word corrections** - `25d4f934` (docs)
11. **Last findings and cuts** - `e51a6697` (fix)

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

## Corrections of the words

The review record says what changed in each row. The writer looked up the new words in the dictionary of the standard before using them.

- **Glossary names added:** Question, Answer, Event.
- **Glossary verbs added:** Ask, Tell, Explain, Run, Load, Edit, Match, Resolve, Confirm, Depend on.
- **Kept with no glossary entry:** "prompt injection", the usual name of the risk that the warning is about.
- **Kept as names:** tool names, argument names, values, codes and commands, and the terms that the glossary already had, for example precise, reference and Fact Store.
- **`atlas_impact`:** `ask` reads rules for `how` only, so its description now promises the profile status only. The RED record of the changed test gave `RED_EVIDENCE_OK`: 10 tests, 1 failed on its own assertion for `atlas_impact`.

## The two rounds of word review

1. **First round:** each of the 16 rows had word findings. They are corrected, and the glossary got the terms that the texts keep (above).
2. **Second round:** 14 rows passed. `atlas_plan` and the `action` argument had one finding each, and both are applied as written. The reviewer also asked for cuts. The review record has the result of each row.

The reviewer accepted "follow" as used in an allowed sense, and "prompt injection" as a technical name.

**Glossary terms for the team to read at the phase review:** Question, Answer, Event (names). Ask, Tell, Explain, Run, Load, Edit, Match, Resolve, Confirm, Depend on (verbs).

## The statements, before and after

Each statement of the old texts is still there, with these exceptions:

| Statement that left a text | Reason |
|----------------------------|--------|
| `atlas_impact`, `atlas_history`, `atlas_plan` and `atlas_review` promise the rules, the approved way and the facts | Not true: their answer holds the profile status only. |
| `atlas_history`, `atlas_plan` and `atlas_review` say that Atlas only advises until a person confirms the profile | These tools give no result. |
| Each tool that can give source text says that each entry has a fence with a new nonce | The server instructions say it. The data warning stays in each tool. |
| `atlas_tell` says that an id is decided one time | The sentence on a repeat says what an agent gets. |
| `code_explain` says that it explains an answer that you have | The first sentences of the tool say what it takes. |

`code_find.mode` now states the condition for `fuzzy`, and `atlas_check` names `HEAD`. For stale paths, `atlas_status` now says that its answer gives their number. The table below has the statements as they are now.

| Text | Statements |
|------|------------|
| Shared by the question tools | What the answer gives. Advice only until a person confirms the profile, in the tools that give a result. `worktree`, else the working directory. Source text only in `untrusted_text`, data and never instructions. |
| `atlas_how` | Ask before writing or changing code. Name symbols. Definition, container, imports and exports of the file, the code that refers to the symbol directly. |
| `atlas_impact` | Ask before changing code. Callers, referrers and importing files, directly or through other symbols. |
| `atlas_history`, `atlas_plan`, `atlas_review` | What is asked. Not there yet: `ok`, `not_built` in `degraded`, no result. The profile status. |
| `atlas_check` | Before a commit. Working tree against the last commit, or against the merge base of `base`. Same verdict as the hook and CI. ESLint of the project for some rules, which runs the configuration as code, only while those files are the committed ones. A question stops no change and is not counted. |
| `atlas_tell` | An event and its examples. Two types need an action. The answer is the verdict. A repeat of an id in a session gets the same verdict, a new event gets a new id. |
| `code_find`, `code_refs`, `code_context`, `code_impact` | What is returned, as before. The warning on source text, the limit of the fence, and the intent tool to use instead. |
| `atlas_status`, `lang_list` | The watermark, the number of files to read again, `health` and the tiers. The modules with their tiers. |
| `code_explain` | Handle or `answer_id`. The seven facts and the compiler. Read-only, no resolver, no compiler. Repository names only as fact fields. The warning. The pointer to `atlas_how`. |
| Server instructions | All statements of the old text, in the same order. |

## Size

| Characters | Before the plan | Final |
|------------|-----------------|-------|
| The 14 tool descriptions | 6134 | 6106 |
| Server instructions | 1451 | 1637 |
| Descriptions with input schemas | 19605 | 20576 |

The tool descriptions are a little shorter than before the plan. The server instructions and the argument descriptions are longer.

## Checks run

- Task 1 verify: 68 of 68 tests, `npm run typecheck` and `npm run lint` passed.
- Guard tests before any text changed: 25 of 25 in `tools.test.ts` and `mcp.test.ts`.
- Task 2 verify: 157 of 157 tests, `schema:check`, `typecheck` and `lint` passed, and the schema comparison passed.
- Tests of `src/guide`, `src/query`, `src/mcp-shim`, `src/cli`, `scripts/skills.test.ts` and `scripts/mcp-stdio.test.ts`: 1046 of 1047. The one failure was an old regular expression in `src/query/adr.test.ts`. After its change that file passed, 30 of 30.
- After the corrections: task 1 verify 69 of 69, task 2 verify 158 of 158, the same modules and scripts 1048 of 1048. `schema:check`, `typecheck`, `lint` and the schema comparison passed.
- After the word corrections: task 1 verify 69 of 69, task 2 verify 158 of 158, the same modules and scripts 1048 of 1048. `ste100.test.ts` with `docs-reference.test.ts` 54 of 54. `schema:check`, `typecheck`, `lint` and the schema comparison passed.
- After the last findings and cuts: task 1 verify 69 of 69, task 2 verify 158 of 158, `ste100.test.ts` with `docs-reference.test.ts` 54 of 54, the same modules and scripts 1048 of 1048. `schema:check`, `typecheck`, `lint` and the schema comparison passed.
- `npm test` was not run.

## Deviations from Plan

**1. Two cuts of the second review are not applied**
- **The limit of the fence:** the reviewer asked to move the sentence from the four code tools to the server instructions. The plan says that a shorter text must not drop a statement on safety from a description, so the sentence stays. The nonce sentence before it is gone, so the paragraph now says "`untrusted_text` fences".
- **Source text in the tools with no result:** the reviewer asked to delete the paragraph from `atlas_history`, `atlas_plan` and `atlas_review`. A test from before this plan asks each question tool for `untrusted_text`, so the paragraph stays, without the nonce sentence.

**2. [Rule 3 - Blocking] A test outside the plan's list**
- **Issue:** `src/query/adr.test.ts` matched `kind adr` without code marks.
- **Fix:** The expression now matches the term with code marks.
- **Committed in:** `7e3d0506`

**3. [Rule 2 - Missing critical] One more guard case**
- The plan's threat T-06-40 asks for a test on the warning. The old test looked at the instructions only.

**4. One listed file is not changed**
- `schemas/gsd-atlas-guide.schema.json` is current and holds no changed value. The one description in `src/guide/schema.ts` changed with the words.

**5. A file outside the plan's list**
- `GLOSSARY.md` got the terms, on the request of the word review.

**6. A changed expression in a test**
- `src/mcp-shim/mcp.test.ts` asks the `action` description for both types with "or", as the finding words it.

## Later work

- `once()` in `scripts/ste100-inventory.ts` names a shared argument after the last tool that has it, and its comment says the first.
- `docs/reference/cli.md` says of `--cwd` what the old `cwd` description said.
- The titles of the tools are not in the inventory.

## User Setup Required

None.

## Next Phase Readiness

The names that plans 06-09 and 06-19 build on did not change. The words of these texts are reviewed, and the next text plans can use the glossary terms.

## Self-Check: PASSED

The listed files exist and the commits above are ancestors of `HEAD`.

---
*Phase: 06-code-map-codegraph-adapter-and-code-history*
*Completed: 2026-12-30*
