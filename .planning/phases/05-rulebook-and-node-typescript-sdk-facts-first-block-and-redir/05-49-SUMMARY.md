---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "49"
subsystem: rulebook
tags: [rulebook, judge, diff-check, sdk-facts, browser-globals, gap-closure]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plan 05-47: members below a property or a method; plan 05-20: the judge; plan 05-31: the diff check"
provides:
  - "A global that browsers have too blocks only in a file that loads a Node module, and is advice with its reason elsewhere (D-54)"
  - "The edit hook, the check after a command and Stop agree on it"
  - "A line whose document does not head an API has it when a newer line says it was there before"
affects: [05-48, 05-50, 05-51, verification of phase 5]

actuals:
  tokens: 9949
  tasks: 3
  commits: 7
commits: 7
plan_head_before: 59ea1a2aee2aed0b039c296420f23e253f84a71b
plan_head_after: 2892f48e32fa917ebc620a7a14961b721e01299b

tech-stack:
  added: []
  patterns:
    - "A family marks a decision `shared`; only the judge, which knows the file, turns it into advice"
    - "A use that must not block later is still counted: `advice_only` in the diff check, D-02 counts in the judge"

key-files:
  created: []
  modified:
    - src/rulebook/judge.ts
    - src/rulebook/families/node.ts
    - src/rulebook/families/index.ts
    - src/rulebook/families/wording.ts
    - src/rulebook/authored.ts
    - src/host/rulebook.ts
    - src/host/diff-check.ts
    - src/rulebook/judge.test.ts
    - src/rulebook/authored.test.ts
    - src/host/rulebook.test.ts
    - src/host/diff-check.test.ts
    - scripts/diff-check-e2e.test.ts

key-decisions:
  - "Whether a file loads a Node module is read from the forms of use in that file alone and is kept nowhere"
  - "The diff check judges a file once and repeats each finding by `uses`, in place of judging each use alone"

requirements-completed: [RULE-01, RULE-06]

coverage:
  - id: D1
    description: "A new use of a browser global is advice in a file that loads no Node module and a break in one that loads one"
    requirement: RULE-01
    verification:
      - kind: unit
        ref: "src/rulebook/judge.test.ts#a global that browsers have too blocks only where a Node module is loaded"
        status: pass
      - kind: unit
        ref: "src/rulebook/judge.test.ts#a Node module that is loaded later makes no older use new"
        status: pass
    human_judgment: false
  - id: D2
    description: "The edit hook, the check after a command and Stop give the same answer"
    requirement: RULE-01
    verification:
      - kind: e2e
        ref: "scripts/diff-check-e2e.test.ts#a global that browsers have too is told after a command only in a file that loads a Node module"
        status: pass
      - kind: unit
        ref: "src/host/diff-check.test.ts#a use that only advises is counted and never told as a break"
        status: pass
      - kind: unit
        ref: "src/host/diff-check.test.ts#an open break whose use only advises now is resolved"
        status: pass
    human_judgment: false
  - id: D3
    description: "A hand-written rule about a shared global blocks in every file"
    requirement: RULE-01
    verification:
      - kind: unit
        ref: "src/rulebook/authored.test.ts#a hand-written rule about a global blocks in every file"
        status: pass
    human_judgment: false
  - id: D4
    description: "An API is not called missing in a line only because that line's document does not head it"
    requirement: RULE-06
    verification:
      - kind: unit
        ref: "src/host/rulebook.test.ts#a line that does not document an API has it when a newer line says it was there before"
        status: pass
    human_judgment: false
  - id: D5
    description: "No correct use of a browser global is refused in a file that loads no Node module, and no rule a person wrote is softened"
    verification: []
    human_judgment: true
    rationale: "Both prohibitions of the plan are marked as judgment. The polyfill case below is the one to judge."

duration: 8min
completed: 2026-12-24
status: complete
---

# Phase 5 Plan 49: Browser globals and silent lines Summary

**A new `Worker` or `EventSource` in a file that loads no Node module now goes ahead with advice that says why, and `File` and the `Performance…` classes are no longer called missing on `>=20.0.0`.**

## Performance

- **Duration:** about 8 min from the recorded start, after the context was read
- **Started:** 2026-12-24T06:42:07Z
- **Completed:** 2026-12-24T06:49:43Z
- **Tasks:** 3 of 3
- **Files modified:** 12, the ones the plan names

## Accomplishments

- The three Node families mark a decision about a global outside `OWN_GLOBALS` as `shared`; the judge turns it into advice where the file loads no Node module.
- Shared uses are counted like all others, so a Node module that is loaded later makes no older use new.
- The check after a command and Stop judge each file once; a use that only advised is counted and never held.
- A line without a row has the API when a newer line's row names only versions before that line.

## Task Commits

1. **Task 1:** `6c0d2a4` (test), `be7b261` (feat)
2. **Task 2:** `5223823` (test), `ed87b63` (fix), and `2892f48` (test: the edit hook gives the same answer)
3. **Task 3:** `f6bf645` (test), `820bd83` (fix)

## TDD Gate Compliance

Each of the three tasks has a RED commit before its GREEN commit. Each RED run was classified `RED_EVIDENCE_OK`, and the named test failed on its planned assertion: a break where advice was expected; the server file not told after a command; `wax`, `tin` and `oil` called missing.

## Verification

The verify commands of the three tasks pass. On the final tree: 1445 of 1445 tests of `src/rulebook`, `src/host`, `src/guide`, the lint boundaries and the first-block, diff-check, escalation, rules and docs-reference scripts; 52 of 52 of the check, git-hook, protected-files, Codex hook and host hook scripts; lint, typecheck and schema check. `npm test` was not run.

### Against Node's real documents

- Names wrongly called missing (`holes`), before and after Task 3: 7 to 0 on `>=20.0.0`, 2 to 0 on `>=22.0.0`, 0 and 0 on `>=24.0.0`, `^22.0.0` and `^24.0.0 || ^26.0.0`. These numbers do not include the rows of plan 05-48.
- Documented names (`oracle`, 1425): blocked although the heading gives no reason, 11 to 3. Silent although it gives one, 64 before and after. `oracle` does not run the judge, so D-54 does not show in it.
- Global keys (`globals`, 84): the globals that are breaks before the file is looked at are all shared ones. On `>=22.0.0` these are `CloseEvent`, `QuotaExceededError`, `EventSource`, `Storage`, `URLPattern`, `Worker` and `Navigator`. None of Node's own globals is among them.
- `say` on `>=20.0.0`: `new File([], 'a')` and `new PerformanceMark('a')` give nothing. `new Worker('x.js')` alone gives advice; with `import fs from 'fs'` it is a break.

## Deviations from Plan

None in the code: the 12 files are those of `files_modified`. One assertion block was added to the end-to-end case of Task 2, for the edit hook (`2892f48`).

The plan's verification expects one line of advice for `new Worker('x.js')`. With the real documents there are two, one for `atlas/api-availability` and one for `atlas/experimental-api`, since the global is both. Each ends in `browsers have this global too.`

## For later plans and the verifier

- **A polyfill under a Node module's name counts as Node's.** A front-end file that imports `events`, `buffer`, `path` or `url` from a package of that name is read as Node code, so a new shared global there is denied. The plan says an import counts with or without the `node:` prefix, and the code does that. Judging only the prefixed form would block less and would miss server code that writes the bare name.
- A global that only Node has and that is not in `OWN_GLOBALS` would only advise in a file without a Node module. That is the side that does not block.
- Plan 05-48's rows for `localStorage`, `navigator` and `URL.parse` are covered when their keys start with `global#`. They were not in this worktree.
- Plan 05-51: `Decision.shared` is what `ask how` can read to name the condition, and `WORDING.sharedGlobal` holds the sentence.
- `Finding.uses` and `Finding.shared` are internal: the verdict picks its fields by name and carries neither.

## Issues Encountered

None.

## User Setup Required

None - no external service configuration required.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-24*

## Self-Check: PASSED

The changed files and the seven task commits exist.
