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
    - "eslint.config.js: import-boundary checks for guide, host-transport, hook-adapters and rulebook. Of these, hook-adapters is an adapter and guide is a SQLite owner (04-02-SUMMARY.md)."
    - "src/lint/boundaries.test.ts: each new boundary has a test case that fails when the boundary is not there (04-02-SUMMARY.md)."
  open_questions:
    - "Is it better to remove the `policy` entry of MODULES? There is no src/policy/ folder. docs/adr/12-query-and-policy.md has an amendment with the proposal that the Guide replaces it."
    - "Is it better to remove the `sdk` entry of MODULES? There is no src/sdk/ folder at this time."
---

The module boundaries are applicable to the new modules at this time. The proposal is to extend the boundaries. This is a proposal for the Open GSD team to examine.
