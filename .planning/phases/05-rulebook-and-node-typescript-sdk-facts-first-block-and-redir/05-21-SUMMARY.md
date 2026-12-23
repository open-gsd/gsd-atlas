---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "21"
subsystem: host
tags: [node, sdk-facts, network, resident-host, warm-start, rules-refresh, catalog]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "05-18 buildNodeFacts and the node-releases record, 05-45 catalog, rulebook composition and judge port"
provides:
  - "createFactsKeeper: the one caller of the Node facts build (want, refresh, ready, state, lastReport, warm, close)"
  - "factsRange: the Node range of a confirmed profile"
  - "Request kind rules_refresh for a person, reply schema gsd-atlas.rules-refresh/1"
  - "Host.warm, HostOptions.fetch and HostOptions.background"
  - "Warm start of the resident host with a bounded wait for an edit that arrives early"
affects: [05-23, 05-25, 05-26, 05-31, 05-41, 05-43, 05-46]

actuals:
  tokens: 18900
  tasks: 3
  commits: 6
commits: 6
plan_head_before: e1881973562fdc52d96d45614f899ba9c02b98c0
plan_head_after: e4060e12a1bba28617eb566b9368c657fb96c6ac

tech-stack:
  added: []
  patterns:
    - "Network access is opted into by composition: a Host without `fetch` requests nothing, and only the entry points pass one"
    - "A catalog cache is opened for one job and closed after it"
    - "An early hook call gets a bounded wait, then an unchecked verdict that is not stored"

key-files:
  created:
    - src/host/facts.ts
    - src/host/facts.test.ts
    - src/host/warm.ts
    - src/bin/host-facts.test.ts
    - scripts/test-helpers/no-downloads.ts
  modified:
    - src/host/host.ts
    - src/host/types.ts
    - src/host/guide.ts
    - src/host/profile.ts
    - src/host/profile.test.ts
    - src/bin/gsd-atlas-host.ts
    - src/bin/compose.ts
    - src/bin/gsd-atlas.ts
    - src/bin/gsd-atlas-mcp.ts
    - src/fact-store/index.ts
    - src/fact-store/fact-store.test.ts
    - scripts/verdict-parity.test.ts
    - scripts/hook-command-e2e.test.ts
    - scripts/profile-cli-e2e.test.ts

key-decisions:
  - "An absent HostOptions.fetch means no download, so no Host built by a test can reach the network by default"
  - "A failed build is retried only by the next recheck or a refresh, never by an event"
  - "Only a refresh removes a catalog, and only for a damaged file or one that is no database"
  - "The bounded wait wraps the judge port in the Host, so the Rulebook composition is unchanged"

requirements-completed: []

coverage:
  - id: D1
    description: "One build at a time for every wanted range, a failed build is not repeated by events, and a recheck costs one request"
    requirement: SDK-01
    verification:
      - kind: unit
        ref: "src/host/facts.test.ts#ten wants start one build"
        status: pass
      - kind: unit
        ref: "src/host/facts.test.ts#waiting for facts never repeats a failed build"
        status: pass
      - kind: unit
        ref: "src/host/facts.test.ts#a recheck costs one request"
        status: pass
    human_judgment: false
  - id: D2
    description: "Confirming the profile, or the first event of a confirmed repository, starts the download without waiting for it"
    requirement: SDK-01
    verification:
      - kind: integration
        ref: "src/host/profile.test.ts#a confirmation does not wait for the download"
        status: pass
      - kind: integration
        ref: "src/host/facts.test.ts#an edit does not wait for the download and leaves the Node rules unchecked"
        status: pass
    human_judgment: false
  - id: D3
    description: "The off switch stops every path, and an agent cannot start a refresh"
    requirement: SDK-01
    verification:
      - kind: integration
        ref: "src/host/facts.test.ts#a host of a user who turned the download off requests nothing"
        status: pass
      - kind: integration
        ref: "src/host/facts.test.ts#an agent cannot start a refresh"
        status: pass
    human_judgment: false
  - id: D4
    description: "The resident host loads at its start, and a hook call during the load waits a bounded time and is never blocked by it"
    requirement: RULE-06
    verification:
      - kind: integration
        ref: "src/host/facts.test.ts#a call during the start waits for the one load"
        status: pass
      - kind: integration
        ref: "src/host/facts.test.ts#a load that hangs lets the edit go ahead"
        status: pass
    human_judgment: false
  - id: D5
    description: "A background download does not keep the resident host alive, and a host that lost the election downloads nothing"
    requirement: SDK-01
    verification:
      - kind: integration
        ref: "src/bin/host-facts.test.ts#a download that runs when the idle time passes is aborted, and the host ends"
        status: pass
      - kind: integration
        ref: "src/bin/host-facts.test.ts#a host that lost the election downloads nothing"
        status: pass
    human_judgment: false
  - id: D6
    description: "A refresh builds a damaged catalog anew and leaves a newer or unreadable one as it is"
    verification:
      - kind: unit
        ref: "src/host/facts.test.ts#a refresh builds a damaged catalog anew"
        status: pass
      - kind: unit
        ref: "src/host/facts.test.ts#a refresh leaves the catalog of a newer Atlas as it is"
        status: pass
      - kind: unit
        ref: "src/host/facts.test.ts#a refresh leaves a catalog it is not allowed to read"
        status: pass
    human_judgment: false

duration: 30min
completed: 2026-12-23
status: complete
---

# Phase 05 Plan 21: When Node's data is fetched Summary

**Confirming a profile, the first event of a confirmed repository, a person's `rules_refresh` and the resident host's daily recheck now drive the Node facts build, and the resident host loads its judging grammars before the first hook call needs them.**

## Performance

- **Duration:** about 30 min (the start was not recorded; measured from the worktree's creation)
- **Completed:** 2026-12-23
- **Tasks:** 3 of 3

## Task Commits

1. **Task 1: The keeper** - `ce23251` (test), `5bdbc57` (feat)
2. **Task 2: What starts a build** - `1983825` (test), `92ba2a0` (feat)
3. **Task 3: Warm start in the resident host** - `36bcd21` (test), `e4060e1` (feat)

## Verification

- Each task's verify command passed with `npm run typecheck` and `npm run lint`. `npm run schema:check` passed.
- A run of `src/**/*.test.ts` and 31 script test files gave 5034 tests: 5033 passed, 1 skipped, 0 failed. In that run the resident host's `fetch` was temporarily replaced with one that logs and refuses, and it logged no request. The probe was removed before the commit.
- `npm test` was not run.

## Deviations from Plan

**1. [Rule 2] Downloads need an injected `fetch`.** A Host without `HostOptions.fetch` requests nothing. The entry points pass the process's `fetch`, which changed `src/bin/compose.ts`, `src/bin/gsd-atlas.ts` and `src/bin/gsd-atlas-mcp.ts`, outside the plan's file list. (`e4060e1`)

**2. [Rule 3] The keeper is not passed to the Rulebook composition.** `src/host/rulebook.ts` belongs to plan 05-20. The Guide composition got an `onReading` callback (`src/host/guide.ts`), and the bounded wait and the shared grammar loads are in the new `src/host/warm.ts`. (`92ba2a0`, `e4060e1`)

**3. [Plan note] A refresh removes a damaged catalog.** `src/fact-store/index.ts` now exports `isCorruptionError`, and the pinned export list was updated. (`5bdbc57`) A busy catalog has no test of its own: removal happens only for SQLite codes 11 and 26.

**4. `refresh` takes an optional range**, so a refresh in a fresh process builds the repository's lines and reports them as built.

**5. [Rule 2] Real-bin tests turn the download off.** The new `scripts/test-helpers/no-downloads.ts` is used by the verdict-parity, hook-command and profile end-to-end tests. (`e4060e1`)

**6. New test file `src/bin/host-facts.test.ts`** for the idle abort, the lost election and the start of the resident host.

## Issues Encountered

- **A test run reached the real nodejs.org.** After the entry points got `fetch` and before deviation 5, the verdict-parity, hook-command and profile end-to-end tests ran once with real resident hosts, and verdict-parity a second time. Its failure showed facts arriving between two calls, so at least that host downloaded Node's data. The data went to the tests' temporary folders and none of it is in the repository. A preload guard set through `NODE_OPTIONS` did not reach those hosts.
- One failing-test run of the warm-start cases hung on loads that never end. The agent stopped its own test process and added time limits to the cases.

## TDD Gate Compliance

Each task has a `test(05-21)` commit before its `feat(05-21)` commit, and each passed `check tdd-red-evidence`. Task 3's evidence is from `src/bin/host-facts.test.ts` alone: the timed-out cases in `facts.test.ts` made that report unreadable to the check.

## Known Stubs

None.

## Next Phase Readiness

- **05-26:** `rules_refresh` takes `{repo?, cwd?}` and replies `{built, kept, failed: [{source, reason}]}`, with `off: true` when the download is off. It waits for the whole download. A catalog that can not be used is `{source: "the SDK catalog", reason: "catalog_unavailable"}`.
- **05-25:** the handling to move is `refreshRequest` in `src/host/host.ts`.
- **05-31:** `ready(range)` answers `ready`, `missing` or `off` and never repeats a failed build.
- **05-20 merge:** `NOT_LOADED` in `src/host/warm.ts` lists `atlas/api-availability`, `atlas/deprecated-api` and `atlas/experimental-api`. Run `src/host/facts.test.ts` after the merge.
- **Later real-bin tests** that confirm a profile must call `blockTestDownloads(userDir)`.
- **05-41 and 05-43:** `rules_refresh` and the `providers.disabled` id `nodejs-api-data` are not in the user docs yet.
- **Limits:** the Rulebook keeps its own catalog connection, so after a damaged file is rebuilt, a running host leaves rules unchecked until it restarts. The resident host reads `providers.disabled` at its start only. On Windows, a confirmation through the in-process CLI starts a download that ends with the command.
- SDK-01 and RULE-06 stay open: sibling plans share them.

## Self-Check: PASSED

The created files and the six task commits were found.
