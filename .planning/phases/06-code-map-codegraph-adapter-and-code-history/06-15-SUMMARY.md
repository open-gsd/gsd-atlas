---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 15
subsystem: cli
tags: [init, codex-home, resident-host, user-config, fail-open]

requires:
  - phase: 04-resident-guide-hook-path-and-environment-profile
    provides: init for Codex and the resident host with its lifetime watch
  - phase: 06-code-map-codegraph-adapter-and-code-history
    provides: plan 06-16, the hook port range setting and the host's use of it
provides:
  - "init --remove changes only the Codex folder in use"
  - "HostLifetimeOptions.settings and settingsRead, and settingsDigests()"
  - "the resident host ends once nothing is in flight after config.json changed"
affects: [init, resident-host, hooks]

actuals:
  tokens: 9722   # chars/4 over the diff only; the files read and the test output were not counted
  tasks: 2
  commits: 4
plan_head_before: 3f4af9a5373ae4d50ec5baf07fc7bda646112fcf
plan_head_after: ddeff93421cf8065f063309915e06b23c757e298

tech-stack:
  added: []
  patterns:
    - "A test that changes settings under a live host either allows for a new host or gives the host a clock that does not move"

key-files:
  created: []
  modified:
    - src/cli/init.ts
    - src/bin/host-lifetime.ts
    - src/bin/gsd-atlas-host.ts
    - src/host/index.ts
    - docs/explanation/how-the-guide-hooks-and-resident-host-work-together.md
    - docs/how-to/write-a-rule-for-your-repository.md
    - docs/reference/cli.md

key-decisions:
  - "An MCP entry that 0.1.0-alpha.0 wrote to ~/.codex with CODEX_HOME set now stays on --remove; the reference page says how to take it out"
  - "A connected MCP server does not keep a host whose settings changed, as the plan says; until a client starts the next host, Claude Code's tool hooks are not answered"
  - "A host that ends for changed settings records the reason idle, so no record format changes"
  - "The settings digest is taken before the Host reads the file, so a change during the start counts too"

patterns-established: []

requirements-completed: [MAP-14]

coverage:
  - id: D1
    description: "init --remove with CODEX_HOME changes only the files of that folder, and a dry run names the same file"
    verification:
      - kind: integration
        ref: "src/cli/init.test.ts#remove with CODEX_HOME leaves the default folder alone"
        status: pass
      - kind: integration
        ref: "src/cli/init.test.ts#remove --dry-run names the file that the real run changes"
        status: pass
    human_judgment: false
  - id: D2
    description: "A changed user settings file ends the host once no request is in flight, and the next host reads it"
    verification:
      - kind: unit
        ref: "src/bin/host-lifetime.test.ts#a changed settings file ends the host once nothing is in flight"
        status: pass
      - kind: unit
        ref: "src/bin/host-lifetime.test.ts#waits for the request in flight to end"
        status: pass
      - kind: e2e
        ref: "scripts/host-hold-e2e.test.ts#a changed setting ends a held host, and the next tool call is answered by a host that reads it"
        status: pass
    human_judgment: false
  - id: D3
    description: "The pages say when a changed setting takes effect and what goes unchecked until then"
    verification:
      - kind: other
        ref: "node --test scripts/docs-reference.test.ts scripts/ste100.test.ts"
        status: pass
    human_judgment: true
    rationale: "The tests check the pages against the code, not whether the stated gap is acceptable to the team or clear to a reader."

duration: 17min
completed: 2026-12-30
status: complete
---

# Phase 6 Plan 15: Removal from the Codex folder in use, and changed settings Summary

**`init --remove` now changes only the Codex folder that `init` writes to, and the resident host ends after `config.json` changes, so the next host reads it without a manual restart.**

## Performance

- **Duration:** about 17 min
- **Started:** 2026-12-30T05:27:13Z
- **Completed:** 2026-12-30T05:43:55Z
- **Tasks:** 2
- **Files modified:** 13, and this summary

## Accomplishments

- With `CODEX_HOME` set, `--remove` no longer touches `~/.codex`. The second lookup is gone, and both ways use the one folder that `codexFolder` gives.
- The host compares a sha256 of `config.json` at each look, once a second. It ends when no request is in flight and the bytes differ, or the file was created or deleted. The same bytes written again change nothing.
- A file that is not valid ends the host once. The next host runs with the defaults and stays.

## Task Commits

1. **Task 1: init --remove respects CODEX_HOME** - `82387716` (test), `fede5f39` (fix)
2. **Task 2: the host follows changed user settings** - `81613d06` (test), `ddeff934` (feat)

## What goes unchecked after a settings change

The plan expects a client that holds the host to connect again. The hold in `src/host-client/hold.ts` rejoins a serving host within 30 seconds but starts none. A new host comes from the next request that can start one: an MCP tool call, a command, a Codex hook, or the session start or compaction of Claude Code.

Until then the `http` hooks of Claude Code (before and after a tool, and at Stop) reach nothing and fail open. Before this plan a connected MCP server kept them answered. This also happens when `init`, `gsd-atlas allow` or an editor writes the file. The end is recorded as `idle`, so the next session is told `host_stopped` when the old host had answered a session.

The explanation page says so. Whether the gap is acceptable, or the ending host should start its successor, is open for the Open GSD team.

## TDD Gate Compliance

Each `test` commit precedes its `fix` or `feat` commit. `check tdd-red-evidence` was run on the unit and integration target of each task before GREEN.

| Task | RED commit | Target test | Verdict | Semantic assessment |
|------|------------|-------------|---------|---------------------|
| 1 | `82387716` | remove with CODEX_HOME leaves the default folder alone | `RED_EVIDENCE_OK` | Failed on its assertion: a second `codex` entry removed the one in the default folder |
| 2 | `81613d06` | a changed settings file ends the host once nothing is in flight | `RED_EVIDENCE_OK` | Failed on its assertion: the host expired 0 times instead of once |

- Task 1: the two cases for the default folder (no variable, empty variable) passed before the change. They keep behaviour that was already right.
- Task 2: "stays when the file is written again with the same bytes" passed before the change, as it must. The case for a file that is not valid first passed in RED, because its wait reached the idle time. The wait was shortened before the RED commit.
- Task 2: the end-to-end case failed in RED on its 60 second wait for the host to stop.

## Checks run

- Task 1 verify (with `scripts/ste100.test.ts`): 235 of 235, typecheck and lint pass.
- Task 2 verify (with `scripts/ste100.test.ts`): 83 of 83, typecheck and lint pass.
- `src/{host,cli,query,bin,host-client,host-transport,lint}`: 1907 of 1908. The one failure reads `node_modules` at the worktree root; `src/host/linter-config.test.ts` passed 7 of 7 with a temporary link.
- The `scripts/` tests that use a real host, with `docs-reference` and `ste100`: 335 of 340. The five failures were all in `scripts/package.test.ts`, which found no `tsc` without `node_modules` at the root. With the temporary link it passed 11 of 11.
- After the last edit (a doc comment and one sentence of the page): the lifetime, hold, hook port, resident, docs, STE100 and linter-config tests, 103 of 103, with typecheck and lint.
- `npm run schema:check`: pass (exit 0).
- `npm test` was not run; the orchestrator runs it after the merge.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Two tests expected a host to outlive a settings change**
- **Found during:** Task 2
- **Issue:** `scripts/host-resident-e2e.test.ts` adds an approval to `config.json` and then expected the same pid. It failed once in a parallel run. `scripts/hook-port.test.ts` sets a range under a live host, which could end between the write and the request.
- **Fix:** the first checks the pid before the approval. The second gives its host a clock that does not move.
- **Commit:** `ddeff934`

**2. [Rule 2 - Missing critical functionality] Pages that became false**
- **Issue:** `docs/reference/cli.md` said that `--remove` also cleans `~/.codex`. The rules how-to said that a running host keeps the old settings for 30 minutes.
- **Fix:** both pages and the host lifetime text of the reference were corrected.
- **Commits:** `fede5f39`, `ddeff934`

**3. [Rule 3 - Blocking] Files outside the plan's list**
- `src/host/index.ts` exports `CONFIG_FILE` and `CONFIG_MAX_BYTES`; `scripts/host-hold-e2e.test.ts` has the new end-to-end case; `src/cli/init-codex-hooks.test.ts` lost the case that asserted the old removal.

---

**Total deviations:** 3 (1 bug, 1 missing text, 1 files outside the list).

## Issues Encountered

- Under the parallel run, `scripts/hook-command-e2e.test.ts` and `scripts/host-outage-e2e.test.ts` each had one timeout. Both files passed alone and in the later run.

## Requirements

`MAP-14` is shared with other plans of the phase, so `requirements ready-ids` reports it as blocked and `.planning/REQUIREMENTS.md` is unchanged.

## Threat Model

T-06-34 is mitigated: one folder for install and removal, with a test. T-06-33 is accepted as planned. No new surface.

## Later work

- The todo `2026-12-25-host-and-code-map-after-phase-5.md` can drop its items on `init --remove` with `CODEX_HOME` and on changed user settings.
- `gsd-atlas allow` still ends by saying that a running MCP server must be restarted, which the approval how-to already contradicts.
- `init` still asks the host to drain after a port change. The host would now end by itself within a second.

## Self-Check: PASSED

The summary file and the four task commits are present, and the coverage block classifies with no error.
