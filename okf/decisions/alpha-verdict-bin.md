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
    - "src/bin/gsd-atlas-host.ts: the entry of the resident host, one per user and major version (04-07-SUMMARY.md)."
    - "src/bin/hook-command.ts: the SessionStart and PreCompact command hooks, which fail open (04-12-SUMMARY.md)."
    - "src/bin/host-exit.ts: one exit path that records how the host ended (04-20-SUMMARY.md)."
    - "src/bin/compose.ts: MCP and the CLI connect over the socket (04-07-SUMMARY.md, 04-17-SUMMARY.md)."
  open_questions:
    - "The host's standard error is discarded, so configuration warnings no longer reach the MCP client's log (04-07-SUMMARY.md)."
---

The composition root gained the host entry and the hook commands. The proposal is to extend it. This is a proposal for the Open GSD team to review.
