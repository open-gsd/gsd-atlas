---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 23
subsystem: precise-resolver
tags: [typescript-7, compiler-worker, compiler-selection, monorepo]

requires: []
provides:
  - "Reference questions answered by a project's own TypeScript 7.1 or later through its published sync interface"
  - "Compiler choice by published interface, with 7.0 kept on the bundled 6.0.3 (D-28)"
  - "One compiler worker per package compiler where a repository has a 7.1 package beside another TypeScript"
affects: [06-24, 06-25]

actuals:
  tokens: 122700 # chars/4 over the diff, the changed files and the check output; other files read are not counted
  tasks: 2
  commits: 4
plan_head_before: 27fe100cd6fe398a5cd8222e7f56f8448f8a0288
plan_head_after: 979e981a49464e29ee21cef823dc2c7a29883884

tech-stack:
  added: []
  patterns:
    - "A CompilerBackend per compiler generation behind the unchanged worker protocol"
    - "Per-config compiler choice through the optional compilerOf on the project facts"

key-files:
  created:
    - src/precise-resolver/typescript/worker-7.ts
    - src/test-kit/typescript-7.ts
  modified:
    - src/precise-resolver/typescript/worker.ts
    - src/precise-resolver/typescript/client.ts
    - src/precise-resolver/typescript/tier.ts
    - src/precise-resolver/typescript/compiler.ts
    - src/project-model/install.ts
    - src/project-model/typescript.ts
    - src/project-model/context.ts
    - src/project-model/types.ts
    - src/fact-store/resolve.ts
    - src/facts/resolution.ts
    - src/tenant/project.ts

key-decisions:
  - "The fallback for a 7.1 whose program does not start happens inside the worker, which reports source bundled; the protocol is unchanged"
  - "A config gets its own compiler only where it or the project's compiler is a 7.1; every other repository keeps one compiler as before"
  - "The resolution context id ends in a hash of the config-to-compiler list when configs differ, so the two compilers' edges are never mixed"

requirements-completed: [MAP-20]

coverage:
  - id: D1
    description: "A TypeScript 7.1 project's references are answered by its own compiler"
    requirement: MAP-20
    verification:
      - kind: e2e
        ref: "scripts/precise-e2e.test.ts#a TypeScript 7.1 project is answered by its own compiler"
        status: pass
    human_judgment: false
  - id: D2
    description: "The compiler is chosen by its published interface: 7.0 keeps the bundled one, 7.1 uses the project's"
    requirement: MAP-20
    verification:
      - kind: unit
        ref: "src/project-model/install.test.ts#7.0 with a published sync interface keeps the bundled compiler"
        status: pass
      - kind: unit
        ref: "src/project-model/install.test.ts#7.1 uses the project's compiler"
        status: pass
    human_judgment: false
  - id: D3
    description: "A 7.1 whose program does not start is answered by the bundled 6.0.3 with its own diagnostic"
    requirement: MAP-20
    verification:
      - kind: integration
        ref: "src/precise-resolver/typescript/resolver.test.ts#a TypeScript 7.1 whose program does not start (plan 06-23)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Two packages of one repository with different TypeScripts are each answered by their own compiler"
    requirement: MAP-20
    verification:
      - kind: integration
        ref: "src/precise-resolver/typescript/resolver.test.ts#two TypeScripts in one repository (plan 06-23)"
        status: pass
      - kind: unit
        ref: "src/project-model/project-model.test.ts#a 6.x package and a 7.1 package of one repository each get their own compiler, and the context id names both"
        status: pass
    human_judgment: false

duration: 30min
completed: 2026-12-30
status: complete
---

# Phase 6 Plan 23: a project's own TypeScript 7 answers a reference question Summary

**A TypeScript 7.1 project's references are resolved by its own compiler through `typescript/sync`, while 7.0 and everything unusable keeps the bundled 6.0.3 and says why.**

## Performance

- **Duration:** about 30 min
- **Started:** 2026-12-30T02:16:58Z
- **Completed:** 2026-12-30T02:47:12Z
- **Tasks:** 2
- **Files modified:** 19

## Accomplishments

- New 7.x backend `worker-7.ts`: loads only the package inside the repository, starts the native program only from a platform package inside the repository, passes only `cwd` to the interface, and ends the program on update and close.
- `selectCompiler` asks first whether the package publishes the sync interface and is 7.1 or later.
- A repository with mixed compilers gets one worker per compiler, under separate places in the memory pool.

## Task Commits

1. **Task 1: one reference question answered by a project's TypeScript 7** - `b0730c53` (test, RED), `434fb1af` (feat)
2. **Task 2: choose the compiler by its published interface** - `a54ead1c` (test, RED), `979e981a` (feat)

## TDD Gate Compliance

Both tasks have a RED commit before the GREEN commit. Both RED runs failed on assertions and `check tdd-red-evidence` reported `RED_EVIDENCE_OK`.

## Verification

- `node --test src/project-model/install.test.ts src/precise-resolver/typescript/resolver.test.ts scripts/precise-e2e.test.ts`: 86 pass, 0 fail.
- `npm run typecheck`, `npm run lint`, `npm run schema:check`: pass.
- project-model, precise-resolver, fact-store, `tenant/project.test.ts`, the boundaries test and the docs reference test: 1059 pass, 1 skipped, 0 fail.
- tenant, facts, host and bin tests: 1090 pass, 1 skipped, 0 fail.
- `npm test` was not run.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] Per-config compiler choice**
- **Found during:** Task 2
- **Issue:** the plan's two-package behaviour cannot hold with one compiler per project.
- **Fix:** `compilerOf` on the description and the precise facts, a worker per compiler in the client, and a context id that names the config-to-compiler list.
- **Files modified:** `src/project-model/{types,typescript,context}.ts`, `src/facts/resolution.ts`, `src/tenant/project.ts`, `src/precise-resolver/typescript/{client,tier}.ts`, `src/fact-store/resolve.ts`, `src/test-kit/`, `src/project-model/project-model.test.ts`
- **Committed in:** `a54ead1c`, `979e981a`

**2. [Rule 3 - Blocking] Where the no-program fallback happens**
- The plan has the client ask again with the bundled compiler. The worker does it instead, so no protocol change or second start is needed. The answer and the diagnostic are the same.
- **Committed in:** `434fb1af`, `979e981a`

**Total deviations:** 2 (1 Rule 2, 1 Rule 3).

## Issues Encountered

- After the Task 1 commit, one 7.x case in `project-model.test.ts` and one 7.x row in `resolver.test.ts` still expected the old choice. Task 2 replaced both.

## Known Stubs

- `src/precise-resolver/typescript/worker-7.ts`: `relations` answers `relations_unsupported`. Plan 06-24 implements it. Not added to `.planning/WINDOWS.md`, which other plans of the wave share.

## Later Work

- Until 06-24, a relations request that includes files of a 7.1 package fails as a whole, including the files of another package's compiler in the same request. Before this plan, a mixed repository was answered by one compiler.
- After a no-program fallback, a cached read (for example after the eager pass of `build`) does not carry `compiler_fallback`, `code_explain` still shows the project's compiler, and the edges sit under the 7.1 context id.
- The memory of the native TypeScript program is not counted against the worker's budget (06-25).
- `docs/reference/typescript-support.md`, `docs/how-to/see-why-atlas-gave-an-answer.md` and the related explanation page still say that 7.x falls back (06-25).

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

06-24 can implement relations behind `CompilerBackend.relations` in `worker-7.ts`.

## Self-Check: PASSED

The created files and the four task commits exist, and the coverage block classifies with no errors.
