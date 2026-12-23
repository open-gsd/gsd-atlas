---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 26
subsystem: host
tags: [resident-host, idle-eviction, unix-socket, mcp, gap-closure]

requires:
  - phase: 04-25
    provides: the resident host and hook route as they stand after the outage fixes
provides:
  - "GET /v1/hold on the host socket, behind the client token, answered with headers and left open"
  - "ServeHostSocketOptions.onHold and HostLifetime.hold()"
  - "holdResidentHost({ paths, retryMs? }) in host-client, used by gsd-atlas-mcp"
  - "ResidentHostOptions.watchLifetime, a test hook"
  - user docs on how long a host runs and which sessions are not covered
affects: [04-29, phase-04-verification, FOUND-02, GUIDE-12]

actuals:
  tokens: 7686
  tasks: 2
  commits: 3
commits: 3
plan_head_before: a059af199268b878e6ce7aebacb2c736d4f79532
plan_head_after: e1eba04c4c3fed323e40669be6e6cc7fb4db66e4

tech-stack:
  added: []
  patterns:
    - "A client that is using the host is a request in flight or a held connection; the idle time runs from the end of the last of either"
    - "A held response is never among the requests close() waits for, and close() destroys it"

key-files:
  created:
    - src/host-client/hold.ts
    - scripts/host-hold-e2e.test.ts
  modified:
    - src/host-transport/server.ts
    - src/host-client/index.ts
    - src/bin/host-lifetime.ts
    - src/bin/gsd-atlas-host.ts
    - src/bin/gsd-atlas-mcp.ts
    - docs/reference/cli.md
    - docs/reference/alpha-limitations.md

key-decisions:
  - "Each MCP server holds one open connection to the host; no lease file, heartbeat or process check (D-21)"
  - "The hold joins a serving host and starts none, so initialize and tools/list still create nothing"

requirements-completed: [FOUND-02, FOUND-03, FOUND-04, GUIDE-12]

coverage:
  - id: D1
    description: "A connected MCP server keeps an idle host, also one that never calls a tool"
    requirement: "FOUND-02"
    verification:
      - kind: e2e
        ref: "scripts/host-hold-e2e.test.ts#a connected MCP server keeps an idle host, and the host stops after it has gone"
        status: pass
      - kind: e2e
        ref: "scripts/host-hold-e2e.test.ts#an MCP server that never calls a tool holds a host that already serves"
        status: pass
    human_judgment: false
  - id: D2
    description: "The host stops after its idle time once the MCP server has ended or was killed"
    requirement: "FOUND-02"
    verification:
      - kind: e2e
        ref: "scripts/host-hold-e2e.test.ts#a killed MCP server does not keep the host"
        status: pass
    human_judgment: false
  - id: D3
    description: "A drain ends a host that an MCP server holds"
    requirement: "FOUND-04"
    verification:
      - kind: e2e
        ref: "scripts/host-hold-e2e.test.ts#a drain ends a host that an MCP server holds"
        status: pass
    human_judgment: false
  - id: D4
    description: "The user docs say when the host stops, what keeps it running and which sessions are not covered"
    requirement: "GUIDE-12"
    verification:
      - kind: integration
        ref: "scripts/docs-reference.test.ts"
        status: pass
    human_judgment: true
    rationale: "The test compares commands, flags and codes with the code, not this wording. A reader has to judge whether it is complete and clear."

duration: 7min
completed: 2026-12-23
status: complete
---

# Phase 4 Plan 26: A connected MCP server keeps the resident host Summary

**Each `gsd-atlas-mcp` now holds one open connection to the resident host, so idleness no longer ends the host of an open session, and the host still stops after the last one has ended or died.**

## Performance

- **Duration:** about 7 min
- **Started:** 2026-12-23T13:44:43Z
- **Completed:** 2026-12-23
- **Tasks:** 2
- **Files modified:** 9

## Task Commits

1. **Task 1 (tracer)**: `8c02b01` (test), `cb44162` (feat)
2. **Task 2**: `e1eba04` (docs)

The tracer's verify is automated only and passed, so no checkpoint was raised.

## What was built

- `src/host-transport/server.ts`: the route `GET /v1/hold` comes after the size, token and draining checks and exists only when `onHold` is given. `close()` destroys held responses.
- `src/bin/host-lifetime.ts`: `hold()` counts holders. Lost files still end a held host.
- `src/host-client/hold.ts`: before each request it checks that the socket's folder is this user's and then reads the client token. Without both it opens no request and tries again after 30 seconds. A refusal does not end the hold.
- `src/bin/gsd-atlas-mcp.ts`: starts the hold before serving (not on Windows) and stops it in `dispose` and `finally`.

## TDD Gate Compliance

`8c02b01` (test) comes before `cb44162` (feat). RED was classified `RED_EVIDENCE_OK`: 4 of 4 cases ran and each failed on the assertion that the MCP server holds the host. A first RED run was also classified as valid although two cases failed on a wrong assertion in the test (`atlas_status` answers `not_indexed` for the unindexed fixture). The test was corrected and RED recorded again before the commit.

## Verification

- Task 1 command, on the final code: 168 of 168 passed, none skipped; `npm run typecheck` exit 0.
- Task 2: `scripts/docs-reference.test.ts` 28 of 28 passed.
- `grep -c 'A per-user host with hardening' docs/reference/alpha-limitations.md`: 0 (was 1).
- `npx eslint` on the six changed files under `src/`: exit 0.
- No process from this worktree's bins was left.
- `npm test`, `npm run lint` and `npm run schema:check` were not run; the plan leaves them to the end of plan 04-28.
- Not tested here, and left to plan 04-29: the retry after a refusal, the folder of another user, a signal, several holders and a request in flight during `close()`.

## Decisions Made

See `key-decisions`.

## Deviations from Plan

None in behaviour. Two small additions:

- The hooks section of `docs/reference/cli.md` names a tool call of an Atlas MCP server among the things that start a host again, beside the three the plan lists.
- The route calls `incoming.resume()`, so a body sent with a hold is read away.

## Issues Encountered

The repository's read guard refused direct reads of indexed source and no Memtrace tool was available in this session, so the agent built a CodeGraph index in the worktree and read through it, the route the guard names.

## Found, not changed

- `docs/reference/cli.md`, line 12, still says that the command runs the Host inside its own process and starts no background service. Since D-04 the command goes through the resident host.

## Known Stubs

None.

## User Setup Required

None.

## Self-Check: PASSED

`src/host-client/hold.ts`, `scripts/host-hold-e2e.test.ts` and the commits `8c02b01`, `cb44162` and `e1eba04` are on the branch.
