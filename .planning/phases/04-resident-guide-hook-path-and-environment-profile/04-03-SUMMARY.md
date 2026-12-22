---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 03
subsystem: rulebook
tags: [typescript, environment-profile, evidence, semver, yaml, tsconfig]

requires:
  - phase: 04 (plan 23)
    provides: "readPackageFacts, ConfigInfo.target and lib, the profile fixtures"
  - phase: 04 (plan 02)
    provides: "the lint wall for src/rulebook"
  - phase: 04 (plan 19)
    provides: "Q7.floor = engines"
provides:
  - "proposeProfile({ fs, root }): Promise<ProfileProposal>, every field with its evidence, nothing written"
  - "ProfileProposal, ProfileField, Evidence, ProfileConflict through src/rulebook/index.ts"
  - "yaml 2.9.1 and semver 7.8.6 as exact runtime dependencies"
affects: [04-09, 04-18, environment-profile]

actuals:
  tokens: 7468
  tasks: 3
  commits: 4
commits: 4
plan_head_before: ff9b2601a18a77ad3c472d81985fafec103d1bc5
plan_head_after: b8fc3a2bd20681e62b1e57a2ef8f8c0320e3f76b

tech-stack:
  added: ["semver 7.8.6", "yaml 2.9.1"]
  patterns:
    - "A rulebook field is a value, a state and its evidence; a value with no source is unknown"

key-files:
  created:
    - src/rulebook/index.ts
    - src/rulebook/profile/types.ts
    - src/rulebook/profile/propose.ts
    - src/rulebook/profile/propose.test.ts
    - src/rulebook/profile/semver.d.ts
  modified:
    - package.json
    - package-lock.json

key-decisions:
  - "tsconfig evidence is hashed from the text project-model reads, not with the normalised config hash"
  - "An install that could not be read, where the package is declared, is declared_not_installed with a note"
  - "A declared @types/node range is below the floor only when everything it allows is"

requirements-completed: [PROF-01]

coverage:
  - id: D1
    description: "On the gsd-core-shaped fixture every profile field carries file, key, raw value and sha256, and nothing is written"
    requirement: PROF-01
    verification:
      - kind: unit
        ref: "src/rulebook/profile/propose.test.ts#core-like proposal with evidence per field"
        status: pass
      - kind: unit
        ref: "src/rulebook/profile/propose.test.ts#tsconfig evidence hashes the file as it is, not the normalised text"
        status: pass
    human_judgment: false
  - id: D2
    description: "Messy repositories give unknown fields, conflicts and notes, never a guess or a throw"
    requirement: PROF-01
    verification:
      - kind: unit
        ref: "src/rulebook/profile/propose.test.ts#nvmrc alias is unknown"
        status: pass
      - kind: unit
        ref: "src/rulebook/profile/propose.test.ts#unparseable engines is unknown"
        status: pass
      - kind: unit
        ref: "src/rulebook/profile/propose.test.ts#installed outside declared range"
        status: pass
      - kind: unit
        ref: "src/rulebook/profile/propose.test.ts#a link out of the repository leaves typescript declared and not installed"
        status: pass
    human_judgment: false
  - id: D3
    description: "yaml 2.9.1 and semver 7.8.6 are the registry packages the team approved"
    verification:
      - kind: other
        ref: "npm view yaml@2.9.1 and semver@7.8.6 (name, version, license, repository.url, scripts)"
        status: pass
    human_judgment: false

duration: 21min
completed: 2026-12-22
status: complete
---

# Phase 4 Plan 03: Propose a TypeScript environment profile Summary

**`proposeProfile` reads a project's `engines`, `.nvmrc`, declared and installed `typescript` and `@types/node`, and tsconfig `target` and `lib`, and returns each with its evidence, its conflicts and an inputs hash, without writing anything.**

## Performance

- **Duration:** about 21 min from the first recorded timestamp (context reading before it is not counted)
- **Started:** 2026-12-22T23:30:28Z
- **Completed:** 2026-12-22T23:51:04Z
- **Tasks:** 3
- **Files:** 7 (558 lines added, 4 removed)

## Team decisions

Copied from 04-CONTEXT.md:

- **D-14:** `yaml` 2.9.1 and `semver` 7.8.6 are approved as runtime dependencies. `approved: yaml semver`. Checked on the npm registry on 2026-12-22 before the team was asked: both ISC, from `github.com/eemeli/yaml` and `github.com/npm/node-semver`, no install scripts. The approval covers these two versions only.

The agent ran the registry check again before installing. Both versions exist, both are ISC, the repositories are `eemeli/yaml` and `npm/node-semver`, and neither lists a `preinstall`, `install` or `postinstall` script. The lockfile integrity values match the registry's.

## Task Commits

1. **Task 1 (registry check):** no commit; recorded above
2. **Task 2 (tracer):** `0355897` (test, RED), `54e7f95` (feat, GREEN)
3. **Task 3:** `bee45eb` (test, RED), `b8fc3a2` (test, GREEN, with the plan's commit message)

## TDD record

- **Task 2 RED:** `core-like proposal with evidence per field` failed on the assertion `rulebook exports proposeProfile`. `check tdd-red-evidence` returned `RED_EVIDENCE_OK`. The RED commit also holds an empty `src/rulebook/index.ts`, so that the failure is the assertion and not a load error.
- **Tracer gate:** the verify command was re-run after `54e7f95` and passed (36 of 36, typecheck and lint exit 0) before Task 3 started.
- **Task 3 RED:** seven cases failed. `installed outside declared range` got `RED_EVIDENCE_OK` (`null !== '5.9.3'`, the planned assertion).
- Three Task 3 cases passed on their first run, because Task 2's code already covered them: `nvmrc alias is unknown`, `unparseable engines is unknown` and `only a line wholly below the floor is a conflict`.
- `b8fc3a2` changes production code although its message starts with `test`, because the plan gives that message.
- No refactor commit.

## Verification

| Command | Result |
|---------|--------|
| Task 2: `node --test src/rulebook/profile/propose.test.ts src/project-model/project-model.test.ts && npm run typecheck && npm run lint` | exit 0, 36 of 36 |
| Task 3: `node --test src/rulebook/profile/propose.test.ts` | pass, 14 of 14, none skipped |
| `npm run typecheck`, `npm run lint`, `npm run schema:check` | exit 0 |
| `npm test`, first run (before `b8fc3a2`, same content) | **exit 1**: 5255 tests, 5250 pass, 2 fail, 3 skipped |
| `scripts/eval/harness.test.ts` and `src/tenant/overlay.test.ts`, run once more | pass, 105 of 105 |
| `npm test`, second run (on `b8fc3a2`) | **exit 1**: 5255 tests, 5249 pass, 3 fail, 3 skipped |
| `scripts/adr-e2e.test.ts` and `scripts/eval/claude-session.test.ts`, run once more | pass, 63 of 63 |

**`npm test` did not exit 0 in this worktree, so that acceptance criterion of Task 3 is not met here.** The five failures were:

- `scripts/eval/harness.test.ts`: `concurrency bound: never more than two sessions at once, ...` (first run)
- `src/tenant/overlay.test.ts`: `a file that changes while it is read is read again; ...` (first run)
- `scripts/adr-e2e.test.ts`: `gap diagnostic parity CLI and MCP: ...` and `CLI and MCP return the same JSON for code_find, code_refs and code_context` (second run)
- `scripts/eval/claude-session.test.ts`: `timeout: kills a slow child within 2 seconds ...` (second run)

No test failed in both runs, none of these files is touched by this plan, and each passed when its file ran again. The load average was about 86 during the second run, so timing is the likely cause; that was not proven. The orchestrator's run after the merge is the one to trust.

## How tsconfig evidence is hashed

`fileSha256` on `ts_target` and `ts_lib` evidence is the sha256 of the UTF-8 encoding of the text project-model read, the same method as `PackageFacts.fileSha256`. It equals the file's bytes for a UTF-8 file, byte-order mark and CRLF included. It is **not** the normalised hash in `ProjectDescription.configFiles`. `propose.ts` passes project-model a reader that hashes each file as it goes through; the rulebook reads no file of its own. A test rewrites a config with a byte-order mark and CRLF and compares the evidence hash with the hash of the bytes.

## What plans 04-09 and 04-18 need to know

- `proposeProfile` is async.
- `value` is null unless `state` is `known`. A declared range is in the evidence, never in the value.
- `inputs_sha256` covers each evidence item's file, key, raw value, file hash and chain. Any edit to an evidence file changes it, including one that changes no field, so a `changed` status can have an empty field difference.
- `notes` codes: `package_json_unreadable`, `nvmrc_unreadable`, `typescript_install_unreadable`, `types_node_install_unreadable`, `tsconfig_unreadable`, `tsconfig_extends_incomplete`.
- With `tsconfig_extends_incomplete`, a `known` target or lib is what the configs that were read say; a base that was not read is not counted.
- Only `<root>/tsconfig.json` and what it extends are read: no `jsconfig.json`, no referenced project, no parent directory. A config that only lists `references` gives `unknown` target and lib.
- `.nvmrc` with a trailing comment on the version line reads as `unknown`, with the line shown.
- `rule_packs` is `[]` and `known`, as the plan says: no rule pack exists yet.
- `yaml` is installed and not imported yet; plan 04-09 is its first user.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `proposeProfile` returns `Promise<ProfileProposal>`**
- **Found during:** Task 2
- **Issue:** The plan wrote a synchronous return, but `readPackageFacts` and the tsconfig reader are asynchronous.
- **Committed in:** `54e7f95`

**2. [Rule 3 - Blocking] A local type declaration for `semver`**
- **Found during:** Task 2
- **Issue:** `semver` ships no types, and `@types/semver` is not an approved package.
- **Fix:** `src/rulebook/profile/semver.d.ts`, a file the plan did not list, declares the functions used. No package was added.
- **Committed in:** `54e7f95`, `b8fc3a2`

**3. [Rule 2 - Missing critical] Notes for a tsconfig that was not read**
- **Found during:** Task 3
- **Issue:** A broken config, or a base that is not installed, would otherwise look like a project that sets no target or lib.
- **Fix:** Two more note codes, `tsconfig_unreadable` and `tsconfig_extends_incomplete`.
- **Committed in:** `b8fc3a2`

**4. [Rule 1 - Bug] Version comparisons that would invent a conflict or throw**
- **Found during:** Task 3
- **Issue:** A declared `>=22` has a lowest major below 24 but allows 24. `latest` or `workspace:*` is not a range. project-model accepts a version such as `024.1.0` that `semver` rejects.
- **Fix:** A declared range is compared as a whole (`gtr`), an installed `@types/node` line is used in place of the declared range, and `installed_outside_declared_range` is only reported when both sides parse.
- **Committed in:** `54e7f95`, `b8fc3a2`

---

**Total deviations:** 4 auto-fixed (2 blocking, 1 missing critical, 1 bug). **Impact:** internal types only; no new package and no published surface.

## Issues Encountered

**The plan and plan 04-23 disagree on an unreadable install.** This plan says a `node_modules/typescript` linked out of the repository leaves `typescript` `declared_not_installed`. 04-23-SUMMARY.md says that with an install note the state is unknown. The agent followed this plan. The note `typescript_install_unreadable` is carried, and the rulebook cannot tell a link from a broken `package.json`, so both read the same way. A later surface should show the note beside the state.

The full-suite failures are under Verification.

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

Plan 04-09 can confirm the proposal. PROF-01 is not finished: `requirements.ready-ids` reports it blocked by sibling plans, so REQUIREMENTS.md is unchanged. STATE.md and ROADMAP.md were not touched.

## Self-Check: PASSED

The five created files exist and the four task commits are ancestors of HEAD. The `npm test` result above is not covered by this check.
