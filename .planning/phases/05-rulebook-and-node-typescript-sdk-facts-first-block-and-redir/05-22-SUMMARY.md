---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: 22
subsystem: rulebook
tags: [rules, exceptions, lowering, precedence, banned-import, banned-symbol]

requires:
  - phase: 05-08
    provides: rule, exception and lowering concepts, conceptHash and approvalOf
  - phase: 05-16
    provides: loadBundle, the bundle readers and inForce
  - phase: 05-20
    provides: the judge that counts uses by rule and key over every file of a call
provides:
  - "Hand-written banned_import and banned_symbol rules judged beside the built-in families"
  - "applyPrecedence and factHash: exceptions, lowered rules and the stricter rule, in one pure function"
  - "RuleSet, emptyRuleSet, applicableRules and the loader, readers and concept types exported from src/rulebook/index.ts"
affects: [05-24, 05-25, 05-28, 05-35, 05-39, 05-46]

actuals:
  tokens: 19800
  tasks: 3
  commits: 6
plan_head_before: d9c9aad39124d8300a32798d4626db7a79caac22
plan_head_after: e492838db63359bc2562f0b873503d381d06bab0
commits: 6

tech-stack:
  added: []
  patterns:
    - "Families and hand-written rules give the same per-file shape (key, finding, blocking count), so one counting decides what is new"
    - "Who may open what is decided only in applyPrecedence"

key-files:
  created:
    - src/rulebook/authored.ts
    - src/rulebook/authored.test.ts
    - src/rulebook/precedence.ts
    - src/rulebook/precedence.test.ts
  modified:
    - src/rulebook/judge.ts
    - src/rulebook/judge.test.ts
    - src/rulebook/index.ts
    - src/rulebook/bundle/concepts.ts
    - src/rulebook/bundle/concepts.test.ts

key-decisions:
  - "A shared-folder exception opens shared and built-in rules, never a repository's own rule; a repository exception opens built-in and repository rules, never a shared one"
  - "A shared finding has no allow command and no draft path, because no command in the repository can allow it"
  - "factHash covers the rule, the key and what the facts state, without the version, address or member of the document read"
  - "The key of a banned_import finding is the module specifier, so one exception covers the import"
  - "Without JudgeInput.today no exception with an end date holds"

requirements-completed: [RULE-02, RULE-05, RULE-07]

coverage:
  - id: D1
    description: "Hand-written rules ban symbols and imports, in named folders when the rule says so, with their own approved way and source"
    requirement: RULE-02
    verification:
      - kind: unit
        ref: "src/rulebook/authored.test.ts#a folder name is not a prefix of another"
        status: pass
      - kind: unit
        ref: "src/rulebook/authored.test.ts#an authored finding cites the use, the rule file, the verifier and the date"
        status: pass
    human_judgment: false
  - id: D2
    description: "A hand-written rule blocks only when enforced and it names the approved way; otherwise it advises"
    requirement: RULE-05
    verification:
      - kind: unit
        ref: "src/rulebook/authored.test.ts#an unapproved rule only advises"
        status: pass
    human_judgment: false
  - id: D3
    description: "No repository file makes a use pass that a shared rule blocks"
    requirement: RULE-07
    verification:
      - kind: unit
        ref: "src/rulebook/precedence.test.ts#a repository exception never opens a business rule"
        status: pass
      - kind: unit
        ref: "src/rulebook/precedence.test.ts#a business rule or a repository's own rule cannot be lowered"
        status: pass
    human_judgment: true
    rationale: "The plan marks this prohibition for judgment: the tests cover every pair of scopes, but the host that sets each scope is plan 05-25"
  - id: D4
    description: "Approved exceptions narrow by key, folder and end date, and a changed fact asks for review while the exception keeps working"
    requirement: RULE-07
    verification:
      - kind: unit
        ref: "src/rulebook/precedence.test.ts#a changed fact asks for review and keeps working"
        status: pass
      - kind: unit
        ref: "src/rulebook/precedence.test.ts#the order of the inputs does not matter"
        status: pass
    human_judgment: false
  - id: D5
    description: "A comment in code does not count as an exception"
    verification: []
    human_judgment: true
    rationale: "Exceptions come only from RuleSet.exceptions and nothing reads comments for one; no test asserts the absence"
  - id: D6
    description: "Missing rule sources are listed as unchecked, and applicableRules answers for a path and platform"
    verification:
      - kind: unit
        ref: "src/rulebook/authored.test.ts#a shared folder that could not be read is one unchecked entry"
        status: pass
      - kind: unit
        ref: "src/rulebook/authored.test.ts#the rules and guidance that apply to a path"
        status: pass
    human_judgment: false

duration: 7min
completed: 2026-12-23
status: complete
---

# Phase 05 Plan 22: Hand-written Rules, Exceptions and the Stricter Rule Summary

**The judge now takes a rule set: a team's banned imports and symbols block beside the built-in rules, approved exceptions and lowerings are applied in one pure function, and no repository file opens a shared rule.**

The host does not pass a rule set to the judge yet. Plan 05-25 does that, so no hand-written rule changes a real verdict before it.

## Performance

- **Duration:** about 7 min from the first test to the last commit (reading came before)
- **Completed:** 2026-12-23T23:44Z
- **Tasks:** 3
- **Files modified:** 9 source and test files

## Task commits

| Task | Commit (test) | Commit (feat) |
|------|---------------|---------------|
| 1. Banned symbols and imports | 09c310e | d799fd5 |
| 2. Exceptions, lowerings and the stricter rule | 63043f8 | a2fc46a |
| 3. Guidance, exports and unreadable shared rules | b67fc0c | e492838 |

## TDD Gate Compliance

Each task has a `test(05-22)` commit before its `feat(05-22)` commit, and `check tdd-red-evidence` gave `RED_EVIDENCE_OK` for each run. In each, the named target ran and failed on its planned assertion against a stub. No refactor commit was needed.

- Task 1: `a folder name is not a prefix of another`, 18 of 20 failing.
- Task 2: `a repository exception never opens a business rule`, 13 of 15 failing.
- Task 3: `a shared folder that could not be read is one unchecked entry`, 4 of 25 failing.

The RED commits of tasks 1 and 3 do not typecheck on their own, where a test names something that did not exist yet.

## Verification

- `node --test "src/rulebook/**/*.test.ts" scripts/first-block-e2e.test.ts`: 309 pass, 0 fail.
- Host, Guide, lint, hook-adapter tests and the docs-reference, verdict-parity and host-hook scripts: 758 pass, 0 fail.
- `npm run typecheck`, `npm run lint`, `npm run schema:check`: clean.
- `npm test` was not run by the agent; the orchestrator runs it.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] A rule could not name an instance member or event**
- **Found during:** Task 1
- **Issue:** The concept reader refused a key with a second `#`, which the catalog uses for instance members and events.
- **Fix:** `SYMBOL_KEY` in `bundle/concepts.ts` takes a second `#member`. In `concepts.test.ts` the refused example `a#b#c` became `a#b#c#d` and `a##b`.
- **Files modified:** src/rulebook/bundle/concepts.ts, src/rulebook/bundle/concepts.test.ts (both outside `files_modified`)
- **Committed in:** d799fd5

**2. Judgement tests updated** (`src/rulebook/judge.test.ts`, outside `files_modified`): two whole-object comparisons now include the four new lists. Committed in a2fc46a.

**3. Additions to the planned shapes**
- `JudgeInput.rules` and `today` are optional, so that `src/host/rulebook.ts` stays untouched while plan 05-23 edits it.
- `RuleSet.configIgnored?` carries `user_config_ignored`.
- `Precedence` and `Judgement` also have `refused`: lowerings that name a rule that cannot be lowered.
- `Finding.allow` is optional and absent for shared rules.

## What later plans need to know

- **05-25:** pass `rules` and `today` (`YYYY-MM-DD`, UTC) to `judge`. Set `configIgnored` for an ignored settings file. `RuleSet.unreadable` counts repository files only; a shared bundle that could not be read is `shared: 'unreadable'`. The unchecked entries have `rule_id` `shared` and `repo`.
- **Ids:** `allowed`, `review`, `ended` and `refused` name concepts as `repo/<id>` or `shared/<id>`. `ended` lists every approved exception in the set that is past its day, also when no file was judged.
- **05-24:** `fact-sha256` is `factHash(finding)` of a finding with the exception's own rule and key. Review compares only findings with exactly that key. A change of the `engines` range or of a version guard changes what an availability fact states, so it asks for review.
- **05-24:** an exception's `rule` must be the shown id (`repo/logger`, not `logger`).
- **05-28:** the judge lists every `required_lint_rule` as `full_lane_only` in both lanes until the linter port exists.
- **Citations:** an authored finding gives the date verified in `citation.read_at`, the only day field the published verdict has.

## Known limits

- A `banned_symbol` with a `lib#` key never matches: the analyser reports `global#` names.
- A rule that names an instance member or event loads but does not fire: the analyser gives no such use.
- `import('x')` without `await` is no use, as for the built-in rules.
- `require('node:fs').promises.x` gives only `node:fs/promises`, so a ban on `node:fs` misses that one form.
- The judge does not read a rule's `x-atlas-platforms`; `applicableRules` does.

## Known Stubs

None.

## Self-Check: PASSED
