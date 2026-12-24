---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: 24
subsystem: rulebook
tags: [okf, approval, exceptions, lowering, drafts, confinement, yaml]

requires:
  - phase: 05-08
    provides: the concept readers, conceptHash and approvalOf
  - phase: 05-16
    provides: inForce and the bundle loader
  - phase: 05-20
    provides: exceptionFileName and the draft path in a block message
  - phase: 05-22
    provides: RuleSet, applyPrecedence and factHash
provides:
  - previewApply and applyChangeSet, the one writer of rule files
  - readDraft, draftPathOf, targetOfDraft and DRAFT_PROBLEMS
  - RepositoryWriter.remove and RepositoryWriter.repository; HUMAN_ID exported
affects: [05-26, 05-28, 05-29, 05-33, rulebook]

actuals:
  tokens: 21137
  tasks: 3
  commits: 6
plan_head_before: 709ea84516042aca8554972afeee65ae3f6b2c18
plan_head_after: 7d0289dcc0f48a5eb4e6d3b55e1203b44da1a452
commits: 6

tech-stack:
  added: []
  patterns:
    - "A rule file is changed line by line and parsed again: the result must say exactly the intended frontmatter, or nothing is written"
    - "An approval's time is later than every earlier one that is known, also on a frozen or slower clock"

key-files:
  created:
    - src/rulebook/apply.ts
    - src/rulebook/apply.test.ts
    - src/rulebook/drafts.ts
    - src/rulebook/drafts.test.ts
  modified:
    - src/rulebook/profile/confirm.ts
    - src/rulebook/profile/confirm.test.ts
    - src/rulebook/index.ts

key-decisions:
  - "The preview is the file without the approval lines, as the profile preview is; writing adds those lines and nothing else"
  - "A content with no generated.at gets one at approval, because an approval cannot count without it; a date that is there never changes"
  - "The rule set in force tells apply that a change is pending, so an edit under an approval written by hand can be approved"
  - "An exception or lowering that nothing would honour is not approved (business_rule, not_a_builtin_rule, unknown_rule, invalid_date)"
  - "The fact hash of an allow is a separate input, never part of what a person sends"

requirements-completed: [RULE-11, RULE-12, RULE-13]

coverage:
  - id: D1
    description: "A draft is recognised without trusting it: an agent is its author and it claims no approval"
    requirement: RULE-12
    verification:
      - kind: unit
        ref: "src/rulebook/drafts.test.ts#a draft that claims a person's approval is not a draft"
        status: pass
      - kind: unit
        ref: "src/rulebook/drafts.test.ts#only an agent can be the author of a draft"
        status: pass
    human_judgment: false
  - id: D2
    description: "A person allows a use or lowers a built-in rule through a preview and a typed id; an agent cannot"
    requirement: RULE-13
    verification:
      - kind: unit
        ref: "src/rulebook/apply.test.ts#a person allows a use and the judge honours it"
        status: pass
      - kind: unit
        ref: "src/rulebook/apply.test.ts#an agent's approval is refused"
        status: pass
      - kind: unit
        ref: "src/rulebook/apply.test.ts#a business rule cannot be allowed here"
        status: pass
      - kind: unit
        ref: "src/rulebook/apply.test.ts#two changes run one after the other"
        status: pass
    human_judgment: false
  - id: D3
    description: "Approving a draft or a hand edit adds the approval and nothing else, and the new version comes into force"
    requirement: RULE-11
    verification:
      - kind: unit
        ref: "src/rulebook/apply.test.ts#approving changes only the approval lines"
        status: pass
      - kind: unit
        ref: "src/rulebook/apply.test.ts#a change approved twice on one day comes into force"
        status: pass
      - kind: unit
        ref: "src/rulebook/apply.test.ts#a draft becomes the rule and is removed"
        status: pass
    human_judgment: false
  - id: D4
    description: "The writer and remove stay inside the repository"
    verification:
      - kind: unit
        ref: "src/rulebook/profile/confirm.test.ts#the writer removes nothing outside the repository"
        status: pass
      - kind: unit
        ref: "src/rulebook/apply.test.ts#a link that leads out of the repository is not written through"
        status: pass
    human_judgment: false
  - id: D5
    description: "Atlas never rewrites the words of an approved rule, and judging writes nothing and never waits for the writer"
    verification: []
    human_judgment: true
    rationale: "The plan marks both prohibitions for judgment: judge.ts does not import apply.ts, and no test shows that none ever will"

duration: 10min
completed: 2026-12-24
status: complete
---

# Phase 05 Plan 24: One Writer for Exceptions, Lowered Rules and Approvals Summary

**A person now allows a use, lowers a built-in rule or approves a draft or hand edit through a preview, its hash and a typed id; agents can only write drafts.**

No command calls the writer yet. Plan 05-26 adds the host requests and the CLI.

## Performance

- **Duration:** about 10 min from the start time recorded to the last commit
- **Completed:** 2026-12-24T00:04:58Z
- **Tasks:** 3
- **Files modified:** 7

## Task commits

| Task | Commit (test) | Commit (feat) |
|------|---------------|---------------|
| 1. Drafts and safe file names | 638b980 | 2ec166e |
| 2. Allow and lower | 35428d3 | 9eb5721 |
| 3. Approve a draft or a pending change | 46128cf | 7d0289d |

## TDD Gate Compliance

Each task has a `test(05-24)` commit before its `feat(05-24)` commit, and `check tdd-red-evidence` gave `RED_EVIDENCE_OK` for each. In each run the named target ran and failed on its planned assertion against a stub. No refactor commit was made.

- Task 1: `a valid draft of each kind names its target and type`, 6 of 9 failing.
- Task 2: `a business rule cannot be allowed here`, 14 of 14 failing.
- Task 3: `approving changes only the approval lines`, 15 of 44 failing.

One case of Task 3 (`every way of writing the earlier keys keeps them`) was corrected after GREEN: its earlier approval was current, so `nothing_pending` was the right answer.

The RED commits do not typecheck on their own, where a test names something that did not exist yet.

## Verification

- `node --test "src/rulebook/**/*.test.ts" "src/lint/**/*.test.ts" src/host/profile.test.ts scripts/profile-cli-e2e.test.ts scripts/first-block-e2e.test.ts`: 527 pass, 0 fail.
- `node --test scripts/sdk-content.test.ts scripts/docs-reference.test.ts`: 38 pass, 0 fail.
- `npm run typecheck`, `npm run lint`, `npm run schema:check`: clean.
- `npm test` was not run by the agent; the orchestrator runs it.

## Deviations from Plan

**1. "The text written equals the text shown" holds apart from the approval lines.** The id and the time are not known at preview, so the preview has no `generated` (for a new file), `verified` entry or `x-atlas-approval`. Writing inserts them and keeps every shown line. Where the earlier `verified` or `generated` was written in one line or as a single mapping, that one key is written again in block form with the same values.

**2. [Rule 2 - Missing Critical] A missing `generated.at` is added.** Without it an approval never counts. A file whose date cannot be read is `unreadable` and keeps it.

**3. [Rule 2 - Missing Critical] An edit under an approval written by hand can be approved.** Such a file still reads as approved, so the plan's `nothing_pending` would have left it waiting for ever. `apply` compares it with the version in force in `set`.

**4. [Rule 2 - Missing Critical] An approval that nothing would honour is refused** for a draft or hand-written exception or lowering, by the same checks as `allow` and `lower`.

**5. Additions to the planned shapes:**
- `previewApply` and `applyChangeSet` take `factSha256?` beside the request.
- `ApplyResult` has `draftLeft?: true` when the file is written and the draft could not be removed.
- `RepositoryWriter.repository` names the repository for the one-at-a-time queue.
- `DRAFT_PROBLEMS` holds the fixed sentences `readDraft` returns. The draft functions are also exported from the index.
- `exceptionFileName` stays in `judge.ts` and `drafts.ts` does not re-export it, so that plan 05-29 gets no import cycle.

## What later plans need to know

- **05-26:** pass the repository's rule set **in force** as `set` (it decides `unknown_rule` and whether a change is pending). Give `factSha256` from `factHash` of the finding for `allow`. Tell the person that writing adds their id and the time. A reply with `draftLeft` should say that approving the draft again removes it.
- **05-26:** `request` is typed; the host has to check the shape of what arrives before it calls.
- **05-29:** `allow` and `lower` still accept `atlas/protected-files` (and `atlas/unreviewed-approval`), since both are built-in rule ids. If nothing may open that rule, refuse it in `notAllowable` and `notLowerable` of `apply.ts`.
- `business_rule`, `not_a_person`, `no_preview` and `stale_preview` have the code `not_permitted`; every other reason is `bad_request`.

## Known limits

- The queue is per process. It relies on the resident host being the only writer for a user.
- A change made by an editor between the check and the rename of the same call is not seen.
- From 05-20: `exceptionFileName` gives one name for (`repo/a`, `b-c`) and (`repo/a-b`, `c`). The preview would say `replaces`.

## Issues Encountered

`.planning/REQUIREMENTS.md` is unchanged: `requirements ready-ids` reports RULE-11, RULE-12 and RULE-13 as blocked by sibling plans.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Self-Check: PASSED
