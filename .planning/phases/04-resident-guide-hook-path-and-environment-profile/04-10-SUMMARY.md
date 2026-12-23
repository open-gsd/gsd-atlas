---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 10
subsystem: host
tags: [typescript, resident-host, guide, hooks, loopback, environment-profile, config]

requires:
  - phase: 04-resident-guide-hook-path-and-environment-profile
    provides: "Guide ask and tell (04-05), Rulebook profile status and confirmation (04-09), Claude Code hook adapter and loopback hook route, request origins (04-17)"
provides:
  - "composeGuide, ASK_KIND, TELL_KIND: the resident host serves ask and tell"
  - "request kinds profile_preview, profile_confirm, profile_status"
  - "the Claude Code hook route on the resident host, on hookPortOf(config)"
  - "host.hookPort, hookPortOf, writeHookPortSetting, openUserConfig, replaceUserConfig"
  - "scripts/test-helpers/hook-port.ts: pinTestHookPort for any test that starts the real bins"
affects: [04-12, 04-13, 04-18, 04-20, 04-21]

status: complete
actuals:
  tokens: 27900
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 88539ed505e55241e44456ffd2e97a1fe798b25a
plan_head_after: acf1e465523d2b136ff884911f66da006cffecd5

tech-stack:
  added: []
  patterns:
    - "One writer for the user configuration: open with the loader's reader and schema, replace through a temporary file and rename"
    - "A repository resolved for a directory is kept while the directory belongs to the same .git entry, read without a process"

key-files:
  created:
    - src/host/guide.ts
    - src/host/profile.ts
    - src/host/guide.test.ts
    - src/host/profile.test.ts
    - scripts/host-hook-e2e.test.ts
    - scripts/test-helpers/hook-port.ts
  modified:
    - src/host/host.ts
    - src/host/config.ts
    - src/host/allow.ts
    - src/host/types.ts
    - src/host/index.ts
    - src/host-client/index.ts
    - src/bin/gsd-atlas-host.ts
    - src/bin/compose.ts
    - src/tenant/create.ts
    - src/tenant/types.ts

key-decisions:
  - "code_find is the fallback when code_context finds no definition for a named symbol"
  - "Several symbols in one ask are merged into result.symbols[], with s1-, s2- prefixes on citation ids and text references"
  - "A route that can not open for a reason other than a held port is reported on stderr and leaves the socket serving"

requirements-completed: [GUIDE-02, GUIDE-03, GUIDE-07, FOUND-03]

coverage:
  - id: D1
    description: "tell and ask reach the Guide in the resident host with the Rulebook's profile status; ask changes neither the store nor the ledger"
    requirement: GUIDE-03
    verification:
      - kind: integration
        ref: "src/host/guide.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "Profile preview, confirm and status are host request kinds; mcp and hook origins can not confirm"
    requirement: PROF-03
    verification:
      - kind: integration
        ref: "src/host/profile.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "Hook calls reach the same verdicts as tell over the socket, with no process start on an unindexed repository after the first call for its directory"
    requirement: FOUND-03
    verification:
      - kind: e2e
        ref: "scripts/host-hook-e2e.test.ts#hook calls start no process"
        status: pass
      - kind: e2e
        ref: "scripts/host-hook-e2e.test.ts#a hook call and a tell over the socket reach the same verdict"
        status: pass
    human_judgment: false
  - id: D4
    description: "One source for the hook port; a held port leaves the socket serving and status says so"
    requirement: FOUND-03
    verification:
      - kind: e2e
        ref: "scripts/host-hook-e2e.test.ts#host listens on the configured hook port"
        status: pass
      - kind: e2e
        ref: "scripts/host-hook-e2e.test.ts#hook port collision keeps the socket serving"
        status: pass
      - kind: unit
        ref: "src/host/config.test.ts#host.hookPort: the one source of the hook port"
        status: pass
    human_judgment: false
---

# Phase 4 Plan 10: Guide and hook route on the resident host Summary

The resident host now answers `ask`, `tell` and the three profile kinds, and serves Claude Code's PreToolUse `http` hook on one configured loopback port into the same Guide.

## Commits

| Task | RED | GREEN |
|------|-----|-------|
| 1: tell through the host (tracer) | e652ab8 | ebbac66 |
| 2: ask and the profile kinds | dc64463 | 3fe11ad |
| 3: the hook route and the port setting | dd7c2b4 | acf1e46 |

## TDD Gate Compliance

Each task has a failing `test(04-10)` commit before its `feat(04-10)` commit, and each RED record passed `check tdd-red-evidence`. The case `ask leaves the store and the ledger untouched` passed before the implementation as well: it states an invariant.

## Verification

| Command | Result |
|---------|--------|
| `node --test scripts/host-hook-e2e.test.ts src/host/guide.test.ts src/host/config.test.ts` | 33 of 33 pass |
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |
| `npm run schema:check` | exit 0 |
| `npm test` | exit 0: 5484 tests, 5481 pass, 0 fail, 3 skipped |

## Deviations from Plan

**1. [Rule 3 - Blocking] `Tenant.freshen`.** The Guide's freshness port needs the held tenant to check paths. Added to `src/tenant/types.ts` and `src/tenant/create.ts`. Commit ebbac66.

**2. [Rule 2 - Missing] `status` reports a held hook port.** `src/host/host.ts` adds the warning `hook_port_in_use` to the status envelope; `HostOptions.hookPort()` returns `listening`, `in_use` or `off`. Commit acf1e46.

**3. [Rule 3 - Blocking] One writer for `config.json`.** `writeHookPortSetting` and `addAllowEntry` now share `openUserConfig` and `replaceUserConfig` in `src/host/config.ts`. `addAllowEntry` keeps its messages. Commit acf1e46.

**4. [Rule 1 - Bug] Hook calls asked git every time.** Resolving the request's repository starts git. `src/host/guide.ts` now keeps the answer per directory, keyed by the nearest `.git` entry. A directory with no `.git`, or a repository with no commit, is resolved again each time. Commit acf1e46.

**5. [Rule 3 - Blocking] `src/bin/compose.ts`.** Added `hookPort`, the `wrapRunner` test hook and `Composed.config`. The bin exports `serveResidentHost` behind `import.meta.main`, so a test can run the host in its own process. Commit acf1e46.

**6. [Rule 3 - Blocking] Existing tests would have taken port 46375.** Once the host serves the route, every test that launches the real bins needs a port of its own. Added `pinTestHookPort` and called it from `mcp-process.ts`, `fixture-repo.ts`, `bin-lifecycle`, `cli-bin`, `adr-e2e`, `emit-e2e`, `explain-e2e`, `precise-e2e` and `package` tests. Two assertions or setups changed, neither weaker:

- `package.test.ts`: the user directory is now expected to hold only `config.json`, with unchanged bytes, where it was expected to be empty.
- `bin-lifecycle.test.ts`: the broken-configuration case starts a host before breaking the file.

This was checked with temporary uncommitted code in the bin that recorded, instead of binding, any host about to take 46375. All test files that can launch a bin were run; the ones that recorded such a host were fixed and run again, and recorded none. Commit acf1e46.

## Notes for later plans

- **Process starts on an indexed repository (not covered by a test).** A temporary probe that built the index first saw git (`check-attr`, `config`, `hash-object`) started inside the host by the path freshness check, three rounds over the hook calls. No Node process starts per call. The plan's "no process start" holds in the committed test on an unindexed repository.
- **First call for a directory** runs git to resolve the repository; the test warms up with one SessionStart `tell` before counting.
- **Repeated session events (04-12).** As built, the host does not make them fresh: it passes the event id through unchanged, and the Guide answers a known id from its ledger. The host can do it without changing the published id rule: in `composeGuide`, hand `createGuide` a ledger whose `get` returns nothing when the kind is `session_start` or `before_compaction`. `put` keeps the first row (`ON CONFLICT DO NOTHING`) and the reply is then the new verdict. Not implemented here.
- **04-13:** `init` gets `hookPortOf`, `writeHookPortSetting`, `ensureTokens`, `rotateHookToken`, `HOOK_TOKEN_FILE`, `DEFAULT_HOOK_PORT` and `HOOK_COMMAND_TIMEOUT_MS` from host-client. A running host reads its port once, at start, so it has to be drained after the setting changes.
- **04-18:** `profile_confirm` takes `sha256` and `human_id`. Preview and status carry values read from the repository; clean them before printing.
- **04-20:** the route's `diagnostics().hook_token_unreadable` and the handler's `diagnostics().malformed` are not in `status` yet.
- **Any new test that starts the real bins** must call `pinTestHookPort` before the first one starts.
- **Two hosts of one user** (different cache directories) share the configured port: the second records `hook_port_in_use`.

## Other work worth doing

- Document `host.hookPort` and `hook_port_in_use` in the user docs.
- `npm ci` printed an audit advisory. Nothing was changed for it.

## Known Stubs

None.

## Self-Check: PASSED

The six created files exist, and the six commits are ancestors of HEAD.
