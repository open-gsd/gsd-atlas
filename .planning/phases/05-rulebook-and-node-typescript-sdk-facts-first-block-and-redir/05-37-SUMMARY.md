---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "37"
subsystem: cli
tags: [init, codex, hooks, reference-docs]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "05-30 the Claude Code hook entries; 05-34 the hook codex commands; 05-36 and 05-46 the rules, facts and agent hosts in status"
provides:
  - "init writes, replaces and removes five Codex command hooks in the person's own hooks.json"
  - "codexHooksFile, renderCodexHooks, removeCodexHooks, holdsCodexHooks, hasInlineCodexHooks and CODEX_HOOK_EVENTS"
  - "CLI reference for both agents' hooks, hook codex, data.guide in status, rules.sharedDir and CODEX_HOME"
affects: ["05-43", "Phase 9"]

actuals:
  tokens: 15500
  tasks: 2
  commits: 3

commits: 3
plan_head_before: 9242d80e2760fae8c6e3bf935dfb7764b0437a87
plan_head_after: 60c979dca5854fe659412cecfce177ffd2193fd8

tech-stack:
  added: []
  patterns:
    - "An installer of hooks recognises its own entries by the command words, so entries of another install path or version are replaced and removed"

key-files:
  created:
    - src/cli/init-codex-hooks.ts
    - src/cli/init-codex-hooks.test.ts
  modified:
    - src/cli/init.ts
    - src/cli/init-hooks.ts
    - src/cli/init.test.ts
    - scripts/cli-e2e.test.ts
    - docs/reference/cli.md

key-decisions:
  - "Codex timeouts are 5 s before a tool and 10 s elsewhere, above the 3 s the command gives the host"
  - "init refuses a hooks.json that is in a repository's .codex folder (hooks_in_repository); the person's own ~/.codex is exempt"
  - "A hooks.json that holds only Atlas's entries is deleted on --remove, unless it existed before init or is a link"
  - "The Node entry file for the Codex command lines is the one already read for Claude Code (env.claude().cliEntry)"

requirements-completed: []

coverage:
  - id: D1
    description: "init writes five Codex hooks to the person's own hooks.json and says that they have to be trusted with /hooks"
    requirement: INTG-01
    verification:
      - kind: unit
        ref: "src/cli/init-codex-hooks.test.ts#a new file holds the five entries and nothing else"
        status: pass
      - kind: integration
        ref: "src/cli/init-codex-hooks.test.ts#the trust step is printed"
        status: pass
    human_judgment: true
    rationale: "No live Codex session was run. That Codex loads the file, matches the tool names and asks for trust is assumption A3."
  - id: D2
    description: "Entries and keys that are not Atlas's stay; --remove takes out Atlas's entries of any install path"
    requirement: INTG-01
    verification:
      - kind: unit
        ref: "src/cli/init-codex-hooks.test.ts#a stranger's hooks stay as they are"
        status: pass
      - kind: integration
        ref: "src/cli/init-codex-hooks.test.ts#--remove takes a file Atlas created away, and leaves the person's file as it was"
        status: pass
    human_judgment: false
  - id: D3
    description: "A hooks.json that cannot be read is left alone and named, no repository's Codex folder is written, and no trust record is written"
    requirement: INTG-01
    verification:
      - kind: integration
        ref: "src/cli/init-codex-hooks.test.ts#leaves a hooks.json it cannot read alone and names it"
        status: pass
      - kind: integration
        ref: "src/cli/init-codex-hooks.test.ts#never writes to a repository's Codex folder, named or linked"
        status: pass
    human_judgment: true
    rationale: "The plan marks the prohibition for judgment. The code writes only hooks.json and its backup; it has no code that writes a trust record."
  - id: D4
    description: "init says that both places apply when config.toml holds hooks of its own"
    requirement: INTG-01
    verification:
      - kind: integration
        ref: "src/cli/init-codex-hooks.test.ts#says that both places apply when config.toml holds hooks of its own"
        status: pass
    human_judgment: false
  - id: D5
    description: "The CLI reference describes the hooks of both agents, hook codex and what status says about rules, facts and agent hosts"
    verification:
      - kind: other
        ref: "scripts/docs-reference.test.ts and the grep lines of the Task 2 verify command"
        status: pass
    human_judgment: true
    rationale: "The test checks names against the code, not whether the description is right or stays reference only."

duration: "about 12 min"
completed: 2026-12-23
status: complete
---

# Phase 5 Plan 37: init sets up the Codex hooks Summary

**`gsd-atlas init` now writes five Codex command hooks into the person's own `hooks.json`, says that Codex runs none before they are trusted with `/hooks`, and `--remove` takes out only Atlas's entries.**

## Task commits

| Task | RED | GREEN |
| ---- | --- | ----- |
| 1. Write and remove the Codex hooks | 2dc4be1 | 228e0b7 |
| 2. The reference page for init and status | none (docs) | 60c979d |

## TDD Gate Compliance

`check tdd-red-evidence` gave `RED_EVIDENCE_OK` for Task 1 (target `the trust step is printed`; 21 of 23 tests failed against the stub of 2dc4be1). No refactor commit.

## Verification

- Task 1: the Codex, `init`, `init-hooks` and TOML tests, then the other `init` tests, `cli.test.ts` and the boundary test: 405 of 405 passed. The CLI, bin, Codex hook, diff check and rotation end-to-end scripts: 31 of 31 passed.
- Task 2 verify command: 79 of 79 passed; `hooks.json` is on 11 lines of the page and `not seen yet` on 1.
- `lint`, `typecheck` and `schema:check` passed. `npm test` was not run.
- A run with the real bin in a temporary home: `init --agent codex` wrote five commands, each command reached `hook codex` with an empty input and exited 0, and `--remove` deleted `hooks.json`.

## The difference from INTG-01

INTG-01 names a file inside a repository (`.codex/hooks.json`). The team decided for the person's own settings (D-32), so `init` writes `$CODEX_HOME/hooks.json`, else `~/.codex/hooks.json`, and never a repository. INTG-01 is not marked complete: `requirements.ready-ids` reports it blocked by sibling plans.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `src/cli/init-hooks.ts` changed (not in files_modified)**
- **Issue:** the Codex installer needs the same shell quoting, group filtering and file parsing.
- **Fix:** `shellWord`, `withoutAtlas`, `parseSettings` and `originalHooks` are exported and take the Codex events as an argument. Behaviour for Claude Code is unchanged.
- **Commit:** 228e0b7

**2. [Rule 2 - Missing critical] A real `CODEX_HOME` could be written by a test**
- **Issue:** `scripts/cli-e2e.test.ts` (not in files_modified) passes the developer's environment to `init`.
- **Fix:** the test sets `CODEX_HOME` empty.
- **Commit:** 228e0b7

**3. [Rule 2 - Missing critical] Refusal `hooks_in_repository`**
- **Issue:** `CODEX_HOME` or a link can point into a repository's `.codex` folder, which the plan forbids writing.
- **Fix:** `init` checks the real path and refuses, with a test for both ways.
- **Commit:** 228e0b7

`src/cli/init-targets.ts` is in files_modified and needed no change. The reference page also got the items the dispatch named: `rules.sharedDir`, `hook codex` with what each event prints, the Claude Code hooks of 05-30 and the waiting profile change. The counts of rules are left to plan 05-43.

## Threat surface

T-05-82 and T-05-83 are mitigated: entries of others are kept, a file that cannot be parsed is refused, no trust record is written and no repository folder is written. No package was installed. No other surface was added.

## Known Stubs

None.

## Limits and what later plans must know

- No live Codex session was run (assumption A3): payload fields, tool names, matcher behaviour and trust are taken from the Codex documentation.
- With `CODEX_HOME` set elsewhere, only the hooks follow it. The MCP entry still goes to `~/.codex/config.toml`, and Codex detection for MCP and skills uses `~/.codex`. This was so before; the reference page says where each goes.
- Codex trusts an entry as it is written. A later change of a command, matcher or timeout asks the person to trust it again, and removing an Atlas group that stands before another tool's group moves that group.
- `docs/AGENT-INTEGRATION.md` still names the old hook entries. No plan of the phase names it.
- `docs/reference/mcp.md` does not describe `guide.rules` or `guide.surfaces`.
- The status text in the reference was written against the worktree's base. Plan 05-38 changes `src/query/status.ts` beside this one.
- **05-43:** the counts go under `### gsd-atlas status` in `docs/reference/cli.md`, after `surfaces`.

## Self-Check: PASSED

The created files and the summary exist, and 2dc4be1, 228e0b7 and 60c979d are ancestors of HEAD.
