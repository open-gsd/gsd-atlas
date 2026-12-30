---
type: Decision
title: "Alpha verdict: cli"
status: draft
generated:
  by: gsd-atlas phase 4
  at: 2026-12-23T03:26:28Z
x-atlas-verdict:
  part: cli
  verdict: extend
  evidence:
    - "src/cli/profile.ts: new commands `profile` and `profile confirm`. A person at a terminal is necessary for them (04-18-SUMMARY.md)."
    - "src/cli/index.ts: new commands `ask` and `tell`. They must give the same answers as MCP and the hook (04-11-SUMMARY.md)."
    - "src/bin/compose.ts: the CLI goes through the resident host. This is a decision of the Open GSD team (Q6 = through-host, 04-19-SUMMARY.md). When no host can start, the commands that open a store fail, but not `health` (04-17-SUMMARY.md)."
    - "src/cli/init-hooks.ts: `init` installs the skills and the Claude Code hooks. The hooks use a port that Atlas selects at random for each user (04-13-SUMMARY.md)."
    - "src/cli/init-targets.ts: Xcode is an opt-in target. For this target, `init` registers only the MCP server (04-14-SUMMARY.md). On 2026-12-23, Claude Agent in a real Xcode showed the Atlas tools in a list (04-UAT.md, test 4)."
  open_questions:
    - "Ctrl-C during a build previously stopped it. At this time it does not, because the host completes the build (04-17-SUMMARY.md)."
    - "Where does Claude Agent in Xcode read skills and hooks (04-14-SUMMARY.md)?"
---

The CLI got the commands that only a person can use, and the Guide commands. It uses the same host as the agents at this time. The proposal is to extend the CLI. This is a proposal for the Open GSD team to examine.
