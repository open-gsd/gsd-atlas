---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 27
subsystem: cli
tags: [init, node-path, homebrew, hooks, mcp, gap-closure]

requires:
  - phase: 04-26
    provides: docs/reference/cli.md as it stands after the held-connection plan
provides:
  - "stableNodePath({ execPath, version, platform, env, cwd, temporary }) in src/bin/node-path.ts"
  - "gsd-atlas init registers it in the MCP entries and in both command hooks"
  - "user docs on which Node path is registered and when init has to run again"
affects: [04-28, 04-29, phase-04-verification, INTG-06]

actuals:
  tokens: 8301
  tasks: 1
  commits: 2
commits: 2
plan_head_before: c35b9e26d31d0b2e187ba340243d63cdee7d5e43
plan_head_after: a727f8410b8bbc32438fa2b14786c1af6101b820

tech-stack:
  added: []
  patterns:
    - "A path stored for later runs is checked at every link on the way to the file, not only at its end"

key-files:
  created:
    - src/bin/node-path.ts
    - src/bin/node-path.test.ts
  modified:
    - src/bin/gsd-atlas.ts
    - src/cli/init.test.ts
    - src/cli/init-hooks.test.ts
    - scripts/cli-bin.test.ts
    - docs/reference/cli.md
    - docs/how-to/register-the-mcp-server.md

key-decisions:
  - "The registered Node is the first PATH entry whose node is the running file (device and inode) and whose path does not name the version; anything uncertain keeps process.execPath (D-26)"
  - "Each link on the way from that entry to the Node file must also be outside temporary folders, node_modules, fnm's per-shell folders and the repository init runs in"

requirements-completed: [INTG-06]

coverage:
  - id: D1
    description: "init registers a Node path that does not name the version when PATH offers one, and process.execPath otherwise"
    requirement: "INTG-06"
    verification:
      - kind: unit
        ref: "src/bin/node-path.test.ts#stableNodePath (18 cases)"
        status: pass
      - kind: integration
        ref: "scripts/cli-bin.test.ts#init (not a dry run) registers the absolute node and gsd-atlas-mcp paths of the running bin"
        status: pass
    human_judgment: false
  - id: D2
    description: "A later init replaces the older Node path, keeps one entry of each, and --remove takes out entries that hold it"
    requirement: "INTG-06"
    verification:
      - kind: integration
        ref: "src/cli/init.test.ts#gsd-atlas init over entries with an older Node path"
        status: pass
      - kind: integration
        ref: "src/cli/init-hooks.test.ts#replaces the older Node path in both command hooks and the MCP entry, keeps one of each, and removes entries that hold it"
        status: pass
    human_judgment: false
  - id: D3
    description: "On a Homebrew Mac the registered command is the link in Homebrew's bin folder, and neither path names a Node version"
    requirement: "INTG-06"
    verification:
      - kind: manual_procedural
        ref: "init --dry-run and init from source in a temporary HOME: command /opt/homebrew/bin/node in the MCP entry and both command hooks"
        status: pass
    human_judgment: true
    rationale: "The plan carries this as a human check. The agent ran it from a clone, not from a global install, and no Node upgrade was performed."
  - id: D4
    description: "The docs name the setups where the registered paths do not last"
    requirement: "INTG-06"
    verification:
      - kind: integration
        ref: "scripts/docs-reference.test.ts"
        status: pass
    human_judgment: true
    rationale: "The test compares commands, flags, codes and platform wording with the code. A reader has to judge whether the text is complete and clear."

duration: 5min
completed: 2026-12-23
status: complete
---

# Phase 4 Plan 27: init registers a Node path that survives an upgrade Summary

**`gsd-atlas init` now registers a `PATH` link to the running Node, such as `/opt/homebrew/bin/node`, in place of the folder of one Node version, and keeps `process.execPath` when no entry can be trusted.**

## Performance

- **Duration:** about 5 min after the context was read
- **Started:** 2026-12-23T13:56:44Z
- **Completed:** 2026-12-23
- **Tasks:** 1
- **Files modified:** 8

## Task Commits

1. **Task 1 (tracer)**: `315c2ec` (test), `a727f84` (fix)

## What was built

- `src/bin/node-path.ts`: `stableNodePath`. It returns `execPath` on Windows, when `execPath` does not name the version, and when no `PATH` entry qualifies. It never throws.
- `src/bin/gsd-atlas.ts`: `init.mcp.command` is the resolved path, which the MCP entries and the command hooks share. The host and the compiler worker still start on `process.execPath`.
- `docs/reference/cli.md`: a new part, "The registered Node path". `docs/how-to/register-the-mcp-server.md`: the corrected sentence and section.

## TDD Gate Compliance

`315c2ec` (test) comes before `a727f84` (fix). RED was classified `RED_EVIDENCE_OK`: 18 cases ran and 6 failed on their assertions. The test commit holds a stub that returns `execPath`, the behaviour before this plan, so that the run failed on assertions and not on a missing module. The refusal cases passed against the stub, as expected.

The new cases in `init.test.ts` and `init-hooks.test.ts` passed before the change: `init` already replaced and removed its entries whatever the Node path was. They now pin that.

## Verification

- The task command, on the final code: 209 of 209 passed, none skipped; `npm run typecheck` exit 0.
- `grep -c 'after moving Node or gsd-atlas' docs/reference/cli.md`: 0 (was 1).
- `npx eslint` on the changed files: exit 0, with one warning that `scripts/cli-bin.test.ts` is outside the lint configuration.
- Every `init` ran with a temporary home. No process from this worktree was left.
- Lint, the schema check and the full suite were not run; the plan leaves them to the end of plan 04-28.

## Decisions Made

See `key-decisions`.

## Deviations from Plan

- **[Rule 2] Links on the way are checked too.** The plan compares folders by their real path. That alone would accept a link lying in a temporary folder that leads out of it, or a `node` link that leads on through a file of the repository, which the repository could later point elsewhere. Both are refused and have a test. File: `src/bin/node-path.ts`, commit `a727f84`.
- **Docs layout.** The bullet in `docs/reference/cli.md` points to a new part of the section instead of holding the whole rule.
- **Tracer gate.** The task's verify carries a `<human-check>`. The plan has no later task for the gate to hold back, so the agent did not stop. It ran the check's steps itself (D3), and the judgment stays open for the end-of-phase verification.

## Issues Encountered

The first run of the task command failed one wording test: a new sentence named Windows without saying that it is not supported. The sentence was corrected before the commit.

The repository's read guard refused direct reads of indexed source and no Memtrace tool was available in this session, so the agent built a CodeGraph index in the worktree and read through it, the route the guard names.

## Known limits

- Where the folder of the running Node is the only `PATH` entry, or a version manager's shim is not the Node file itself, the path stays `process.execPath`.
- Only the innermost repository around the working directory is refused. When the home folder itself is a repository and `init` runs in it, every entry below home is refused.

## Known Stubs

None.

## User Setup Required

None. A person who ran an earlier `init` gets the new path by running it again.

## Self-Check: PASSED

`src/bin/node-path.ts`, `src/bin/node-path.test.ts` and the commits `315c2ec` and `a727f84` are on the branch.
