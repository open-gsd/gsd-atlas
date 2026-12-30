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
    - "src/host-client/socket.ts: a socket client that selects or starts the resident host and tries again after the host starts again. It also tells a host of a different build to complete its requests and stop (04-07-SUMMARY.md)."
    - "src/host-client/socket.ts: the CLI sends each operation that opens a store through this client (04-17-SUMMARY.md)."
    - "src/host-client/index.ts: `init` and the command hooks use it to load the user configuration and to stop the host after its requests are complete (04-13-SUMMARY.md)."
  open_questions:
    - "Store commands have no alternative method in their own process. When no host can start, they give `host_unreachable` (04-07-SUMMARY.md, 04-17-SUMMARY.md)."
    - "The requests of two installations of different builds can come one after the other. Then each one tells the host of the other to complete its requests and stop. Is it better to let only a newer client do this (04-07-SUMMARY.md)?"
---

The client seam got the socket transport. Atlas made the seam for this transport. The proposal is to extend the seam. This is a proposal for the Open GSD team to examine.
