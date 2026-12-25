---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "30"
subsystem: api
tags: [hook-adapters, claude-code, stop-hook, diff-check, init-hooks]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "05-19 renderBlock and the Xcode write tools in the adapter; 05-27 the diff check after commands and at Stop, keyed by the event id; 05-14 the verdict blocks"
provides:
  - "Hook routes post-tool-use, post-tool-use-failure and stop beside pre-tool-use; Bash is read before and after it runs"
  - "claudeStopOutputSchema, and PostToolUse and PostToolUseFailure shapes in claudeHookOutputSchema"
  - "ATLAS_HOOK_EVENTS with seven entries; removal recognises the addresses built from that list"
  - "scripts/diff-check-e2e.test.ts: the installed hook addresses posted against a real host"
affects: ["05-34", "05-37", "05-43", "Phase 9"]

actuals:
  tokens: 12900
  tasks: 3
  commits: 5

commits: 5
plan_head_before: 1c5638f1beb189933af596708fb4ee398d9613b7
plan_head_after: 5613d52b6b16ffe2342ed318f2d2d30ef45331c0

tech-stack:
  added: []
  patterns:
    - "Both events of one tool call carry one event id; the ledger keeps them apart by their kind"
    - "An agent host's answer shape is chosen by the route's event, never by the verdict alone"

key-files:
  created:
    - scripts/diff-check-e2e.test.ts
    - src/hook-adapters/__fixtures__/claude-code/post-tool-use-bash.json
    - src/hook-adapters/__fixtures__/claude-code/stop.json
  modified:
    - src/hook-adapters/claude-code.ts
    - src/hook-adapters/claude-code-output.ts
    - src/hook-adapters/index.ts
    - src/hook-adapters/claude-code.test.ts
    - src/hook-adapters/__fixtures__/claude-code/pre-tool-use-unknown-tool.json
    - src/cli/init-hooks.ts
    - src/cli/init-hooks.test.ts

key-decisions:
  - "A command's two events get their id from the tool-use id under the one event name `Bash`; a command without a tool-use id is not read"
  - "Stop's shapes are a second schema, claudeStopOutputSchema, so the readers of claudeHookOutputSchema keep their type"
  - "An unknown claude-code event gets 200 with an empty body; another surface still gets 404"
  - "Files of others are also named under a block after a command, because the host says each file once"

requirements-completed: [GUIDE-06]

coverage:
  - id: D1
    description: "A break written by a shell command is told beside its result, a denied one as an escalation, and Stop holds once and then lets the session end, also after a restart"
    requirement: GUIDE-09
    verification:
      - kind: e2e
        ref: "scripts/diff-check-e2e.test.ts#the same change through a shell escalates"
        status: pass
      - kind: e2e
        ref: "scripts/diff-check-e2e.test.ts#Stop still holds after a restart"
        status: pass
    human_judgment: true
    rationale: "The tests post the documented payload shapes. No live Claude Code session was run, so what it does with an HTTP hook's PostToolUse and Stop answers is assumption A4."
  - id: D2
    description: "The agent's own let-through edits, Xcode's included, are not named as foreign, and a foreign change holds nobody"
    requirement: GUIDE-09
    verification:
      - kind: e2e
        ref: "scripts/diff-check-e2e.test.ts#the agent's own allowed edits are not foreign at Stop"
        status: pass
      - kind: e2e
        ref: "scripts/diff-check-e2e.test.ts#an allowed Xcode write is not foreign at Stop"
        status: pass
      - kind: e2e
        ref: "scripts/diff-check-e2e.test.ts#a break written after the last command does not hold at Stop"
        status: pass
    human_judgment: false
  - id: D3
    description: "The hook before a command never denies, and the command text is not passed on"
    requirement: GUIDE-06
    verification:
      - kind: unit
        ref: "src/hook-adapters/claude-code.test.ts#the hook before a command never denies"
        status: pass
      - kind: unit
        ref: "src/hook-adapters/claude-code.test.ts#the command text is not passed on"
        status: pass
    human_judgment: false
  - id: D4
    description: "init installs the new entries, replaces those of the version before and removes all of its own and none of others"
    requirement: GUIDE-05
    verification:
      - kind: unit
        ref: "src/cli/init-hooks.test.ts#every installed event is recognised on removal"
        status: pass
      - kind: unit
        ref: "src/cli/init-hooks.test.ts#entries of the version before are replaced"
        status: pass
    human_judgment: false

duration: "about 20 min"
completed: 2026-12-23
status: complete
---

# Phase 5 Plan 30: Claude Code hears about breaks after commands and at Stop Summary

**`init` now installs hooks before and after shell commands, at Stop and before Xcode's writes, and a break written through the shell reaches the agent beside the command's result and holds the session once.**

## Task commits

| Task | RED | GREEN |
| ---- | --- | ----- |
| 1. Events and answers for commands and Stop | c586821 | 1d0fa84 |
| 2. Install and remove the new hooks | a076953 | 186b0a9 |
| 3. The whole way around, over the hook port | 5613d52 | none needed |

## TDD Gate Compliance

- Tasks 1 and 2: `check tdd-red-evidence` gave `RED_EVIDENCE_OK`. Task 1's target, `the hook before a command never denies`, failed because no request reached the host (the RED commit holds a stub `claudeStopOutputSchema`). Task 2's target, `entries of the version before are replaced`, failed on the old entry list.
- Task 3 has no `feat` commit. Its test passed against the code of tasks 1 and 2 once its expectations on passing edits were corrected, so there was no RED. To show that it is sensitive, the agent put the command id back under the hook event's name: `the same change through a shell escalates`, `a shell write of a new break is redirected as written...` and `Stop still holds after a restart` failed. The change was then undone.

## Verification

- The three verify commands of the plan passed, each with typecheck and lint.
- `src/hook-adapters`, `src/cli`, `src/host`, `src/guide`, `src/bin`, `src/host-transport`, the boundary test and the hook, parity, rules, docs, SDK-content and rotation scripts: 1532 of 1532 passed.
- `schema:check` passed. `npm test` was not run. No test was unstable.

## What later plans must know

- **05-34 (Codex):** the events before and after one command must carry the same `id`, or the diff check finds no record and reports no break.
- **05-34:** the line `Not from this session:` is built by `elsewhereLine` in `claude-code.ts`, not by `block-text.ts`.
- **05-37 and later installers:** `ATLAS_HOOK_EVENTS` holds one item for each entry, and two of them are on `PreToolUse`. Removal recognises only the names in the list, so a route that is renamed must stay in the recognised set.
- **Docs are behind:** the hook table of `docs/reference/cli.md` ("Hooks for Claude Code", and "three entries" under "Removing") and the one of `docs/AGENT-INTEGRATION.md` still name the old entries. Plan 05-43 edits `cli.md`; no plan of the phase names `AGENT-INTEGRATION.md`.

## Deviations from Plan

**1. [Rule 3 - Blocking] A fixture outside the file list**
- `pre-tool-use-unknown-tool.json` named `Bash`, which Atlas now reads, so `host-hook-e2e.test.ts` and an adapter case would have failed. It names another tool now. **Commit:** c586821

**2. Passing edits are not answered with an empty body in the end-to-end test**
- The plan says every answer of the allowed edits is an empty success. A repository without TypeScript installed gets `Not checked: atlas/deprecated-api (typescript_facts_missing).` from the edit hook. The test accepts only such lines, with no decision; every command and Stop answer is checked to be empty.

**3. One must-have holds only from this version on**
- "An older Atlas host answers the new events with an empty success": a host built before this plan answers the three new routes with 404 and an empty body. Claude Code does not block on it, but counts it as a failed hook. From this version on, an unknown event gets 200.

**4. A correction in the end-to-end test goes through an edit hook**
- A plain write by the test after a command is, to Atlas, someone else's change and would be named at Stop.

No file of plans 05-29 or 05-31 was changed.

## Known limits

- Hooks are user-level. In any repository with uncommitted files that the session did not make, the first command or Stop names them once, also while Atlas only advises.
- A Stop right after a host restart waits at most one second for the grammars. If they are not loaded by then, open breaks count as unread and the session is not held. The end-to-end test loads them first.
- The record of a command is found by worktree. If the working directory in the payload after a command is in another worktree, nothing is held for that command. This was not tried with a live Claude Code.
- At the second Stop the person sees the escalation text as it is written for the agent ("Stop this change. Carry on with other work...").

## Threat surface

T-05-66 (the command text is dropped in the adapter), T-05-67 (timeouts of 2 s before a tool and 5 s after and at Stop, no `onFailure`) and T-05-68 (recognition by the loopback address with an Atlas path and the Atlas token shape, tested beside strangers' hooks) are mitigated. No new surface outside the threat model. No package was installed.

## Known Stubs

None.

## Next Phase Readiness

GUIDE-05 and GUIDE-09 are shared with plans that have no summary yet and stay open. GUIDE-06 was marked complete by the ready-ids gate.

## Self-Check: PASSED

- The three created files exist.
- c586821, 1d0fa84, a076953, 186b0a9 and 5613d52 are ancestors of HEAD.
