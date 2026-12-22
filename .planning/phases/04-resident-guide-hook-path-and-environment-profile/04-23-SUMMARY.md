---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 23
subsystem: project-model
tags: [typescript, tsconfig, package-json, nvmrc, environment-profile, evidence]

requires: []
provides:
  - "readPackageFacts(fs, root): engines, declared and installed typescript and @types/node, .nvmrc, as raw data with evidence"
  - "ConfigInfo.target, lib, targetFrom, libFrom: effective values through the extends chain"
  - "fixture repositories under src/project-model/__fixtures__/profile/"
affects: [04-03, 04-09, 04-18, environment-profile]

actuals:
  tokens: 7527
  tasks: 2
  commits: 4
commits: 4
plan_head_before: 391bbe4b222a56850ffea10d8eb91141b61356cf
plan_head_after: 8e965d8eac251657d4eb1155ee5cef7180031bb3

tech-stack:
  added: []
  patterns:
    - "Profile inputs are read as data through ProjectFs, returned as written, and an unusable input becomes a fixed note code"

key-files:
  created:
    - src/project-model/package-facts.ts
    - src/project-model/package-facts.test.ts
    - src/project-model/__fixtures__/profile/
  modified:
    - src/project-model/types.ts
    - src/project-model/tsconfig.ts
    - src/project-model/index.ts
    - src/project-model/install.ts
    - src/project-model/project-model.test.ts

key-decisions:
  - "An installed package.json that cannot be used, or whose version is not a plain semantic version, gives a note, so it is not mistaken for 'declared but not installed'"
  - "Installed packages are looked up in node_modules at and above the package directory, nearest first, as the compiler choice already does"
  - "devDependencies is read before dependencies, and one declaration is reported per package"

requirements-completed: [PROF-01]

coverage:
  - id: D1
    description: "On the gsd-core-shaped fixture, engines, declared ranges and .nvmrc are returned with file, key, raw value and sha256, nothing is reported as installed, and nothing is written"
    requirement: PROF-01
    verification:
      - kind: unit
        ref: "src/project-model/package-facts.test.ts#core-like inputs with evidence"
        status: pass
    human_judgment: false
  - id: D2
    description: "Effective target and lib name the config that set each, and lib replaces across extends as in the compiler"
    requirement: PROF-01
    verification:
      - kind: unit
        ref: "src/project-model/package-facts.test.ts#core-like tsconfig chain: target and lib name the config that set them"
        status: pass
      - kind: unit
        ref: "src/project-model/project-model.test.ts#lib replaces across extends"
        status: pass
    human_judgment: false
  - id: D3
    description: "Messy inputs give raw values or fixed notes and never a throw; a link out of the repository is not followed"
    requirement: PROF-01
    verification:
      - kind: unit
        ref: "src/project-model/package-facts.test.ts#unreadable package.json is a note, not a throw"
        status: pass
      - kind: unit
        ref: "src/project-model/package-facts.test.ts#symlink outside the root is not followed"
        status: pass
      - kind: unit
        ref: "src/project-model/package-facts.test.ts#installed versions come from node_modules, each with its own evidence"
        status: pass
    human_judgment: false

duration: 7min
completed: 2026-12-22
status: complete
---

# Phase 4 Plan 23: Profile inputs as data Summary

**project-model now reads every TypeScript profile input (engines, declared and installed typescript and @types/node, .nvmrc, effective tsconfig target and lib) as raw data with its evidence, without loading a compiler and without writing.**

## Performance

- **Duration:** about 7 min from the first recorded timestamp (context reading before it is not counted)
- **Started:** 2026-12-22T23:11:06Z
- **Completed:** 2026-12-22T23:18:06Z
- **Tasks:** 2
- **Files:** 18 (467 lines added, 3 removed)

## Task Commits

1. **Task 1 (tracer):** `8e0c385` (test, RED), `595af1e` (feat, GREEN)
2. **Task 2:** `87824df` (test, RED), `8e965d8` (test, GREEN, with the plan's commit message)

## TDD record

- **Task 1 RED:** `core-like inputs with evidence` failed because `readPackageFacts` was not exported, and `lib replaces across extends` failed because `config.lib` was undefined. Both got `RED_EVIDENCE_OK`, and both failures were the planned assertions.
- **Tracer gate:** the verify command was re-run after `595af1e` and passed before Task 2 started.
- **Task 2 RED:** three cases failed: unreadable package.json, a version that is not a version, and the link out of the root. `unreadable package.json is a note, not a throw` got `RED_EVIDENCE_OK` (the read rejected with a parse error).
- The other five Task 2 cases (installed versions, .nvmrc alias, raw engines, no tsconfig, nested package) passed on their first run, because the reader from Task 1 already covered them.
- `8e965d8` changes production code although its message starts with `test`, because the plan gives that message.
- No refactor commit.

## Verification

- `node --test src/project-model/package-facts.test.ts src/project-model/project-model.test.ts`: pass (also with `install.test.ts`: 53 of 53)
- `npm test`: exit 0; 5213 tests, 5210 pass, 0 fail, 3 skipped (the symlink case ran)
- `npm run lint && npm run typecheck && npm run schema:check`: exit 0
- The full suite ran on the Task 2 changes just before `8e965d8` was committed.

## What plan 04-03 needs to know

- `readPackageFacts` returns `Promise<PackageFacts>`. `root` is a repository-relative package directory, `''` for the repository root.
- Note codes: `package_json_unreadable`, `nvmrc_unreadable`, `typescript_install_unreadable`, `types_node_install_unreadable`. With an install note, the package is not "not installed": its state is unknown.
- An absent field with no note means the value is not there. A non-string value under `engines` or a dependency section is also absent, with no note.
- `.nvmrc` has `key: ''`. The line is trimmed and otherwise raw, so a trailing comment stays in it.
- `target` and `lib` carry `targetFrom` and `libFrom`, not a hash. The hash of each config is in `ProjectDescription.configFiles`, and it is normalised (BOM stripped, CRLF read as LF), unlike `fileSha256`.
- With `overlayPaths: []`, `describe` finds only the root `tsconfig.json` and `jsconfig.json`.
- `fileSha256` hashes the UTF-8 encoding of the text `ProjectFs` returns. It equals the file's bytes for a UTF-8 file only, because `ProjectFs` has no read of bytes.

## Deviations from Plan

**1. [Rule 3 - Blocking] The return type is `Promise<PackageFacts>`.** The plan wrote `PackageFacts`, but `ProjectFs.readText` is asynchronous.

**2. [Rule 2 - Missing critical] Notes beyond `package_json_unreadable`, and a version check.** An unusable `.nvmrc` or installed package also gives a note, and an installed version must be a plain semantic version. This needed `export` on `SEMVER` in `src/project-model/install.ts`, a file the plan did not list (`8e965d8`).

## Issues Encountered

None.

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

The reading side of PROF-01 is in place. PROF-01 is not finished: sibling plans also declare it, so `requirements.ready-ids` reports it blocked and REQUIREMENTS.md was not changed. STATE.md and ROADMAP.md were not touched.

## Self-Check: PASSED

The four task commits are ancestors of HEAD and the created files exist.
