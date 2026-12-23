---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 18
subsystem: cli
tags: [typescript, cli, environment-profile, confirmation, resident-host]

requires:
  - phase: 04-resident-guide-hook-path-and-environment-profile
    provides: "profile_preview, profile_confirm and profile_status on the resident host (04-10); Q7.human_id = typed (04-19)"
provides:
  - "gsd-atlas profile [--json]: proposal with evidence, conflicts, difference and status"
  - "gsd-atlas profile confirm [--set field=value]: person-only confirmation with a typed id and the preview hash"
  - "CliIo.stdoutIsTTY"
affects: [04-12, 04-13, 04-20, 04-21]

status: complete
actuals:
  tokens: 11300
  tasks: 1
  commits: 2
commits: 2
plan_head_before: 183561489aa38f1adf044390110e88c7dd621c1d
plan_head_after: bb8b902005cd7127cca4a5f7e11634466d443db8

tech-stack:
  added: []
  patterns:
    - "A CLI command reads host replies through zod looseObject schemas and escapes every repository value"

key-files:
  created:
    - src/cli/profile.ts
    - src/cli/profile.test.ts
    - scripts/profile-cli-e2e.test.ts
  modified:
    - src/cli/index.ts
    - src/cli/tool-commands.ts
    - src/bin/cli-main.ts
    - src/bin/gsd-atlas.ts
    - docs/reference/cli.md

key-decisions:
  - "profile confirm without a terminal exits 1, the usage code the plan names; allow and diagnostics exit 2 for the same case"
  - "profile --json prints both host envelopes unchanged, status then preview, one per line"
  - "The CLI keeps its own copy of the editable field list; an end-to-end test compares it with the Rulebook's"

requirements-completed: [PROF-01, PROF-03, PROF-07]

coverage:
  - id: D1
    description: "profile shows each field with its evidence, the @types/node conflict, the status and the difference from a confirmed profile"
    requirement: PROF-01
    verification:
      - kind: unit
        ref: "src/cli/profile.test.ts#shows each field with its value and evidence, the conflict and the unconfirmed status"
        status: pass
      - kind: e2e
        ref: "scripts/profile-cli-e2e.test.ts#a person sees the proposal, confirms it at a terminal, and then sees a changed input"
        status: pass
    human_judgment: false
  - id: D2
    description: "profile confirm sends nothing without a terminal and writes only with the preview hash and a typed id"
    requirement: PROF-03
    verification:
      - kind: unit
        ref: "src/cli/profile.test.ts#no terminal, no confirmation"
        status: pass
      - kind: unit
        ref: "src/cli/profile.test.ts#person confirms at a terminal with the preview hash"
        status: pass
    human_judgment: false
  - id: D3
    description: "A person runs both commands on a gsd-core checkout and reviews the written concept and its git diff"
    requirement: PROF-03
    verification: []
    human_judgment: true
    rationale: "Not run. It needs a person at a real terminal on a gsd-core checkout; the automated tests fake the terminal and use the core-like fixture."

duration: 10min
completed: 2026-12-22
---

# Phase 4 Plan 18: Profile commands Summary

`gsd-atlas profile` shows the proposed environment profile with the file, key and written value behind each field, and `gsd-atlas profile confirm` writes it after a person at a terminal types an id.

## Commits

| Task | RED | GREEN |
|------|-----|-------|
| 1: profile and profile confirm (tracer) | 8bbd067 | bb8b902 |

## TDD Gate Compliance

RED: 17 of 19 cases of `src/cli/profile.test.ts` failed because the command did not exist. `check tdd-red-evidence` returned `RED_EVIDENCE_OK` for `person confirms at a terminal with the preview hash`; the case ran and failed on its exit-code assertion. GREEN followed. No refactor commit.

## Verification

| Command | Result |
|---------|--------|
| `node --test src/cli/profile.test.ts src/cli/cli.test.ts` | 46 of 46 pass |
| `node --test scripts/profile-cli-e2e.test.ts` | 2 of 2 pass |
| `node --test scripts/docs-reference.test.ts scripts/skills.test.ts` | 43 of 43 pass |
| `npm run typecheck`, `npm run lint`, `npm run schema:check` | exit 0 |
| `npm test` | exit 0: 5350 tests, 5347 pass, 0 fail, 3 skipped |

The skills name `gsd-atlas profile confirm`, which matches the command.

## Outstanding: the plan's human check

The tracer's `<verify>` carries a `<human-check>`, which under the tracer feedback gate would stop for a checkpoint. The plan has no task after the tracer for the gate to protect, so the plan was completed and the check is left for end-of-phase verification (D3). It has not been run.

## Deviations from Plan

**1. [Rule 3 - Blocking] `src/cli/tool-commands.ts`.** The command table, not `index.ts`, holds commands, flags and usage lines. Added the two commands, `--json`, `--set` and the two-word name `profile confirm`. Commit bb8b902.

**2. [Rule 2 - Missing] Standard output must be a terminal.** The existing `isTTY` covers standard input and standard error. T-04-35 also asks for standard output, so `CliIo.stdoutIsTTY` was added and set in `src/bin/gsd-atlas.ts` through `src/bin/cli-main.ts`. Commit bb8b902.

**3. [Rule 2 - Missing] CLI reference.** `docs/reference/cli.md` has both commands, both flags, the new diagnostic rows and the limit of the terminal check. Commit bb8b902.

**4. [Rule 2 - Missing] End-to-end test.** `scripts/profile-cli-e2e.test.ts` runs the real bin and resident host on a temporary copy of the fixture, with only the terminal faked. An import boundary keeps such a test out of `src/cli`. Commit 8bbd067.

## Notes

- The terminal check is in the CLI process and the origin is declared by the client, as the plan's threat model states (T-04-18, T-04-35). Pull-request review of the OKF file is the backstop.
- Confirming again does not carry earlier `--set` values forward; the difference is shown before the question.
- No confirmed profile was created for gsd-atlas. Confirmations ran only in temporary repositories.

## Other work worth doing

- `scripts/docs-reference.test.ts` reads a guide's `gsd-atlas profile confirm --set` as the `profile` command and would refuse `--set`. No guide shows it today.
- `docs/reference/cli.md` still says each command runs the Host inside its own process, which is no longer so for most commands.

## Known Stubs

None.

## Self-Check: PASSED

The three created files exist, and both commits are ancestors of HEAD.
