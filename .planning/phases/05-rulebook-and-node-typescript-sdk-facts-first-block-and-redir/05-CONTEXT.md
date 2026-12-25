# Phase 5: Rulebook and Node/TypeScript SDK Facts: First Block and Redirect - Context

**Gathered:** 2026-12-23
**Status:** Ready for planning

<domain>
## Phase Boundary

An agent that writes code breaking a Node or TypeScript environment rule is denied with the rule, the approved way and cited facts built on the developer's machine. Its compliant retry passes. The same change made any other way is caught by the diff check, the git pre-commit hook and the CI check.

The goal, requirements and success criteria are in ROADMAP.md, Phase 5. Nothing here changes them. The PRD and the ADRs stay Proposed; these are build decisions for this phase by the Open GSD team, not acceptances.

</domain>

<decisions>
## Implementation Decisions

### What gets blocked
- **D-01:** Every experimental Node API blocks, at all levels (1, 1.0, 1.1, 1.2). The approved way is the named replacement when there is one, otherwise "use a stable API, or ask a person to allow this one by name".
- **D-02:** Only breaks that the change adds can block. Atlas compares the findings before and after the change, not only the changed lines. Breaks that were already there are advice. The commit hook and CI compare the same way against the base commit.
- **D-03:** Atlas accepts a published, short list of availability guards it can prove from the code, such as a `typeof` or `in` check on the API or a Node version comparison around the use. A guard in a form it cannot read gives advice, not a block.
- **D-04:** Confirming the profile starts the download of Node's API data. The resident host then rechecks in the background with a cheap "has it changed" request, and a command refreshes on demand. Until the data is there, the rules are `unchecked`.
- **D-05:** A deprecated API with a named replacement blocks. A deprecated API without one, and every API Node marks Legacy (stability 3), is advice.
- **D-06:** The rules apply to all files alike: shipped code, tests, build scripts and tool configuration.
- **D-07:** An API must exist in every version that the `engines` range allows. Back-ports count, and the block names the versions that lack the API.
- **D-08:** `@deprecated` marks in TypeScript's lib files and installed `@types` packages follow D-05. Where Node's own data and `@types/node` disagree on a Node API, Node's data wins.

### Commit and CI checks
- **D-09:** A separate command, run inside a repository, sets up the git pre-commit hook. It adds a hook only when none exists. When husky, lefthook or any other hook is present, it changes nothing and prints the line to add. `init` stays user-level.
- **D-10:** The CI check is a CLI command that works in any CI system, plus a documented GitHub Actions example. No published action.
- **D-11:** In CI, unchecked rules never fail the check while at least one rule was checked; the count and the reasons are shown. When no rule could be checked at all, the check fails with its own exit code, distinct from a rule break.
- **D-12:** The full lane runs the project's own typescript-eslint and config, and reports only the linter rules that an Atlas rule names. When the linter is missing, those rules are `unchecked`.
- **D-13:** In CI without a confirmed profile the check passes. It lists findings as advice, and its first line says that nothing is enforced until a person confirms the profile. This case is not the failure in D-11.
- **D-14:** When the host is down, the commit hook starts it the way the CLI does and runs the full lane. If that fails, the commit goes ahead with a visible warning.

### Overruling a block
- **D-15:** A person allows a blocked use with a CLI command in a terminal: a reason and their typed id, as for confirming the profile. The exception is an OKF file in the repository, honoured by the edit hooks, the commit hook and CI. A code comment is not an exception. — **Reversibility:** costly — repositories will hold committed exception files, so a later format change needs a migration.
- **D-16:** An exception covers one API under one rule in the whole repository. The person can narrow it to a folder or a file.
- **D-17:** Atlas flags an exception for review when the fact behind it changes. It keeps working until a person decides. An end date is optional.
- **D-18:** A repository exception never allows what a business rule blocks. That exception belongs in the business bundle, and the block names the bundle.
- **D-19:** The escalation text tells the agent to stop this change, carry on with other work if it can, and report to the person or planner with the rule, what was tried and the exact command that would allow it.
- **D-20:** A person can lower a built-in rule to advice for a repository, with a reason and their id, saved like an exception. This is not possible for a business rule.
- **D-21:** A blocked agent may send a draft exception with its reason. The draft allows nothing until a person approves it.
- **D-22:** Local Metrics keeps two separate counts: a person allowed a use or lowered a rule, and advice was given but the code was committed unchanged.

### Rule files and approval
- **D-23:** A hand-written rule can check three things: a banned symbol, a banned import (optionally only in certain folders), and a required typescript-eslint rule. Each names the approved way. A rule without a check is served as cited guidance. — **Reversibility:** costly — business bundles outside this repository will be written against this check format.
- **D-24:** A business's shared rules are a local folder named in the person's user settings. CI passes the folder to the check command. Atlas fetches nothing, and repository settings cannot name, remove or replace the folder.
- **D-25:** A person approves a draft rule or exception with a CLI command that shows the whole draft and asks for their id. Editing the file by hand and adding the approval lines is allowed too. The result goes through a normal pull request.
- **D-26:** The CI check fails when the approval of a rule, profile change or exception is missing or older than its content. It lists every new approval, profile change and exception at the top of its report. The pull request's reviewer is the real safeguard; Atlas does not claim to prove who typed an id.

### Changes made another way
- **D-27:** When the check after a shell command finds a break, Atlas sends the same message as a block, says that the change is already written, and asks the agent to correct it. Atlas never changes or reverts files.
- **D-28:** At Stop, Atlas holds the agent once with all open breaks in one message. When the agent stops again with a break still open, Atlas escalates to the person and lets the session end.
- **D-29:** An agent is held only to what changed between just before and just after its own command. Other changes are listed as "not from this session" and judged at commit and in CI.

### Block message
- **D-30:** A block lists every new break in the edit, each with the approved way first, then the rule, then the facts with source and date. When it is too long, it is cut and says how many are left and how to ask for them. — **Reversibility:** costly — the published verdict schema holds one rule per verdict today, and gsd-core and Warden may read it.
- **D-31:** A message gives versions, status and replacement as facts with a link, and quotes at most the one-line deprecation note.

### Codex
- **D-32:** `init` writes the Codex hooks to the person's own Codex settings, never to the repository, and prints that they must be trusted with `/hooks`. `status` says "not seen yet" until the first Codex hook call arrives.
- **D-33:** The Codex hooks cover the same moments as Claude Code (before a file edit, after a shell command, at Stop) wherever Codex supports them. A gap is documented.

### Protected files
- **D-34:** Rules, the environment profile, exceptions and checklists are protected: an agent's edit becomes a draft. Decision records and other OKF files stay freely editable.
- **D-35:** Every agent change to an approved rule becomes a draft first, typos included, also when the agent says a person asked for it. The approved version stays in force until a person approves the draft.

### Built-in rules, upgrades and command names
- **D-36:** The built-in rule families ship in the Atlas package. They hold only Atlas's own wording and no Node or TypeScript text. A repository holds only its own rules, exceptions and lowered rules. A command shows the built-in ones.
- **D-37:** For a profile confirmed in an earlier version, blocking starts as soon as the facts are there. The first session says so and names the command that lowers a rule.
- **D-38:** The new commands are grouped under `gsd-atlas rules` (list), `rules allow`, `rules lower` and `rules approve`. `gsd-atlas check` judges a diff. The existing `gsd-atlas allow` keeps its meaning (approving a command Atlas may run). — **Reversibility:** costly — command names are published in the docs, the block messages and people's CI files.

### Asking first
- **D-39:** A `how` answer gives the applicable rules as requirements with the approved way, then relevant exceptions, then advice marked as optional, within the token budget. It names the rules that could not be checked.
- **D-40:** A `check` answer lists new breaks in full, with the same verdicts as the hooks and CI. Older breaks in the touched files appear as one count, with a way to list them.

### Proof and own use
- **D-41:** Automated tests use small sample repositories. The whole flow is then run in a fresh temporary clone of the public gsd-core. The team's own gsd-core folder is never touched.
- **D-42:** gsd-atlas runs the check on its own pull requests in this phase, but not as a required check until the team decides.

### Documentation
- **D-43:** Every documentation update in this phase is written with the installed skill `writing-docs-with-diataxis`. Plans that touch `README.md` or `docs/` name it.

### Process steps
- **D-44 [informational]:** After the automated checks, a person does a short hands-on check with Claude Code and with Codex (part of D-41).
- **D-45 [informational]:** A person confirms the environment profile of gsd-atlas itself, so that D-42 has something to enforce.

### Decided at plan time, after research
- **D-46:** An agent hands in a draft rule or draft exception as a file under `okf/atlas/drafts/`. The block message names the path. Atlas accepts the file only as a draft that names the agent as author. There is no `rules propose` command.
- **D-47:** The typescript-eslint run is on by default at commit and in CI, although it loads the repository's ESLint config, which is code. It never runs in an edit hook. The docs say that repository code runs, a user setting turns it off, and ADR 4 gets a proposed amendment.
- **D-48:** When an Atlas rule requires a linter rule that the project's config does not enable, Atlas enables that one rule for its own run. The project's config file is not changed.
- **D-49:** `.tsx` files are reported as `unchecked` with the reason, and the docs name the gap. This phase adds no TSX grammar. It is the one exception to D-06.
- **D-50:** `ask({intent: 'check'})` runs the `full` lane, linter included, so its verdicts equal those of the commit hook and CI (D-40). This extends D-47: the repository's ESLint config also runs when an agent asks for a check. The user setting that turns the linter off applies here too.
- **D-51:** In an `ask check`, Atlas runs the linter only while the repository's ESLint config files match the last commit. When one is changed, added or removed, the linter's rules are `unchecked` with that reason, and the commit hook and CI judge them. This stops an agent that may edit files but not run commands from having Atlas run a config it just changed. It does not cover a local file or package that the config loads, and the docs say so. It is the one exception to the equal verdicts of D-50.
- **D-52:** One exception to D-14. When Atlas fails to load once and starts again right after, the commit hook cannot tell this from a refused command line, so that one commit stops and the message says to commit again. A failure that lasts still lets the commit go ahead with a warning.

### Decided at gap planning, after the first verification
- **D-53:** A deprecated Node API whose note names a JavaScript built-in, such as `Array.isArray` or `Object.assign`, has a replacement in the sense of D-05. A new use of it blocks. Older uses stay advice (D-02).
- **D-54:** Some globals exist both in Node and in browsers, such as `Worker`, `EventSource`, `localStorage`, `navigator` and `URL.parse`. A new use of one blocks only in a file that also loads a Node module, such as `node:fs`. In any other file it is advice, because the file may be meant for a browser. This is an exception to D-06, as D-49 is. Node's own modules and globals are judged as before.
- **D-55:** An API that Node removed before the lowest version of the `engines` range is missing in the sense of D-07, and a new use blocks. For this Atlas also reads some Node lines older than the range. Example: `crypto.createCipher` on `>=22.0.0`.
- **D-56:** `import.meta.main`, `import.meta.dirname` and `import.meta.filename` are judged in every file, because no browser has them. `import.meta.resolve`, which browsers have, follows D-54. Code that is meant only for Deno or Bun needs an exception.
- **D-57:** What holds the phase open after the sixth verification: correct code that is blocked, a miss in a commonly used API, and a route that fails. A miss that touches only a few names of one little-used module becomes a documented limit instead.
- **D-58:** The import of a whole experimental module passes when the file visibly uses only members that Node calls stable, as `AsyncLocalStorage` of `node:async_hooks`. It blocks as before when the file uses an experimental member, uses none, or hands the module on so that Atlas cannot see what is used. This is an exception to D-01.
- **D-59:** Where a file tests anywhere whether exactly this API is there, a use of it that is not proven safe is advice, not a block. Atlas does not work out which test reaches which use. Without such a test every use blocks as before. The cost is accepted: a forgotten use in a file that also tests for the API does not block. It holds for missing APIs only and makes D-03 precise.
- **D-60:** The logic of a rule is written once and holds for every SDK. What is missing, experimental or deprecated, what replaces it, what a guard excuses and whether it blocks is decided in one place. An SDK supplies its facts and a description of itself (key form, levels, versions, own and shared names), and no decision. No rule logic is copied for an SDK, and nothing is built for one that Atlas does not support yet.
- **D-61:** The rule of D-59 holds for tests of the running version too. Where a file compares the running version anywhere with a number that is high enough for an API, a use of it that is not proven safe is advice, not a block. A lower number, or a mere mention of the version, changes nothing. Where the number cannot be read, it covers every API. The cost is accepted, as in D-59. Atlas does not follow how the version got to the comparison: in a file that reads the running version or names it, any comparison with a written version counts (plan 05-66).
- **D-62:** An API that is experimental on the project's lines is advice, not a block, when the newest line calls it stable. One that is experimental in the newest line too blocks. The rule is general and holds for every SDK. It makes D-01 precise.
- **D-63:** How a module is loaded does not decide whether its APIs are judged. `createRequire`, `import()` without `await` and `import().then()` are read as `require` and `await import()` are.

### Left to research and planning
No choice was handed over as "you decide". These technical points were not discussed and are open: the OKF type names and file paths for rules, exceptions and lowered rules; the exact list of guard forms; how the use of an API is proven from the code in the fast lane; exit code numbers; names of the commands for refreshing facts and for the git hook; the recheck interval; store tables.

</decisions>

<open_items>
## Points where these decisions meet the proposed records

The planner checks each one. An ADR changes only by a dated amendment at its end, and its status line stays with the team.

1. **ADR 32 has no exceptions or lowered rules.** D-15 to D-21 need an amendment. Decision 9 (a repository never weakens a business rule) still holds.
2. **ADR 31 decision 6 says an escalation is still a block.** D-28 lets the session end on the second Stop. The open break stays blocked at commit and in CI. This needs an amendment.
3. **SDK-07 forbids shipping a rules corpus.** D-36 ships only Atlas's own wording. The CI check for SDK-07 must tell the two apart.
4. **INTG-01 names `.codex/hooks.json`.** D-32 means the user-level file, in line with INTG-06 ("never into repository configuration").
5. **GUIDE-10 (merging all Stop findings, tested beside MemPalace) stays in Phase 7.** D-28 covers only the diff check's own findings.
6. **The published verdict holds one rule, one approved way and its facts.** D-30 needs several per verdict, so `gsd-atlas.verdict/1` changes or gets a new version. A stored verdict from before the change must still be readable from the ledger.

</open_items>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Scope
- `.planning/ROADMAP.md`, Phase 5 — goal, requirements, success criteria, research note
- `.planning/REQUIREMENTS.md` — FOUND-06, PROF-06, SDK-01 to SDK-03, SDK-07, the RULE, GUIDE and INTG items of Phase 5, MEAS-01, COORD-08
- `docs/PRD.md` sections 3, 4.1 to 4.3, 7 and 8 — principles, profile, rules, ask then follow, sources

### Design records (all Proposed)
- `docs/adr/32-rulebook-and-rule-lifecycle.md` — `judge` and `apply`, derivation classes, lanes, precedence
- `docs/adr/33-sdk-catalog.md` — `lookup` and `build`, providers, SDK ids, refresh
- `docs/adr/31-guide-ask-and-tell.md` — verdicts, escalation, fail open
- `docs/adr/23-governed-rules-as-okf-concepts.md` — rules as OKF concepts, rule families
- `docs/adr/3-trust-boundaries.md` — who may register an exact-fact source
- `docs/adr/4-command-runner.md` — running linters
- `docs/adr/6-fact-model.md`, `docs/adr/7-fact-store-interface.md`, `docs/adr/8-sqlite-store.md` — typed tables and conformance
- `docs/adr/14-value-dashboard.md` — local Metrics
- `docs/adr/16-host-process-model.md` — the resident host

### Research and earlier decisions
- `.planning/research/PITFALLS.md`, pitfalls 1, 3, 4, 11, 12 and 22 — route-around, loops, silent fail-open, sign-off, agents editing rules, OKF
- `.planning/research/STACK.md`, `.planning/research/ARCHITECTURE.md`, `.planning/research/SUMMARY.md` — Node data, TypeScript lib layouts, OKF reader
- `docs/SDK-PROVIDERS.md` — provider research
- `.planning/phases/04-resident-guide-hook-path-and-environment-profile/04-CONTEXT.md` — D-02, D-04, D-12, D-16, D-22 and D-27 constrain this phase

### External
- `https://nodejs.org/docs/latest-v24.x/api/all.json` — Node API data, one file per version line
- `https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md` — OKF v0.3, section 5.3 on current verifications
- `https://developers.openai.com/codex/hooks` — Codex hook locations, matching and trust

### Documentation
- `.claude/skills/writing-docs-with-diataxis/SKILL.md` — the skill for every docs update (D-43)

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `src/rulebook/okf/frontmatter.ts`: the OKF frontmatter reader and writer that the profile uses.
- `src/rulebook/profile/confirm.ts`: preview, hash, typed id and `not_permitted` for anything but the CLI. The pattern for `rules allow`, `rules lower` and `rules approve`.
- `src/guide/verdict.ts` and `src/guide/ledger.ts`: verdict types that cannot hold a block without rule, way and facts, and a ledger stored on disk. The ledger keeps verdicts by event; it has no repeat counter yet.
- `src/hook-adapters/claude-code.ts`: already turns `redirect` and `escalate` into a deny. `blockText` writes the rule first, so D-30 changes its order.
- `src/command-runner/`: the only place a child process starts. The linter lane goes through it.
- `src/metrics/`: the local counts that MEAS-01 extends.

### Established Patterns
- User settings are a strict schema (`USER_CONFIG_SCHEMA` in `src/host/config.ts`). The shared rules folder (D-24) is a new key there.
- Repository settings honour only `adrDirs` (`src/tenant/repo-config.ts`) and ignore the rest with a diagnostic.
- A new folder under `src/` needs an entry in `MODULES` in `eslint.config.js`, and `src/lint/boundaries.test.ts` checks the count.
- `scripts/docs-reference.test.ts` compares commands, flags and MCP tools with the docs.

### Integration Points
- `src/guide/tell.ts` decides a verdict; `judge` plugs in there.
- `src/guide/schema.ts` already has the actions `edit`, `write`, `command` and `commit`, and the intent `check`.
- `src/cli/tool-commands.ts` holds the command table. `resolveCommand` handles two-word names only for `lang` and `profile confirm`.
- `src/cli/init-hooks.ts` installs hooks; today only Claude Code's, with no Stop hook.

</code_context>

<specifics>
## Specific Ideas

Measured on 2026-12-23 in the Node 24 file (8.7 MB, with `ETag` and `Last-Modified`), by a text search over its stability notes:
- 198 entries are experimental, and 3 of them name something to use instead. That is why D-01 defines a general approved way.
- 58 entries are deprecated, and 35 of them name a replacement.
- 18 entries are Legacy (stability 3).
- Most entries carry no stability of their own, so research must settle how a module's stability applies to its members.

These counts are approximate. Research should repeat them with a real parser.

</specifics>

<deferred>
## Deferred Ideas

Options that were turned down for this phase and could return later:
- Code patterns (syntax-tree queries) in hand-written rules
- A published GitHub Action
- Shared rules fetched from a git address
- Proof of approval through a GitHub review or a signed commit

### Reviewed Todos (not folded)
All four matched by keyword only, and the phase goal needs none of them.
- Add an allowed range setting for the hook port — placed after the MVP by the team
- Move the precise tier to TypeScript 7 — its own work after the alpha; Phase 5 only reads TypeScript 7 lib files
- Offline embedding retrieval spike — retrieval research, not rules
- Windows support after the initial alpha — postponed by the team

</deferred>

---

*Phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redirect*
*Context gathered: 2026-12-23*
