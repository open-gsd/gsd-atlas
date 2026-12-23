---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 16
subsystem: infra
tags: [hooks, latency-report, ci, okf, alpha-verdicts, node-test]

requires:
  - phase: 04-01
    provides: "The team's choices for the gate scripts (A to C), the verdict record location (D) and the meaning of cold and warm (E)"
  - phase: 04-12
    provides: "The SessionStart command hook that the measurement runs"
  - phase: 04-21
    provides: "What was deleted and kept, and the last commit that held the removed scripts"
provides:
  - "scripts/hook-roundtrip.ts: cold and warm round trip of the PreToolUse http hook and the SessionStart command hook, printed and compared with nothing"
  - "A report-only step in the test job, held report-only by scripts/ci-config.test.ts"
  - "Thirteen draft verdict records under okf/decisions/, checked by scripts/alpha-verdicts.test.ts"
  - "Section 4 of docs/AGENT-INTEGRATION.md following ADR 31 (Proposed)"
affects: [05, verify-work, alpha-evaluation]

# tokens: chars/4 over the whole diff of the four task commits.
actuals:
  tokens: 14039
  tasks: 2
  commits: 4
commits: 4
plan_head_before: 853aac0e4549f0a79ff7f983198cd1dcd186e039
plan_head_after: d47c7fcc89a4908107c994094203124fa19e6a86

tech-stack:
  added: []
  patterns:
    - "A measurement that runs in CI is a report step with continue-on-error, and a shape test holds it there"
    - "A verdict proposal is a draft OKF Decision concept with no verified entry"

key-files:
  created:
    - scripts/hook-roundtrip.ts
    - scripts/hook-roundtrip.test.ts
    - scripts/alpha-verdicts.test.ts
    - okf/decisions/alpha-verdict-host.md
    - okf/decisions/alpha-verdict-host-client.md
    - okf/decisions/alpha-verdict-mcp-shim.md
    - okf/decisions/alpha-verdict-cli.md
    - okf/decisions/alpha-verdict-bin.md
    - okf/decisions/alpha-verdict-query.md
    - okf/decisions/alpha-verdict-project-model.md
    - okf/decisions/alpha-verdict-command-runner.md
    - okf/decisions/alpha-verdict-fact-store.md
    - okf/decisions/alpha-verdict-facts.md
    - okf/decisions/alpha-verdict-lint.md
    - okf/decisions/alpha-verdict-ci-gates.md
    - okf/decisions/alpha-verdict-skills.md
  modified:
    - .github/workflows/ci.yml
    - scripts/ci-config.test.ts
    - docs/AGENT-INTEGRATION.md

key-decisions:
  - "The measurement indexes a temporary repository first, so the cold call includes opening the tenant"
  - "src/tenant/ gets no record of its own: the plan lists thirteen parts, and the host record covers tenant, which PRD section 11 groups with it"
  - "The skills verdict is keep: PRD section 11 says rewrite, which is not one of the four verdicts, and the record asks the team about it"

patterns-established:
  - "A cold hook figure is the first call to a freshly started host; the time to start the host is in neither figure"

requirements-completed: [GUIDE-16, FOUND-07, FOUND-01]

coverage:
  - id: D1
    description: "The hook round trip script reports cold and warm figures for both hooks, exits 0 whatever they are, and leaves no host or temporary folder behind"
    requirement: GUIDE-16
    verification:
      - kind: integration
        ref: "scripts/hook-roundtrip.test.ts"
        status: pass
      - kind: other
        ref: "node scripts/hook-roundtrip.ts --samples 5"
        status: pass
    human_judgment: false
  - id: D2
    description: "CI runs the measurement as a report step that cannot become a gate"
    requirement: GUIDE-16
    verification:
      - kind: unit
        ref: "scripts/ci-config.test.ts#the hook round trip step is a report, never a gate"
        status: pass
    human_judgment: true
    rationale: "The step has not run on the Linux or macOS runners: nothing was pushed"
  - id: D3
    description: "Each of the thirteen touched alpha parts has one draft verdict record with evidence and open questions"
    requirement: FOUND-07
    verification:
      - kind: unit
        ref: "scripts/alpha-verdicts.test.ts"
        status: pass
    human_judgment: true
    rationale: "Only the Open GSD team can say whether a proposed verdict is right"
  - id: D4
    description: "Section 4 of docs/AGENT-INTEGRATION.md describes one behavior on every surface, fail open and advising only"
    requirement: FOUND-07
    verification:
      - kind: unit
        ref: "scripts/alpha-verdicts.test.ts#the agent integration doc describes no enforcement modes"
        status: pass
    human_judgment: false

duration: 90min
completed: 2026-12-22
status: complete
---

# Phase 4 Plan 16: Hook round trip report and alpha verdict records Summary

**A report-only measurement of both Claude Code hooks' cold and warm round trip, and thirteen draft verdict records for the Open GSD team, one for each alpha part the plan lists.**

## Performance

- **Duration:** about 90 min
- **Completed:** 2026-12-22
- **Tasks:** 2 of 2
- **Files:** 19 across the four task commits

## Task Commits

| Task | RED | Implementation |
|---|---|---|
| 1: Hook round trip report (tracer) | edec287 | e6f672e |
| 2: Alpha verdict records and the doc | 854e8eb | d47c7fc |

e6f672e has the type `test(04-16)`, as the plan sets it, although it adds the script and the CI step. A check that looks only for `feat` or `fix` will not count it.

## TDD record

- Task 1 RED: 55 tests, 4 failed. `check tdd-red-evidence` returned RED_EVIDENCE_OK for `the hook round trip step is a report, never a gate`. The case that looks for a time bound in the script passed against the stub, as a test of something that must never appear does.
- Task 1 GREEN: 55 of 55, none skipped.
- Task 2 RED: 19 tests, 19 failed. RED_EVIDENCE_OK for `host has one draft verdict record with evidence`.
- Task 2 GREEN: 47 of 47 in `scripts/alpha-verdicts.test.ts` and `scripts/docs-reference.test.ts`.

## Verification

| Command | Result |
|---|---|
| `node --test scripts/hook-roundtrip.test.ts scripts/ci-config.test.ts && node scripts/hook-roundtrip.ts --samples 5` | exit 0; run again after the commit for the tracer gate, same result |
| `node --test scripts/alpha-verdicts.test.ts scripts/docs-reference.test.ts && npm test` | exit 0; full suite 5499 tests, 5496 pass, 0 fail, 3 skipped, run once |
| `npm run lint && npm run typecheck && npm run schema:check` | all exit 0 |
| `grep -c "hook-roundtrip" .github/workflows/ci.yml` | 1 |
| `grep -ciE "advise, enforce\|enforcement mode" docs/AGENT-INTEGRATION.md` | 1 before the edit, 0 after |
| `ls okf/decisions/alpha-verdict-*.md` | 13 files |
| Resident hosts left from this worktree | none |

## Local figures

A report, not targets. Node v26.13.1, darwin arm64, 2026-12-22, with the machine under heavy load (load averages about 112, 88 and 75). Milliseconds.

| Samples | Hook | Cold | Warm p50 | Warm p90 | Warm p99 |
|---|---|---|---|---|---|
| 20 | PreToolUse (`http`) | 108.58 | 33.32 | 44.57 | 60.04 |
| 20 | SessionStart (command) | 424.31 | 349.77 | 368.73 | 413.24 |
| 5 | PreToolUse (`http`) | 100.16 | 32.58 | 39.11 | 39.11 |
| 5 | SessionStart (command) | 393.10 | 382.55 | 448.60 | 448.60 |

- No SessionStart run gave up on the host (`unanswered` 0).
- The script measures the TypeScript source run by Node, not the built `dist/`.
- PreCompact is not measured; the plan does not ask for it.

## okf/ folder check

`okf/` is new. The `files` list in `package.json` does not include it, so it is not published. The type check, lint and test globs cover `src` and `scripts` only. The ADR reader looks in `docs/adr`, `docs/adrs`, `doc/adr` and `adr` for numbered files, so it does not read these. The environment profile is read only from `okf/atlas/environment-profile.md`, which this plan does not create. The full suite passes with the folder present.

## Deviations from Plan

**1. Two lines of section 5 of docs/AGENT-INTEGRATION.md changed**
- **Found during:** Task 2
- **Issue:** The plan says to change section 4 only, and its acceptance check needs no match for `advise, enforce` in the whole file. Section 5 had one.
- **Fix:** The two lines that named the old per-repository settings now say "hooks off and with hooks on". Nothing else in section 5 changed.
- **Commit:** d47c7fc

**2. [Rule 2] Two additions beyond the plan's shapes**
- `session_start_command.unanswered` in the report counts runs where the command hook gave up and failed open. Without it, a fast figure could stand for a run that was never answered.
- The CI step has `timeout-minutes: 10`, which only ends a hung run.
- **Commit:** e6f672e

## Outstanding human check

- The Open GSD team reads the thirteen draft records. None has a `verified` entry.

## Open questions and follow-ups (not done here)

- Each record lists its own `open_questions`.
- Research Open Question 10 also suggests showing these figures in `status`. The plan does not ask for it and it is not built.
- Sections 2 and 3 of docs/AGENT-INTEGRATION.md still mention a policy mode and `references/policy.md`, and section 1 still names the old gates. The plan leaves them.
- `scripts/ci-config.test.ts` now allows exactly one optional step in the test job, the report.
- The CI step has not run on a runner yet.

## Known Stubs

None.

## Threat Flags

None. The script starts a host in temporary HOME, XDG and Atlas folders on a free loopback port and stops it, also on failure.

## Self-Check: PASSED

- FOUND: scripts/hook-roundtrip.ts, scripts/hook-roundtrip.test.ts, scripts/alpha-verdicts.test.ts
- FOUND: 13 records under okf/decisions/
- FOUND: edec287, e6f672e, 854e8eb, d47c7fc
