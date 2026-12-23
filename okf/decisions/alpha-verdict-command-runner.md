---
type: Decision
title: "Alpha verdict: command-runner"
status: draft
generated:
  by: gsd-atlas phase 4
  at: 2026-12-23T03:26:28Z
x-atlas-verdict:
  part: command-runner
  verdict: extend
  evidence:
    - "src/command-runner/builtins.ts: one exact shape that starts the resident host detached (04-22-SUMMARY.md)."
    - "src/command-runner/real.ts: the launched host does not inherit variables that load code (04-22-SUMMARY.md)."
  open_questions:
    - "The host launcher has no off switch, unlike other built-ins (docs/adr/4-command-runner.md amendment, 04-22-SUMMARY.md)."
    - "The general start of a long-running process is left to Phase 6 (04-19-SUMMARY.md)."
---

The one place that starts a process gained one narrow launcher and kept its approval model. The proposal is to extend it. This is a proposal for the Open GSD team to review.
