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
    - "src/project-model/package-facts.ts: reads `engines`, .nvmrc and the declared and installed typescript and @types/node as data, with `evidence` (04-23-SUMMARY.md)."
    - "src/project-model/tsconfig.ts: also reads the `target` and `lib` values that a configuration file and its `extends` chain give (04-23-SUMMARY.md)."
    - "src/rulebook/profile/propose.ts: Atlas makes the proposal for the environment profile from these facts (04-03-SUMMARY.md)."
  open_questions:
    - "An installed package that Atlas cannot read gets the same result as one that is a link to a location out of the repository. Is it better if a surface shows the note with the `state` (04-03-SUMMARY.md)?"
---

The reader that does not use the compiler got the inputs of the TypeScript profile. The proposal, for the Open GSD team to examine, is to extend the reader.
