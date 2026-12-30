---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 16
subsystem: cli
tags: [hook-port, port-range, init, status, user-config]

requires:
  - phase: 04-resident-guide-hook-path-and-environment-profile
    provides: the per-user hook port, the draw in init and the resident host's hook route
  - phase: 06-code-map-codegraph-adapter-and-code-history
    provides: plan 06-01, the status answer that this plan adds one field to
provides:
  - "user setting host.hookPortRange { from, to }, both ends included"
  - "pickHookPort({ range }) tries every port of a range once, in a random order"
  - "init refusals hook_port_outside_range and no_free_hook_port with the range"
  - "status field guide.hook_port_hint and its text line"
affects: [status, init, resident-host]

actuals:
  tokens: 145754
  basis: touched
  tasks: 3
  commits: 8
plan_head_before: db29eb978dce773352af5c5ef7f51688d7843746
plan_head_after: 8b6d9c4d9f27f9485322d75c7456a9a1647a82cc

tech-stack:
  added: []
  patterns:
    - "A fixed hint text lives in query/status.ts, and the host alone decides when the guide part carries it"

key-files:
  created: []
  modified:
    - src/host/config.ts
    - src/host/types.ts
    - src/host/host.ts
    - src/cli/init-port.ts
    - src/cli/init.ts
    - src/query/status.ts
    - src/query/types.ts
    - src/bin/gsd-atlas-host.ts
    - src/bin/compose.ts
    - docs/reference/cli.md

key-decisions:
  - "A --hook-port outside the range stops the whole run, so no file of any agent host is written"
  - "With a range set and no saved port, the resident host opens no port outside the range"
  - "The range is read at each status, so a range set while the host runs is said at once"
  - "The status hint is a field of the guide part, guide.hook_port_hint, so all three status answers carry it"

patterns-established:
  - "Allowed ports are decided in one place, isHookPortAllowed, for init and for the host"

requirements-completed: [FOUND-09]

coverage:
  - id: D1
    description: "A person can set host.hookPortRange in the user settings; a repository cannot"
    requirement: "FOUND-09"
    verification:
      - kind: unit
        ref: "src/host/config.test.ts#a range that is not two whole ports in order rejects the whole file"
        status: pass
      - kind: unit
        ref: "src/host/hostile-config.test.ts#a repository cannot set the hook port range"
        status: pass
    human_judgment: false
  - id: D2
    description: "The draw stays inside the range and never calls a range full while one of its ports is free"
    requirement: "FOUND-09"
    verification:
      - kind: unit
        ref: "scripts/hook-port.test.ts#a range of one port gives that port"
        status: pass
      - kind: unit
        ref: "scripts/hook-port.test.ts#the only free port of a large range is found"
        status: pass
    human_judgment: false
  - id: D3
    description: "init refuses a given port outside the range, replaces a saved one and names the range when it is full"
    requirement: "FOUND-09"
    verification:
      - kind: integration
        ref: "src/cli/init.test.ts#a port outside the range is refused and nothing is written"
        status: pass
      - kind: integration
        ref: "src/cli/init.test.ts#a saved port outside a later range is replaced"
        status: pass
      - kind: integration
        ref: "src/cli/init.test.ts#refuses, naming the range and writing nothing, when no port of the range is free"
        status: pass
    human_judgment: false
  - id: D4
    description: "status says to run init while the host's port is outside the range"
    requirement: "FOUND-09"
    verification:
      - kind: e2e
        ref: "scripts/hook-port.test.ts#status says to run init while the port of the host is outside the range"
        status: pass
      - kind: e2e
        ref: "scripts/hook-port.test.ts#a host with no saved port opens none outside the range"
        status: pass
    human_judgment: false
  - id: D5
    description: "The reference page describes the setting, the refusals and the effect on an older Atlas"
    requirement: "FOUND-09"
    verification:
      - kind: other
        ref: "node --test scripts/docs-reference.test.ts"
        status: pass
    human_judgment: true
    rationale: "The test checks the page against the code, not whether a person finds the setting and understands it. The statement about 0.1.0-alpha.1 rests on its strict schema and no test runs that release."

duration: 12min
completed: 2026-12-30
status: complete
---

# Phase 6 Plan 16: A range for the hook port Summary

**`host.hookPortRange` in the user settings now limits the hook port: `init` draws inside it and refuses outside it, and `status` says when `init` has to run again.**

## Performance

- **Duration:** about 12 min
- **Started:** 2026-12-30T04:13:06Z (after the first reading)
- **Completed:** 2026-12-30T04:25:22Z
- **Tasks:** 3
- **Files modified:** 18, and this summary

## Accomplishments

- The setting takes two whole ports from 1024 to 65535 with `to` not below `from`. A repository's files cannot set it.
- With a range, the draw tries every port of it once. Without one, it tries 32 ports, as before.
- `init` refuses a given port outside the range, replaces a saved one, and names the range when no port of it is free.
- `status` carries `guide.hook_port_hint` (`hook_port_outside_range: ... Run gsd-atlas init ...`); health stays as it was.
- No existing test was changed.

## Task Commits

1. **Task 1: the setting and the draw** - `ce64f877` (test), `f73d7e3d` (feat)
2. **Task 2: init keeps to the range** - `2fdde1db` (test), `273cfd4b` (feat)
3. **Task 3: status and the reference page** - `1ebbe44c` (test), `4288beb8` (feat), `d6995ab1` (docs), `8b6d9c4d` (docs)

## TDD Gate Compliance

Each `test` commit precedes its `feat` commit, and each new test was seen to fail first.

The classifier `check tdd-red-evidence` was **not** run before GREEN. It was run afterwards on an export of each RED commit, so it confirms that the RED states fail as recorded, not that the gate was kept in order.

| Task | RED commit | Target test | Verdict |
|------|------------|-------------|---------|
| 1 | `ce64f877` | the only free port of a large range is found | `RED_EVIDENCE_OK` |
| 2 | `2fdde1db` | a port outside the range is refused and nothing is written | `RED_EVIDENCE_OK` |
| 3 | `1ebbe44c` | status says to run init while the port of the host is outside the range | `RED_EVIDENCE_OK` |

Semantic assessment: each target failed on its assertion for the missing behaviour. In tasks 1 and 3, the files `config.test.ts` and `status.test.ts` also failed to load on a missing export. Those load failures are not counted as RED evidence.

## Checks run

On the code of `d6995ab1` (only the page changed after it):

- Task 1 verify: 35 of 35, typecheck and lint pass.
- Task 2 verify: 196 of 196, typecheck and lint pass.
- Task 3 verify: 77 of 77, typecheck and lint pass.
- `src/{host,cli,query,bin,host-client,lint}`: 1786 of 1787. The one failure, `the names are those of the installed ESLint`, reads `node_modules` at the worktree root. `src/host/linter-config.test.ts` passed 7 of 7 with a temporary link there.
- Host end-to-end files of `scripts/`, with `hook-port`, `docs-reference` and `ste100`: 138 of 138.
- `npm run schema:check`: pass.

On `8b6d9c4d`: `scripts/docs-reference.test.ts` and `scripts/ste100.test.ts`, 54 of 54.

`npm test` was not run; the orchestrator runs it after the merge.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] The host could open a port outside the range**
- **Found during:** Task 3
- **Issue:** with a range set and no saved port (for example after `init --remove`), the host listened on the default 46375, which the range may not hold. The plan forbids listening outside the range.
- **Fix:** `hookPortToServe` gives no port in that case, so `hook_port` is `off` and `status` carries the hint. A saved port is served as before.
- **Files modified:** `src/host/config.ts`, `src/bin/gsd-atlas-host.ts`
- **Commit:** `4288beb8`

**2. [Rule 2 - Missing critical functionality] A refused port stops the whole run**
- **Found during:** Task 2
- **Issue:** a refusal of Claude Code's files leaves the other agent hosts to be changed. A plain `init --hook-port` outside the range would then write Cursor's and Codex's files, against "nothing is written".
- **Fix:** this one refusal ends the run before any other host. Claude Code is the first target, so nothing was written before it.
- **Files modified:** `src/cli/init.ts`
- **Commit:** `273cfd4b`

**3. [Rule 3 - Blocking] Files outside the plan's list**
- **Issue:** the new functions and the hint pass through module seams that the plan did not list.
- **Files modified:** `src/host/index.ts`, `src/host-client/index.ts`, `src/host/host.ts`, `src/bin/compose.ts`, `src/query/index.ts`

---

**Total deviations:** 3 (2 missing behaviour, 1 module seams).

## Issues Encountered

- Lint lets `src/cli` tests import only `host-client`. The test of the drain uses a small `node:http` stand-in for the host, not the real socket server. The import rule was not changed.
- The first draft of the reference page put the new section above the refusal list of `init`, which then read as part of it. Fixed in `8b6d9c4d`.

## Later work

- The lines of `status` are not in `scripts/ste100-inventory.ts`, so no test measures the new hint. It was written in two short sentences.
- The two new refusals of `init` use short sentences; the older refusals beside them still join clauses with semicolons.

## Next Phase Readiness

`GuideStatus` has a new optional field, `hook_port_hint`. A plan that adds to the guide part or its text lines finds it after the line of the host.

## Self-Check: PASSED

The summary file and all eight commits are present, and the coverage block classifies with no error.
