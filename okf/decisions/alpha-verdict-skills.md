---
type: Decision
title: "Alpha verdict: skills"
status: draft
generated:
  by: gsd-atlas phase 4
  at: 2026-12-23T03:26:28Z
x-atlas-verdict:
  part: skills
  verdict: keep
  evidence:
    - "skills/gsd-atlas/SKILL.md: Phase 4 wrote this skill again for one sequence: `ask`, then obey the answer. It gives only the procedure, and no facts or rules (04-06-SUMMARY.md)."
    - "skills/gsd-atlas-module-author/SKILL.md: this skill stays for authors of language modules. It gives only the procedure (04-06-SUMMARY.md)."
    - "scripts/skills.test.ts: fails when a skill gives a fact or a rule (04-06-SUMMARY.md)."
  open_questions:
    - "PRD section 11 gives \"rewrite\" for the skills, and that word is not one of the four verdicts. That work is complete. Does the team want a different verdict than `keep`?"
    - "One test of the retired evaluation previously compared the skill in the package with its registered hash, but does not at this time (04-06-SUMMARY.md)."
---

The two skills stay as surfaces of Atlas. Phase 4 wrote them again to give only the procedure. The proposal is to keep them as they are at this time. This is a proposal for the Open GSD team to examine.
