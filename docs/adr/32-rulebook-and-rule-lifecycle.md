# ADR: Rulebook and rule lifecycle

- **Status:** Proposed (2026-12-21). Atlas is alpha; this record is an open proposal.
- **Issue:** [#32](https://github.com/open-gsd/gsd-atlas/issues/32)
- **Amends (proposed):** [23-governed-rules-as-okf-concepts](23-governed-rules-as-okf-concepts.md) decision 3
- **Part of:** [30-atlas-module-map](30-atlas-module-map.md)
- **Built on:** [PRD](../PRD.md) sections 4.1, 4.2, 4.3 and 8
- **Checked against:** `main` at 417b812

## Context

Atlas assigns the SDKs and the language rules for a project, and agents must follow the rules it gives. Rules come from canonical sources (Apple's documentation and HIG, the App Store Review Guidelines, Node and TypeScript data, linter catalogues) and from the project's and the business's own OKF bundles. Some rules are exact facts, some are Atlas's reading of prose, and some are written by people.

The open point on issue 23 was whether a person must sign off a rule from a canonical source before Atlas enforces it. The Open GSD team answered on 2026-12-21: split by how sure Atlas is.

## Decision

1. **One module, the Rulebook, with two entry points.**
   - `judge(subject, {depth}) → Verdict`. A subject is an intent ("present a sheet on iOS and macOS"), a symbol, a file (with optional proposed content) or a diff. The verdict holds findings (broken rules), guidance (cited, never blocking), `unchecked` rules with the reason, the profile used and its status, and the basis: rulebook revision, map watermark, tier and source stamps.
   - `apply(change) → Changeset`. A change is a refresh of sources, OKF files edited by a person or by git, a proposed rule or profile, or a review by a person (approve, reject, deprecate, supersede).
2. **`judge` never writes, never uses the network and never changes rule state.** `apply` is the one writer and runs one at a time per repository; `judge` reads the newest committed revision and never waits on `apply`.
3. **Derivation class is set by the rule's source, not by the rule file.** Each source adapter declares one class, and nothing a proposed rule says can move it to a looser class. Only user-level config may register an exact-fact source ([3](3-trust-boundaries.md)).

   | Class | Examples | Enforced when | On a source change |
   |---|---|---|---|
   | exact fact | Installed SDK files (`SDKSettings.json`, `.swiftinterface`, symbol graphs), TypeScript lib files, privacy reason codes, structured fields from the web (Apple docs JSON availability, nodejs.org `all.json`) | As soon as Atlas builds it | Swaps to the new revision at once; the change is listed for visibility |
   | prose interpreted | HIG, App Store Review Guidelines, swift.org guidelines, the style fingerprint | Only after a person signs it off; before that it is served as cited guidance | The signed revision keeps enforcing, flagged `source-changed`, until someone signs the new revision |
   | authored | The repository's OKF rules, a business's shared bundle, compliance packs | When it is stable under the configured autonomy level; by default a person approves every change; a compliance pack's owner role limits who may approve | Changes only by a person's edit or approval |

   The installed SDK wins where it and a web source disagree. These four points were settled by the Open GSD team on 2026-12-21.
4. **A block needs an approved way.** A finding may block only when the break is proven, the profile is confirmed, the rule may be enforced under decision 3, and the rule names the approved way. A rule that can't name the right path is downgraded to advice.
5. **Unknown is never a break.** A missing source, a stale map or a missing Xcode puts the rule under `unchecked`, not under findings.
6. **Environment profile.** Atlas proposes a profile from the project's files and the installed toolchain (Xcode settings, `SDKSettings.json`, `package.json` `engines`, `tsconfig`, `.nvmrc`), written as an OKF concept. Until a person confirms it, every finding only advises, so a repository's first session never blocks (the Open GSD team, 2026-12-21).
7. **Rule families for exact facts.** A rule such as "symbol availability must cover the deployment target" is one OKF concept over the SDK Catalog's tables ([33](33-sdk-catalog.md)), so thousands of SDK facts never become thousands of files.
8. **Two lanes.** `fast` reads stored facts only and starts no process, for pre-edit hooks. `full` adds linters through the Command Runner, for pre-commit, CI and Warden. Rules that only a linter can check are therefore caught at commit or in CI, and the redirect says so (the Open GSD team, 2026-12-21).
9. **Precedence.** Where business, repository and canonical rules overlap, the stricter rule wins; a repository rule can never weaken a business rule.
10. **What only people can do.** Agents may propose rules (`status: draft`, with `generated.by` naming the agent). Only a person can make a prose-interpreted or authored rule stable. Atlas never rewrites the text of a stable rule; it writes proposed rules, review records and `x-atlas-*` lifecycle keys only.
11. **Errors.** `judge` throws only on misuse such as an unknown repository. `apply` partly succeeds: each source's failure is listed; a source that disappears marks its rules stale and never deletes them.

## Consequences

- One verdict serves pre-edit hooks, MCP answers, grilling context, pre-commit, CI, Warden and review.
- The rule kinds of the PRD map onto the classes: fact rules and check rules may block under their class; guidance rules never block.
- A new language, platform or business bundle is a new source adapter and changes nothing in the interface.
- The review queue is read from `Changeset.pending` and from OKF frontmatter; a richer review interface for people is left until a second person-facing surface needs it.

## Alternatives considered (design it twice)

| Design | Interface | Why not picked |
|---|---|---|
| Minimal: `judge` and `apply` | One read, one writer | **Picked**, with the additions below |
| Flexible: `ask`, `change`, `register(extension, grant)` with sources, runners, axes, subject kinds and packs as extensions | Small for callers, wide for extension authors | Large, loosely typed extension surface; it can come later if others write sources. Its rule that the source sets the class, and the trust grant for exact-fact sources, are kept (decision 3) |
| Common caller: `check` and `guide`, plus a steward face (`refresh`, `propose`, `pending`, `decide`) | One-line call for the enforcer | The steward face is shallow. Its rule that a block needs an approved way is kept (decision 4) |

Sources: PRD sections 4.1, 4.2, 4.3 and 8; [23-governed-rules-as-okf-concepts](23-governed-rules-as-okf-concepts.md); `docs/SDK-PROVIDERS.md`; the Open GSD team's answers of 2026-12-21.

## Amendment 2026-12-23: the rule file, approval, exceptions, protected files and the asked check (Proposed)

Phase 5 built the Rulebook for Node and TypeScript. This section says what the code does.

1. **A rule a person writes** is an OKF concept ([23](23-governed-rules-as-okf-concepts.md)). A business can write against this format. An invented example, `okf/atlas/rules/logger.md`, shown here as `repo/logger`:

   ```markdown
   ---
   type: Governed Rule
   title: Log through the project logger
   status: stable
   x-atlas-check:
     kind: banned_import
     specifier: invented-console-logger
   x-atlas-approved-way:
     text: Import `log` from `src/logger.js`.
   ---
   Every service writes one structured line for each event.
   ```

   `x-atlas-check` is one of `banned_import` (`specifier`, where a trailing `/*` means every path below it, and optionally `folders`), `banned_symbol` (`symbol`, a symbol key) or `required_lint_rule` (`linter_rule`, and optionally `options` and `folders`). A rule without a check is guidance. A rule without an approved way never blocks (decision 4).
2. **An exception** allows one symbol under one rule. An invented example, `okf/atlas/exceptions/logger-in-scripts.md`:

   ```markdown
   ---
   type: Rule Exception
   x-atlas-exception:
     rule: repo/logger
     api: invented-console-logger
     in: scripts
     until: "2027-06-30"
   ---
   The release script runs before the logger is built.
   ```

   `rule` and `api` are required. `in` narrows it to a folder or file, `until` is the last day it holds, and `fact-sha256` records the fact it was given for: when that fact changes, the exception keeps holding and is listed for review. The body is the reason and is required. A comment in code is not an exception, and Atlas reads none.
3. **A lowered rule** (`okf/atlas/lowered/`, `x-atlas-lowering: {rule}`, the body as the reason) makes a built-in rule advise in this repository. Only a built-in rule can be lowered, and only by the repository.
4. **Precedence as built** (decision 9). Every rule a change breaks is reported, so no rule weakens another. A repository's exception never opens a shared rule, and a shared one never opens a repository's rule. Both can open a built-in rule.
5. **Approval is of content.** A person approves with `gsd-atlas rules approve`, `rules allow` or `rules lower` at a terminal, typing an id. The file then holds that person's `verified` entry and a hash of the content that was approved. It is a hash and not a signature: Atlas does not prove who typed an id, and the reviewer of the pull request is the safeguard. An approval written by hand records no hash.
6. **The version in force is the approved one.** A file of the working tree applies once it is approved. Until then the approved version of the last commit applies, so an edit, a deletion or a broken file does not switch a rule off or widen an exception. A file of the shared folder has no committed version.
7. **The environment profile follows the same order** (decision 6). The last committed, confirmed profile stays in force until a person confirms a change, and a check against a base uses the confirmed profile of the base. Two limits. A profile that was confirmed, never committed and then changed leaves Atlas advising only. A profile changed or deleted and committed in one go ends enforcement for later edits: the commit check asks for the approval of that change where the commit hook runs, and a commit that skips the hook is caught only by the check against a base.
8. **Two built-in rules guard these files, and neither takes an exception.** Like other rules they block only under a confirmed profile, and advise otherwise. `atlas/protected-files`: an agent's edit or shell command does not change a rule, exception, lowered rule, checklist, the profile or a file of the shared folder; it writes a draft where a draft can stand in. `atlas/unreviewed-approval`: in a check of staged files or against a base, a change of one of these files carries a person's approval of what it says, and every approval given, missing or removed is listed for the reviewer. A command that changes and commits such a file in one go is not seen in the session, and the shared folder outside the worktree is not looked at after a command.
9. **Exact facts.** The Node families are defined in Atlas's code, with approved ways in Atlas's own words, and are not OKF files (decision 7). The prose-interpreted class of decision 3 is not built.
10. **An asked check runs the full lane** (decision 8). Decision 8 gives that lane to commit, CI and Warden. A check an agent asks for through `ask` now runs it too, so a rule that only a linter can check is also judged then, and the text for a rule that was not checked says that an ask, the commit check and CI judge it. The edit hook stays in the fast lane. There is one exception to equal verdicts of an ask, the commit hook and CI: while the repository's ESLint configuration files are not those of the last commit, an ask leaves the linter's rules unchecked with that reason ([4](4-command-runner.md)). That does not cover a local file or package that the configuration loads. An ask about the working tree also asks for no approval (point 8), since nothing is committed yet; an ask against a base does.
11. **`.tsx` files are not parsed.** Rules that need the parser are unchecked for them. A required linter rule still runs on them.

Sources: [PRD](../PRD.md) sections 4.2 and 4.3; the Open GSD team's phase 5 decisions D-15, D-23, D-26, D-49 and D-50 in `05-CONTEXT.md`; `src/rulebook/`, `src/host/check.ts`, `src/host/profile-reading.ts`.

## Amendment 2026-12-24: browser globals and built-in replacements (Proposed)

The Open GSD team made four decisions that the earlier text does not name (D-53 to D-56). This section says what the code does.

1. **A built-in as the replacement.** A deprecated Node API whose note names a JavaScript built-in has a replacement, and a new use blocks. A built-in that the `engines` range does not reach everywhere is not named, and the finding is advice.
2. **Globals that browsers have too.** Such a global blocks only in a file that loads a Node module. `Buffer`, `__dirname`, `__filename`, `clearImmediate`, `exports`, `global`, `module`, `process`, `require` and `setImmediate` are Node's own and block in every file. `import.meta.resolve`, which browsers have, is held to the same condition as their globals. `main`, `dirname` and `filename` of `import.meta`, which no browser has, block in every file (D-56). A file loads a Node module when its text after the change has an `import`, an `export … from`, a `require` or an `import()` of a module of Node with a literal name. A type-only import and the global `process` load none. Everywhere else the finding is advice that says why. This holds for the built-in families only, also for a mark of the TypeScript library or a type package on such a global, and for every moment of judging alike. A rule a person wrote blocks in every file.
3. **Counting.** Uses are counted before and after the change either way, so loading a Node module later makes no older use new.
4. **Parts of a module.** A hand-written ban on a module, and an exception for it, also cover a part of it that is taken through the module.
5. **Removed APIs.** An API that Node removed before the `engines` range, or in it, is missing, and a new use blocks (D-55). The approved way names the replacement that the newest document read with the API in it names, when it is a usable one.
6. **Below an API with facts.** A use of a member that has no facts of its own is judged as the nearest API above it that has them.
7. **After a shell command and at Stop.** A finding counts there when the facts about its own API were there, also where its rule is listed as unchecked for other uses. Where a bundle of rules cannot be read in full, a rule of it that did not load ends no break; one that did load is judged as before.
8. **One rule logic for every SDK.** The team also decided that what a built-in rule decides is written once (D-60). `src/rulebook/families/policy.ts` holds those decisions. An SDK supplies its facts and a description of them: how a name, a level, a version and a target are written, which names another platform has too, and what its messages call it. A description makes no decision, so a new SDK adds none. Node and the marks of TypeScript's declarations are described this way. One table of cases in `src/rulebook/families/policy.test.ts` holds it: it runs for Node and for an SDK that is invented there, and both must give the same verdicts. No SDK that Atlas does not support yet is built.
9. **A question in the file makes advice.** Where a file asks anywhere whether an API is there, a use of it that no published guard proves is advice and not a block (D-59). Atlas does not work out which test reaches which use. The same holds for tests of the running version (D-61): where a file that reads the running version, or names it, compares anything with a written version that is high enough for the API, the unproven use is advice. Atlas does not follow how the version got to the comparison. A lower number, or a mention of the version that compares nothing, changes nothing, and a number that cannot be read covers every API. The reader of files says what a file asks and compares, and `policy.ts` decides whether a number is high enough, for every SDK. The accepted cost is that a forgotten use in a file that also asks or compares does not block. That includes a comparison of something else with such a number in a file that reads the version. Without either, every use of a missing API blocks, and neither changes what is said of an experimental or deprecated API.

10. **Experimental here, stable later** (D-62, which makes D-01 more precise). An API that is experimental on the project's lines is advice and not a block where a line above the range states it stable, and no line after that one states another level. A line that has the API and states no level takes nothing back, since Node's documents drop the mark of some APIs that are stable. One that the newest line states experimental, deprecated or Legacy, or does not have, blocks as before. The finding keeps its rule, key and approved way, says from which line on the API is stable and cites that document. The same holds for the finding on its module. No experimental API is named as an approved way, on the project's lines or in the newest one. The facts carry what each newer line says, and `policy.ts` decides, for every SDK.

11. **How a module is loaded** (D-63). What `createRequire` of `node:module` gives is read as `require` is, and a promise of `import()` as `await import()` is: awaited through a name, taken by `.then`, or one of a list that `Promise.all` or `Promise.allSettled` takes apart by position, up to a spread. A type is not read: an `import()` in one loads nothing. A load counts as one in a `try` that catches where `.catch` or a second function of `.then` takes its failure, also for every use of a name that it is bound to; where it stands in the list of `Promise.allSettled`, or of `Promise.any` with more than one entry; and where it stands in a list of `Promise.all` or `Promise.any` whose failure `.catch` or a second function of `.then` takes. A promise that the file hands on is a load of the whole module whose members are not seen. Since the code that gets it may take its failure, a missing module is advice there; an experimental level is judged as before. Not read: a computed name, a second `.then`, a list that is kept under one name, class fields, and a `require` of `createRequire` that is given a value in another way than by its declaration.

12. **Two tests of the version** (two cases under D-61). A range of `semver.satisfies` is weighed as the range as well as by the newest version it names. A property is the running version only where it is read by the name whose object literal, class or assignment holds the version, or by `this` for what a class holds. That one name is followed and no further.

Sources: [PRD](../PRD.md) section 4.2; the Open GSD team's phase 5 decisions D-53, D-54, D-55, D-56, D-59, D-60, D-61, D-62 and D-63 in `05-CONTEXT.md`; `src/rulebook/`, `src/host/rulebook.ts`, `src/host/diff-check.ts`.

## Amendment 2026-12-29: a person approves every authored rule (Proposed)

This record says two things about authored rules (a repository's OKF rules, a business's bundle, compliance packs). Decision 3 enforces them "under the configured autonomy level; by default a person approves every change", which reads as if a higher level could do without the person. Decision 10 says that only a person can make one stable, and so do [37](37-self-improvement-and-autonomy.md) and PRD section 4.7.

1. **Decision 10 holds.** An authored rule becomes stable, or changes, only through a person, at every autonomy level. A compliance pack's owner role still limits who that person may be.
2. **The levels are about facts.** A higher level lets Atlas refresh exact facts from a canonical source by itself. It never makes a rule that a person or an agent wrote stable.
3. **"Settled" in decision 3 means answered.** The four points are the Open GSD team's answers of 2026-12-21, and proposals like the rest of this record.

Sources: [PRD](../PRD.md) sections 3 and 4.7; [37-self-improvement-and-autonomy](37-self-improvement-and-autonomy.md), decision 5.
