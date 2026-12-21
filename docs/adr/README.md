# gsd‑atlas Architecture Decision Records

Each ADR records one decision: what was decided, why, and what follows. ADRs are append‑only; later changes are dated amendment sections, never rewrites. Conventions follow open‑gsd/gsd‑core `docs/adr/README.md`.

## Ratification status
Every record in this folder has a number and the status Accepted. The twelve records numbered before the MVP gate (their Ratified dates are in the Ratification log) were ratified together with the last two in one pass on 2026-10-18; the log lists the issues and describes the pass. From now on a record is changed only by a dated amendment section appended to it, or replaced by a new record that supersedes it. New records are named `<issue#>-<kebab-slug>.md` from the start.

**Amendment 2026-12-19:** every record below is now **Proposed**, not Accepted. Atlas is alpha, and the maintainer (@trek-e, 2026-12-18) said its ADRs and PRD "are not set yet" and that marking them Accepted "is incorrect and overzealous". The ratification history below is kept as history only.

## Naming
ADRs are named `<issue#>-<kebab-slug>.md`, with the number of the GitHub issue that proposes them. The eight Phase 1 ADRs were ratified on 2026-10-15 (issue opened, file renamed, Status Accepted); the Ratification log below lists the issues. The four Phase 2 ADRs were ratified on 2026-10-16 (issues 11 to 14). The last two ADRs were numbered at the MVP gate on 2026-10-18 (issues 15 and 16).

## Status vocabulary
`Proposed` (written and under review, not yet accepted) · `Accepted` · `Superseded` (must link its successor) · `Retired`.

## Pre‑MVP set
These decisions shape the MVP's code and data, and are expensive to reverse once data exists. **MVP = working with gsd‑core development:** TypeScript (`.cts` → `.cjs`) on gsd‑core, local and resolved facts, the store, a single‑tenant host, the MCP read tools and the skill (PRD milestones M0–M2). All ADRs were revised after the adversarial design review (`../DESIGN-REVIEW.md`).

| ADR | Decision | DESIGN.md | Status |
|-----|----------|-----------|--------|
| [2-product-boundary](2-product-boundary.md) | Standalone sibling of gsd‑graph; MIT; three OSes; MVP = gsd‑core development; justified against free tools | A1, A13, A14, A16 | Proposed |
| [6-fact-model](6-fact-model.md) | Local facts by blob id, resolved edges by overlay and context; stable symbol identity; provenance, spans, confidence | A2, A8, A19, A45 | Proposed |
| [8-sqlite-store](8-sqlite-store.md) | SQLite via `node:sqlite` behind the Fact Store, driver internal and conformance‑tested; synced‑folder fallback; lazy rebuilds; real‑corpus budgets | A3, A4, A13, A17, A18, A50 | Proposed |
| [7-fact-store-interface](7-fact-store-interface.md) | One Fact Store module with a fact‑level seam; `at(worktree)` reader with `Answer<T>`; single writer lease; typed maintenance; SQL driver internal; no fake store | A2, A3, A5, A17, A20, A21, A26, A45, A46 | Proposed |
| [16-host-process-model](16-host-process-model.md) | One host per user and major version; repos as isolated tenants; versioned protocol; secure local transport; fair scheduling; no caps | A22–A28, A39–A43, A46, A49 | Proposed |
| [5-language-modules](5-language-modules.md) | Languages are data; shared Grammar Engine; PreciseResolver seam; three tiers; grammars built from pinned upstream with a parse‑error budget; what counts as source | A6, A7, A9, A25, A47, A48 | Proposed |
| [11-worktree-lifecycle](11-worktree-lifecycle.md) | Overlays; collect when in git or past grace; history from git; submodules; watch fallback | A5, A20, A21, A43 | Proposed |
| [13-mcp-contract](13-mcp-contract.md) | MCP tool set, response envelope, ranking, token budgets, freshness and degraded flags, untrusted‑text fencing, CLI parity | A11, A12, A26, A32, A44, A51 | Proposed |
| [15-user-controlled-diagnostics](15-user-controlled-diagnostics.md) | No telemetry; diagnostics off by default, approved per data type, submitted as GitHub issues; ↑ ↔ ↓ ratings; `gsd-atlas bug` defect forensics; automatic intake in the repo | A16, A52, A53 | Proposed |
| [12-query-and-policy](12-query-and-policy.md) | One Query module behind MCP, CLI and hooks; a separate pure Policy module with the session ledger | A11, A12, A26, A32–A37, A44, A51, A58 | Proposed |
| [9-tenant-composition](9-tenant-composition.md) | Host composes per‑repo Tenants; Source Tree, Indexer and Governor modules; read‑your‑writes via the Indexer | A4, A19, A22, A24–A28, A40, A47, A49, A59–A62 | Proposed |
| [4-command-runner](4-command-runner.md) | One CommandRunner for every child process; providers declare a CommandSpec, the runner alone decides; sandboxed TypeScript adapter | A9, A44, A54 | Proposed |
| [14-value-dashboard](14-value-dashboard.md) | Local dashboard: separate Metrics module and database; every figure labeled measured/estimated/A/B; no single score; no telemetry | A16, A18, A32, A36, A50, A52, A63 | Proposed |
| [3-trust-boundaries](3-trust-boundaries.md) | Permissions only from user config; built‑in providers on by default; endpoint security; untrusted text fenced | A9, A16, A27, A44 | Proposed |

## Proposed records
Records written after the MVP gate and still under review. Nothing in them is accepted; the maintainer decides on each through its issue.

| ADR | Decision | Status |
|-----|----------|--------|
| [22-guide-role-in-the-software-factory](22-guide-role-in-the-software-factory.md) | Atlas is the guide in a three-role software factory, in tandem with a builder and Warden of the Gate, never pinned | Proposed |
| [23-governed-rules-as-okf-concepts](23-governed-rules-as-okf-concepts.md) | Governed rules and decisions are Open Knowledge Format concepts; only human-verified stable rules are enforced | Proposed |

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
Dated amendment sections appended to Accepted ADRs, one line per amendment. The original text is never edited.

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

## Before M4 (not needed for the MVP)
- **SDK facts and providers** (A10, A29–A31): local‑only SDK facts, provider order, language levels, TypeScript 6/7 adapters.
- **Agent enforcement** (A33–A38): skill routing, hooks, policy modes, pre‑commit backstop.
- **Embeddings** (A15): opt‑in vectors post‑1.0.
