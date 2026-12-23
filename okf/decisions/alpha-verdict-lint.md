---
type: Decision
title: "Alpha verdict: lint"
status: draft
generated:
  by: gsd-atlas phase 4
  at: 2026-12-23T03:26:28Z
x-atlas-verdict:
  part: lint
  verdict: extend
  evidence:
    - "eslint.config.js: import walls for guide, host-transport, hook-adapters and rulebook, with hook-adapters an adapter and guide a SQLite owner (04-02-SUMMARY.md)."
    - "src/lint/boundaries.test.ts: each new wall has a case that fails without it (04-02-SUMMARY.md)."
  open_questions:
    - "Should the `policy` entry of MODULES be retired? No src/policy/ exists, and docs/adr/12-query-and-policy.md has an amendment proposing that the Guide supersede it."
    - "Should the `sdk` entry of MODULES be retired? No src/sdk/ exists yet."
---

The module boundaries now cover the new modules. The proposal is to extend them. This is a proposal for the Open GSD team to review.
