---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 05
subsystem: api
tags: [guide, verdict, sqlite, ledger, idempotency, session-context]

requires:
  - phase: 04-resident-guide-hook-path-and-environment-profile (plan 02)
    provides: verdict and Guide schemas, degraded codes, lint walls
  - phase: 04-resident-guide-hook-path-and-environment-profile (plan 19)
    provides: "Q12 = persist (D-06)"
provides:
  - "createGuide(deps): ask and tell behind ports, independent of transport"
  - "openLedger: event id to verdict store on disk, consulted marks in memory"
  - "renderSessionContext and CONTEXT_MAX_CHARS"
affects: [04-08, 04-10, 04-11, 04-12]

actuals:
  tokens: 9938
  tasks: 3
  commits: 6
commits: 6
plan_head_before: ff9b2601a18a77ad3c472d81985fafec103d1bc5
plan_head_after: 80a14365bf12508bafb5db7c9e7d1c567c5a7095

tech-stack:
  added: []
  patterns:
    - "The Guide takes every outside fact through a port (profile status, staleness, outage note, back-ends)"
    - "First verdict stored for an event id wins; nothing awaits between the last lookup and the store"

key-files:
  created:
    - src/guide/guide.ts
    - src/guide/ask.ts
    - src/guide/tell.ts
    - src/guide/ledger.ts
    - src/guide/context.ts
    - src/guide/ask.test.ts
    - src/guide/tell.test.ts
    - src/guide/ledger.test.ts
    - src/guide/context.test.ts
  modified:
    - src/guide/index.ts
    - .planning/REQUIREMENTS.md

key-decisions:
  - "openLedger returns a Promise, because the SQLite kit opens asynchronously"
  - "An ask that names no worktree reports the profile as unconfirmed and advising only"
  - "A freshness check that fails counts as stale"
  - "Replies use the envelope schema ids gsd-atlas.verdict/1 and gsd-atlas.answer/1"
  - "The session context puts the profile and tool names before the lists, so a long list cannot cut them"

requirements-completed: [GUIDE-02, GUIDE-03, GUIDE-04, GUIDE-07, PROF-05, GUIDE-14]

coverage:
  - id: D1
    description: "tell returns proceed for every event kind and action, with the reason in degraded and the profile status"
    requirement: GUIDE-07
    verification:
      - kind: unit
        ref: "src/guide/tell.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "A replayed event id returns the stored verdict, also after the ledger file is reopened"
    requirement: GUIDE-04
    verification:
      - kind: unit
        ref: "src/guide/tell.test.ts#replay survives reopening the ledger"
        status: pass
      - kind: unit
        ref: "src/guide/ledger.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "ask answers in reading order with the back-end's envelope fields, a tier and a budget"
    requirement: GUIDE-02
    verification:
      - kind: unit
        ref: "src/guide/ask.test.ts"
        status: pass
    human_judgment: false
  - id: D4
    description: "ask writes nothing durable"
    requirement: GUIDE-03
    verification:
      - kind: unit
        ref: "src/guide/ask.test.ts#ask makes no durable write"
        status: pass
    human_judgment: false
  - id: D5
    description: "Session-start and before-compaction context, with the outage note through its port, capped at 10,000 characters"
    requirement: GUIDE-14
    verification:
      - kind: unit
        ref: "src/guide/context.test.ts"
        status: pass
      - kind: unit
        ref: "src/guide/tell.test.ts#outage note reaches the session context"
        status: pass
    human_judgment: false

duration: 18min
completed: 2026-12-22
status: complete
---

# Phase 4 Plan 05: Guide ask and tell Summary

**`createGuide` answers `tell` with a `proceed` verdict that is stored by event id in a SQLite ledger and replayed, and answers `ask` in the Guide's shape without any durable write.**

## Performance

- **Duration:** 18 min
- **Started:** 2026-12-22T23:32:39Z
- **Completed:** 2026-12-22T23:50:38Z
- **Tasks:** 3
- **Files modified:** 11

## Task Commits

1. **Task 1: tell, idempotency and the ledger** - `92d6165` (test), `42dae08` (feat)
2. **Task 2: every event kind and the session context** - `3e82be2` (test), `184c178` (feat)
3. **Task 3: ask** - `5983ba8` (test), `80a1436` (feat)

## TDD evidence

`gsd_run check tdd-red-evidence` returned RED_EVIDENCE_OK before each implementation, against uncommitted stubs so that the files loaded.

- **Task 1:** `replay survives reopening the ledger` failed. It first passed against the stub, so it was tightened to assert the first verdict's content before the RED commit. One expected row shape in `ledger.test.ts` was corrected in the feat commit (rows are plain objects).
- **Task 2:** `stale facts give proceed with stale` and `the context states the profile, the open work and the tool names` failed. One assertion was rewritten in the feat commit because `isWellFormed` is not in the project's TypeScript library.
- **Task 3:** `unbuilt intents answer not_built` failed on its `degraded` assertion.

## Verification

- Task 1 verify: 16 tests pass; typecheck and lint pass. Tracer gate: passed again after the commit.
- Task 2 verify: 48 tests pass; typecheck and lint pass.
- Task 3 verify: the four Guide test files, 66 tests pass; typecheck and lint pass.
- `npm test`: **exit 1**, 5307 tests, 5303 pass, 1 fail, 3 skipped. See Issues Encountered.
- `npm run lint`, `npm run typecheck`, `npm run schema:check` after the last commit: pass.

## Decisions Made

See `key-decisions`. The ledger uses a 5000 ms busy timeout (the approved `sqlite.busyTimeoutMs`) and indexes `recorded_seq`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `openLedger` is asynchronous**
- **Found during:** Task 1
- **Issue:** The plan writes `openLedger(...): Ledger`, but `openDatabase` returns a Promise.
- **Fix:** `openLedger` returns `Promise<Ledger>`.
- **Committed in:** `42dae08`

**2. [Rule 2 - Missing functionality] A failing freshness check**
- **Found during:** Task 2
- **Issue:** The plan does not say what a rejecting `staleness` port means.
- **Fix:** The verdict carries `stale`; `tell` does not throw.
- **Committed in:** `184c178`

**3. [Rule 2 - Missing functionality] An ask with no worktree**
- **Found during:** Task 3
- **Issue:** Only `intent` is required on ask, and `profileStatus` needs a worktree.
- **Fix:** The port is not called; the answer says unconfirmed and advising only.
- **Committed in:** `80a1436`

**Total deviations:** 3 auto-fixed. **Impact:** no schema or contract change.

## Issues Encountered

`scripts/explain-e2e.test.ts`, "CLI and MCP parity for a handle", failed once in the full run: one side's answer carried `degraded: ["reconciling"]` and the other did not. This plan's code is not used on that path. The file passed 7 of 7 when run again. The full suite was not run a second time, so Task 3's "`npm test` exits 0" is not shown by a single clean run here.

## Known Stubs

`rules`, `approved_way` and `facts` in an answer, and the open findings and checklist items in the session context, are always empty. This is planned: rules, findings and checklists arrive with the Rulebook's rules in Phase 5.

## Notes for later plans

- `openLedger` creates the parent directory. It throws on a file it cannot open or one with a newer schema version, so the host decides what happens then (plan 04-10).
- A host should always give `ask` a worktree or a session.
- An unconfirmed profile shows on an answer as `data.profile`; only verdicts add `profile_unconfirmed` to `degraded`.
- The back-end receives the whole token budget. The Guide's `rules`, `approved_way`, `facts` and `profile` fields are added on top, so a check on the whole serialized envelope must allow for them.
- A back-end reply with `ok: false` is passed on unchanged, with its own schema id.
- The `outageNote` port should not throw: `tell` does not catch it (plan 04-12).
- A replay is matched on the event id alone and returns the profile status and outage note stored with it. Phase 5, when verdicts can block, should decide whether that is still enough.
- The ledger stores the id, kind and verdict only, not paths or proposed content.
- Consulted marks last as long as the host process.
- `GuideDeps.clock` and `LedgerOptions.clock` are accepted and not read yet.

## User Setup Required

None.

## Next Phase Readiness

The host can now wire real back-ends (plan 04-10). `requirements.ready-ids` reports GUIDE-04 as ready, and it is marked complete; GUIDE-02, GUIDE-03, GUIDE-07, GUIDE-14 and PROF-05 are shared with later plans and stay open.

## Self-Check: PASSED
