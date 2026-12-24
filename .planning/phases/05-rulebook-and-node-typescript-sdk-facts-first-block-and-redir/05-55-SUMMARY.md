---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "55"
subsystem: rulebook
tags: [analyser, import-meta, constructors, member-chains, guards, browser-globals, gap-closure]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "plans 05-47 to 05-51: rows below members, second names, browser-global advice and the lines a range needs"
provides:
  - "A member of `import.meta` is a use, keyed `global#import.meta.<name>`"
  - "Making an instance is a use of its own, form `construct`, keyed with `.new` behind the class"
  - "A member that no facts know is judged as the nearest API above it that they know (`ApiUse.within`)"
affects: [05-56, verification of phase 5]

actuals:
  tokens: 12600
  tasks: 3
  commits: 6
commits: 6
plan_head_before: ec55bbc67bd3ad60724ddc18f4960af37f3e3906
plan_head_after: c8eaff6ab954c1af17f9db29252314407b0ba380

tech-stack:
  added: []
  patterns:
    - "The analyser reports what a member was taken of, and the judge picks by the facts which of them is known"

key-files:
  created: []
  modified:
    - src/rulebook/uses/queries.ts
    - src/rulebook/uses/analyse.ts
    - src/rulebook/uses/analyse.test.ts
    - src/rulebook/judge.ts
    - src/rulebook/judge.test.ts
    - src/rulebook/authored.ts
    - src/rulebook/authored.test.ts
    - src/rulebook/families/node.ts
    - src/rulebook/families/wording.ts
    - src/rulebook/families/typescript.ts

key-decisions:
  - "A holding that is a whole module, or a part that is one, is left out like the global itself: the load reports it"
  - "A test of a member below the judged API, or a default in a pattern that replaces it, makes a missing-API finding advice"
  - "An installed mark knows a global under `lib#` or `global#`, as the TypeScript family reads it"

requirements-completed: [RULE-01, RULE-02, RULE-05, PROF-06]

coverage:
  - id: D1
    description: "A member of `import.meta` is judged; `main`, `dirname` and `filename` block in every file, the others only where a Node module is loaded"
    requirement: PROF-06
    verification:
      - kind: unit
        ref: "src/rulebook/uses/analyse.test.ts#a member of import.meta is a use of a global"
        status: pass
      - kind: integration
        ref: "src/rulebook/judge.test.ts#import.meta blocks where a Node module is loaded, and what no browser has blocks everywhere"
        status: pass
    human_judgment: false
  - id: D2
    description: "Making an instance is a use beside the use of the class, and a banned class is counted once"
    requirement: RULE-02
    verification:
      - kind: unit
        ref: "src/rulebook/uses/analyse.test.ts#making an instance is a use beside the use of the class"
        status: pass
      - kind: integration
        ref: "src/rulebook/authored.test.ts#a banned class is counted once where an instance of it is made"
        status: pass
    human_judgment: false
  - id: D3
    description: "A member below a known API is judged as that API"
    requirement: RULE-01
    verification:
      - kind: unit
        ref: "src/rulebook/uses/analyse.test.ts#a use says what its member was taken of"
        status: pass
      - kind: integration
        ref: "src/rulebook/judge.test.ts#a member below a known API is a use of that API"
        status: pass
    human_judgment: false

duration: 8min
completed: 2026-12-24
status: complete
---

# Phase 5 Plan 55: import.meta, instances and members below a known API Summary

**Atlas now reads three kinds of use that passed in silence: a member of `import.meta`, an instance made with `new X()` or `X()`, and a member below a marked API such as `process.mainModule.filename`.**

## Performance

- **Duration:** about 8 minutes from the recorded start, after most of the context was read
- **Started:** 2026-12-24T13:17:11Z
- **Completed:** 2026-12-24T13:25:34Z
- **Tasks:** 3 of 3
- **Files modified:** 10, the nine the plan names and `families/typescript.ts`

## Accomplishments

- `import.meta.spin`, also destructured and also guarded, is a use of a global. Advice for it has words of its own (`WORDING.sharedMeta`).
- `UseForm` has `construct`. `ApiUse` has `within: readonly Holding[]`, and `Holding { key, guard, read }` is exported.
- `process.mainModule.filename` and `util.isArray.call(x)` break like `process.mainModule` and `util.isArray`.

## Task Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 | 5f490b5 | test(05-55): judge uses of import.meta |
| 1 | 0a10872 | feat(05-55): judge uses of import.meta |
| 2 | 66c07de | test(05-55): tell making an instance from other uses of a class |
| 2 | 72e81df | feat(05-55): tell making an instance from other uses of a class |
| 3 | a8193ed | test(05-55): judge the API that a member is taken of |
| 3 | c8eaff6 | fix(05-55): judge the API that a member is taken of |

## TDD Gate Compliance

Each task has a RED commit before its GREEN commit. Each RED run was classified `RED_EVIDENCE_OK` on the named case: no use of `import.meta.spin`, no `construct` use, and no break for `widgets.spin.fast`. In Task 3 two assertions (the `ns.a?.b` guard row and `widgets.spin?.fast` under a test) were added after the classified run and before the RED commit. One expectation of the new analyser case was wrong and was corrected in the GREEN commit: for `ns.a.b?.c` the `?.` is about `ns.a.b`, so only that holding is unread. No refactor commit was needed.

## Verification

- Task 1 verify: 424 of 424 tests, lint, typecheck and schema check pass.
- Task 2 verify: 443 of 443 tests, lint, typecheck and schema check pass.
- Task 3 verify: 527 of 527 tests, lint, typecheck and schema check pass, the two read-speed and work-bound cases included.
- Of the earlier expectations only the row for `new FrobSignal();` changed. The list of invented globals in `analyse.test.ts` gained `import.meta`.
- `npm test` was not run. The orchestrator runs it after the merge.

### Over Node's real documents

The documents and tools stay outside the repository. This branch has no rows for `import.meta` or `.new` keys; they come with plan 05-54.

- `oracle`, 1425 names, after each task: the output is the same as at the base commit, on the three default ranges and on 22.24.0 alone (5 silent although the document gives a reason).
- `holes`: 0 names wrongly called missing on each of the five ranges.
- A comparison of this branch with the base over 2294 texts that reach two or three members below a module or global of the running Node: 19 gain a break and none loses one. Each is a member below an API that is missing or experimental in the range.
- `say` on `>=22.0.0`: `process.mainModule.filename`, the same with `?.`, under a test and destructured are one `deprecated-api` break each. `util.inspect.custom`, `process.env.HOME`, `process.report.writeReport()` and `process.versions.node.split('.')` get nothing. `import.meta.main` and `new Buffer(5)` still get nothing, for want of the rows of 05-54.

## Decisions Made

See `key-decisions`. All other choices follow the plan.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Correctness] A hand-written rule about a member of `import.meta` holds without facts**
- **Found during:** Task 1
- **Issue:** The judge took the name of a rule's global up to the first `.`, so it asked for `import` and never read `import.meta`.
- **Fix:** `environmentOf` in `judge.ts` reads `import.meta` as one name. One assertion in `authored.test.ts`.
- **Committed in:** `0a10872`

**2. [Rule 1 - Bug] Two safe forms would have blocked**
- **Found during:** Task 3
- **Issue:** With `spin` missing in part of the range, `if (widgets.spin?.fast) widgets.spin.fast();` and `const { spin: { fast } = {} } = widgets;` are safe, but the holding `spin` had no guard.
- **Fix:** Both give the holding an unread guard, so the finding is advice.
- **Committed in:** `c8eaff6`

**3. [Rule 3 - Blocking] A file outside `files_modified`**
- **Found during:** Task 3
- **Issue:** "An installed mark knows its key" needs the `lib#` spelling of a global, which only `families/typescript.ts` had.
- **Fix:** `markedUnder` is exported. No other line of that file changed.
- **Committed in:** `c8eaff6`

**Total deviations:** 3. No dependency was added.

## For later plans and the verifier

Not done here:

- Run `import.meta.main` and `new Buffer(5)` over the real documents after 05-54 is merged.
- A `construct` use exists for Node's classes and globals alone, so a hand-written rule on `some-package#Gear.new` never matches, and nothing says so.
- `import.meta.dirname ??= x`, a way to fill in a missing member, has no guard form: `??=` is read by no guard query. The same holds for any global member today.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

---
*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir*
*Completed: 2026-12-24*

## Self-Check: PASSED

The ten changed files and the six commits exist.
