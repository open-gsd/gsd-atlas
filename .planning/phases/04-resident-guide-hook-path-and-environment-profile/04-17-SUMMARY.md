---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 17
subsystem: host
tags: [resident-host, cli, origin, permissions, writer-lease, unix-socket]
requires:
  - phase: 04-resident-guide-hook-path-and-environment-profile
    provides: "plan 04-07: resident host, socket client, composeSocketClient"
  - phase: 04-resident-guide-hook-path-and-environment-profile
    provides: "plan 04-19: Q6 = through-host"
provides:
  - "Host.handle(request, context?) with RequestContext { origin, allowBuild }; HostOrigin includes hook"
  - "composeCliClient: the gsd-atlas command sends whatever opens a store to the resident host"
  - "gsd-atlas-mcp --allow-build goes through the resident host"
affects: [04-12, 04-20, hook-adapters, user-docs]
actuals:
  tokens: 20774
  tasks: 2
  commits: 4
commits: 4
plan_head_before: d0e47f95bcf4166e95d9caa8659dcb30cb88582f
plan_head_after: 78ba3bc4b79733f2f23b4784f3f4ada5b458b9bb
tech-stack:
  added: []
  patterns:
    - "Powers are decided per request; a Tenant is shared by every origin, so a module command's gate travels with the maintenance request"
    - "A test that needs one process to hold a store while the CLI's host does not starts the server with fixture.apart"
key-files:
  created: []
  modified:
    - src/host/types.ts
    - src/host/host.ts
    - src/host/allow.ts
    - src/host/host.test.ts
    - src/tenant/create.ts
    - src/tenant/types.ts
    - src/host-transport/server.ts
    - src/host-client/socket.ts
    - src/bin/compose.ts
    - src/bin/compose.test.ts
    - src/bin/gsd-atlas-host.ts
    - src/bin/gsd-atlas-mcp.ts
    - src/bin/gsd-atlas.ts
    - src/bin/cli-main.ts
    - scripts/host-resident-e2e.test.ts
key-decisions:
  - "The resident host reports the transport unix-socket, the value already in the closed diagnostics list, not the plan's literal socket"
  - "allow, lang list, lang test and init's index_state question are answered by the CLI itself; none writes a store"
  - "The resident host re-reads the user's approvals for each request that may use them"
requirements-completed: [FOUND-02, FOUND-04]
coverage:
  - id: D1
    description: "One resident host decides each request's powers from its origin; hook never gets the permission list"
    requirement: "FOUND-02"
    verification:
      - kind: integration
        ref: "src/host/host.test.ts#one host, three origins, three permission lists"
        status: pass
      - kind: unit
        ref: "src/host/host.test.ts#hook origin never gets the permission list"
        status: pass
    human_judgment: false
  - id: D2
    description: "After an agent session ends and the host stays up, gsd-atlas build and maintain work, and an approval recorded meanwhile is used"
    requirement: "FOUND-04"
    verification:
      - kind: e2e
        ref: "scripts/host-resident-e2e.test.ts#after an agent session ends, gsd-atlas build and maintain run through the host that stayed up"
        status: pass
    human_judgment: false
  - id: D3
    description: "The CLI goes through the resident host; health answers in process with host_unreachable when none can start"
    requirement: "FOUND-04"
    verification:
      - kind: integration
        ref: "src/bin/compose.test.ts#gsd-atlas and the resident host (Q6 = through-host)"
        status: pass
    human_judgment: false
duration: 22min
completed: 2026-12-22
status: complete
---

# Phase 4 Plan 17: CLI through the resident host Summary

**The resident host now takes each request's origin from the client, and `gsd-atlas` sends whatever opens a store to it, so `build` and `maintain` work while an agent session's host is still running.**

## Performance

- **Duration:** about 22 min
- **Started:** 2026-12-23T00:25:35Z (worktree creation)
- **Completed:** 2026-12-23T00:47Z
- **Tasks:** 2
- **Files modified:** 24

## The case the plan was asked to settle

An MCP call, the client ends, the host stays up, then the CLI runs. `build` works. `maintain` works. `maintain resolve` works, and it runs a command approved after the host started. One host pid serves all of it. Nothing is left to fix for this case.

## Task Commits

1. **Task 1 (tracer): origin per request** - `3a83154` (test), `70615db` (feat)
2. **Task 2: CLI through the host** - `5547328` (test), `78ba3bc` (feat)

Tracer gate: the Task 1 verify command passed (42 tests, typecheck, lint) before Task 2 began.

## TDD Gate Compliance

Both RED runs were recorded and `check tdd-red-evidence` answered `RED_EVIDENCE_OK`. Task 2's RED commit adds `composeCliClient` as a seam that still composed in process, so the target test ran and failed on its assertion. The e2e case failed there with `lease_held`, exit 3. No refactor commit.

## Verification

- `node --test src/host/host.test.ts scripts/mcp-allow-build.test.ts scripts/host-resident-e2e.test.ts`: 42 pass, 0 fail, 0 skipped
- `grep -c "origin === 'mcp'"` on `src/host/host.ts`: 0
- `npm run lint && npm run typecheck && npm run schema:check`: pass
- `node --test scripts/docs-reference.test.ts`: 28 pass
- `npm test` with a temporary HOME, first run: 5443 pass, 5 fail, 3 skipped. All 5 assumed the CLI was a second writer (see deviation 6)
- `npm test` with a temporary HOME, after the change: 5448 pass, 0 fail, 3 skipped
- No `gsd-atlas-host` process was left after the runs, and `~/.cache/gsd-atlas` does not exist

## Deviations from Plan

1. **[Rule 3] Files outside the plan's list.** `src/tenant/create.ts` and `types.ts` (a Tenant is shared by origins, so the command gate is passed with each `maintain`), `src/host-transport/server.ts` (the `x-atlas-allow-build` header did not reach the handler), `src/host-client/socket.ts`, `src/host/index.ts`, `src/bin/gsd-atlas.ts`.
2. **[Rule 1] `diagnostics status`, `set` and `history` over the socket.** The client added its directory to them and the Host answered `invalid_args`. It no longer does.
3. **[Rule 2] Approvals go stale in a long-lived host.** Without a re-read, `gsd-atlas allow` would not reach a running host. Added `HostOptions.userPermissions` and `userRunner`.
4. **Transport label `unix-socket`, not `socket`.** The list of reportable values is closed (ADR 15, Proposed); adding one would need the team's decision.
5. **The resident Host is still composed with origin `mcp`.** Every socket request carries its own context; the composed origin is only the least-privilege default.
6. **[Rule 1] Tests that relied on the CLI being a second writer** (`product-e2e`, `read-only-flow`, `adr-e2e`, `precise-e2e`, `bin-lifecycle`). Assertions are kept. The lease cases give the server a host of its own (another `XDG_CACHE_HOME`) or end the shared host first. Where the other holder ends, `product-e2e` now polls `build` until the CLI's host takes the lease over. `bin-lifecycle` ends the host before it checks the store.
7. **[Rule 2] Test isolation.** `cli-bin` and `package` tests now give the CLI a temporary HOME and cache and stop its host. `package.test.ts` would otherwise have started a host in the real `~/.cache`.

## Things a later plan or person must know

- **The host reads environment and configuration once, from whoever launched it.** Checked with real processes: a later `build` with another `GSD_ATLAS_STORE_DIR` exits 0, writes nothing to that directory and says nothing. From the code, the same holds for `GSD_ATLAS_USER_DIR`, `config.json` settings other than approvals, `PATH` for approved commands, and the diagnostics state directory. `allow` records into the caller's user directory, which the host reads only when it is also the host's.
- **Two cache directories mean two hosts.** A `build` with another `XDG_CACHE_HOME` answers `lease_held`, exit 3. The message (`src/tenant/messages.ts:37-52`) still says to end the agent session that started the holder, which is wrong when the holder is a resident host.
- **Takeover is not immediate.** A host that opened a store as follower takes the lease on its 10 to 30 second retry. Until then `build` answers `lease_held` even though the other holder has ended.
- **Ctrl-C or SIGTERM on `gsd-atlas build` no longer stops the build.** The CLI exits 130 or 143 and the host finishes it.
- **The host watches the worktree**, so `build` can report `parsed: 0` for a file written just before.
- **Where no host can be started** (for example a sandbox that forbids sockets), every command that opens a store now answers `host_unreachable`, except `health`. Before this plan they worked in process. Windows is unchanged.
- **User docs are out of date and were not edited:** `docs/reference/cli.md` (exit 3 rows and the `build` and `maintain` sections; no word of the host or of `host_unreachable`), `docs/how-to/keep-the-store-healthy.md:47`, `docs/explanation/how-freshness-and-the-writer-lease-work.md:23`, `docs/reference/mcp.md:313-342`.
- Any process that holds the client token can send origin `cli` (T-04-18, accepted in the plan).

## Known Stubs

None.

## User Setup Required

None.

## Self-Check: PASSED

The four commits are ancestors of HEAD and the modified files listed above exist.
