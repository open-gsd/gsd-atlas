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
    - ".github/workflows/ci.yml: Phase 4 removed the `gates` job, nightly.yml, the two pre-registration steps and six package scripts (04-01-SUMMARY.md)."
    - "04-01-SUMMARY.md: the answer of the Open GSD team selects the recommended alternatives. These are: remove the retired scripts (A), keep the two grammar checks (B) and use the decision of (A) also for the corpus tooling (C). Word for word, the answer was \"ok on the decision points.\""
    - "04-21-SUMMARY.md: Phase 4 removed 14 of the 27 files in the list. The other 13 stay, because code that stays imports, starts or reads them. They are corpora/corpora.json, corpora/README.md and the scripts scripts/eval/verify-prereg.ts and prereg.ts, scripts/precise-gate.ts, scripts/freshness-gate.ts, scripts/corpus-fetch.ts and scripts/corpus.ts. They also include the tests of those scripts that have one."
    - "04-21-SUMMARY.md: the last commit that contains the removed scripts is 88539ed505e55241e44456ffd2e97a1fe798b25a."
    - "scripts/hook-roundtrip.ts: the new hook measurement is a report. It gives no pass or fail result, thus it adds no gate (PRD section 13)."
  open_questions:
    - "Is it better to also remove the 13 files that stay? Then the code and the tests that use them must change (04-21-SUMMARY.md)."
    - "04-21-SUMMARY.md records that no part uses the `Install ripgrep` step of the test job at this time. Is it better to remove this step?"
---

The registered evaluation previously was a gate, but at this time it is not a gate. Phase 4 removed the scripts that no other part used. The proposal is to retire the remaining parts also, after a change to the code that continues to use them. This is a proposal for the Open GSD team to examine.
