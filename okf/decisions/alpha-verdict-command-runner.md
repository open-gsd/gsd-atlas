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
    - "src/command-runner/builtins.ts: one exact command shape that starts the resident host as a `detached` process (04-22-SUMMARY.md)."
    - "src/command-runner/real.ts: the started host does not get those variables of its parent process that load code (04-22-SUMMARY.md)."
  open_questions:
    - "The host launcher has no off switch, but other built-ins have one (docs/adr/4-command-runner.md amendment, 04-22-SUMMARY.md)."
    - "A general start for processes that operate for a long time is work for Phase 6 (04-19-SUMMARY.md)."
---

The one part of the code that starts a process got one launcher for only one command. The approval model of this part did not change. The proposal is to extend this part. This is a proposal for the Open GSD team to examine.
