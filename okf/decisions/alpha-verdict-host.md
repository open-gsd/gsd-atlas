---
type: Decision
title: "Alpha verdict: host"
status: draft
generated:
  by: gsd-atlas phase 4
  at: 2026-12-23T03:26:28Z
x-atlas-verdict:
  part: host
  verdict: extend
  evidence:
    - "src/host/host.ts: each request now carries its own origin, so one host serves the CLI, MCP and hooks with different powers (04-17-SUMMARY.md)."
    - "src/host/guide.ts: the host answers ask, tell and the profile kinds, and serves the Claude Code hook route (04-10-SUMMARY.md)."
    - "src/tenant/create.ts: src/tenant/ was touched too, for the freshness check of the Guide, the command gate of each maintain request and the status port (04-10-SUMMARY.md, 04-17-SUMMARY.md, 04-20-SUMMARY.md). PRD section 11 lists it with host."
    - "src/host/types.ts: status now reports the profile, the host process and the outages (04-20-SUMMARY.md)."
  open_questions:
    - "The host reads the environment and configuration of whoever launched it, once. A later client with other values shares it (04-17-SUMMARY.md)."
    - "On a repository with no index, `status` answers not_indexed and shows no profile, host or outage lines. Is that enough (04-20-SUMMARY.md)?"
    - "An outage shows only after a new host has started (04-20-SUMMARY.md)."
---

The host became the core of one resident process per user that every surface asks. The proposal is to extend it rather than replace it, and the same proposal covers the small additions to tenant. This is a proposal for the Open GSD team to review.
