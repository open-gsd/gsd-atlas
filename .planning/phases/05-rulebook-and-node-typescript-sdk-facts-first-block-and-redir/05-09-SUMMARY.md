---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: 09
subsystem: rulebook
tags: [eslint, typescript-eslint, command-runner, worker]

requires: []
provides:
  - "eslintWorkerShape and ESLINT_WORKER_ID: the one command line that starts the linter worker"
  - "src/rulebook/linter/worker.ts: the only file that loads the repository's ESLint"
  - "runLinter({ runner, repoDir, rules, files, timeoutMs? }) with named failures"
  - "resolveLinterWorkerPath() and the linter request and reply schemas"
affects: [05-28, 05-31, 05-39, 05-41]

actuals:
  tokens: 10400
  tasks: 3
  commits: 6
commits: 6
plan_head_before: d87b397db1d77c4cc9b50b1e590fdf5a90a5970e
plan_head_after: 807f57216106e31880d76dd88616f4bae23e7aea

tech-stack:
  added: []
  patterns:
    - "A worker that runs repository code keeps the real stdout for its one reply line and discards other writes; the host reads only the last line and checks it with zod."

key-files:
  created:
    - src/rulebook/linter/protocol.ts
    - src/rulebook/linter/worker.ts
    - src/rulebook/linter/worker-url.ts
    - src/rulebook/linter/run.ts
    - src/rulebook/linter/worker.test.ts
    - src/rulebook/linter/run.test.ts
  modified:
    - src/command-runner/builtins.ts
    - src/command-runner/builtins.test.ts
    - src/command-runner/index.ts

key-decisions:
  - "A JavaScript or TypeScript file that no configuration object covers is still linted for the named rules; a file the configuration ignores gets no finding."
  - "A configuration reached through a link that leads out of the repository is refused, as one in a parent folder is."
  - "A named @typescript-eslint rule that needs the plugin, in a project without typescript-eslint, gives linter_not_installed."
  - "The reply is the last line of the worker's output, so a write straight to the file descriptor cannot replace it."

requirements-completed: [RULE-08]

coverage:
  - id: D1
    description: "Only Node, the worker file and GSD_ATLAS_WORKER=1 start the linter worker"
    requirement: RULE-08
    verification:
      - kind: unit
        ref: "src/command-runner/builtins.test.ts#eslintWorkerShape (the linter worker built-in)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The repository's own ESLint 10 answers about the named rules only, or says why it cannot"
    requirement: RULE-08
    verification:
      - kind: integration
        ref: "src/rulebook/linter/worker.test.ts#the linter worker"
        status: pass
    human_judgment: false
  - id: D3
    description: "One run through the Command Runner, with a reason and no finding for every failure"
    requirement: RULE-08
    verification:
      - kind: integration
        ref: "src/rulebook/linter/run.test.ts#runLinter"
        status: pass
    human_judgment: false
  - id: D4
    description: "Source text, linter messages and the worker's error output are not logged, stored or forwarded"
    verification: []
    human_judgment: true
    rationale: "The plan marks this prohibition as verified by judgment; tests check only that two failing replies carry no source text."

duration: 5min
completed: 2026-12-23
status: complete
---

# Phase 5 Plan 09: The project's own linter Summary

**The repository's ESLint now answers about named rules from its own process, started by one exact command shape, and every failure has a name instead of a finding.**

## Performance

- **Duration:** about 5 min from the recorded start, not counting the first reading
- **Started:** 2026-12-23T21:40:12Z
- **Completed:** 2026-12-23T21:44:58Z
- **Tasks:** 3
- **Files modified:** 9

## Task Commits

| Task | RED | GREEN |
|------|-----|-------|
| 1: The exact command shape | `a0fa61d` | `dd9e909` |
| 2: The worker | `3df1306` | `07f776f` |
| 3: One run through the Command Runner | `42161f6` | `807f572` |

`42161f6` also holds `run.ts` as a signature that throws, so the RED cases fail on assertions and not on a missing module.

## TDD Evidence

`check tdd-red-evidence` returned `RED_EVIDENCE_OK` for each task. Semantic assessment:

- Task 1, target `allows Node, the worker file and GSD_ATLAS_WORKER=1`: failed because `eslintWorkerShape` did not exist. The 45 earlier cases passed.
- Task 2, target `a rule the project leaves off is turned on for this run`: failed on the exit code assertion because no worker file existed. 16 of 16 failed.
- Task 3, target `no rules start no process`: failed because `runLinter` threw `not implemented`.

## Verification

- `node --test` on builtins, decide, worker, run and boundaries tests: 405 pass, 0 fail, 0 skipped.
- `npm run lint`, `npm run typecheck`, `npm run schema:check`: pass.
- The compiled `worker.js`, built to a temporary folder, answered one request.
- `npm test` was not run. The orchestrator runs it after the wave is merged.

## Deviations from Plan

### Auto-added

**1. [Rule 2 - Missing critical] A TypeScript file the configuration does not cover**
- **Issue:** ESLint returns nothing for a file no configuration object covers, which would read as "checked, no finding".
- **Fix:** for such a JavaScript or TypeScript file the run's addition names the file type, so the named rules run. Ignored files stay ignored.
- **Committed in:** `07f776f`

**2. [Rule 2 - Missing critical] A linked configuration file**
- **Issue:** a configuration file inside the repository can be a link to code outside it.
- **Fix:** both the path found and its real path must be inside the repository before anything is loaded.
- **Committed in:** `07f776f`

**3. [Rule 2 - Missing critical] A write to file descriptor 1**
- **Issue:** replacing `process.stdout.write` does not catch `fs.writeSync(1, ...)`.
- **Fix:** the worker writes its reply on a new line and the host reads the last line.
- **Committed in:** `07f776f`, `807f572`

No file outside the plan's `files_modified` changed. No dependency was added.

## Notes for Later Plans

- `src/rulebook/index.ts` does not export `runLinter`, `resolveLinterWorkerPath` or the linter types, because plan 05-01 owns that file in this wave. Plan 05-28 needs to add the exports.
- The runner that `runLinter` gets must hold `eslintWorkerShape({ execPath: process.execPath, workerPath: resolveLinterWorkerPath() })`.
- A file the configuration ignores comes back with no finding and `parse_error` false, so a caller counts it as checked.
- One run is all or nothing: a rule id nothing provides, or a type-aware rule in a project without type information, gives `linter_config_error` for every rule of that run.
- Only ESLint 10.17.0 is exercised. An ESLint 9 without `findConfigFile` answers `config_error`.
- Only the configuration file is confined to the repository. The `eslint` package is found by Node's own resolution, which also looks in parent folders.

## Known Stubs

None.

## Issues Encountered

None.

## User Setup Required

None.

## Next Phase Readiness

Plan 05-28 can join `runLinter` to the judge and add the off switch.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-23*

## Self-Check: PASSED

The six task commits are in HEAD and the created files exist.
