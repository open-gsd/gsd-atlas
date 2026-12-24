---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "57"
subsystem: testing
tags: [verdict-parity, matrix, removed-apis, import-meta, docs, adr-amendment, gap-closure]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plans 05-53 to 05-56: judged-as-nearest-API, import.meta and construct uses, the deprecations list, removed APIs and line 20"
provides:
  - "One test that writes a break of nine kinds through every route and compares each with the Claude Code edit hook"
  - "Pages that say what blocks since the last gaps closed, with the limits that stay"
  - "The amendments of 2026-12-24 to ADR 32 and ADR 33 say what is built, as proposals"
affects: [verification of phase 5]

actuals:
  tokens: 12700
  tasks: 3
  commits: 3
commits: 3
plan_head_before: c49403f434044cb7250c9b37b9f008834fc6eca0
plan_head_after: 83aeca6798e53ab74af45cd7942fe207bd7e77a8

tech-stack:
  added: []
  patterns:
    - "A new kind of break is one entry of `KINDS` in scripts/verdict-parity.test.ts, with its invented API in the rule world"

key-files:
  created: []
  modified:
    - scripts/test-helpers/rule-world.ts
    - scripts/verdict-parity.test.ts
    - docs/reference/what-atlas-checks.md
    - docs/reference/alpha-limitations.md
    - docs/reference/rule-files.md
    - docs/reference/cli.md
    - docs/how-to/confirm-the-environment-profile.md
    - docs/explanation/how-atlas-decides-what-to-block.md
    - docs/adr/32-rulebook-and-rule-lifecycle.md
    - docs/adr/33-sdk-catalog.md

key-decisions:
  - "The matrix runs without TypeScript in the repository, the state in which the look after a command lost the deprecated APIs"
  - "No file under src/ changed: every route already gave the edit hook's verdict"

requirements-completed: [GUIDE-05, GUIDE-06, GUIDE-08, GUIDE-09, GUIDE-13, INTG-01, COORD-08, RULE-01]

coverage:
  - id: D1
    description: "Every kind of break gets one verdict from the edit hooks, tell, ask check, the commit hook and check --base"
    requirement: GUIDE-13
    verification:
      - kind: e2e
        ref: "node --test scripts/verdict-parity.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "A break of every kind written by a shell command is told, holds Stop and goes to a person when it comes back"
    requirement: GUIDE-09
    verification:
      - kind: e2e
        ref: "scripts/verdict-parity.test.ts#a break of every kind that a shell command writes is told, holds Stop and goes to a person when it comes back"
        status: pass
    human_judgment: false
  - id: D3
    description: "The pages say what blocks and which limits stay"
    requirement: RULE-01
    verification:
      - kind: unit
        ref: "node --test scripts/docs-reference.test.ts scripts/sdk-content.test.ts"
        status: pass
    human_judgment: true
    rationale: "The tests compare commands, codes and links, not the meaning of the sentences"
  - id: D4
    description: "ADR 32 and ADR 33 amendments of 2026-12-24 say what is built"
    verification:
      - kind: unit
        ref: "the verify command of Task 3 in 05-57-PLAN.md"
        status: pass
    human_judgment: true
    rationale: "Whether a record says what the code does is a reading judgment"

duration: 68min
completed: 2026-12-24
status: complete
---

# Phase 5 Plan 57: Every kind of break through every route, and the pages and records Summary

One test now writes nine kinds of break through every route in a repository without TypeScript, and the user pages and the two ADR amendments say what blocks since plans 05-53 to 05-56.

## Commits

| Task | Commit | Subject |
| ---- | ------ | ------- |
| 1 | b986d5d | test(05-57): every kind of break through every route |
| 2 | 99f28a7 | docs(05-57): say what blocks since the last gaps closed |
| 3 | 83aeca6 | docs(05-57): the amendments of ADR 32 and ADR 33 say what is built |

## Accomplishments

- The rule world gained an invented deprecated constructor, removed API, member of `import.meta` and class, a page of deprecations, and a document of line 20.
- The nine kinds are experimental, `import.meta`, missing, removed, deprecated, constructor, a member below a marked API, a rule of the repository and a shared rule.
- The new case takes each kind through the look after a command, Stop and the hand-over to a person, one session for each kind.

## Test-first evidence and checks

- Task 1 was seen red before the data was added: 9 passed, 2 failed. The first case failed on the `import.meta` kind (no break where one was expected), and the new case on the same kind (`proceed` where `redirect` was expected). The agent did not run `gsd_run check tdd-red-evidence` on the output.
- After the data: `scripts/verdict-parity.test.ts` 11 of 11.
- Mutation check: with `known` in `src/host/diff-check.ts` changed back to "the rule is not listed as unchecked", the new case failed on the first deprecated kind after the command. The file was restored.
- Task 1 verify (verdict parity, escalation, gsd-core flow): 22 of 22. Task 2 verify: 38 of 38. Task 3 verify: 133 of 133, and the comparison of the two records exit 0.
- `npm run lint`, `npm run typecheck`, `npm run schema:check`: exit 0. `npm test` was not run, as the dispatch says.
- No task changed rows, keys or families, so no before-and-after numbers from Node's real documents are due. The page claims were checked against those documents: `new Buffer()` is a break and `Buffer.from()` is not; `import.meta.resolve` is advice without a Node module and a break with one; `util.isDate` and `crypto.createCipher` above their removal block and name the replacement; `const m = import.meta; m.main` gets no finding.

## Where the pages are more exact than the plan's words

The pages follow the code in these places:

- Guards: a default in a pattern that takes the place of the API counts like `?.`, so the row names both.
- Where the facts come from: line 20 is asked for a replacement only when the lists of the range name none.
- Rule keys: a `.new` key of a package's class never matches.
- ADR 32, point 5: the replacement is that of the newest document that was read with the API in it, which for an API removed before the range is the one of line 20.

## Deviations from Plan

None - plan executed exactly as written. ADR 33's Sources line also gained D-55, which point 5 now cites.

## Issues Encountered

None.

## Known Stubs

None.

## Next Phase Readiness

- The full suite still has to run once after the merge.
- `.planning/STATE.md`, `.planning/ROADMAP.md` and `.planning/REQUIREMENTS.md` are unchanged. For a gap plan, the ready-ids gate marks no requirement.

## Self-Check: PASSED

The modified files are there and the three task commits are ancestors of HEAD.
