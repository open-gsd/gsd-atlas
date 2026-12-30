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
  - "after config.json changed, the resident host ends once nothing is in flight and no client holds it"
affects: [init, resident-host, hooks]

actuals:
  tokens: 10260   # chars/4 over the diff outside .planning only; the files read and the test output were not counted
  tasks: 2
  commits: 7
plan_head_before: 3f4af9a5373ae4d50ec5baf07fc7bda646112fcf
plan_head_after: 74d16ea5b85fe6f810e9277cddb21a04f8ece694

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
  - "A connected MCP server keeps a host whose settings changed (the fallback of task 2): a holder starts no host, so ending a held one would leave the session's hooks unanswered"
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
    description: "A changed user settings file ends a host that no client holds once no request is in flight; a held host goes on serving and ends once its last client has gone; the next host reads the file"
    verification:
      - kind: unit
        ref: "src/bin/host-lifetime.test.ts#a changed settings file ends the host once nothing is in flight"
        status: pass
      - kind: unit
        ref: "src/bin/host-lifetime.test.ts#waits for the request in flight to end"
        status: pass
      - kind: unit
        ref: "src/bin/host-lifetime.test.ts#stays while a client holds it, and ends at the first look after the last has gone and nothing is in flight"
        status: pass
      - kind: e2e
        ref: "scripts/host-hold-e2e.test.ts#a changed setting leaves a held host serving, which ends once its client has gone, and the next one reads it"
        status: pass
    human_judgment: false
  - id: D3
    description: "The pages say when a changed setting takes effect, with and without a connected MCP server"
    verification:
      - kind: other
        ref: "node --test scripts/docs-reference.test.ts scripts/ste100.test.ts"
        status: pass
    human_judgment: true
    rationale: "The tests check the pages against the code, not whether a reader understands why an open session keeps the old settings."

duration: 23min
completed: 2026-12-30
status: complete
---

# Phase 6 Plan 15: Removal from the Codex folder in use, and changed settings Summary

**`init --remove` now changes only the Codex folder that `init` writes to, and after `config.json` changes the resident host ends once no MCP server holds it, so the next host reads the file.**

## Performance

- **Duration:** about 23 min
- **Started:** 2026-12-30T05:27:13Z
- **Completed:** 2026-12-30T05:50:03Z
- **Tasks:** 2
- **Files modified:** 13, and this summary

## Accomplishments

- With `CODEX_HOME` set, `--remove` no longer touches `~/.codex`. The second lookup is gone, and both ways use the one folder that `codexFolder` gives.
- The host compares a sha256 of `config.json` at each look, once a second. When the bytes differ, or the file was created or deleted, it ends once no request is in flight and no client holds it. The same bytes written again change nothing.
- A file that is not valid ends a host that no client holds once. The next host runs with the defaults and stays.

## Task Commits

1. **Task 1: init --remove respects CODEX_HOME** - `82387716` (test), `fede5f39` (fix)
2. **Task 2: the host follows changed user settings** - `81613d06` (test), `ddeff934` (feat), then the plan's fallback for a held host `33b2bdc8` (test), `74d16ea5` (fix)

## When a changed setting takes effect

The plan's truth "a change of the user settings reaches the running host without a manual restart" holds only while no client holds the host.

- **No connected Atlas MCP server:** the host ends once no request is in flight, and the next request that can start a host reads the new file.
- **A connected one:** the host goes on serving with the settings it read, so the session's hooks stay answered. It ends at the first look after the last holder has gone. No `gsd-atlas` command ends the host, and no page documents ending it by hand, so the pages name no way to do it.
- **Read again while it runs:** command approvals and `host.hookPortRange`. A hook port that `init` changes still drains the host, held or not, as before this plan.

**Open point for the Open GSD team:** a holder, or the ending host, could start the successor. A change would then take effect in an open session too. The plan does not do this: `src/host-client/hold.ts` states on purpose that it starts no host.

Two narrower windows remain, both without a holder:

- A session that has Claude Code's hooks and no Atlas MCP server: after a change its `http` hooks reach no host until a session start, a compaction, a command or another client starts one. Before this plan that host stayed until its idle time.
- A connected MCP server joins a new host within 30 seconds of its start. A change within that time can end a host the server does not hold yet.

A host that ends for a change records the reason `idle`, so the next session is told `host_stopped` when the old host had answered a session.

## TDD Gate Compliance

Each `test` commit precedes its `fix` or `feat` commit. `check tdd-red-evidence` was run on the unit or integration target of each before GREEN.

| Task | RED commit | Target test | Verdict | Semantic assessment |
|------|------------|-------------|---------|---------------------|
| 1 | `82387716` | remove with CODEX_HOME leaves the default folder alone | `RED_EVIDENCE_OK` | Failed on its assertion: a second `codex` entry removed the one in the default folder |
| 2 | `81613d06` | a changed settings file ends the host once nothing is in flight | `RED_EVIDENCE_OK` | Failed on its assertion: the host expired 0 times instead of once |
| 2, held host | `33b2bdc8` | stays while a client holds it, and ends at the first look after the last has gone and nothing is in flight | `RED_EVIDENCE_OK` | Failed on its assertion: the held host had expired |

- Task 1: the two cases for the default folder (no variable, empty variable) passed before the change. They keep behaviour that was already right.
- Task 2: "stays when the file is written again with the same bytes" passed before the change, as it must. The case for a file that is not valid first passed in RED, because its wait reached the idle time. The wait was shortened before the RED commit.
- Task 2: the end-to-end case failed in RED on its 60 second wait for the host to stop.
- Held host: the end-to-end case failed in RED because no host answered after the change.

## Checks run

On the code of `74d16ea5`:

- Task 1 verify: 210 of 210. Task 2 verify: 58 of 58. `scripts/ste100.test.ts`: 25 of 25.
- The `scripts/` tests that use a real host, with `package`, `docs-reference` and `ste100`: 340 of 340.
- `src/{host,cli,query,bin,host-client,host-transport,lint}`: 1908 of 1908.
- typecheck, lint and `npm run schema:check`: pass.
- The last two groups ran with a temporary `node_modules` link at the worktree root, which `package.test.ts` and one lint test need. It was removed afterwards.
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

**3. [Plan fallback] A holder keeps a host whose settings changed**
- **Issue:** the plan's behaviour list says that a holder does not keep the host, "since the client connects again". Action 3 says to keep a held host if it does not. It joins a new host but starts none, so the fallback applies. The first implementation (`ddeff934`) missed this and followed the behaviour list.
- **Fix:** the settings end a host only with no holder. The pages say when a change takes effect in both cases.
- **Commits:** `33b2bdc8`, `74d16ea5`

**4. [Rule 3 - Blocking] Files outside the plan's list**
- `src/host/index.ts` exports `CONFIG_FILE` and `CONFIG_MAX_BYTES`; `scripts/host-hold-e2e.test.ts` has the new end-to-end case; `src/cli/init-codex-hooks.test.ts` lost the case that asserted the old removal.

---

**Total deviations:** 4 (1 bug, 1 missing text, 1 plan fallback, 1 files outside the list).

## Issues Encountered

- Under the parallel run, `scripts/hook-command-e2e.test.ts` and `scripts/host-outage-e2e.test.ts` each had one timeout. Both files passed alone and in the later run.

## Requirements

`MAP-14` is shared with other plans of the phase, so `requirements ready-ids` reports it as blocked and `.planning/REQUIREMENTS.md` is unchanged.

## Threat Model

T-06-34 is mitigated: one folder for install and removal, with a test. T-06-33 is accepted as planned. No new surface.

## Later work

- The todo `2026-12-25-host-and-code-map-after-phase-5.md` can drop its items on `init --remove` with `CODEX_HOME` and on changed user settings.
- `gsd-atlas allow` still ends by saying that a running MCP server must be restarted, which the approval how-to already contradicts.
- A holder or the ending host could start the successor (see the open point above).
- The two older tests of deviation 1 keep their new form: neither host has a holder, so each can still end on a change.

## Self-Check: PASSED

The summary file and the six task commits are present, and the coverage block classifies with no error.
