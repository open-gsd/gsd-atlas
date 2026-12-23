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
    - "src/cli/profile.ts: new commands profile and profile confirm, which need a person at a terminal (04-18-SUMMARY.md)."
    - "src/cli/index.ts: new commands ask and tell, held to the same answers as MCP and the hook (04-11-SUMMARY.md)."
    - "src/bin/compose.ts: the CLI goes through the resident host, as the Open GSD team ruled (Q6 = through-host, 04-19-SUMMARY.md). Commands that open a store, other than health, fail when no host can start (04-17-SUMMARY.md)."
    - "src/cli/init-hooks.ts: init installs the skills and the Claude Code hooks, on a hook port picked at random for each user (04-13-SUMMARY.md)."
    - "src/cli/init-targets.ts: Xcode support is opt-in, registers the MCP server only and has not been tried in a real Xcode (04-14-SUMMARY.md)."
  open_questions:
    - "docs/reference/cli.md and docs/reference/alpha-limitations.md still say the command line runs the host in its own process (04-17-SUMMARY.md, 04-13-SUMMARY.md)."
    - "Ctrl-C on a build no longer stops it, because the host finishes it (04-17-SUMMARY.md)."
    - "Where does Claude Agent in Xcode read added MCP servers, skills and hooks (04-14-SUMMARY.md)?"
---

The CLI gained the person-only and Guide commands and now shares one host with the agents. The proposal is to extend it. This is a proposal for the Open GSD team to review.
