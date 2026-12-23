---
type: Decision
title: "Alpha verdict: ci-gates"
status: draft
generated:
  by: gsd-atlas phase 4
  at: 2026-12-23T03:26:28Z
x-atlas-verdict:
  part: ci-gates
  verdict: retire
  evidence:
    - ".github/workflows/ci.yml: the gates job, nightly.yml, both pre-registration steps and six package scripts are gone (04-01-SUMMARY.md)."
    - "04-01-SUMMARY.md: the Open GSD team's reply, verbatim, was \"ok on the decision points.\", which takes the recommended picks: delete the retired scripts (A), keep both grammar checks (B) and treat the corpus tooling as A (C)."
    - "04-21-SUMMARY.md: 14 of the 27 listed files were deleted. The other 13 stay because kept code imports, starts or reads them: scripts/eval/verify-prereg.ts and prereg.ts, scripts/precise-gate.ts, scripts/freshness-gate.ts, scripts/corpus-fetch.ts and scripts/corpus.ts with their tests where they have one, corpora/corpora.json and corpora/README.md."
    - "04-21-SUMMARY.md: the last commit that holds the removed scripts is 88539ed505e55241e44456ffd2e97a1fe798b25a."
    - "scripts/hook-roundtrip.ts: the new hook measurement is a report and judges nothing, so it adds no gate (PRD section 13)."
  open_questions:
    - "Should the 13 kept files go too? That means changing the code and tests that use them (04-21-SUMMARY.md)."
    - "docs/how-to/run-the-measured-gates-locally.md still describes the removed npm scripts and the nightly job (04-01-SUMMARY.md, 04-21-SUMMARY.md)."
    - "The Install ripgrep step of the test job has no remaining user, as 04-21-SUMMARY.md records. Should it go?"
---

The registered evaluation no longer gates anything, and the scripts that nothing else used are deleted. The proposal is to retire the rest as well once the code that still uses it has been changed. This is a proposal for the Open GSD team to review.
