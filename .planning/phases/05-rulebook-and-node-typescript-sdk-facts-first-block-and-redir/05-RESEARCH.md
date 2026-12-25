# Phase 5: Rulebook and Node/TypeScript SDK Facts: First Block and Redirect - Research

**Researched:** 2026-12-23
**Domain:** Rule engine over SDK facts; Node and TypeScript API data; agent hooks (Claude Code, Codex); git and CI checks
**Confidence:** MEDIUM-HIGH. Node data, hook behaviour and the codebase were checked directly. Guard forms, file formats and table layouts are proposals.

**How claims are marked**

- `[VERIFIED: file:lines]` read in the code this session.
- `[VERIFIED: run]` run and observed on 2026-12-23.
- `[CITED: url]` vendor page or vendor source read on 2026-12-23.
- `[ASSUMED]` not checked. Each is in the Assumptions Log with a way to close it.
- `[PROPOSED]` a design recommendation of this research. Every new type name, key, path, code number and command name is one. None exists in the repository yet.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

#### What gets blocked
- **D-01:** Every experimental Node API blocks, at all levels (1, 1.0, 1.1, 1.2). The approved way is the named replacement when there is one, otherwise "use a stable API, or ask a person to allow this one by name".
- **D-02:** Only breaks that the change adds can block. Atlas compares the findings before and after the change, not only the changed lines. Breaks that were already there are advice. The commit hook and CI compare the same way against the base commit.
- **D-03:** Atlas accepts a published, short list of availability guards it can prove from the code, such as a `typeof` or `in` check on the API or a Node version comparison around the use. A guard in a form it cannot read gives advice, not a block.
- **D-04:** Confirming the profile starts the download of Node's API data. The resident host then rechecks in the background with a cheap "has it changed" request, and a command refreshes on demand. Until the data is there, the rules are `unchecked`.
- **D-05:** A deprecated API with a named replacement blocks. A deprecated API without one, and every API Node marks Legacy (stability 3), is advice.
- **D-06:** The rules apply to all files alike: shipped code, tests, build scripts and tool configuration.
- **D-07:** An API must exist in every version that the `engines` range allows. Back-ports count, and the block names the versions that lack the API.
- **D-08:** `@deprecated` marks in TypeScript's lib files and installed `@types` packages follow D-05. Where Node's own data and `@types/node` disagree on a Node API, Node's data wins.

#### Commit and CI checks
- **D-09:** A separate command, run inside a repository, sets up the git pre-commit hook. It adds a hook only when none exists. When husky, lefthook or any other hook is present, it changes nothing and prints the line to add. `init` stays user-level.
- **D-10:** The CI check is a CLI command that works in any CI system, plus a documented GitHub Actions example. No published action.
- **D-11:** In CI, unchecked rules never fail the check while at least one rule was checked; the count and the reasons are shown. When no rule could be checked at all, the check fails with its own exit code, distinct from a rule break.
- **D-12:** The full lane runs the project's own typescript-eslint and config, and reports only the linter rules that an Atlas rule names. When the linter is missing, those rules are `unchecked`.
- **D-13:** In CI without a confirmed profile the check passes. It lists findings as advice, and its first line says that nothing is enforced until a person confirms the profile. This case is not the failure in D-11.
- **D-14:** When the host is down, the commit hook starts it the way the CLI does and runs the full lane. If that fails, the commit goes ahead with a visible warning.

#### Overruling a block
- **D-15:** A person allows a blocked use with a CLI command in a terminal: a reason and their typed id, as for confirming the profile. The exception is an OKF file in the repository, honoured by the edit hooks, the commit hook and CI. A code comment is not an exception. — **Reversibility:** costly — repositories will hold committed exception files, so a later format change needs a migration.
- **D-16:** An exception covers one API under one rule in the whole repository. The person can narrow it to a folder or a file.
- **D-17:** Atlas flags an exception for review when the fact behind it changes. It keeps working until a person decides. An end date is optional.
- **D-18:** A repository exception never allows what a business rule blocks. That exception belongs in the business bundle, and the block names the bundle.
- **D-19:** The escalation text tells the agent to stop this change, carry on with other work if it can, and report to the person or planner with the rule, what was tried and the exact command that would allow it.
- **D-20:** A person can lower a built-in rule to advice for a repository, with a reason and their id, saved like an exception. This is not possible for a business rule.
- **D-21:** A blocked agent may send a draft exception with its reason. The draft allows nothing until a person approves it.
- **D-22:** Local Metrics keeps two separate counts: a person allowed a use or lowered a rule, and advice was given but the code was committed unchanged.

#### Rule files and approval
- **D-23:** A hand-written rule can check three things: a banned symbol, a banned import (optionally only in certain folders), and a required typescript-eslint rule. Each names the approved way. A rule without a check is served as cited guidance. — **Reversibility:** costly — business bundles outside this repository will be written against this check format.
- **D-24:** A business's shared rules are a local folder named in the person's user settings. CI passes the folder to the check command. Atlas fetches nothing, and repository settings cannot name, remove or replace the folder.
- **D-25:** A person approves a draft rule or exception with a CLI command that shows the whole draft and asks for their id. Editing the file by hand and adding the approval lines is allowed too. The result goes through a normal pull request.
- **D-26:** The CI check fails when the approval of a rule, profile change or exception is missing or older than its content. It lists every new approval, profile change and exception at the top of its report. The pull request's reviewer is the real safeguard; Atlas does not claim to prove who typed an id.

#### Changes made another way
- **D-27:** When the check after a shell command finds a break, Atlas sends the same message as a block, says that the change is already written, and asks the agent to correct it. Atlas never changes or reverts files.
- **D-28:** At Stop, Atlas holds the agent once with all open breaks in one message. When the agent stops again with a break still open, Atlas escalates to the person and lets the session end.
- **D-29:** An agent is held only to what changed between just before and just after its own command. Other changes are listed as "not from this session" and judged at commit and in CI.

#### Block message
- **D-30:** A block lists every new break in the edit, each with the approved way first, then the rule, then the facts with source and date. When it is too long, it is cut and says how many are left and how to ask for them. — **Reversibility:** costly — the published verdict schema holds one rule per verdict today, and gsd-core and Warden may read it.
- **D-31:** A message gives versions, status and replacement as facts with a link, and quotes at most the one-line deprecation note.

#### Codex
- **D-32:** `init` writes the Codex hooks to the person's own Codex settings, never to the repository, and prints that they must be trusted with `/hooks`. `status` says "not seen yet" until the first Codex hook call arrives.
- **D-33:** The Codex hooks cover the same moments as Claude Code (before a file edit, after a shell command, at Stop) wherever Codex supports them. A gap is documented.

#### Protected files
- **D-34:** Rules, the environment profile, exceptions and checklists are protected: an agent's edit becomes a draft. Decision records and other OKF files stay freely editable.
- **D-35:** Every agent change to an approved rule becomes a draft first, typos included, also when the agent says a person asked for it. The approved version stays in force until a person approves the draft.

#### Built-in rules, upgrades and command names
- **D-36:** The built-in rule families ship in the Atlas package. They hold only Atlas's own wording and no Node or TypeScript text. A repository holds only its own rules, exceptions and lowered rules. A command shows the built-in ones.
- **D-37:** For a profile confirmed in an earlier version, blocking starts as soon as the facts are there. The first session says so and names the command that lowers a rule.
- **D-38:** The new commands are grouped under `gsd-atlas rules` (list), `rules allow`, `rules lower` and `rules approve`. `gsd-atlas check` judges a diff. The existing `gsd-atlas allow` keeps its meaning (approving a command Atlas may run). — **Reversibility:** costly — command names are published in the docs, the block messages and people's CI files.

#### Asking first
- **D-39:** A `how` answer gives the applicable rules as requirements with the approved way, then relevant exceptions, then advice marked as optional, within the token budget. It names the rules that could not be checked.
- **D-40:** A `check` answer lists new breaks in full, with the same verdicts as the hooks and CI. Older breaks in the touched files appear as one count, with a way to list them.

#### Proof and own use
- **D-41:** Automated tests use small sample repositories. The whole flow is then run in a fresh temporary clone of the public gsd-core. The team's own gsd-core folder is never touched.
- **D-42:** gsd-atlas runs the check on its own pull requests in this phase, but not as a required check until the team decides.

#### Documentation
- **D-43:** Every documentation update in this phase is written with the installed skill `writing-docs-with-diataxis`. Plans that touch `README.md` or `docs/` name it.

#### Process steps
- **D-44 [informational]:** After the automated checks, a person does a short hands-on check with Claude Code and with Codex (part of D-41).
- **D-45 [informational]:** A person confirms the environment profile of gsd-atlas itself, so that D-42 has something to enforce.

### Claude's Discretion

No choice was handed over as "you decide". These technical points were not discussed and are open: the OKF type names and file paths for rules, exceptions and lowered rules; the exact list of guard forms; how the use of an API is proven from the code in the fast lane; exit code numbers; names of the commands for refreshing facts and for the git hook; the recheck interval; store tables.

### Deferred Ideas (OUT OF SCOPE)

Options that were turned down for this phase and could return later:
- Code patterns (syntax-tree queries) in hand-written rules
- A published GitHub Action
- Shared rules fetched from a git address
- Proof of approval through a GitHub review or a signed commit

Reviewed Todos (not folded). All four matched by keyword only, and the phase goal needs none of them.
- Add an allowed range setting for the hook port — placed after the MVP by the team
- Move the precise tier to TypeScript 7 — its own work after the alpha; Phase 5 only reads TypeScript 7 lib files
- Offline embedding retrieval spike — retrieval research, not rules
- Windows support after the initial alpha — postponed by the team
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description (short) | Research support |
|----|---------------------|------------------|
| FOUND-06 | SDK, rule-family and memory-link typed tables; conformance on both drivers | Pattern 7 (tables, machine-level catalog) |
| PROF-06 | Answers and verdicts scoped by the profile; no unguarded API above target | Patterns 2, 3; Pitfall 3 (replacement filtering) |
| SDK-01 | Node facts from `all.json` on the developer's machine | Patterns 1, 2, 7 |
| SDK-02 | TypeScript lib facts (6 and 7.x layouts) and `@types` | Pattern 4; Standard Stack |
| SDK-03 | `lookup(symbol, sdkId)` with availability, source, date | Pattern 7 |
| SDK-07 | No SDK corpus committed or packaged; CI check | Pattern 12 |
| RULE-01 | Built-in rule families over SDK tables | Patterns 1, 6 |
| RULE-02 | Repository and business OKF bundles | Pattern 6 |
| RULE-03 | Source, version, platforms, status, verifier, enforcement in citations | Patterns 6, 11 |
| RULE-04 | Class set by source adapter; only user config registers exact-fact | Pattern 6; Security |
| RULE-05 | Block only when proven, confirmed, enforceable, approved way | Patterns 1, 4 |
| RULE-06 | Unknown is never a break; `unchecked` with reason | Patterns 1, 4, 11 |
| RULE-07 | Stricter wins; repository never weakens business | Pattern 6 |
| RULE-08 | `fast` and `full` lanes | Patterns 4, 10 |
| RULE-11 | Lifecycle writes keep verification | Pattern 6 |
| RULE-12 | Agents propose drafts only | Pattern 6 |
| RULE-13 | `apply` is the one writer; refuses agent approvals | Pattern 6; Security |
| RULE-14 | Agent edits become drafts; CI requires verification | Pattern 6 |
| RULE-15 | Own OKF reader; unreadable files reported by name and count | Pattern 6; Pitfall 8 |
| RULE-16 | Per-source failures; vanished source marks rules stale | Pattern 7 (`stale` column) |
| GUIDE-05 | PreToolUse deny on edits and Xcode MCP writes | Pattern 9 |
| GUIDE-06 | Reads and searches never blocked | Pattern 9 |
| GUIDE-08 | Third attempt escalates; ledger survives restart | Pattern 5 |
| GUIDE-09 | Diff check after shell and at Stop | Pattern 5 |
| GUIDE-13 | Pre-commit and CI on `full` lane | Patterns 5, 7 |
| INTG-01 | Codex hooks, `apply_patch` payloads | Pattern 8 |
| MEAS-01 | Local counts with no code, paths or symbols | Pattern 11; Security |
| COORD-08 | `ask check` over a diff, same verdicts | Patterns 5, 11 |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

- Node 24.16 or newer. Install with `npm ci --ignore-scripts`. Versions are exact. Ask before adding a dependency or changing a version no approved plan covers.
- Static checks: `npm run lint && npm run typecheck && npm run schema:check`. Full suite `npm test` deletes and rebuilds `dist/`, needs the network, and runs once at a time per checkout. Test one file with `node --test <file>`.
- A new folder under `src/` needs an entry in `MODULES` (`eslint.config.js`); `src/lint/boundaries.test.ts` checks the list length. If lint rejects an import, change the import, not the rule.
- Run `scripts/docs-reference.test.ts` after changing a command, flag, MCP tool, degraded code, `README.md` or user docs.
- stdout carries the MCP protocol; the CLI writes through the injected `io`.
- Do not run or extend the retired evaluation (`docs/eval/`, `corpora/`, gate scripts).
- No person names or handles in code, docs, commits or pull requests.
- No Apple or other vendor SDK content or rule text in the repository or package. Keep the private validation app out. Do not pin gsd-core or Warden. No date-based goals.
- PRD and ADRs are open proposals. Change an ADR only by a dated amendment at its end.
- Atlas sends no usage data; anything beyond ADR 15's list needs a team decision.
- Pull requests are opened ready for review. File changes start through a GSD command.
- Refer to the agent as "the agent" in messages and questions (user-level directive).

## Summary

No new dependency is needed. The work is mostly new logic on seams that exist: the Guide's `decide` (`src/guide/tell.ts`), the OKF reader in `src/rulebook/`, the grammar engine, the Command Runner, the Source Tree, the session ledger and the two hook adapters.

Nine findings change the plan.

1. **One Node docs file does not record back-ports from newer lines.** "Exists in every version of the range" needs the union of the `added` lists from every release line the range touches. [VERIFIED: run]
2. **An Edit is judged today on its replacement fragment only** (`src/hook-adapters/claude-code.ts:39-41`). The before/after comparison of D-02 needs the whole proposed file.
3. **A failing shell command fires `PostToolUseFailure`, not `PostToolUse`,** in Claude Code. The after-shell check must hook both. [CITED: code.claude.com/docs/en/hooks]
4. **Codex has no HTTP hook.** It takes `command` and `mcp_tool` handlers, so Codex hooks are command hooks. [CITED: learn.chatgpt.com/docs/hooks]
5. **A CI runner has no facts.** `judge` may not use the network, so `check` must build the catalog first, or every CI run ends as "nothing checked" (D-11).
6. **A named replacement can itself break a rule** (newer than the floor, or experimental). The approved way must pass the same checks before it is shown.
7. **The git spec pins `core.hooksPath` to the null device** (`src/command-runner/git-spec.ts:158`), so the Command Runner cannot discover husky or a custom hooks directory as it stands.
8. **`node:sqlite` is marked experimental or release candidate in every line,** so gsd-atlas breaks its own D-01 rule. Existing uses are advice; new ones block (D-42, D-45). The team will want an exception file. [VERIFIED: run]
9. **The OKF helper is stricter than the OKF specification:** it rejects a bare `verified` mapping, which the specification says consumers must accept.

**Primary recommendation:** build in this order: catalog (Node, then TypeScript) with its tables; rule reader and exact-fact families; the `uses` analysis and `judge`; wire `judge` into `tell` for Claude Code edits (first block and retry); then diff check, `check`, git hook, Codex, person commands and docs.

## Architectural Responsibility Map

| Capability | Primary | Secondary | Rationale |
|------------|---------|-----------|-----------|
| Download and parse Node data, parse `.d.ts` | `src/sdk/` (new folder, already in `MODULES`), run by the resident host | Fact Store | `rulebook` may not load a compiler; `sdk` may |
| SDK, rule and link tables | `src/fact-store/` | `src/sqlite/` | FOUND-06: behind the fact-level interface |
| `judge`, `apply`, OKF bundles, precedence, guards, API-use analysis | `src/rulebook/` | grammar engine, Source Tree | ADR 32's two operations |
| Verdicts, repeat counts, snapshots, Stop state | `src/guide/` (ledger) | host | One session ledger already exists |
| Hook payloads and outputs | `src/hook-adapters/` | host client | Adapters import only the host client |
| Linter run | `src/command-runner/` (new built-in worker) | rulebook maps rule ids | Only place a process starts |
| `rules`, `check`, git-hook install | `src/cli/` | host | CLI is an adapter; the host writes stores |
| Local counts | `src/metrics/` | guide, rulebook | Closed vocabulary |

## Standard Stack

### Core (all installed already) [VERIFIED: package.json, read this session]

| Library | Version | Use in this phase |
|---------|---------|-------------------|
| Node global `fetch`, `node:crypto` | runtime | Catalog download with `If-None-Match`; content hashes |
| typescript | 6.0.3 | `createSourceFile` over lib and `@types` `.d.ts` in `sdk` |
| web-tree-sitter | 0.27.3 | API-use analysis with Rulebook-owned queries |
| semver | 7.8.6 | `engines` ranges (`intersects`) |
| yaml | 2.9.1 | OKF frontmatter |
| zod | 4.6.7 | Validate downloaded JSON, hook payloads, rule frontmatter |

`src/rulebook/profile/semver.d.ts` declares only the functions used today; add `intersects`.

### Supporting

| Library | Version | Use |
|---------|---------|-----|
| The project's own eslint and typescript-eslint | whatever the repository has | `full` lane only; never a dependency of Atlas |
| eslint 10.17.0, typescript-eslint 8.77.0 (dev) | current on the registry [VERIFIED: run] | Test the linter worker |

typescript-eslint 8.77.0 declares `typescript >=4.8.4 <6.1.0` [VERIFIED: run, `npm view`]. A project on TypeScript 7 gets `unchecked` for linter rules unless its own setup lints successfully.

### Alternatives considered

| Instead of | Could use | Why not |
|------------|-----------|---------|
| Rulebook `uses` query | TypeScript program or precise resolver | `fast` starts no process and `rulebook` is compiler-free |
| Parsing Node markdown | `all.json` | `all.json` is what SDK-01 names; markdown is only a cross-check |
| New MCP tool for Codex `mcp_tool` hooks | command hooks | Adds a tool to the agent's tool list, and still needs patch parsing |

**Installation:** none.

## Package Legitimacy Audit

No external package is installed in this phase. No audit rows.

## Architecture Patterns

### System Architecture Diagram

```
 confirm profile / `rules refresh` / background recheck
        |
        v
 sdk: nodejs.org index.json -> all.json per line   project node_modules .d.ts
        |                                                   |
        +--------------------> catalog tables <-------------+
                                     |
 rules: built-in families + okf/ + business folder -> rulebook loader
                                     |
 Claude/Codex hook -> adapter -> host `tell` ------> judge(before, after, profile, lane)
 git pre-commit, CI -> `gsd-atlas check` ----------^      |          |
 ask check ----------------------------------------^      |          +-- full lane only: eslint worker
                                                          v
                                   findings: new+proven -> redirect | escalate
                                             old/unproven -> advice
                                             no facts     -> unchecked
                                                          |
                                      session ledger (counts, snapshot, held) + Metrics
```

### Recommended project structure [PROPOSED]

```
src/sdk/            node/ (fetch, parse), typescript/ (d.ts parse), lookup.ts, index.ts
src/rulebook/       families/ (built-in, Atlas wording), bundle/ (OKF load), uses/ (queries, scope, guards),
                    judge.ts, apply.ts
src/command-runner/ eslint worker shape
src/hook-adapters/  codex.ts, patch.ts, claude-code.ts (extended)
```

Built-in families: write them as TypeScript constants. They then ship inside `dist/` with no change to `package.json` `files`, and no parser path can be fed by a repository. `gsd-atlas rules` prints them (D-36). ADR 23 and RULE-01 speak of rule-family *concepts*: if the team wants them as Markdown files, add a `rules/` folder to `files` and to the package test.

---

### Pattern 1: Stability of a module member (open point 1)

**Data facts** [VERIFIED: run]
- Sizes: line 22 about 7.6 MB, 24 about 8.7 MB, 26 about 9.3 MB.
- Entries carry `textRaw`, `name`, `type`, `stability` (number), `stabilityText`, `meta.{added,deprecated,removed,changes}`; top-level entries carry `source: doc/api/<page>.md`.
- Lines 22 and 24 write experimental as `1` with the sub-level in the text. Line 26 writes `1.1` and `1.2` as numbers. Parse experimental as `Math.floor(stability) === 1`.

Real-parser counts:

| Line | Experimental (with a named replacement) | Deprecated (with a replacement cue / with a code span) | Legacy |
|------|------|------|------|
| 22 | 190 (3) | 72 (50 / 48) | 17 |
| 24 | 198 (3) | 58 (37 / 34) | 18 |
| 26 | 238 (3, all sub-levels) | 59 (40 / 37) | 22 |

Entries include CLI flags, error codes and doc sections, not only APIs. The replacement is prose. **Rule:** a replacement is "named" only when a code span in the note resolves to a catalog symbol; otherwise the deprecation is advice (D-05, RULE-05). [PROPOSED] The note "Use the WHATWG URL API instead" names no symbol; a small hand-written alias list in Atlas could cover such cases.

Most members have no stability of their own. In line 24, of roughly 3200 method, property, class and event entries, most inherit from an ancestor and about 190 methods have none anywhere. [VERIFIED: run]

**Three hazards** [VERIFIED: run]
1. A symbol can be documented on a page other than the module it is imported from. `AsyncLocalStorage` comes from `node:async_hooks` (an experimental page) and is documented as stable on the `async_context` page; `async_hooks` also has a stub entry with no `added`. Inheritance must follow the page that documents the member (the entry with `meta.added` wins), never the import specifier.
2. Line 22's `all.json` marks the whole `module` page experimental although its raw markdown has no page-level stability. The generator lifted a member's marker. Trusting it would block `createRequire`.
3. Property entries often have `name: "Type"`. Parse the member name from `textRaw`.

**Inheritance rule** [PROPOSED]
1. The entry's own stability wins.
2. Else the enclosing class's.
3. Else the documenting page's, but only when the floor line and the newest line both give the page that stability (or the newest does not document it).
4. Else `unknown`: never a block.

Also: stability is "as of the latest release of that line". An API that was experimental in the floor version and stabilised later in the same line reads as stable. Do not parse `changes` prose to recover this; document it as a limit.

Pages experimental as a whole include `sqlite`, `async_hooks`, `wasi`, `trace_events`, `single_executable_applications`; `domain` and `punycode` are deprecated pages.

**API keys.** Headings use receiver names (`fs.`, `fsPromises.`, `dnsPromises.`, `timersPromises.`, `process.`, `util.`), and `fs/promises` members sit in a nested section of the `fs` page. Atlas needs its own table from receiver name to import specifier. About 170 distinct receiver tokens appear, many of them instance variables (`buf`, `socket`, `filehandle`); those are instance members and stay unprovable. [VERIFIED: run]

**Limit:** some deprecations are listed only on the deprecations page and carry no stability marker on the API itself. [ASSUMED] Close by comparing the `DEP` list against entries with stability 0 while writing the parser.

### Pattern 2: Version lists and `engines` ranges (open point 2)

**Facts** [VERIFIED: run]
- `meta.added` is a string or a list (up to three entries in line 24); `deprecated` and `removed` likewise.
- The line 24 docs list only the 24.x back-port of `crypto.createMac`; the line 26 docs list only the 26.x version. Neither file alone is complete.

**Catalog build.** Fetch `dist/index.json`; take the newest non-prerelease of every major that the range intersects, from the floor's major to the newest released; download each pinned `/docs/vX.Y.Z/api/all.json`; union `added` per API key.

**Existence.** An API with list L exists at version v when some entry of L has v's major and v is at or above it, or v's major is above every major in L. Express the absent set as a semver range and test `semver.intersects(effectiveRange, absentRange)`. The block names the absent sub-ranges (D-07).

**Effective range.** The profile stores only the floor (`'deployment-targets': { readonly node: string | null }`, `src/rulebook/profile/concept.ts:50`). The full range is in the evidence entry for `node_floor` (`raw`). Use `evidence range AND >=confirmed floor`. This handles `>=20.12 || >=22`, a person-raised floor and open ranges. No `engines` range means the rule is `unchecked`.

**Member without `added`.** The class or page `added` is only a lower bound: proven absent below it, unknown above. Removal is proven only by `meta.removed`; absence from newer docs is not proof.

**Falsification test** (union result against pinned docs) [VERIFIED: run]:

| Pinned docs | Present and computed present | Absent and computed absent | Documented but computed absent | Not documented but computed present |
|---|---|---|---|---|
| 22.12.0 | 1508 | 397 | 2 | 71 |
| 24.5.0 | 1601 | 337 | 2 | 38 |

The two false "absent" results are lists with later entries that record option additions or a re-addition, not the API's first appearance (`socket.setKeepAlive`, `context.diagnostic`). A false block is the worse error. **Rule** [PROPOSED]: when one list holds two entries for the same major, or an entry with major 0 beside modern ones, take the earliest entry per line and treat higher gaps as present. Keep both cases as regression fixtures (rewritten with invented names). The "computed present" errors are misses, which are safe.

### Pattern 3: Guard forms Atlas proves (open point 3) [PROPOSED]

Guards apply to the **availability** (floor) rule only. A guard does not excuse an experimental or deprecated use (D-01, D-05).

`N` is the guarded API expression, written the same way in test and use (same import binding or global name).

| Form | Shape |
|------|-------|
| Type test | `typeof N === 'function'`, `!== 'undefined'` |
| Presence test | `'member' in ns` |
| Truthiness | `if (N)`, `N && use`, `N ? use : other` |
| Optional call | `N?.()` |
| Early exit | `if (!N) return/throw/continue/break;` then use later in the same block |
| Version test | `semver.gte/satisfies(process.versions.node, '<literal>')`; `Number(process.versions.node.split('.')[0]) >= <literal>` |

A version test proves the guard only when the guarded range lies inside the versions that have the API.

Falls to advice: a test stored in a variable, a helper function, destructured version numbers, `try/catch` around the call, computed member names, a test in another file.

**A static named import cannot be guarded.** `import { missing } from 'node:fs'` fails at link time with `SyntaxError`, while a namespace import and `require` destructuring give `undefined`. [VERIFIED: run, Node 26.15.1] So a named ES import of an API above the floor blocks even if the use is guarded, and the approved way is a namespace import plus a guard.

### Pattern 4: Proving API use in the `fast` lane (open point 4)

**What exists.** A query slot takes any query text (`GrammarInput.queries: { tags?, refs?, imports? }`, `src/grammar-engine/types.ts:12-19`) and returns captures with spans and match numbers. The `imports.scm` files capture ES import forms and `require` forms. The stored reference facts keep no receiver for member sites and no globals, so they cannot prove use. Judge parses the content itself. [VERIFIED: `modules/typescript/queries/imports.scm`; `src/grammar-engine/extract.ts`]

**Recommendation** [PROPOSED]: load the same `grammar.wasm` with Rulebook-owned queries (imports, member chains, identifiers, declarations, scopes, guard conditions). No change to module manifests or the engine. Parse "before" and "after" in memory. No process starts.

| Proven | Not proven (no block) |
|--------|----------------------|
| Named import or re-export from a Node specifier, `node:` prefix or not | `fs[name]`, spread or passed-around namespace |
| `ns.member` where `ns` is an import or `require` binding not shadowed | Alias of the namespace (`const f = fs; f.x`) |
| `require` destructuring; `await import('literal')` destructuring | Non-literal specifiers |
| Global identifier or `process.x` with no local declaration of that name | Re-export through a local wrapper file (the wrapper itself is judged) |
| Import of a whole experimental module (`node:sqlite`) | Instance members on values of unknown type (`buf.x()`, `handle.x()`) |

Type-only imports and type positions are not uses. A use inside a parse-error node is advice. For instance members, emit no finding rather than name-matched advice, which would be noise.

**File types.** The modules claim `.ts .cts .mts` and `.js .cjs .mjs .jsx`; none claims `.tsx` [VERIFIED: `modules/typescript/atlas-lang.json`, and the javascript manifest read this session]. D-06 says all files alike. Report `.tsx` as `unchecked` with a reason, unless the team approves a TSX grammar.

**TypeScript lib facts (SDK-02, D-08).** Installed TypeScript 6.0.3 keeps 108 `lib.*.d.ts` files in `node_modules/typescript/lib/`; the 7.1.2 alias keeps them in the platform package `@typescript/typescript-<os>-<arch>/lib/`. [VERIFIED: run] Read the files the profile's `lib` names, from the project's own install. Most `@deprecated` marks in the DOM lib are instance members and are therefore advice at most; globals and `@types` module exports are provable. Node data wins over `@types/node` for Node APIs.

### Pattern 5: Before and after, the diff check, escalation (open point 5)

**Finding identity** [PROPOSED]: `(rule, api key)` counted per file. New breaks are `count after - count before > 0`. Line numbers are not part of identity. For `check` and `git`, sum counts over all changed files before subtracting (within one rule scope), so a moved or renamed file is not a new break.

**Where "before" and "after" come from**

| Moment | Before | After |
|--------|--------|-------|
| PreToolUse edit | current file in the worktree | file rebuilt from the tool input |
| After shell | recorded at PreToolUse(Bash) | snapshot now |
| Stop | per-session record of open breaks | recheck those files |
| Pre-commit | `HEAD` blobs | staged blobs (`ls-files -s -z` + `cat-file --batch`) |
| CI / `check --base` | base commit | head commit or worktree |

**Rebuilding the proposed file.** `Write` gives `content`. `Edit` gives `old_string`, `new_string`, `replace_all` [CITED: code.claude.com/docs/en/hooks]; the adapter passes only `new_string` today and must pass the whole edit operations for the host to apply to the current file. If `old_string` does not match, proceed: the tool will fail.

**Source Tree gaps.** `snapshot` returns path to blob id without writing objects, and `read(commit, path)` reads by commit. There is no read by blob id and no staged listing. Add them in Source Tree (both git subcommands are already allowed: `['ls-files', ... '-s' ...]`, `['cat-file', new Set(['-e', '--batch', '--batch-check'])]`, `src/command-runner/decide.ts:82,85`).

**After-shell isolation (D-29).** At PreToolUse(Bash), record the snapshot map and, for files that differ from `HEAD`, their findings (dirty content cannot be recovered from git later). Never deny here. After the command, compare maps; "before" for a clean file is its `HEAD` blob. A full hash of 2483 files took 0.16 s here [VERIFIED: run]. In a much larger repository the 2 s hook bound may be exceeded; with no "before" record, report the changes as "not from this session".

**Ledger.** Schema version is `const SCHEMA_VERSION = 2;` (`src/guide/ledger.ts:19`) and the only upgrade step runs `db.exec('DROP TABLE IF EXISTS verdicts')` (`:68`). Version 3 must be additive and keep the verdicts table. Add:
- redirect counts keyed by `(repository, session_id, rule, target)`, **without** `agent_id`, so a subagent retry counts;
- a per `(session, rule)` count (GUIDE-08: counted, not by itself escalating);
- the pre-command snapshot, open breaks, and a "held at Stop" flag.

**Escalation.** Attempts 1 and 2 on the same session, rule and target redirect; the third is `escalate`. A break found by the diff check on a `(rule, target)` already redirected escalates at once (GUIDE-09). `target` is the file path. A replayed event (same tool-use id) returns the stored verdict and must not count again. `const DECIDED_EVERY_TIME: ReadonlySet<EventKind> = new Set(['session_start', 'before_compaction']);` (`src/host/guide.ts:36`): add `stop` and `after_action`, or two identical Stop payloads get one stored answer.

**Stop (D-28).** First stop with open breaks: `{"decision":"block","reason":...}`. Next stop with one still open: do not block; return `systemMessage` (shown to the person) with the escalation text. Keep the "held" flag in the ledger; `stop_hook_active` is a second signal only. No Atlas facts or an unreadable ledger: never hold.

### Pattern 6: OKF concepts, paths, approval (open point 6)

**OKF v0.3 facts** [CITED: github.com/open-knowledge-format/open-knowledge-format SPEC.md]
- Only `type` is required. Unknown keys must be kept; producer keys are `x-<producer>-<name>`.
- `generated {by, at}`; `verified` is a list of `{by, at}`, and a single bare mapping counts as a list of one.
- A verification is current when `at >= generated.at`, **or when `generated` is absent**. Only `human:<id>` gives human review.
- `status` is `draft | stable | deprecated`; absent means stable.
- `index.md` and `log.md` are reserved; dot files are outside the bundle; links out of the bundle are not followed.

**Compared with the code** (`src/rulebook/okf/frontmatter.ts:49-57`): `isCurrentHumanVerification` requires `generated.at` and an array `verified`. So it rejects a bare mapping (a conformance gap for RULE-15: fix) and treats a concept without `generated` as unverified (stricter than OKF: keep for rules, and say so in the reference docs).

**Verification against content.** OKF compares times, not content. An edit that does not bump `generated.at` leaves the approval "current". The profile adds a content hash (`x-atlas-confirmation.content-sha256`, `src/rulebook/profile/concept.ts`). Do the same for rules and exceptions.

**Layout** [PROPOSED]

| Path | `type` | Notes |
|------|--------|-------|
| `okf/atlas/rules/<id>.md` | `Governed Rule` (ADR 23) | authored rules |
| `okf/atlas/exceptions/<id>.md` | `Rule Exception` | D-15 to D-18, D-21 |
| `okf/atlas/lowered/<id>.md` | `Rule Lowering` | D-20 |
| `okf/atlas/drafts/<same path>` | as above, `status: draft` | D-35: the approved file stays untouched |
| business folder | `Governed Rule`, `Rule Exception` | any layout; found by `type` |
| built in | `Rule Family` | package only |

Inside the three rule folders, any `.md` without the expected type, with bad YAML or with an unknown check kind is **reported by name and count** (RULE-15). Elsewhere under `okf/`, a matching `type` is also read.

**What is in force**
- Current approval (human verification, `status: stable`, content hash matches): enforced.
- Otherwise, if the version at `HEAD` (in CI: the base commit) is approved, that version stays in force and the change is reported. This keeps a shell edit from quietly turning a rule into advice (D-35). `SourceTree.read(commit, path)` already exists.
- Otherwise: advice.
- A hand-added approval (D-25) has no content hash. Accept it when `generated.at` parses and a human entry is current; CI then applies D-26 by diff: **any change to the content of an approved concept, other than `verified` and `x-atlas-*`, needs a new verification entry in the same change.** This does not rely on `generated.at` being bumped.

**Lifecycle writes (RULE-11).** `renderConcept` rewrites only changed keys. Never touch `generated.at` when writing `x-atlas-*`. Test it.

**Person commands.** Copy the profile's preview, hash, typed id and refusal of non-CLI callers (`not_permitted`, `src/rulebook/profile/confirm.ts:211-236`; id pattern `const HUMAN_ID = /^[A-Za-z0-9._@-]{1,64}$/;` `:87`).

**Precedence (RULE-07).** Union of blocks: a use is allowed only if every applicable rule allows it. Repository exceptions and lowerings apply to built-in and repository rules only; a business block names the business bundle (D-18). Class comes from the adapter that loaded the file (built-in: exact fact; bundle files: authored); a key in a file claiming otherwise is ignored and reported (RULE-04). Repository config already honours only `adrDirs` (`src/tenant/repo-config.ts`), so add a test that a registration attempt is refused with a diagnostic.

**Business folder (D-24).** A new key in `USER_CONFIG_SCHEMA`, a `z.strictObject` (`src/host/config.ts:54-76`). An unknown or malformed key makes the whole file ignored, which would silently drop business rules and is also what an older Atlas does with a newer file. When the config is rejected, report it and list business rules as `unchecked`.

### Pattern 7: Exit codes, commands, recheck, tables (open point 7)

**Exit codes.** Taken: `EXIT_OK = 0`, `EXIT_USAGE = 1`, `EXIT_FAILURE = 2`, `EXIT_LEASE_HELD = 3` (`src/cli/exit.ts:11-14`). [PROPOSED] `4` rule break, `5` nothing could be checked (D-11). The pre-commit hook must block on `4` only, so that a host or internal failure lets the commit through with a warning (D-14). Put that mapping in a `check` flag, not in shell logic.

**Command names** [PROPOSED]: `gsd-atlas rules refresh` (catalog), `gsd-atlas git-hook install` (`hook <event>` already means agent command hooks, `src/bin/hook-command.ts:40-43`). `gsd-atlas check --staged | --base <commit> [--rules-dir <folder>]`. `resolveCommand` handles two words only for `lang` and `profile confirm`.

**Git hook.** Gitspec pins `core.hooksPath` to the null device, and `rev-parse` allows only `--verify`, `--quiet`, `--git-common-dir`. Finding the real hooks directory needs a reviewed Command Runner change (an ADR 4 amendment) such as one exact `rev-parse --git-path hooks` shape without that override. Treat any of these as "a hook is present": a set `core.hooksPath`, an existing `pre-commit`, `.husky/`, a lefthook or pre-commit config file.

**CI.** `check` runs the catalog build first (network allowed there, not in `judge`), then judges. `rev-list` only allows `--max-parents=0` and `merge-base` is not allowed, so the caller passes `--base`; the GitHub example computes it and checks out full history.

**Recheck interval** [PROPOSED]: once at host start, then every 24 hours while the host runs, a conditional request on `dist/index.json`; download a pinned `all.json` only when a needed line has a new release. Headers observed [VERIFIED: run]: `index.json` about 340 KB with `ETag`, `max-age=3600`; a pinned `all.json` is `immutable`. `If-None-Match` and `If-Modified-Since` return 304 on the `latest-vL.x` files. The interval is a constant that needs the team's approval.

**Network.** No production code calls `fetch` today (the search found none). This is the first. Host only, HTTPS, fixed host `nodejs.org`, no cross-host redirect, size and time limits, schema check, atomic write. Update the docs: indexing and answering still use no network.

**Tables** [PROPOSED]

| Table | Key | Holds |
|-------|-----|-------|
| `sdks` | `sdk_id` | platform, version, build, variant, source URL, read-at, ETag, hash |
| `sdk_symbols` | `sdk_id, symbol_key` | kind, signature, stability and level, one-line note, replacement key |
| `sdk_availability` | `sdk_id, symbol_key, platform` | introduced, deprecated, obsoleted, renamed (lists) |
| `rule_families` / `rules` | scope + id | class, status, check, approved way, verifier, content hash, stale |
| `memory_links` | record + target | link kind (created now, filled by a later phase) |

SDK ids, for example `node:<release>` and `typescript:<version>`. `lookup` returns what ADR 33 lists.

**Where the catalog lives.** ADR 33 decision 7 says SDK tables in the Fact Store, shared per machine by SDK id; the Fact Store today is one file per repository. Earlier amendments of ADR 7 and 8 name an `sdk.db` owned by an SDK store, and `SQLITE_OWNERS` still lists `sdk`; ADR 16's amendment replaces that with the catalog tables. [PROPOSED] The Fact Store module opens a second, machine-level database (under the cache root) through the same interface family, with its own conformance cases on both drivers. Rules of one repository go in the repository store. New tables are `IF NOT EXISTS` additions; `SCHEMA_VERSION` is raised only for a rebuild-requiring change.

### Pattern 8: Codex hooks (open point 8)

[CITED: learn.chatgpt.com/docs/hooks; openai/codex tag `rust-v0.180.0`, the version installed here]

| Item | Fact |
|------|------|
| User file | `$CODEX_HOME/hooks.json`, default `~/.codex/hooks.json`; inline `[hooks]` in `config.toml` also works; both in one layer warns |
| Events used | `PreToolUse`, `PostToolUse`, `Stop`, `SessionStart`, `PreCompact` |
| Matchers | `apply_patch` (aliases `Edit`, `Write`), `Bash`; `Stop` has none |
| Input | `session_id`, `cwd`, `hook_event_name`, `turn_id`, `tool_name`, `tool_use_id`, `tool_input`; patch and shell text are both in `tool_input.command`; `Stop` adds `stop_hook_active` |
| Deny | same `hookSpecificOutput.permissionDecision: "deny"` shape as Claude Code; also exit 2 |
| Stop | JSON on exit 0; `decision: "block"` plus `reason` becomes a continuation prompt |
| PostToolUse | `decision: "block"` **replaces** the tool result with the feedback; also runs after a non-zero exit |
| Handlers | `command` and `mcp_tool` only |
| Timeout | seconds, default 600: set small values |
| Trust | a new or changed hook is skipped until trusted with `/hooks`, bound to its hash |
| Output size | about 2,500 tokens per message, then spilled to a file |

**Patch format** (grammar `codex-rs/core/assets/tools/apply_patch.lark`): `*** Begin Patch`, then `*** Add File:` (`+` lines), `*** Delete File:`, or `*** Update File:` with optional `*** Move to:` and chunks headed `@@`, lines prefixed `+`, `-`, space, optional `*** End of File`; `*** End Patch`. The parser is lenient: trimmed markers, an optional heredoc wrapper, an optional `*** Environment ID:` line. Context matching tries exact, then trailing whitespace ignored, then both sides trimmed, then a normalised pass (`seek_sequence.rs`). Mirror the order; if a chunk does not match, proceed (Codex will fail it, and the diff check still runs).

**Plan points**
- One adapter file plus a pure patch parser; the host applies hunks to current files. `tellEventSchema` carries one `proposed_content` string: add an optional `changes: [{ path, ... }]` list so one event holds a multi-file patch (D-30).
- Command hooks start Node per call. Use the existing `gsd-atlas hook <event>` entry point and keep it light.
- A patch sent through the shell is intercepted by Codex as a patch; which tool name the hook then reports is unverified.
- For the after-shell result on Codex, prefer `additionalContext` with the block text, so the command output stays visible. Test what the model does with it; use `decision: "block"` if it ignores it.
- **Gaps against Claude Code:** no HTTP hook; trust step; hosted tools and `write_stdin` are not covered. No `PreToolUse` "ask". `status` shows "not seen yet" until a call arrives (D-32).

### Pattern 9: Claude Code hooks (open point 9)

[CITED: code.claude.com/docs/en/hooks]

- **PreToolUse deny:** `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"..."}}`. Already built.
- **Failure:** non-2xx, connection failure and timeout of an HTTP hook do not block (fail open) unless `onFailure: "block"`. Do not set it.
- **PostToolUse** runs after success. **PostToolUseFailure** runs when the tool fails, including a non-zero exit. Register both for `Bash`. `PostToolUse` cannot block; `decision: "block"` adds the reason beside the result, or use `additionalContext` (failure event: only `additionalContext`).
- **Stop:** input has `stop_hook_active`; output `decision: "block"` + `reason`; Claude Code caps consecutive continuations (8). Not fired on user interrupt. `SubagentStop` is a separate event; D-28 names Stop only.
- **Background shell** commands return before they finish writing; Stop, commit and CI catch those.
- **Matchers:** only letters, digits, `_ - , |` and spaces mean an exact list; anything else is an unanchored regex. MCP tools are `mcp__<server>__<tool>`. Output cap 10,000 characters.
- **Events to add:** `PreToolUse` matcher plus `Bash`; `PostToolUse`, `PostToolUseFailure`, `Stop` HTTP hooks. `src/cli/init-hooks.ts` recognises its own entries by URL and command patterns that list today's events only: extend them, or uninstall leaves entries behind. `src/hook-adapters/claude-code.ts:26` accepts `z.enum(['Write', 'Edit', 'MultiEdit'])`; widen it. PreToolUse(Bash) must only ever allow (GUIDE-06).
- **Xcode write tools:** earlier project research names `XcodeWrite`, `XcodeUpdate`, `XcodeMV`, `XcodeRM` (`.planning/research/FEATURES.md:122`) from a third-party tool dump. The server name can differ and plugin forms exist, so match `mcp__.*__Xcode(Write|Update|MV|RM)`. Input field names are unknown [ASSUMED]: test with synthetic payloads now, confirm on a Mac in Phase 9. `init` installs no hooks for the Xcode Claude Agent today (`src/cli/init-targets.ts:691-697`).

### Pattern 10: The linter lane (open point 10)

**Observed with eslint 10.17.0** [VERIFIED: run]: `--format json --stdin --stdin-filename` returns a list of `{filePath, messages[{ruleId, severity, message, line, column, ...}], source, ...}`. Findings exit 1; a parse error exits 1 with `ruleId: null, fatal: true`; an unknown rule or missing config exits 2 with plain text, not JSON.

**Recommendation** [PROPOSED]
- A first-party ESLint worker as a second built-in shape, like the compiler worker: `[execPath, workerPath]`, data on stdin. `BuiltinShape` requires a fixed argument count (`src/command-runner/builtins.ts:37`), so file lists cannot be argv. The worker resolves the repository's own `eslint` and uses its Node API (`lintText` with `filePath`), which also lints base content for D-02.
- Built-in, on by default, off through `providers.disabled` (ADR 4 amendment, fixed command line). **This runs the repository's ESLint config, which is code.** It runs only in the `full` lane, never in an edit hook. An ADR 4 amendment and a documented note are needed; the alternative is a per-repository `gsd-atlas allow`, which CI cannot answer interactively.
- Set a timeout: the runner has no default wall-clock limit on a spec. `ok` is true only for exit 0, so exit 1 is findings, not failure.
- Mapping: rule frontmatter names the linter rule id; report only those ids (D-12). Never store or forward `source`.
- `unchecked` reasons: `linter_not_installed`, `linter_config_error`, `linter_timeout`, `linter_parse_error`.
- A "required" rule the project config does not enable: enable it through the API override, or report `unchecked`. D-12 and D-23 can be read either way (Open Question 3).

### Pattern 11: Several breaks in one verdict; asking; metrics (open point 11)

The schema rule is: "Changes are additive: a field or a degraded code may be added, but not renamed or removed. So the objects are open" (`src/guide/verdict.ts:8-9`).

[PROPOSED] Keep `VERDICT_SCHEMA_VERSION = 1` and `gsd-atlas.verdict/1`. Keep top-level `rule`, `approved_way`, `facts` as the first break. Add optional `more_breaks: [{rule, approved_way, facts}]`, `omitted` (count cut), `unchecked: [{rule_id, reason}]` (GUIDE-13) and `advice`. Old stored verdicts parse unchanged (the ledger reads with `JSON.parse`, `src/guide/ledger.ts:108`). Regenerate `schemas/gsd-atlas-verdict.schema.json`. An older reader sees only the first break, which is still a true block. Tell gsd-core and Warden through the published schema.

- `blockText` puts the rule first (`claude-code.ts:127-130`): reorder to approved way, rule, facts (D-30). Cut by whole breaks and say how many are left and how to ask (`ask check`). Budget for Codex's 2,500 tokens as well as 10,000 characters.
- `check` is not in `BUILT_INTENTS = ['how','impact']` (`src/guide/schema.ts`): add it. `askRequestSchema` has no base: add optional `base` (additive) for "over a diff or pull request" (COORD-08). `ask check`, `gsd-atlas check` and the hooks must call one `judge`.
- **Metrics (MEAS-01, D-22):** `metrics.db` is at migration 2; add 3. Record verdict kind, `unchecked` reason (closed list), followed, overruled (exception or lowering), person-allowed, and advice-committed-unchanged. Built-in family ids may be a closed list; authored rule ids are free text and must not be recorded. "Followed": a redirected `(rule, target)` is next judged without the break.

### Pattern 12: Telling Atlas wording from SDK content (open point 12)

`scripts/package.test.ts` already builds and checks the package. [PROPOSED] Two tests, run by `npm test`:
1. **Package contents** (`npm pack --dry-run --json`): only allow-listed roots; no `*.d.ts` copied from TypeScript or `@types`, no `all.json`, no database files.
2. **Tracked files** (`git ls-files`): no `lib.*.d.ts`, no file shaped like the Node data (a JSON with `stabilityText` keys), no database files, no large JSON outside an allow-list.

Built-in families are wording by construction: a typed constant with fixed fields (id, title, approved-way template, check kind) and no version numbers, API names lists or quoted notes. Assert that: the only values taken from facts are filled at run time. A content heuristic cannot prove authorship; review covers the rest.

**Test fixtures are the likely leak.** Write synthetic Node data with invented API names, never an excerpt.

### Anti-patterns
- Judging the edit fragment instead of the resulting file.
- Fetching anything inside `judge` or a hook.
- Matching member calls by name alone.
- Letting the repository choose the business folder, a rule's class or an exact-fact source.
- Running ESLint from an edit hook.
- A block whose approved way is itself blocked.

## Open items from CONTEXT.md: what the planner does

| # | Item | Planner task |
|---|------|--------------|
| 1 | ADR 32 has no exceptions or lowered rules | Dated amendment: exceptions, lowering, drafts, precedence (decision 9 unchanged) |
| 2 | ADR 31 decision 6: escalation still a block | Dated amendment for D-28: the second Stop lets the session end; the break stays blocked at commit and CI |
| 3 | SDK-07 versus D-36 | Pattern 12 |
| 4 | INTG-01 names `.codex/hooks.json` | Implement the user-level file; note the reading in the plan and docs |
| 5 | GUIDE-10 stays in Phase 7 | Stop holds only for the diff check's own findings; build no merger |
| 6 | One rule per verdict | Pattern 11; record it as an ADR 31 amendment too |

Further amendments this research implies: ADR 4 (ESLint worker, git hooks-path read), ADR 33 or 7 (where the catalog database sits). Status lines stay with the team.

## Don't Hand-Roll

| Problem | Do not build | Use |
|---------|--------------|-----|
| Range logic | own version-range parser | `semver.intersects` |
| Parsing TypeScript or `.d.ts` | regex | tree-sitter for code, the bundled compiler's `createSourceFile` for `.d.ts` |
| Frontmatter | own YAML handling | `parseConcept` / `renderConcept` |
| Process starting, argument safety | `child_process` | Command Runner |
| Human approval | a new prompt flow | the profile confirm pattern |
| Lint engine | rule re-implementations | the project's ESLint |
| Ledger persistence | a JSON file | the existing SQLite ledger |

## Common Pitfalls

1. **False block from incomplete version data.** Single-file back-port lists, anomalous lists and lifted page stability all produce it. Union all lines, default to `unknown`, keep regression fixtures.
2. **Fragment-only judging** of `Edit`/`MultiEdit`: misses a removed guard or a second use, and counts old breaks as new.
3. **Unfiltered replacement.** Check the named replacement against floor, experimental and deprecation before showing it; else use the general approved way (PROF-06).
4. **All-unchecked CI.** Build facts before judging; test on a clean home directory.
5. **Shell route around** (milestone pitfalls 1 and 3): failed commands, subagents, background commands, a commit of a tampered rule file. CI against the base commit is the backstop; `--no-verify` skips the local hook.
6. **Ledger upgrade drops verdicts** if the existing `DROP TABLE` path is reused.
7. **Dogfood block.** New code using `node:sqlite` in gsd-atlas is blocked once its profile is confirmed. Plan the exception before enabling D-42.
8. **Silently skipped rule files** (milestone pitfall 22): a typo in `type` must be reported.
9. **Verification lost on lifecycle writes** (milestone pitfall 11): never bump `generated.at` for `x-atlas-*`.
10. **Config rejected, business rules gone** without notice (Pattern 6).
11. **Version skew:** a running older host and newer hooks. Keep new hook events harmless to an older host (empty success).
12. **Hook latency:** first parse loads WASM and facts. Warm them at host start; keep the facts in memory; the PreToolUse bound is 2 s and failing it means an unjudged write.

## Code Examples

All shapes are [PROPOSED]; keys beyond `type`, `title`, `status`, `generated`, `verified` are new.

### Authored rule (D-23)

```yaml
---
type: Governed Rule
title: Use the project logger
status: stable
x-atlas-check:
  kind: banned_import        # or banned_symbol, required_lint_rule
  specifier: example-logger
  folders: [src]
x-atlas-approved-way:
  text: Import the logger from src/log.
generated: { by: human:owner-id, at: "<timestamp>" }
verified:
  - { by: "human:owner-id", at: "<timestamp>" }
---
```

### Effective range and absence

```typescript
// engines: the `raw` value of the node_floor evidence entry. floor: the confirmed profile's floor.
// Union of the `added` lists for one API, for example 24.22.0 (line 24 file) and 26.9.0 (line 26 file),
// gives the sub-ranges where it is absent. Atlas builds them already clipped to start at the floor,
// so one intersection test is enough.
const absent: string[] = absentRanges(addedList, floor); // e.g. ['>=24.16.0 <24.22.0', '>=25.0.0 <26.9.0']
const lacking = absent.filter((range) => semver.intersects(engines, range));
// lacking.length > 0 is a break; `lacking` is what the block names (D-07).
```

`absentRanges` is new code. Testing `engines` and the floor separately against the whole absent range would over-report when `engines` has gaps.

## State of the Art

| Old | Current | Impact |
|-----|---------|--------|
| Codex with only a notify hook | Codex `PreToolUse`/`PostToolUse`/`Stop` hooks with trust | Same verdicts reach Codex |
| Claude hooks without failure control | `onFailure` field (v2.1.295+) | Leave unset: Atlas fails open |
| `type: 1` experimental only | line 26 uses 1.1 / 1.2 numbers | Parse with floor |
| Lib files inside `typescript/lib` | TypeScript 7 platform packages | Two layouts to read |

Milestone research says the Node provider fetches "the version the profile names". This phase's data shows one file is not enough (Pattern 2).

## Assumptions Log

| # | Claim | Section | Risk if wrong | Close by |
|---|-------|---------|---------------|----------|
| A1 | Some deprecations appear only on the deprecations page | 1 | missed blocks | compare lists while writing the parser |
| A2 | Xcode MCP write tool names and input fields | 9 | matcher misses Xcode writes | tool list on a Mac with Xcode (Phase 9) |
| A3 | Codex reports a shell-sent patch as `apply_patch` or `Bash` | 8 | edit judged only after the fact | live Codex session with a logging hook (D-44) |
| A4 | Claude Code HTTP hooks give the same decision handling for `PostToolUse` and `Stop` as command hooks (the page says 2xx JSON uses the same schema) | 9 | Stop hold not applied | live session (D-44) |
| A5 | The YAML library rejects duplicate keys by default | 6 | ambiguous rule read | one unit test |
| A6 | A global `fetch` from the detached host works behind the user's proxy | 7 | `unchecked` on such machines | test with a proxy variable set; document |
| A7 | The guard list covers real code well enough | 3 | too much advice | run over the gsd-core clone (D-41) |

## Open Questions (RESOLVED)

The Open GSD team decided 1, 3, 4 and 5 at plan time (CONTEXT.md D-46 to D-49). 2 and 6 are technical and follow this document's recommendation, each with a proposed ADR amendment.

1. **How does an agent hand in a draft** (D-21, D-34)? MCP has ask and tell; D-38 lists no propose command. Recommend: the agent writes under `okf/atlas/drafts/` (allowed only for `status: draft` with `generated.by` naming the agent), and the block message gives the path. A `rules propose` command would be an addition to D-38. **RESOLVED:** draft file, no new command (D-46).
2. **Catalog database location** (ADR 33 versus one store per repository). **RESOLVED:** a machine-level catalog database opened by the Fact Store module, as in Pattern 7.
3. **"Required lint rule" not enabled by the project.** Recommend enabling it through the API; **RESOLVED:** Atlas enables it for its own run (D-48).
4. **`.tsx`.** `unchecked` now, or a TSX grammar (new grammar artifact). **RESOLVED:** `unchecked` (D-49).
5. **ESLint worker on by default** runs repository code at commit and CI. **RESOLVED:** on by default, with the ADR 4 amendment (D-47).
6. **Git hooks directory** needs a Command Runner rule change. **RESOLVED:** one exact read shape, as in Pattern 7, with an ADR 4 amendment.

## Environment Availability

| Dependency | Required by | Available | Version | Fallback |
|------------|-------------|-----------|---------|----------|
| Node | everything | yes | 26.15.1 here; CI runs 24.16.0 and 26 | none |
| git | Source Tree, hooks | yes | 2.54.0 | none |
| nodejs.org | SDK-01 | yes | - | rules `unchecked` |
| Claude Code | D-44 | yes | 2.1.357 | synthetic payload tests |
| Codex CLI | D-44 | yes | 0.180.0 | synthetic payload tests |
| Xcode `mcpbridge` | GUIDE-05 | binary present | not exercised | Phase 9 |

No missing dependency blocks the phase.

## Validation Architecture

### Test framework

| Property | Value |
|----------|-------|
| Framework | `node:test` |
| Config | none (`package.json` script) |
| Quick run | `node --test <file>` or `node --test "src/rulebook/**/*.test.ts"` |
| Full suite | `npm test` |
| Static | `npm run lint && npm run typecheck && npm run schema:check` |

`tdd_mode` is on: write the failing test first for parser, existence, guard, use-proof, precedence and escalation logic.

### Requirement to test map (files are new unless noted)

| Req | Behaviour | Type | Command target | Exists |
|-----|-----------|------|----------------|--------|
| SDK-01, PROF-06 | stability inheritance, back-port union, ranges, guards | unit | `src/sdk/node/*.test.ts`, `src/rulebook/uses/*.test.ts` | Wave 0 |
| SDK-01 | conditional refetch, size and host limits (fake fetch) | unit | `src/sdk/node/fetch.test.ts` | Wave 0 |
| SDK-02 | both lib layouts from a fixture tree | unit | `src/sdk/typescript/*.test.ts` | Wave 0 |
| SDK-03, FOUND-06, RULE-16 | tables and lookup on both drivers | contract | `src/fact-store/*.test.ts` (suite in `contract.ts`) | extend |
| SDK-07 | package and tracked-file check | integration | `scripts/package.test.ts` + new | extend |
| RULE-01, 05, 06, 08 | proven/new/old/unknown classification; no process in `fast` | unit | `src/rulebook/judge.test.ts` with the recording fake runner | Wave 0 |
| RULE-02, 03, 04, 07, 15 | bundle load, unreadable report, precedence | unit | `src/rulebook/bundle/*.test.ts` | Wave 0 |
| RULE-11, 12, 13, 14 | approval, refusal of agents, drafts, lifecycle writes | unit, e2e | `src/rulebook/apply.test.ts`, `scripts/rules-e2e.test.ts` | Wave 0 |
| GUIDE-05, 06 | deny, retry passes, reads allowed, Xcode payload | unit, e2e | `claude-code.test.ts`, `scripts/host-hook-e2e.test.ts` | extend |
| GUIDE-08 | third attempt escalates; survives restart; replay not counted | unit, e2e | `src/guide/ledger.test.ts`, host e2e | extend |
| GUIDE-09 | shell write caught, failed command too, other-session changes listed | e2e | `scripts/diff-check-e2e.test.ts` | Wave 0 |
| GUIDE-13, COORD-08 | staged and base checks, exit 4 and 5, `unchecked` count, same verdict as hooks | e2e | `scripts/check-e2e.test.ts`, `scripts/verdict-parity.test.ts` | new + extend |
| INTG-01 | patch parse and apply; same deny shape; trust message | unit, e2e | `src/hook-adapters/codex.test.ts` | Wave 0 |
| MEAS-01 | migration 3; no free text accepted | unit | `src/metrics/metrics.test.ts` | extend |
| RULE-08 (linter) | missing linter, exit 2, timeout, base lint | integration | `src/command-runner/*.test.ts` + sample repo | Wave 0 |
| docs | commands and codes match docs | existing | `scripts/docs-reference.test.ts` | yes |

Loop tests (milestone pitfall 3): a fake agent that repeats the same edit, one that retries through the shell, one that stops twice.

### Sampling rate
- Per task: the touched test file.
- Per wave: the touched module's tests and static checks.
- Phase gate: `npm test` once, then D-41 and D-44.

### Wave 0 gaps
- [ ] Synthetic Node data fixtures (invented APIs) covering sub-levels, back-ports, anomalous lists, lifted page stability, `name: "Type"`.
- [ ] Sample repository builder with profile, rules, exceptions and a business folder.
- [ ] Injectable fetch and clock for the catalog.
- [ ] Recorded-shape hook payloads for the new Claude events and Codex (hand-written from the documented fields).
- [ ] CI job for D-42 that is not required; `scripts/ci-config.test.ts` asserts the workflow shape, so update it with the job.

## Security Domain

ASVS level 1.

| ASVS area | Applies | Control |
|-----------|---------|---------|
| V2 Authentication | no new | existing hook token; a typed id is a label, not proof (D-26) |
| V3 Sessions | no | session ids are opaque keys |
| V4 Access control | yes | person-only approve/allow/lower; `not_permitted` for agent origins on every surface |
| V5 Input validation | yes | zod for hook payloads, downloaded JSON, frontmatter; patch parser bounded |
| V6 Cryptography | yes | SHA-256 from `node:crypto`; hashes are change detectors, not signatures |
| Communications | yes | HTTPS to one host, default certificate checks |
| Files | yes | path confinement for patch paths, bundle links and symlinks |

| Threat | STRIDE | Mitigation |
|--------|--------|-----------|
| Agent edits or shell-writes a rule, exception or profile | Tampering | protected paths, diff check, approved version stays in force, CI diff rule |
| Agent runs `rules allow` from a simulated terminal | Elevation | terminal check; pull-request review is the stated safeguard |
| Repository registers an exact-fact source or names the business folder | Elevation | user-level config only; refusal reported |
| Rule or note text steering the agent through the block message | Tampering | only approved rules quoted; strip control characters (`cleanField`), length limits, label the source |
| Repository ESLint config runs code | Elevation | `full` lane only, worker with minimal environment, documented, can be turned off |
| Hostile or oversized `all.json` | DoS, Tampering | fixed host, size and time limits, schema check, atomic replace, keep the last good copy |
| Patch or edit path escaping the repository | Tampering | resolve and confine; never write from a hook |
| Source text, paths or symbols in metrics or logs | Information disclosure | closed event union; do not keep linter `source` |

Outside-repository writes to the business folder are file edits too: the edit hook must treat paths inside it as protected (today the adapter makes paths relative to `cwd`).

## Sources

### Primary
- This repository: files and lines cited above; `docs/adr/` 3, 4, 6, 7, 8, 14, 16, 23, 31, 32, 33; `.planning/research/` STACK, PITFALLS (1, 3, 4, 11, 12, 22), FEATURES.
- https://nodejs.org/dist/index.json and `https://nodejs.org/docs/<release>/api/all.json` (downloaded and measured)
- https://code.claude.com/docs/en/hooks
- https://learn.chatgpt.com/docs/hooks (the `developers.openai.com/codex/hooks` address redirects here)
- https://github.com/openai/codex at `rust-v0.180.0`: hook schemas, `apply_patch.lark`, `apply-patch` parser
- https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md

### Secondary
- npm registry (`npm view`) for versions and peer ranges

## Metadata

**Confidence breakdown**
- Standard stack: HIGH (installed, registry checked)
- Node data behaviour: HIGH for counts and back-ports; MEDIUM for the inheritance and anomaly rules (designed here, tested against two pinned releases)
- Hook behaviour: MEDIUM-HIGH (vendor pages and source; no live hook session run)
- Rule formats, tables, names, guard list: LOW-MEDIUM (proposals)

**Re-check** when a new Node release line, Claude Code or Codex release, or OKF version changes the facts above.
