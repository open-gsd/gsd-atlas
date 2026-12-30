---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 24
subsystem: precise-resolver
tags: [typescript-7, relations, incremental-updates, contract, snapshots]

requires:
  - phase: 06-code-map-codegraph-adapter-and-code-history (plan 23)
    provides: the 7.x side of the compiler worker (resolve), the TypeScript 7 test kit
provides:
  - relations (extends, implements, overrides) from a TypeScript 7.1 project
  - incremental updates of held 7.x projects through snapshots
  - one PreciseResolver contract, with relation and update cases, run for both compilers
affects: [06-25]

actuals:
  tokens: 93000
  basis: touched
  tasks: 2
  commits: 6

plan_head_before: db29eb978dce773352af5c5ef7f51688d7843746
plan_head_after: 67852f5bbdc3dc2c944f8ab49b6c16fae4666817

tech-stack:
  added: []
  patterns:
    - one snapshot for each held config, updated lazily at the project's next question and disposed once the next one is in use

key-files:
  created:
    - src/precise-resolver/typescript/relations-7.ts
    - src/precise-resolver/typescript/worker-7.test.ts
  modified:
    - src/precise-resolver/typescript/worker-7.ts
    - src/precise-resolver/typescript/relations.ts
    - src/precise-resolver/typescript/worker.ts
    - src/precise-resolver/typescript/client.ts
    - src/precise-resolver/typescript/protocol.ts
    - src/precise-resolver/contract.ts
    - src/precise-resolver/typescript/resolver.test.ts

key-decisions:
  - "An update message marks the paths that are new to the overlay (`added`), so that a 7.x project that does not hold such a path hears of it, and an edit of an existing file concerns only the projects that hold it."
  - "A changed tsconfig.json closes only that project's snapshot; it is opened again at its next question."
  - "The one named difference between the compilers: in a JavaScript file, 7.1 reads a JSDoc @implements tag as a heritage clause and gives an implements relation; 6.x gives none."

requirements-completed: [MAP-20, MAP-10]

coverage:
  - id: D1
    description: A TypeScript 7.1 project answers extends, implements and overrides relations; a request with 7.1 files no longer fails as a whole.
    requirement: MAP-20
    verification:
      - kind: integration
        ref: "src/precise-resolver/typescript/resolver.test.ts#PreciseResolver contract: typescript 7 (relations cases)"
        status: pass
      - kind: unit
        ref: "src/precise-resolver/typescript/worker-7.test.ts#TypeScript 7 relations"
        status: pass
    human_judgment: false
  - id: D2
    description: One PreciseResolver contract runs for both compilers; the one place where they differ on purpose is a named case.
    requirement: MAP-20
    verification:
      - kind: integration
        ref: "src/precise-resolver/typescript/resolver.test.ts#relations: an @implements tag of a JavaScript class"
        status: pass
    human_judgment: false
  - id: D3
    description: After an edit, a removal, a new file or a changed tsconfig.json, the next answer of a 7.1 project has it; only the projects concerned are updated and old snapshots are disposed.
    requirement: MAP-10
    verification:
      - kind: unit
        ref: "src/precise-resolver/typescript/worker-7.test.ts#TypeScript 7 updates"
        status: pass
      - kind: integration
        ref: "src/precise-resolver/typescript/resolver.test.ts#a new file that another project read before the overlay had it (plan 06-24)"
        status: pass
    human_judgment: false
  - id: D4
    description: Columns are UTF-16 with TypeScript 7 too (non-ASCII text, byte-order mark, both line endings), and a site whose name is not at its position is skipped.
    requirement: MAP-20
    verification:
      - kind: unit
        ref: "src/precise-resolver/typescript/worker-7.test.ts#TypeScript 7 positions"
        status: pass
    human_judgment: false
  - id: D5
    description: The worker reports how many files a 7.x project had to read.
    requirement: MAP-10
    verification:
      - kind: unit
        ref: "src/precise-resolver/typescript/worker-7.test.ts#an edit is seen by the next question"
        status: pass
    human_judgment: true
    rationale: The 7.x interface reports no read count. The number is computed from the files the program gained and the notified files it holds; the test checks that computation, not what the native program read from disk.

duration: 28min
completed: 2026-12-30
status: complete
---

# Phase 6 Plan 24: relations and updates with TypeScript 7 Summary

The 7.x side of the compiler worker now gives relations and takes incremental updates, and one contract holds both compilers to the same answers.

## Performance

- Duration: about 28 minutes
- Started: 2026-12-30T04:12:44Z
- Tasks: 2
- Files changed: 9

## Accomplishments

- `collectRelationsSeven` in `relations-7.ts` collects relations through the 7.x checker. It shares the part that needs no compiler type with `relations.ts`.
- Each config is held as its own snapshot. `update` only notes paths; the next question of a project applies them as one `snapshot.update` and disposes the old snapshot. Before this plan, any change ended the native program.
- The contract in `contract.ts` has relation cases and update cases, and `resolver.test.ts` runs it for `typescript 6` and `typescript 7`.
- 7.1 counts columns in UTF-16 code units, so `positions.ts` and `positions.test.ts` did not change.

## Task Commits

1. Task 1: `02f8048e` (test), `8a8bacea` (feat)
2. Task 2: `8b8c155f` (test), `9b065d62` (feat)
3. Fix found while checking Task 2: `319819fa` (test), `67852f5b` (fix)

## TDD Gate Compliance

Each RED run was checked with `gsd-tools check tdd-red-evidence`; each gave `RED_EVIDENCE_OK`.

| RED commit | Target test | Run | Failure seen |
|---|---|---|---|
| `02f8048e` | `a merged interface is cut at 64 declarations` | 121 tests, 10 failed | the 7.x side answered `relations_unsupported`; the 6.x relation cases passed |
| `8b8c155f` | `an edit is seen by the next question` | 157 tests, 3 failed | no read count; the native program was ended on an update |
| `319819fa` | `typescript 7: the project that imports it still finds it` | 2 tests, 1 failed (typescript 6 passed) | the importing project gave no target for the new file |

Passed already at RED, as checks of behavior that was right: the update cases of the contract (ending the native program gave right answers), the position cases, the skipped-site case, `ten updates leave one snapshot open` and `a removed config is reported unreadable`. The evidence files were under the ignored `.gsd/` folder of the worktree.

## Verification

Run at `67852f5b`:

| Command | Result |
|---|---|
| `node --test` worker-7, resolver, precise-resolver test files (Task 1 verify) | 141 passed, 0 failed |
| `node --test` worker-7, positions, update test files (Task 2 verify) | 30 passed, 0 failed |
| `node --test "src/precise-resolver/**/*.test.ts"` | 234 passed, 0 failed |
| `node --test scripts/precise-e2e.test.ts` | 10 passed, 0 failed |
| `npm run typecheck`, `npm run lint`, `npm run schema:check` | exit 0 |

`npm test` was not run.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] A 7.x project missed a new file that another project had already read**
- Found during: Task 2
- Issue: a project opened after a file was written, but before the overlay had it, holds that file. The update then told only the holder, and the project that imports it kept answering "no target".
- Fix: `update` messages carry `added`, the paths of `changed` that the overlay did not hold before. A 7.x project that does not hold an added path, or a path that no project holds, is told it was created.
- Files outside the plan's list: `client.ts`, `protocol.ts`, `worker.ts`. The 6.x side ignores `added`.
- Commits: `319819fa`, `67852f5b`

**2. [Rule 3] `relations.ts` exports `relationSet`**
- The plan asks to share what needs no compiler type; the shared part had to leave `collectRelations`.
- Commit: `8a8bacea`

## Open Point Left As It Is

When a 7.1 project cannot open its own compiler program and the bundled compiler answers, cached reads do not carry `compiler_fallback`, `code_explain` still names the project's compiler, and the edges sit under the 7.1 context id. Updates do not touch that path, so it was not changed. A correction needs the fallback to be known where the context id and the project facts are built (or stored with the cached answer), so that a cached read and `code_explain` name the compiler that answered. It needs its own failing test over a second, cached read.

## Later Work

- The memory of the native 7.x program is not counted, and the program now stays up across edits (plan 06-25).
- Docs that say a 7.x project falls back need updating (plan 06-25).

## Known Stubs

None.

## Self-Check: PASSED

- `relations-7.ts` and `worker-7.test.ts` exist.
- `02f8048e`, `8a8bacea`, `8b8c155f`, `9b065d62`, `319819fa` and `67852f5b` are ancestors of HEAD.
- The coverage block passes `gsd-tools query uat.classify-coverage`.
