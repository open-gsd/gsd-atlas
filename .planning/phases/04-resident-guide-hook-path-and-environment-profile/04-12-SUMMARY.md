---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 12
subsystem: host
tags: [typescript, hooks, fail-open, outage-log, session-context]

requires:
  - phase: 04-resident-guide-hook-path-and-environment-profile
    provides: "Claude Code hook adapter (04-08), request origins (04-17), Guide and ledger (04-05), Guide and hook route on the resident host (04-10)"
provides:
  - "gsd-atlas hook session-start and hook pre-compact, origin hook, fail open with exit 0"
  - "outage log: appendOutage, takeOutages, OUTAGE_REASONS"
  - "composeGuide tells a session about outages once and keeps outageCounts for status"
  - "session_start and before_compaction are decided on every call"
affects: [04-13, 04-20]

status: complete
actuals:
  tokens: 12000
  tasks: 2
  commits: 8
commits: 8
plan_head_before: 183561489aa38f1adf044390110e88c7dd621c1d
plan_head_after: 97b41babb10a563f756638f56185a3ce80a223bd

tech-stack:
  added: []
  patterns:
    - "A command hook has one bound over reading its input and the host's answer, and the process exits once its output is flushed"
    - "A log read into agent context is parsed strictly: closed reason set, ISO times, short surface name, capped lines"

key-files:
  created:
    - src/bin/hook-command.ts
    - src/bin/hook-command.test.ts
    - src/host-transport/outage.ts
    - src/host-transport/outage.test.ts
    - scripts/hook-command-e2e.test.ts
  modified:
    - src/bin/cli-main.ts
    - src/bin/gsd-atlas.ts
    - src/bin/compose.ts
    - src/host-client/socket.ts
    - src/host-transport/index.ts
    - src/host/guide.ts
    - src/host/host.ts
    - src/host/types.ts
    - docs/reference/cli.md

key-decisions:
  - "The socket client records a host it could not reach; the hook command records only what the client can not see (its own bound, an unusable reply)"
  - "A session outside a git repository prints nothing and is not an outage"
  - "The session ledger keeps the first verdict of a session event but is not read for it; the published event id rule is unchanged"

requirements-completed: [GUIDE-12, GUIDE-14, PROF-05]

coverage:
  - id: D1
    description: "hook session-start starts or joins the resident host and prints the advising-only context"
    requirement: GUIDE-14
    verification:
      - kind: e2e
        ref: "scripts/hook-command-e2e.test.ts#session start launches the host and says advising only"
        status: pass
    human_judgment: false
  - id: D2
    description: "A stopped, hung or garbled host fails open with exit 0, and the next session is told once"
    requirement: GUIDE-12
    verification:
      - kind: e2e
        ref: "scripts/hook-command-e2e.test.ts#stopped host: edits are not blocked and the outage shows next session"
        status: pass
      - kind: e2e
        ref: "scripts/hook-command-e2e.test.ts#a hung host and a garbled host fail open, and the command ends by itself"
        status: pass
      - kind: unit
        ref: "src/bin/hook-command.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "A host's own outage line shows with its window, and outageCounts keeps it"
    requirement: GUIDE-12
    verification:
      - kind: e2e
        ref: "scripts/hook-command-e2e.test.ts#a host's own outage line shows next session with its window"
        status: pass
    human_judgment: false
  - id: D4
    description: "The command hooks declare origin hook and can not confirm a profile"
    requirement: PROF-05
    verification:
      - kind: unit
        ref: "src/bin/hook-command.test.ts#the hook command declares origin hook and never allow-build"
        status: pass
    human_judgment: false
  - id: D5
    description: "A session event sent again shows the current profile; a tool event replays its verdict"
    verification:
      - kind: e2e
        ref: "scripts/hook-command-e2e.test.ts#a session event sent again shows what changed, and a tool event replays its verdict"
        status: pass
    human_judgment: false
---

# Phase 4 Plan 12: Command hooks and the visible outage Summary

`gsd-atlas hook session-start` and `hook pre-compact` reach the resident host, fail open with exit 0, and every outage a process sees is told to the next session once.

## Performance

- **Duration:** about 30 min (from 2026-12-23T01:36Z)
- **Tasks:** 2

## Task Commits

| Task | RED | GREEN |
|------|-----|-------|
| 1: SessionStart command hook (tracer) | e9a6dd9 | 4e12b3d |
| 2: session events are not replayed | f39b646 | f3211f8 |
| 2: fail open and the outage log | 06e0e49 | d35ba6e |
| 2: unusable reply, directory as the log | 39cad37 | 97b41ba |

## TDD Gate Compliance

Each fix or feature has a failing `test(04-12)` commit before it. Each RED record passed `check tdd-red-evidence`. The RED commit of the outage log carries a stub `outage.ts` so the tests compile and fail on their assertions.

## Verification

| Command | Result |
|---------|--------|
| Task 1: `node --test src/bin/hook-command.test.ts scripts/hook-command-e2e.test.ts`, typecheck, lint | pass; re-run for the tracer gate, then expanded |
| `node --test src/host-transport/outage.test.ts src/bin/hook-command.test.ts scripts/hook-command-e2e.test.ts` | 24 of 24 pass |
| `npm run lint && npm run typecheck && npm run schema:check` | exit 0 |
| `npm test`, first run (at d35ba6e) | exit 1: 5351 tests, 1 fail, `src/precise-resolver/typescript/memory.test.ts` "memory_budget degrades the read..."; the file alone then passed 26 of 26 |
| `npm test`, second run (at 97b41ba) | exit 0: 5353 tests, 5350 pass, 0 fail, 3 skipped |

The `grep -cE` acceptance check for a second timeout definition was blocked by a local tool guard. The same criterion was checked by parsing `src/bin/hook-command.ts`: 0 definitions of `HOOK_COMMAND_TIMEOUT_MS`, 1 import.

## Deviations from Plan

**1. [Rule 1 - Bug] Session events replayed their first verdict.** SessionStart and PreCompact payloads have no per-call id. `composeGuide` gives the Guide a ledger whose `get` returns nothing for those two kinds. Commit f3211f8.

**2. [Rule 3 - Blocking] `src/bin/gsd-atlas.ts`.** It passes standard input in, and ends the process once a hook's output is flushed. Without that, a request to a hung host keeps the process alive past the agent's timeout. Commit 4e12b3d.

**3. [Rule 3 - Blocking] `compose.ts`, `host.ts`, `types.ts`.** `composeHost` sets `HostOptions.outageLog` for the resident host only, and `createHost` passes it to `composeGuide`. `ComposeGuideOptions.outageNote` became `outageLog`. Commit d35ba6e.

**4. [Rule 1 - Bug] Two gaps in this plan's own code.** A JSON reply that was no envelope was not logged, and `takeOutages` threw when `outage.log` was a directory. Commit 97b41ba.

**5. [Rule 2 - Missing] User docs.** A `gsd-atlas hook` section in `docs/reference/cli.md`. Commit d35ba6e.

**6. Small differences from the plan's wording.** The window in the note is read from the latest line that carries `since`, not only from the last line, so a client line written after the host's line does not lose it. One outage reads "1 time". The socket client now leaves the allow-build header out instead of sending `0`.

## Notes for later plans

- **04-13:** the hook commands are `gsd-atlas hook session-start` and `gsd-atlas hook pre-compact`. Until `init` registers them, no agent runs them.
- **04-20:** the call is `appendOutage(paths, { surface: 'host', reason, since })`. `HostGuide.outageCounts()` returns `{ count, last_reason, last_at, since }`, with null for what has not happened. `createHost` does not expose it yet.
- **A slow host can use up a note.** A host that answers after the 3 second bound may already have taken the log, and the reply is discarded.
- `REQUIREMENTS.md`: GUIDE-14 was marked complete (`requirements.ready-ids`). GUIDE-12 and PROF-05 wait for their other plans.

## Other work worth doing

- `gsd-atlas --help` does not list `hook`; the usage text is in `src/cli`, outside this plan.

## Known Stubs

None.

## Self-Check: PASSED

The five created files exist, and the eight commits are ancestors of HEAD.
