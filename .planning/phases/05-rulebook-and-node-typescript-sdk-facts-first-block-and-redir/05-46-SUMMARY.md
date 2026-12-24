---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "46"
subsystem: host
tags: [status, session-context, rules, facts, ledger, codex, claude-code]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "05-25 rule sets and their reports in the resident host, 05-27 open breaks, 05-34 hook adapters, 05-35 GuideDeps and ComposeGuideOptions.asking"
provides:
  - "ruleStatus: one summary of rules, facts and failures, which writes nothing and starts no download"
  - "GuideStatus.rules and GuideStatus.surfaces, printed by gsd-atlas status and carried by atlas_status, also beside not_indexed"
  - "rules counts, facts state, open breaks and the one-time rules_in_force notice in the session context"
affects: [05-43]

actuals:
  tokens: 18300
  tasks: 3
  commits: 6
commits: 6
plan_head_before: db2eac61d587739968719960931f4265e7c9e65c
plan_head_after: 7443b67b907e5386a2e22f8d681294cf7e191a90

tech-stack:
  added: []
  patterns:
    - "A one-time notice is marked in the ledger only after its reply was delivered, as an outage is settled"
    - "status reads the ledger and the catalog only when their files exist, so asking makes neither"

key-files:
  created:
    - src/host/rule-status.ts
  modified:
    - src/host/guide.ts
    - src/host/host.ts
    - src/host/profile-reading.ts
    - src/host/status-guide.test.ts
    - src/guide/context.ts
    - src/guide/context.test.ts
    - src/guide/tell.ts
    - src/guide/guide.ts
    - src/guide/blocks.ts
    - src/guide/index.ts
    - src/query/types.ts
    - src/query/status.ts
    - src/query/status.test.ts
    - src/query/index.ts

key-decisions:
  - "The session context holds counts, fixed sentences and Atlas's own source names; rule file names are named by status only (T-05-78). The open findings name the session's own files, cleaned, at most 20."
  - "The notice goes with a session start only, never a compaction, so it is not noted as told in a reply an agent may not show."
  - "A profile confirmed by the running version is noted as told without a notice, so a later upgrade does not say the rules are new."
  - "A mark of an agent host counts only for an event of origin hook, so last_seen can be up to a minute old."

requirements-completed: [RULE-15, RULE-16, RULE-06]

coverage:
  - id: D1
    description: "status names every unreadable rule file, what waits for approval, exceptions to review or ended, the facts' state and each failed source"
    requirement: RULE-15
    verification:
      - kind: integration
        ref: "src/host/status-guide.test.ts#every unreadable rule file is named"
        status: pass
      - kind: unit
        ref: "src/query/status.test.ts#an exception whose fact changed is listed for review"
        status: pass
    human_judgment: false
  - id: D2
    description: "A session is told once that the rules are in force, when the facts are there and the reply arrived"
    requirement: RULE-06
    verification:
      - kind: integration
        ref: "src/host/status-guide.test.ts#the notice is given once, when the facts are there"
        status: pass
      - kind: integration
        ref: "src/host/status-guide.test.ts#a notice whose reply was lost is given again, and two replies on their way carry it once"
        status: pass
    human_judgment: false
  - id: D3
    description: "status says not seen yet for Claude Code and Codex until a hook call of each arrived, then when it was last seen"
    requirement: INTG-01
    verification:
      - kind: integration
        ref: "src/host/status-guide.test.ts#Codex is not seen yet until its first hook call"
        status: pass
      - kind: integration
        ref: "src/host/status-guide.test.ts#only a hook marks an agent host, also with an event already answered"
        status: pass
    human_judgment: false

duration: 17min
completed: 2026-12-23
status: complete
---

# Phase 5 Plan 46: Status, Session Context and Agent Hosts Summary

`status` now says which rules are in force, what cannot be read, where Node's facts stand and whether Claude Code or Codex hooks were ever heard, and a session is told once that rules now block.

## Task Commits

1. **Task 1: one summary of rules, facts and failures** - `5b7c9cc` (test), `9edded2` (feat)
2. **Task 2: session context and the one-time notice** - `6a6083e` (test), `316f1f2` (feat)
3. **Task 3: not seen yet** - `ef0892c` (test), `7443b67` (feat)

## Verification

- The three task verify commands passed with typecheck and lint: 82, 123 and 98 tests.
- The guide, query, host, cli, hook-adapters and lint tests, `scripts/docs-reference.test.ts`, the hook end-to-end tests and the verdict parity test passed together: 1710 tests, none skipped.
- `npm run schema:check` passed. `npm test` was not run, as the dispatch brief directed.

## Deviations from Plan

No bug needed an auto-fix. These changes are outside `files_modified`, each the smallest one found for the plan's behaviour:

- `src/host/host.ts`: `guideStatus` takes the whole resolved repository and adds `guide.statusParts`; `composeGuide` gets the facts keeper and the version. Plan 05-36 edits this file too.
- `src/host/profile-reading.ts`: `confirmedBy` reads which Atlas version confirmed the profile in force.
- `src/guide/guide.ts`: the `ruleNews` port. `src/guide/blocks.ts`: `oneLine` is exported. `src/guide/index.ts` and `src/query/index.ts`: two type exports.
- `ComposeGuideOptions.openLedger`: a seam for the tests of the minute limit and of a ledger that cannot be written.

## TDD Gate Compliance

Each task has a `test(05-46)` commit before its `feat(05-46)` commit. A RED evidence record for each passed `check tdd-red-evidence`.

## Known Limits

- Exceptions to review are kept in the memory of the host and set by judgements, so after a restart `status` lists none until an edit is judged.
- The notice compares version strings. A profile confirmed by a build without rules that has the same version string as the build with rules gets no notice, so the release that brings the rules needs a new version.
- `docs/reference/cli.md` (the `status` section) and `docs/reference/mcp.md` (the `guide` fields) do not describe `rules`, `surfaces` or the new session context lines. This plan did not edit them.
- INTG-01 stays pending: the ready-ids gate reports it blocked by another plan.

## Known Stubs

None.

## Self-Check: PASSED

- `src/host/rule-status.ts` exists.
- Commits `5b7c9cc`, `9edded2`, `6a6083e`, `316f1f2`, `ef0892c` and `7443b67` are in the history of HEAD.
