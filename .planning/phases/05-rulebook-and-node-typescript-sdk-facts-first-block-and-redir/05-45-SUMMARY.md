---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "45"
subsystem: rules
tags: [rulebook, guide, hooks, concurrency, idempotency, fail-open]

requires:
  - phase: 05
    provides: "plan 05-01's `composeRulebook`, `judge`, the SDK catalog and the first block through the resident host"
provides:
  - "One shared judgement per event key while it runs, waited for at most `SHARED_JUDGEMENT_MS` (1000)"
  - "A verdict that let an edit through because the grammar engine threw is not stored in the session ledger"
  - "Nine end-to-end cases in which the first block must not happen, on a real resident host"
  - "`wrapEngine` test hook on `composeHost` and `serveResidentHost`"
affects: [05-14, 05-19, 05-25, 05-27, 05-28]

actuals:
  tokens: 8830
  tasks: 1
  commits: 2

tech-stack:
  added: []
  patterns:
    - "A judgement that threw is marked `failed` by the host, and its proceed verdict is not kept"

key-files:
  created: []
  modified:
    - src/host/rulebook.ts
    - src/host/guide.ts
    - src/host/host.ts
    - src/bin/compose.ts
    - src/bin/gsd-atlas-host.ts
    - scripts/first-block-e2e.test.ts

key-decisions:
  - "A failed judgement is one in which the grammar engine threw or `judgeEvent` rejected. Missing facts, an unavailable catalog and text that does not parse are answers, and their verdict is stored as before"
  - "A redirect is stored also when another part of its judgement failed"
  - "The ledger rule is in `src/host/guide.ts`, so `src/guide/` did not change"

patterns-established:
  - "Calls for one event share the running judgement, keyed by `eventKey`"

# GUIDE-05 and RULE-06 are shared with plans that have no summary yet, so neither is marked complete in REQUIREMENTS.md.
requirements-completed: [GUIDE-05, RULE-06]

coverage:
  - id: D1
    description: "An unconfirmed profile, missing facts, a catalog that is not a database and content that does not parse all let the edit through, the last three with the rule and reason unchecked"
    requirement: RULE-06
    verification:
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#an unconfirmed profile advises only"
        status: pass
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#missing facts never block"
        status: pass
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#a broken catalog never blocks"
        status: pass
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#content that does not parse never blocks"
        status: pass
    human_judgment: false
  - id: D2
    description: "One event is judged once and decided once, one call after the other or at the same time"
    requirement: GUIDE-05
    verification:
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#a replayed event is judged once"
        status: pass
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#one event sent twice at the same time is judged once"
        status: pass
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#two calls at the same time each get their own verdict"
        status: pass
    human_judgment: false
  - id: D3
    description: "A judgement that fails is not kept, and one that never ends holds up no other call"
    requirement: GUIDE-05
    verification:
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#a failed judgement is not kept"
        status: pass
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#a judgement that never ends holds up no other call"
        status: pass
    human_judgment: false

duration: 8min
completed: 2026-12-23
status: complete
commits: 2
plan_head_before: 73ce2bddb669f17fc3423976e0e2790d36a5ba90
plan_head_after: eaf0e12b910d85d220f346a237d340182c586c94
---

# Phase 05 Plan 45: What is not proven never blocks Summary

**Every unproven case of the first block now lets the edit through, one event is judged once even when two hook calls arrive together, and a judgement that throws or never ends neither gets kept nor holds up another call.**

## Performance

- **Duration:** about 8 min
- **Started:** 2026-12-23T21:54:11Z
- **Completed:** 2026-12-23T22:01:30Z
- **Tasks:** 1 of 1
- **Files:** 6

## Task Commits

1. **Task 1, RED:** `ed5c9ac` test(05-45): add failing tests for every way the first block could be wrong
2. **Task 1, GREEN:** `eaf0e12` feat(05-45): unproven, unconfirmed and unreadable never block

## Verification

- The plan's verify command (`node --test scripts/first-block-e2e.test.ts src/guide/tell.test.ts src/host/host.test.ts`, then `typecheck` and `lint`): 92 tests, 92 pass, both static checks clean. The first-block file holds 13 tests.
- Also run: the host, guide, hook-adapter, rulebook, bin and boundary tests with the host, hook, verdict-parity, docs-reference and profile end-to-end scripts (870 pass), `scripts/alpha-verdicts.test.ts` (19 pass) and `schema:check` (current).
- `npm test` was not run; the orchestrator runs it after the wave is merged.
- No test was unstable.

## TDD Gate Compliance

RED before GREEN. The RED run had 13 tests, 10 pass and 3 fail: `one event sent twice at the same time is judged once` (two engine runs where one was planned), `a failed judgement is not kept` (a verdict was stored) and `a judgement that never ends holds up no other call` (the second call did not wait). `check tdd-red-evidence` returned `RED_EVIDENCE_OK`. Semantic assessment: the target ran on a real resident host and failed on its planned assertion.

The other six new cases passed before the change: plan 05-01's `judge`, `catalogNow` and ledger already gave that behaviour. They are now tested.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The test could not give the resident host a grammar engine**
- **Issue:** The cases count, hold and fail engine runs on a real resident host, and `composeHost` built its engine with no way in.
- **Fix:** A `wrapEngine` test hook beside `wrapRunner`. Production passes none.
- **Files modified:** src/bin/compose.ts, src/bin/gsd-atlas-host.ts (not in the plan's list)
- **Committed in:** `ed5c9ac`

**2. [Rule 1 - Bug] The ledger kept the verdict of a failed judgement**
- **Issue:** The analyser answers `parse_failed` when the engine throws, so `tell` stored a `proceed` and the same event was never judged again.
- **Fix:** `judgeEvent` marks a judgement in which the engine threw as `failed`, and the host's Guide does not store a `proceed` for it (`put` and `settle`, so that plan 05-14's use of `settle` is covered).
- **Files modified:** src/host/rulebook.ts, src/host/guide.ts (the latter not in the plan's list)
- **Committed in:** `eaf0e12`

**3. [Rule 1 - Bug] A failed catalog open could drop a later call's open**
- **Issue:** With two calls waiting on one failing open, the second could clear an open that a third had started, which then was never closed.
- **Fix:** Only the open that failed is cleared.
- **Committed in:** `eaf0e12`

`src/rulebook/judge.ts`, in the plan's list, needed no change.

**Total deviations:** 3 auto-fixed (2 bugs, 1 blocking). **Impact:** three files outside the plan's list, each with a small change.

## For later plans

- `judgeEvent` returns `HostJudged` (`Judged` with an optional `failed`). Its body is now `judgeOnce`; plans 05-19, 05-25 and 05-27 edit inside it.
- A second call for a running event gets the same result object and does not run `judgeOnce`.
- An engine fault counts against every judgement running at that moment, so another event's `proceed` may also go unstored. It is then judged again on a replay.

## Known Stubs

None.

## Noticed, not done

- A current file that exists but cannot be read is not judged, and no rule is listed as unchecked for it (`changesOf` in `src/host/rulebook.ts`). The plan's cases do not include it.
- The analyser keeps a pending grammar load, so a load that hung would be awaited by later judgements too. The pooled engine's load deadline bounds it.

## Issues Encountered

None.

## User Setup Required

None.

## Self-Check: PASSED

The modified files exist and both commits are ancestors of HEAD.
