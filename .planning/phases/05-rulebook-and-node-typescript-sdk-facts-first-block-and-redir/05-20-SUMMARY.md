---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: 20
subsystem: rulebook
tags: [node, rules, judge, sdk-facts, stability, engines]

requires:
  - phase: 05-07
    provides: availabilityOver, effectiveRange and linesIn
  - phase: 05-10
    provides: stabilityAcross over the documents of several Node lines
  - phase: 05-11
    provides: the fact store catalog with symbolAcross and the node-releases record
  - phase: 05-17
    provides: availability guards and guardedRange
  - phase: 05-19
    provides: the whole-file change the host hands to the judge
provides:
  - "Three decided Node rule families (availability, experimental, deprecated) and the listed required-reason family"
  - "A judge that counts uses by rule and key over every file of a call, so only new and proven uses block"
  - "factsFrom and keptFacts in the host: every Node line in the catalog, read once per range until the catalog changes"
  - "Judgement against the declared engines range at or above the confirmed floor"
affects: [05-22, 05-23, 05-24, 05-35]

actuals:
  tokens: 15810
  tasks: 3
  commits: 6

commits: 6
plan_head_before: e1881973562fdc52d96d45614f899ba9c02b98c0
plan_head_after: a50651cba2e2b20dfdfb6faaa2d78dfe925eedaf

tech-stack:
  added: []
  patterns:
    - "A rule family is data plus a pure decide over a FactsPort; the judge owns counting, ordering and what may block"

key-files:
  created:
    - src/rulebook/families/index.ts
    - src/rulebook/families/node.ts
    - src/rulebook/families/wording.ts
    - src/rulebook/judge.test.ts
  modified:
    - src/rulebook/judge.ts
    - src/rulebook/index.ts
    - src/host/rulebook.ts
    - scripts/first-block-e2e.test.ts

key-decisions:
  - "Family.decide returns 'pass' or a found object with key, approved way and facts; why a family cannot be decided at all is a separate unchecked() method"
  - "A file whose old or new text cannot be read is left out of the counts: its readable uses are advice and every active family is listed unchecked"
  - "A replacement is usable when it is known, has no experimental, deprecated or Legacy level, and is not missing in the range; without a range, availability does not rule it out"
  - "Only code files (.ts .cts .mts .tsx .js .cjs .mjs .jsx) make a family apply"

patterns-established:
  - "Built-in wording lives in families/wording.ts, holds no version, API name or quoted note, and a test walks it"

requirements-completed: [RULE-03]

coverage:
  - id: D1
    description: "Availability, experimental and deprecated families decide uses; a replacement is shown only after it passed the same rules"
    requirement: RULE-01
    verification:
      - kind: unit
        ref: "src/rulebook/judge.test.ts#a replacement the target lacks is never recommended"
        status: pass
      - kind: unit
        ref: "src/rulebook/judge.test.ts#a guard does not excuse an experimental API"
        status: pass
    human_judgment: false
  - id: D2
    description: "Only new and proven breaks block; moves, old uses, unreadable code and unconfirmed profiles give advice"
    requirement: RULE-05
    verification:
      - kind: unit
        ref: "src/rulebook/judge.test.ts#a moved file brings no new break"
        status: pass
      - kind: integration
        ref: "scripts/first-block-e2e.test.ts#a move that also adds a use is denied"
        status: pass
    human_judgment: false
  - id: D3
    description: "Node code is judged against the confirmed range through the resident host, with no process start"
    requirement: PROF-06
    verification:
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#an API above the floor names the versions that lack it"
        status: pass
      - kind: e2e
        ref: "scripts/first-block-e2e.test.ts#a guarded use passes"
        status: pass
    human_judgment: false
  - id: D4
    description: "A finding carries the rule's status, enforcement, platforms and verifier, and each fact its version, date read and link"
    requirement: RULE-03
    verification:
      - kind: unit
        ref: "src/rulebook/judge.test.ts#a break says what rule it is, where each fact was read and where an exception would be drafted"
        status: pass
    human_judgment: false

duration: 17min
completed: 2026-12-23
status: complete
---

# Phase 05 Plan 20: Node Rule Families and Call-Wide Judging Summary

The judge now decides three Node rule families over every Node line in the catalog against the project's confirmed `engines` range, and blocks only a use that the call adds and the facts prove.

## Task commits

| Task | Commit (test) | Commit (feat) |
|------|---------------|---------------|
| 1. Four built-in rule families over the catalog | fb28495 | 1f0655d |
| 2. Only new and proven breaks block | 681ea06 | 1b79ced |
| 3. Judge Node code against the confirmed range | 8d403e4 | a50651c |

## TDD Gate Compliance

Each task has a `test(05-20)` commit before its `feat(05-20)` commit. `check tdd-red-evidence` gave `RED_EVIDENCE_OK` for all three runs. The stubs in the RED commits let each test fail on its assertions. No refactor commit was needed.

## Verification

- Module, host, guide, hook, lint, SDK, bin and the three affected script tests: 1166 pass, 0 fail (run at a50651c).
- `npm run lint`, `npm run typecheck` and `npm run schema:check` are clean.
- `npm test` was not run by the agent: it needs the network, and the orchestrator runs it.

## Deviations from Plan

**1. [Rule 3 - Blocking] The host's facts adapter and the end-to-end fixture changes landed in Task 1.** The judge's new `facts` port broke the host's typecheck until `factsFrom` existed.

**2. End-to-end fixtures changed.** `frobnicate` was added in 24.3.0 under `engines >=24.0.0`, which is now also an availability break, so it is added in 24.0.0 and those tests still ask about the experimental rule alone. `notChecked` lists the three Node rule ids where it listed one. No assertion was removed.

**3. [Rule 1 - Bug] A moved file's new path took the old text as its own `before`** (`src/host/rulebook.ts`, `changesOf`). With counting over the whole call that would count the old text twice and hide one added use. The new path now takes its own standing text. Fixed in 1b79ced.

**4. Interface differences.** `decide` returns a found object rather than a string, with `unchecked()` beside it. `exceptionFileName` and `isCodeFile` are also exported from `src/rulebook/index.ts`.

**5. A broken file's uses are all advice**, not only those marked `in_error`, since the file as a whole could not be read.

## Limits

- A page's stability is unknown when the lowest needed Node line has no such page (the 05-10 rule). A new experimental module reached only behind a version test is therefore not reported as experimental.
- The deprecated family ignores guards.
- A code file without an extension makes no family apply.
- The required-reason family is listed for Apple platforms and has no `decide` until Apple facts exist.

## For later plans

- **05-22:** `judge` takes `{ facts, analyser }`, and `facts` is a `FactsPort`, not the catalog.
- **05-23:** counting and `unchecked` are keyed by rule id. A second family part under `atlas/deprecated-api` can report the same key in the same file as the Node part, which would show two findings. Merge by rule, key and file when that part is added.
- **05-24:** reuse `exceptionFileName(rule, key)`; `Finding.draft` already points at `okf/atlas/drafts/exceptions/<that name>.md`.

## Known Stubs

None.

## Self-Check: PASSED

The listed files and commits exist, and the cited tests are in the test files.
