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
    - "src/host/guide.ts: the queries `code_context` and `code_impact`, which are not new, give the answers for `ask how` and `ask impact`. The Guide puts its wrapper around them (04-10-SUMMARY.md)."
    - "src/query/status.ts: `status` has a new `guide` part. The envelope, citations, budget and cursor did not change in type (04-20-SUMMARY.md)."
    - "scripts/verdict-parity.test.ts: hook, MCP and CLI give one answer (04-11-SUMMARY.md)."
  open_questions:
    - "Is it better to remove the `atlas_status` field `policy`, which always shows `off` (src/query/types.ts)?"
    - "Is it better to move the envelope code into src/guide/ (04-RESEARCH.md, section on alpha verdicts)?"
    - "When the computer has much work, the CLI and MCP answers can be different in the `reconciling` marker (04-01-SUMMARY.md)."
---

The query module gave answers for the Guide, and its structure did not change. The proposal is to keep the module. This is a proposal for the Open GSD team to examine.
