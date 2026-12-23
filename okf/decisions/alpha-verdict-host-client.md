---
type: Decision
title: "Alpha verdict: host-client"
status: draft
generated:
  by: gsd-atlas phase 4
  at: 2026-12-23T03:26:28Z
x-atlas-verdict:
  part: host-client
  verdict: extend
  evidence:
    - "src/host-client/socket.ts: a socket client that elects or launches the resident host, retries after a restart and drains a host of another build (04-07-SUMMARY.md)."
    - "src/host-client/socket.ts: the CLI sends whatever opens a store through it (04-17-SUMMARY.md)."
    - "src/host-client/index.ts: init and the command hooks use it to load the user configuration and drain the host (04-13-SUMMARY.md)."
  open_questions:
    - "There is no in-process fallback for store commands: where no host can start, they answer host_unreachable (04-07-SUMMARY.md, 04-17-SUMMARY.md)."
    - "Two installs of different builds drain each other when their requests alternate. Should only a newer client drain (04-07-SUMMARY.md)?"
---

The client seam gained the socket transport it was written for. The proposal is to extend it. This is a proposal for the Open GSD team to review.
