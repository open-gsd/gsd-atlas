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
    - "src/host/host.ts: each request has its own `origin` at this time. Thus, one host does work for the CLI, MCP and hooks, and lets each do different operations (04-17-SUMMARY.md)."
    - "src/host/guide.ts: the host gives the answers for `ask`, `tell` and the profile request types. It also gives the answers on the route of the Claude Code hook (04-10-SUMMARY.md)."
    - "src/tenant/create.ts: the phase also changed src/tenant/. The changes are for the freshness check of the Guide, the command gate of each `maintain` request and the status port (04-10-SUMMARY.md, 04-17-SUMMARY.md, 04-20-SUMMARY.md). PRD section 11 puts tenant and host together."
    - "src/host/types.ts: `status` shows the profile, the host process and the outages at this time (04-20-SUMMARY.md)."
    - "The Open GSD team got a question about a repository with no index. The question was: is it sufficient that `status` shows no profile, host or outage lines there? The team gave the answer 'Fix now'. Since commit 6f4a63a, `status` and `atlas_status` continue to give `not_indexed`. With that error, they also give the profile, the host and the outages (scripts/host-outage-e2e.test.ts has the case)."
    - "This question has an answer for only a part of it: an outage shows only after a new host starts. The decision of the Open GSD team in D-20 (04-CONTEXT.md) has two points. `status` must show the outages that wait in the log. The last outage that Atlas told a session about must stay after the host starts again. Plan 04-24 makes these two (04-24-SUMMARY.md)."
    - "This question also has an answer (04-20-SUMMARY.md, 04-24-SUMMARY.md). The question was: is it sufficient that Atlas does not tell a person or an agent about an outage until a process starts a host? On 2026-12-23, the Open GSD team gave the answer that this is sufficient for the alpha (04-UAT.md, test 6)."
  open_questions:
    - "The host reads the environment and the configuration of the process that started it, one time only. A subsequent client with other values uses the same host (04-17-SUMMARY.md)."
---

The host became the primary part of one resident process for each user, and all surfaces ask that process. The proposal is to extend the host and not to replace it. The same proposal includes the small new parts in tenant. This is a proposal for the Open GSD team to examine.
