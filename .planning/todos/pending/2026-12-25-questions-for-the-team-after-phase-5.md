---
created: 2026-12-25T20:40:54.000Z
title: Questions for the team after Phase 5
area: rulebook
severity: minor
files:
  - docs/adr/README.md
  - src/rulebook/judge.ts
  - .planning/spikes/round2/results
  - .planning/spikes/round3/results
---

None of these holds Phase 5 open. Each needs a decision before code or text changes.

- **Apple rule in a Node project.** `rules` lists `atlas/required-reason-api` in a project that only has Node code. List it only where it can apply?
- **An approval in the shared rule folder** also opens built-in rules, not only shared ones. Keep it?
- **`import.meta.resolve`** is a release candidate in Node and is blocked as experimental. Exception, or another rule for release candidates?
- **Globals on old ranges.** With only `^20` or `^22`, Node calls `crypto`, and on `^20` also `fetch`, experimental, so new uses are blocked there.
- **An API that Node removed before the lowest version of the range** gets no finding, for example `crypto.createCipher` on `>=22.0.0`. A plan of its own?
- **A typed id is no proof of a person.** The approval hash finds changes but is not a signature. D-26 says so. Is that enough once several people approve?
- **D-51 calls itself "the one exception".** Since then a second difference between the surfaces exists (an ask about the working tree asks for no approval). Amend the record?
- **FOUND-06** says the catalog lies "behind the fact-level interface", but it has an interface of its own. Change the wording or the code?
- **Symbol names of an Apple SDK** are in the results of spikes 2 and 3. Do they fall under the rule against vendor SDK content?
