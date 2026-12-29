# gsd‑atlas Architecture Decision Records

Each ADR records one decision: what was decided, why, and what follows. ADRs are append‑only; later changes are dated amendment sections, never rewrites. Conventions follow open‑gsd/gsd‑core `docs/adr/README.md`.

Atlas is alpha. Every record in this folder has the status **Proposed**: an open proposal under the Open GSD team's review, accepted only when the team says so.

## Ratification status
Every record numbered before the MVP gate was ratified once: the twelve earlier records and the last two were ratified together in one pass on 2026-10-18, and the Ratification log lists the issues and describes the pass. A record is changed only by a dated amendment section appended to it, or replaced by a new record that supersedes it. New records are named `<issue#>-<kebab-slug>.md` from the start.

**Amendment 2026-12-19:** every record below is now **Proposed**, not Accepted. Atlas is alpha, and the Open GSD team (2026-12-18) said its ADRs and PRD "are not set yet" and that marking them Accepted "is incorrect and overzealous". The ratification history below is kept as history only.

**Amendment 2026-12-21:** the records were redesigned around the rewritten [PRD](../PRD.md). The Open GSD team asked for the design to be mapped with the codebase-design method (github.com/mattpocock/skills, `skills/engineering/codebase-design`): the deletion test on each module, seams only where two adapters really vary, and three alternative designs for each key interface. The result is records 30 to 39 below, and a dated amendment on each earlier record that says whether it is kept, proposed for supersession, merged or retired. Nothing in the redesign is accepted until the team says so.

## Naming
ADRs are named `<issue#>-<kebab-slug>.md`, with the number of the GitHub issue that proposes them. The eight Phase 1 ADRs were ratified on 2026-10-15 (issue opened, file renamed, Status Accepted); the Ratification log below lists the issues. The four Phase 2 ADRs were ratified on 2026-10-16 (issues 11 to 14). The last two ADRs were numbered at the MVP gate on 2026-10-18 (issues 15 and 16).

## Status vocabulary
`Proposed` (written and under review, not yet accepted) · `Accepted` · `Superseded` (must link its successor) · `Retired`. A supersession, merge or retirement proposed by an amendment takes effect only when the Open GSD team accepts it; until then the record's status line is unchanged.

## Earlier records and their proposed disposition
The fourteen records ratified before the MVP gate. The disposition is what the 2026-12-21 redesign proposes for each, in a dated amendment at the end of the record.

| ADR | Decision | Proposed disposition | Status |
|-----|----------|----------------------|--------|
| [2-product-boundary](2-product-boundary.md) | Standalone sibling of gsd‑graph; MIT; three OSes; MVP = gsd‑core development | Superseded by 30 and the PRD | Proposed |
| [3-trust-boundaries](3-trust-boundaries.md) | Permissions only from user config; built‑in providers on by default; endpoint security; untrusted text fenced | Kept: network allowed, who signs off rules, exact-fact sources from user config only | Proposed |
| [4-command-runner](4-command-runner.md) | One CommandRunner for every child process; providers declare a CommandSpec, the runner alone decides | Kept: linters and the Swift refiner run through it | Proposed |
| [5-language-modules](5-language-modules.md) | Languages are data; shared Grammar Engine; PreciseResolver seam; three tiers | Merged into 34 as the alpha graph back-end | Proposed |
| [6-fact-model](6-fact-model.md) | Local facts by blob id, resolved edges by overlay and context; stable symbol identity; provenance | Kept: symbol identity shared across graph back-ends; new fact kinds | Proposed |
| [7-fact-store-interface](7-fact-store-interface.md) | One Fact Store module with a fact‑level seam; single writer lease; SQL driver internal | Kept: SDK catalog, rule families and memory links as typed tables | Proposed |
| [8-sqlite-store](8-sqlite-store.md) | SQLite via `node:sqlite` behind the Fact Store; synced‑folder fallback; lazy rebuilds | Kept: team store left to evaluation | Proposed |
| [9-tenant-composition](9-tenant-composition.md) | Host composes per‑repo Tenants; Source Tree, Indexer and Governor modules | Superseded by 30 | Proposed |
| [11-worktree-lifecycle](11-worktree-lifecycle.md) | Overlays; collect when in git or past grace; history from git | Kept as the alpha back-end's design; the Code Map owns freshness | Proposed |
| [12-query-and-policy](12-query-and-policy.md) | One Query module behind MCP, CLI and hooks; a separate pure Policy module | Superseded by 31 | Proposed |
| [13-mcp-contract](13-mcp-contract.md) | MCP tool set, response envelope, ranking, token budgets, freshness and degraded flags, fencing | Merged into 31: envelope kept, one tool per question intent | Proposed |
| [14-value-dashboard](14-value-dashboard.md) | Local dashboard; every figure labeled measured/estimated/A/B | Retired: the PRD's success measures replace it | Proposed |
| [15-user-controlled-diagnostics](15-user-controlled-diagnostics.md) | Diagnostics approved per data type; opt-in usage counts | Kept unchanged | Proposed |
| [16-host-process-model](16-host-process-model.md) | One host per user and major version; repos as isolated tenants | Kept as the solo runtime; servers in 39 | Proposed |

## Proposed records
Records written after the MVP gate. Each is numbered after its proposal issue and is an open proposal; the Open GSD team decides on each through its issue.

| ADR | Decision | Status |
|-----|----------|--------|
| [22-guide-role-in-the-software-factory](22-guide-role-in-the-software-factory.md) | Atlas is the guide in a three-role software factory, in tandem with a builder and Warden of the Gate, never pinned | Proposed |
| [23-governed-rules-as-okf-concepts](23-governed-rules-as-okf-concepts.md) | Governed rules and decisions are Open Knowledge Format concepts; enforcement follows the proposed sign-off split (amendment 2026-12-21) | Proposed |
| [30-atlas-module-map](30-atlas-module-map.md) | Seven product modules (Guide, Rulebook, SDK Catalog, Code Map, Memory, Improver, Coordination) and the seams where two adapters really vary | Proposed |
| [31-guide-ask-and-tell](31-guide-ask-and-tell.md) | The Guide's `ask` and `tell`; a block always carries the rule, the approved way and the facts; repeated redirects escalate; hooks fail open | Proposed |
| [32-rulebook-and-rule-lifecycle](32-rulebook-and-rule-lifecycle.md) | The Rulebook's `judge` and `apply`; the source sets the sign-off class; exact facts enforced at once, prose rules after sign-off | Proposed |
| [33-sdk-catalog](33-sdk-catalog.md) | SDK facts built on the developer's machine from their own tools, never shipped; a Mac runner for servers | Proposed |
| [34-code-map-routing](34-code-map-routing.md) | The Code Map's `touch`, `ask` and `status`; each kind of question routed to codegraph or the alpha, with a shadow comparison | Proposed |
| [35-memory-beside-mempalace](35-memory-beside-mempalace.md) | MemPalace beside Atlas, one palace per repository; Atlas keeps the links to symbols, rules and decisions | Proposed |
| [36-spec-grilling-and-completeness](36-spec-grilling-and-completeness.md) | Grilling inside the Guide, through the planner when one is in use; the request's checklist checked on delivery | Proposed |
| [37-self-improvement-and-autonomy](37-self-improvement-and-autonomy.md) | The Improver proposes; a person approves every change by default; higher autonomy levels are recorded and reversible | Proposed |
| [38-multi-agent-coordination](38-multi-agent-coordination.md) | Intents and leases on the Code Map and Memory's event log; conflicts reach agents through the Guide | Proposed |
| [39-deployments](39-deployments.md) | Solo, Docker Compose and Kubernetes as compositions of the same modules; a Mac runner for Apple work | Proposed |
| [55-measure-wrong-blocks-by-replay](55-measure-wrong-blocks-by-replay.md) | Replay past commits under today's rules and let two blind readers judge a sample of the blocks; a measure, never a gate | Proposed |
| [60-check-the-code-map-against-past-commits](60-check-the-code-map-against-past-commits.md) | Past commits as the answer key for "what else must change?", put to both graph back-ends, co-change and a text search; evidence, never a gate | Proposed |
| [65-working-set-of-worktrees](65-working-set-of-worktrees.md) | Effort follows use: a worktree is awake while requests name it, asleep otherwise, and forgotten by comparing with git; compiler answers stored once come later | Proposed |

## Ratification log
Phase 1 ratification (FND-09): one issue per ADR in open-gsd/gsd-atlas, each file renamed to `<issue#>-<slug>.md` and moved from Proposed to Accepted. Every issue in the log is closed: the issues of the earlier records and of the last two were closed as completed on 2026-10-18, after the pull request that numbered the last two.

| Slug | Issue | File | Ratified |
|------|-------|------|----------|
| product-boundary | [#2](https://github.com/open-gsd/gsd-atlas/issues/2) | [2-product-boundary.md](2-product-boundary.md) | 2026-10-15 |
| trust-boundaries | [#3](https://github.com/open-gsd/gsd-atlas/issues/3) | [3-trust-boundaries.md](3-trust-boundaries.md) | 2026-10-15 |
| command-runner | [#4](https://github.com/open-gsd/gsd-atlas/issues/4) | [4-command-runner.md](4-command-runner.md) | 2026-10-15 |
| language-modules | [#5](https://github.com/open-gsd/gsd-atlas/issues/5) | [5-language-modules.md](5-language-modules.md) | 2026-10-15 |
| fact-model | [#6](https://github.com/open-gsd/gsd-atlas/issues/6) | [6-fact-model.md](6-fact-model.md) | 2026-10-15 |
| fact-store-interface | [#7](https://github.com/open-gsd/gsd-atlas/issues/7) | [7-fact-store-interface.md](7-fact-store-interface.md) | 2026-10-15 |
| sqlite-store | [#8](https://github.com/open-gsd/gsd-atlas/issues/8) | [8-sqlite-store.md](8-sqlite-store.md) | 2026-10-15 |
| tenant-composition | [#9](https://github.com/open-gsd/gsd-atlas/issues/9) | [9-tenant-composition.md](9-tenant-composition.md) | 2026-10-15 |
| worktree-lifecycle | [#11](https://github.com/open-gsd/gsd-atlas/issues/11) | [11-worktree-lifecycle.md](11-worktree-lifecycle.md) | 2026-10-16 |
| query-and-policy | [#12](https://github.com/open-gsd/gsd-atlas/issues/12) | [12-query-and-policy.md](12-query-and-policy.md) | 2026-10-16 |
| mcp-contract | [#13](https://github.com/open-gsd/gsd-atlas/issues/13) | [13-mcp-contract.md](13-mcp-contract.md) | 2026-10-16 |
| value-dashboard | [#14](https://github.com/open-gsd/gsd-atlas/issues/14) | [14-value-dashboard.md](14-value-dashboard.md) | 2026-10-16 |
| host-process-model | [#16](https://github.com/open-gsd/gsd-atlas/issues/16) | [16-host-process-model.md](16-host-process-model.md) | 2026-10-18 |
| user-controlled-diagnostics | [#15](https://github.com/open-gsd/gsd-atlas/issues/15) | [15-user-controlled-diagnostics.md](15-user-controlled-diagnostics.md) | 2026-10-18 |

Phase 2 ratification (FND-12): the four ADRs scheduled for Phase 2, same procedure.

MVP gate pass (2026-10-18): host-process-model (issue 16, opened for it) and user-controlled-diagnostics (issue 15, reopened) were numbered in [pull request 17](https://github.com/open-gsd/gsd-atlas/pull/17), which changed only header lines, link targets and the rows above. The issues of all fourteen records were closed as completed the same day.

**Editorial repairs made at ratification (not amendments).** A lost-text token (a backslash and the digit one) had replaced passages in four files. Each was repaired from the project's own sources, `PRD.md` section 4.6 and `DESIGN.md` A9, and is pending human review:
- `3-trust-boundaries.md` decision 2: restored the heading `Commands.` and its three rules.
- `5-language-modules.md` decision 5: restored the bullet on commands that are neither grammars, queries nor built-in providers.
- `6-fact-model.md` decision 2 and `../PRD.md` section 4.7 intro: removed the token; the following sentence stands on its own.
- `../SDK-PROVIDERS.md` (normalized result paragraph) has the same token ending mid-sentence. Its lost clause cannot be recovered from any source, so the file is left unchanged and flagged for the user.

### Amendment log
Dated amendment sections appended to ADRs, one line per amendment. The original text is never edited.

- Amendment 2026-10-15: language-modules - ProjectModel seam (FND-10, D-16)
- Amendment 2026-10-15: fact-store-interface - Read-triggered cache write and SQLite-access wording (FND-10, D-16)
- Amendment 2026-10-15: fact-store-interface - Open questions resolved (D-17)
- Amendment 2026-10-15: sqlite-store - SQLite-access wording (FND-10, D-16)
- Amendment 2026-10-15: tenant-composition - Open questions resolved (D-17)
- Amendment 2026-10-15: command-runner - git runs repo-controlled code (extra, approved at plan 01-08 Task 1)
- Amendment 2026-10-15: trust-boundaries - git runs repo-controlled code (extra, approved at plan 01-08 Task 1)
- Amendment 2026-10-15: language-modules - Parse-error budget unit (extra, approved at plan 01-08 Task 1)
- Amendment 2026-10-15: sqlite-store - Node floor and open-time self-test (extra, approved at plan 01-08 Task 1)
- Amendment 2026-10-16: query-and-policy - Phase 2 shape
- Amendment 2026-10-16: worktree-lifecycle - Writer contention and leader/follower
- Amendment 2026-10-16: command-runner - Source Tree git subcommands
- Amendment 2026-10-16: sqlite-store - Phase 2 store policy
- Amendment 2026-10-16: mcp-contract - Phase 2 contract changes
- Amendment 2026-12-21: guide-role-in-the-software-factory - Apple's agentic coding practice
- Amendment 2026-12-21: governed-rules-as-okf-concepts - performance budgets and skills
- Amendment 2026-10-16: value-dashboard - Metrics migrations and retention
- Amendment 2026-10-17: worktree-lifecycle - Idle full compaction and lease messages (gap closure, plans 02-30 to 02-41)
- Amendment 2026-10-17: fact-store-interface - Maintenance options and lease holder (gap closure, plans 02-30 to 02-41)
- Amendment 2026-10-17: mcp-contract - Unbuilt repositories (gap closure, plans 02-30 to 02-41)
- Amendment 2026-10-17: command-runner - Git option allowlist (gap closure, plans 02-30 to 02-41)
- Amendment 2026-10-17: tenant-composition - Idle eviction, git timeouts and store identity (gap closure, plans 02-30 to 02-41)
- Amendment 2026-10-17: language-modules - Parser pool deadlines (gap closure, plan 02-39)
- Amendment 2026-10-17: command-runner - One pathspec-free ls-files listing for the ignore check (gap closure, plan 02-46)
- Amendment 2026-10-17: tenant-composition - Source Tree ignore verdicts and attribute prefetch (gap closure, plan 02-46)
- Amendment 2026-10-18: mcp-contract - Phase 3 contract changes
- Amendment 2026-10-18: fact-model - Phase 3 fact kinds
- Amendment 2026-10-18: fact-store-interface - Phase 3 interface additions
- Amendment 2026-10-18: query-and-policy - explain as a Query request kind
- Amendment 2026-10-18: value-dashboard - Ratings table
- Amendment 2026-10-18: command-runner - Compiler worker built-in and exact-argv approvals
- Amendment 2026-10-18: trust-boundaries - Per-command approvals, MCP origin and compiler trust
- Amendment 2026-10-18: language-modules - TypeScript project model, adapter ids and manifest version 2
- Amendment 2026-11-15: product-boundary - Positioning as the code-fact producer layer (atlas-vs-omnigraph.md P1)
- Amendment 2026-11-15: mcp-contract - Value claim is cited exact facts at bounded cost (gate-redefinition §5a)
- Amendment 2026-11-15: value-dashboard - Premise is cited exact facts at bounded cost (gate-redefinition §5a)
- Amendment 2026-12-21: product-boundary - proposed supersession by the module map
- Amendment 2026-12-21: trust-boundaries - network, sign-off and exact-fact sources
- Amendment 2026-12-21: command-runner - linters as check runners
- Amendment 2026-12-21: language-modules - proposed merge into the Code Map
- Amendment 2026-12-21: fact-model - identity across graph back-ends and new fact kinds
- Amendment 2026-12-21: fact-store-interface - second and third fact kinds
- Amendment 2026-12-21: sqlite-store - network wording and the team store
- Amendment 2026-12-21: tenant-composition - proposed supersession by the module map
- Amendment 2026-12-21: worktree-lifecycle - the Code Map owns the freshness contract
- Amendment 2026-12-21: query-and-policy - proposed supersession by the Guide
- Amendment 2026-12-21: mcp-contract - proposed merge into the Guide
- Amendment 2026-12-21: value-dashboard - proposed retirement
- Amendment 2026-12-21: host-process-model - the solo runtime
- Amendment 2026-12-21: guide-role-in-the-software-factory - block and redirect, and success measures
- Amendment 2026-12-21: governed-rules-as-okf-concepts - the settled sign-off split and rule families
- Amendment 2026-12-23: host-process-model - what counts as active
- Amendment 2026-12-23: trust-boundaries - the first network read and the shared rules folder
- Amendment 2026-12-23: command-runner - the ESLint worker, two git reads and the staged index file
- Amendment 2026-12-23: trust-boundaries - an unreadable user configuration stops the download
- Amendment 2026-12-23: command-runner - an unreadable user configuration keeps the linter off
- Amendment 2026-12-23: fact-store-interface - the catalog as a second database
- Amendment 2026-12-23: value-dashboard - counts of verdicts and findings
- Amendment 2026-12-23: governed-rules-as-okf-concepts - the types, the folders and the shared folder
- Amendment 2026-12-23: guide-ask-and-tell - several breaks, repeats, the diff check, Stop and an asked check
- Amendment 2026-12-23: rulebook-and-rule-lifecycle - the rule file, approval, exceptions, protected files and the asked check
- Amendment 2026-12-23: sdk-catalog - Node and TypeScript facts as built
- Amendment 2026-12-23: spec-grilling-and-completeness - item IDs and research that isn't told the goal
- Amendment 2026-12-24: sdk-catalog - reading the whole Node document
- Amendment 2026-12-24: rulebook-and-rule-lifecycle - browser globals and built-in replacements
- Amendment 2026-12-27: guide-role-in-the-software-factory - the guide's place in an agent design pattern
- Amendment 2026-12-27: guide-ask-and-tell - answers that look right, repeats, and the tools that are listed
- Amendment 2026-12-27: spec-grilling-and-completeness - how grilling ends, and answers that disagree
- Amendment 2026-12-27: self-improvement-and-autonomy - what a person sees before they approve
- Amendment 2026-12-27: multi-agent-coordination - keeping agents apart, not directing them
- Amendment 2026-12-28: memory-beside-mempalace - how far memory has read, what is superseded, and where links live
- Amendment 2026-12-28: self-improvement-and-autonomy - a late outcome counts as new
- Amendment 2026-12-29: governed-rules-as-okf-concepts - a person approves every authored rule
- Amendment 2026-12-29: rulebook-and-rule-lifecycle - a person approves every authored rule
- Amendment 2026-12-29: spec-grilling-and-completeness - a change is held for the items it names
