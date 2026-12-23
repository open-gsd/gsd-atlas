---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 04
subsystem: infra
tags: [unix-socket, lease-election, bearer-token, host-process, drain]

requires:
  - phase: 04-resident-guide-hook-path-and-environment-profile (plan 02)
    provides: "lint walls for src/host-transport"
provides:
  - "src/host-transport: hostPaths, electHost, connectOrElect, sayHello, serveHostSocket, ensureTokens, rotateHookToken, readToken, tokensEqual"
  - "Socket routes GET /v1/hello, POST /v1/handle, POST /v1/drain behind the client token"
  - "createLease exported from fact-store, with an optional lock file name"
affects: [04-07, 04-08, 04-12, 04-13, 04-17, 04-20]

actuals:
  tokens: 15227
  tasks: 3
  commits: 6
commits: 6
plan_head_before: ff9b2601a18a77ad3c472d81985fafec103d1bc5
plan_head_after: 5ccca2d56e810f255aaacff1f99533f1c88648b3

tech-stack:
  added: []
  patterns:
    - "The elected host is whoever holds BEGIN EXCLUSIVE on host-lease.db; there is no pid file and no stale-host check"
    - "Cross-process tests give each child its own HOME, XDG and temp directories, and a child exits when its stdin closes"

key-files:
  created:
    - src/host-transport/defaults.ts
    - src/host-transport/paths.ts
    - src/host-transport/tokens.ts
    - src/host-transport/election.ts
    - src/host-transport/server.ts
    - src/host-transport/index.ts
    - src/host-transport/paths.test.ts
    - src/host-transport/election.test.ts
    - src/host-transport/server.test.ts
    - src/host-transport/security.test.ts
    - scripts/host-election.test.ts
    - scripts/test-helpers/host-elector.ts
    - scripts/test-helpers/socket-request.ts
  modified:
    - src/fact-store/index.ts
    - src/fact-store/lease.ts
    - src/fact-store/fact-store.test.ts

key-decisions:
  - "A long cache path moves only the socket, into a 0700 directory named by a hash under the temp directory; the token is sent only to a socket whose directory this user owns"
  - "The host reads the client token file on each request, so the file alone decides which token is valid"
  - "Drain stops listening before it replies, and calls onDrain only after every handler has finished, including one whose client has gone"
  - "The host keeps its own request body deadline, because Node stops enforcing requestTimeout once the server is closing"

requirements-completed: [FOUND-02]

coverage:
  - id: D1
    description: "One host per user across processes: simultaneous starts, a later join, SIGKILL replacement, drain, and the long-path socket"
    requirement: FOUND-02
    verification:
      - kind: integration
        ref: "scripts/host-election.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "The socket answers only the client token; the hook token is refused; origin, body cap, request shape and timeout are checked"
    requirement: FOUND-02
    verification:
      - kind: integration
        ref: "src/host-transport/security.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "Host directory 0700, token files 0600, tokens kept across restarts, and hook token rotation"
    requirement: FOUND-02
    verification:
      - kind: unit
        ref: "src/host-transport/security.test.ts#rotating the hook token leaves the client token alone"
        status: pass
      - kind: integration
        ref: "scripts/host-election.test.ts#a SIGKILLed host is replaced"
        status: pass
    human_judgment: false
  - id: D4
    description: "connectOrElect retries with jitter, takes over from a holder that goes away, and ends as unreachable"
    verification:
      - kind: unit
        ref: "src/host-transport/election.test.ts"
        status: pass
    human_judgment: false
  - id: D5
    description: "The same behaviour on Linux"
    verification:
      - kind: other
        ref: "CI Test (ubuntu-latest) jobs; not run while executing this plan"
        status: unknown
    human_judgment: true
    rationale: "The plan was executed on macOS, so only CI shows the Linux run"

duration: 23min
completed: 2026-12-22
status: complete
---

# Phase 4 Plan 04: Resident host transport Summary

**One host per user and major version, elected with the Fact Store's SQLite lease, serving HTTP/1.1 on a Unix socket behind a client token, with a hello, a drain and a short socket path for long cache paths.**

## Performance

- **Duration:** 23 min
- **Started:** 2026-12-22T23:32:51Z
- **Completed:** 2026-12-22T23:55:39Z
- **Tasks:** 3
- **Files modified:** 16

## Task Commits

1. **Task 1: tracer, elect and answer one Request** - `975722e` (test), `faf1e75` (feat)
2. **Task 2: security, paths and drain** - `059ce25` (test), `372878d` (feat)
3. **Task 3: cross-process election** - `d7d4d26` (test), `5ccca2d` (test, the plan's message; it also holds the retry loop)

## TDD evidence

`gsd_run check tdd-red-evidence` returned RED_EVIDENCE_OK before each implementation. In each case the named target ran and failed on its planned assertion, against uncommitted stubs where the file would not otherwise load.

- **Task 1:** `one Request answered over the socket` failed because the election returned `client`.
- **Task 2:** `rotating the hook token leaves the client token alone` failed because the hook token file did not hold the returned token.
- **Task 3:** `gives up as unreachable after the configured tries, ...` failed with `client` where `unreachable` was expected.

## Verification

- `node --test src/host-transport/server.test.ts src/fact-store/lease.test.ts && npm run typecheck && npm run lint`: 25 pass, 0 fail; static checks pass. Run again after the Task 1 commit (tracer gate).
- `node --test src/host-transport/security.test.ts src/host-transport/paths.test.ts src/host-transport/server.test.ts && npm run typecheck && npm run lint`: 23 pass, 0 fail.
- `node --test scripts/host-election.test.ts src/host-transport/election.test.ts`: 7 pass, 0 fail, 0 skipped.
- `npm test`: first run 5271 tests, 1 fail (the export list, fixed below); second run exit 0, 5268 pass, 0 fail, 3 skipped.
- `npm run lint`, `npm run typecheck`, `npm run schema:check`: pass.
- No elector process was left running.

## Notes for later plans

- A caller that gets `role: 'host'` must call `serveHostSocket`, and release the lease when it exits. `serveHostSocket` removes a leftover socket file and does not check the lease itself.
- `onDrain` runs after the requests in flight have finished; the caller releases the lease there and exits.
- `connectOrElect` needs `version`. By default it asks 60 times, 25 to 75 ms apart (about 3 s). A client that drains an old host with long requests in flight may need more `tries` (plan 04-07).
- When the cache path is too long, the socket path depends on `tmpDir`. A client and a host with different `TMPDIR` values would look in different places, and the client would end as `unreachable` while the host holds the lease. Plan 04-07 chooses what to pass.
- `serveHostSocket` takes optional `timeouts`, and `sayHello(paths)` is exported.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `createLease` takes an optional `dbName`**
- **Found during:** Task 1
- **Issue:** The lock file name was fixed to `lease.db`, and the plan elects on `host-lease.db`.
- **Fix:** One optional field in src/fact-store/lease.ts; the default is unchanged.
- **Committed in:** `faf1e75`

**2. [Rule 2 - Security] Ownership checks on the host and socket directories**
- **Found during:** Tasks 1 and 2
- **Issue:** The fallback socket sits in a shared temp directory, where another user could plant a socket and receive the client token with a hello.
- **Fix:** The fallback socket has its own directory; a host or socket directory that is a link or another user's is refused, and `sayHello` sends no token to a socket in one.
- **Committed in:** `faf1e75`, `372878d`

**3. [Rule 1 - Bug] A 413 arrived as `EPIPE`**
- **Found during:** Task 2
- **Issue:** The host answered before the client had finished sending, and the client got a write error instead of the status.
- **Fix:** Every early refusal reads the body away, keeping none of it, before it answers.
- **Committed in:** `372878d`

**4. [Rule 3 - Blocking] The Fact Store export list test**
- **Found during:** Task 3 (full suite)
- **Issue:** `src/fact-store/fact-store.test.ts` lists the module's exports exactly.
- **Fix:** Added `createLease`, which the plan exports.
- **Committed in:** `5ccca2d`

### Other differences

- Added scripts/test-helpers/socket-request.ts, so the three test files share one socket request.
- A request with no token and a declared body over the cap gets 413, not 401, because the plan puts the body cap first. It does not reach the handler.
- Task 3 asks for a local Linux run. This machine is a Mac, so Linux is left to CI (coverage D5).

**Total deviations:** 4 auto-fixed. **Impact:** one additive lease option and tighter directory checks; no new package.

## Issues Encountered

None.

## Threat surface

The fallback socket directory under the system temp directory is covered by deviation 2. Another user who creates that directory first stops the host from starting there (denial of service); they get no token.

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

The transport is ready for plans 04-07 and 04-08. FOUND-02 is shared with later plans: `requirements.ready-ids` reports it blocked, so REQUIREMENTS.md is unchanged.

## Self-Check: PASSED
