---
type: Decision
title: "Alpha verdict: bin"
status: draft
generated:
  by: gsd-atlas phase 4
  at: 2026-12-23T03:26:28Z
x-atlas-verdict:
  part: bin
  verdict: extend
  evidence:
    - "src/bin/gsd-atlas-host.ts: the entry point of the resident host. There is one host for each user and major version (04-07-SUMMARY.md)."
    - "src/bin/hook-command.ts: the command hooks for SessionStart and PreCompact. If one of them cannot do its work, it does not stop the agent (04-12-SUMMARY.md)."
    - "src/bin/host-exit.ts: one exit path that records how the host stopped (04-20-SUMMARY.md)."
    - "src/bin/compose.ts: MCP and the CLI connect through the socket (04-07-SUMMARY.md, 04-17-SUMMARY.md)."
  open_questions:
    - "Configuration warnings previously went to the log of the MCP client. At this time they do not, because Atlas discards the standard error of the host (04-07-SUMMARY.md)."
---

The composition root got the host entry point and the hook commands. The proposal is to extend it. This is a proposal for the Open GSD team to examine.
