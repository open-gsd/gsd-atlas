---
type: Decision
title: "Alpha verdict: project-model"
status: draft
generated:
  by: gsd-atlas phase 4
  at: 2026-12-23T03:26:28Z
x-atlas-verdict:
  part: project-model
  verdict: extend
  evidence:
    - "src/project-model/package-facts.ts: reads engines, .nvmrc and the declared and installed typescript and @types/node as data, with evidence (04-23-SUMMARY.md)."
    - "src/project-model/tsconfig.ts: also reads the effective target and lib (04-23-SUMMARY.md)."
    - "src/rulebook/profile/propose.ts: the environment profile is proposed from these facts (04-03-SUMMARY.md)."
  open_questions:
    - "An installed package that cannot be read and one linked out of the repository read the same way. Should a surface show the note beside the state (04-03-SUMMARY.md)?"
---

The compiler-free reader gained the inputs of the TypeScript profile. The proposal is to extend it. This is a proposal for the Open GSD team to review.
