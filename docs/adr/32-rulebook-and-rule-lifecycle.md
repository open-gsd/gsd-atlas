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
