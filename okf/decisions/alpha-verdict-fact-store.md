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
    - "src/fact-store/lease.ts: the selection of the host uses the SQLite lease of the store again. The only change is an optional name for the lock file (04-04-SUMMARY.md)."
    - "scripts/host-election.test.ts: Atlas selects one host for all the processes (04-04-SUMMARY.md)."
  open_questions:
    - "A host that opened a store as follower gets the lease only when it tries again. Thus, a build can give `lease_held` after the process that had the lease stopped (04-17-SUMMARY.md)."
---

The store did its work for the new host with almost no change. The proposal is to keep the store. This is a proposal for the Open GSD team to examine.
