---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: 38
subsystem: host
tags: [metrics, verdicts, status, privacy, commit-hook]

requires:
  - phase: 05-06
    provides: "the closed event vocabulary and storage of src/metrics"
  - phase: 05-31
    provides: "`runCheck`, the check behind `ask check`, the command, the commit hook and CI"
  - phase: 05-36
    provides: "the commit hook that runs `check --staged --commit-hook`"
provides:
  - "`createVerdictMetrics`, `momentOf`, `familyOf` and `countDecided` in src/host/verdict-metrics.ts"
  - "One file of counts per repository at `<state folder>/guide/metrics/<store id>.db`"
  - "`GuideStatus.counts` (`RuleCounts`), the counts in `status` text, and `data.report.rules` filled from them"
  - "Optional `commit_hook` argument of the `check` request"
affects: [status, check, docs, usage-report]

actuals:
  tokens: 19527
  tasks: 2
  commits: 4

tech-stack:
  added: []
  patterns:
    - "Counting only queues work, which starts after the caller has had its turn; a file that cannot be written ends recording, never a verdict"
    - "Rule ids and unchecked reasons pass through closed lists before anything is queued"

key-files:
  created:
    - src/host/verdict-metrics.ts
    - src/host/verdict-metrics.test.ts
  modified:
    - src/host/guide.ts
    - src/host/check.ts
    - src/host/rules.ts
    - src/host/host.ts
    - src/host/route.ts
    - src/cli/check.ts
    - src/query/status.ts
    - src/query/status.test.ts
    - src/query/types.ts
    - src/query/index.ts

key-decisions:
  - "An event is counted once, marked in the session ledger. The one exception: a command's end or a Stop that is decided again and goes on to an escalation adds that one count."
  - "Approving a proposed exception or lowering counts as overruled, the same as `rules allow` and `rules lower`."
  - "A commit check is counted once for the same base commit and the same blobs. The last 64 fingerprints are kept beside the counts in `<store id>.seen`."
  - "A check is `commit` only for a person's `--commit-hook` run, `ci` only for a person's base check without the working tree, and `asked` otherwise."
  - "A write to a locked counts file waits at most 25 ms; what was not written stays queued."
  - "Asking for status creates no counts file, so `status` on a repository with no index still writes nothing."

patterns-established:
  - "A new built-in rule or Guide moment does not compile until src/host/verdict-metrics.ts names its family or counted moment."

requirements-completed: [MEAS-01]

coverage:
  - id: D1
    description: "Verdicts by moment and kind, followed at once or after a redirect, breaks that reached a commit, and unchecked reasons, through one Host session"
    requirement: "MEAS-01"
    verification:
      - kind: integration
        ref: "src/host/verdict-metrics.test.ts#one session gives one count per moment"
        status: pass
    human_judgment: false
  - id: D2
    description: "A person's allow, lower or approval and advice committed unchanged are two counts (D-22)"
    requirement: "MEAS-01"
    verification:
      - kind: integration
        ref: "src/host/verdict-metrics.test.ts#what a person allows, lowers or approves is counted as overruled"
        status: pass
      - kind: unit
        ref: "src/host/verdict-metrics.test.ts#a person's allowance and unchanged advice are two counts"
        status: pass
    human_judgment: false
  - id: D3
    description: "No path, symbol or rule name is in the counts file"
    requirement: "MEAS-01"
    verification:
      - kind: unit
        ref: "src/host/verdict-metrics.test.ts#no path, symbol or rule name is in the file"
        status: pass
    human_judgment: false
  - id: D4
    description: "A locked or unwritable counts file, or metrics turned off, changes no verdict"
    requirement: "MEAS-01"
    verification:
      - kind: integration
        ref: "src/host/verdict-metrics.test.ts#a locked metrics file changes no verdict"
        status: pass
    human_judgment: false
  - id: D5
    description: "`status` shows the counts in its window, or says there are none"
    requirement: "MEAS-01"
    verification:
      - kind: unit
        ref: "src/query/status.test.ts#status: the counts part"
        status: pass
      - kind: integration
        ref: "src/host/verdict-metrics.test.ts#an indexed repository's report holds the counts, and --since bounds them"
        status: pass
    human_judgment: false

duration: 94min
completed: 2026-12-23
status: complete
plan_head_before: 9242d80e2760fae8c6e3bf935dfb7764b0437a87
plan_head_after: 85327d22e00f9b161f22bb5b841c3b6d12f53e6b
commits: 4
---

# Phase 5 Plan 38: Verdict Counts Summary

**Each repository now has local counts of what the rules did, in closed words only, and `status` prints them: verdicts by moment, rules followed and overruled, breaks that reached a commit, and unchecked reasons.**

## Performance

- **Tasks:** 2
- **Commits:** 4 (`e4c8bb7`, `d6aad21`, `669738c`, `85327d2`)
- **Files:** 12

## What was built

- `src/host/verdict-metrics.ts` maps judgements to the events of 05-06. A hand-written rule is only `authored` or `shared`. Nothing here opens a connection, and `metrics: false` writes no file.
- The Guide counts a judged event after the ledger holds its verdict. A replayed event and a second caller for the same event add nothing.
- The check counts `commit`, `ci` or `asked`; `rules allow`, `rules lower` and approving a proposal for either count as overruled.
- `status` shows the counts in its text, in `data.guide.counts` and in `data.report.rules`. `atlas_status` carries them in its guide part for the last 7 days.

## Stated limits

- Disagreements of shadow back ends and grilling lookups have their event kinds and storage, and nothing in this phase produces them.
- "Followed after a redirect" is counted when the correction is an edit or a write. A correction made by a shell command is not counted as followed.
- The diff check after a command and at Stop reports no unchecked rules, so those moments add no unchecked counts.
- Counts are kept only by a host with a state folder.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The host could not tell a commit hook's run from any other check**
- **Issue:** `src/cli/check.ts` did not send `--commit-hook` to the host.
- **Fix:** It sends `commit_hook: true`, and the `check` request accepts it. A host of another build is already replaced by the client, so no older host is asked with it.
- **Files modified:** src/cli/check.ts, src/host/check.ts
- **Commit:** 85327d2

**2. [Rule 3 - Blocking] Small changes outside `files_modified`**
- `src/query/types.ts` and `src/query/index.ts`: the `RuleCounts` type and `GuideStatus.counts`, which the status text renders from.
- `src/host/route.ts`: `DEFAULT_SINCE` is exported, for the window of `atlas_status`.
- **Commit:** 85327d2

`src/metrics` is unchanged: its vocabulary already knows `atlas/protected-files` and `atlas/unreviewed-approval`.

## Verification

- Task 1 verify (tests, typecheck, lint): pass, 161 tests.
- Task 2 verify with rules and read-only tests added (199 tests), typecheck, lint: pass. `schema:check`: pass.
- `src/{host,cli,query,guide,lint,host-client,bin}` tests and nine end-to-end scripts: two failures on the first run. `src/host/read-only.test.ts` showed a real fault (a host with no state folder added a `counts` part), fixed before the commit. `scripts/hook-command-e2e.test.ts` "a hung host and a garbled host fail open" failed while both suites ran together and passed when run alone.
- `npm test` was not run; the orchestrator runs it.
- TDD: both RED runs were classified `RED_EVIDENCE_OK`.

One test starts a second Node process that holds an exclusive lock on the counts file, because host tests may not open SQLite themselves.

## Other work worth doing

- `docs/reference/cli.md` does not yet describe the counts that `status` prints or `data.guide.counts`. The file belonged to another plan of this wave.

## Known Stubs

None.

## Self-Check: PASSED

The created files exist and the four commits are ancestors of HEAD.
