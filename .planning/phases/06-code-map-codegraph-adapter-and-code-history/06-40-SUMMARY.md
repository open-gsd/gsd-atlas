---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 40
subsystem: code-map
tags: [history, hist-03, atlas_history, rule, rulebook, environment-profile]
status: complete
requires:
  - phase: 06-39
    provides: atlas_history with since, fenced commit subjects, HISTORY_GAPS
  - phase: 06-37
    provides: SourceTree.walk
provides:
  - "atlas_history with `rule` and gsd-atlas ask history --rule <id>: the commits of a rule or the environment profile, with the names of the keys that changed"
  - "ruleHistory in src/code-map, and ruleFile, ruleName and the bundle loaders in src/rulebook"
affects: [06-42]
actuals:
  tokens: 21500
  tasks: 2
  commits: 5
plan_head_before: c72584d0ab07d88e24bf3ad30a82d33330ab69ec
plan_head_after: 57ef6cb5f068b97577e1c1f915ca56b831adcc47
requirements-completed: [HIST-03]
tech-stack:
  added: []
  patterns:
    - "a history that is not known is `changes: null`, never an empty list"
    - "an id from a caller is only looked for among the files that a bundle lists; it is never joined into a path"
key-files:
  created:
    - src/code-map/history/rule.ts
    - src/code-map/history/rule.test.ts
    - src/rulebook/bundle/places.ts
    - .planning/phases/06-code-map-codegraph-adapter-and-code-history/deferred-items.md
  modified:
    - src/code-map/history/messages.ts
    - src/code-map/history/timeline.ts
    - src/code-map/index.ts
    - src/rulebook/index.ts
    - src/rulebook/bundle/concepts.ts
    - src/host/code-map.ts
    - src/host/guide.ts
    - src/host/host.ts
    - src/host/rules.ts
    - src/guide/schema.ts
    - src/guide/ask.ts
    - src/cli/tool-commands.ts
    - src/mcp-shim/mcp.test.ts
    - schemas/gsd-atlas-guide.schema.json
    - scripts/timeline-e2e.test.ts
    - scripts/ste100-inventory.ts
    - docs/reference/cli.md
key-decisions:
  - "The commits of a rule come from one walk of the history, not from `timeline`: git log --follow also follows copies, and rule files are nearly equal to each other"
  - "A version is compared with the version before it from commits only; the working tree decides only `holds` and `uncommitted`"
  - "git is run in a shared folder only where the folder itself holds `.git` and is not the home folder"
  - "A draft commit counts while no rule stands in the place; a later proposal for a rule that stands is not a change of the rule"
coverage:
  - id: D1
    description: "The commits of a rule with the keys that changed, a move from drafts included"
    requirement: HIST-03
    verification:
      - kind: unit
        ref: "src/code-map/history/rule.test.ts#an approval is told apart from a change of words"
        status: pass
      - kind: unit
        ref: "src/code-map/history/rule.test.ts#a half-written rule file is answered from the commits"
        status: pass
    human_judgment: false
  - id: D2
    description: "The environment profile is asked in the same way, with `confirmation` as a key"
    requirement: HIST-03
    verification:
      - kind: unit
        ref: "src/code-map/history/rule.test.ts#its history names the confirmation as a key"
        status: pass
    human_judgment: false
  - id: D3
    description: "A built-in, uncommitted, ignored or shared rule says why there is no list"
    requirement: HIST-03
    verification:
      - kind: unit
        ref: "src/code-map/history/rule.test.ts#a rule that no commit holds, and one in an ignored folder, give no list"
        status: pass
      - kind: unit
        ref: "src/code-map/history/rule.test.ts#says so where the folder is not the top folder of a repository"
        status: pass
    human_judgment: false
  - id: D4
    description: "The tool and the command line ask for it, and refuse it beside another question"
    requirement: HIST-03
    verification:
      - kind: integration
        ref: "scripts/timeline-e2e.test.ts#the history of a rule through the tool"
        status: pass
    human_judgment: false
  - id: D5
    description: "The new texts that agents read"
    verification:
      - kind: unit
        ref: "scripts/ste100.test.ts"
        status: pass
    human_judgment: true
    rationale: "The reviewer result of each new row in 06-STE100-REVIEW.md is open."
---

# Phase 6 Plan 40: when a rule or the environment profile changed Summary

`atlas_history` with `rule` answers the commits of a rule or the profile, names the keys that changed in each, and shows
no value of a key.

## Commits

| Hash | Message |
|------|---------|
| a37570cf | test(06-40): add failing tests for the history of a rule |
| 75201507 | feat(06-40): answer when a rule changed |
| fa769886 | test(06-40): add a failing end-to-end case for the history of a rule |
| 0f5817cf | feat(06-40): ask for the history of a rule |
| 57ef6cb5 | test(06-40): cover a shared folder that git refuses and a small budget |

## Checks

- Task 1 verify (rule, concepts, in-force, ste100 tests): 82 pass, 0 fail. typecheck and lint clean.
- Task 2 verify (timeline-e2e, schema, cli, ste100, docs-reference tests): 109 pass, 0 fail. schema:check, typecheck and lint clean.
- All tests of code-map, rulebook, guide, cli, mcp-shim and host: 2267 pass, 0 fail.
- RED evidence for both tasks: RED_EVIDENCE_OK. The full suite was not run.

## For plan 06-42

**The answer** (`data.result`): `rule`, `holds` (`current`, `committed`, `none` or null), `path`, `uncommitted`,
`changes`, `total`, `cursor`, `gaps` (`code`, `about`, `text`). A change has `id`, `date`, `text_ref`, `cut`, `keys`,
`words`, `file` (`added`, `removed` or `moved`) and `unreadable`. The subjects are in `untrusted_text`.

- `keys`: `status`, `approval`, `lifecycle`, `check`, `approved_way`, `platforms`, `sources`, `generated`, `profile`,
  `confirmation`, `other_keys`. `keys` and `words` are null where Atlas cannot compare.
- `changes: null` with `total: null` means that the history is not known. It is not an empty history.

**Parity:** one case exists (`ask history --rule repo/logger` equals the tool text). Still needed: `--rule` with
`--cursor`, `environment-profile`, and an answer that is only a gap.

**The pages of docs must say:** the argument `rule` in the input table of `docs/reference/mcp.md` (not written by this
plan; `cli.md` has the flag); the fields and keys above; the gap codes `rule_*`; how an id is given (`repo/`, `shared/`,
`atlas/`, `environment-profile`); and the limits below.

## Limits

- The list starts at the commit that added the file. A rule that was removed and added again shows the newer file only.
  A rule that got a new name starts at the new name.
- A rule that a commit removed, and that the working tree does not have, is `rule_not_found`.
- Exceptions and lowered rules have no history through `rule`.
- Merge commits are not listed. `merges_not_listed` comes where the last commit holds another version than the newest row.
- In a shallow clone, the commit at its edge has `keys` and `words` null.
- A change of white space only, in a code block of the text too, is not a change of words.
- A shared folder without its own `.git`, or one that is the home folder, has no history. The gap says so.
- Where the settings file can not be read, the gap for a shared rule says that the settings name no folder.
- A walk goes back to the start of the file. In a very large history the 30 s deadline can end it (`history_cut`).

## Deviations from Plan

1. **[Rule 1 - Bug] `walk` in place of `timeline`.** A scratch repository showed that `git log --follow` gives a new
   rule file the commits of a nearly equal one. The test `a rule that a nearly equal file came from has only its own
   commits` holds this. No new git form.
2. **The id is turned into its file in `src/code-map/history/rule.ts`**, with `ruleFile` of the Rulebook, and not in
   `src/host/code-map.ts` as the plan's key link says. Thus the unit tests of `ruleHistory` cover it.
3. **[Rule 3] One loader of a commit's bundle.** It moved to `src/rulebook/bundle/places.ts`, and `src/host/rules.ts`
   calls it. `isId` and `readConfirmed` are now exported.
4. Files beyond the plan's list: `timeline.ts` (three cursor helpers exported), `ask.ts` (the refusals), `host.ts`,
   `mcp.test.ts`, `ste100-inventory.ts`.

## Fixtures

Approved rules in made-up repositories are approvals written by hand (`verified` by `human:owner-id`, fixed dates), as
`src/host/rules.test.ts` does. The profile fixtures hold plainly made-up text where a confirmation has its keys, so no
confirmation stands there. No `rules approve` or `profile confirm` was run, and `okf/` was not changed.

## Texts (reviewer result: open)

The 10 `HISTORY_GAPS` sentences from `rule_not_found` to `rule_same`; `RULE_TEXTS.builtin_version`; the description of
`rule` in the question schema; `RULE_RULES` in `ask.ts`; the usage line of `ask`; the changes in `docs/reference/cli.md`.

## Later work

- See `deferred-items.md`: `paths` of `atlas_history` follows copies too.
- The description of the tool `atlas_history` and the server instructions do not name `rule`. Only the argument does.

## Known Stubs

None.

## Self-Check: PASSED

The created files exist, and the five commits are ancestors of HEAD.
