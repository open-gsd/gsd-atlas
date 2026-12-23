---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 09
subsystem: rulebook
tags: [typescript, environment-profile, okf, yaml, confirmation, drift]

requires:
  - phase: 04 (plan 03)
    provides: "proposeProfile, ProfileProposal, inputs_sha256, yaml 2.9.1"
  - phase: 04 (plan 19)
    provides: "Q7.path, Q7.type, Q7.human_id = typed"
provides:
  - "previewConfirm and confirmProfile: a person turns a proposal into okf/atlas/environment-profile.md"
  - "readProfileStatus and profileDifference: unconfirmed, confirmed or changed"
  - "createRepositoryWriter: a writer confined to the repository"
  - "parseConcept, renderConcept, isCurrentHumanVerification for OKF frontmatter"
affects: [04-10, 04-16, 04-18, 04-20, environment-profile]

actuals:
  tokens: 14686
  tasks: 3
  commits: 6
commits: 6
plan_head_before: c37f2c59bbebeca4db3ec4add947866f5f0775a3
plan_head_after: 169467d8d3ce0cd7b4396b24098190a96c2e7e33

tech-stack:
  added: []
  patterns:
    - "Preview, hash, then write: the write recomputes the preview and requires the same hash"
    - "What cannot be read as a concept is a status or a refusal, never a throw, and is never written over"

key-files:
  created:
    - src/rulebook/okf/frontmatter.ts
    - src/rulebook/okf/frontmatter.test.ts
    - src/rulebook/profile/concept.ts
    - src/rulebook/profile/confirm.ts
    - src/rulebook/profile/confirm.test.ts
    - src/rulebook/profile/status.ts
    - src/rulebook/profile/drift.test.ts
  modified:
    - src/rulebook/index.ts
    - .planning/REQUIREMENTS.md

key-decisions:
  - "The content hash covers x-atlas-profile and inputs-sha256, so a hand edit of the recorded inputs hash shows too"
  - "A concept whose status is not stable reads as edited_after_confirmation"
  - "A file at the concept path that cannot be read as a concept is refused, not overwritten"
  - "The concept sits at okf/atlas/environment-profile.md under the profiled directory; every caller in this phase profiles the repository root"

requirements-completed: [PROF-03, PROF-04, PROF-07, PROF-05]

coverage:
  - id: D1
    description: "A confirmed preview writes one OKF concept and nothing else, and reads back as confirmed"
    requirement: PROF-04
    verification:
      - kind: unit
        ref: "src/rulebook/profile/confirm.test.ts#person confirms the proposal and the status reads confirmed"
        status: pass
      - kind: unit
        ref: "src/rulebook/profile/confirm.test.ts#the writer refuses a folder that leads out of the repository"
        status: pass
    human_judgment: false
  - id: D2
    description: "Agent origins, a missing or stale preview hash, bad edits and bad ids are refused before any write"
    requirement: PROF-03
    verification:
      - kind: unit
        ref: "src/rulebook/profile/confirm.test.ts#agent origin is not_permitted"
        status: pass
      - kind: unit
        ref: "src/rulebook/profile/confirm.test.ts#stale preview is not_permitted"
        status: pass
    human_judgment: false
  - id: D3
    description: "Changed inputs show a difference while the confirmed profile applies; confirming again keeps unknown keys and the body"
    requirement: PROF-07
    verification:
      - kind: unit
        ref: "src/rulebook/profile/drift.test.ts#changed input shows a difference and the confirmed profile still applies"
        status: pass
      - kind: unit
        ref: "src/rulebook/profile/drift.test.ts#confirming again keeps unknown keys, comments and the body"
        status: pass
    human_judgment: false
  - id: D4
    description: "An absent, unreadable, unverified or hand-edited concept reads as unconfirmed, advising only"
    requirement: PROF-05
    verification:
      - kind: unit
        ref: "src/rulebook/profile/drift.test.ts#edited concept counts as unconfirmed"
        status: pass
      - kind: unit
        ref: "src/rulebook/profile/drift.test.ts#a concept without a current human verification is unconfirmed"
        status: pass
      - kind: unit
        ref: "src/rulebook/profile/drift.test.ts#a concept that cannot be read is unreadable, never a throw"
        status: pass
    human_judgment: false

duration: "13min or less"
completed: 2026-12-22
status: complete
---

# Phase 4 Plan 09: Confirm a profile as an OKF concept Summary

**A person's `cli` confirmation of a previewed proposal writes `okf/atlas/environment-profile.md`, and `readProfileStatus` then says unconfirmed, confirmed or changed, with the reason and the field differences.**

## Performance

- **Duration:** 13 min at most. The start was not recorded; the base commit is at 2026-12-23T00:00:06Z and the last task commit came after the full suite, shortly after 00:13Z.
- **Completed:** 2026-12-22 (local date)
- **Tasks:** 3
- **Files:** 8 under `src/rulebook` (1177 lines added, none removed)

## Task Commits

1. **Task 1 (tracer):** `4e1b932` (test, RED), `e14dbca` (feat, GREEN)
2. **Task 2:** `8ecd158` (test, RED), `f9bfae0` (feat, GREEN)
3. **Task 3:** `018fe5a` (test, RED), `169467d` (feat, GREEN)

No person's name or git identity is read: the id is the one passed in. No confirmed profile was created for gsd-atlas itself; every test writes into a temporary copy of a fixture.

## TDD record

Each RED record returned `RED_EVIDENCE_OK`, and in each the named test failed on the planned assertion.

- **Task 1:** `person confirms the proposal and the status reads confirmed` failed because the rulebook did not export `readProfileStatus`.
- **Tracer gate:** the verify command was re-run after `e14dbca` and passed (20 of 20, typecheck and lint exit 0) before Task 2.
- **Task 2:** `agent origin is not_permitted` failed because the confirm wrote the concept. Three cases about accepted edits passed on their first run, because Task 1's concept builder already applied edits.
- **Task 3:** `changed input shows a difference and the confirmed profile still applies` read `confirmed` in place of `changed`. `a layout change is not an edit` passed on its first run.
- `169467d` also corrects one fixture in `drift.test.ts`: the self-referencing profile had no confirmation record, so it never reached the hashing it was written to test. The expected result did not change.
- No refactor commit.

## Verification

| Command | Result |
|---------|--------|
| Task 1: `node --test` on frontmatter, confirm and propose tests, `npm run typecheck`, `npm run lint` | exit 0, 20 of 20 |
| Task 2: `node --test src/rulebook/profile/confirm.test.ts`, typecheck, lint | exit 0, 15 of 15 |
| Task 3: `node --test` on drift, confirm and frontmatter tests | exit 0, 29 of 29 |
| `npm run typecheck`, `npm run lint`, `npm run schema:check` | exit 0 |
| `npm test` | exit 0: 5392 tests, 5389 pass, 0 fail, 3 skipped |

## What later plans need to know

**Plan 04-10**

- `readProfileStatus` is async, and `GuideDeps.profileStatus` (`src/guide/guide.ts:20`) is synchronous. The host has to resolve the status before the Guide asks, or the port has to change.
- `ProfileReading` carries more than a verdict's `profile` field. Pass the Guide `status` and `advising_only` only.
- `confirmProfile` needs `writer: createRepositoryWriter(repoDir)`, which the plan's signature did not list. `root` stays repo-relative, `''` for the repository root.
- `previewConfirm` returns `{ ok: true, concept_text, sha256, proposal, difference_from_confirmed }` or a refusal `{ ok: false, code, reason }`.
- Refusal reasons: `not_a_person`, `no_preview`, `stale_preview` (`not_permitted`); `unknown_field`, `invalid_value`, `invalid_human_id`, `existing_unreadable`, `write_refused`, `write_failed` (`bad_request`).
- Unconfirmed reasons: `no_concept`, `unreadable`, `no_current_human_verification`, `edited_after_confirmation`.

**Plan 04-18**

- The id pattern is `^[A-Za-z0-9._@-]{1,64}$`, so an id with a colon, such as `person:example`, is refused.
- Confirming again starts from the new proposal. Earlier edits, rule packs included, are not carried forward unless they are passed again; `difference_from_confirmed` shows what would be lost.
- The status difference compares the confirmed values, a person's edits included, with the new proposal. It can be empty on `changed`.
- `ts_target` accepts the tsconfig reference's list (`es6`, `es2015` to `es2026`, `esnext`). `es3` and `es5` are not on it: a project that targets one can confirm it as proposed but cannot set it by an edit.

## What this does not protect against

The content hash shows a hand edit. It is not a signature: a process that can write the file can compute it, or write a whole concept with a `human:` entry. The origin is also declared by the client (T-04-26). Pull-request review of the concept, and the Phase 5 check on profile changes, are what stand behind it.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] A writer is a dependency of `confirmProfile`**
- **Found during:** Task 1
- **Issue:** The plan's signature had no way to write, while its action asked for an injected writer.
- **Fix:** `writer: RepositoryWriter`, with `createRepositoryWriter` in `confirm.ts`.
- **Committed in:** `e14dbca`

**2. [Rule 3 - Blocking] The preview and the confirm both return a result union**
- **Found during:** Tasks 1 and 2
- **Issue:** A preview of invalid edits has to be refused too.
- **Committed in:** `e14dbca`, `f9bfae0`

**3. [Rule 2 - Missing critical] A file that is not a readable concept is not written over**
- **Found during:** Task 3
- **Issue:** Confirming over a file that does not parse would have destroyed what a person wrote.
- **Fix:** `bad_request` with `existing_unreadable`.
- **Committed in:** `169467d`

**4. [Rule 2 - Missing critical] Wider tamper detection**
- **Found during:** Task 3
- **Issue:** With the hash over `x-atlas-profile` alone, rewriting `inputs-sha256` would hide a change of inputs.
- **Fix:** The hash covers both, and a `status` other than `stable` also reads as edited.
- **Committed in:** `e14dbca` (hash), `169467d` (checks)

**5. [Rule 3 - Blocking] `x-atlas-profile` has two keys beyond the plan's list**
- **Found during:** Task 1
- **Issue:** A difference in `node_line` or `types_node` needs the confirmed value of each.
- **Fix:** `node-line` and `types-node: { declared, installed }`.
- **Committed in:** `e14dbca`

---

**Total deviations:** 5 auto-fixed (3 blocking, 2 missing critical). **Impact:** no new package. The extra keys are part of the concept's shape, which can still be renamed before a repository commits a confirmed profile.

## Issues Encountered

None.

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

The host (04-10) and the CLI (04-18) can use the rulebook's confirm and status calls. Of the plan's requirements only PROF-04 was ready and is marked complete; PROF-03, PROF-05 and PROF-07 are declared by sibling plans that have no summary yet. STATE.md and ROADMAP.md were not touched.

## Self-Check: PASSED

The seven created files exist, and the six task commits are ancestors of HEAD.
