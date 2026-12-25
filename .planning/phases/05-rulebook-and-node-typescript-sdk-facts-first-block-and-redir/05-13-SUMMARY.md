---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "13"
subsystem: rules
tags: [sdk-catalog, typescript, declaration-files, types-packages, deprecated]

requires:
  - phase: 05-01
    provides: "`SdkRecord` and `SdkSymbolRow`, the symbol key forms and the SDK id form"
provides:
  - "`createInstalledPackages`: confined reading of the project's installed packages"
  - "`readTypescriptLib`: library facts of the installed compiler, TypeScript 6 and 7 layouts"
  - "`declarationsIn` and `rowsOf`: one parser for declaration files and its catalog rows"
  - "`readTypesPackages`: facts of installed `@types` packages"
affects: [05-18, 05-23]

actuals:
  tokens: 15900
  tasks: 2
  commits: 4

tech-stack:
  added: []
  patterns:
    - "A declaration file is parsed with the TypeScript package Atlas depends on, loaded on first use"
    - "A name with several declarations is marked only when every declaration that gives it a value is marked"

key-files:
  created:
    - src/sdk/typescript/installed.ts
    - src/sdk/typescript/deprecated.ts
    - src/sdk/typescript/library.ts
    - src/sdk/typescript/types-packages.ts
    - src/sdk/typescript/library.test.ts
    - src/sdk/typescript/types-packages.test.ts
  modified: []

key-decisions:
  - "A marked row has stability `0` and an empty `deprecated` list, because a mark names no version"
  - "Every declaration is a row, not only the marked ones, so that a named replacement can be looked up"
  - "The library SDK id carries a variant made of the chosen library files: `typescript:<version>~lib-<hash>`"

patterns-established:
  - "Members reached only through a value have kind `instance_method` or `instance_property`"

requirements-completed: [SDK-02]

coverage:
  - id: D1
    description: "Library facts of the project's installed compiler are read in both layouts, for the chosen libraries only, with notes and replacements"
    requirement: SDK-02
    verification:
      - kind: unit
        ref: "src/sdk/typescript/library.test.ts#reads the TypeScript 6 layout"
        status: pass
      - kind: unit
        ref: "src/sdk/typescript/library.test.ts#reads the platform-package layout"
        status: pass
      - kind: unit
        ref: "src/sdk/typescript/library.test.ts#no compiler is a reason, not a fact"
        status: pass
    human_judgment: false
  - id: D2
    description: "Installed @types packages give facts under their specifiers, Node's under `node:` keys, and one unreadable package does not stop the others"
    requirement: SDK-02
    verification:
      - kind: unit
        ref: "src/sdk/typescript/types-packages.test.ts#a scoped package keeps its specifier"
        status: pass
      - kind: unit
        ref: "src/sdk/typescript/types-packages.test.ts#a Node module is keyed as Node data keys it"
        status: pass
      - kind: unit
        ref: "src/sdk/typescript/types-packages.test.ts#one unreadable package does not stop the others"
        status: pass
    human_judgment: false
  - id: D3
    description: "No text of a library or @types file is written anywhere but the catalog"
    verification: []
    human_judgment: true
    rationale: "The plan marks this prohibition for judgment: the functions write nothing, and every test declaration is invented"

duration: 8min
completed: 2026-12-23
status: complete
commits: 4
plan_head_before: 73ce2bddb669f17fc3423976e0e2790d36a5ba90
plan_head_after: ea468a8f68e77ad2c03c47084b943ce5cfe178d5
---

# Phase 05 Plan 13: TypeScript library and type-package facts Summary

**The project's own TypeScript library (6 and 7 layouts) and its installed `@types` packages are read into catalog rows, with `@deprecated` marks, one-line notes and named replacements, using no network, process or write.**

## Performance

- **Duration:** 8 min
- **Started:** 2026-12-23T21:56:24Z
- **Completed:** 2026-12-23T22:04:37Z
- **Tasks:** 2 of 2
- **Files:** 6

## Task Commits

1. **Task 1, RED:** `9da7151` test(05-13): add failing test for library facts of the installed compiler
2. **Task 1, GREEN:** `a4d5dc8` feat(05-13): library facts from the installed compiler
3. **Task 2, RED:** `87a0767` test(05-13): add failing test for deprecation marks of installed type packages
4. **Task 2, GREEN:** `ea468a8` feat(05-13): deprecation marks of installed type packages

## Verification

- Task 1: `node --test src/sdk/typescript/library.test.ts src/lint/boundaries.test.ts`, `typecheck` and `lint` pass (170 tests).
- Task 2: `node --test "src/sdk/typescript/*.test.ts"` passes (22 tests); `typecheck` and `lint` are clean.
- Also run: `src/sdk/**` with the boundary and first-block tests (184 pass), `scripts/sdk-content.test.ts` (9 pass) and `npm run schema:check`.
- Sanity check against this checkout's installed packages, nothing saved: `lib: ES2023, DOM` gave 14351 rows (465 marked) in about 0.1 s; `@types/node` 24.19.5 gave 8212 rows (113 marked), nothing unread.
- `npm test` was not run; the orchestrator runs it after the wave is merged.

## TDD Gate Compliance

RED before GREEN in both tasks. Each RED run failed on an assertion against a stub, and `check tdd-red-evidence` returned `RED_EVIDENCE_OK` for `reads the TypeScript 6 layout` and for `a scoped package keeps its specifier`. The assessment of both: the target ran and failed on the planned assertion (no facts came back). The bound test added in Task 2 was also seen to fail before its bound was written.

## For later plans

- **05-18:** `src/sdk/index.ts` was not changed (05-11 edits it in parallel). Export from it `readTypescriptLib` (`./typescript/library.ts`), `readTypesPackages` (`./typescript/types-packages.ts`) and `createInstalledPackages` (`./typescript/installed.ts`), with the types `TypescriptLibInput`, `TypescriptLib`, `TypesFacts` and `InstalledPackages`.
- **05-18:** 05-10's `replacementIn` did not exist in this worktree, so `deprecated.ts` has its own lookup for `@deprecated` notes. The two can be joined if wanted.
- **05-23:** A marked row is `stability: '0'`, `stabilityFrom: 'own'`, `deprecated: []`. Do not read an empty `deprecated` list as "not deprecated".
- **05-23:** Skip kinds `instance_method` and `instance_property`.
- **05-23:** Take the SDK ids from the returned records; the library id has a `~lib-<hash>` variant.
- Keys: `lib#<name>` for the library, `<specifier>#<name>` and `<specifier>` for a package, `global#<name>` for a type package's globals, and `node:` keys for `@types/node`.
- `readAt` is the wall clock; a builder with its own clock can replace it.

## Known limits

- A variable gets the members of its named type, not the members that type inherits through `extends`.
- A rename inside a namespace (`export { a as b }` in `namespace x`) is not followed.
- A package file that neither the main file nor its references and re-exports reach is not read, so such a subpath has no facts.
- A package whose `package.json` gives no plain version has no SDK id; it is left out without a count.
- Members of `export default` appear under `<specifier>#default.<name>`.

## Decisions Made

See `key-decisions` above.

- One marked overload does not mark an API. Without this rule a single deprecated signature would block every call.
- For TypeScript 7 the platform package must have the same version as `typescript`; otherwise the answer is `typescript_facts_missing`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] Bounds beyond the file caps**
- **Found during:** Task 2
- **Issue:** A package of 22 small files that each re-export the next twice hands out millions of names. A very long tag text made the replacement patterns slow.
- **Fix:** The walk over exports has a budget (the package is then counted as unread and gives no rows), the members added through variable types are capped, and only the first 2000 characters of a tag are read.
- **Files modified:** src/sdk/typescript/types-packages.ts, src/sdk/typescript/deprecated.ts
- **Verification:** `a package whose exports multiply costs only its own facts`
- **Committed in:** `ea468a8`

**Additions to the planned interfaces:** `find(name, from?)` takes the folder to resolve from, so that a linked (pnpm-style) compiler finds its platform package. The library SDK id has the variant above, because two projects with one compiler version and different `lib` settings would otherwise replace each other's rows in the shared catalog.

**Total deviations:** 1 auto-fixed (missing critical). No file outside the plan's list was changed.

## Known Stubs

None.

## Issues Encountered

None.

## User Setup Required

None - no external service configuration required.

## Requirements

SDK-02 is not marked complete in REQUIREMENTS.md: `requirements.ready-ids` reports it blocked until the other plan that declares it has finished.

## Self-Check: PASSED

The six files exist and the four commits are on the branch.

## Correction after the wave 2 merge

The plan's `src/sdk/typescript/lib.ts` and its test are now `library.ts` and `library.test.ts`. The build turned `lib.ts` into `dist/sdk/typescript/lib.d.ts`, which is the name of TypeScript's own library file, so the SDK content check on the package refused it. The check was left as it is. Plans 05-18 and 05-23 name the old path.
