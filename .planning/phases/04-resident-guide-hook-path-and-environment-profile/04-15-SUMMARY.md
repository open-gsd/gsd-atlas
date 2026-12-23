---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 15
subsystem: infra
tags: [mcp, modelcontextprotocol-server-2.6.0, dependency, stdio, opentelemetry]

requires:
  - phase: 04-resident-guide-hook-path-and-environment-profile
    provides: "fourteen MCP tools and the CLI, MCP and hook parity tests (04-11)"
provides:
  - "@modelcontextprotocol/server pinned at exactly 2.6.0, with the MCP contract unchanged"
affects: [04-13, 04-16, 04-20]

status: complete
actuals:
  tokens: 711
  tasks: 2
  commits: 1
commits: 1
plan_head_before: c127df9c5c7ebcfdec40b5f19e84df173ae5eecb
plan_head_after: dcdbb44665e84612ce6b2704540cbaeeabf13d39

tech-stack:
  added: ["@modelcontextprotocol/server 2.6.0 (from 2.3.1)", "@opentelemetry/api 1.9.1 (new, transitive)"]
  patterns: []

key-files:
  created: []
  modified:
    - package.json
    - package-lock.json

key-decisions:
  - "D-13 applied: @modelcontextprotocol/server 2.6.0, exact pin"
  - "The shim needed no change: the StdioServerTransport class is byte-identical in 2.3.1 and 2.6.0"

requirements-completed: [GUIDE-01, FOUND-04]

coverage:
  - id: D1
    description: "package.json pins @modelcontextprotocol/server at 2.6.0 and the MCP contract tests pass unchanged"
    requirement: GUIDE-01
    verification:
      - kind: integration
        ref: "node --test scripts/mcp-stdio.test.ts scripts/parity.test.ts scripts/verdict-parity.test.ts scripts/host-resident-e2e.test.ts src/mcp-shim/mcp.test.ts"
        status: pass
      - kind: integration
        ref: "npm test"
        status: pass
    human_judgment: false
  - id: D2
    description: "The server's replies over stdio are byte-identical on 2.3.1 and 2.6.0, on the 2025-06-18 handshake and on 2026-07-28"
    requirement: FOUND-04
    verification:
      - kind: manual_procedural
        ref: "one-off comparison script, not committed: initialize or server/discover, tools/list and refused calls, diffed"
        status: pass
    human_judgment: false

duration: 6min
completed: 2026-12-23
---

# Phase 4 Plan 15: MCP SDK 2.6.0 Summary

**`@modelcontextprotocol/server` moved from 2.3.1 to exactly 2.6.0, with no change to source or tests and byte-identical replies from the server.**

## Team decisions

The Open GSD team answered on 2026-12-22. Recorded verbatim from 04-CONTEXT.md:

> - **D-13:** Move `@modelcontextprotocol/server` from 2.3.1 to 2.6.0, with the contract tests as the check. `bump`

Resolved value: `bump` (to 2.6.0).

## Package check, before the install

- `npm view @modelcontextprotocol/server@2.6.0`: repository `modelcontextprotocol/typescript-sdk`, Apache-2.0, no `preinstall`, `install`, `postinstall` or `prepare` script.
- `@modelcontextprotocol/core@2.6.0` (same repository) and `@opentelemetry/api@1.9.1` (`open-telemetry/opentelemetry-js`, Apache-2.0): no install script either.
- Installed with `npm install --save-exact --ignore-scripts`. `npm audit --omit=dev` found 0 vulnerabilities.

## Every transitive change in package-lock.json

| Package | Before | After |
|---------|--------|-------|
| `@modelcontextprotocol/server` (direct) | 2.3.1 | 2.6.0 |
| `@modelcontextprotocol/core` | 2.3.1 | 2.6.0 |
| `@opentelemetry/api` | absent | 1.9.1 (new, a dependency of server at `~1.9.0`) |

`zod` is unchanged. No other direct dependency changed.

## Changelog read

`packages/server/CHANGELOG.md` on `main` of `modelcontextprotocol/typescript-sdk`, sections 2.4.0 to 2.6.0.

- 2.5.0 adds `@opentelemetry/api` and an `openTelemetry` option that is off by default. The installed code turns instrumentation on only for `openTelemetry === true`, and Atlas does not pass the option.
- 2.5.0 also adds server extensions and a text block for results that have `structuredContent` and no `content`. Atlas uses neither.
- 2.6.0 reads large stdio messages in linear time, fixes two read loops, and answers schema-invalid params of spec methods with `-32602` instead of `-32603`. The requests compared here got the same codes on both versions.
- In the installed code, `serveStdio` differs by one added `await` for extension setup.

## Performance

- **Duration:** 6 min
- **Started:** 2026-12-23T02:10:02Z
- **Completed:** 2026-12-23T02:16:33Z
- **Tasks:** 2 of 2
- **Files modified:** 2

## Task Commits

1. **Task 1: record the team decision** - no commit of its own (the plan says so); recorded above.
2. **Task 2: tracer, apply the bump** - `dcdbb44` (build)

## Verification

Run with a temporary HOME and XDG directories.

| Command | Result |
|---------|--------|
| D-13 count in 04-CONTEXT.md | 1 |
| The plan's five test files on 2.3.1, before the bump | 56 passed, 0 failed |
| The same five files on 2.6.0, unchanged | 56 passed, 0 failed |
| `npm run typecheck`, `npm run lint` | exit 0 |
| `npm test` on 2.6.0 (first run) | 5393 tests, 5390 passed, 0 failed, 3 skipped |
| `"@modelcontextprotocol/server": "2.6.0"` in package.json | 1 |

No resident host was left running.

- **Schema check:** `npm run schema:check` exit 0.
- **Tracer gate:** no expansion task follows the tracer, and the project instructions say not to re-run passing tests, so the verify command was not run a second time.

## TDD Gate Compliance

Task 2 is marked `tdd="true"` but has no RED commit. The plan's behaviour is that nothing an agent sees changes, so there is no new behaviour for a failing test to describe. The existing contract tests are the check: they passed on 2.3.1 before the bump and on 2.6.0 after it, unchanged.

## Decisions Made

None beyond D-13.

## Deviations from Plan

- No RED commit for Task 2 (see TDD Gate Compliance).
- `src/mcp-shim/server.ts`, `src/mcp-shim/index.ts` and `scripts/mcp-stdio.test.ts` are in the plan's file list and did not need a change.

No auto-fixed issues.

## Other places that name the old version

Outside `package.json` and `package-lock.json`, only `.planning/` records name 2.3.1 (STATE.md, earlier phase and research files). No document, notice or test needed a change.

## Threat Flags

| Flag | File | Description |
|------|------|-------------|
| threat_flag: dependency | package-lock.json | `@opentelemetry/api` is now installed and imported with the SDK. It records nothing while `openTelemetry` is not passed. Turning that option on would send spans to whatever the process has registered, which needs the Open GSD team's decision under ADR 15. |

A published install resolves `~1.9.0` itself, so a user can get a later 1.9.x than the 1.9.1 in the lockfile.

## Known Stubs

None.

## Work seen and left alone

- No test asserts that `openTelemetry` stays off.
- The "EOF in the same chunk as a request" case in `scripts/mcp-stdio.test.ts` checks for no hang and no torn frame. It does not prove that `runMcpShim` waits for a call still in flight.

## Issues Encountered

None.

## Next Phase Readiness

Plans that change the shim now build on the 2.6.0 SDK.

## Self-Check: PASSED

The SUMMARY and commit `dcdbb44` exist on this branch.
