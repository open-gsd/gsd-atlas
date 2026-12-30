---
type: Decision
title: "Alpha verdict: mcp-shim"
status: draft
generated:
  by: gsd-atlas phase 4
  at: 2026-12-23T03:26:28Z
x-atlas-verdict:
  part: mcp-shim
  verdict: keep
  evidence:
    - "src/mcp-shim/server.ts: Atlas makes the six intent tools and `atlas_tell` from the Guide schema. The alpha tools are also there (04-11-SUMMARY.md)."
    - "src/bin/gsd-atlas-mcp.ts: the shim connects to the resident host at this time and continues to be a small `stdio` server (04-07-SUMMARY.md)."
    - "scripts/mcp-stdio.test.ts: the change to MCP SDK 2.6.0 did not make a change to the shim necessary. The compared answers were the same, byte for byte (04-15-SUMMARY.md)."
  open_questions:
    - "At this time, the alpha `code_*` tools stay registered as aliases. Each tool in the list uses part of the context of an agent. Thus, how long is it best to keep them (04-RESEARCH.md, Open Question 1, and 04-19-SUMMARY.md)?"
---

The shim kept its structure while its client and tool list changed. The proposal is to keep the shim. This is a proposal for the Open GSD team to examine.
