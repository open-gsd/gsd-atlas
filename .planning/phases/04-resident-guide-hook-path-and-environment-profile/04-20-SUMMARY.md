---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 20
subsystem: host
tags: [resident-host, outage-log, status, environment-profile, signals]

requires:
  - phase: 04-04
    provides: paths.hostRecord and paths.outageLog
  - phase: 04-10
    provides: the hook route and its port state
  - phase: 04-12
    provides: appendOutage and the Guide's outageCounts
  - phase: 04-13
    provides: the Claude Code hooks and the per-user hook port
provides:
  - a start and exit record of the resident host, read by its successor
  - host_died and host_stopped outage lines, written before the successor answers
  - a guide part in status and atlas_status (profile, host, hook port, outages)
affects: [phase-04-verification, GUIDE-12, PROF-05]

actuals:
  tokens: 14277
  tasks: 2
  commits: 4
commits: 4
plan_head_before: 1577e805d1d6c8257682a82698c4aa11c070e93a
plan_head_after: 85fd320f633fe9a544305f104adc97584d5bb1e8

tech-stack:
  added: []
  patterns:
    - "One exit path for the resident host: quiesce, record, close, release the lease"
    - "The next host reports what no client could see"

key-files:
  created:
    - src/host-transport/host-record.ts
    - src/host-transport/host-record.test.ts
    - src/bin/host-exit.ts
    - src/bin/host-exit.test.ts
    - src/host/status-guide.test.ts
    - scripts/host-outage-e2e.test.ts
  modified:
    - src/host-transport/index.ts
    - src/bin/gsd-atlas-host.ts
    - src/bin/compose.ts
    - src/bin/shutdown.ts
    - src/host/host.ts
    - src/host/guide.ts
    - src/host/types.ts
    - src/host/profile.ts
    - src/query/status.ts
    - src/query/types.ts
    - src/query/index.ts
    - src/query/status.test.ts
    - src/tenant/create.ts
    - src/tenant/status-port.ts
    - src/tenant/types.ts
    - src/cli/index.ts
    - src/cli/tool-commands.ts
    - src/host-client/index.ts
    - docs/reference/cli.md
    - docs/reference/mcp.md

key-decisions:
  - "status keeps answering not_indexed with data null on a repository with no index, so it shows no guide part there (open for the Open GSD team)"
  - "status text lines go to stderr; stdout stays the one envelope; --json leaves the lines out"
  - "A tell counts when it was answered ok, on the socket or the hook route"
  - "A host that ends because its lease or socket file was deleted records the reason idle"

requirements-completed: [GUIDE-12, PROF-05]

coverage:
  - id: D1
    description: "A host killed between hook calls is reported as host_died by the next SessionStart and status"
    requirement: "GUIDE-12"
    verification:
      - kind: e2e
        ref: "scripts/host-outage-e2e.test.ts#host killed: the http hook fails open silently and the next SessionStart shows Atlas was unreachable"
        status: pass
    human_judgment: false
  - id: D2
    description: "A signalled host that answered a tell is reported as host_stopped; a drained host is not an outage"
    requirement: "GUIDE-12"
    verification:
      - kind: e2e
        ref: "scripts/host-outage-e2e.test.ts#host stopped by a signal after a session is reported next session"
        status: pass
      - kind: e2e
        ref: "scripts/host-outage-e2e.test.ts#a drained host is not an outage"
        status: pass
      - kind: unit
        ref: "src/host-transport/host-record.test.ts"
        status: pass
      - kind: unit
        ref: "src/bin/host-exit.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "status shows the profile status, the host, the hook port and the outages"
    requirement: "PROF-05"
    verification:
      - kind: e2e
        ref: "scripts/host-outage-e2e.test.ts#status says in text that the profile is unconfirmed, and --json prints the envelope alone"
        status: pass
      - kind: unit
        ref: "src/query/status.test.ts#status shows unconfirmed, advising only"
        status: pass
      - kind: integration
        ref: "src/host/status-guide.test.ts"
        status: pass
    human_judgment: true
    rationale: "On a repository with no index, status answers not_indexed and shows none of this. Whether that meets PROF-05 and ROADMAP criterion 4 is a team decision."
  - id: D4
    description: "The same sequence in a live Claude Code session (the plan's human check)"
    requirement: "GUIDE-12"
    verification: []
    human_judgment: true
    rationale: "It needs a person and a live Claude Code session. It was not run."

duration: 27min
completed: 2026-12-22
status: complete
---

# Phase 4 Plan 20: Outages no client can see Summary

**The resident host records its start and exit, its successor reports a death or a stop as an outage before it answers, and `status` shows the profile, the host, the hook port and the outages.**

## Task Commits

1. **Task 1 (tracer)**: `af3481d` (test), `ad1bc0e` (feat)
2. **Task 2**: `9f85254` (test), `85fd320` (feat)

## What `status` shows first after a kill

This is pinned by two e2e cases. The phase verifier needs it (04-CONTEXT open item 3).

- **Repository with an index:** exit 0. `status` launches the next host. It shows `host.previous.exit` as `none_recorded`, with the line `... the host before it, started <time>, recorded no exit`. It shows `outages.count` 0 and `outages: none told to a session by this host`. The next SessionStart says `host_died`, and only then is `outages.count` 1.
- **Repository with no index:** `not_indexed`, `data` null, no profile, host or outage lines. The launched host has written the outage line, and the next SessionStart still says `host_died`.
- Nothing shows the outage until a new host has started.

## Deviations from Plan

**1. [Rule 3 - Blocking] `gsd-atlas status` is not the `atlas_status` path**
- The plan routes the guide part through Query's `StatusPort`. That serves `gsd-atlas health` and MCP `atlas_status`. `gsd-atlas status` is the host kind `status`.
- The Host now adds `data.guide` to both. This needed `src/tenant/{create,status-port,types}.ts`, `src/host/{guide,types,profile}.ts` and `src/bin/compose.ts`.

**2. [Rule 3 - Blocking] The e2e needs a built repository**
- Both `status` paths answer `not_indexed` on a repository with no index, and `src/host/read-only.test.ts` asserts it. The behaviour is unchanged, and the e2e runs `gsd-atlas build` first.
- The first RED run asked an unbuilt repository. The build step was added in `ad1bc0e`.

**3. [Rule 3 - Blocking] No text output and no `--json` existed for `status`**
- Added the flag and the stderr lines: `src/cli/{index,tool-commands}.ts`, `src/host-client/index.ts`.

**4. [Rule 2 - Missing critical] Repository text in the difference is cleaned**
- Confirmed and proposed values come from repository files and reach agents through `atlas_status`. They pass through `cleanField`.

**5. [Rule 2 - Missing critical] SIGHUP**
- The plan names SIGHUP, but `src/bin/shutdown.ts` did not know it. The host bin handles it; the other bins are unchanged.

**6. Additions**
- `src/bin/host-exit.ts` holds the exit path, so the order can be unit tested.
- `status-guide.test.ts` covers the real profile reading. Its first fixture used an invalid engines range and was corrected in `85fd320`.
- Two e2e cases were added after GREEN to pin the behaviour above. They passed on their first run.

## Trade-offs and limits

- An idle stop after an answered `tell` is reported even when the session had already ended, because the installed hooks send no session-end event (T-04-55).
- **The 3 s hook bound:** a host that answers late may already have taken the outage note. The mechanism is unchanged, but the exposure is somewhat worse. The new note goes to the first SessionStart after a restart, which is the cold start and the slowest call. A late answer loses the `host_died` text from the context; the next session then says only what the hook command itself logged.
- **Not exposed:** the hook route's `diagnostics().hook_token_unreadable` and the handler's `diagnostics().malformed` counters are not in `status`. The plan did not ask.
- The idle exit is covered by unit tests only, and no test sends SIGHUP.

## Outstanding human check

Not run. In a temporary home, run `gsd-atlas init`, start a Claude Code session on a gsd-core checkout, read the SessionStart context, edit a file, kill the resident host, edit again, then start a new session. Both edits should proceed, the new context should say `host_died`, and `status` should show the outage.

**Run `gsd-atlas build` in that checkout first.** Without an index, `status` answers `not_indexed`, so there is no `guide.host.pid` to kill and no outage to see.

## Verification

- `node --test src/host-transport/host-record.test.ts src/query/status.test.ts scripts/host-outage-e2e.test.ts`: 46 of 46 passed (before the last e2e case). The e2e file then passed 6 of 6.
- `npm run typecheck`, `npm run lint`, `npm run schema:check`: passed.
- `scripts/docs-reference.test.ts`: 28 of 28 passed.
- `npm test`: exit 1; 5463 tests, 5458 passed, 2 failed, 3 skipped. The failures were in `scripts/eval/claude-session.test.ts` and `scripts/eval/harness.test.ts`. One rerun of each passed (52 of 52 and 80 of 80). Neither directory is changed by this plan. The last e2e case was added after this run.
- No resident host from this worktree was left running.

## TDD Gate Compliance

Each task has its `test` commit before its `feat` commit. Both RED runs were classified `RED_EVIDENCE_OK`, and their failures were assertion failures.

## Known Stubs

None.

## User Setup Required

None.

## Self-Check: PASSED

The six created files and the four task commits are present.
