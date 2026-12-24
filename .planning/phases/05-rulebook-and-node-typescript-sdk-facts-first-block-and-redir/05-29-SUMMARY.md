---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: 29
subsystem: api
tags: [rulebook, protected-files, drafts, diff-check, hooks]

requires:
  - phase: 05 (plan 24)
    provides: readDraft, draft paths and rules_apply
  - phase: 05 (plan 27)
    provides: the diff check, open breaks and letThrough
  - phase: 05 (plan 28)
    provides: the judge with precedence and the host rulebook
provides:
  - "atlas/protected-files: an agent's change of a rule, exception, lowered rule, checklist, profile, shared-folder file or any file with a protected type is a break"
  - protectedFindings, isProtectedPath, PROTECTED_TYPES, PROTECTED_RULE_ID in the rulebook
  - the same rule after a command in the diff check, held against HEAD
  - a record of files Atlas wrote for a person, left out of the session
affects: [05-33, check of a diff in CI, hook block text]

actuals:
  tokens: 13500
  tasks: 2
  commits: 4

tech-stack:
  added: []
  patterns:
    - "A rule that nothing may open is appended after applyPrecedence"
    - "JudgeInput.agent is set by the host alone; a check of a diff never sets it"

key-files:
  created:
    - src/rulebook/protected.ts
    - src/rulebook/protected.test.ts
    - src/host/person-writes.ts
    - scripts/protected-files-e2e.test.ts
  modified:
    - src/rulebook/judge.ts
    - src/rulebook/index.ts
    - src/rulebook/apply.ts
    - src/rulebook/apply.test.ts
    - src/host/rulebook.ts
    - src/host/diff-check.ts
    - src/host/rules.ts
    - src/host/profile.ts
    - docs/reference/cli.md

key-decisions:
  - "atlas/protected-files takes no exception and no lowered rule; rules allow and rules lower refuse it as protected_rule"
  - "What Atlas writes for a person is remembered by path and content hash in the host process only, so nothing in a repository can forge the mark"
  - "A session inside the shared folder gets no shared-folder break; the type check still applies there"
  - "After a command a protected file is held to HEAD, so the break stands until it is restored, is a valid draft, or a person has Atlas write it"

requirements-completed: [RULE-14, RULE-12]

coverage:
  - id: D1
    description: "An agent's edit of an approved rule is denied with the draft path, the draft passes, and the new text applies after a person approves it"
    requirement: RULE-12
    verification:
      - kind: e2e
        ref: "scripts/protected-files-e2e.test.ts#an edit of an approved rule is denied, its draft passes, and approving it makes the new text apply"
        status: pass
    human_judgment: false
  - id: D2
    description: "Protected by path (through .., case and links) and by type; decision records stay editable; invalid drafts say what is missing"
    requirement: RULE-14
    verification:
      - kind: unit
        ref: "src/rulebook/protected.test.ts"
        status: pass
      - kind: e2e
        ref: "scripts/protected-files-e2e.test.ts#another name for a protected file does not open it"
        status: pass
    human_judgment: false
  - id: D3
    description: "A change made by a command is redirected while the committed rule stays in force"
    requirement: RULE-14
    verification:
      - kind: e2e
        ref: "scripts/protected-files-e2e.test.ts#the approved rule stays in force while a draft waits"
        status: pass
    human_judgment: false
  - id: D4
    description: "A person's approval or profile confirmation during a command is not held against the session"
    requirement: RULE-14
    verification:
      - kind: e2e
        ref: "scripts/protected-files-e2e.test.ts#a person's approval is not held against the session"
        status: pass
    human_judgment: false

duration: 19min
completed: 2026-12-23
status: complete
commits: 4
plan_head_before: 1c5638f1beb189933af596708fb4ee398d9613b7
plan_head_after: 67aa91d3fc211b075ebc78dc5e4fa0d3efe2057e
---

# Phase 5 Plan 29: Protected Rule Files Summary

**An agent now proposes a rule change as a draft instead of making it: `atlas/protected-files` denies the edit in the hook and redirects the same change made by a command, while the committed rule stays in force.**

## Performance

- **Duration:** about 19 min
- **Completed:** 2026-12-23
- **Tasks:** 2
- **Files:** 13

## Accomplishments

- The rule protects by place (rule folders, profile, shared folder) and by front-matter type, on the text before and after.
- A valid draft below `okf/atlas/drafts/` passes; an invalid one names what is missing.
- After a command the diff check holds protected files to HEAD, and leaves out what Atlas wrote for a person.

## Task Commits

1. **Task 1: the rule** - `9a2d0ca` (test), `58b197d` (feat)
2. **Task 2: hook and after commands** - `656aa07` (test), `67aa91d` (feat)

## Verification

- Both plan verify commands pass; `npm run typecheck`, `npm run lint` and `npm run schema:check` pass.
- `src/host`, `src/rulebook` and `scripts/docs-reference.test.ts`: 790 of 790. The hook, profile, product and CLI end-to-end scripts: 31 of 31.
- `npm test` was not run; the orchestrator runs it.

## TDD Gate Compliance

Each task has a `test(05-29)` commit before its `feat(05-29)` commit. `check tdd-red-evidence` returned `RED_EVIDENCE_OK` for both; the records are under `.gsd/tdd-evidence/05-29/` (ignored by git). The refusal in `apply.ts` was run red before it was implemented and is in the Task 1 `feat` commit.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] `rules allow` and `rules lower` accepted `atlas/protected-files`**
- **Found during:** Task 1
- **Issue:** an exception or lowered rule could be written for the rule that nothing may open.
- **Fix:** refused as `protected_rule` (`not_permitted`) with a test; the sentence and the CLI reference row added.
- **Files outside the plan's list:** `src/rulebook/apply.ts`, `src/rulebook/apply.test.ts`, `src/host/rules.ts`, `docs/reference/cli.md`
- **Commit:** `58b197d`

**2. [Rule 3 - Blocking] Marking what Atlas writes for a person needs the writers**
- **Found during:** Task 2
- **Issue:** the plan's file list holds neither place that writes (`rules_apply`, `profile_confirm`), nor the shared folder setting.
- **Fix:** new `src/host/person-writes.ts`; `src/host/rules.ts` and `src/host/profile.ts` note what they wrote; `RuleSets` exposes `sharedDir`.
- **Commit:** `67aa91d`

---

**Total deviations:** 2 auto-fixed (1 missing critical, 1 blocking).
**Impact on plan:** both are needed for the plan's truths; `judgeChanges` keeps its signature, and `src/hook-adapters/` and the files of plans 05-30 and 05-31 are unchanged.

## Deferred Issues

Recorded here rather than in a shared `deferred-items.md`, which parallel worktrees would each create.

1. **A shell edit of the profile ends enforcement.** Closed after the wave (`2f55286` test, `e25f8e7` fix). The Open GSD team decided that the last committed, confirmed profile stays in force until a person confirms a change, as with rules; status output says that a change waits. A check against a base reads the base commit. Remaining limits:
   - A profile that was confirmed and never committed, then changed, leaves Atlas advising only.
   - A profile that is changed or deleted and committed in one go ends enforcement for later edits; only the check against a base catches it.
   - The confirmation hash is not a signature. A command that writes new values together with a matching hash and verification still reads as confirmed in the worktree.
2. **The block text offers an exception.** Closed after the wave (`2f55286` test, `1ccfe97` fix). A block offers no exception for `atlas/protected-files` or for a rule of a shared bundle.
3. **A command that changes and commits a protected file in one go** is not caught by the diff check, as for code rules. The check of a diff is behind it.
4. **The shared folder after a command** is not checked by place: outside the worktree git sees nothing. A rule file inside the worktree is still caught by its type.
5. **The mark for a person's write lives in the host process.** A command run in the CLI's own process (no resident host) or a host restart during a command would report the file as the command's change.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model (T-05-64, T-05-65). Item 1 above was a gap of T-05-64; what remains of it is listed there.

## Next Phase Readiness

- The check of a diff (05-33) can call `protectedFindings` from the rulebook's index.
- `RULE-14` and `RULE-12` are not marked in `REQUIREMENTS.md`: `requirements.ready-ids` reports both blocked by sibling plans.

## Self-Check: PASSED

- Found: `src/rulebook/protected.ts`, `src/rulebook/protected.test.ts`, `src/host/person-writes.ts`, `scripts/protected-files-e2e.test.ts`.
- Found in HEAD: `9a2d0ca`, `58b197d`, `656aa07`, `67aa91d`.
