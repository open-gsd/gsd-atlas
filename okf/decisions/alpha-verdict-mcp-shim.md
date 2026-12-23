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
    - "src/mcp-shim/server.ts: the six intent tools and atlas_tell are generated from the Guide schema, beside the alpha tools (04-11-SUMMARY.md)."
    - "src/bin/gsd-atlas-mcp.ts: the shim now reaches the resident host and stays a thin stdio server (04-07-SUMMARY.md)."
    - "scripts/mcp-stdio.test.ts: the move to MCP SDK 2.6.0 needed no change to the shim, and the replies compared were byte-identical (04-15-SUMMARY.md)."
  open_questions:
    - "The alpha `code_*` tools stay registered as aliases for now. Each listed tool costs an agent context, so how long should they stay (04-RESEARCH.md, Open Question 1; 04-19-SUMMARY.md)?"
---

The shim kept its shape while its client and tool list changed. The proposal is to keep it. This is a proposal for the Open GSD team to review.
