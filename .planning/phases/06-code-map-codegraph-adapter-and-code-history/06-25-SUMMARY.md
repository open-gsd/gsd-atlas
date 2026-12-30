---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 25
subsystem: precise-resolver
tags: [typescript-7, memory-budget, native-program, command-runner, process-list]

requires:
  - phase: 06-code-map-codegraph-adapter-and-code-history (plan 24)
    provides: the 7.x side of the compiler worker, whose native program stays up across edits
  - phase: 06-code-map-codegraph-adapter-and-code-history (plan 02)
    provides: PreciseTier.release for a worktree that goes to sleep
provides:
  - one memory limit over the compiler worker and every process below it, on macOS and Linux
  - "the exact built-in shape `process-list` (/bin/ps -A -o pid=,ppid=,rss=), macOS only"
  - "`WorkerInfo.nativeMemory` (measured, not_measured, none)"
  - reference, explanation and how-to text on the TypeScript 7 side; proposed amendments to ADR 4 and ADR 5
affects: []

actuals:
  tokens: 183665
  basis: touched
  tasks: 3
  commits: 5

plan_head_before: 483556c2c8c62458f33ae44a6a1d5b21d508c4c1
plan_head_after: 5e6f49de4e901e89b4eacba72c5e31601f752bda

tech-stack:
  added: []
  patterns:
    - the host reads a program that the runner did not start, and ends it only by ending its parent through the runner's handle

key-files:
  created:
    - src/precise-resolver/typescript/native-memory.ts
    - src/precise-resolver/typescript/native-memory.test.ts
  modified:
    - src/precise-resolver/typescript/client.ts
    - src/precise-resolver/typescript/worker-7.ts
    - src/precise-resolver/typescript/memory.test.ts
    - src/command-runner/builtins.ts
    - src/command-runner/index.ts
    - src/bin/compose.ts
    - src/host/host.ts
    - docs/reference/typescript-support.md
    - docs/explanation/how-the-precise-tier-works.md
    - docs/how-to/see-why-atlas-gave-an-answer.md
    - docs/reference/alpha-limitations.md
    - docs/reference/mcp.md
    - docs/adr/4-command-runner.md
    - docs/adr/5-language-modules.md

key-decisions:
  - "The host compares the worker and everything below it with the limit that the worker alone has, once a second while a question runs and once when it ends."
  - "A worker over the limit is ended through the runner's stream handle. No process is ended by its number."
  - "The memory of the native program is read on macOS from the process list and on Linux from /proc. Other systems, and a list or /proc that cannot be read, give `not_measured` and leave the answer as it is."

requirements-completed: [MAP-20]

coverage:
  - id: D1
    description: The memory of the native TypeScript 7 program counts against the budget of its worker; over it, both end and the answer is memory_budget.
    requirement: MAP-20
    verification:
      - kind: integration
        ref: "src/precise-resolver/typescript/memory.test.ts#the native program counts against the budget"
        status: pass
      - kind: integration
        ref: "src/precise-resolver/typescript/memory.test.ts#the watch ends the worker while the question runs, not only when it ends"
        status: pass
      - kind: unit
        ref: "src/precise-resolver/typescript/native-memory.test.ts#on Linux the parent ids and sizes come from /proc, and nothing is started"
        status: pass
    human_judgment: true
    rationale: The end-to-end cases ran on macOS only. The Linux reading is tested with injected /proc reads and has not run on a Linux system.
  - id: D2
    description: Where the memory cannot be read, the answer still comes and info() says not measured; a 6.x worker starts no process list.
    requirement: MAP-20
    verification:
      - kind: unit
        ref: "src/precise-resolver/typescript/native-memory.test.ts#memory that cannot be read is said to be not measured"
        status: pass
      - kind: integration
        ref: "src/precise-resolver/typescript/memory.test.ts#where the memory cannot be read the answer still comes, and info says not measured"
        status: pass
      - kind: integration
        ref: "src/precise-resolver/typescript/memory.test.ts#a worker of the 6.x side starts no process list"
        status: pass
    human_judgment: false
  - id: D3
    description: The native program ends when its worker is killed, released or closed.
    requirement: MAP-20
    verification:
      - kind: integration
        ref: "src/precise-resolver/typescript/memory.test.ts#no native program is left after a kill"
        status: pass
      - kind: integration
        ref: "src/precise-resolver/typescript/memory.test.ts#a released worktree and a closed tier leave no native program"
        status: pass
    human_judgment: false
  - id: D4
    description: The process list passes the Command Runner only in its exact form, and only on macOS is it in the table.
    requirement: MAP-20
    verification:
      - kind: unit
        ref: "src/command-runner/builtins.test.ts#the process list passes only in its exact form"
        status: pass
      - kind: unit
        ref: "src/bin/compose.test.ts#makeRunner: the process list"
        status: pass
    human_judgment: false
  - id: D5
    description: The docs and ADR 5 say which compiler answers for which project, and that 7.x runs a native program from the project's node_modules.
    requirement: MAP-20
    verification:
      - kind: unit
        ref: "scripts/docs-reference.test.ts"
        status: pass
      - kind: unit
        ref: "scripts/adr.test.ts"
        status: pass
    human_judgment: true
    rationale: The tests check links, platform wording and record status, not whether the sentences describe the behavior.

duration: 20min
completed: 2026-12-30
status: complete
---

# Phase 6 Plan 25: count and end the native program of TypeScript 7 Summary

The compiler worker and the native TypeScript 7 program now have one memory limit, which the host reads from outside, and the pages say which compiler answers for which project.

## Performance

- Duration: about 20 minutes
- Started: 2026-12-30T05:55:35Z
- Tasks: 3
- Files changed: 18

## Accomplishments

- `processListShape` in `builtins.ts` is the fourth built-in form. The host and `makeRunner` add it on macOS only.
- `createNativeMemory` in `native-memory.ts` sums the worker and every process below it by parent id and keeps two numbers.
- `client.ts` reads once a second while a question of a 7.x worker runs, never two reads at once, and once at the end. Over the limit it ends the worker with `stream.kill()`, and the existing memory stop and `memory_budget` follow.
- `info()` reports the sum of both, and `nativeMemory` says whether the native program is in it.
- The reference page has a table of installation, compiler and `compiler_fallback`. ADR 4 and ADR 5 each have a proposed amendment dated 2026-12-29.

## Task Commits

1. Task 1: `16d95234` (test), `743d0f66` (feat)
2. Task 2: `f8fa8f3c` (test), `9c2ec2dd` (feat)
3. Task 3: `5e6f49de` (docs)

## TDD Gate Compliance

Each RED run was checked with `gsd-tools check tdd-red-evidence`; each gave `RED_EVIDENCE_OK`.

| RED commit | Target test | Run | Failure seen |
|---|---|---|---|
| `16d95234` | `the process list passes only in its exact form` | 76 tests, 3 failed | there was no `processListShape` |
| `f8fa8f3c` | `the native program counts against the budget` | memory.test.ts: 38 tests, 7 failed | no `memory_budget` although the two processes were over the limit |

`native-memory.test.ts` did not load at RED, because its module did not exist yet. Two cases of `memory.test.ts` passed at RED, as checks of behavior that was right: `no native program is left after a kill` and `a released worktree and a closed tier leave no native program`.

## Verification

| Command | Result |
|---|---|
| Task 1 verify: `node --test` builtins, compose, host and adr test files, `typecheck`, `lint` | 192 passed, 0 failed; both exit 0 |
| Task 2 verify: `node --test` native-memory, memory, budget and worker-7 test files, `typecheck`, `lint` | 70 passed, 0 failed; both exit 0 |
| Task 3 verify: `node --test scripts/docs-reference.test.ts scripts/adr.test.ts` | 112 passed, 0 failed |
| `node --test` precise-resolver, command-runner, host, bin and tenant modules, boundaries, precise-e2e and adr tests | 2002 tests: 2000 passed, 1 failed, 1 skipped |
| `node --test src/host/linter-config.test.ts` with a temporary `node_modules` link | 7 passed, 0 failed |
| `npm run typecheck`, `npm run lint`, `npm run schema:check` at `5e6f49de` | exit 0 |

The one failure of the module run was `the names are those of the installed ESLint`: it opens a file under `node_modules` of the checkout, and a worktree has none. It passed with the link, which was removed afterwards.

`npm test` was not run.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2] Three more pages said that a 7.x project falls back**
- Found during: Task 3
- Issue: the plan lists the reference and explanation pages. The how-to on why an answer was given, the limitations page and one row of the MCP reference said the same thing, which is no longer true from 7.1 on.
- Fix: the sentences now say 7.0, and the how-to names `project-7-no-program` behavior.
- Files: `docs/how-to/see-why-atlas-gave-an-answer.md`, `docs/reference/alpha-limitations.md`, `docs/reference/mcp.md`
- Commit: `5e6f49de`

### Other differences from the plan

- `worker-7.ts` got a comment only. The worker loop already calls `close` when its input ends (plan 06-23).
- Test seams that the plan does not name: `platform` in the options of `makeRunner`; `platform` and `nativeSampleMs` in the resolver's dependencies; `readFile` and `readDir` in `createNativeMemory`.

**Total deviations:** 1 auto-fixed (Rule 2).

## Limits Left As They Are

- The watch reads once a second, so a fast program can be over the limit between two reads. In a probe on macOS with a generated project of 1500 files, the native program reached about 1 GB in 250 ms and about 1.9 GB in 700 ms. The reference and explanation pages say that the program can grow past the limit between reads.
- A question shorter than a second is measured only when it ends.
- Windows does not measure the native program.

## Later Work

- `code_explain` reports the compiler chosen from the project's files. For a 7.1 project whose program does not start, it names the project's compiler with case `project-7-sync`, and stored reads do not carry `compiler_fallback` (the open point of plan 06-24). The reference page and the how-to describe this as it is.

## Known Stubs

None.

## Self-Check: PASSED

- `native-memory.ts` and `native-memory.test.ts` exist.
- `16d95234`, `743d0f66`, `f8fa8f3c`, `9c2ec2dd` and `5e6f49de` are ancestors of HEAD.
- The coverage block passes `gsd-tools query uat.classify-coverage`.
- No process of the test fixtures was left running.
