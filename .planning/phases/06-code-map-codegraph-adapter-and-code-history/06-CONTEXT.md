# Phase 6: Code Map, codegraph Adapter and Code History - Context

**Gathered:** 2026-12-29
**Status:** Ready for planning

<domain>
## Phase Boundary

An agent or gsd-core's planner asks Atlas what a change touches and when code changed. It gets the blast radius, affected tests, SDK uses and git history, with the back-end and tier behind each part named. codegraph is reached only through Atlas's own adapter, beside the alpha back-end, and the evidence for comparing the two is gathered for the team. The worktree work of ADR 65 comes first.

The owner added three things to this phase: ASD-STE100 for all text that agents read, the move to TypeScript 7, and a range setting for the hook port. They are FOUND-08, MAP-20 and FOUND-09.

</domain>

<decisions>
## Implementation Decisions

### Order of the work
- **D-01:** Phase 6 stays one phase, cut into ordered blocks: worktrees first; then the Code Map and history; then codegraph; then the planner contribution and the evaluation. The STE100 work and the TypeScript 7 work run beside them. Each block is usable and is merged on its own.

### Worktrees (ADR 65)
- **D-02:** A new or forgotten worktree of a repository that somebody built is indexed at the first question that names it. The answer says that this is not finished. A repository that nobody built is never touched. This answers open question 2 of ADR 65 for planning.
- **D-03:** A worktree falls asleep after 30 minutes without a request.
- **D-04:** Atlas forgets its own data for a worktree whose folder still exists after 14 days without a request. It never deletes, prunes or unlocks the worktree.
- **D-05:** The first question to a sleeping or new worktree waits a short, bounded time. If Atlas is not done by then, it answers with what it has and says `reconciling`.

### codegraph on the machine
- **D-06:** codegraph is not installed with Atlas. A person runs one command that fetches exactly the locked version. Until then the alpha back-end answers, and `status` says that codegraph is not installed. — **Reversibility:** costly — the command name is published in the docs and in people's setup scripts.
- **D-07:** Atlas's codegraph database lies in a folder inside each worktree. It is kept out of git through the local `.git/info/exclude`; no tracked file changes.
- **D-08:** Atlas uses its own folder name. It never opens, changes or deletes a `.codegraph` folder that belongs to the person's own codegraph.
- **D-09:** Until the team has read the evaluation, the alpha back-end answers TypeScript questions and codegraph shadows it when it is installed. Kinds of question that the alpha cannot answer, such as routes, go to codegraph.
- **D-10:** The shadow run repeats only a sample of the questions, in idle time, and stops as soon as a real request arrives. A user setting turns it off.
- **D-11:** When codegraph fails during use, the alpha back-end answers where it can and the answer names the back-end that failed. Atlas tries codegraph again a limited number of times, and `status` shows the reason.
- **D-12:** When the next codegraph version fails the breakage check, Atlas keeps the locked version, records what failed and drafts feedback for upstream. A person approves before anything is posted.

### Touch and history answers
- **D-13:** `atlas_impact` returns the full `touch` answer and `atlas_history` starts to work. No new tool name is added. `code_impact` stays as the old alias, and the CLI gives the same answers. — **Reversibility:** costly — tool names and answer shapes are read by agents and by gsd-core.
- **D-14:** A `touch` answer lists files that use the target directly first, then affected tests, then more distant files, then subsystems and SDK uses.
- **D-15:** When a list of users may be incomplete, one line at the top says so and why, and names the files or lines to check by text search.
- **D-16:** A "when did this change?" answer shows the latest 10 commits, newest first, with id, date and first message line. It gives the total when it is known and a way to ask for more. It leaves out author names.

### gsd-core's planner
- **D-17:** The planner gets a short brief of a fixed size: the rules that apply, the most affected files and tests, SDK warnings, and how to ask Atlas for more.
- **D-18:** When a phase names no files or symbols yet, Atlas gives the rules and says that it made no blast radius because no target was named. It does not guess targets from the text.

### Evaluation
- **D-19:** The commit cases come from gsd-core and gsd-atlas only. This answers open question 1 of ADR 60 for this phase.
- **D-20:** The owner reads the keys of the first twenty cases, and the files taken out as generated, before any number is reported. The agent prepares a short sheet for each case. The plan stops at a checkpoint until then.

### ASD-STE100 for text that agents read
- **D-21:** The owner's direction, verbatim: "incorporate ASD-STE100 in all AI facing markdown, whether its a skill or command, we must use STE100 (https://www.asd-ste100.org) this includes previously written things in the earlier phases, must be updated as part of this phase".
- **D-22:** It covers both skills in `skills/`, `.claude/CLAUDE.md`, every new skill or command file, the MCP tool descriptions and hook messages in the code, and the files in `okf/`. New and existing text alike.
- **D-23:** A test checks what a script can measure. A reviewer checks word choice against the standard. Only text that passed both is called conformant.
- **D-24:** The reference is ASD-STE100 Issue 9 (2025-01-15). The owner's copy is in the owner's Downloads folder and stays outside the repository; public summaries may be used as well. The repository holds only Atlas's own wording of what it checks, and no rule text, dictionary entry or example from the standard. — **Reversibility:** one-way — the repository is public, so text pushed once cannot be taken back, and ASD forbids reproduction without written permission.

### Folded work
- **D-25:** Whether TypeScript 7.x or 6.0.3 is the bundled compiler is decided after a trial of both on gsd-core. Projects that have 7.x use their own 7.x either way. The owner approves the version before any dependency changes.
- **D-26:** A user setting names a lowest and a highest port for the hook port. The port stays random inside that range, and nothing changes without the setting. Repository settings cannot set it.

### Rulings after the research (2026-12-29)
- **D-27:** "TypeScript questions" in D-09 includes JavaScript. The alpha back-end answers both languages, and codegraph shadows both when it is installed.
- **D-28:** The compiler tier uses the project's own TypeScript from 7.1 on. A project on 7.0.x keeps the bundled compiler and the `compiler_fallback` message. MAP-20 and success criterion 9 are read as "7.1 or newer".
- **D-29:** gsd-core's planner gets its brief through the `plan:pre` contribution, as INTG-03 says. The fixed text names a read-only Atlas command, and the planner runs it. No step writes a file.

### Left to research and planning
No choice was handed over as "you decide". These points were not discussed and are open: the length of the wait in D-05; the share of questions and the user setting in D-10; the number of retries in D-11; the size of the brief in D-17; the names of the install command, the database folder and the settings; what happens when a saved port lies outside a range that is set later, and when no port in the range is free.

### Folded Todos
- **Host and code map: work left after Phase 5** (`2026-12-25-host-and-code-map-after-phase-5.md`): double indexing on a branch switch, a full rehash when nothing changed, a damaged git index that is not told, and the rest of that file. Most of it lies in the code that the worktree block changes.
- **Move the precise tier to TypeScript 7** (`2026-12-23-move-the-precise-tier-to-typescript-7.md`): see D-25. It touches the refiner of MAP-10.
- **Add an allowed range setting for the hook port** (`2026-12-22-add-an-allowed-range-setting-for-the-hook-port.md`): see D-26.

</decisions>

<open_items>
## Points the planner checks

An ADR changes only by a dated amendment at its end, and its status line stays with the team.

1. **Requirements.** STE100, TypeScript 7 and the port range were added on 2026-12-29 as FOUND-08, MAP-20 and FOUND-09, with success criteria 8 to 10 in the roadmap.
2. **ADR 65** needs an amendment for D-02 to D-05. The records it would change (11, 13, 34) follow by its own list. D-02 reverses the earlier planning decision D-11 that ADR 65 names.
3. **ADR 60** needs an amendment for D-19 and D-20.
4. **MAP-05** says that codegraph's update check and usage tracking stay off unless the person opted in. The install command of D-06 is the only step that downloads anything for codegraph.
5. **Approvals in `okf/`.** The confirmed profile and the exception `okf/atlas/exceptions/node-sqlite.md` carry a person's approval. A rewrite can make that approval older than the content, and the CI check then fails (Phase 5, D-26). Check which parts the approval covers, and plan a checkpoint where a person approves again. An agent's edit to these files becomes a draft (Phase 5, D-34).
6. **Phase 4, D-24** left the module-author skill as it is. D-22 changes its wording, not its content.
7. **Texts that tests or programs read.** Tool descriptions and hook messages are checked by tests, and `scripts/docs-reference.test.ts` compares the docs with the code. Verdict words such as `redirect` are part of a published schema and do not change.
8. **The word "history" is taken.** `src/host/history.ts` answers a question about the code as it was at one commit. HIST-01 to HIST-04 ask when code changed. Keep the two apart in names and docs.
9. **`touch` for the evaluation** leaves out files that change together (ADR 60 decision 5).

</open_items>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Scope
- `.planning/ROADMAP.md`, Phase 6 — goal, success criteria, evaluation items, research note
- `.planning/REQUIREMENTS.md` — FOUND-05, FOUND-08, FOUND-09, MAP-01 to MAP-10, MAP-13 to MAP-20, HIST-01 to HIST-04, INTG-02, INTG-03, EVAL-01, EVAL-05
- `docs/PRD.md` sections 4.4, 4.5, 6, 9, 11 and 14.2 — code map, history, upstreams, evaluation

### Design records (all Proposed)
- `docs/adr/34-code-map-routing.md` — `touch`, `ask`, `status`, routing, back-end seam, identity, freshness
- `docs/adr/65-working-set-of-worktrees.md` — awake, asleep, forgotten; compiler answers stored once
- `docs/adr/60-check-the-code-map-against-past-commits.md` — commit cases, the floor for "who uses this name?"
- `docs/adr/4-command-runner.md` — `start(spec)` and the git allowlist
- `docs/adr/5-language-modules.md` — compiler tier, adapters for TypeScript 6.x and 7.x
- `docs/adr/6-fact-model.md` — symbol identity
- `docs/adr/7-fact-store-interface.md`, `docs/adr/8-sqlite-store.md` — the store that MAP-18 changes inside
- `docs/adr/11-worktree-lifecycle.md` — overlays, grace period, collection
- `docs/adr/13-mcp-contract.md` — tool contract, `not_indexed`
- `docs/adr/15-user-controlled-diagnostics.md` — opt-in counts and codegraph's switches
- `docs/adr/55-measure-wrong-blocks-by-replay.md` — shares the walk over past commits

### Research and earlier decisions
- `.planning/research/STACK.md`, `.planning/research/SUMMARY.md`, `.planning/research/PITFALLS.md` (5, 6, 21), `.planning/research/ARCHITECTURE.md` — codegraph's packaging, Node versions, database location, switches
- `docs/research/large-repositories.md` — research behind ADR 65
- `.planning/quick/261225-u6p-investigate-whether-atlas-is-ready-to-ru/261225-u6p-FINDINGS.md` — the trial with many worktrees
- `.planning/phases/04-resident-guide-hook-path-and-environment-profile/04-CONTEXT.md` — D-01, D-03, D-04, D-16, D-21
- `.planning/phases/05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir/05-CONTEXT.md` — D-26, D-34, D-41, D-43, D-60
- `.planning/todos/pending/` — the three folded todos named above

### External
- `https://www.asd-ste100.org` — ASD-STE100; the site refuses automated requests, so use the owner's copy (D-24)
- `https://github.com/colbymchenry/codegraph` — upstream

### Documentation
- `.claude/skills/writing-docs-with-diataxis/SKILL.md` — the skill for every docs update (Phase 5, D-43)

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `src/query/`: today's `find`, `refs`, `context`, `impact` and `explain`, with ranking, paging and a size budget. The alpha back-end's answers come from here.
- `src/guide/tools.ts`: the Guide's tools are generated from one table. `atlas_history` and `atlas_plan` exist and answer `not_built`; `atlas_impact` answers.
- `src/command-runner/`: `run(spec)` and the narrow `launchDetached` for the host. `start(spec)` is new. `git-spec.ts` holds the git allowlist.
- `src/source-tree/`: snapshots, worktree list and git reads. The walk over past commits belongs here (HIST-04).
- `src/metrics/`: where shadow disagreements are counted.

### Established Patterns
- User settings are a strict schema in `src/host/config.ts`. Repository settings honour only `adrDirs`.
- A new folder under `src/` needs an entry in `MODULES` in `eslint.config.js`, and `src/lint/boundaries.test.ts` checks the count.
- Tool descriptions are fixed strings; nothing from a repository goes into one.
- An answer that may lag is marked `reconciling` or `stale` in `src/tenant/create.ts`.

### Integration Points
- `src/tenant/create.ts`: `beginIndexing` starts every known worktree and `warmStart` starts the compiler for each. ADR 65's Working Set replaces this.
- `armIdle` in `src/indexer/indexer.ts`: the regular check of each worktree, which ignores the error of a damaged git index.
- `src/precise-resolver/typescript/`: the compiler worker is written for the classic interface; 7.x has another one.
- `src/cli/init.ts`, `src/cli/init-hooks.ts` and `src/host/config.ts`: the hook port.

</code_context>

<specifics>
## Specific Ideas

Checked on 2026-12-29 in the owner's copy of ASD-STE100 Issue 9, in Atlas's own words. A script can measure these limits:
- an instruction has at most 20 words in a sentence, and descriptive text at most 25;
- a paragraph has at most six sentences;
- a multi-word noun has at most three words, with an exception for longer technical nouns;
- no semicolons and no contractions.

Active voice, one instruction in a sentence and approved words need a reviewer. The standard lets a subject field define its own technical nouns and verbs. Atlas's terms, such as `worktree`, `blast radius` and `redirect`, need such a list, and `GLOSSARY.md` is the natural place.

Size of the existing text: the two skills have about 2,260 words, `.claude/CLAUDE.md` about 790 and `okf/` about 2,270.

</specifics>

<deferred>
## Deferred Ideas

None. The owner's additions were taken into this phase.

### Reviewed Todos (not folded)
- **Known gaps of the Node rules after Phase 5** — work on the Rulebook, not the Code Map.
- **Questions for the team after Phase 5** — each needs a decision of the team first.
- **Texts to correct, and what the next release needs** — belongs to the next release.
- **Offline embedding retrieval spike** — research outside this phase.
- **Windows support after the initial alpha** — postponed by the team.

</deferred>

---

*Phase: 6-Code Map, codegraph Adapter and Code History*
*Context gathered: 2026-12-29*
