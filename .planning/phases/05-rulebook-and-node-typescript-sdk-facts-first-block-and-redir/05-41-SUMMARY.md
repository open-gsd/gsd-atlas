---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "41"
subsystem: docs
tags: [reference, rules, rule-files, hooks, codex, claude-code, eslint, network]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "05-28 check, 05-29 profile protection, 05-33 approvals, 05-34 hook adapters, 05-35 ask how, 05-36 linter condition, 05-46 status"
provides:
  - "docs/reference/what-atlas-checks.md: built-in rules, proven uses, guards, each moment of a check with its gaps, unchecked reasons, the linter, where facts come from"
  - "docs/reference/rule-files.md: folders, types, keys, API keys, approval, drafts, precedence, the shared folder, problems and six examples"
  - "README, limitations page and integration page say that rules exist, what is downloaded and what stays unchecked"
affects: [05-43]

actuals:
  tokens: 9000
  tasks: 2
  commits: 4
commits: 4
plan_head_before: 9242d80e2760fae8c6e3bf935dfb7764b0437a87
plan_head_after: ad2de68bb6c314e3ed46080f9edd3094b8e48fcd

tech-stack:
  added: []
  patterns:
    - "Reference pages hold facts only; each example of a rule file is checked with the concept readers"

key-files:
  created:
    - docs/reference/what-atlas-checks.md
    - docs/reference/rule-files.md
  modified:
    - README.md
    - docs/reference/alpha-limitations.md
    - docs/AGENT-INTEGRATION.md

key-decisions:
  - "The pages describe the behaviour of the code, also where it is narrower than the plan notes suggest: the linter condition holds for ask only, so a gsd-atlas check that an agent runs in a shell is not held to it."
  - "The README links the CLI reference for git-hook install, because no how-to page for it exists yet."

patterns-established: []

requirements-completed: [PROF-06, RULE-02, RULE-08, INTG-01]

coverage:
  - id: D1
    description: "Reference page of what Atlas checks, with one row for each guard form and each unchecked reason"
    requirement: "PROF-06"
    verification:
      - kind: other
        ref: "node --test scripts/docs-reference.test.ts and the GUARD_FORMS title check of Task 1; a title check of every UNCHECKED_REASONS entry"
        status: pass
    human_judgment: true
    rationale: "No test compares the prose with the behaviour of the code"
  - id: D2
    description: "Reference page of the rule file format with six examples"
    requirement: "RULE-02"
    verification:
      - kind: other
        ref: "the concept reader check of Task 2; a one-off loadBundle and readDraft run over the six examples"
        status: pass
    human_judgment: true
    rationale: "The examples are read by the code, the key tables are not"
  - id: D3
    description: "README, limitations page and integration page match the phase's behaviour"
    requirement: "RULE-08"
    verification:
      - kind: other
        ref: "node --test scripts/docs-reference.test.ts"
        status: pass
    human_judgment: true
    rationale: "The statements about the Codex installer depend on plan 05-37, which is not in this worktree"

duration: 9min
completed: 2026-12-23
status: complete
---

# Phase 5 Plan 41: What Atlas checks and the format of rule files Summary

Two reference pages say what a change is checked against at each moment, what stays unchecked and how a rule file is written; the README and the limitations page no longer say that no rules exist.

## Performance

- Tasks: 2 of 2
- Files: 2 created, 3 modified

## Commits

| Commit | Subject |
| --- | --- |
| 38afa7e | docs(05-41): what Atlas checks |
| 11cc30a | docs(05-41): the format of rule files |
| e42b250 | docs(05-41): say what the platform and folder keys of a rule do |
| ad2de68 | docs(05-41): say where the linter loads the project's configuration |

## Verification

- Task 1 verify: passed (29 of 29 docs reference tests, 11 guard titles present, `.tsx` present). All 17 unchecked reasons have a row.
- Task 2 verify: passed (29 of 29, six examples accepted by the readers).
- `npm run lint`, `npm run typecheck`, `npm run schema:check`: passed.
- `npm test` not run; the orchestrator runs the full suite.
- The behaviour described was read from the source. No hook, commit or CI run was made end to end for this plan.

## Deviations from Plan

1. `docs/AGENT-INTEGRATION.md` is outside `files_modified`. The dispatch notes asked for its hook list to be corrected. The hook table now lists the Bash, Xcode and Stop hooks and names the Codex hooks. Two sentences next to it that said no rules and no commit or CI backstop exist were corrected.
2. Two correction commits follow the two task commits. They fix statements that a second reading against the code showed to be wrong or missing.
3. The pages say that `gsd-atlas init` installs the Codex hooks. That is plan 05-37 of the same wave, and the statement was not checked against its code.

## Found in the code, not changed

- A check does not read `x-atlas-platforms`: a rule for another platform is still judged on Node code (`src/rulebook/authored.ts:67`). `ask how` and `status` do filter by it.
- A file named in the `folders` of a check matches nothing when judged (`src/rulebook/authored.ts:72`), while `ask how` counts it as matching (`src/rulebook/authored.ts:171`).

The rule file page states both as they are. Changing either is a decision for a later plan.

## For later plans

- 05-43: `docs/how-to/confirm-the-environment-profile.md:71` and `docs/explanation/how-the-guide-hooks-and-resident-host-work-together.md:19` still say that no rules exist.
- 05-43: the README line for `gsd-atlas git-hook install` links the CLI reference and can point to a how-to page once one exists.
- Requirement ids were not marked in `REQUIREMENTS.md`: they are shared with other plans and are settled after the wave is merged.

## Known Stubs

None.

## Self-Check: PASSED

The five files and the four commits were found.
