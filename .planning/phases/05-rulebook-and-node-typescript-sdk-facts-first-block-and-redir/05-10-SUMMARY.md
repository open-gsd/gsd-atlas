---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "10"
subsystem: sdk
tags: [node, sdk-facts, parser, stability, replacements]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plan 05-01: parseNodeApi for one page and the SdkSymbolRow shape"
provides:
  - "parseNodeApi over a whole Node API document: import keys, stability and its source, versions, one-line notes, named replacements"
  - "stabilityAcross and stabilityMajor: one API's level over the documents of several Node lines"
  - "ownerOf: the receiver written in a heading to an import specifier, a global or an instance"
  - "replacementIn and REPLACEMENT_ALIASES"
affects: [05-13, 05-18, 05-20, 05-23]

actuals:
  tokens: 15600
  tasks: 3
  commits: 7
commits: 7
plan_head_before: 73ce2bddb669f17fc3423976e0e2790d36a5ba90
plan_head_after: 08ac5680b8058baaa671c4dae9b780dc568569e0

tech-stack:
  added: []
  patterns:
    - "A key that no import can produce holds a second #"
    - "A marker that not every entry of one API carries does not speak for the API"

key-files:
  created:
    - src/sdk/node/owners.ts
    - src/sdk/node/stability.ts
    - src/sdk/node/replacement.ts
    - src/sdk/node/stability.test.ts
    - src/sdk/node/__fixtures__/widgets.ts
  modified:
    - src/sdk/node/parse.ts
    - src/sdk/node/parse.test.ts

key-decisions:
  - "Overloads keep the added list of the entry that goes back furthest, not the union, which would read as absent between releases"
  - "deprecated and removed versions are kept only when every entry of an API carries them"
  - "A replacement is read only from a code span after use, prefer, replaced by, in favour of, or check ... instead"
  - "The declaration is cleaned and capped like the note (T-05-23)"

patterns-established:
  - "Synthetic Node API documents come from src/sdk/node/__fixtures__/widgets.ts"

requirements-completed: [SDK-01]

coverage:
  - id: D1
    description: "Import keys for a whole document: modules, nested sections, classes, members, events, globals and process"
    requirement: SDK-01
    verification:
      - kind: unit
        ref: "src/sdk/node/parse.test.ts#an instance member gets no importable key"
        status: pass
    human_judgment: false
  - id: D2
    description: "Stability from the entry, its class or its page, and over several lines"
    requirement: SDK-01
    verification:
      - kind: unit
        ref: "src/sdk/node/stability.test.ts#a marker only in the lowest line does not count"
        status: pass
    human_judgment: false
  - id: D3
    description: "Versions, one-line notes, named replacements and listed deprecation codes"
    requirement: SDK-01
    verification:
      - kind: unit
        ref: "src/sdk/node/parse.test.ts#prose without a known API names no replacement"
        status: pass
    human_judgment: false
  - id: D4
    description: "Fixtures hold no API name, sentence or excerpt from the real Node documentation"
    verification: []
    human_judgment: true
    rationale: "The plan marks this prohibition as verified by judgment"

duration: 17min
completed: 2026-12-23
status: complete
---

# Phase 5 Plan 10: Node API Document Parser Summary

**A whole Node API document now becomes one row per API, with its import key, stability and where that came from, versions, a one-line note and a replacement only when one is named.**

## Performance

- **Duration:** about 17 minutes, taken from commit times (the start was not recorded)
- **Completed:** 2026-12-23
- **Tasks:** 3 of 3
- **Source files:** 7

## Task Commits

| Task | RED | GREEN |
|------|-----|-------|
| 1. Keys, receivers, nested pages | `5d693a4` | `4004a65` |
| 2. Stability and its source | `1527961` | `35b3d1d` |
| 3. Versions, notes, replacements | `fdad73a` | `d32c0ce` |

`08ac568` corrects one code comment.

## Verification

- `node --test "src/sdk/**/*.test.ts" scripts/first-block-e2e.test.ts`: 32 pass, 0 fail
- `npm run typecheck`, `npm run lint`, `npm run schema:check`: pass
- `node --test src/lint/boundaries.test.ts`: pass
- `npm test`: not run, as instructed (the orchestrator runs it)
- The parser was also run over the published documents of Node 22, 24 and 26, downloaded to a temporary directory and deleted afterwards. Each parsed in under 50 ms to between 2,300 and 2,900 rows. Every replacement it named there was read and matched its note. No text or data from those documents is in the repository.

## TDD Gate Compliance

Each task has a `test(05-10)` commit before its `feat(05-10)` commit. `check tdd-red-evidence` returned `RED_EVIDENCE_OK` for all three.

| Task | RED result | Why it counts |
|------|------------|---------------|
| 1 | 10 of 10 failed | The planned assertions failed: the one-page parser refused a whole document |
| 2 | 7 failed, 2 passed | The two that passed expect unknown, which the stub returned |
| 3 | 6 failed, 13 passed | The new test that passed expects no replacement, which the stub returned |

No refactor commit was made.

## What later plans need to know

- **Keys.** Instance members, instance properties and events hold a second `#`. Their kinds are `instance-method`, `instance-property` and `event`. Only keys with one `#` or none can be imported.
- **05-13.** `replacementIn(note, isKnown)` reads code spans that follow a cue such as "use". The TypeScript provider has to turn a bare name or a `{@link}` in an `@deprecated` tag into such a span. `isKnown` gets the name without arguments or `new` and returns its key, or undefined.
- **05-18.** `stabilityAcross` takes one `{ version, row?, page? }` per document, where `page` is the module's row. It is not exported from `src/sdk/index.ts` yet; that file belongs to plan 05-11 in this wave.
- **05-18.** The parser's error `not_a_module_page` is now `no_apis`.
- **05-20.** `listed_deprecations` holds codes only for headings that are exactly one API name. A code gives advice at most.
- `privacyReason` stays null for Node, where the concept does not exist.

## Known limits

- Stability is as of the newest release of a line (stated in the plan).
- A subpath module whose members are headed with the parent module's name gets no rows of its own, so lookups under it miss. A miss does not block.
- Members under a section whose level differs from its page's get no page level, so they are unknown, not experimental.
- A page-level marker that an older line lifted from one member would still count in a range that holds only that line.
- When the lowest line of a range does not document a page, that page's level is unknown.
- A replacement that is an instance member is not named.

## Deviations from Plan

**1. [Rule 1 - Bug] Two key errors found on the published documents, fixed before the Task 1 commit**
- A variable named like a module sent a member to that module. Now only a class heading does that.
- Bare properties in a section about one global object became globals. They now belong to that object.
- Tests were added and seen to fail first. Commit `4004a65`.

**2. [Rule 2 - Correctness] Rules the plan did not spell out**
- One overload's marker or version does not speak for the API.
- A section with a level of its own does not give its members the page's level.
- A page name used in place of a missing source path is checked before it goes into a key.
- A replacement name may leave out its module in the heading and still resolve.

**3. Error code renamed** from `not_a_module_page` to `no_apis`, since a whole document is now accepted. No caller compares it.

All changes are inside the plan's `files_modified`. No dependency was added.

## Issues Encountered

None.

## Known Stubs

None.

## Next Phase Readiness

The parser is ready for the catalog build (05-18). No blockers.

## Self-Check: PASSED
