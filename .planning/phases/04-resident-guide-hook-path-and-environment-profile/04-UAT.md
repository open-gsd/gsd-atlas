---
status: testing
phase: 04-resident-guide-hook-path-and-environment-profile
source: [04-VERIFICATION.md]
started: 2026-12-23T14:55:20Z
updated: 2026-12-23T15:32:43Z
---

## Current Test

number: 1
name: In a temporary home, run `gsd-atlas init`, start a Claude Code session on a gsd-core checkout, read the SessionStart context, edit a file, kill the resident host process (find its pid in the process list; `guide.host.pid` in `gsd-atlas status --json` comes with plan 04-20, a later wave), and edit again. (The next session's outage note is checked live in plan 04-20.)
expected: |
  The session shows "advising only"; both edits proceed (fail open); `~/.claude/settings.json` holds Atlas's three entries beside the person's own.
awaiting: user response

## Tests

### 1. In a temporary home, run `gsd-atlas init`, start a Claude Code session on a gsd-core checkout, read the SessionStart context, edit a file, kill the resident host process (find its pid in the process list; `guide.host.pid` in `gsd-atlas status --json` comes with plan 04-20, a later wave), and edit again. (The next session's outage note is checked live in plan 04-20.)
expected: The session shows "advising only"; both edits proceed (fail open); `~/.claude/settings.json` holds Atlas's three entries beside the person's own.
why_human: No real Claude Code session has run against this code. Unproven without it: that Claude Code itself lets the edit go on when the http hook is refused, and that it reads the entries init writes. The same session as the next item covers this.
result: [pending]

### 2. In a temporary home, run `gsd-atlas init`, start a Claude Code session on a gsd-core checkout, read the SessionStart context, edit a file, kill the resident host process (its pid is `guide.host.pid` in `gsd-atlas status --json`), edit again, then start a new session.
expected: The first session shows "advising only"; both edits proceed; the new session's context says Atlas was unreachable (reason `host_died`); `gsd-atlas status` shows the outage.
why_human: Real agent behaviour. In the same session, also check that Claude Code loads every atlas_* tool, atlas_tell included, without an API error, that PreCompact text reaches the compaction, and that the MCP server it starts is the one holding the host (D-21; proven here only with a stand-in MCP client).
result: [pending]

### 3. On a gsd-core checkout, a person runs `gsd-atlas profile`, then `gsd-atlas profile confirm`, and reviews the written profile concept and its git diff.
expected: The proposal shows evidence for every field and the @types/node conflict; the written concept names platforms, deployment targets, language levels and rule packs, has a human verification with the id typed, and shows as one new file in `git status`.
why_human: Nobody has run Atlas on a real gsd-core checkout. Unproven without it: the phase goal's and criterion 1's "on gsd-core".
result: [pending]

### 4. On the same Mac, run `gsd-atlas init`, restart Xcode, open a project, and ask Claude Agent in Xcode which tools it has.
expected: The `atlas_*` tools are listed; Xcode's other agent settings are unchanged.
why_human: Needs Xcode. A plain init does not write Xcode's file, so run `gsd-atlas init --agent xcode-claude`. Unproven without it: that Xcode reads the file Atlas writes; the layout comes from published documentation only.
result: [pending]

### 5. Start a real Codex session after `gsd-atlas init` and ask which tools and skills it has.
expected: The atlas_* tools and the two Atlas skills are listed.
why_human: No real Codex session has run. Unproven without it: that Codex reads the config.toml entry and the skill folders init writes.
result: [pending]

### 6. The Open GSD team reads the thirteen draft verdict records in okf/decisions/.
expected: Each verdict and its evidence is one the team accepts as a proposal or marks for change; none is treated as decided.
why_human: A team judgment. The host record still asks whether it is enough that nobody is told of an outage until something starts a host.
result: [pending]

### 7. On a Mac where Homebrew installed Node, run `gsd-atlas init --dry-run`, then `gsd-atlas init` in a temporary home that has an empty `.claude` folder and a `.claude.json` holding `{}`, and read the `command` and the `args` it wrote. Then, after a real Node upgrade, check that the MCP server and both command hooks still start.
expected: The command is the link in Homebrew's `bin` folder. Neither it nor the path in `args` names a Node version when gsd-atlas is installed globally or run from a clone.
why_human: The init half was reproduced by this verification (the command is /opt/homebrew/bin/node, run from a clone). The upgrade has not been run, so D-26's survival of an upgrade is shown only with made-up links in tests.
result: [pending]

### 8. unverified-prohibition: resolve the 15 prohibitions of plans 04-24 to 04-29, all still `status: unresolved` in their frontmatter, using the table under Prohibitions.
expected: Each is marked resolved or raised as a finding.
why_human: Judgment-tier items (no verification tier declared). The verdicts in the table are an agent's and are not authoritative. One needs attention: init now refuses a link in any git repository, but keeps one exception (/opt/homebrew on macOS), and the fallback to the running Node's own path is not checked.
result: [pending]

## Summary

total: 8
passed: 0
issues: 0
pending: 8
skipped: 0
blocked: 0

## Gaps
