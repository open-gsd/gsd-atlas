---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 14
subsystem: host
tags: [session-ledger, rule-exceptions, sdk-catalog, offline, sqlite]

requires:
  - phase: 06-13
    provides: the current state of the host and its test overrides
provides:
  - The exceptions a person is to review are kept in the session ledger and listed again after a restart of the host
  - With the download turned off, `rules refresh` removes a damaged catalog and builds the TypeScript facts into a new one
affects: [06-39]

actuals:
  tokens: 66900
  basis: touched
  tasks: 2
  commits: 4
plan_head_before: 3f4af9a5373ae4d50ec5baf07fc7bda646112fcf
plan_head_after: 815cef0028818065995a30ee77b2225992b0e1ed

tech-stack:
  added: []
  patterns:
    - The host gives a module a lazy, narrow view of the session ledger (`ReviewStore`), which opens only a ledger that exists

key-files:
  created:
    - scripts/review-restart-e2e.test.ts
  modified:
    - src/guide/ledger.ts
    - src/guide/ledger.test.ts
    - src/host/rules.ts
    - src/host/rules.test.ts
    - src/host/guide.ts
    - src/host/host.ts
    - src/host/facts.ts
    - src/host/facts.test.ts
    - src/cli/rules.ts
    - src/cli/rules.test.ts
    - docs/reference/cli.md

key-decisions:
  - "Only the host's own view of a worktree, with a commit that could be read, reads or writes the kept list. A check with another shared folder or commit has a memory entry of its own."
  - "Reading the rules opens a ledger that exists and makes none, so `status` still writes no new file."
  - "With the download off, `rules refresh` of a catalog that needs nothing replies as before. A catalog that cannot be opened for another reason is now reported as `catalog_unavailable` (exit 2)."

requirements-completed: [MAP-08]

coverage:
  - id: D1
    description: "An exception to review is still listed after a restart of the host"
    requirement: "MAP-08"
    verification:
      - kind: integration
        ref: "src/host/rules.test.ts#exceptions to review survive a restart"
        status: pass
      - kind: e2e
        ref: "scripts/review-restart-e2e.test.ts#an exception to review is still listed by the host after a restart"
        status: pass
    human_judgment: false
  - id: D2
    description: "A change of the rules empties the list in memory and in the file; worktrees keep their own lists; a ledger that fails leaves the list in memory"
    requirement: "MAP-08"
    verification:
      - kind: integration
        ref: "src/host/rules.test.ts#a change of the rules empties the list, in memory and in the file, also one made while no host ran"
        status: pass
      - kind: integration
        ref: "src/host/rules.test.ts#two worktrees of one repository keep their own lists"
        status: pass
      - kind: integration
        ref: "src/host/rules.test.ts#a ledger that can not be opened or written leaves the list in memory"
        status: pass
    human_judgment: false
  - id: D3
    description: "A version 3 ledger opens, keeps its verdicts and gets the table"
    requirement: "MAP-08"
    verification:
      - kind: unit
        ref: "src/guide/ledger.test.ts#a version 3 ledger keeps its verdicts, gets the table of reviews, and no later open runs a step"
        status: pass
    human_judgment: false
  - id: D4
    description: "With the download off, a damaged catalog is repaired from what the repository installed, a sound or absent one stays, and nothing is requested"
    requirement: "MAP-08"
    verification:
      - kind: integration
        ref: "src/host/facts.test.ts#a damaged catalog is repaired with the download off"
        status: pass
      - kind: integration
        ref: "src/host/facts.test.ts#with the download off a sound catalog stays as it is, and where there is none none is made"
        status: pass
      - kind: integration
        ref: "src/host/facts.test.ts#a refresh by a person repairs a damaged catalog with the download off, from what the repository installed"
        status: pass
    human_judgment: false
  - id: D5
    description: "The command says what it did and what stays missing, and names the setting"
    requirement: "MAP-08"
    verification:
      - kind: unit
        ref: "src/cli/rules.test.ts#a repaired catalog is named, with what was built and what is missing while the download is off"
        status: pass
    human_judgment: false

duration: 17min
completed: 2026-12-30
status: complete
---

# Phase 6 Plan 14: Reviews survive a restart, and a damaged catalog is repaired without a download Summary

**Ledger step 4 keeps the ids of the exceptions to review per repository and worktree, and `rules refresh` with the download off now replaces a damaged SDK catalog with one built from the installed compiler and type packages.**

## Performance

- Duration: about 17 min
- Tasks: 2 of 2
- Files: 12 changed

## Task commits

1. Task 1: exceptions to review are kept in the ledger
   - `37987440` test (RED)
   - `5e02361e` fix (GREEN)
2. Task 2: `rules refresh` repairs a damaged catalog without a download
   - `48191cdd` test (RED)
   - `815cef00` fix (GREEN)

## TDD record

- Task 1 RED: 10 tests failed on their assertions across the ledger, rules and end-to-end files. `check tdd-red-evidence` gave RED_EVIDENCE_OK for `exceptions to review survive a restart`: the new keeper listed nothing where `repo/old` was expected. The end-to-end case listed `repo/wobble` before the restart and nothing after it.
- Task 2 RED: 7 tests failed. RED_EVIDENCE_OK for `a damaged catalog is repaired with the download off`: the answer was `{"off":true}` alone.
- One assertion of the CLI case was tightened in the GREEN commit (`nothing` to `nothing to build it from`), since the older line also holds "nothing".

## Verification

- Task 1 verify (ledger and rules tests, typecheck, lint): 64 pass, 0 fail, typecheck and lint clean.
- Task 2 verify (facts, CLI rules and docs-reference tests, typecheck, lint): 98 pass, 0 fail, typecheck and lint clean.
- `src/host`, `src/guide`, `src/cli`, `src/lint`, `src/bin`, `docs-reference`, and the rules, review-restart, escalation and verdict-parity end-to-end scripts: 1756 pass, 0 fail, 0 skipped (with a temporary `node_modules` link, removed after).
- `npm run schema:check`: current. `npm test` was not run.

## Deviations from Plan

**1. [Rule 3 - Blocking] `src/host/host.ts` and `src/host/guide.ts` changed**
- The plan's files do not include them, but the rules keeper had no way to reach the ledger. `HostGuide.keptLedger()` gives it, and the host passes it in. The first form of it made a ledger file on `status`, which `status-guide.test.ts` caught, so it opens only a ledger that exists.

**2. [Rule 2 - Correctness] Other views and unread commits leave the kept list alone**
- A check with another shared folder shared the memory entry of the worktree and would have emptied the list. A commit that git could not give would have done the same after a restart.

**3. [Rule 2 - Correctness] `docs/reference/cli.md` and a new end-to-end test**
- The reference names the new behaviour and the `repaired` field. `scripts/review-restart-e2e.test.ts` proves the wiring through the real bins, which the unit tests do not.

**4. `RulesRequestDeps.readingOf` and `refresh(range, project)`**
- Building the TypeScript facts needs the repository and its profile, which `refresh` did not get.

**5. Existing tests changed on purpose**
- The ledger's schema versions (3 to 4, newer 4 to 5), and the keeper's answer with the download off (`{ off: true }` now also has `repaired` and the three empty lists). The reply of the host for a sound catalog is unchanged.

## Known limits

- A catalog that was removed gets no new copy of the rules until the rules change or the host restarts: the rules keeper remembers what it last wrote. This was so before for a refresh with the download on. The rules that judge are read from the files, not from that copy.
- A change of a rule file's times alone, such as a checkout that rewrites it, empties the list, as it already did in memory.
- Rows of a worktree that was removed stay in the ledger.
- Without a confirmed profile, or without an installed compiler, a repair builds nothing and the command says so.
- `rules refresh` still prints "reading Node's API data from nodejs.org" on stderr before the host answers that the download is off.

## For later work

- The last two items of the limits above could go into the pending todo list.
- `docs/reference/what-atlas-checks.md` does not say that the list of exceptions to review survives a restart.

## For later plans

- The ledger is at schema version 4. Plan 06-39 adds step 5.
- `Ledger.exceptionReviews`, `Ledger.setExceptionReviews`, `ReviewStore`, `RuleSetsOptions.reviews`, `HostGuide.keptLedger`, `FactsProject`, `FactsRefresh.repaired`.

## Self-Check: PASSED
