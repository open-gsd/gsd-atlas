---
type: Decision
title: "Alpha verdict: query"
status: draft
generated:
  by: gsd-atlas phase 4
  at: 2026-12-23T03:26:28Z
x-atlas-verdict:
  part: query
  verdict: keep
  evidence:
    - "src/host/guide.ts: ask how and ask impact are answered by the existing code_context and code_impact queries, wrapped by the Guide (04-10-SUMMARY.md)."
    - "src/query/status.ts: status carries a new guide part; the envelope, citations, budget and cursor are unchanged in kind (04-20-SUMMARY.md)."
    - "scripts/verdict-parity.test.ts: hook, MCP and CLI give one answer (04-11-SUMMARY.md)."
  open_questions:
    - "Should the `atlas_status` field `policy`, which always reads off, be retired (src/query/types.ts)?"
    - "Should the envelope code move into src/guide/ (04-RESEARCH.md, section on alpha verdicts)?"
    - "The CLI and MCP answers can differ in the reconciling marker on a busy machine (04-01-SUMMARY.md)."
---

The query module answered for the Guide without a change of shape. The proposal is to keep it. This is a proposal for the Open GSD team to review.
