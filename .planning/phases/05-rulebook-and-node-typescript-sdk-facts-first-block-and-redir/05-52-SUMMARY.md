---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "52"
subsystem: rulebook
tags: [node, sdk-facts, rulebook, engines-range, stability, api-availability, gap-closure]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plan 05-50: built-ins as the approved way; plan 05-47: members below a property and the parser version of the Node rows"
provides:
  - "A range is judged by every released line from the lowest one it reaches to the newest, and those lines are downloaded"
  - "Levels, notes and replacements come from the lines the range reaches; lines below the range have no say"
  - "A page has no level that only one of its miscs entries has"
affects: [05-51, verification of phase 5]

actuals:
  tokens: 9997
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 2580962b4553f0cc64ebeb0e6e3a0cd17bfdc325
plan_head_after: ec36c753875f70c05450b046ecc8c76a77bf9448

tech-stack:
  added: []
  patterns:
    - "Two sets of lines: linesIn for what a range reaches (levels), linesFrom for what it needs (availability and downloads)"

key-files:
  created: []
  modified:
    - src/sdk/node/parse.ts
    - src/sdk/node/stability.ts
    - src/sdk/node/stability.test.ts
    - src/rulebook/node-range.ts
    - src/rulebook/node-range.test.ts
    - src/rulebook/index.ts
    - src/rulebook/families/index.ts
    - src/rulebook/families/node.ts
    - src/host/rulebook.ts
    - src/host/rulebook.test.ts
    - src/host/facts.ts
    - src/host/facts.test.ts

key-decisions:
  - "A page level is dropped only when one miscs entry of the same page has the same level with the same words"
  - "A closed range downloads as many lines as the open range from the same lowest line"
  - "The parser version of the Node rows stays 2, as the plan settles"

requirements-completed: [SDK-01, RULE-01, RULE-06, PROF-06]

coverage:
  - id: D1
    description: "A level that a page has only from one of its parts is not the level of the page"
    requirement: SDK-01
    verification:
      - kind: unit
        ref: "src/sdk/node/stability.test.ts#a level that a page has only from one of its miscs is not the level of the page"
        status: pass
    human_judgment: false
  - id: D2
    description: "The facts of a range are the same whatever else the catalog holds"
    requirement: PROF-06
    verification:
      - kind: unit
        ref: "src/rulebook/node-range.test.ts#the lines a range is judged by run from its lowest one to the newest known one"
        status: pass
      - kind: unit
        ref: "src/host/rulebook.test.ts#what else the catalog holds changes nothing of what is said on a range"
        status: pass
      - kind: unit
        ref: "src/host/rulebook.test.ts#without a line of its range nothing is judged"
        status: pass
    human_judgment: false
  - id: D3
    description: "A closed range downloads the newer lines, and an edit and a check say the same on every machine"
    requirement: RULE-01
    verification:
      - kind: integration
        ref: "src/host/facts.test.ts#a machine that holds only the lines of a closed range fetches the newer ones"
        status: pass
      - kind: integration
        ref: "src/host/facts.test.ts#machines with other Node lines say the same of a closed range, in an edit and in a check"
        status: pass
      - kind: integration
        ref: "src/host/facts.test.ts#ten waits at once start one build"
        status: pass
    human_judgment: false
  - id: D4
    description: "A newer line that is missing leaves only availability unknown"
    requirement: RULE-06
    verification:
      - kind: unit
        ref: "src/host/rulebook.test.ts#a missing newer line leaves only the missing versions unknown"
        status: pass
      - kind: integration
        ref: "src/host/facts.test.ts#a newer line that can not be read leaves a closed range missing, and its own line is kept"
        status: pass
    human_judgment: false
  - id: D5
    description: "No level, note or replacement comes from a line outside the range, and no page loses a level of its own"
    verification: []
    human_judgment: true
    rationale: "Both prohibitions of the plan are marked as judgment. The removed-API case under 'For later plans and the verifier' is the one to judge."

duration: 13min
completed: 2026-12-24
status: complete
---

# Phase 5 Plan 52: One set of Node lines for every machine Summary

**A range such as `^22.0.0` now downloads and judges line 22 and every newer released line, so a fresh machine, CI and a machine full of other data say the same.**

## Performance

- Duration: about 13 minutes
- Started: 2026-12-24T07:24:15Z
- Tasks: 3
- Files changed: 12

## Accomplishments

- A page level that the document generator lifted from a part of the page is dropped. `node:module` `createRequire` is no longer called experimental on any range.
- `linesFrom` says which lines a range needs. The judge and the download both ask it.
- Levels, notes and replacements come from the lines the range reaches. Lines below the range are not read.

## Task Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 | 70e99b5 | test(05-52): a page level lifted from a part is not the page's |
| 1 | ad88939 | fix(05-52): a page has no level that only one of its parts has |
| 2 | 5c313ed | test(05-52): a range is judged by its own lines and the newer ones |
| 2 | dcf6161 | fix(05-52): judge a range by its own lines and the newer ones |
| 3 | 36ee34e | test(05-52): a closed range fetches the newer Node lines |
| 3 | ec36c75 | fix(05-52): fetch the newer Node lines of a closed range |

## TDD Gate Compliance

Each task has a `test(05-52)` commit before its `fix(05-52)` commit. The RED evidence of each was checked with `tdd-red-evidence` and accepted (`RED_EVIDENCE_OK`). Nothing needed a refactor commit.

## Verification

- Task 1 verify: 133 of 133 tests, lint, typecheck and schema check pass. `NODE_PARSER_VERSION` is 2.
- Task 2 verify: 543 of 543 tests, lint, typecheck and schema check pass.
- Task 3 verify: 306 of 306 tests, lint, typecheck and schema check pass. The end-to-end cases on `>=22.0.0` and `>=24.0.0` pass unchanged.
- Wider run of the rulebook, host, guide, lint and end-to-end tests: 1473 of 1473 pass.
- `npm test` was not run. The orchestrator runs it after the merge.

### Over Node's real documents

The documents and the comparison scripts stay outside the repository.

**Fresh machine against a full one.** Machines that hold only the needed lines and machines that hold lines 18 to 26 were compared over 1658 keys. Differences after the plan: 0 on every range. Before it: 3868.

| Range | Lines it needs |
|-------|----------------|
| `^18.0.0` | 18 to 26 |
| `^20.0.0` | 20 to 26 |
| `^22.0.0`, `22.x`, `^22.5.0` | 22 to 26 |
| `^24.0.0` | 24 to 26 |
| `^26.0.0` | 26 |
| `^20.0.0 \|\| ^22.0.0` | 20 to 26 |
| `^22.0.0 \|\| >=24.0.0` | 22 to 26 |
| `^24.0.0 \|\| ^26.0.0` | 24 to 26 |
| `>=20.0.0 <23.0.0` | 20 to 26 |
| `>=18.0.0`, `>=20.0.0`, `>=22.0.0`, `>=24.0.0`, `>=26.0.0` | from the lowest to 26 |

**Missing APIs.** No API was wrongly called missing on `>=20`, `>=22`, `>=24`, `^18`, `^20`, `^22`, `^24`, `^26`, `^22 || >=24`, `^24 || ^26` or `>=20 <23`.

**Open ranges, as 05-50 left them.** The results are the same: five names stay silent (`node:inspector` `Session`, `umask` on `process` and on the global, `arrayBuffer` and `text` of `node:stream/consumers`), and three uses are denied although their headings give no level, all in `node:async_hooks`.

**Named replacements** on `>=22.0.0` and `>=24.0.0` with lines 20 to 26 held: one result differs, `util.isDate` on `>=24.0.0`. See "For later plans and the verifier".

**`^22.0.0` with line 22 alone.** `createRequire` passes. `crypto.randomUUID()` in a file that loads a Node module is denied as experimental. `import { debounce } from 'node:util'` leaves `atlas/api-availability` unchecked. With lines 22 to 26, `debounce` is denied with `missing in 22.x`, and the other two are the same.

**Names that stay silent although the document of the line gives a reason**, on the closed ranges, before and after the plan:

| Range | Before | After | What is left |
|-------|--------|-------|--------------|
| `^20.0.0` | 95 | 9 | `inspector` `Session`; `umask` twice; `stream.isDisturbed`; five names of `node:module` |
| `^22.0.0` | 16 | 7 | `inspector` `Session`; `umask` twice; four names of `node:module` |
| `^24.0.0` | 6 | 5 | `inspector` `Session`; `umask` twice; `arrayBuffer` and `text` of `stream/consumers` |
| `^26.0.0` | 6 | 6 | `inspector` `Session`; `umask` twice; `arrayBuffer`, `bytes` and `text` of `stream/consumers` |

Why each is silent:

- `inspector` `Session` and `umask`: the heading speaks of one form or one call of the API, not of the API.
- The `node:module` names: the level their heading gives is the one Task 1 takes from the page.
- `stream.isDisturbed`: the heading is about `stream.Readable.isDisturbed`.
- `arrayBuffer`, `text` and `bytes` of `stream/consumers`: the comparison finds an experimental heading of the same name on the page of the iterable streams. The rows of `node:stream/consumers` are stable. The plan's list does not name `bytes` on `^26.0.0`; it was silent there before this plan too.
- The comparison per line cannot be run for line 18. `^18.0.0` is covered by the two comparisons above.

**Denied on a closed range although the heading gives no level:** the three uses in `node:async_hooks` on every range. On `^20.0.0` and `^22.0.0` also `eventLoopUtilization` and `timerify` of `node:perf_hooks` (rows first in line 24, as before), and `crypto.getRandomValues` and `crypto.randomUUID`, which the line's own document calls experimental. On `^20.0.0` also `AsyncResource.bind`, `process.ref`, `process.unref` (added in 22.14.0) and `buffer` of `node:stream/consumers` (line 20 calls the page experimental). All of these were denied on a fresh machine before the plan or are expected by it.

**Rows changed by Task 1.** Only `node:module` and `node:esm` rows of lines 18 to 23 changed. No row of lines 24 to 26 changed, and no page that code can import lost a level of its own.

## Deviations from Plan

None in the code. Two results differ from the plan's wording and are described above and below: `bytes` on `^26.0.0`, and `util.isDate` on a machine that holds older lines.

## For later plans and the verifier

- **An API that Node removed before the range gets no verdict.** `util.isDate` on `>=24.0.0` was denied on a machine that also held line 22. A fresh machine said nothing, and every machine now says nothing. No needed line documents the key, so `atlas/api-availability` does not speak either. The plan's truth on open ranges ("the verdicts it got before") holds for a machine with the range's lines, not for one with older lines. A verdict for removed APIs would be a new rule about lines below the range, which this plan rules out.
- A catalog written before this plan keeps the lifted levels of lines 18 to 23, because the parser version stays 2. To compare through a running Atlas, end its resident host and delete `catalog/catalog.db`, as 05-47-SUMMARY.md says.
- A closed range now costs the same downloads as the open range from its lowest line, about 1 MB each compressed. `^22.0.0` needs five documents with 26 as the newest.
- `src/host/rule-status.ts` needed no change: what it asks for as needed now holds the newer lines.

**For the user pages of plan 05-51.** These globals are experimental in the document of line 20 and not in a newer one, so a closed or open range from 20 denies them in a file that loads a Node module:

- Stable from 21: `FormData`, `Headers`, `Request`, `Response`, `fetch`.
- Stable from 23: `Crypto`, `CryptoKey`, `SubtleCrypto`, `crypto`.
- Stable from 22: `ByteLengthQueuingStrategy`, `CompressionStream`, `CountQueuingStrategy`, `CustomEvent`, `DecompressionStream`, `ReadableByteStreamController`, `ReadableStream`, `ReadableStreamBYOBReader`, `ReadableStreamBYOBRequest`, `ReadableStreamDefaultController`, `ReadableStreamDefaultReader`, `TextDecoderStream`, `TextEncoderStream`, `TransformStream`, `TransformStreamDefaultController`, `WebSocket`, `WritableStream`, `WritableStreamDefaultController`, `WritableStreamDefaultWriter`.

The modules `node:stream/consumers` and `node:stream/web` are experimental in line 20 as well. From a lowest line of 22, the four names of the second group are the only globals of this kind.

## Issues Encountered

None.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-24*

## Self-Check: PASSED

The twelve changed files and the six task commits exist.
