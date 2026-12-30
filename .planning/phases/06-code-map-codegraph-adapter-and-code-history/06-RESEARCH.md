# Phase 6: Code Map, codegraph Adapter and Code History - Research

**Researched:** 2026-12-29
**Domain:** code graph back-ends (the alpha indexer and codegraph 1.6.7), git history, worktree lifecycle, gsd-core capability, TypeScript 7, ASD-STE100 text rules
**Confidence:** HIGH for the codegraph trials, MEDIUM for the design recommendations

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

#### Order of the work
- **D-01:** Phase 6 stays one phase, cut into ordered blocks: worktrees first; then the Code Map and history; then codegraph; then the planner contribution and the evaluation. The STE100 work and the TypeScript 7 work run beside them. Each block is usable and is merged on its own.

#### Worktrees (ADR 65)
- **D-02:** A new or forgotten worktree of a repository that somebody built is indexed at the first question that names it. The answer says that this is not finished. A repository that nobody built is never touched. This answers open question 2 of ADR 65 for planning.
- **D-03:** A worktree falls asleep after 30 minutes without a request.
- **D-04:** Atlas forgets its own data for a worktree whose folder still exists after 14 days without a request. It never deletes, prunes or unlocks the worktree.
- **D-05:** The first question to a sleeping or new worktree waits a short, bounded time. If Atlas is not done by then, it answers with what it has and says `reconciling`.

#### codegraph on the machine
- **D-06:** codegraph is not installed with Atlas. A person runs one command that fetches exactly the locked version. Until then the alpha back-end answers, and `status` says that codegraph is not installed. — **Reversibility:** costly — the command name is published in the docs and in people's setup scripts.
- **D-07:** Atlas's codegraph database lies in a folder inside each worktree. It is kept out of git through the local `.git/info/exclude`; no tracked file changes.
- **D-08:** Atlas uses its own folder name. It never opens, changes or deletes a `.codegraph` folder that belongs to the person's own codegraph.
- **D-09:** Until the team has read the evaluation, the alpha back-end answers TypeScript questions and codegraph shadows it when it is installed. Kinds of question that the alpha cannot answer, such as routes, go to codegraph.
- **D-10:** The shadow run repeats only a sample of the questions, in idle time, and stops as soon as a real request arrives. A user setting turns it off.
- **D-11:** When codegraph fails during use, the alpha back-end answers where it can and the answer names the back-end that failed. Atlas tries codegraph again a limited number of times, and `status` shows the reason.
- **D-12:** When the next codegraph version fails the breakage check, Atlas keeps the locked version, records what failed and drafts feedback for upstream. A person approves before anything is posted.

#### Touch and history answers
- **D-13:** `atlas_impact` returns the full `touch` answer and `atlas_history` starts to work. No new tool name is added. `code_impact` stays as the old alias, and the CLI gives the same answers. — **Reversibility:** costly — tool names and answer shapes are read by agents and by gsd-core.
- **D-14:** A `touch` answer lists files that use the target directly first, then affected tests, then more distant files, then subsystems and SDK uses.
- **D-15:** When a list of users may be incomplete, one line at the top says so and why, and names the files or lines to check by text search.
- **D-16:** A "when did this change?" answer shows the latest 10 commits, newest first, with id, date and first message line. It gives the total when it is known and a way to ask for more. It leaves out author names.

#### gsd-core's planner
- **D-17:** The planner gets a short brief of a fixed size: the rules that apply, the most affected files and tests, SDK warnings, and how to ask Atlas for more.
- **D-18:** When a phase names no files or symbols yet, Atlas gives the rules and says that it made no blast radius because no target was named. It does not guess targets from the text.

#### Evaluation
- **D-19:** The commit cases come from gsd-core and gsd-atlas only. This answers open question 1 of ADR 60 for this phase.
- **D-20:** The owner reads the keys of the first twenty cases, and the files taken out as generated, before any number is reported. The agent prepares a short sheet for each case. The plan stops at a checkpoint until then.

#### ASD-STE100 for text that agents read
- **D-21:** The owner's direction, verbatim: "incorporate ASD-STE100 in all AI facing markdown, whether its a skill or command, we must use STE100 (https://www.asd-ste100.org) this includes previously written things in the earlier phases, must be updated as part of this phase".
- **D-22:** It covers both skills in `skills/`, `.claude/CLAUDE.md`, every new skill or command file, the MCP tool descriptions and hook messages in the code, and the files in `okf/`. New and existing text alike.
- **D-23:** A test checks what a script can measure. A reviewer checks word choice against the standard. Only text that passed both is called conformant.
- **D-24:** The reference is ASD-STE100 Issue 9 (2025-01-15). The owner's copy is in the owner's Downloads folder and stays outside the repository; public summaries may be used as well. The repository holds only Atlas's own wording of what it checks, and no rule text, dictionary entry or example from the standard. — **Reversibility:** one-way — the repository is public, so text pushed once cannot be taken back, and ASD forbids reproduction without written permission.

#### Folded work
- **D-25:** Whether TypeScript 7.x or 6.0.3 is the bundled compiler is decided after a trial of both on gsd-core. Projects that have 7.x use their own 7.x either way. The owner approves the version before any dependency changes.
- **D-26:** A user setting names a lowest and a highest port for the hook port. The port stays random inside that range, and nothing changes without the setting. Repository settings cannot set it.

### Claude's Discretion

CONTEXT.md has no discretion section. It has this one instead.

#### Left to research and planning
No choice was handed over as "you decide". These points were not discussed and are open: the length of the wait in D-05; the share of questions and the user setting in D-10; the number of retries in D-11; the size of the brief in D-17; the names of the install command, the database folder and the settings; what happens when a saved port lies outside a range that is set later, and when no port in the range is free.

#### Folded Todos
- **Host and code map: work left after Phase 5** (`2026-12-25-host-and-code-map-after-phase-5.md`): double indexing on a branch switch, a full rehash when nothing changed, a damaged git index that is not told, and the rest of that file. Most of it lies in the code that the worktree block changes.
- **Move the precise tier to TypeScript 7** (`2026-12-23-move-the-precise-tier-to-typescript-7.md`): see D-25. It touches the refiner of MAP-10.
- **Add an allowed range setting for the hook port** (`2026-12-22-add-an-allowed-range-setting-for-the-hook-port.md`): see D-26.

### Deferred Ideas (OUT OF SCOPE)

None. The owner's additions were taken into this phase.

Reviewed todos, not folded:
- **Known gaps of the Node rules after Phase 5** — work on the Rulebook, not the Code Map.
- **Questions for the team after Phase 5** — each needs a decision of the team first.
- **Texts to correct, and what the next release needs** — belongs to the next release.
- **Offline embedding retrieval spike** — research outside this phase.
- **Windows support after the initial alpha** — postponed by the team.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description (short; full text in REQUIREMENTS.md) | Research support |
|----|---------------------------------------------------|------------------|
| FOUND-05 | long-lived `start(spec)` with the same gate | area A, T1 |
| FOUND-08 | all agent-read text follows ASD-STE100 | area H |
| FOUND-09 | hook port range setting | area G |
| MAP-01 | `touch(target)` with all sections and gaps | area C |
| MAP-02 | all question kinds and `status` | area C |
| MAP-03 | codegraph only through the adapter, one locked version | areas A, C |
| MAP-04 | codegraph out of process on its own Node | area A, T1 |
| MAP-05 | tracking, update check, watcher off; database out of git; nothing leaves | T2, T7, security finding |
| MAP-06 | routing table and shadow | area C |
| MAP-07 | Atlas identity only | T4, T5, area C |
| MAP-08 | current on every branch and worktree | T1, T3, areas B, C |
| MAP-09 | throw-away overlay | area C |
| MAP-10 | compiler refiner over any back-end | areas C, F |
| MAP-13 | breakage check of the next version | area C, T4, T6 |
| MAP-14 | Working Set: awake, asleep, forgotten | area B |
| MAP-15 | forget by comparing with git | area B |
| MAP-16 | index a new worktree at first question | area B, T3 |
| MAP-17 | drop nested-worktree events by path | area B |
| MAP-18 | compiler answers stored once | area B |
| MAP-19 | reference lists complete or say so | T5, area C |
| MAP-20 | project's own TypeScript 7 | area F |
| HIST-01 | when did this change | area D |
| HIST-02 | what changed since commit or session | area D |
| HIST-03 | when did this rule change | area D |
| HIST-04 | git history through the allowlist, one walk | area D, T8 |
| INTG-02 | gsd-core capability manifest | area E |
| INTG-03 | planner gets rules, blast radius, tests, SDK warnings | area E |
| EVAL-01 | alpha against codegraph, evidence | T3, T6, areas C, I |
| EVAL-05 | commit cases | T8, area I |
</phase_requirements>

## Summary

codegraph 1.6.7 works as Atlas needs it as a library in a child process on its own Node: nothing but the protocol on stdout, no daemon, no watcher, no network call, a database that repairs itself after a kill, and `sync` on a database copied from a sibling worktree gives the same graph as a fresh index. Its costs shape the design: a full index of gsd-core takes about 36 s and 3.5 GB, a one-file sync about 6 s (about 1 s when the synthesis pass is held back), and each worktree's database is about 340 MB.

Two findings change the plan. First, codegraph runs `git` itself and, unhardened, ran a repository's `core.fsmonitor` and filter programs; the child needs the same git environment as Atlas's own reads. Second, history needs `--no-show-signature` beside the two flags the requirement names, or `git log` can run a repository program.

Much of the Code Map can be built from what exists: the Query module, the follower overlay, the git gate and the module pattern. The new parts are `start(spec)`, the Working Set, `src/code-map/` with the codegraph adapter, the completeness line for reference lists, a shaped `log` rule, a session start record, the capability folder, a second compiler worker for TypeScript 7.1, and the STE100 test.

**Primary recommendation:** keep the block order of D-01; in the codegraph block, start with `start(spec)`, the hardened child environment and the install command, with the marker-script and network-denied tests before any query work.

## Architectural Responsibility Map

| Capability | Primary | Secondary | Note |
|------------|---------|-----------|------|
| Tool and CLI surfaces | adapters (`mcp-shim`, `cli`, hooks) | Guide | adapters import only `host-client` |
| Question answering, routing, identity, gaps | Code Map (new) | Query (alpha back-end) | back-end ids stop here |
| Worktree effort | Tenant (Working Set) | Indexer | one place starts and stops work |
| codegraph process | Command Runner | codegraph adapter | every start goes through the gate |
| Git history and the walk | Source Tree | Command Runner | cached per commit |
| Judging SDK uses | Rulebook | | the Code Map only reports them |
| Shadow counts | Metrics | Governor | local counts only |
| Planner brief | Host | gsd-core capability | fixed fragment plus read-only command |

## Trials of codegraph 1.6.7

All trials ran on macOS arm64 with the published bundle `@colbymchenry/codegraph-darwin-arm64@1.6.7`, unpacked in `<scratch>/`, on a fresh clone of gsd-core at commit `a6553810a5df934d7bf37b6e3c09c73bae7c2f76` (5,032 tracked files; 2,323 indexed) and on small fixture repositories. The library ran in a child process on the bundle's own Node v24.22.1 with `--liftoff-only`, with `DO_NOT_TRACK=1`, `CODEGRAPH_TELEMETRY=0`, `CODEGRAPH_NO_UPDATE_CHECK=1` and `CODEGRAPH_DIR=.codegraph-atlas`. All figures are single runs on one machine. Treat them as sizes, not as benchmarks. Tag for every row in this section: `[VERIFIED: trial run this session]`.

The scripts are in `<scratch>/phase6-research/scripts/` (`host.cjs`, `trial-*.sh`, `cases.mjs`, `fingerprint.cjs`). The scratch folder can be cleared by a reboot.

### T1. The host process

| What was run | What was seen |
|--------------|---------------|
| `init` and `indexAll` through a JSON-lines child | Nothing on stdout but the protocol lines, nothing on stderr. Library load 26 to 65 ms, ready about 50 ms after spawn, 60 MB RSS. |
| Open and no-change sync of an indexed gsd-core | Open 115 to 160 ms; sync 390 to 680 ms; 100 to 150 MB RSS. |
| stdin closed while an index ran | The library does not notice. The index ran to its end (24 s) and the process exited 0. The host has to decide what end of input means. |
| `kill -9` during a full index (at 6 s and 18 s) | A `codegraph.lock` stays. The next `open` and `sync` work. Counts equal a full index. The repair sync takes about as long as a full index (31 to 34 s) and up to 2.8 GB RSS. `getIndexState()` reads `indexing` until then. |
| `kill -9` during a one-file sync (0.25, 0.35, 0.45, 0.6, 0.8, 1.5, 3.5, 5 s) | A lock stays. The next `sync` repairs: files, nodes, edges and unresolved references equal a fresh index of the same files at every kill time. `getIndexState()` reads `complete` at once, also when 274 references were still pending, so the state field does not show an interrupted sync. |
| A second process syncing while one indexes | `open` and `getStats` work; `sync` fails with `LockUnavailableError: ... locked by another process (PID n)`. |

What it means for the plan:
- The host protocol is safe on stdout as long as the host never passes `verbose: true` to the library (the bundle then writes `console.log` lines, `lib/dist/index.js` and `lib/dist/extraction/index.js`).
- On end of input the host closes the database and exits after the current call, or exits at once; both leave a database that repairs itself.
- After any unclean end, run `sync` before trusting the database. Do not use `getIndexState() === 'complete'` alone. Also treat `getPendingReferenceCount() > 0` as not current.
- One writer per database. Atlas must hold one child per worktree database, never two.

### T2. The database folder

| What was run | What was seen |
|--------------|---------------|
| `CODEGRAPH_DIR=.codegraph-atlas` beside a decoy `.codegraph/` | The decoy folder's content and modification times were unchanged. |
| Files written | `.codegraph-atlas/.gitignore` (content `*` and `!.gitignore`), `codegraph.db`, `codegraph.db-wal`, `codegraph.db-shm`, and `codegraph.lock` while a write runs. Nothing under `HOME`. |
| `git status` before an exclude entry | `?? .codegraph-atlas/.gitignore`: the folder shows as untracked, because the ignore file un-ignores itself. |
| `/.codegraph-atlas/` added to the main checkout's `.git/info/exclude` | `git check-ignore -v` in a linked worktree names that line; linked worktrees show no untracked file. |
| A linked worktree nested under `.claude/worktrees/` | A following sync of the main checkout added no files: the library skips linked worktrees. |
| Source file planted inside the decoy `.codegraph/` | It WAS indexed. |

What it means for the plan:
- One line in the common git directory's `info/exclude` covers every worktree of the repository. Write it once per repository, and only if it is not there.
- Use the folder name `.codegraph-atlas`. The bundle's `isCodeGraphDataDir` treats every name that starts with `.codegraph-` as a codegraph data folder (`lib/dist/directory.js`), so a 1.6.7 codegraph of the person skips it too. Whether the person's older version does so was not checked.
- The sibling `.codegraph/` is kept out of Atlas's index by that folder's own `.gitignore`, not by its name. A real one holds only database, log and pid files, which are not source files, so nothing from it is indexed in normal use.

### T3. `sync` on a database seeded from a sibling worktree

The database of the main worktree was copied into a linked worktree at another commit, then synced, then compared with a fresh index of the same worktree (multiset comparison of files, nodes without row ids or times, edges and unresolved references).

| Files that differ between the two commits | Seeded sync | Fresh index | Result |
|------|------|------|------|
| 0 | 1.2 s, 336 MB | 35.3 s, 3.6 GB | identical |
| 1 | 1.1 s, 430 MB | 40.2 s, 3.1 GB | identical |
| 1,460 (462 modified, 12 added, 67 removed source files) | 81.9 s, 1.8 GB | 41.7 s, 3.3 GB | identical |
| 2,822 (893 modified, 165 added, 530 removed) | 79.8 s, 2.6 GB | 22.4 s, 3.6 GB | identical |

No absolute root path is stored in any text column of `nodes`, `edges`, `files`, `project_metadata` or `unresolved_refs`.

The only difference in the comparison was the planted decoy file of T2.

What it means for the plan:
- Seeding works and the database is relocatable. A copy from a sibling is worth it when few files differ, and is worse than a fresh index when many do. Recommend: seed from the sibling whose HEAD differs from the new worktree's HEAD in the fewest indexable files, and index fresh above a limit of about 200 changed source files (`git diff --name-only` between the two commits, filtered to indexable suffixes). The limit is an estimate between the measured 1 and 462 files. `[ASSUMED]`
- Copy the database with no writer on it: close the sibling's child first, or use the SQLite backup call. Copy `codegraph.db` only after a close, when no `-wal` file is left.
- Record in EVAL-01 that seeded `sync` works, with the two-sided result above.

### T4. Node ids and identity

Format: `<kind>:<32 hex>`, where the hash is `sha256(filePath:kind:name:line)` (`lib/dist/extraction/tree-sitter-helpers.js:47-54`). File nodes are `file:<path>`; route nodes are `route:<path>:<line>:<METHOD>:<route>`. Qualified names join with `::` (`Box::area`, `outer::obj::go`) and carry no path.

| Change | Effect on ids |
|--------|---------------|
| A line added above everything in one file | every symbol of that file changes id (26 of 49 fixture ids stayed) |
| File moved | ids change |
| Symbol renamed | new node |
| Function overloads | one node, for the implementation |
| Method overloads | one node per signature, same qualified name, different signature and line |
| Getter and setter | two nodes with the same qualified name |
| Same name in two files | two nodes; calls bound to the right one through the import or alias |
| Incremental sync after line add, move and rename | nodes and edges equal a fresh index |

What it means for the plan: never store or expose a codegraph id. Map each result to Atlas identity (ADR 6 decision 6) from `(filePath, qualifiedName with '::' changed to '.', mapped kind, overload discriminator from the ordinal among same-name siblings by start line, or the signature)`. Atlas has no `enum_member`, `import`, `route` or `file` symbols, so those nodes map to a file location, not to a symbol.

### T5. Kinds

The declared lists, from `lib/dist/types.d.ts` of 1.6.7:

- Node kinds: `file`, `module`, `class`, `struct`, `interface`, `trait`, `protocol`, `function`, `method`, `property`, `field`, `variable`, `constant`, `enum`, `enum_member`, `type_alias`, `namespace`, `parameter`, `import`, `export`, `route`, `component`, `union`.
- Edge kinds: `contains`, `calls`, `imports`, `exports`, `extends`, `implements`, `references`, `type_of`, `returns`, `instantiates`, `overrides`, `decorates`, `navigates`.
- Edge provenance: `tree-sitter`, `scip`, `heuristic`.

Atlas's kinds, read from the source:
- Symbol kinds of the TypeScript grammar (`src/precise-resolver/typescript/identity.ts:90-108`): `function`, `constant`, `variable`, `class`, `interface`, `type`, `enum`, `namespace`, `method`, `property`.
- Predicates (`src/facts/file-facts.ts:10-27`): `'defines'`, `'contains'`, `'imports'`, `'reexports'`, `'calls'`, `'references'`, `'extends'`, `'extension_of'`, `'implements'`, `'conforms_to'`, `'overrides'`, `'tested_by'`, `'emitted_as'`, `'cites_adr'`, `'uses_sdk_symbol'`, `'targets_platform'`.
- Reference kinds (`src/facts/file-facts.ts:39`): `'call'`, `'new'`, `'read'`, `'type'`, `'heritage'`, `'member'`.

Suggested mapping for the adapter:

| codegraph | Atlas |
|-----------|-------|
| `function`, `class`, `interface`, `enum`, `namespace`, `method`, `constant`, `variable` | same name |
| `type_alias` | `type` |
| `field`, `property` | `property` |
| `calls` | `calls` |
| `instantiates` | reference of kind `new` |
| `imports` | `imports` |
| `references` | `references` |
| `extends`, `implements`, `overrides` | same name |
| `contains` | `contains` |
| `exports`, `type_of`, `returns`, `decorates`, `navigates` | no counterpart; pass through only as codegraph's own section |

Behaviour seen that a shadow comparison has to handle:
- `interface-impl` edges come as `calls` with provenance `heuristic` (`Shape::area -> Box::area`), not as `overrides`. Leave `heuristic` edges out of a caller comparison, or count them apart.
- `new Box()` gives both `instantiates` and `references`.
- Route nodes look like `GET:/users/:id` with a `references` edge to the handler.
- Members of a TypeScript `namespace` came out as plain functions with no namespace prefix.
- An anonymous default export has no node. A top-level call in a test file is attributed to the file node.
- Missed with no sign: a member read through a module variable (`a.LIMIT`) and a call through a computed `require(name)`. This matters for MAP-19: codegraph does not say that such places exist, so the adapter cannot either. Atlas's own gap line has to come from Atlas's own facts, or from a text search.

### T6. Cost on gsd-core

| Case | Wall time | Max RSS | Note |
|------|-----------|---------|------|
| Full index, default workers | 35.6 s (105 s user) | 3.5 GB (4.4 GB footprint) | memory pressure level went from 1 to 2 |
| `CODEGRAPH_PARSE_WORKERS=1`, `CODEGRAPH_NO_PARALLEL_RESOLVE=1` | 76.8 s | 1.8 GB | same counts |
| `PARSE_WORKERS=2`, no parallel resolve | 68.9 s | 2.0 GB | same counts |
| `PARSE_WORKERS=2`, `CODEGRAPH_RESOLVE_WORKERS=2` | 51.0 s | 2.5 GB | same counts |
| No-change sync, new process | 0.4 to 0.7 s | 150 MB | |
| One changed file, new process, full scan | 6.0 to 7.0 s | 1.0 to 1.2 GB | |
| One changed file, new process, `sync({paths})` | 5.4 to 6.1 s | 1.0 to 1.1 GB | |
| One changed file, long-lived host | 5.4 to 6.9 s | 0.7 to 1.0 GB held | stays about 0.9 GB when idle; `releaseMemory()` and `close()` free little |
| One changed file, long-lived host, `CODEGRAPH_SYNTH_MIN_INTERVAL_MS` set | 0.9 to 1.1 s | about 1 GB | the synthesis pass runs later; after it the graph equals a fresh index |

Contents: 53,569 nodes, 259,590 edges, database 333 MB plus a 67 MB WAL.

What it means for the plan:
- The database (about 340 MB per worktree) is far larger than the Atlas store's growth per worktree. Twelve worktrees are about 4 GB. MAP-14 and MAP-15 must delete it with the worktree's state, and build it only when a question needs it.
- A full index needs memory in the gigabytes. Run one codegraph index at a time on the machine, set `CODEGRAPH_PARSE_WORKERS=2` and `CODEGRAPH_RESOLVE_WORKERS=2`, and run it through the Governor in the `indexing` or `maintenance` class (there is no separate background class).
- Most of a one-file sync is the synthesis pass (about 5 of 6 seconds). Set `CODEGRAPH_SYNTH_MIN_INTERVAL_MS` (allowed 1000 to 86400000, `lib/dist/index.js`; recommend 60000) in the host's environment, and keep the child alive while the worktree is awake. The hold applies only after the first synthesis of a process.
- The resident memory stays near 1 GB after a sync with changes. End the child when its worktree sleeps, and also after a few idle minutes, since a fresh start costs about 0.2 s.
- A codegraph sync does not fit inside a short question-time wait. Sync it in the background. A question routed to codegraph answers from the last synced state and says `reconciling`.

### T7. Switches and network

| What was run | What was seen |
|--------------|---------------|
| `init`, `indexAll`, `sync` under `sandbox-exec` with `(deny network*)`, checked first by a control connect that failed with `EPERM` | All succeeded, on the fixture and on the full gsd-core clone, same counts. |
| The same runs with a preload that logs every socket connect, listen, DNS lookup, `http`, `https`, `tls`, `dgram` and `fetch` call in every thread | 0 attempts; the preload loaded in all 24 threads of the large run. |
| `nm -u` on the native kernel module | no socket, connect or name lookup imports |
| `cg.watch()` with and without `CODEGRAPH_NO_WATCH=1` | without: returns true and leaves an `FSEventWrap`; with: returns false and starts nothing |
| The library used directly | no daemon pid file or socket was written; only the MCP server code of the bundle uses a daemon |

What it means for the plan:
- The library path needs no daemon switch: nothing in it starts a daemon. Set `CODEGRAPH_NO_WATCH=1` as a second guard and never call `watch()`. Set `CODEGRAPH_NO_DAEMON=1` as well; it costs nothing and covers a future version. `CODEGRAPH_NO_WATCH` is read in `lib/dist/sync/watch-policy.js`.
- The network-denied test can be a plain run of the adapter under the preload of this trial (`scripts/nettrap.cjs` in the scratch folder) or under `sandbox-exec` on macOS. The preload is portable to Linux CI; `sandbox-exec` is not.
- A library load sends nothing. This covers the library path only, not codegraph's CLI or MCP server, which Atlas must not start.

### Security finding: codegraph's own git calls run repository programs

The library runs `git` itself (`lib/dist/extraction/index.js`: `ls-files`, `diff`, `rev-parse`, `config`, `check-ignore`, `cat-file`) and adds only `GIT_OPTIONAL_LOCKS=0` to the environment.

| What was run | What was seen |
|--------------|---------------|
| Fixture with `core.fsmonitor` and `filter.evil.clean` set to a marker script; plain `init` and index | the script ran 12 times |
| Plain `sync` | 10 times |
| With `GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_n`/`GIT_CONFIG_VALUE_n` setting `core.fsmonitor=false`, `core.hooksPath=/dev/null`, the filter's `clean`, `smudge`, `process` empty and `required=false`, plus `GIT_OPTIONAL_LOCKS=0`, `GIT_ALLOW_PROTOCOL=none`, `GIT_NO_LAZY_FETCH=1` | 0 times; the index was complete |

What it means for the plan (this is a blocker-level item for the adapter):
- The `start(spec)` environment of the codegraph child must carry the same git hardening as `src/command-runner/git-spec.ts`, including one neutralising entry per filter driver that the repository names (`listFilterNames`, `neutraliseFilters`).
- The names are fixed when the child starts. List them again before each sync and restart the child when they change.
- Correction of 2026-12-29, from the package and a trial with git 2.54.0: the library also starts `git status --porcelain --no-renames -z -uall`, and it starts git inside submodules and nested repositories too. `status` runs their clean and process filters, also when the names of the outer repository are switched off. So the names of every repository in the worktree are needed. `diff.external`, `textconv`, the pager, `log.showSignature` and the ssh command are not started by any command of the library; plan 06-44 has the list and the test.
- Give the child a minimal environment, not the person's whole environment.
- A test must plant the marker script and assert it never runs, for `init`, `index` and `sync`.

### T8. Commit cases (ADR 60)

Eight non-merge commits of gsd-core that change 2 to 10 source files, spread over the last 600 non-merge commits (224 of them qualify), put in order, oldest first. A scratch repository fetched only the parent of each case (`git fetch --no-tags --depth 1`, hooks and `core.fsmonitor` off) and checked it out. The codegraph host stayed alive; the alpha back-end ran in process through `composeHost` with its data folders in the scratch folder.

| Step per case | Time |
|---------------|------|
| fetch the parent | 1.1 to 2.0 s |
| checkout | 0.2 to 0.6 s |
| codegraph move (512 to 1,280 files differ) | 19 s for the first full index, then 24 to 50 s |
| alpha move, compiler pass included | 10 s for the first build, then 11 to 16 s |
| whole run, 8 cases | 376 s, driver peak 3.7 GB |

After the run none of the 8 case commits was in the object database, and one commit was reachable from HEAD. After 8 moves the alpha store held about 890 MB and the codegraph folder 390 MB.

What it means for the plan:
- A case costs about 40 to 70 s with both back-ends. A few hundred cases take hours, so run them as a background script that records each case and resumes.
- The isolation of ADR 60 decision 4 works as described: process cases strictly in order, one at a time, finish all answerers for a case before the next fetch, and start a new scratch repository for a second pass. A repeated or out-of-order run in the same repository would leak later commits.
- Assert per case that the case commit is absent (`git cat-file -e` fails).
- The alpha store grows with every snapshot until collection. Use a new store every N cases, or run the collection between cases.
- The nearest earlier parent in ancestry is not always older; keep the order by commit date and keep the absence assertion as the guard.

## Recommendations by area

Line numbers are those of the repository at the research date.

### A. Command Runner `start(spec)` and the codegraph install command (FOUND-05, MAP-04, D-06)

**What exists.** `CommandRunner` has `run` and `stream` (`src/command-runner/spec.ts:99-102`). `stream()` in `real.ts` already gives an output iterable and `kill`, with no default timeout, and `StdinSource` can be an async iterable. `run()` applies a 60 s default timeout. `matchShape` accepts a spec only when executable and every argument match and every environment key is in the shape's own list (`src/command-runner/builtins.ts:35-62`). Shaped built-ins get a minimal environment. `launchDetached` is for the host only.

**Recommended.** Add `start(spec)` returning a handle (`write`, `stdout`, `stderr`, `stop`, `exited`) that goes through the same `decide()` as `run`, with no default timeout, and kills the process tree on `stop` and on host exit. Add one built-in shape for the codegraph host: executable = the installed bundle's `node`, arguments = literal `--liftoff-only`, literal host script path, literal bundle folder. The project folder travels in the first stdin message, as the compiler worker's location does.

The `GIT_CONFIG_KEY_n` names of the git hardening cannot be listed in a `matchShape` environment table. Let the gate reuse `gitConfigChannelAllowed` (`decide.ts:183-211`) for this shape. Do not send the variables over stdin and set them inside the child; the gate could not check them then. This changes the permission rule, so it needs a dated amendment to ADR 4.

**Install command.** `gsd-atlas codegraph install`, run in the person's own process (like the kinds in `CLI_OWN_KINDS`, `src/bin/compose.ts:269`), never by MCP, a hook or the host.
1. Ship a table in the package: codegraph version `1.6.7` and the `dist.integrity` (sha512) of the six platform packages, read once from the registry and committed.
2. `npm pack @colbymchenry/codegraph-<platform>-<arch>@1.6.7 --pack-destination <temp>` through a new built-in shape, with the temporary folder as cwd, so no repository `.npmrc` applies. It keeps the person's proxy and mirror settings.
3. Hash the archive with `node:crypto` and compare with the table. Stop on a difference.
4. Extract with the system `tar` (`-xzf`, `--strip-components=1`) into a new folder under the cache root, `<cacheRoot>/codegraph/1.6.7/<platform>-<arch>/`, then rename into place (`defaultCacheRoot`, `src/fact-store/location.ts:101`).
5. The adapter checks `package.json` of that folder says `1.6.7` before every start (MAP-03).

No codegraph package becomes a dependency of Atlas, and nothing of codegraph's installer runs. The platform packages declare no install scripts.

Platforms published: darwin, linux and win32, each arm64 and x64. No musl build; `status` says codegraph is not available there.

### B. Working Set (MAP-14 to MAP-18, D-02 to D-05)

**What exists.** `beginIndexing` starts every known worktree and `warmStart` starts a compiler for each (`src/tenant/create.ts:541-561`, `:527-535`; called at `:737`). The idle round refreshes every store worktree of the listing (`:684-719`). The fresh port never indexes an unbuilt worktree (`:384-397`). Answers are marked `reconciling` (`:943`) and `stale` (`:946`). In the Indexer: `armIdle` ignores the error of an idle reconcile (`src/indexer/indexer.ts:625-634`, `.catch(ignore)`), `syncNow` drops the overlay of an unlisted worktree at once (`:605-613`).

**Recommended.** A `working-set.ts` in `src/tenant/` with the three calls of ADR 65 (`use`, `tidy`, `status`), filled with "wake" and "sleep" functions from the Indexer, the injected clock and git listing.
- `beginIndexing` and `warmStart` no longer run for every worktree. The Host calls `use(worktree)` for the request's worktree only.
- Store a "built" mark in the Fact Store, so a built repository with no live file list is not `not_indexed` (ADR 65 names ADR 13). This is a store schema step.
- Values: sleep 30 min (D-03), forget after 14 days (D-04), folder-gone grace from the existing `gc.graceMs` setting (`src/host/config.ts:59`; the ADR calls it `lifecycle.grace`).
- D-05 wait: **2,000 ms**, the approved `indexer.ensureFreshWaitMs` (`src/query/types.ts` default). Reusing it keeps one number for "how long a question waits for fresh data".
- MAP-17: drop an event below another listed worktree root by path, before any git call. Use the list the Source Tree already has; refresh it when `.git/worktrees` changes (`watchGitDir`, `indexer.ts:510`).
- codegraph follows the same three calls: build on first question that needs it, sync on use, delete the folder on forget. Delete only `.codegraph-atlas`, never follow a symlink, and check the folder is inside the listed worktree root.

**Folded todo, within this block:** double indexing on a branch switch; the idle round starting during a sync; `quick_check` in every idle round; full rehash with no change; the damaged git index that is swallowed in `armIdle`; a file deleted between listing and hashing failing the whole sync; stop waiting for a build; `history.ts` taking a writer slot. The `@parcel/watcher` items are upstream.

**MAP-18.** The tables `resolved_edges`, `resolved_asked`, `resolved_relations` and `relations_asked` are keyed by a snapshot hash over every path and content (`src/fact-store/schema.ts:182-254`). Add additive tables: a set keyed by the hash of one file's answers (edges, asked sites and relations of that file together), and `(snapshot, context_id, file) -> set hash`. The asked markers must be inside the set, or the store still grows by one row per site per snapshot. Measure store growth per worktree with MAP-14 to MAP-17 in place first, as ADR 65 requires.

### C. The Code Map, `touch` and the question kinds (MAP-01, MAP-02, MAP-06 to MAP-10, MAP-19, D-13 to D-15)

**New module** `src/code-map/` (add to `MODULES` in `eslint.config.js:10-51`; `src/lint/boundaries.test.ts` checks the count). It holds `touch`, `ask`, `status`, the routing table, identity mapping and the two back-end adapters. Only the codegraph adapter knows codegraph names.

**What the alpha already answers** (`src/query/`): definitions (`code_find`, `code_context`), references and callers (`code_refs`), a breadth-first impact walk over references, compiler relations and importers with a per-hop cap (`src/query/impact.ts:326-419`), `extends`/`implements`/`overrides` from the compiler, imports, ADR citations. It has no affected tests, subsystems, SDK uses, routes, cycles or dead code.

| Section or kind | Alpha | codegraph | Recommended |
|-----------------|-------|-----------|-------------|
| definitions, references, callers, callees, hierarchy, imports, paged impact | yes (callees: derive from refs inside the symbol's span) | `getCallers`, `getCallees`, `findUsages`, `getTypeHierarchy`, `getImpactRadius`, `getFileDependents` | alpha for TypeScript and JavaScript, codegraph as shadow |
| routes | no | `getNodesByKind('route')`, `getRoutingManifest` | codegraph |
| cycles | no | `findCircularDependencies` | codegraph |
| dead code | no | `findDeadCode` | codegraph, always with a gap line saying name matching can miss users |
| affected tests | no | no public method | Code Map: dependents from the walk that are test files by path (`*.test.*`, `*.spec.*`, `test/`, `tests/`, `__tests__/`), plus a text search of test files for the target's file name; say the list may be incomplete |
| affected subsystems | no | `getModuleAggregation` | Code Map: group affected files by the two first path segments, or the nearest `package.json` `[ASSUMED]` |
| SDK symbols used | partly (imports table) | no | Code Map: import bindings from built-in and SDK specifiers in the affected files; report, never judge (ADR 34 d11) |

The codegraph method names were read from the class in `lib/dist/index.js`. Their return shapes were not exercised, except through nodes and edges.

**Order of a `touch` answer (D-14):** direct users, affected tests, distant files by hop, subsystems, SDK uses. The same order rule serves ADR 60 decision 5 (ties by number of uses, then path). Keep files that change together out (COCH-01 is later).

**Completeness line (D-15, MAP-19).** Two layers:
1. Follow the two static ways the grammar misses today. `modules/typescript/queries/refs.scm:13-15` records `member` references only for member **calls**, so `mod.NAME` read from a module variable is lost. Imports capture `require` only with a string argument (`imports.scm`). Add member reads and destructuring on a variable that holds a module. This changes extracted facts, so the module version and a re-index follow.
2. Then run a whole-word text search for the name over the indexed source files, take away the files already listed, and name the rest on the top line as "check by text search". Add files that load a module from a computed path (a new capture for non-literal `require` and `import()`). Measured on gsd-core: 110 to 560 ms for 2,272 files, 66 MB, from disk.

Without layer 2 no test can prove "holds every file a text search finds, or says so". The eight cases of ADR 60 are the regression test, and each of the three ways gets a fixture.

**Identity (MAP-07).** The map above (T4, T5). Identity contract tests: rename, move, overload (function and method), getter and setter, same name in two files, a line added above; run them against both back-ends, against a re-index, and against a recorded dump of the next codegraph version. `impact.ts:144` splits qualified names on `.`, so the adapter converts `::` before anything else sees it.

**Overlay (MAP-09).** `createOverlayReader` already merges patched files' facts over the store for one request and drops them with it (`src/tenant/follower-overlay.ts:1-12`). Feed it caller-supplied content in place of disk content. The request schema has no field for it: `askRequestSchema` is strict with `intent, question, paths, symbols, budget_tokens, cursor, worktree, session, base, include_older` (`src/guide/schema.ts:56-70`). Add `pending: [{ path, content }]` with a size cap, then `npm run schema:build`. The overlay is answered by the alpha back-end only; say that codegraph was not asked. Test that the store file and the watermark do not change.

**Routing (MAP-06).** A typed table `(question kind, language) -> { backends: [...], shadow?: id }` passed into the Code Map at composition; a test changes the table and asserts no caller changes. No repository setting.

**Freshness (MAP-08).** The Source Tree snapshot is the truth. For codegraph record the snapshot id it was synced at; if it differs from the current one, the section is marked `stale` or `reconciling`. Also treat `getPendingReferenceCount() > 0` as not synced (T1). Never call `watch()`.

**Refiner (MAP-10).** The compiler tier binds sites by `(path, span, name)`. codegraph edges carry line and column of the call site in `edges`; the adapter maps them to sites, and the refiner runs over them. Column semantics were not checked against Atlas's (UTF-16 columns); add a test with a non-ASCII line. `[ASSUMED]`

**Shadow run (D-09, D-10).** After an answer, keep a small in-memory queue of sampled questions; run them when no request is in flight, as `maintenance` class of the Governor (`JobClass = 'interactive' | 'fresh' | 'indexing' | 'maintenance'`, `src/governor/types.ts:13`). Compare only when both back-ends are at the same snapshot, and never start a sync for a shadow. A new request empties nothing but stops the next item. Compare file sets per section; leave `heuristic` edges out. Count in Metrics: question kind, back-end pair, outcome (`same`, `only_first`, `only_second`, `both_differ`, `failed`). Metrics events are a closed vocabulary (`src/metrics/types.ts:5-13`), so this is a new event type and a migration; no path or name is stored.
- Share: **1 in 10** of eligible questions, at most 100 waiting. Setting `codegraph.shadow` (boolean, default true) in the user file only.

**Failure (D-11).** **3** tries with a growing wait (for example 1 s, 10 s, 60 s), then codegraph drops out of routing until the host restarts or the install changes. `status` shows the last reason as a fixed code. The answer names the failed back-end as a gap (ADR 34 d12).

**Breakage check (MAP-13, D-12).** A script under `scripts/` that installs a given version into a scratch folder and runs: the adapter contract tests, the list of node and edge kinds compared with the recorded one, the public methods the adapter calls, database re-index cost on a fixed commit, and the id and identity stability table of T4. It writes a report and a draft of upstream feedback to a file. It posts nothing.

### D. History (HIST-01 to HIST-04, D-16)

**What exists.** The git gate has no `log`, `diff-tree`, `diff` or `show`. Generic subcommands are `'ls-files', 'ls-tree', 'hash-object', 'cat-file', 'rev-parse', 'rev-list', 'check-attr'` with exact option tokens (`src/command-runner/decide.ts:86-94`); `--` is in no set; `rev-list` allows only `'--max-parents=0'`. Every git spec carries `GIT_OPTIONAL_LOCKS=0`, `GIT_TERMINAL_PROMPT=0`, `GIT_NO_LAZY_FETCH=1`, `GIT_ALLOW_PROTOCOL=none` (`decide.ts:128-133`). `src/host/history.ts` is the other "history": a question about code as of a commit. Keep its name for that and call the new one `changes` or `timeline` in code.

**Measured on gsd-core** (6,468 non-merge commits, git 2.54): `log -n 11 -- <file>` 0.12 s; `rev-list --count` 0.07 s; `log --follow` 0.27 s; `log -L` with no patch 0.07 to 0.16 s (83 commits); the whole walk with `--raw` 0.35 to 0.57 s, 8.8 MB.

**Security finding.** On a fixture with hostile settings, `git log` with `--no-ext-diff --no-textconv` still ran a repository program: `log.showSignature=true` with `gpg.program` runs it for a signed commit. `--no-show-signature` stops it. HIST-04 names only the other two flags. Every history shape must require all three.

| Question | git command | Notes |
|----------|-------------|-------|
| file, latest 10 | `log --no-ext-diff --no-textconv --no-show-signature --encoding=UTF-8 --format=<fixed> -n 11 --follow <commit> -- <path>` | 11 tells whether there are more; `--follow` crosses renames |
| total | `rev-list --count <commit> -- <path>` | does not follow renames; give the total only when it is exact, else say it is unknown (D-16) |
| symbol | `log <same flags> --no-patch -L<start>,<end>:<path> <commit>` | follows renames; the span must be the span **in that commit**, not in the working tree: read the blob with `cat-file`, parse it, find the symbol by identity; if it is not there, say the symbol is not committed |
| changed since commit X | `rev-parse --verify --quiet X^{commit}`, `ls-tree -r X`, the current snapshot | needs no new subcommand and includes uncommitted files; symbols by parsing both blobs |
| commits since X | `log <same flags> X..HEAD` | |
| walk (HIST-04) | `log --no-merges <same flags> --no-renames --raw -z --abbrev=40 --format=<fixed> <commit>` | one process, blobs before and after; written once in the Source Tree, read with `stream` |

Allowlist: add `log` as one **shaped** rule, not as a generic subcommand: the three flags required; an exact set of other flags; `-n <digits>`; `-L<digits>,<digits>:<path>` as one pattern; revisions as full 40 or 64 hex ids only (resolve names first with `rev-parse`); at most one path after `--`. Add `--count` to `rev-list`. A commit id and `--` before a path close option injection. `ADR 4` gets a dated amendment. Cache per `(commit, path, span)`; a commit id never changes. Leave out `%an` and `%ae` (D-16). The subject line is repository text: return it inside `untrusted_text`. `-L` with `--no-patch` on older git versions was not checked. `[ASSUMED]`

**Sessions (HIST-02).** Nothing records where a session began. The ledger (`src/guide/ledger.ts`, schema version 3) keeps verdicts, redirects, snapshots per command, and `session_files`; no commit and no time. `session_start` is an event kind (`src/guide/schema.ts:29-39`). Add a ledger step 4: at `session_start`, or at a session's first request, store repository, session id, HEAD commit, the dirty paths with their hashes, and the time. A session Atlas did not see gets an `unknown session` gap, not a guess.

**Rule history (HIST-03).** For an OKF file in the repository: the file history above, then read each version with `cat-file` and report changes of `status`, `verified`, `x-atlas-approval`/`x-atlas-confirmation` and `x-atlas-lifecycle*` keys (the keys `conceptHash` leaves out are at `src/rulebook/bundle/concepts.ts:312`). A rule from the shared folder outside the repository has git history only if that folder is a git repository; otherwise say that there is none. Built-in pack rules change with the Atlas version.

### E. gsd-core planner contribution (INTG-02, INTG-03, D-17, D-18)

**Format** (gsd-core 1.26.0, `docs/reference/capability-manifest.md`; the installed copy in this repository is also 1.26.0):
- `capability.json` in a folder whose name is the `id`. The prefix `gsd-` is reserved, so the id is `atlas`, not `gsd-atlas`.
- Required: `id`, `role: "feature"`, `version`, `title`, `description`, `tier`, `requires: []`, `runtimeCompat`. Set `engines.gsd: ">=1.6.0"` (open-ended).
- A contribution: `{ point: "plan:pre", into: "planner", produces: [], consumes: [], fragment: { path } , when: "atlas.plan_brief", onError: "skip" }` with that key declared under `config`.
- The fragment is fixed text, read at load time and pasted verbatim into the planner prompt (`gsd-core/workflows/plan-phase.md`, step 8). No placeholder is filled.
- Install sources that exist: git, npm, tarball URL, local path. The manifest must be at the root of the source.
- A capability with only prompt fragments has no executable surface: the consent step passes with no prompt.

**How a fresh brief reaches the planner.** The fragment tells the planner to run one read-only command before it writes plans, and to use the output as data:

`gsd-atlas plan-brief --phase <number from planning_context>`

The planner has `Bash` but not Atlas's MCP tools in its `tools:` list (`agents/gsd-planner.md`), so the CLI is the way. If the command is missing or fails, the fragment says to continue. The command reads the phase section of `ROADMAP.md`, the phase CONTEXT and requirement IDs, takes only explicit paths and backticked symbols as targets (D-18), and prints the brief.

This delivery is advisory: the model has to run the command. The alternative is a `step` at `plan:pre` with a skill that writes `ATLAS-BRIEF.md`, which the workflow then lists for the planner (`PLAN_PRE_PRODUCTS`). It runs more surely but writes a file, adds a skill, and is not the "contribution" INTG-03 names. A `ref.command` step cannot be used: it runs a gsd-tools command.

- Brief size (D-17): **1,500 tokens** by Atlas's own estimator, below the 2,000 default of a question. Order: rules, most affected files, affected tests, SDK warnings, how to ask more. Cut by section, never mid-line.
- "read-only": the command must not build or write a store beyond what a question does.
- Test: render with `gsd-tools loop render-hooks plan:pre` against a fixture project with the capability installed (in a temporary `GSD_HOME`), and assert the fragment appears under `into: planner`.

### F. TypeScript 7 (MAP-20, D-25)

**What 7.1.2 offers** (`node_modules/typescript-7/package.json`, already a dev alias): the main export is only the version. The interface is `./sync` and `./async` (classes `API`, `Snapshot`, `Project`, `Program`, `Checker`), with `./ast` helpers and `./fs` callbacks. It is a client of the native `tsc` binary of a per-platform package, which it **spawns** (`dist/api/syncChannel.js`, `spawn`). `Checker` has the calls the worker uses (`getSymbolAtLocation`, `getShorthandAssignmentValueSymbol`, `getAliasedSymbol`, `getTypeAtLocation`, `getBaseTypes`, `getPropertiesOfType`); `Program` has `getSourceFile`, `isSourceFileDefaultLibrary`, `isSourceFileFromExternalLibrary`; `API` has `parseConfigFile`.

**7.0.x has only `./unstable/*` exports** (registry, 7.0.2). The detector already tells them apart: `project-6`, `project-7-unstable`, `project-7-sync`, `project-7-unknown-layout`, `project-other` (`src/project-model/install.ts:26-33`).

**What changes in `src/precise-resolver/typescript/`:**
- `worker.ts` loads with `require` and tests `createProgram` (`:86-95`), and builds programs with `createCompilerHost`, `oldProgram` and `hasInvalidatedResolutions` (`:144-219`). None of that exists in 7.x. Write a second worker backend for 7.x behind the same protocol (`protocol.ts`), with 7.x's snapshot updates for incremental work. Keep the 6.x path as it is.
- `relations.ts` derives its types from the classic interface; it needs the 7.x equivalents (`Checker` declares `getPropertyOfType` and `getPropertiesOfType`, `dist/api/sync/api.d.ts:1209-1245`).
- `compiler.ts:57-70`: `project-7-sync` stops being a fallback.
- **The native child.** The memory watch measures the worker process (`worker.ts:101-108`), not the spawned `tsc`. Count the child's memory in the budget, and make sure killing the worker kills the child.
- **Trust.** With a project's own 7.x, Atlas runs a native binary from the repository's `node_modules`. With 6.x it already runs the project's JavaScript. Keep `runExternalCode` unset (content mappers), and add the spawn to the ADR 4 text, since it is a process the runner does not start.
- `offsets`: the worker converts positions for a byte-order shift (`info.shift`, `:287-292`); check what 7.x positions count.

**The later trial (not run).** Same gsd-core commit, both workers, one at a time: time and peak memory (worker plus child) of the first resolve and of a resolve after a one-file edit; per-site and per-relation differences; failures and timeouts; installed size (7.1.2 darwin-arm64 binary package 30 MB unpacked, `typescript@6.0.3` 24 MB); the Linux CI legs; what `typescript-eslint` 8.77.0 accepts, since the lint tooling and the project's ESLint worker stay on 6.x. A change of the bundled version needs the owner's approval.

### G. Hook port range (FOUND-09, D-26)

**Exists:** `host: z.strictObject({ hookPort: z.int().min(1024).max(65535).optional() })` (`src/host/config.ts:77`); `HOOK_PORT_RANGE = { from: 20_000, below: 32_768 }`, `HOOK_PORT_TRIES = 32` (`src/cli/init-port.ts:13-15`); `init` takes `--hook-port`, then the saved port, then a random one (`src/cli/init.ts:475-485`); the host reads the port once at start.

**Recommended:**
- Setting `host.hookPortRange: { "from": n, "to": n }`, both inclusive, 1024 to 65535, `from <= to`.
- Draw inside it. When the range holds no more ports than `HOOK_PORT_TRIES`, try every port in random order, so a small range is not reported full by chance.
- `--hook-port` outside the range: refuse, write nothing.
- A saved port outside a later range: `init` draws a new one inside, saves it, rewrites the hooks and stops the running host (the existing changed-port path). Until `init` runs, the host keeps the saved port and `status` says to run `init`.
- No free port: refuse with `no_free_hook_port`, naming the range.
- `writeHookPortSetting` keeps other `host` keys (`config.ts:287-298`); test that the range survives `init` and `init --remove`.
- An older Atlas reads a file with this new key as invalid and ignores the whole file (`config.ts` is strict). Say so in the reference page.

### H. ASD-STE100 (FOUND-08, D-21 to D-24)

**Scope and size:** the two skills (2,260 words), `.claude/CLAUDE.md` (792), `okf/` (16 files, about 2,270), and code strings: `src/guide/tools.ts`, `src/query/tools.ts`, the context, block and verdict texts in `src/guide/`, `src/hook-adapters/`, and the fixed rule messages that reach an agent. Make the inventory the first task, as a list the test reads; a new agent-facing string is then a failing test until it is listed.

**What the test can check** (in Atlas's words; verified against the owner's copy of Issue 9):
- at most 20 words in an instruction sentence and 25 in other sentences;
- at most six sentences in a paragraph;
- no semicolon and no contraction;
- counting: a hyphenated word, a number with its unit, an abbreviation, an identifier, quoted text and a text in parentheses each count as one word; a heading is not a sentence; a colon that opens a vertical list ends a sentence.

For Markdown, count a code span, a command and a path as one word each, and skip code fences, tables of values and front matter except `description`. Tell instructions from descriptions by form: numbered steps and imperative bullets are instructions. The limit on multi-word nouns needs word classes, so leave it to the reviewer with `GLOSSARY.md` as the term list. The reviewer also checks active voice, one instruction per sentence and approved words.

Text quoted word for word from the Open GSD team (for example `okf/decisions/alpha-verdict-ci-gates.md:13`) is a quotation and must not be reworded. `src/guide/tools.ts:52-53` already breaks two limits (a semicolon and a long sentence), so expect tool description tests and `scripts/docs-reference.test.ts` to change. Skill tests (`scripts/skills.test.ts`) check that skills state no fact or rule.

The repository keeps only Atlas's own rule list. Never paste the standard's text, its word list or its examples into a file, a test fixture, a commit or an issue.

**Approvals in `okf/`:**
| File | What the approval covers | Effect of a rewrite |
|------|--------------------------|---------------------|
| `okf/atlas/exceptions/node-sqlite.md` | every front matter key except `verified`, `x-atlas-approval`, `x-atlas-lifecycle*`, plus the body (`concepts.ts:311-321`) | any change of title or body makes it `outdated`; a person approves again |
| `okf/atlas/environment-profile.md` | `contentHash(profile, inputsSha256)` (`src/rulebook/profile/concept.ts:153-159`): the `x-atlas-profile` value and the inputs hash | title and body are not covered; a rewrite of them keeps the confirmation. The body comes from code, so change the template there |
| `okf/decisions/*.md` (13 files, `status: draft`) | no approval | rewrite freely |

Plan one checkpoint for the exception. An agent's edit of it becomes a draft (Phase 5, D-34), so the plan says who writes it and who approves it.

### I. The two evaluation items (EVAL-01, EVAL-05)

**EVAL-01.** A script under `scripts/` at a recorded gsd-core commit. For each question kind, a fixed seeded sample of exported symbols; ask both back-ends; compare file sets with the compiler tier as reference for definitions, references and calls; for "who uses this name?" the second reference is the list of files that import the name, read from import and `require` lines, also from a module variable (ADR 60 decision 9). That floor script is small, needs neither `touch` nor codegraph, and can run first; the eight published cases check it. Report agreement, gaps, events until both caught up after a scripted edit, database size and peak memory per worktree (T6 gives the method: `/usr/bin/time -l` on macOS, the child and the parent apart), and the seeded `sync` result of T3. The routing table is not changed.

**EVAL-05.** `scripts/commit-cases/` with the ADR 60 interface `draw(request)` and `compare(drawn, answerers)`, `Answerer = (question) => Promise<readonly string[]>`, four answerers: `touch` over alpha, `touch` over codegraph, co-change alone, text search. Order of work: eight published cases (the author's two lists equal the key plus the files taken out); then twenty drawn cases and the checkpoint where the owner reads the keys (D-20), with one short sheet per case; then the answerers. gsd-core and gsd-atlas only (D-19). The scratch repository and isolation are as in T8. Intervals by bootstrap with the seed. Co-change reads history only up to the parent, which a depth-1 fetch does not have: give the co-change answerer a list made by the drawing step from the full clone, cut at the parent commit, so the scratch repository stays without history.

## Requirement Coverage

| ID | Exists today | Missing | Approach |
|----|--------------|---------|----------|
| FOUND-05 | `run`, `stream`, gate, shapes, detached host launch | `start(spec)`, handle, shape for the child | area A |
| FOUND-08 | plain text, no check | inventory, test, review, one re-approval | area H |
| FOUND-09 | random port 20000 to 32767, saved `host.hookPort` | range setting and its rules | area G |
| MAP-01 | `code_impact` walk | tests, subsystems, SDK uses, per-section back-end and tier, gaps | area C |
| MAP-02 | definitions, refs, context, impact, relations, imports, status tiers | callees, routes, cycles, dead code; routing table, back-end versions, watermark per back-end in `status` | area C |
| MAP-03 | nothing | adapter, version check, install command | areas A, C |
| MAP-04 | nothing | host script, protocol, `start` | area A, T1 |
| MAP-05 | nothing for codegraph | environment switches, git hardening, exclude entry, network test | T2, T7, security finding |
| MAP-06 | nothing | table, shadow queue, metrics event | area C |
| MAP-07 | Atlas identity in the alpha | mapping from codegraph, contract tests | T4, T5 |
| MAP-08 | snapshots, watermark, watcher per worktree | per back-end sync record; watchers only for awake worktrees | areas B, C |
| MAP-09 | follower overlay over disk files | pending content field and feed | area C |
| MAP-10 | compiler rebinding over alpha sites | over codegraph edges | area C |
| MAP-13 | nothing | check script and report | area C |
| MAP-14 | every worktree started and compiled | Working Set | area B |
| MAP-15 | overlay drop for unlisted worktrees, store collection | gone-folder, locked, unused rules; `tidy` | area B |
| MAP-16 | `not_indexed` for unbuilt worktree | built mark; index at first question | area B |
| MAP-17 | every event listed by git | drop by path | area B |
| MAP-18 | answers per snapshot | content-hashed sets per file | area B |
| MAP-19 | grammar `member` refs for calls only; a hint for computed calls (`impact.ts:36-37`) | member reads, names from module variables, computed `require` gap, text search line | area C |
| MAP-20 | 7.x falls back to 6.0.3 | second worker backend; detector path; memory of the child | area F |
| HIST-01 | answer as of a commit only | `log` shape, spans in the commit, 10-commit answer | area D |
| HIST-02 | `ls-tree`, snapshots | diff of tree and snapshot, session start record | area D |
| HIST-03 | approval and lifecycle keys | per-version key diff | area D |
| HIST-04 | git gate with no `log` | shaped rule, walk in Source Tree, per-commit cache | area D |
| INTG-02 | nothing | `capability.json`, files in the package, install instructions | area E |
| INTG-03 | rules and impact through the Guide; `atlas_plan` answers `not_built` | `plan-brief` command and fragment | area E |
| EVAL-01 | nothing (old evaluation retired) | floor script, comparison script, report | area I |
| EVAL-05 | nothing | commit cases module, four answerers, checkpoint | area I, T8 |

`atlas_plan` may stay `not_built`: D-13 adds no tool name, and the brief is a CLI command. Whether `atlas_plan` should answer the same brief is for the planner; it is not required by INTG-03.

## Standard Stack

No new npm dependency is needed. All new work uses Node built-ins and what `package.json` already has.

| Component | Version | Purpose |
|-----------|---------|---------|
| Node | `>=24.16.0` (CI: 24.16.0 and 26, Ubuntu and macOS) | runtime |
| codegraph platform bundle, fetched by the install command, not a dependency | `1.6.7` (newest on 2026-12-29) | second back-end, own Node v24.22.1 |
| `typescript` / `typescript-7` (dev alias) | `6.0.3` / `7.1.2` | compiler tier; the bundled version is the owner's choice |
| git | the versions Atlas already supports (`GIT_CONFIG_KEY_n` needs 2.31 or newer `[ASSUMED]`); measured on 2.54.0 | history |
| system `tar`, `npm` | any current | install command only |

Alternatives considered: `npm install` of the codegraph package into a private prefix (runs more of npm, verifies only the registry's own hash); a tar library (new dependency); reading `git` objects by hand for history (no gain).

## Package Legitimacy Audit

No package is added to `package.json`. The install command downloads one of these on a person's request.

| Package | Registry | Version published | Weekly downloads | Source repo | Verdict | Disposition |
|---------|----------|-------------------|------------------|-------------|---------|-------------|
| `@colbymchenry/codegraph-darwin-arm64` | npm | 2026-11-30 | 10,756 | github.com/colbymchenry/codegraph | SUS (too-new) | keep, checkpoint |
| `@colbymchenry/codegraph-darwin-x64` | npm | 2026-11-30 | 3,198 | same | SUS (too-new) | keep, checkpoint |
| `@colbymchenry/codegraph-linux-arm64` | npm | 2026-11-30 | 13,510 | same | SUS (too-new) | keep, checkpoint |
| `@colbymchenry/codegraph-linux-x64` | npm | 2026-11-30 | 169,845 | same | SUS (too-new) | keep, checkpoint |
| `@colbymchenry/codegraph-win32-arm64`, `-x64` | npm | 2026-11-30 | not checked | same | not checked | checkpoint |

The flag comes from the age of the release, not of the project (package created 2026-05-21, no postinstall script). The registry entry of the darwin-arm64 build carries signatures and provenance attestations. The planner adds a `checkpoint:human-verify` task where the six integrity strings are committed. codegraph itself was chosen by the PRD and the team; the check does not question that choice.

## Architecture Patterns

```
 agent / person / gsd-core planner
        | MCP, CLI, hook (adapters: host-client only)
        v
  Resident Host --> Guide (atlas_impact, atlas_history, atlas_plan brief)
        |                |
        v                v
  Tenant: Working Set   Code Map (touch / ask / status, routing, identity, gaps)
   use / tidy / status       |                    |                |
        |                    v                    v                v
        v              alpha back-end      codegraph adapter    History (git via
     Indexer            (Query, Fact       (host child per      Source Tree)
        |                Store)             worktree)
        v                    ^                    |
  Source Tree snapshot ------+---- watermark -----+
        |                                          v
   Command Runner (run, stream, start) ----> git, compiler worker, codegraph host
```

Patterns to follow:
- The back-end seam returns Atlas identity, spans and gaps only. A missing or failed back-end is a gap, never a throw (only `NotInRepo` and `MapClosed` throw, ADR 34 d12).
- The Working Set is the one place that starts or stops work for a worktree.
- One table generates tool names for MCP and CLI (`src/guide/tools.ts`); add no new tool name (D-13). `code_impact` stays an alias.
- Fixed strings in every tool description and gap; repository text only inside `untrusted_text`.

Anti-patterns: a second watcher; a sync inside a question's wait; storing a codegraph id; feeding codegraph facts into the Fact Store (ADR 34 d3); reading `.codegraph/`.

## Don't Hand-Roll

| Problem | Use instead |
|---------|-------------|
| Impact walk, ranking, budget, cursor | `src/query/` |
| Pending-content merge | `createOverlayReader` |
| Git hardening for a child | `neutraliseFilters`, `listFilterNames` (`src/command-runner/git-spec.ts`) |
| Child start rules | the Command Runner gate and built-in shapes |
| Parsing blobs of a past commit | the path `src/host/history.ts` already uses |
| codegraph resolution, routes, dead code, cycles | the library's methods |
| Archive integrity | `node:crypto` sha512 against the shipped table |

## Common Pitfalls

1. **codegraph's git runs repository programs** (T7 and the security finding). Test with a marker script.
2. **`log.showSignature`** runs `gpg.program` in history reads. Require `--no-show-signature`.
3. **`getIndexState()` says `complete` after a killed sync.** Always sync after a restart.
4. **Heuristic edges and `::` names** make a naive shadow comparison look like disagreement.
5. **Ids change with any line above.** Anything keyed by a codegraph id breaks on the next edit.
6. **`run()` has a 60 s default timeout**; a long-lived child must use `start`.
7. **Verbose mode writes to stdout** and corrupts the line protocol.
8. **Memory:** an index takes 1.8 to 3.5 GB; a synced host holds about 1 GB. Never one per worktree all the time.
9. **A `-L` span from the working tree** names the wrong lines when the file has uncommitted edits.
10. **Strict settings schema:** every new key (`codegraph.shadow`, `host.hookPortRange`) goes into `USER_CONFIG_SCHEMA`, the reference page and `docs-reference.test.ts`.
11. **The STE100 rewrite changes strings that tests assert** and one approved file.

## Code Examples

Host side, as run in the trials (bundle Node with `--liftoff-only`, one JSON object per line):

```js
const lib = require(path.join(bundle, 'lib', 'dist', 'index.js'));
const cg = await lib.CodeGraph.init(project);   // later starts: lib.CodeGraph.open(project)
await cg.indexAll({});                          // never pass verbose: true
await cg.sync({});
cg.getIndexState(); cg.getPendingReferenceCount(); cg.getStats();
cg.releaseMemory();
cg.close();                                     // on stdin end; never call cg.watch()
```

Child environment used in the trials, to which the adapter adds the git hardening, `CODEGRAPH_NO_WATCH=1`, `CODEGRAPH_NO_DAEMON=1`, `CODEGRAPH_PARSE_WORKERS=2`, `CODEGRAPH_RESOLVE_WORKERS=2` and `CODEGRAPH_SYNTH_MIN_INTERVAL_MS=60000`:

```
DO_NOT_TRACK=1 CODEGRAPH_TELEMETRY=0 CODEGRAPH_NO_UPDATE_CHECK=1 CODEGRAPH_DIR=.codegraph-atlas
```

History, the flags every `log` shape carries:

```
git log --no-ext-diff --no-textconv --no-show-signature ...
```

## State of the Art

| Old | Now | Effect |
|-----|-----|--------|
| TypeScript JavaScript compiler API | 7.x: native binary behind `./sync` and `./async` (7.1, published 2026-12-17) | a second worker backend |
| codegraph 1.6.2 on this machine | 1.6.7 locked for Atlas | the person's own install is untouched |

## Project Constraints (from CLAUDE.md)

- The PRD and ADRs are open proposals. Change an ADR only by a dated amendment at its end.
- No person's name or handle in code, docs, commits or pull requests. No vendor SDK or rule text in the repository or package.
- Versions are exact. Ask before adding a dependency or changing a version no approved plan covers.
- No date or time limit as a success measure. No version pin on gsd-core or Warden.
- A new `src/` folder goes into `MODULES`. Change an import, not a lint rule.
- stdout carries MCP; the CLI writes through the injected `io`.
- Run `scripts/docs-reference.test.ts` after changing a command, flag, tool, degraded code or a user page.
- `npm test` rebuilds `dist/` and needs the network; do not run two at once.
- Do not run or extend the retired evaluation (`docs/eval/`, `corpora/`, the old gate scripts).
- Pull requests are opened ready for review. File changes go through a GSD command.
- The writing-docs skill named by CONTEXT (`.claude/skills/writing-docs-with-diataxis/`) is a symlink to a folder outside this repository. It was not read in this research (folder limit). The executor of a docs task loads it.

## Environment Availability

| Dependency | Required by | Available here | Version | Fallback |
|------------|-------------|----------------|---------|----------|
| Node | everything | yes | 26.15.1 (CI also 24.16.0) | none needed |
| git | history, cases | yes | 2.54.0 | none |
| npm, tar | install command | yes | system | none |
| codegraph 1.6.7 bundle | adapter, evaluation | scratch copy only | 1.6.7 | alpha back-end |
| `typescript-7` | MAP-20 | yes (dev alias) | 7.1.2 | 6.0.3 |
| gsd-core | INTG-02/03 | installed copy | 1.26.0 | none |
| `rg`/`grep` text search inside Atlas | MAP-19 | not used; done in Node | | |
| Private Apple validation app | EVAL-01 Swift half | Phase 9 | | not in this phase |

Missing with no fallback: none for the phase. A network connection is needed to install codegraph.

## Validation Architecture

| Property | Value |
|----------|-------|
| Framework | `node:test` (`node --test`), TDD mode is on in `.planning/config.json` |
| Config file | none |
| Quick run | `node --test "src/<module>/**/*.test.ts"` |
| Full suite | `npm run lint && npm run typecheck && npm run schema:check`, then `npm test` |

Seams for tests: the fake Command Runner (assert what was started), a fake codegraph host that speaks the line protocol, the injected clock and git listing for the Working Set, `GSD_ATLAS_USER_DIR` and `GSD_ATLAS_STORE_DIR` in a temporary folder. CI should not need the 310 MB bundle for unit tests; add one job or one skipped-unless-present suite that runs the real install and the contract, identity and network-denied tests against it.

| Req | Behaviour | Test | Command (file to create unless noted) |
|-----|-----------|------|---------------------------------------|
| FOUND-05 | start, stop, same gate and environment filter; lint boundary holds | unit | `node --test "src/command-runner/**/*.test.ts"` (start cases new) |
| FOUND-08 | measurable limits over the inventory | unit | `node --test scripts/ste100.test.ts` + reviewer checklist (manual) |
| FOUND-09 | range draw, refusal, none free, unchanged without setting, repo cannot set | unit | `node --test src/cli/init.test.ts scripts/hook-port.test.ts` (exist) |
| MAP-01 | every section, its back-end and tier, gaps | integration | `node --test "src/code-map/**/*.test.ts"` |
| MAP-02 | each kind and `status` fields | integration | same |
| MAP-03 | wrong version drops out with a gap | unit | `src/code-map/codegraph/adapter.test.ts` |
| MAP-04 | child on bundle Node through `start` | unit (fake runner) + real-bundle job | same |
| MAP-05 | env switches set, `watch` never called, exclude entry, nothing sent | real-bundle job with the network preload; marker-script test | `scripts/codegraph-e2e.test.ts` |
| MAP-06 | change table, no caller change; disagreement counted | unit | `src/code-map/routing.test.ts`, `shadow.test.ts` |
| MAP-07 | identity cases across re-index, move, version | contract | `src/code-map/identity.contract.ts` run for both back-ends |
| MAP-08 | branch switch, linked worktree, watermark | integration | `scripts/` e2e |
| MAP-09 | pending content answered, store and watermark unchanged | integration | `src/code-map/pending.test.ts` |
| MAP-10 | rebinding over either back-end, non-ASCII columns | integration | `src/code-map/refine.test.ts` |
| MAP-13 | report on a second version; posts nothing | unit with fake version | `scripts/codegraph-check.test.ts` |
| MAP-14 to MAP-17 | ADR 65 table rows with a moved clock; twelve worktrees; deleted folder; nested events start no git | unit + e2e | `src/tenant/working-set.test.ts`, `scripts/working-set-e2e.test.ts` |
| MAP-18 | one-line difference adds only differing sets; equal answers | unit | `node --test "src/fact-store/**/*.test.ts"` |
| MAP-19 | three fixtures (member read, name from variable, computed require) and the eight published cases | unit + script | `src/code-map/complete.test.ts` |
| MAP-20 | 7.x project answers with its own compiler, no `compiler_fallback` | integration | `scripts/precise-e2e.test.ts` (exists) |
| HIST-01 to HIST-03 | answers, caps, total, no author, hostile fixture runs nothing | unit + e2e | `src/source-tree/*.test.ts`, `src/command-runner/git-allowlist.test.ts` (exist), `scripts/changes-e2e.test.ts` |
| HIST-04 | walk yields each non-merge commit with blobs; allowlist shape | unit | same |
| INTG-02 | manifest valid, open range, installs | integration | `scripts/capability.test.ts` |
| INTG-03 | brief size, sections, no target case, read-only, skip on failure | e2e | same plus `src/code-map/brief.test.ts` |
| EVAL-01 | report has every listed measure; routing unchanged | script + manual read | `scripts/` |
| EVAL-05 | eight published cases reproduce; isolation; twenty keys read by the owner (checkpoint) | script + manual | `scripts/commit-cases/*.test.ts` |

Sampling: per task, the module's tests; per plan block, static checks and the full suite. Wave 0: fake codegraph host and line protocol; hostile git fixture for `log`; worktree fixture with a movable clock; identity fixtures; the STE100 inventory.

Manual only: the reviewer's word-choice check (FOUND-08), re-approval of the exception file, the owner's reading of twenty case keys (D-20), the TypeScript version choice (D-25).

## Security Domain

ASVS level 1, block on high.

| ASVS area | Applies | Control |
|-----------|---------|---------|
| V1 Architecture | yes | import boundaries; one process gate |
| V4 Access control | yes | built-in shapes; install only from the person's own command; `plan-brief` read-only |
| V5 Input validation | yes | strict zod schemas; size cap on pending content; adapter output parsed with a schema; revisions resolved to full ids before `log` |
| V6 Cryptography | yes | sha512 integrity from `node:crypto`, table in the package |
| V8 Data protection | yes | databases stay local and out of git; no author names; no usage data |
| V10 Malicious code | yes | hostile repository must run nothing; bundle verified before use |
| V12 Files | yes | realpath and containment before delete or extract; refuse a symlinked `.codegraph-atlas` |

| Threat | STRIDE | Mitigation |
|--------|--------|------------|
| Repository `core.fsmonitor` or filter runs through codegraph's git | Elevation | pinned git environment for the child; marker test |
| `gpg.program` runs through `git log` | Elevation | `--no-show-signature` required by the gate |
| Path or revision read as a git option | Tampering | `--`, full ids only, exact shapes |
| Tampered download | Tampering | recorded hash before extract |
| Repository `.npmrc` redirects the fetch | Tampering | run `npm` in a temporary folder |
| A committed `.codegraph-atlas/` database planted in a repository | Tampering | open only a folder Atlas created; refuse a tracked one; treat rows as untrusted |
| Commit subjects and symbol names carry instructions | Tampering | `untrusted_text` fence; capability fragment says the brief is data |
| Network or usage data from codegraph | Information disclosure | library path only, switches set, network-denied test |
| Index or walk exhausts memory or time | Denial of service | Governor, one index at a time, caps, stoppable child |

`codegraph.json` in a repository changes what the library indexes (include, exclude, extensions, web root). No code execution through it was seen, but it was not audited. `[ASSUMED]`

## Assumptions Log

| # | Claim | Where | Risk if wrong |
|---|-------|-------|---------------|
| A1 | About 200 changed source files is the point where a fresh index beats a seeded sync | T3 | slower first answer; tune by measuring |
| A2 | Grouping by two path segments or the nearest `package.json` is a useful "subsystem" | C | the section says little; the name of the rule is shown so it can change |
| A3 | codegraph edge columns map to Atlas's site spans | C (MAP-10) | refiner misses edges; test first |
| A4 | `log -L` with `--no-patch` works on the oldest git Atlas supports | D | symbol history fails on old git; give a gap |
| A5 | `codegraph.json` can change indexing only, not run code | Security | a hostile file runs code; audit in the adapter task |
| A6 | 3 retries, 10 percent share, 1,500 tokens, 100 queued shadows are good defaults | C, E | cheap to change |
| A7 | codegraph's query methods return what their names say on gsd-core | C | adapter work grows; exercise them in the first adapter task |

## Open Questions (RESOLVED)

The owner ruled on all three on 2026-12-29. The rulings are in 06-CONTEXT.md.

1. **Does D-09's "TypeScript questions" include JavaScript?**
   - What we know: the alpha has both modules; gsd-core has 1,945 JavaScript and 326 TypeScript files.
   - What changes: if yes, the alpha answers both and codegraph shadows both. If no, JavaScript questions go to codegraph, and without codegraph they get a gap.
   - Recommendation: yes, include JavaScript.
   - RESOLVED (D-27): JavaScript is included.
2. **Must a project on TypeScript 7.0.x be served by its own compiler (MAP-20, success criterion 9)?**
   - What we know: 7.0.x publishes only `unstable` exports; 7.1 publishes `./sync`.
   - What changes: if 7.0 must be served, a third adapter against an unstable interface is written. If not, 7.0 keeps the fallback with its message, and the criterion reads "7.1 or newer".
   - Recommendation: 7.1 or newer only.
   - RESOLVED (D-28): 7.1 or newer only.
3. **Is it enough that the planner is told to fetch its brief (advisory), or must the brief be made by a step that always runs?**
   - What we know: a contribution is fixed text; the planner can run the CLI; a step can write a file the workflow lists for the planner.
   - What changes: a step needs a skill in the capability, writes a file in the phase folder, and INTG-03's wording changes.
   - Recommendation: the contribution, as INTG-03 says.
   - RESOLVED (D-29): the contribution, as INTG-03 says.

## Sources

How to read the claims: a statement with a repository `path:line` comes from a file read this session; trial numbers and behaviour were observed this session on macOS arm64; `[ASSUMED]` marks what neither covers.

Primary (read or run this session):
- codegraph 1.6.7 published bundle (`lib/dist`) and the trials T1 to T8
- the repository source and records named with line numbers above; `docs/adr/34`, `60`, `65`
- gsd-core at commit `a6553810`: `docs/reference/capability-manifest.md`, `docs/reference/gsd-capability-command.md`, `gsd-core/references/loop-hook-dispatch.md`, `gsd-core/workflows/plan-phase.md`, `agents/gsd-planner.md`
- npm registry: versions, integrity and exports of `@colbymchenry/codegraph-*` and `typescript`
- `node_modules/typescript-7` declarations
- ASD-STE100 Issue 9, the owner's copy (writing rules; no text copied)

Not used: web search and library documentation services; `.claude/skills/` (symlinks outside the repository).

## Metadata

- codegraph behaviour: HIGH for what the trials show, on macOS arm64 only. No Linux or Windows trial.
- Repository integration points: HIGH for the files read; MEDIUM for the design.
- gsd-core format: HIGH for the manifest; the capability was not installed or rendered in a trial.
- TypeScript 7: MEDIUM; declarations read, nothing run.
- Valid until: the next codegraph, gsd-core or TypeScript release; the repository line numbers until Phase 6 changes those files.

