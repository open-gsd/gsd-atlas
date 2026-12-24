---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "34"
subsystem: api
tags: [hook-adapters, codex, hook-command, diff-check, stop-hook]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "05-15 parsePatch; 05-19 renderBlock and the command hooks; 05-27 the diff check keyed by the event id; 05-30 the command and Stop events of the Claude Code adapter"
provides:
  - "toCodexEvent, codexOutput, CODEX_SURFACE, CODEX_BLOCK_MAX_CHARS and codexHookOutputSchema in src/hook-adapters"
  - "src/hook-adapters/common.ts: the event ids, command and session events and message lines that both adapters share"
  - "gsd-atlas hook codex <pre-tool-use | post-tool-use | stop | session-start | pre-compact>"
  - "scripts/codex-hook-e2e.test.ts: the hook command as a process against a resident host"
affects: ["05-37", "05-43", "Phase 9"]

actuals:
  tokens: 21187
  tasks: 3
  commits: 7

commits: 7
plan_head_before: f03ef0c33075a43b704ac1444b4a9fb6788f21ab
plan_head_after: 4c5fc8f324a84654c925beb0311f28e368e88639

tech-stack:
  added: []
  patterns:
    - "An adapter reads its host's payloads and wraps what common.ts says; it writes no message of its own"
    - "A shell call is read as a patch only when it does nothing but apply that exact text"

key-files:
  created:
    - src/hook-adapters/codex.ts
    - src/hook-adapters/codex-output.ts
    - src/hook-adapters/common.ts
    - src/hook-adapters/codex.test.ts
    - src/hook-adapters/__fixtures__/codex/pre-tool-use-apply-patch.json
    - src/hook-adapters/__fixtures__/codex/post-tool-use-bash.json
    - src/hook-adapters/__fixtures__/codex/stop.json
    - scripts/codex-hook-e2e.test.ts
  modified:
    - src/hook-adapters/claude-code.ts
    - src/hook-adapters/index.ts
    - src/bin/hook-command.ts
    - src/bin/hook-command.test.ts

key-decisions:
  - "What both adapters share moved to src/hook-adapters/common.ts, so block texts, the lines about other files and the unreachable text exist once"
  - "A heredoc with an unquoted delimiter and `$`, a backtick or a backslash in its body is a command, not a patch: the shell changes that text before it is applied"
  - "Before compaction the context is shown to the person, since Codex takes no context there"
  - "A Codex hook reads up to 8 MiB of standard input, because the payload after a command holds its whole output"

requirements-completed: []

coverage:
  - id: D1
    description: "The same change through a Codex patch is denied with the same reason as a Claude Code write, and a corrected patch passes"
    requirement: INTG-01
    verification:
      - kind: e2e
        ref: "scripts/codex-hook-e2e.test.ts#the same change gets the same verdict in both agent hosts"
        status: pass
      - kind: e2e
        ref: "scripts/codex-hook-e2e.test.ts#a patch in a shell command is denied before it runs"
        status: pass
    human_judgment: true
    rationale: "The payloads follow the public hook schemas, which do not say what tool_input holds. No live Codex session was run (assumption A3)."
  - id: D2
    description: "A break written by a command is told beside its result, Stop holds once, and neither an allowed patch nor another's change holds a session"
    requirement: INTG-01
    verification:
      - kind: e2e
        ref: "scripts/codex-hook-e2e.test.ts#the denied change written by a command escalates, and Stop holds once"
        status: pass
      - kind: e2e
        ref: "scripts/codex-hook-e2e.test.ts#an allowed patch is not foreign at Stop"
        status: pass
      - kind: e2e
        ref: "scripts/codex-hook-e2e.test.ts#an allowed patch run through the shell is not foreign after it or at Stop"
        status: pass
      - kind: e2e
        ref: "scripts/codex-hook-e2e.test.ts#a foreign change does not hold a Codex session at Stop"
        status: pass
    human_judgment: false
  - id: D3
    description: "A patch over several files is one event, and twenty breaks stay under Codex's size per message with the number left"
    requirement: GUIDE-05
    verification:
      - kind: unit
        ref: "src/hook-adapters/codex.test.ts#a patch over three files is one event"
        status: pass
      - kind: unit
        ref: "src/hook-adapters/codex.test.ts#the text for twenty breaks stays under the limit and says how many are left"
        status: pass
    human_judgment: false
  - id: D4
    description: "A Codex hook that times out, cannot read its payload or finds no host exits 0 without a decision"
    requirement: INTG-01
    verification:
      - kind: unit
        ref: "src/bin/hook-command.test.ts#an unreachable host lets Codex go on"
        status: pass
      - kind: unit
        ref: "src/bin/hook-command.test.ts#a host that never answers gives Codex no decision at the bound"
        status: pass
      - kind: unit
        ref: "src/bin/hook-command.test.ts#an unreadable payload and an unknown Codex word ask nothing and print nothing"
        status: pass
    human_judgment: true
    rationale: "The plan marks this prohibition for judgment. What Codex does with a hook that crashes before the command's own code runs was not tried."

duration: "about 20 min"
completed: 2026-12-23
status: complete
---

# Phase 5 Plan 34: Codex gets the same block, diff check and Stop Summary

**`gsd-atlas hook codex` judges a Codex patch before it is applied with the same reason text Claude Code gets, checks what a shell command wrote, and holds a session once at Stop.**

## Task commits

| Task | RED | GREEN |
| ---- | --- | ----- |
| 1. The Codex adapter | 3111e1c | 62f23e7 |
| 2. `gsd-atlas hook codex` | 05d7e0f | afcc450 |
| 3. A Codex patch end to end | fb81c58 | none needed |

After the tasks: e4dadc5 (fix, the expanding heredoc) and 4c5fc8f (one more end-to-end case).

## TDD Gate Compliance

- Tasks 1 and 2: `check tdd-red-evidence` gave `RED_EVIDENCE_OK`. Task 1's target, `a patch over three files is one event`, failed because the stub adapter gave no event. Task 2's target, `a Codex patch is denied on standard output`, failed because the words were unknown.
- Task 3 has no `feat` commit. Its tests passed on first run against tasks 1 and 2, so there was no RED. To show that it is sensitive, the agent gave the two events of a command different ids: `the denied change written by a command escalates, and Stop holds once` failed (the break was only named as not from the session). The change was then undone.
- The heredoc fix: its test failed before the change (`edit` where `command` is right). Test and fix are one commit.

## Verification

- The three verify commands of the plan passed, each with typecheck and lint.
- `src/hook-adapters`, the hook command and CLI entry tests, the boundary test and the Codex end-to-end test: 272 of 272 passed. `scripts/docs-reference.test.ts`: 29 of 29.
- `scripts/hook-command-e2e.test.ts`, `diff-check-e2e`, `verdict-parity` and `protected-files-e2e` passed against the changed Claude Code adapter.
- After the last end-to-end case: 7 of 7 and typecheck passed.
- `schema:check` passed. `npm test` was not run.

## Not tried in a live Codex session (assumption A3)

The public hook schemas fix the field names of a payload and the shapes of an answer. They do not prove these, which the adapter assumes:

- `tool_input.command` holds the patch text of `apply_patch` and the command line of `Bash`.
- The tool names are reported as `apply_patch` (or `Edit`, `Write`) and `Bash`.
- How a patch run through the shell is reported. The adapter reads `apply_patch` or `applypatch` with a heredoc, after at most one `cd <folder> &&`.
- `PostToolUse` also fires for a command that fails. If it does not, what such a command wrote is named at Stop as not from the session and holds nobody.
- `SessionStart` fires after a compaction. The context before a compaction goes only to the person.
- What Codex does with each answer.

`tool_target_is_remote`, an optional field, is not read.

## What later plans must know

- **05-37 (installer):** match `PostToolUse` on `Bash` only. An `apply_patch` sent there gives no event and writes a `hook_payload_unreadable` warning on stderr. Codex hooks have no `PostToolUseFailure` event.
- **05-37:** each hook's time limit must be above `HOOK_COMMAND_TIMEOUT_MS` (3 s) plus the start of Node, so that the command ends by itself.
- **05-37:** the command words are `hook codex pre-tool-use`, `post-tool-use`, `stop`, `session-start` and `pre-compact`.
- **Docs:** the `gsd-atlas hook` section of `docs/reference/cli.md` does not name `hook codex` yet. Plan 05-43 edits that page.

## Deviations from Plan

**1. [Rule 3 - Blocking] Two files outside the file list**
- `src/hook-adapters/common.ts` (new) and `src/hook-adapters/claude-code.ts`. The plan allows a shared module for the event ids; the message lines moved too, because the Claude Code adapter held them and the plan forbids a second copy. The Claude Code adapter's behaviour is unchanged and its tests pass. **Commit:** 62f23e7

**2. [Rule 1 - Bug] A heredoc that the shell expands was judged as written**
- Under `<<EOF`, a `$(...)` in the body runs, and the applied patch differs from the text. Such a call was an edit event with no record of the command. It is a command now. **Commit:** e4dadc5

**3. [Rule 2 - Missing critical] Long command output**
- With the 1 MiB limit of the other command hooks, a command with a long output would have gone unchecked. The Codex hooks read up to 8 MiB. **Commit:** afcc450

**4. One test line changed during GREEN**
- A type error in a `codex.test.ts` literal (a read-only array) was fixed by typing the value. No assertion changed. **Commit:** 62f23e7

## Known limits

- A patch that `parsePatch` refuses (two sections for one file, or over 1 MiB) is not judged before the edit. By the diff check's rules its files are then named at Stop as not from the session, and hold nobody. Commit and CI judge them. This case was not tested end to end.
- A payload over 8 MiB is not read, so that command is not checked afterwards.
- Every hook is its own process with a 3 s bound. When no host runs, starting one may take longer, and that call goes through unchecked with an outage recorded.
- Paths of a patch are normalised as text before the host confines them. A `..` after a symbolic link can name another file than the one the system would open.

## Threat surface

T-05-76 (one bound over reading and asking, exit 0 afterwards) and T-05-77 (a heredoc patch is read as a patch, anything else is judged after the command) are mitigated. T-05-SC: no package was installed. No new surface outside the threat model.

## Known Stubs

None.

## Next Phase Readiness

INTG-01 and GUIDE-05 are shared with plans that have no summary yet; the ready-ids gate reports both as blocked, so neither is marked.

## Self-Check: PASSED

- The eight created files exist.
- 3111e1c, 62f23e7, 05d7e0f, afcc450, fb81c58, e4dadc5 and 4c5fc8f are ancestors of HEAD.
