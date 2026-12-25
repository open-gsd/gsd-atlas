---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "25"
subsystem: rulebook
tags: [rulebook, resident-host, shared-rules, catalog, rules_list, okf]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "05-16 bundle loader and in-force rule, 05-21 rules_refresh and facts keeper, 05-22 rule sets in the judge, 05-23 type facts"
provides:
  - "rules.sharedDir in the user settings, and the only place that names the shared folder"
  - "createRuleSets: the rule set of a repository with its bundle reports and failed sources"
  - "Repository and shared rules, exceptions and lowered rules decide edits in the resident host"
  - "Request kind rules_list (gsd-atlas.rules/1); every rules_ kind goes through rulesRequest"
  - "Catalog rows for the builtin, shared and repo:<store id> scopes"
affects: [05-26, 05-31, 05-41, 05-42, 05-43, 05-46]

actuals:
  tokens: 19000
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 709ea84516042aca8554972afeee65ae3f6b2c18
plan_head_after: 0f524200d99125dedf16958a2bb396ba2dfe77f4

tech-stack:
  added: []
  patterns:
    - "A folder is read again only when the path, size, times or mode of a concept file differ"
    - "Git is asked for committed rules only when git's own HEAD files changed, so judging an edit starts no process"
    - "A catalog scope whose source is not whole is merged and marked stale, never emptied"

key-files:
  created:
    - src/host/rules.ts
    - src/host/rules.test.ts
  modified:
    - src/host/config.ts
    - src/host/config.test.ts
    - src/host/types.ts
    - src/host/host.ts
    - src/host/rulebook.ts
    - src/bin/compose.ts
    - src/rulebook/bundle/load.ts
    - src/rulebook/bundle/load.test.ts
    - scripts/first-block-e2e.test.ts

key-decisions:
  - "The worktree side of a repository bundle is read with the folder reader, and the committed side from the commit tree"
  - "The reply to a tell waits for the rule set it started loading, so that the next edit is judged without starting git"
  - "The loader of the user settings states ignored only when the file was ignored"

requirements-completed: [RULE-04]

coverage:
  - id: D1
    description: "Only the user settings name the shared folder; a relative path is refused and a repository cannot name one"
    requirement: RULE-02
    verification:
      - kind: unit
        ref: "src/host/config.test.ts#a relative shared folder is refused"
        status: pass
      - kind: unit
        ref: "src/host/config.test.ts#a repository cannot name the shared folder"
        status: pass
    human_judgment: false
  - id: D2
    description: "Approved committed and shared rules are known and current, each failed source is its own entry, and rules of a vanished source are marked stale"
    requirement: RULE-16
    verification:
      - kind: integration
        ref: "src/host/rules.test.ts#a vanished folder leaves its rules marked stale"
        status: pass
      - kind: integration
        ref: "src/host/rules.test.ts#each failed source is its own entry"
        status: pass
    human_judgment: false
  - id: D3
    description: "A repository file that registers a fact source is refused and reported"
    requirement: RULE-04
    verification:
      - kind: integration
        ref: "src/host/rules.test.ts#a repository file cannot register a fact source"
        status: pass
      - kind: unit
        ref: "src/rulebook/bundle/load.test.ts#a repository file that registers a source of exact facts is refused by name"
        status: pass
    human_judgment: false
  - id: D4
    description: "Repository and shared rules decide edits through the hook route, and rules_list names them for every origin"
    requirement: RULE-02
    verification:
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#a shared rule cannot be opened by the repository"
        status: pass
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#an approved exception lets the use pass"
        status: pass
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#rules_list names every rule for every origin, and writes nothing"
        status: pass
    human_judgment: false

duration: 20min
completed: 2026-12-23
status: complete
---

# Phase 5 Plan 25: Every rule that applies, and every source that failed Summary

**The resident host now judges an edit with the repository's approved rules, its exceptions and lowered rules, and the shared folder the person named, and `rules_list` shows all of them with what could not be read.**

## Performance

- **Duration:** about 20 min, measured from the base commit (no start time was recorded)
- **Tasks:** 3
- **Files:** 11, and REQUIREMENTS.md

## Accomplishments

- `rules.sharedDir` in the user settings names the shared folder. An ignored settings file leaves the shared rules unchecked, not absent.
- `createRuleSets` holds the version in force of every rule: the approved committed one while the working copy is unapproved, deleted or broken.
- Failed sources are listed by name and reason. The catalog copy is written only when it differs.
- A repository file of type `SDK Source` is reported as `source_not_allowed`.
- A code file over the read limit lists the hand-written rules about it as `file_too_large`, beside the built-in ones.

## Task Commits

1. **Task 1: the shared folder setting** - `7c72f3d` (test), `06726c2` (feat)
2. **Task 2: rule sets, the catalog and failures** - `22b596a` (test), `5b0af12` (feat)
3. **Task 3: judge with them, and list them** - `daf71c3` (test), `0f52420` (feat)

## Verification

- The three verify commands of the plan pass, and so do `npm run typecheck`, `npm run lint` and `npm run schema:check`.
- Last run after the final commit: 1520 tests, 0 failures, 0 skipped, over `src/host`, `src/bin`, `src/cli`, `src/host-client`, `src/mcp`, `src/lint`, `src/rulebook` and the host and hook end-to-end scripts.
- `npm test` was not run; the orchestrator runs it.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `source_not_allowed` needed the bundle loader**
- **Found during:** Task 2
- **Issue:** The loader only counted a repository `SDK Source` file among other OKF types. `src/rulebook/bundle/load.ts` is not in the plan's file list.
- **Fix:** The loader refuses it by name for the repository bundle. The shared folder is unchanged.
- **Files modified:** src/rulebook/bundle/load.ts, src/rulebook/bundle/load.test.ts
- **Commits:** `22b596a`, `5b0af12`

**2. [Rule 3 - Blocking] The composition root had to pass the ignored flag**
- **Found during:** Task 3
- **Issue:** Only `src/bin/compose.ts` knows that the settings file was ignored.
- **Fix:** One line passes `configIgnored` to `createHost`.
- **Commit:** `0f52420`

**3. [Rule 3 - Blocking] The source tree can not list subfolders**
- **Found during:** Task 2
- **Issue:** The plan says to list folders level by level through the source tree, and `listDirectory` returns file names only.
- **Fix:** The worktree side uses `createFolderReader` on `<worktree>/okf`, with its limits; a link at `okf` is refused. The committed side uses `listTree` and `readMany`.
- **Commit:** `5b0af12`

**4. [Rule 1 - Bug] The loader's new flag broke existing tests**
- **Found during:** Task 3
- **Issue:** Task 1 added `ignored` to every result of `loadUserConfig`. Four tests outside the Task 1 verify command compare the whole result and failed.
- **Fix:** The field is `ignored?: true`, present only when the file was ignored. The plan's own two tests were adjusted.
- **Commit:** `0f52420`

**5. [Rule 2 - Missing critical] A reply to a `tell` waits for the rule load**
- **Found during:** Task 3
- **Issue:** A load started on the first profile reading could still run git during a later hook call, which "hook calls start no process" forbids.
- **Fix:** `route` awaits the loads before it answers a `tell`. A load with nothing changed only checks file stamps.
- **Commit:** `0f52420`

---

**Total deviations:** 5 auto-fixed (1 bug, 1 missing critical, 3 blocking).
**Impact on plan:** No change of scope and no new dependency.

## TDD Gate Compliance

Each task has a `test(05-25)` commit before its `feat(05-25)` commit. Each RED run was checked with `tdd-red-evidence` (`RED_EVIDENCE_OK`). The Task 2 record was taken against an uncommitted stub of `rules.ts`, so at commit `22b596a` alone `rules.test.ts` does not load.

## Known limits

- All worktrees of one repository share the scope `repo:<store id>` in the catalog, so the last one synced wins. Judging reads the files, not the catalog.
- A shared folder that is emptied but still there drops its catalog rows. Only a missing or partly unreadable folder keeps them as stale.
- From 05-16: a `.md` file anywhere under `okf/` without a readable `type` is unreadable, so every judgement in that repository then lists `repo` as `rule_unreadable`.
- An edit that arrives while the host still loads (`src/host/warm.ts`, unchanged) lists the Node families only as unchecked, not the rule sets.

## Notes for later plans

- **05-26:** add `rules_preview` and `rules_apply` in `rulesRequest` (`src/host/rules.ts`). A write is seen by file stamps at the next call, so nothing has to be dropped; call `forRepository` after an apply to bring the catalog up to date. `rules_list` answers `rules`, `exceptions`, `lowerings`, `bundle` and `failures`.
- **05-31:** `withShared(dir)` takes an absolute folder and writes nothing to the catalog.
- **05-46:** `read(repo)` gives `bundle` and `failures` without writing. `review` holds what judgements reported through `reviewed`, until the rules change.
- **05-41 and 05-43:** no user page was changed here.

## Known Stubs

None.

## Self-Check: PASSED
