---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 26
subsystem: testing
tags: [typescript, compiler-tier, trial, commonjs, measurement]

requires:
  - phase: 06-25
    provides: peak memory of a worker and its native program in info(), measured failures of the 7.1 path
provides:
  - a script that runs two TypeScript compilers over one repository at one commit and reports the differences
  - the report of the trial of 6.0.3 and 7.1.2 on gsd-core, for the owner's choice in plan 06-27
affects: [06-27, compiler tier]

actuals:
  tokens: 19930 # chars/4 over the diff alone; the files read were not counted, so there is no basis line
  tasks: 2
  commits: 6

tech-stack:
  added: []
  patterns:
    - "a trial script drives the product's resolver with an in-memory symbol lookup and reads raw answers from onWire"

key-files:
  created:
    - scripts/typescript-trial.ts
    - scripts/typescript-trial.test.ts
    - .planning/phases/06-code-map-codegraph-adapter-and-code-history/06-TYPESCRIPT-TRIAL.md
  modified: []

key-decisions:
  - "The trial asks twice: the files the repository's config includes (what Atlas does), and every code file through a config the trial writes into its own clone"
  - "7.1.2 runs as the clone's own compiler; a bundled 7.x path does not exist and was not built"

requirements-completed: [MAP-20]

coverage:
  - id: D1
    description: "runTrial and compareAnswers: both compilers over one commit, differences by site, relation and edge, failures counted, every heading"
    requirement: "MAP-20"
    verification:
      - kind: unit
        ref: "scripts/typescript-trial.test.ts#answers are sorted into equal, one-sided and different"
        status: pass
      - kind: integration
        ref: "scripts/typescript-trial.test.ts#both compilers give the same answers and the report has every heading"
        status: pass
      - kind: integration
        ref: "scripts/typescript-trial.test.ts#a side that fails is counted in the report, not thrown"
        status: pass
    human_judgment: false
  - id: D2
    description: "--every-file asks the files no config includes, through one config written into the clone"
    requirement: "MAP-20"
    verification:
      - kind: integration
        ref: "scripts/typescript-trial.test.ts#with every file, a file no config includes is asked too"
        status: pass
    human_judgment: false
  - id: D3
    description: "06-TYPESCRIPT-TRIAL.md: time, memory, differences with a judgment per kind, failures, sizes, linting, what each choice changes"
    requirement: "MAP-20"
    verification:
      - kind: other
        ref: "the grep of headings and values of the plan's Task 2 verify command"
        status: pass
    human_judgment: true
    rationale: "Which answer is right was judged by reading source, and the owner decides from the report"

duration: about 35min
completed: 2026-12-30
status: complete
commits: 6
plan_head_before: 7ed77a821688d5044c59b8edf7861846dac5226a
plan_head_after: 63cbc7786dcf7c289bcf896bbcf1d9bc975e152b
---

# Phase 6 Plan 26: Trial of TypeScript 6.0.3 and 7.1.2 on gsd-core Summary

**Both compilers ran three times each on gsd-core: they agree on TypeScript sources except at 2 of 26,159 answered sites, and in CommonJS JavaScript 7.1.2 stops at the export entry, which loses 20 % of the edges when every file is asked.**

## Performance

- **Duration:** about 35 min (start time not recorded; first commit 02:08, report commit 02:32 local)
- **Completed:** 2026-12-30
- **Tasks:** 2
- **Files modified:** 3 new files

## Accomplishments

- `scripts/typescript-trial.ts` clones at a commit with hooks off, indexes, runs both compilers in turn through the product's resolver and worker, and writes a report.
- The report gives every run's numbers, the differences with a judgment for each kind, sizes, and what `typescript-eslint` accepts. It gives no recommendation.

## Task Commits

1. **Task 1:** `6e561687` (test), `bd057c74` (feat), `278c8e29` (test), `44ea3583` (feat), `565a490d` (fix)
2. **Task 2:** `63cbc778` (docs)

## Checks

| Command | Result |
|---|---|
| `node --test scripts/typescript-trial.test.ts` | 6 pass, 0 fail |
| `node --test scripts/typescript-trial.test.ts scripts/adr.test.ts scripts/docs-reference.test.ts scripts/ci-scope.test.ts` | 160 pass, 0 fail |
| `npm run typecheck`, `npm run lint`, `npm run schema:check` | pass |
| Task 2 verify (headings, values, `node --test scripts/ci-scope.test.ts`) | pass, 42 tests |

`npm test` was not run. No dependency, version, `package.json` or lock file changed.

## TDD Gate Compliance

| RED commit | Target | Run | Failure |
|---|---|---|---|
| `6e561687` | `answers are sorted into equal, one-sided and different` | 5 tests, 0 pass, 5 fail | counts 0,0,0,0 against 1,1,1,1 (`RED_EVIDENCE_OK`) |
| `278c8e29` | `with every file, a file no config includes is asked too` | 6 tests, 5 pass, 1 fail | `6 is not more than 6` (`RED_EVIDENCE_OK`) |

GREEN: `bd057c74` and `44ea3583`. The fixture of the second test changed in its GREEN commit: its `@implements` stood in a CommonJS file where neither compiler gave a relation, and it is now an ESM file with `@import`.

## Deviations from Plan

**1. [Rule 2 - Coverage] A second question, `--every-file`.** Atlas sends a compiler only files a config includes: 55,132 of 869,307 sites of gsd-core. The plan says every reference site, so the trial asks both and the report labels which is which. The added config is written into the trial's own clone.

**2. The index is held in memory.** The script extracts with the product's module host and maps answers through the product's resolver with its own symbol lookup, not through the SQLite store.

**3. The timing method changed after a first run.** The first form timed the trial's bookkeeping too. Later runs time the resolver's calls alone; the report gives the first run's numbers separately.

**4. A second memory reading.** `info().peakRssMb` is read at different moments for 6.x and 7.x, so the trial also samples both every 200 ms.

## Issues Encountered

- The machine was shared and its load moved between 4.8 and 22. Time amounts are not reliable; the report says so. A repeat on a quiet machine: the two commands in the report.

## Known Stubs

None.

## Later Work

- **7.1 and CommonJS exports.** A name bound from `module.exports = { name }` leads to the export entry, not the declaration, so the edge is lost. It holds today for a project with its own TypeScript 7.1 (plans 06-23 and 06-24). Whether the 7.x worker can follow the missing step was not tried.
- **For plan 06-27.** Its options do not name the point above. `bundle-7` also keeps 6.0.3 for `src/sdk/typescript/deprecated.ts` (line 104, the JavaScript API), and needs a bundled 7.x path that no run exercised.
- **Seen, not looked into.** The project provider gave no config for a fixture with a `tsconfig.json` (`allowJs`) and only `.cjs` files; adding one `.cts` file gave one.

## User Setup Required

None.

## Next Phase Readiness

Plan 06-27 can ask the owner with the report at `06-TYPESCRIPT-TRIAL.md`.

---
*Phase: 06-code-map-codegraph-adapter-and-code-history*
*Completed: 2026-12-30*

## Self-Check: PASSED
