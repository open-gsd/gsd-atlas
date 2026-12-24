---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "26"
subsystem: rulebook
tags: [rulebook, cli, resident-host, exceptions, lowered-rules, approval, refresh, okf]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "05-21 rules_refresh and facts keeper, 05-24 previewApply and applyChangeSet, 05-25 rule sets and rules_list"
provides:
  - "Request kinds rules_preview (gsd-atlas.rules-preview/1, every origin) and rules_apply (gsd-atlas.rules-applied/1, origin cli only)"
  - "Commands rules, rules allow, rules lower, rules approve and rules refresh"
  - "An allow records fact-sha256 from the catalog when the fact of the use is known"
  - "CLI reference entries for the five commands, their flags, refusals and exit codes"
affects: [05-31, 05-41, 05-42, 05-43, 05-46]

actuals:
  tokens: 20000
  tasks: 3
  commits: 4
commits: 4
plan_head_before: 47653035edd27d9b67867799789446392f7b56e4
plan_head_after: 84fe60960030878f1ece41c08eed7f2a93f1c1a6

tech-stack:
  added: []
  patterns:
    - "A change is previewed, shown whole, and written only with the hash of that preview and a typed id"
    - "The fact behind an allowed use is found by asking the judge about that one use"

key-files:
  created:
    - src/cli/rules.ts
    - src/cli/rules.test.ts
    - scripts/rules-e2e.test.ts
  modified:
    - src/host/rules.ts
    - src/host/rules.test.ts
    - src/host/index.ts
    - src/host-client/index.ts
    - src/cli/index.ts
    - src/cli/profile.ts
    - src/cli/tool-commands.ts
    - docs/reference/cli.md

key-decisions:
  - "The change travels as one `change` object beside the repository selection, validated as a strict union on `op`"
  - "rules refresh needs a terminal on standard input and error only, so its --json output can be piped; the three writes also need standard output"
  - "RuleSets exposes its catalog file and clock, so host.ts did not change while another plan was editing it"

requirements-completed: [RULE-13]

coverage:
  - id: D1
    description: "Preview writes nothing for allow, lower and approve; apply is not permitted to mcp or hook and changes nothing"
    requirement: RULE-13
    verification:
      - kind: unit
        ref: "src/host/rules.test.ts#an agent's apply is not permitted and changes nothing"
        status: pass
    human_judgment: false
  - id: D2
    description: "gsd-atlas rules names every rule, unreadable file and failed source, with repository text escaped"
    requirement: RULE-15
    verification:
      - kind: unit
        ref: "src/cli/rules.test.ts#every unreadable rule file is named"
        status: pass
    human_judgment: false
  - id: D3
    description: "The three changes need a terminal, show the file and ask for an id"
    requirement: RULE-12
    verification:
      - kind: unit
        ref: "src/cli/rules.test.ts#without a terminal nothing is written"
        status: pass
    human_judgment: false
  - id: D4
    description: "rules refresh lists every source that failed, and names the setting when the download is off"
    requirement: RULE-16
    verification:
      - kind: unit
        ref: "src/cli/rules.test.ts#a refresh lists every source that failed"
        status: pass
    human_judgment: false
  - id: D5
    description: "The command from a block allows the use; a lowered rule and an approved draft turn a deny into advice"
    requirement: RULE-02
    verification:
      - kind: e2e
        ref: "scripts/rules-e2e.test.ts#the command from the message allows the use"
        status: pass
    human_judgment: false
  - id: D6
    description: "The CLI reference describes the five commands"
    verification:
      - kind: unit
        ref: "scripts/docs-reference.test.ts"
        status: pass
    human_judgment: true
    rationale: "The test checks that commands and flags are named, not that the descriptions read well."

duration: 12min
completed: 2026-12-24
status: complete
---

# Phase 5 Plan 26: Rule commands Summary

**A person can list the rules, allow one API, lower a built-in rule, approve a draft and refresh Node's data from the command line, and an agent's own request cannot write any of it.**

## Performance

- **Duration:** about 12 min
- **Completed:** 2026-12-24T00:26Z
- **Tasks:** 3
- **Files modified:** 11

## Task Commits

1. **Task 1: Preview and apply over the host** - `f5eb6e2` (test), `dc0139f` (feat)
2. **Task 2: The commands** - `5fae6a0` (feat, with its tests)
3. **Task 3: From a block to an allowed use, and the reference page** - `84fe609` (test)

## Decisions Made

- See key-decisions above.
- The approval records the Atlas version read from the package's `package.json`, because the request handler is not given the version and `host.ts` was left alone.
- `--in` and the path of `rules approve` are written from the repository's root, and are not resolved against the working directory.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Exports and helpers outside the plan's file list**
- **Found during:** Tasks 1 and 2
- **Fix:** `NODE_DATA_PROVIDER` is exported by the host barrel and the host-client seam, so that the command can name the setting. `ask`, `warn`, `block` and `definedOf` of `src/cli/profile.ts` are exported and reused.
- **Commits:** `dc0139f`, `5fae6a0`

**2. [Rule 1 - Bug] The block names the command only from the third try**
- **Found during:** Task 3
- **Issue:** The plan speaks of running `rules allow` from the deny text. A first redirect names only the draft path; the command is in the escalation.
- **Fix:** The end-to-end case is sent back twice and then reads the command from the third message.
- **Commit:** `84fe609`

**Total deviations:** 2. No new dependency and no scope added.

## Noticed and left alone

- The configuration table of `docs/reference/cli.md` does not list `rules.sharedDir`, although it says unknown keys are not allowed.
- The socket client does not send `rules_list` or `rules_preview` a second time after a broken connection, although both only read. The reference says so for `rules`.

## Verification

- Each task's verify command passed; `npm run typecheck`, `npm run lint` and `npm run schema:check` passed.
- Also passed: every test under `src/host`, `src/bin`, `src/cli`, `src/host-client` and `src/lint`, and the verdict-parity, profile and CLI end-to-end scripts.
- `npm test` was not run here; it is left to the orchestrator.

## TDD Gate Compliance

- Task 1: RED evidence accepted (`RED_EVIDENCE_OK`), committed as `f5eb6e2` before `dc0139f`.
- Task 2: RED evidence accepted (`RED_EVIDENCE_OK`) before the code was written, but the tests were committed together with the code in `5fae6a0`, so there is no separate `test(...)` commit for this task.
- Task 3: its subject is a test and a reference page over finished behaviour, so there was no failing-first step for new code.

## Known Stubs

None.

## Next Phase Readiness

- A new `rules` command needs its name in `RULES_SUBCOMMANDS` and `RULES_ARGUMENTS`.
- An agent that drives a real terminal can still type an id; the reference states this limit, and a changed rule file is seen in the pull request.

## Self-Check: PASSED

- Created files exist: `src/cli/rules.ts`, `src/cli/rules.test.ts`, `scripts/rules-e2e.test.ts`.
- Commits `f5eb6e2`, `dc0139f`, `5fae6a0`, `84fe609` are ancestors of HEAD.
