---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 07
subsystem: host
tags: [resident-host, unix-socket, mcp-shim, host-client, lifecycle, version-skew]
requires:
  - phase: 04-resident-guide-hook-path-and-environment-profile
    provides: "plan 04-04: host-transport (election, socket server, tokens, drain)"
  - phase: 04-resident-guide-hook-path-and-environment-profile
    provides: "plan 04-22: hostLauncherShape and launchDetached"
  - phase: 04-resident-guide-hook-path-and-environment-profile
    provides: "plan 04-19: Q5 = builtin, Q6 = through-host, Q11 = drain"
provides:
  - "gsd-atlas-host serve: one resident host that ends on drain, signal, idle time or removal of its socket or lease file"
  - "createSocketHostClient: relaunch and one re-send, drain on version skew"
  - "composeSocketClient, residentHostPaths, resolveHostEntry in src/bin/compose.ts"
  - "gsd-atlas-mcp sends tool calls to the resident host (not with --allow-build, not on Windows)"
affects: [04-08, 04-10, 04-12, 04-17, 04-20]
actuals:
  tokens: 13906
  tasks: 2
  commits: 5
commits: 5
plan_head_before: c37f2c59bbebeca4db3ec4add947866f5f0775a3
plan_head_after: 2962c884e2e91a7b0ab6139042e681dda8901434
tech-stack:
  added: []
  patterns:
    - "The client never serves: it releases the election lease before it launches a host"
    - "The client names its own working directory on a request that names no repository"
key-files:
  created:
    - src/bin/gsd-atlas-host.ts
    - src/bin/host-lifetime.ts
    - src/bin/host-lifetime.test.ts
    - src/host-client/socket.ts
    - src/host-client/socket.test.ts
    - scripts/host-resident-e2e.test.ts
    - scripts/test-helpers/resident-host.ts
  modified:
    - src/bin/compose.ts
    - src/bin/gsd-atlas-mcp.ts
    - src/host-client/index.ts
    - src/host-transport/index.ts
    - src/host/host.ts
    - src/host/types.ts
    - src/host/index.ts
    - src/test-kit/git-repo.ts
key-decisions:
  - "The fallback socket directory is under /tmp on POSIX, not TMPDIR, so a terminal and a sandboxed agent compute the same socket"
  - "A build that the client's own launch produces is not drained again"
  - "--allow-build and Windows keep the in-process Host"
requirements-completed: [FOUND-04, FOUND-02]
coverage:
  - id: D1
    description: "The MCP shim launches a detached host that outlives it, and a second shim joins it"
    requirement: "FOUND-04"
    verification:
      - kind: e2e
        ref: "scripts/host-resident-e2e.test.ts#shim launches a detached host and the host outlives the shim"
        status: pass
    human_judgment: false
  - id: D2
    description: "The resident host answers about the shim's directory and serves language modules from the repository's node_modules"
    requirement: "FOUND-02"
    verification:
      - kind: e2e
        ref: "scripts/host-resident-e2e.test.ts (second and third cases)"
        status: pass
    human_judgment: false
  - id: D3
    description: "A stdio client keeps working after the host is killed between two calls"
    requirement: "FOUND-04"
    verification:
      - kind: e2e
        ref: "scripts/host-resident-e2e.test.ts#stdio client keeps working across a host restart between two calls"
        status: pass
    human_judgment: false
  - id: D4
    description: "A host of another build is drained and replaced (Q11 = drain)"
    requirement: "FOUND-04"
    verification:
      - kind: unit
        ref: "src/host-client/socket.test.ts#version skew drains the old host"
        status: pass
    human_judgment: false
  - id: D5
    description: "The host ends after its idle time, or when its socket or lease file is removed"
    requirement: "FOUND-02"
    verification:
      - kind: unit
        ref: "src/bin/host-lifetime.test.ts"
        status: pass
    human_judgment: false
duration: 17min
completed: 2026-12-22
status: complete
---

# Phase 4 Plan 07: Resident host behind the MCP shim Summary

**`gsd-atlas-mcp` now answers through one detached resident host per user and major version, relaunches it when it dies, and drains a host of another build.**

## Commits

| Task | Gate | Commit | Subject |
| ---- | ---- | ------ | ------- |
| 1 | RED | efa0124 | test(04-07): add failing end-to-end test for the resident host behind the MCP shim |
| 1 | RED | 962e4f8 | test(04-07): add failing tests for when the resident host ends on its own |
| 1 | GREEN | 92be445 | feat(04-07): detached resident host launched by the MCP shim |
| 2 | RED | 9b52166 | test(04-07): add failing tests for the host restart and version skew |
| 2 | GREEN | 2962c88 | feat(04-07): shim survives a host restart; version skew handled as ruled |

## Verification

| Command | Result |
| ------- | ------ |
| `node --test scripts/host-resident-e2e.test.ts && npm run typecheck && npm run lint` (Task 1) | exit 0, 3/3 |
| `node --test "src/**/*.test.ts"` | 3848 tests, 3847 pass, 1 skipped |
| `node --test src/host-client/socket.test.ts scripts/host-resident-e2e.test.ts` | 13/13 |
| `npm run typecheck`, `npm run lint`, `npm run schema:check` | exit 0 |
| `npm test` | exit 1: 5382 tests, 5379 pass, 2 skipped, 1 fail |
| `node --test scripts/eval/claude-session.test.ts` (rerun of the failure) | 52/52 |

The one `npm test` failure was `timeout: kills a slow child within 2 seconds and still returns the init event` in `scripts/eval/claude-session.test.ts`. This plan does not touch that code. The `npm test` acceptance criterion was therefore met only file by file, not in one clean run. Only macOS was run; the Linux run is left to CI.

## TDD Gate Compliance

Each GREEN commit follows its RED commit, and each RED run was checked (`RED_EVIDENCE_OK`). The end-to-end restart case passed before Task 2's implementation, because Task 1 already started a host when the hello failed. The Task 2 RED evidence is the six failing unit cases.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Existing tests assumed the MCP server holds the store**
- **Issue:** Eight tests in `bin-lifecycle`, `product-e2e`, `precise-e2e` and `read-only-flow` failed, because the resident host now holds the writer lease after the server ends.
- **Fix:** Where a test ended or killed the server to free the store, it now also ends or kills the resident host. No assertion was removed or weakened. The signal tests send the same signal to the host, so the clean-store checks now cover the host's shutdown handlers. Every fixture that calls tools drains its host during cleanup (`scripts/test-helpers/resident-host.ts`), and the temporary git repository now sets `XDG_CACHE_HOME`.
- **Commit:** 92be445

**2. [Rule 2 - Missing functionality] The resident host lacked the client's directory**
- **Issue:** A host has its own working directory, so requests naming no repository, and language modules under a repository's `node_modules`, would not behave as in the in-process shim.
- **Fix:** The client adds `cwd` (and, for the language kinds, `roots`). New `HostOptions.npmRootsPerRepo`. A relative `GSD_ATLAS_USER_DIR` is made absolute before launch. These touch `src/host/`, which the plan did not list.
- **Commit:** 92be445

**3. [Rule 2 - Missing functionality] Restart loop after an in-place upgrade**
- **Issue:** A client still running the old build would drain the host its own launcher had just started, on every request.
- **Fix:** A build that the client's own launch produces is not drained again.
- **Commit:** 2962c88

## Open items for the Open GSD team and later plans

- **Until plan 04-17 lands, the CLI cannot index after an agent session.** The resident host keeps the writer lease until it has been idle for 30 minutes. `gsd-atlas build` and `maintain` exit 3, CLI reads answer `follower`, and an `--allow-build` shim cannot index either. The `lease_held` text says to end the agent session, which no longer releases the lease, and no command stops the host.
- **The shim has no in-process fallback.** With an unwritable cache root, or a sandbox that forbids Unix sockets, every tool call returns `host_unreachable`.
- **The host reads its environment once**, from whichever client launched it: `GSD_ATLAS_USER_DIR`, `GSD_ATLAS_STORE_DIR`, `config.json`, `PATH`. Later clients with other values share it. Its directory depends only on the cache root and the major version.
- **Two installs of different builds drain each other** each time their requests alternate. The plan says any different build is drained; the ruling is worded as a newer client asking the old host. If only the newer client should drain, the client needs a version comparison.
- **The host's standard error is discarded**, so configuration warnings no longer reach the MCP client's log.
- **User docs are now out of date**, and plans 04-10 onward do not list them: `docs/reference/mcp.md` (lines 29 and 329 to 342), `docs/how-to/keep-the-store-healthy.md`, `docs/how-to/register-the-mcp-server.md` and `docs/explanation/how-freshness-and-the-writer-lease-work.md`.

## Threat Flags

| Flag | File | Description |
|------|------|-------------|
| threat_flag: shared-directory socket | src/bin/compose.ts | With a long cache path the socket lives in a per-user directory under `/tmp`; the client checks its ownership before it sends the token |
| threat_flag: caller-supplied roots | src/host-client/socket.ts | The resident host accepts module roots from any holder of the client token for the language kinds |

## Known Stubs

None.

## Self-Check: PASSED

The five commits are ancestors of HEAD and the seven created files exist.
