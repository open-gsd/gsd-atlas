---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "35"
subsystem: guide
tags: [guide, ask, rules, check, linter, mcp, budget]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "05-04 the base and include_older inputs, 05-25 rule sets in the resident host, 05-27 diff check, 05-31 runCheck"
provides:
  - "ask how names the enforced rules with their approved way, then the named APIs, exceptions, advice and what could not be checked, inside the budget"
  - "ask check: the diff check of the working tree through the Guide, on every surface asked through ask"
  - "GuideDeps.rulesFor and ComposeGuideOptions.asking"
affects: [05-32, 05-38, 05-41, 05-42, 05-43, 05-46]

actuals:
  tokens: 25800
  tasks: 2
  commits: 4
commits: 4
plan_head_before: f03ef0c33075a43b704ac1444b4a9fb6788f21ab
plan_head_after: 499eebe1f1fc9ff4bf94c260cf1e0007a14357d1

tech-stack:
  added: []
  patterns:
    - "Rule entries are cut whole from the end of one reading order; unchecked rules and failures are never cut"
    - "The words of a rule that no person approved are fenced in untrusted_text under the answer's one nonce"
    - "A named API is judged by the rulebook on one line of code that uses it, so its approved way and facts are the hook's"

key-files:
  created: []
  modified:
    - src/guide/ask.ts
    - src/guide/ask.test.ts
    - src/guide/guide.ts
    - src/guide/index.ts
    - src/guide/schema.ts
    - src/guide/tools.ts
    - src/guide/tools.test.ts
    - src/host/guide.ts
    - src/host/guide.test.ts
    - src/host/host.ts
    - src/query/index.ts
    - src/mcp-shim/server.ts
    - scripts/parity.test.ts
    - skills/gsd-atlas/SKILL.md
    - README.md
    - docs/reference/mcp.md
    - docs/reference/alpha-limitations.md
    - docs/how-to/ask-the-guide-before-a-change.md

key-decisions:
  - "Without a confirmed profile every rule is listed as advice, with one sentence that nothing is enforced"
  - "In ask check, data.rules, data.approved_way and data.facts are those of the new breaks; data.result is the whole result of the diff check"
  - "Over the budget ask check cuts older breaks first, then advice, then new breaks, and always keeps the first new break"
  - "A bare symbol name is read as a Node API only when at most 3 modules have a member of that name"

requirements-completed: []

coverage:
  - id: D1
    description: "ask how names the rules that apply to the paths, the exceptions, the advice and the unchecked rules, and offers no API that the confirmed range lacks"
    requirement: PROF-06
    verification:
      - kind: unit
        ref: "src/guide/ask.test.ts#requirements come before advice; #an API the range lacks is never offered"
        status: pass
      - kind: integration
        ref: "src/host/guide.test.ts#ask how names what the hook enforces, the exceptions that matter and what is only advice"
        status: pass
    human_judgment: false
  - id: D2
    description: "ask check gives the result of the check kind for the same change, linter rules included, and equals the edit hook's verdict for one added use"
    requirement: COORD-08
    verification:
      - kind: integration
        ref: "src/host/guide.test.ts#ask check judges a rule that needs the linter; #ask check gives the edit hook's verdict, and asking is not counted"
        status: pass
    human_judgment: false
  - id: D3
    description: "A changed ESLint config or a turned-off linter starts no process and is said; a told edit never starts the linter"
    requirement: RULE-06
    verification:
      - kind: integration
        ref: "src/host/guide.test.ts#ask check leaves the linter rules to commit and CI when the ESLint config is changed; #ask check starts no linter that the person turned off; #a told edit never starts the linter"
        status: pass
    human_judgment: false
  - id: D4
    description: "base goes to git only as a commit name: --output=x is refused with invalid_args and writes nothing"
    verification:
      - kind: integration
        ref: "src/host/guide.test.ts#ask check compares with the last commit, or with the merge base of base, for the named paths"
        status: pass
    human_judgment: false

duration: 14min
completed: 2026-12-23
status: complete
---

# Phase 5 Plan 35: Rules in ask how, and ask check Summary

`ask how` now tells an agent what will be enforced before it writes, and `ask check` gives it the verdict of the commit hook and CI for what it wrote.

The duration is measured from the first recorded task step; reading before it is not counted.

## Task Commits

| Task | RED | GREEN |
| ---- | --- | ----- |
| 1: Rules in the answer of how | `6f6db4e` | `869270c` |
| 2: The intent check of ask | `df737e6` | `499eebe` |

## Verification

- Task 1 and task 2 verify commands, typecheck, lint and schema:check: pass.
- `src/host`, `src/cli`, `src/query`, `src/guide`, `src/mcp-shim` and `src/lint` tests: 1522 pass, 0 fail.
- `scripts/parity.test.ts` and `scripts/docs-reference.test.ts`: pass.
- `npm test` was not run, as the brief asked.

## TDD Gate Compliance

`gsd_run check tdd-red-evidence` gave `RED_EVIDENCE_OK` for each RED run:

- Task 1: `requirements come before advice` (8 failing) and the host case `ask how names what the hook enforces...` (1 failing).
- Task 2: `older breaks are one count` (5 failing) and the host case `ask check judges a rule that needs the linter` (5 failing).

The target tests failed on their assertions, or on the missing result of an intent that answered `not_built`. Three cases passed before the code, because they guard behavior that already held: `only how asks for the rules`, `asking is not an attempt` and `a told edit never starts the linter`.

## Deviations from Plan

### Changes outside files_modified

- `src/host/host.ts`: one option, `asking: { check: checkDeps, ruleSets: rules }`, so that the Guide gets what `runCheck` and the rules need.
- `src/guide/guide.ts` and `src/guide/index.ts`: the `rulesFor` port on `GuideDeps` and the exports of its types.
- `src/query/index.ts`: exports `fenceText` and `newNonce`, to fence the words of unapproved rules.
- `src/mcp-shim/server.ts`, `skills/gsd-atlas/SKILL.md`, `README.md`, `docs/reference/alpha-limitations.md`: they said that `atlas_check` is not built. Only that was changed, and the skill now says to ask it before a commit.
- `scripts/parity.test.ts`: it asserted `not_built` for `check`. It now compares the two surfaces on a real check.

### Auto-fixed Issues

**1. [Rule 2 - Missing functionality] The protected-files rule is in ask how**
- **Found during:** Task 1
- **Issue:** The hook blocks an agent's change to a rule file or the profile, and `how` would not have named that rule.
- **Fix:** A path in `paths` that is protected lists `atlas/protected-files` as a requirement.
- **Files modified:** src/host/guide.ts
- **Commit:** `869270c`

**2. [Rule 1 - Bug] Stale sentence on atlas_tell**
- **Found during:** Task 2
- **Issue:** `docs/reference/mcp.md` said that no rules exist and every verdict is `proceed`.
- **Fix:** The sentence now says what a blocking and a `proceed` verdict carry.
- **Commit:** `499eebe`

## For later plans

- The command line still has no flag for `base` or `include_older`: `gsd-atlas ask check` compares with the last commit only. `src/cli/tool-commands.ts` and `docs/reference/cli.md` were left to their owners.
- `ask how` with a symbol in a repository with no code index is refused with `not_indexed`, as before, and then names no rule either.
- `ask how` works out which built-in families are unchecked in `src/host/guide.ts`, because the rulebook does not export its families. A new family or reason in `src/rulebook/judge.ts` has to be added there too.
- An instance member (`module#Class#member`) named in `symbols` gets its facts and no judgement, as no line of code can be written for it.
- Still saying that no rules exist: `README.md`, `docs/reference/alpha-limitations.md`, `docs/how-to/confirm-the-environment-profile.md` and `docs/explanation/how-the-guide-hooks-and-resident-host-work-together.md`.
- `approvals` in the check result is whatever `runCheck` fills; `docs/reference/mcp.md` does not describe it yet.

## Requirements

COORD-08, RULE-06 and PROF-06 are left pending: other plans of the phase that declare them are still open.

## Known Stubs

None.

## Self-Check: PASSED

- The four task commits are ancestors of HEAD.
- Every file listed under `key-files.modified` is in the diff from `plan_head_before`.
