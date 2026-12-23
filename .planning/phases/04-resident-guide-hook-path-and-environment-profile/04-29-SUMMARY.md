---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 29
subsystem: host
tags: [resident-host, unix-socket, idle-eviction, adr, gap-closure, tests]

requires:
  - phase: 04-26
    provides: "GET /v1/hold, HostLifetime.hold() and holdResidentHost"
provides:
  - "src/host-client/hold.test.ts: the client side of a hold, with the folder of another user (T-04-70)"
  - "server, lifetime and end-to-end cases that a held connection only prevents the idle stop"
  - "ADR 16 amendment of 2026-12-23: what counts as active"
affects: [phase-04-verification, FOUND-02, FOUND-04]

actuals:
  tokens: 6056
  tasks: 2
  commits: 2
commits: 2
plan_head_before: c35b9e26d31d0b2e187ba340243d63cdee7d5e43
plan_head_after: c8b10c3bbcf13d4bb07c4758863174434d5f1e21

tech-stack:
  added: []
  patterns:
    - "A closing host, which no longer listens, is reached in a test by a second request on a connection that already has one"

key-files:
  created:
    - src/host-client/hold.test.ts
  modified:
    - src/host-transport/server.test.ts
    - src/bin/host-lifetime.test.ts
    - scripts/host-hold-e2e.test.ts
    - docs/adr/16-host-process-model.md
    - docs/adr/README.md

key-decisions:
  - "No product code changed: what plan 04-26 built passed every case, so close() got no correction and no timeout"

requirements-completed: [FOUND-02, FOUND-04]

coverage:
  - id: D1
    description: "A drain, a signal, a lost file and close() end a held host, and a request in flight still gets its answer"
    requirement: "FOUND-02"
    verification:
      - kind: integration
        ref: "src/host-transport/server.test.ts#does not keep close() from resolving, which waits for the request in flight and releases each hold once"
        status: pass
      - kind: e2e
        ref: "scripts/host-hold-e2e.test.ts#a signal ends a held host"
        status: pass
      - kind: e2e
        ref: "scripts/host-hold-e2e.test.ts#a drain ends a host that an MCP server holds"
        status: pass
      - kind: unit
        ref: "src/bin/host-lifetime.test.ts#ends when a file that makes it reachable is removed, although it is held"
        status: pass
    human_judgment: false
  - id: D2
    description: "A drained host is replaced at the MCP server's next tool call"
    requirement: "FOUND-04"
    verification:
      - kind: e2e
        ref: "scripts/host-hold-e2e.test.ts#an MCP server whose host was drained gets its next answer from a new host"
        status: pass
    human_judgment: false
  - id: D3
    description: "A host without the hold route answers 404, the hold asks again, and tool calls go on being answered"
    requirement: "FOUND-04"
    verification:
      - kind: e2e
        ref: "scripts/host-hold-e2e.test.ts#an MCP server keeps answering tool calls with a host that has no hold route"
        status: pass
      - kind: integration
        ref: "src/host-client/hold.test.ts#asks again after a 404 from an older host, a 401 and a 503 from a stopping one"
        status: pass
    human_judgment: false
  - id: D4
    description: "A socket in a folder of another user gets no connection, so the client token never goes there"
    requirement: "FOUND-02"
    verification:
      - kind: integration
        ref: "src/host-client/hold.test.ts#a host socket in a folder of another user gets no connection"
        status: pass
    human_judgment: false
  - id: D5
    description: "Idle time runs from the last release, to the millisecond; holders may leave in any order and count once"
    requirement: "FOUND-02"
    verification:
      - kind: unit
        ref: "src/bin/host-lifetime.test.ts#counts the idle time from the release: one millisecond short of it stays, the full time ends"
        status: pass
    human_judgment: false
  - id: D6
    description: "ADR 16 amendment says what counts as active"
    verification:
      - kind: integration
        ref: "scripts/adr.test.ts"
        status: pass
    human_judgment: true
    rationale: "The test checks the form of the record. A reader has to judge whether the wording is right for the proposal."

duration: 7min
completed: 2026-12-23
status: complete
---

# Phase 4 Plan 29: A held connection only prevents the idle stop Summary

**Tests show that a drain, a signal, lost files and builds without the hold are not delayed or broken by a held connection, and ADR 16, a proposal, now says what counts as active.**

## Performance

- **Duration:** about 7 min
- **Completed:** 2026-12-23T14:01Z
- **Tasks:** 2
- **Files modified:** 6

## Task Commits

1. **Task 1 (tracer)**: `a30fa12` (test)
2. **Task 2**: `c8b10c3` (docs)

The tracer's verify is automated only. It was run again after the commit and passed, so no checkpoint was raised.

## Which cases passed at once

All of them. Every case in `server.test.ts`, `host-lifetime.test.ts`, `hold.test.ts` and `host-hold-e2e.test.ts` passed once the test code itself was right, so no product file changed. Three faults were in the new test code and were fixed before the commit:

- an import of `ensurePrivateDir`, which `host-transport` does not export (the tests make the folder with mode 0700 instead);
- a regex for the status lines anchored to a line start, although the second one follows a body with no line break;
- a type error from a `let` client narrowed inside a loop.

## T-04-70: the case can fail

With the directory check taken out of `src/host-client/hold.ts` (the line read `const token = readToken(paths.clientToken);`), `node --test --test-reporter=tap src/host-client/hold.test.ts` exited 1: 6 tests, 5 passed, 1 failed.

```
    not ok 6 - a host socket in a folder of another user gets no connection
      failureType: 'testCodeFailure'
      error: |-
        the server got a connection from a folder of another user

        1 !== 0
      code: 'ERR_ASSERTION'
      expected: 0
      actual: 1
```

`check tdd-red-evidence` classified the run `RED_EVIDENCE_OK` (`target_test_failed`). The check was then put back, `hold.ts` is unchanged against the base, and the commit has the check.

## TDD Gate Compliance

Task 1 has a `test` commit and no `feat` or `fix` commit, because the behaviour came with plan 04-26 and no case failed against it. The only failing run is the deliberate one above.

## Verification

- Task 1 command: exit 0, 184 of 184 passed, 0 skipped; `npm run typecheck` exit 0. The first run of it had 184 passing and one type error in a new test, fixed before the commit.
- `npx eslint` on the three changed files under `src/`: exit 0. ESLint has no configuration for `scripts/`.
- Task 2: `node --test scripts/adr.test.ts`: 83 of 83 passed.
- `grep -c '^## Amendment' docs/adr/16-host-process-model.md`: 3 (was 2). `grep -c 'host-process-model - ' docs/adr/README.md`: 2 (was 1).
- `git diff 0887a4d -- docs/adr/16-host-process-model.md`: 10 lines added, none removed.
- No process from this worktree's bins was left.
- `npm test`, `npm run lint` and `npm run schema:check` were not run; the plan leaves them to the end of plan 04-28.

## Decisions Made

See `key-decisions`.

## Deviations from Plan

No behaviour differs. Cases beyond the plan's list:

- an end-to-end case with a real MCP server and a stand-in for an older host, for the acceptance criterion that a 404 leaves the MCP server serving tool calls;
- `stop()` while the hold is waiting to ask again;
- a look at which the idle time is reached while a holder has just connected.

No existing assertion changed. `host-lifetime.test.ts` got an optional `checkMs` on its `world` helper, and `host-hold-e2e.test.ts` got its environment set-up split out of `makeWorld`.

## Issues Encountered

The read guard refused direct reads of indexed source and no Memtrace tool was available in this session, so the agent built a CodeGraph index in the worktree and read through it, the route the guard names.

## Found, not changed

- The T-04-70 case has no skip condition, as the plan asks. On Windows it would fail, because it listens on a Unix socket. CI does not run Windows.
- Decision 1 of ADR 16 says the host unloads idle repositories after 10 minutes; `HOST_DEFAULTS.idleEvictMs` is 30 minutes for a repository as for the host. The new amendment does not name a figure for repositories.

## Known Stubs

None.

## User Setup Required

None.

## Self-Check: PASSED

`src/host-client/hold.test.ts` and the amendment are present, and `a30fa12` and `c8b10c3` are ancestors of HEAD.
