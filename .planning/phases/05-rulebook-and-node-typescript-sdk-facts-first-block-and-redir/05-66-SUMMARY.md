---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "66"
subsystem: rulebook
tags: [version-comparison, guards, policy, sdk-facts, guide, node, gap-closure]
status: complete

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plan 05-65: a comparison of the running version makes unproven uses advice (D-61)"
provides:
  - "node:fs#constants has no date of the promises module; node:fs/promises#constants has its own row"
  - "A comparison counts in a file that reads the running version, or that names Node's version, however the value got to it"
  - "A number above the newest released line covers no API, decided by the policy for every SDK"
  - "The Guide and the marks of declarations ask the policy where an API is missing and where an agent may be sent"
affects: [verification of phase 5, the next SDK to be described]

actuals:
  tokens: 17370
  tasks: 3
  commits: 5
commits: 5
plan_head_before: abfcc01035ace2e6b8ca92585c4d9b44896d1c91
plan_head_after: ce2fc05406f8611ab6a40b21e319879df1b2b8fe

tech-stack:
  added: []
  patterns:
    - "The words by which a name says it is the runtime's version are data of the runtime (Runtime.versionName)"
    - "The reader of files collects written versions; the policy leaves out what is above the newest released line (Sdk.lineOf)"

key-files:
  created: []
  modified:
    - src/sdk/node/owners.ts
    - src/sdk/node/parse.test.ts
    - src/rulebook/uses/guards.ts
    - src/rulebook/uses/guards.test.ts
    - src/rulebook/uses/node-runtime.ts
    - src/rulebook/uses/queries.ts
    - src/rulebook/families/policy.ts
    - src/rulebook/families/policy.test.ts
    - src/rulebook/families/sdk.ts
    - src/rulebook/families/node.ts
    - src/rulebook/families/typescript.ts
    - src/rulebook/index.ts
    - src/rulebook/judge.test.ts
    - src/host/guide.ts
    - docs/reference/what-atlas-checks.md

key-decisions:
  - "The most versions of a file that are kept went from 16 to 256, so that larger numbers cannot push out a released line before the policy filters them"
  - "A number is above the newest line by the line of the version that the comparison names"

requirements-completed: []

completed: 2026-12-25
---

# Phase 5 Plan 66: Close the two gaps of the eighth verification Summary

**`fs.constants` is no longer denied below Node 18.4.0, a version check now counts however the value travels to the comparison, and the Guide and the marks take their availability answers from the policy.**

## Commits

| Task | Commit | What |
| ---- | ------ | ---- |
| 1 | `39d8f1be` (test), `819bf4bd` (fix) | The bare headings of the promises API section of the fs page belong to `node:fs/promises` |
| 2 | `1bcef787` (test), `40ab3d6e` (fix) | A comparison of the version counts however the value got there |
| 3 | `ce2fc054` (refactor) | The policy answers for the Guide and for marks |

`guards.ts` went from 1278 to 1243 lines. In Task 2, 174 lines of `src/` outside tests went and 145 came.

## The two gaps

- **Gap 1 (`fs.constants`):** closed. On `>=18`, `>=18.0.0` and `^18.0.0`, `fs.constants.R_OK`, `import { constants } from 'node:fs'` and `require('node:fs')` give no finding. The hook, commit and `check` routes of the verification were run on `>=18.0.0` and pass. `constants` of `node:fs/promises` still breaks below 18.4.0, which is true.
- **Gap 2 (version checks):** closed for every shape the verification lists as missing. The `dflt`, `gsdShape`, `shorthand`, `longhand` and `flag` routes proceed everywhere; the controls still deny.

Three cases of the verification's case files still block, none of them listed as missing:

| Code | Why it blocks |
| ---- | ------------- |
| `import { major } from './env.js'; if (major < 22) …` | The file reads no version, and `major` alone does not say Node's |
| `main(process)` with `function main({ version })` | `process` is handed over whole, so no binding reads the version |
| `isSupported(process.versions.node)`, `isSupported` imported | No number is written in the file |

## Differences against the commit before each task

- **Task 1, rows over eight releases:** 61 keys differ. `node:fs#constants` loses its two dates, `node:fs/promises#constants` is new, `node:fs#FileHandle` and its members are now under `node:fs/promises`, and the `node:fs/promises` module row is dated 10.0.0. The oracle's output is the same before and after.
- **Task 1, other rows with two sections:** 137 keys had differing facts under two headings before and 134 after. The rest repeat one API (global lists, overloads, one API headed on two pages or sections of the same module). Only `node:fs#constants` crossed modules.
- **Task 2, review and verification probes:** every changed verdict is a break that became advice, in the shapes where a value travels through a property, shorthand, pattern, parameter or callback. No verdict went the other way. The tracked files of Atlas and of the gsd-core clone judge the same over three ranges (8826 runs).
- **Task 3:** what the Guide computes is the same for 31262 pairs of key and range, and the answer for a marked replacement is the same for 23532 pairs. The same tracked files judge the same (8826 runs).

## Speed

No large file is unread. Analyser time over files of 165 to 900 KB stays within about 0.3 s of the commit before Task 2, in both directions, and runs of one shape vary by about as much. One shape is slower in every run: 12000 comparisons under a name such as `nodeMajor`, in a file that reads no version, took 0.9 to 1.1 s before and 1.1 to 1.3 s after. These comparisons were not read before. Peak memory is in the same band (730 to 870 MB).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Existing policy cases held too few released lines**
- **Found during:** Task 2
- **Issue:** Four cases compare with a number above the lines their facts needed, which the newest-line rule now leaves out.
- **Fix:** The cases state the needed lines up to their number.
- **Files modified:** `src/rulebook/families/policy.test.ts`
- **Commit:** `40ab3d6e`

**2. [Rule 1 - Bug] One row of the guard table changes under the settled rule**
- **Issue:** `atLeast(other.version, '22.0.0')` compared nothing before. A call given a version as text now compares, whatever the property is called.
- **Fix:** The row moved to the expected comparisons, with its reason.
- **Files modified:** `src/rulebook/uses/guards.test.ts`
- **Commit:** `40ab3d6e`

## Limits

- A number handed to a call without the running version among its arguments does not count, as in `check(22)`.
- The accepted cost of D-61 is wider now: in a file that reads the version, `age < 22` makes the uses that 22 covers advice. The page says so.
- On line 18, `node:stream/consumers` takes the experimental level of the web streams page, its only documentation, so `import { text } from 'node:stream/consumers'` breaks on `^18.0.0`. This was so before the plan.
- `node:fs/promises` as a module is now dated 10.0.0. The specifier came later, so this can only miss.

## Noticed, not changed

- ADR 32 decision 9 still says "where the file compares it anywhere with a number". The rule is now wider: any comparison in a file that compares the version. A dated amendment would record it.

## Known Stubs

None.

## Next

The full suite (`npm test`) was not run in this worktree; it is the orchestrator's step.

## Self-Check: PASSED

The five commits above are on the branch, and every listed file exists. The verify commands of the three tasks passed (209, 560 and 591 tests, with lint, typecheck and, for Tasks 2 and 3, the schema check).
