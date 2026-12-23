---
type: Decision
title: "Alpha verdict: fact-store"
status: draft
generated:
  by: gsd-atlas phase 4
  at: 2026-12-23T03:26:28Z
x-atlas-verdict:
  part: fact-store
  verdict: keep
  evidence:
    - "src/fact-store/lease.ts: the host election reuses the store's SQLite lease; the only change is an optional lock file name (04-04-SUMMARY.md)."
    - "scripts/host-election.test.ts: one host is elected across processes (04-04-SUMMARY.md)."
  open_questions:
    - "A host that opened a store as follower takes the lease only on its next retry, so a build can answer lease_held after the holder has ended (04-17-SUMMARY.md)."
---

The store served the new host with almost no change. The proposal is to keep it. This is a proposal for the Open GSD team to review.
