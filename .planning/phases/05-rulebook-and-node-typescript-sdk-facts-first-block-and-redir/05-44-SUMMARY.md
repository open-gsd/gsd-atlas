---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "44"
subsystem: testing
tags: [end-to-end, gsd-core, rules, exceptions, node-sqlite, hooks, git-hook, check]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "05-02 SQLite adapter, 05-42 verdict and escalation parity, 05-43 guides"
provides:
  - "scripts/gsd-core-flow.ts: the whole phase run by hand on a fresh clone with downloaded facts"
  - "A draft exception for node:sqlite in src/sqlite, waiting for a person"
  - "A corrected sentence on when a repeated block asks for a person"
affects: [phase-05 verification, profile confirmation of gsd-atlas]

tech-stack:
  added: []
  patterns:
    - "A flow script picks the APIs it breaks rules with from the built catalog at run time and names none"

key-files:
  created:
    - scripts/gsd-core-flow.ts
    - scripts/gsd-core-flow.test.ts
    - okf/atlas/drafts/exceptions/node-sqlite.md
  modified:
    - scripts/test-helpers/rule-world.ts
    - docs/reference/what-atlas-checks.md

key-decisions:
  - "The flow takes a local --repo only below the system's temporary folder, and refuses other paths before it makes anything."
  - "The draft exception opens atlas/experimental-api for node:sqlite in src/sqlite only. Other uses in this repository stay as older uses."

patterns-established: []

requirements-completed: [GUIDE-05, GUIDE-13, PROF-06, SDK-01, SDK-07]

coverage:
  - id: D1
    description: "The whole flow on a fresh clone of the public gsd-core with facts from nodejs.org"
    requirement: "GUIDE-05"
    verification:
      - kind: e2e
        ref: "node scripts/gsd-core-flow.ts (15 of 15 steps passed)"
        status: pass
      - kind: integration
        ref: "scripts/gsd-core-flow.test.ts (5 cases, no network)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Draft exception for node:sqlite, with no verification and no approval"
    verification:
      - kind: other
        ref: "readDraft accepts it; in a throwaway copy with a made-up id, approval opened src/sqlite and nothing else tried"
        status: pass
    human_judgment: true
    rationale: "Only a person may approve or refuse an exception (D-45)"
  - id: D3
    description: "The reference page says when a repeated block asks for a person"
    verification:
      - kind: other
        ref: "src/guide/blocks.ts:11,87; src/guide/tell.ts:129-146; scripts/docs-reference.test.ts"
        status: pass
    human_judgment: true
    rationale: "No test compares this sentence with the code"
  - id: D4
    description: "Static checks, package content tests and the full suite"
    requirement: "SDK-07"
    verification:
      - kind: integration
        ref: "npm run lint && npm run typecheck && npm run schema:check && npm test (6901 tests, 6898 passed, 0 failed, 3 skipped)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Live checks with both agent hosts, and confirmation of this repository's profile"
    verification: []
    human_judgment: true
    rationale: "D-44 and D-45 are open; see Open human checks"

duration: 27min
completed: 2026-12-24
status: complete

actuals:
  tokens: 10872
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 786e8428fddd546c0777aeeca80d01a675bac641
plan_head_after: a75d4532b84eae86a777daed8682ef4fcdf513fa
---

# Phase 05 Plan 44: The whole flow on gsd-core Summary

**A hand-run script takes a fresh clone of the public gsd-core through confirm, deny, compliant retry, Codex patch, shell write, Stop, commit and check with facts downloaded from nodejs.org; all 15 steps passed and nothing already in the clone is a break.**

## Performance

- **Duration:** about 27 min from the first test run
- **Completed:** 2026-12-24
- **Tasks:** 3
- **Files:** 5

## Results on the public gsd-core

The last run used the final code of this plan. No install step ran in the clone.

| Step or count | Result |
| --- | --- |
| Steps | 15 passed, 0 failed |
| Code files | 2169 |
| Files not read in full | 9 |
| `atlas/api-availability`, judged as if each file were new | 0 breaks, 0 advice |
| `atlas/experimental-api`, judged as if each file were new | 2 breaks, 0 advice |
| `atlas/deprecated-api`, judged as if each file were new | 0 breaks, 5 advice |
| Unread guards | 0 |
| All 2169 files touched in one unrelated line, then `check --older` | no break, 2 older uses, 58 s |

- Each of the 7 findings was read against its line in the clone. All are real uses of the API they name, under the level the rule gives them. None was wrong, so no defect fix and no regression case came out of them.
- There was no unread guard to look at.
- The "as if new" counts come from Node's data alone. That pass had no TypeScript type package facts.

## This repository under its own rules (task 2)

`check --older` ran in a temporary copy with a made-up confirmation and a scratch home, after every one of the 854 code files was touched in one unrelated line.

- No break. 11 older uses, all of them `node:sqlite`.
- No advice named another experimental API, so there is no second draft and nothing else to list.
- With the draft approved in a throwaway copy (made-up id), a new use of `node:sqlite` in `src/sqlite` went ahead and one in `src/host` was denied.
- **For the person who confirms the profile:** the exception covers `src/sqlite` only. Some scripts, tests and spike files also use `node:sqlite`. Their present uses stay advice; a new use there will be a break.

## Accomplishments

- `node scripts/gsd-core-flow.ts [--repo <address>] [--keep]` runs the flow and removes its one temporary folder.
- The draft exception waits in `okf/atlas/drafts/exceptions/node-sqlite.md`. No profile was confirmed and nothing was approved in this repository or its worktree.
- `docs/reference/what-atlas-checks.md` no longer says that the second block asks for a person.

## Task Commits

| Task | Commit | Type | What |
| --- | --- | --- | --- |
| 1 (RED) | cc120b1 | test | the flow's cases, with a stub script |
| 1 (GREEN) | ed8100d | feat | the flow, and the test world extended |
| 1 | 277db7d | fix | time limits for the clone and the check of every file |
| 1 | 2f3f091 | fix | the catalog read through the SQLite adapter |
| 2 | 41f064e | docs | the draft exception |
| dispatch note | a75d453 | docs | when a repeated block asks for a person |

Task 3 changed no file.

## TDD Evidence

- RED: `node --test --test-reporter=tap scripts/gsd-core-flow.test.ts` ended with 1, 5 of 5 failed. `check tdd-red-evidence` gave `RED_EVIDENCE_OK` for the case on the small local repository, which failed on its own assertion that the exit code is 0.
- GREEN: 5 of 5 passed. `scripts/verdict-parity.test.ts` and `scripts/escalation-e2e.test.ts`, which share the changed test world, passed (15 of 15).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The shared test world changed, outside `files_modified`**
- **Found during:** Task 1
- **Issue:** `ruleWorld` could only make its own repository with invented facts, and the plan asks the flow to use it with a clone and real facts.
- **Fix:** two options, `at` (a repository that is already there) and `facts: 'download'`. The default behaviour is the same.
- **Files modified:** `scripts/test-helpers/rule-world.ts`
- **Commit:** ed8100d

**2. [Rule 1 - Bug] Time limits in the script**
- **Found during:** Task 1, on the public repository
- **Issue:** the clone, and the check of every touched file, ran into the 60 s limit of the command runner.
- **Fix:** both get 10 minutes.
- **Commit:** 277db7d

**3. [Rule 1 - Bug] The script made a new use of an experimental module**
- **Found during:** Task 2
- **Issue:** it imported `node:sqlite` itself, which this repository's own rules would refuse after confirmation.
- **Fix:** it opens the catalog through `src/sqlite`.
- **Commit:** 2f3f091

**4. Dispatch note: documentation correction** (commit a75d453).

### Differences in method

- The plan names one commit for task 1; test-first gives a `test` commit and a `feat` commit, and two fixes followed.
- Task 2 ran `check --older` through the flow script, which touches every code file first. A check of an unchanged copy has nothing to judge.

## Issues Encountered

- The first run on the public address failed in the clone (the runner's 60 s limit), fixed by deviation 2.
- The full suite ran once, on a75d453, the last production commit. All static checks passed in the same command.

## Found, not done (for the team)

**The built-in JavaScript grammar does not read two kinds of valid JavaScript.** Node accepts both, and both were reproduced with invented one-line files:

1. a raw NUL character inside a string literal (6 files of gsd-core);
2. an invalid escape such as a lone `\u` inside a tagged template (2 files of gsd-core).

Such a file is reported as `parse_failed` and no built-in rule judges it, for its old content or for an edit to it. It is reported and not silent, but a use added to such a file is not blocked. The ninth file not read in full is a `.tsx` file, which the reference page already names. Changing the grammar is outside this plan.

## Open human checks

Neither was performed.

- [ ] **D-44.** With this build installed and `gsd-atlas init` run, open a fresh clone of the public gsd-core in Claude Code and then in Codex, after trusting the hooks there with `/hooks`. Confirm the clone's profile, wait until `gsd-atlas status` says the facts are ready, then ask the agent for code that uses an experimental Node API, once as an edit and once through a shell command.
  - Expected: both agents are stopped before the edit with the approved way first, correct themselves, and hear about the shell write right after it. Stop holds once. `gsd-atlas status` shows both agent hosts as seen. Note for Codex whether a patch sent through the shell was reported as a patch or as a shell command.
  - Why a person: only a live session shows what the two agent hosts do with the answers, and only a person may trust a Codex hook.
- [ ] **D-45.** In gsd-atlas run `gsd-atlas profile`, then `gsd-atlas profile confirm`. Read the draft with `gsd-atlas rules`, then approve it with `gsd-atlas rules approve okf/atlas/drafts/exceptions/node-sqlite.md`, or refuse it by deleting the file. Commit the result through a pull request.
  - Expected: the next pull request's Atlas check lists the new profile and the new exception first and says what it checked.
  - Why a person: confirming a profile and approving an exception are decisions that only a person may make.

## User Setup Required

None beyond the two open checks.

## Known Stubs

None.

## Next Phase Readiness

Every machine check of the phase is green. The live check with both agent hosts and the confirmation of this repository's profile are ready for a person.

## Self-Check: PASSED

The five files named above exist, and the six task commits are ancestors of HEAD.
