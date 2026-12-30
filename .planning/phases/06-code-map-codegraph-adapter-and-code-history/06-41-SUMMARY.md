---
phase: 06-code-map-codegraph-adapter-and-code-history
plan: 41
subsystem: code-map
tags: [code-map, identity, contract, worktree, freshness, e2e]

requires:
  - phase: 06-code-map-codegraph-adapter-and-code-history
    provides: "plan 06-32 (answers by kind), plan 06-35 (the state of a back-end and the gap `stale`), plan 06-01 (awake and asleep worktrees)"
provides:
  - "`defineIdentityContract(label, make)`: the identity contract that each back-end of the Code Map has to pass"
  - "`foreignIdsIn(value)`: finds an id of codegraph in an answer, a field name or a cursor"
  - "End-to-end cases over two worktrees, branches, edits and watchers"
affects: [06-42, 06-49, codegraph adapter]

actuals:
  # chars/4 of the diff only, so there is no `basis` line.
  tokens: 11793
  tasks: 2
  commits: 3
plan_head_before: fa66d5c376aa169417f3c4d374762dac5be4fe2a
plan_head_after: 7c36f8a93cdabeaaa42ef9fa00121d2c4f5d7c7c

tech-stack:
  added: []
  patterns:
    - "A contract takes its subject from outside, with what that back-end can know less of (`BackEndKnows`)"
    - "An end-to-end case holds `git ls-files` to keep a look at a worktree unfinished, and drives the file watcher by hand"

key-files:
  created:
    - src/code-map/identity/contract.ts
    - src/code-map/identity/identity.test.ts
    - src/code-map/__fixtures__/identity/files.json
  modified:
    - scripts/code-map-e2e.test.ts
    - .planning/WINDOWS.md

key-decisions:
  - "After `git switch`, an answer of the old state must carry the gap `stale` and the degraded code `stale`; `reconciling` is for a worktree that wakes"
  - "A symbol without a name (an anonymous default export) has the identity of its place, which is its file: the grammar tier gives no symbol for it"
  - "One case stays `todo`: a new file that the watcher has not reported gives an old answer with no mark"

requirements-completed: [MAP-07]

coverage:
  - id: D1
    description: "One identity contract (rename, move, overloads, same name in two files, order, re-index, every kind of question), passed by the alpha back-end"
    requirement: "MAP-07"
    verification:
      - kind: integration
        ref: "node --test src/code-map/identity/identity.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "The contract fails for a back-end that gives its own ids, also in a nested field, in longer text and in a cursor"
    requirement: "MAP-07"
    verification:
      - kind: unit
        ref: "src/code-map/identity/identity.test.ts#the check of the contract for ids of a back-end"
        status: pass
    human_judgment: false
  - id: D3
    description: "A question during a re-index gives for each file the old state or the new one"
    requirement: "MAP-07"
    verification:
      - kind: integration
        ref: "node --test src/code-map/identity/identity.test.ts"
        status: pass
    human_judgment: true
    rationale: "The plan says one state. The Indexer commits file by file, so one answer over many files can hold files of both states. The contract asserts one state for each file only."
  - id: D4
    description: "Two worktrees get their own answers at the same moment; a commit, a change of branch and an edit reach a later answer and leave the other worktree as it was"
    requirement: "MAP-08"
    verification:
      - kind: e2e
        ref: "scripts/code-map-e2e.test.ts#two worktrees get their own answers at the same moment"
        status: pass
      - kind: e2e
        ref: "scripts/code-map-e2e.test.ts#a commit, a change of branch and an edit in one worktree reach its answer and leave the other as it was"
        status: pass
    human_judgment: false
  - id: D5
    description: "The next answer after a change is at the new state or says that it is not"
    requirement: "MAP-08"
    verification:
      - kind: e2e
        ref: "scripts/code-map-e2e.test.ts#after git switch the next answer is that of the new branch or is marked stale"
        status: pass
      - kind: e2e
        ref: "scripts/code-map-e2e.test.ts#before the watcher reports a change of files that Atlas holds, the answer names them as changed"
        status: pass
      - kind: e2e
        ref: "scripts/code-map-e2e.test.ts#before the watcher reports a new file, the answer does not look current"
        status: fail
    human_judgment: true
    rationale: "Not met for a new file that the watcher has not reported. The team must decide between a listing of the worktree at each question and a documented limitation."
  - id: D6
    description: "An empty worktree, two worktrees at one commit, two changes in quick order, and one watcher for each awake worktree"
    requirement: "MAP-08"
    verification:
      - kind: e2e
        ref: "node --test scripts/code-map-e2e.test.ts"
        status: pass
    human_judgment: false

duration: 15min
completed: 2026-12-30
status: complete
---

# Phase 06 Plan 41: One identity contract, and answers for each branch and worktree Summary

**The Code Map now has an identity contract that the alpha back-end passes, and end-to-end cases that show each worktree gets its own answers; one gap stays open for a new file that the watcher has not reported.**

## Performance

- **Duration:** about 15 min (from the creation of the worktree)
- **Completed:** 2026-12-30
- **Tasks:** 2
- **Files:** 4 test and fixture files, and one line in `.planning/WINDOWS.md`

## Accomplishments

- `defineIdentityContract` states what identity keeps and loses. The alpha back-end passes it with no change to source code.
- The contract looks at each string of each answer for the three forms of a codegraph id: `<kind>:<32 hex>`, `file:<path>` and `route:<path>:<line>:<METHOD>:<route>`. It also decodes cursors.
- `atlas_impact` through the real MCP server gives each worktree its own users, at the same moment and after a commit, a change of branch and an edit.

## Task Commits

1. **Task 1: The contract** - `093ab980` (test, RED: 14 of 14 fail over a fake back-end), `bca6004e` (test, GREEN)
2. **Task 2: Branches and worktrees** - `7c36f8a9` (test)

There is no `feat` commit: each task added tests only, and no source code had to change.

## Verification

| Command | Result |
|---|---|
| `node --test src/code-map/identity/identity.test.ts src/lint/boundaries.test.ts` | 181 pass, 0 fail |
| `node --test scripts/code-map-e2e.test.ts` | 14 pass, 0 fail, 1 todo |
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |

`npm test` was not run.

## Open Gap (the one `todo` case)

Case: `before the watcher reports a new file, the answer does not look current`.

After `git switch` to a branch that only adds a file, an answer that comes before the watcher reports the change is the old one and has no mark: no gap `stale`, no degraded code and no `incomplete`. An uncommitted new file does the same. A change to a file that Atlas holds is marked, because the text search compares its hash.

The fault is **not** in `src/host/code-map.ts`. The Indexer and the Tenant learn of a new file only from the watcher (`readingNow`, `src/tenant/create.ts`). A back-end cannot list the files of a worktree: `ReadView.text` gives only `readText` and `hashPaths` (`src/tenant/types.ts`). Plan 06-35 recorded this short window for `status`.

Plan 06-42 says that no case stays `todo`, but its file list does not include `src/tenant` or `src/indexer`. A decision is necessary before that plan runs.

## Deviations from Plan

**1. Acceptance criterion of Task 2 not met.** The plan permits a `todo` mark only for a fault in `src/host/code-map.ts`. One case has the mark for a fault in the Indexer and Tenant state. The other choices were to delete the case or to make it weaker, and both hide the fault.

**2. No RED commit in Task 2.** The behaviour that the cases show was there before. The one case that fails is the `todo` case.

**3. A check edit with a script.** During Task 1, `contract.ts` had a temporary `sed` edit to count the states seen during a re-index. It was restored from a copy and is in no commit.

## Limitations

- **One state across files (D3).** A question during a re-index can see some files new and some old.
- **Anonymous default export.** Its identity is its file, not a symbol.
- **No log or metric check.** The Code Map writes none, so the contract looks at answers and `status`.
- A question for the symbol `Box.open` still gives `not_found` (known since plan 06-32, not in this plan).

## Next Phase Readiness

For the codegraph adapter (plan 06-49):

- Call `defineIdentityContract('codegraph', make)`. `make(files)` returns `{ backEnd, alpha?, worktree, knows, write, move, reindex(scope?), close }`.
- From 06-RESEARCH.md, set `knows` to `{ functionOverloads: 'implementation', methodOverloads: 'each' }`. The contract did not run against codegraph, so this is not verified.
- Names that codegraph joins with `::` must reach the answer with dots. The contract rejects `::` in a `qualifiedName`.

## Self-Check: PASSED

The 3 created files and the 3 task commits are there. The coverage block parses with no error (6 entries). D3 and D5 need a person.
