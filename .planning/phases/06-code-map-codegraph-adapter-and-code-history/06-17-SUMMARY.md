---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 17
subsystem: testing
tags: [ste100, agent-text, inventory, node-test]

requires:
  - phase: 04-resident-guide-hook-path-and-environment-profile
    provides: the hook and verdict messages and the skills that are measured
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: the rule wording and the okf files that are measured
provides:
  - measureText, countWords and sentencesOf (scripts/ste100.ts)
  - AGENT_TEXTS, PENDING and faultsOf (scripts/ste100-inventory.ts)
  - the review record 06-STE100-REVIEW.md with its checklist
  - the glossary section for technical names and verbs in agent text
affects: [06-18, 06-19, 06-20, 06-21, 06-22, 06-28, 06-65]

actuals:
  tokens: 14660
  tasks: 3
  commits: 6
plan_head_before: 27fe100cd6fe398a5cd8222e7f56f8448f8a0288
plan_head_after: c30eac16642b537a382fbb6aba6ea9ca3599d2bb

tech-stack:
  added: []
  patterns:
    - "A test holds a list of texts that are not rewritten yet, and the list may only shrink"

key-files:
  created:
    - scripts/ste100.ts
    - scripts/ste100.test.ts
    - scripts/ste100-inventory.ts
    - .planning/phases/06-code-map-codegraph-adapter-and-code-history/06-STE100-REVIEW.md
  modified:
    - GLOSSARY.md
    - docs/how-to/contribute-a-change.md

key-decisions:
  - "A numbered step, or a list item that starts with a verb of Atlas's own list, is an instruction. Other text has the longer limit."
  - "A line of a code string stands by itself. A Markdown line that wraps does not."
  - "The sentences in the front matter of an okf file are measured, each as a list item at its own line and column."
  - "src/guide/ask.ts, src/guide/tell.ts and src/host/guide.ts are read from their source, because their functions need a ledger or a store."

requirements-completed: [FOUND-08]

coverage:
  - id: D1
    description: "A test measures sentence length, paragraph length, semicolons and contractions, and names the place and the rule"
    requirement: "FOUND-08"
    verification:
      - kind: unit
        ref: "scripts/ste100.test.ts#an instruction of 20 words passes and one of 21 fails"
        status: pass
      - kind: unit
        ref: "scripts/ste100.test.ts#findings come in the order of their place"
        status: pass
    human_judgment: false
  - id: D2
    description: "An inventory of every text an agent reads, with a pending list that may only shrink"
    requirement: "FOUND-08"
    verification:
      - kind: unit
        ref: "scripts/ste100.test.ts#every text an agent reads is in the inventory"
        status: pass
      - kind: unit
        ref: "scripts/ste100.test.ts#a pending text that passes must leave the list"
        status: pass
      - kind: unit
        ref: "scripts/ste100.test.ts#two runs at the same time give the same findings"
        status: pass
    human_judgment: false
  - id: D3
    description: "A review record with a checklist, glossary terms for agent text and a step for contributors"
    requirement: "FOUND-08"
    verification:
      - kind: other
        ref: "node --test scripts/ste100.test.ts scripts/docs-reference.test.ts scripts/ci-scope.test.ts"
        status: pass
    human_judgment: true
    rationale: "The Open GSD team reads the added terms of GLOSSARY.md at the review of this phase."

duration: 11min
completed: 2026-12-30
status: complete
---

# Phase 6 Plan 17: The text that agents read, measured and listed

**A test now measures 128 agent texts (7335 words) against Atlas's limits, and a list that may only shrink names the 35 that fail, with 110 findings.**

No text is called conformant by this plan. No text has had its review.

## Performance

- **Duration:** 11 min
- **Started:** 2026-12-30T02:18:52Z
- **Completed:** 2026-12-30T02:29:42Z
- **Tasks:** 3
- **Files modified:** 6, and this summary

## The size of the work

| Group | Texts | Words | Pending texts | Findings |
|-------|-------|-------|---------------|----------|
| `.claude/CLAUDE.md` | 1 | 635 | 1 | 10 |
| `okf/` | 15 | 1779 | 6 | 10 |
| `skills/` | 2 | 2009 | 2 | 22 |
| MCP tools and server | 31 | 1464 | 16 | 43 |
| Hook and verdict messages | 23 | 725 | 6 | 21 |
| Host notes | 21 | 219 | 1 | 1 |
| Tenant refusals | 5 | 162 | 3 | 3 |
| Rule wording | 30 | 342 | 0 | 0 |
| **Total** | **128** | **7335** | **35** | **110** |

The words of a message that is rendered in several states are counted once for each state.

## Accomplishments

- `scripts/ste100.ts` measures plain strings and a small part of Markdown.
- `scripts/ste100-inventory.ts` lists the files and the code texts. A new skill, a new `okf/` file or a new text in a listed table is measured without a change to the test.
- The review record, the glossary section and the contributor step say what the test does not judge.

## Task Commits

1. **Task 1: the measuring** - `653cd403` (test), `5990428d` (feat)
2. **Task 2: the inventory** - `a7f64b2c` (test), `94ba6c33` (test), `52232085` (feat)
3. **Task 3: the record and the terms** - `c30eac16` (docs)

## TDD Gate Compliance

- Task 1: RED `653cd403` before GREEN `5990428d`. `check tdd-red-evidence` gave `RED_EVIDENCE_OK` (13 tests, 11 failed on their assertions).
- Task 2: RED `a7f64b2c` before GREEN `52232085`. `check tdd-red-evidence` gave `RED_EVIDENCE_OK` (24 tests, 10 failed).
- Front matter case: RED `94ba6c33` failed on its assertion before GREEN `52232085`. No evidence record was made for it.

## Checks run

- Task 1: `node --test scripts/ste100.test.ts` 13 of 13. `npm run typecheck` and `npm run lint` passed.
- Task 2: `node --test scripts/ste100.test.ts scripts/skills.test.ts` 40 of 40. `npm run typecheck` and `npm run lint` passed.
- Task 3: `node --test scripts/ste100.test.ts scripts/docs-reference.test.ts scripts/ci-scope.test.ts` 96 of 96.
- `npm test` was not run.

## Deviations from Plan

**1. [Rule 2 - Missing critical] Front matter of `okf/` files is measured**
- **Found during:** Task 2
- **Issue:** The library skips front matter but its `description`. The evidence and open questions of the decision files are prose that agents read, and plan 06-21 rewrites them.
- **Fix:** The inventory gives each value of three words or more as a list item at its line and column.
- **Committed in:** `94ba6c33`, `52232085`

**2. [Rule 1 - Bug] Lines of a code string ran together**
- **Found during:** Task 2
- **Issue:** Lines of a rendered message end without a full stop, so several lines counted as one long sentence.
- **Fix:** In the `string` form, each line stands by itself.
- **Committed in:** `a7f64b2c`, `52232085`

**3. Sentences read from source for three modules**
- The plan says to call a function with sample values until its module exports a table. `ask.ts`, `tell.ts` and `src/host/guide.ts` are read from their source instead. `src/host/guide.ts` is not in the plan's list, but its notes reach agents (D-22).

## Issues Encountered

None.

## Next Phase Readiness

- **Plans 06-21 and 06-22 need a change in reading.** They expect `okf/atlas/exceptions/node-sqlite.md` on the pending list. It passes every measured limit, so it is not on the list and cannot be. After 06-21 the list has no `okf/` entry. Plan 06-22 still needs its rewrite and approval if the reviewer finds fault with the words.
- An entry that is read from source is named by its first four words. A rewrite renames it, so take the old name off the pending list.
- An argument that several tools share is listed once, under the first tool that has it, such as `src/query/tools.ts#code_find.mode`.
- A new message module is not found by itself. Plan 06-28 adds it to `AGENT_TEXTS` with `tableTexts`. The test does not yet fail for a message file that it does not know (plan 06-65).

## Later work

These texts can reach an agent and are not in the inventory, since the plan does not list them:

- the titles of the MCP tools
- the usage text of `gsd-atlas-mcp` in `src/bin/compose.ts`, which has a sentence about what an agent may choose
- error and note strings in `src/host/check.ts`, `src/host/host.ts`, `src/host/history.ts`, `src/query/`, `src/host-client/socket.ts`, `src/tenant/create.ts` and `src/tenant/rate.ts`

## User Setup Required

None.

## Self-Check: PASSED

The created files exist, the six commits are ancestors of `HEAD` and the coverage block classifies without an error.

---
*Phase: 06-code-map-codegraph-adapter-and-code-history*
*Completed: 2026-12-30*
