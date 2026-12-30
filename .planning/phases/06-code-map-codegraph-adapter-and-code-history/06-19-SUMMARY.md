---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 19
subsystem: api
tags: [hook-messages, verdict-text, ste100, agent-text]

requires:
  - phase: 06-code-map-codegraph-adapter-and-code-history
    provides: "plans 06-17 and 06-18: the checker, the inventory with its pending list, the review record and the glossary terms"
provides:
  - "rewritten hook, session, verdict, rule and refusal texts"
  - "tables CONTEXT_WORDS, VERDICT_WORDS and BLOCK_WORDS that the inventory reads"
  - "review record rows with the reviewer result open"
affects: [06-65, verify-work]

actuals:
  tokens: 109000
  basis: touched
  tasks: 3
  commits: 4
plan_head_before: 483556c2c8c62458f33ae44a6a1d5b21d508c4c1
plan_head_after: 26ebc5771b32ad6d26997d90ddd828fe5863950e

tech-stack:
  added: []
  patterns:
    - "Atlas's fixed words stand in one exported table for each file, and a function fills the {name} places"

key-files:
  created: []
  modified:
    - src/guide/context.ts
    - src/guide/blocks.ts
    - src/hook-adapters/block-text.ts
    - src/hook-adapters/common.ts
    - src/rulebook/families/wording.ts
    - src/tenant/messages.ts
    - src/host/guide.ts
    - src/guide/ask.ts
    - src/guide/tell.ts
    - src/bin/hook-command.ts
    - src/cli/check.ts
    - scripts/ste100-inventory.ts
    - scripts/gsd-core-flow.ts
    - GLOSSARY.md
    - docs/reference/mcp.md
    - docs/how-to/allow-a-blocked-use.md
    - docs/how-to/keep-the-store-healthy.md
    - .planning/phases/06-code-map-codegraph-adapter-and-code-history/06-STE100-REVIEW.md

key-decisions:
  - "The sentences of the facts in wording.ts did not change. factHash hashes them, so a new word would list each exception with a recorded hash for review."
  - "The inventory measures the composed messages as well as the word tables, because the review checklist asks for the whole message."
  - "The gsd-atlas check report uses the same words as the block of an edit."

requirements-completed: []

coverage:
  - id: D1
    description: "The hook, session, verdict, rule and refusal texts in the inventory pass the measured limits, and the pending list has no entry of src/"
    requirement: "FOUND-08"
    verification:
      - kind: unit
        ref: "node --test scripts/ste100.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "Both agent hosts show the same verdict texts, and a value from a repository stays on its line behind Atlas's words"
    requirement: "FOUND-08"
    verification:
      - kind: unit
        ref: "src/hook-adapters/block-text.test.ts"
        status: pass
      - kind: e2e
        ref: "scripts/verdict-parity.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "gsd-atlas check tells a break in the words of the block"
    verification:
      - kind: unit
        ref: "src/cli/check.test.ts"
        status: pass
      - kind: e2e
        ref: "scripts/check-e2e.test.ts#a break against the base exits 4 and its correction exits 0"
        status: pass
    human_judgment: false
  - id: D4
    description: "Each word of the new texts is allowed by the standard or is a term of GLOSSARY.md, and each text says the same as before"
    requirement: "FOUND-08"
    verification: []
    human_judgment: true
    rationale: "A reviewer who did not write the texts must do this check. The reviewer result in 06-STE100-REVIEW.md is open."

duration: 27min
completed: 2026-12-30
status: blocked
---

# Phase 6 Plan 19: The hook messages, rewritten

The block, verdict, session, rule and refusal texts that agents read are now short sentences with no semicolon. The independent word review is not done.

**Blocked for one reason only:** the reviewer result of the plan's rows is open. The author does not review these texts. The orchestrator starts the reviewer and sends the findings. `FOUND-08` is not marked complete.

## Performance

- **Duration:** 27 min
- **Started:** 2026-12-30T06:01:16Z
- **Completed:** 2026-12-30T06:28:02Z
- **Tasks:** 3, without the review step of task 3
- **Files modified:** 46

## Accomplishments

- The words of a block, of the lines of a verdict and of the session context are in `BLOCK_WORDS`, `VERDICT_WORDS` and `CONTEXT_WORDS`.
- The rule titles and approved ways, the Tenant's refusals, the Host's notes, the `ask` and `tell` texts and the adapter lines are rewritten.
- `PENDING` has no entry of `src/`. What stays on it is `.claude/CLAUDE.md`, `okf/decisions/*` and `skills/*`.
- Each `{slot}` of `wording.ts` is still used.

## Task Commits

1. **Task 1: Block, verdict and session texts** - `18abf5c4` (docs)
2. **Task 2: The built-in rules and the host's own messages** - `bfad3561` (docs)
3. **Task 3: Review record** - `9c9088fb` (docs)
4. **Correction of one rewritten sentence** - `26ebc577` (fix)

## The statements, before and after

The full old and new words are in the diff of the four commits.

| Text | Statements of the old text | What changed in a statement |
|------|----------------------------|-----------------------------|
| Session context | Profile status, tools, tools that are not built, rule notice, rule problems, state of the Node facts, open breaks, open checklist items, outage | An empty list of breaks says "none recorded", so it claims no more than the record holds. "now block edits" is "With this Atlas version, ... stop edits". |
| Verdict lines | Stop, continue with other work, report the rule, the attempt and the command. Advice. Rules not checked, and which checks do check them | None. |
| Block of a break | Blocked or held. Already written and not reverted. Approved way, example, rule, place, facts with sources, breaks left out, how to ask for an exception, the command | None. "held until a person decides" is "Atlas stopped this change. A person must make a decision." |
| Rule titles and approved ways | What to use in place of the API, and where Atlas only advises | "Prefer a newer API" is "For new code, use a newer API". "ask a person to allow this one by name" is "get the approval of a person for this API". |
| Sentences of the facts | Unchanged | None. |
| Adapter lines | Profile status. Nothing is checked, edits are not blocked, how to see why, the reason. Files of another session, and who checks them | "nothing is checked" is "It does not check changes". |
| Messages of the command hooks | The payload was not there, so nothing was asked | "nothing was asked" is "Atlas got no event". |
| `ask` | Nothing enforced without a confirmed profile. Linter not run and who checks. Older breaks. Breaks left out for the budget | None. |
| `tell` | A request that is not valid, and the two events that need an action | None. |
| Host notes | Worktree, record of sessions, symbols, page of results, linter, guidance, no approved way, no approval, lowered rule, what Node has, outage | "a check" is "`ask check`". "page through it" is "get the other results". |
| Tenant refusals | Not indexed, who has the writer lease, what to do, exit code, closed store, resolver over its limit, first index | "Handing a build ... is not available yet" is "It cannot give a build to that process". "The index is complete" is "The index contains all files". |

Verdict kinds, rule ids, degraded and error codes, exit codes, commands and paths did not change (T-06-42, T-06-43). The inputs of the hostile-value cases in `block-text.test.ts` did not change, and the cases pass.

## Size

The 81 texts that were measured before the plan, in the same inventory form:

| | Before | After |
|---|---|---|
| Words | 1586 | 1667 |
| Characters | 9684 | 10198 |

The growth is 5 percent. It comes from colon and semicolon lists that are now full sentences. The inventory now also measures the entries of the three word tables, 139 texts in all.

## Open words

- The sentences of the facts in `wording.ts` keep words that the standard can refuse. See the first key decision. Plan 06-19 said that a recorded fact does not hold Atlas's sentence. That is not so: `factHash` hashes the statements. `okf/atlas/exceptions/node-sqlite.md` records no hash, so this repository is not affected. Users' exceptions would be. The Open GSD team must decide before these sentences change.
- "published" stays in "with a published test". No allowed word was found that keeps the sense.
- "reason" stays in "required-reason API" and its privacy manifest entry, now a term of the glossary.

Terms added to `GLOSSARY.md`: Exception, Draft, Planner, Session context, Checklist, Writer lease, Required reason.

## Checks run

| Command | Result |
|---------|--------|
| Task 1 verify (4 test files and `ste100.test.ts`), typecheck, lint | 138 pass, 0 fail |
| Task 2 verify (rulebook, messages, host guide, hook command, ste100) | 620 pass, 0 fail |
| Task 3 verify (ste100, parity, first block, escalation, Codex e2e) | 90 pass, 0 fail |
| Tests of `rulebook`, `guide`, `hook-adapters`, `host-transport`, `tenant`, `host`, `bin`, `cli` and ste100 | 2526 pass, 0 fail, 1 skipped |
| Hook adapter, bin, transport and seven hook e2e files after `26ebc577` | 364 pass, 0 fail |
| `docs-reference.test.ts`, `skills.test.ts` | 44 pass, 0 fail |
| `npm run typecheck`, `npm run lint` | passed |

`npm test` was not run. The `cli` module changed after the 2526 run, and `src/cli` with the check e2e files then gave 545 pass, 0 fail.

## Deviations from Plan

**1. [Rule 3 - Blocking] `src/guide/ask.ts` rewritten.** It is not in the plan's files, but it had a pending entry, and the plan wants no `src/` entry left.

**2. [Rule 2 - Missing] `src/hook-adapters/common.ts` rewritten.** These are hook messages that the plan did not name.

**3. [Rule 1 - Bug] `gsd-atlas check` told a break in the old words.** `src/cli/check.ts` has its own copy of the block words, and task 1 made the two differ. Fixed in `bfad3561`.

**4. [Rule 1 - Bug] Task 1 left tests failing outside its verify command.** Adapter, Host, CLI and e2e tests quoted the old block and session words. Updated in `bfad3561`.

**5. [Rule 3 - Blocking] Readers of the old words updated.** `scripts/gsd-core-flow.ts` reads the replacement sentence, which lost "instead". Three user pages quote messages.

**6. [Rule 1 - Bug] One new sentence said less than the old one.** "It does not check edits" left out other changes. Fixed in `26ebc577`.

**Impact on plan:** no new dependency and no version change.

One artifact marker of the plan is gone: `block-text.ts` no longer has the name `ALREADY_WRITTEN`. The sentence is `BLOCK_WORDS.alreadyWritten`, as the plan's table rule asks. A check that searches for the old name will not find it.

## Later work

Agent texts that are not in the inventory and did not change:

- `GuideStatus.hook_port_hint` (`HOOK_PORT_HINT` in `src/query/status.ts`), for plan 06-65.
- The rule texts in `src/rulebook/protected.ts` and `approvals.ts`, the sentence on a rule with no approved way in `authored.ts`, and the sentence on an unapproved rule in `src/host/rulebook.ts`.
- The "not indexed" text in `src/query/find.ts`, which says "has not been indexed yet".
- The "advising only" status line in `src/query/status.ts` and `src/cli/profile.ts`, and the skill in `skills/gsd-atlas/SKILL.md`.
- The report words of `src/cli/check.ts`. They copy `BLOCK_WORDS`, and no test measures them.
- The other files that the summary of plan 06-17 names.

## Next Phase Readiness

The reviewer can start from the rows of plan 06-19 in `06-STE100-REVIEW.md`. Two points to examine are "Rules: Rule sources that Atlas cannot read" in the session context, which repeats a word, and the two open words above.

## Self-Check: PASSED

The four commits are ancestors of HEAD, the listed files are there and the coverage block has no error.
