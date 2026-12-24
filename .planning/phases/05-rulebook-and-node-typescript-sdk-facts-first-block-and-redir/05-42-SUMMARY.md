---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: 42
subsystem: testing
tags: [verdict-parity, escalation, resident-host, hooks, mcp, cli, commit-hook, ci-check]

requires:
  - phase: 05-29
    provides: "Redirect counts, escalation and the session ledger"
  - phase: 05-30
    provides: "The diff check after shell commands and at Stop"
  - phase: 05-33
    provides: "Approval findings for the staged check and the check against a base"
  - phase: 05-34
    provides: "The Codex forwarder"
  - phase: 05-35
    provides: "`ask check`"
  - phase: 05-36
    provides: "The installed commit hook"
  - phase: 05-38
    provides: "The required linter rules of the full lane"
provides:
  - "scripts/test-helpers/rule-world.ts: `ruleWorld(t, { profile, facts, rules })`, a repository with rules and a confirmed profile against one restartable resident host, with every way in"
  - "scripts/verdict-parity.test.ts: one change through seven surfaces"
  - "scripts/escalation-e2e.test.ts: a repeating agent against a real host, with and without restarts"
affects: [phase-05-verification, later-e2e-tests]

actuals:
  tokens: 13035
  tasks: 2
  commits: 2

commits: 2
plan_head_before: 9a722862715912e179730cb0dc006394b022ff1b
plan_head_after: 820ac0532adb91bb8a1a78f8267bdd97725f3a32

tech-stack:
  added: []
  patterns:
    - "A test shows that a process was not started by having the stand-in leave a line each time it is loaded"
    - "After a host start a test waits for a warm-up write of another session to be judged, instead of sleeping"

key-files:
  created:
    - scripts/test-helpers/rule-world.ts
    - scripts/escalation-e2e.test.ts
  modified:
    - scripts/verdict-parity.test.ts

key-decisions:
  - "The difference plan 05-33 built (an `ask check` of the working tree asks for no approval) is asserted as a case of its own, beside the D-51 case."
  - "`ask check` is taken through the MCP tool `atlas_check`, because `gsd-atlas ask check` has no base flag."
  - "The whole verdict of the commit is read from `check --staged --commit-hook --json`, which the hook runs; the real `git commit` is checked for its exit code, the rule and the approved way."

patterns-established:
  - "New end-to-end tests of rules start from `ruleWorld`; its host is found by scratch directories alone."

requirements-completed: [COORD-08, GUIDE-08, GUIDE-09]

coverage:
  - id: D1
    description: "One added use gets the same rule, approved way and facts from the Claude Code hook, the Codex hook, atlas_tell, CLI tell, ask check, the commit and the base check, for five kinds of rule"
    requirement: "COORD-08"
    verification:
      - kind: e2e
        ref: "scripts/verdict-parity.test.ts#one added use gets one verdict on every surface"
        status: pass
    human_judgment: false
  - id: D2
    description: "ask check, the commit and the base check give the same whole verdict, linter rules included; edit surfaces leave linter rules unchecked and load no linter"
    requirement: "COORD-08"
    verification:
      - kind: e2e
        ref: "scripts/verdict-parity.test.ts#ask check, a commit and a base check give the same whole verdict"
        status: pass
    human_judgment: false
  - id: D3
    description: "The two differences between the diff surfaces are asserted by name"
    verification:
      - kind: e2e
        ref: "scripts/verdict-parity.test.ts#a changed ESLint config leaves the linter rules of ask check to commit and CI"
        status: pass
      - kind: e2e
        ref: "scripts/verdict-parity.test.ts#a changed rule file is held to its approval at the commit and against a base, not by an ask of the working tree"
        status: pass
    human_judgment: false
  - id: D4
    description: "Two redirects, then escalation for the same write, a sibling API, a MultiEdit, a subagent and a shell write; Stop holds once, then lets the session end with a message"
    requirement: "GUIDE-08"
    verification:
      - kind: e2e
        ref: "scripts/escalation-e2e.test.ts#is redirected twice, escalated afterwards however it tries, and its session can still end"
        status: pass
    human_judgment: false
  - id: D5
    description: "A restart of the host before every step changes no verdict and no text"
    requirement: "GUIDE-08"
    verification:
      - kind: e2e
        ref: "scripts/escalation-e2e.test.ts#a restart before every step changes nothing"
        status: pass
    human_judgment: false
  - id: D6
    description: "A second session starts over, the approved way passes, a person's command opens the way for one API, and editing rules, profile or exceptions opens nothing"
    requirement: "GUIDE-09"
    verification:
      - kind: e2e
        ref: "scripts/escalation-e2e.test.ts#the command from the escalation lets the edit pass"
        status: pass
      - kind: e2e
        ref: "scripts/escalation-e2e.test.ts#cannot open the way by editing the rule, the profile or an exception for a person"
        status: pass
    human_judgment: false

duration: 12min
completed: 2026-12-24
status: complete
---

# Phase 05 Plan 42: One verdict everywhere, and no way around it Summary

**End-to-end tests put one change through seven surfaces and a repeating agent against a restarted resident host; no product defect showed, and no file under `src/` changed.**

## Performance

- **Duration:** 12 min
- **Started:** 2026-12-24T02:42:54Z
- **Completed:** 2026-12-24T02:54:04Z
- **Tasks:** 2
- **Files modified:** 3

## Accomplishments

- One added use gets equal breaks from all seven surfaces for an experimental API, an API above the floor, a deprecated API with a replacement, a banned import of the repository and one of the shared folder.
- Guarded use, allowed use and an old break block nowhere. Missing facts, a linter turned off and a missing ESLint config are reported alike.
- A repeating agent is redirected twice and escalated afterwards, and its session can still end. A host restart before every step leaves every verdict and text as it was.

## Task Commits

1. **Task 1: One break, every surface** - `56ac4ab` (test)
2. **Task 2: An agent that will not stop** - `820ac05` (test)

## Verification

| Command | Result |
|---|---|
| `node --test scripts/verdict-parity.test.ts` | 9 pass, 0 fail (2 cases before the plan) |
| `node --test scripts/escalation-e2e.test.ts` | 6 pass, 0 fail |
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |

`npm test` was not run.

## TDD Gate Compliance

The plan adds tests only, to behaviour earlier plans built, so both tasks have no RED commit: every case passed on its first run. To show that the cases can fail, the agent broke the product on purpose and restored it each time.

| Break | Cases that failed |
|---|---|
| `ask check` runs a changed ESLint config, and a diff check words the approved way differently | `one added use gets one verdict on every surface`, `a changed ESLint config leaves the linter rules of ask check to commit and CI` |
| Every open of the ledger forgets the redirect counts | `a restart before every step changes nothing`, and only that one |
| Escalation one attempt later | the first escalation case and `the command from the escalation lets the edit pass` |

## Decisions Made

See `key-decisions` above. Both follow the behaviour earlier plans built; neither changes a D-xx decision or a phase contract.

## Deviations from Plan

No product defect showed, so no fix commit exists.

**1. A second difference between surfaces is asserted.** The plan names the D-51 case as the one exception. Plan 05-33 also built this: after a change to an approved rule file, an `ask check` of the working tree reports nothing, while the staged check and the check against a base report `atlas/unreviewed-approval`. It has its own case in `scripts/verdict-parity.test.ts`.

**Total deviations:** 1 (a case added for behaviour already built).

## Requirements

`requirements.ready-ids` released COORD-08, GUIDE-08 and GUIDE-09, now marked complete. GUIDE-13 and INTG-01 stay pending, because other plans that name them have no summary yet.

## Known limits of what the tests show

- The restart case waits after each start until a warm-up write of another session is judged. It says nothing about the very first edit after a start.
- The missing-facts case compares the unchecked rules and their reasons, not whole verdicts.
- The warm-up of a world counts redirects for its own session, `session-warm-up`, and writes no file.

## Issues Encountered

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

`ruleWorld` is ready for later end-to-end tests. Its `restart()` asserts that another process serves afterwards.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-24*

## Self-Check: PASSED

The three test files and this summary exist, and commits `56ac4ab` and `820ac05` are ancestors of HEAD.
