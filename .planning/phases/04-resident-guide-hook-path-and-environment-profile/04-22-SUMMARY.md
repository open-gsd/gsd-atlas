---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 22
subsystem: command-runner
tags: [command-runner, resident-host, detached-process, builtin, adr]
requires:
  - phase: 04-resident-guide-hook-path-and-environment-profile
    provides: "plan 04-19: Q5 = builtin (D-03), a narrow host launcher now"
provides:
  - "hostLauncherShape and HOST_LAUNCHER_ID: the one exact shape [node, <absolute entry>, 'serve']"
  - "launchDetached: the only detached start in Atlas, refusing every other command"
  - "ADR 4 amendment of 2026-12-22, Proposed"
affects: [04-07]
actuals:
  tokens: 6274
  tasks: 2
  commits: 3
commits: 3
plan_head_before: ff9b2601a18a77ad3c472d81985fafec103d1bc5
plan_head_after: b528dd36f7d4ed6d88451f6324fe605edd9ffb81
tech-stack:
  added: []
  patterns:
    - "A built-in that the runner re-derives and checks itself, so the caller's value cannot widen it"
key-files:
  created: []
  modified:
    - src/command-runner/builtins.ts
    - src/command-runner/builtins.test.ts
    - src/command-runner/real.ts
    - src/command-runner/real.test.ts
    - src/command-runner/index.ts
    - docs/adr/4-command-runner.md
key-decisions:
  - "launchDetached takes the value hostLauncherShape returns (the call plan 04-07 makes) and has no parameter for a command, environment or directory"
  - "The host inherits no NODE_OPTIONS, NODE_PATH, LD_* or DYLD_*, and runs in the entry file's directory"
requirements-completed: []
coverage:
  - id: D1
    description: "launchDetached starts the host entry detached and it outlives the process that launched it"
    requirement: "FOUND-04"
    verification:
      - kind: integration
        ref: "src/command-runner/real.test.ts#host launcher starts a detached child"
        status: pass
      - kind: integration
        ref: "src/command-runner/real.test.ts#the launching process exits on its own and the host outlives it (Assumption A7)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Every other command is refused and nothing starts"
    requirement: "FOUND-04"
    verification:
      - kind: unit
        ref: "src/command-runner/builtins.test.ts#host launcher refuses any other shape"
        status: pass
      - kind: unit
        ref: "src/command-runner/real.test.ts#refuses every other spec as not allowed and starts nothing"
        status: pass
    human_judgment: false
  - id: D3
    description: "ADR 4 amendment recording the launcher as a proposal"
    verification:
      - kind: unit
        ref: "node --test scripts/adr.test.ts"
        status: pass
    human_judgment: true
    rationale: "The record is an open proposal; only the Open GSD team can judge its wording."
completed: 2026-12-22
status: complete
---

# Phase 4 Plan 22: Resident host launcher built-in Summary

**The Command Runner can start the resident host detached through one exact shape, `[node, <absolute entry>, 'serve']`, and refuses every other command before any spawn.**

## Task Commits

1. **Task 1 (tracer, TDD):** `d17d39f` (test), `2337918` (feat)
2. **Task 2:** `b528dd3` (docs)

## TDD record

- **RED:** `node --test --test-reporter=tap` on the two test files exited 1 with 80 passing and 7 failing. `gsd_run check tdd-red-evidence` returned `RED_EVIDENCE_OK` for `host launcher starts a detached child`. Semantic assessment: the target ran and failed on its planned assertion (`false !== true` on `result.ok`), with no load, syntax or fixture fault. The RED commit holds load-only stubs so that the tests could fail on assertions.
- **GREEN:** 87 of 87 pass.
- **REFACTOR:** none.

## Verification

- `node --test src/command-runner/builtins.test.ts src/command-runner/real.test.ts && npm run typecheck && npm run lint`: 87 of 87, both clean. Run again after the commit as the tracer gate, same result.
- `grep -c "detached: true" src/command-runner/real.ts`: 1.
- `node --test scripts/adr.test.ts`: 83 of 83.
- `npm test`, with a temporary HOME and XDG directories: **exit 1.** 5,246 passed, 1 failed, 3 skipped, of 5,250. The failure is `scripts/eval/claude-session.test.ts`, "timeout: kills a slow child within 2 seconds and still returns the init event". That file alone failed the same way again (51 of 52). The test allows 300 ms for a fake child to start and print, and the load average was 66 to 77 afterwards. No file under `scripts/` changed, so load is the likely cause; it was not confirmed by a run at the base commit or on an idle machine. It is retired eval tooling that D-07 deletes.
- `npm run lint && npm run typecheck && npm run schema:check`: all exit 0.
- No stand-in host process was left after any run (`pgrep -f atlas-test-host-entry`).

These ran on macOS. The Linux leg is CI's, which has not run for these commits.

## Deviations from Plan

**1. [Rule 2 - Security] The host does not inherit code-loading variables**
- **Found during:** Task 1
- **Issue:** the denylist scrub keeps `NODE_OPTIONS`, `NODE_PATH`, `LD_*` and `DYLD_*`. The host is shared by every client, so one client's loader settings would reach all of them, and the exact argument shape would not bound what runs.
- **Fix:** `launchDetached` removes them after the usual scrub. `PATH` and the XDG variables stay.
- **Files modified:** src/command-runner/real.ts, src/command-runner/real.test.ts
- **Commit:** `2337918`

**2. [Rule 2 - Robustness] The host runs in the entry file's directory**
- **Found during:** Task 1
- **Issue:** an inherited working directory would leave a long-lived process holding one client's repository open.
- **Fix:** `cwd` is the directory of the entry file.
- **Commit:** `2337918`

**Signature.** The plan's prose says `launchDetached(spec)`; its behaviour section and plan 04-07 call `launchDetached(hostLauncherShape(...))`. The parameter is that shape value, and the one command it describes is what the runner checks. An optional second argument carries a `spawn` stand-in and a parent environment for tests.

## For later plans and the team

- Plan 04-07: `launchDetached` is async. It returns `ok` and `pid`, or `denied` or `spawnError`. `hostLauncherShape` throws `TypeError` for a relative entry path. Because stdio is ignored, a host entry that crashes on start reports nothing to the launcher.
- The runner requires an absolute entry path but cannot tell the host entry from another script, so the composition root must choose it. The amendment says so.
- ADR 4 decision 3 says a built-in can be turned off. The launcher has no switch; the amendment records this as an open point.
- The launcher is not part of `CommandRunner`, so the recording fake does not record it.
- `requirements-completed` is empty: FOUND-04 also needs the host and client of plan 04-07.

## Self-Check: PASSED

The six modified files and the three task commits are present. The full suite result is the one failure above, so the plan's "`npm test` exits 0" criterion is not met on this machine and needs the run after the merge.

## Known Stubs

None.
