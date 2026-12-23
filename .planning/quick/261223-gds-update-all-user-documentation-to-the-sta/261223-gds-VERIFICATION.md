---
phase: quick-261223-gds
verified: 2026-12-23T17:38:39Z
status: human_needed
score: 10/10 must-haves verified
covered_files:
  - ".planning/quick/261223-gds-update-all-user-documentation-to-the-sta/261223-gds-PLAN.md"
  - ".planning/quick/261223-gds-update-all-user-documentation-to-the-sta/261223-gds-SUMMARY.md"
  - "CHANGELOG.md"
  - "README.md"
  - "docs/AGENT-INTEGRATION.md"
  - "docs/explanation/how-atlas-decides-what-to-trust.md"
  - "docs/explanation/how-freshness-and-the-writer-lease-work.md"
  - "docs/explanation/how-the-guide-hooks-and-resident-host-work-together.md"
  - "docs/explanation/how-the-precise-tier-works.md"
  - "docs/how-to/answer-a-question-about-an-older-commit.md"
  - "docs/how-to/approve-a-precise-command.md"
  - "docs/how-to/ask-the-guide-before-a-change.md"
  - "docs/how-to/confirm-the-environment-profile.md"
  - "docs/how-to/contribute-a-change.md"
  - "docs/how-to/exclude-files-from-the-index.md"
  - "docs/how-to/find-the-code-that-cites-an-adr.md"
  - "docs/how-to/install-the-skills.md"
  - "docs/how-to/keep-the-store-healthy.md"
  - "docs/how-to/rate-an-answer.md"
  - "docs/how-to/register-the-mcp-server.md"
  - "docs/how-to/release-an-alpha.md"
  - "docs/how-to/report-a-bug.md"
  - "docs/how-to/see-why-atlas-gave-an-answer.md"
  - "docs/how-to/turn-diagnostics-on-and-off.md"
  - "docs/reference/alpha-limitations.md"
  - "docs/reference/cli.md"
  - "docs/reference/mcp.md"
  - "docs/reference/release-channels.md"
  - "docs/tutorials/index-and-ask.md"
  - "modules/javascript/grammar.lock"
  - "modules/typescript/grammar.lock"
  - "okf/decisions/alpha-verdict-ci-gates.md"
  - "package-lock.json"
  - "package.json"
  - "scripts/docs-reference.test.ts"
  - "scripts/package.test.ts"
  - "scripts/precise-e2e.test.ts"
  - "scripts/product-e2e.test.ts"
  - "skills/gsd-atlas/SKILL.md"
  - "src/project-model/install.test.ts"
  - "test/fixtures/modules/toy/grammar.lock"
covered_digest: "v4:sha256:174e57bc13c2cbcc5a10c6699de1610a81842c3276ab390901e4de9d77d013ed"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: 9/10
  gaps_closed:
    - "A reader who installed from npm and a reader who works in a clone can both follow every guide."
  gaps_remaining: []
  regressions: []
human_verification:
  - test: "Before the first release, run the checks of docs/how-to/release-an-alpha.md that reach GitHub and npm: gh repo view, gh api environments, npm org ls opengsd, and the GitHub and npmjs.com settings screens the page names."
    expected: "Each command and screen is as the page says; @opengsd is an npm organisation, so that npm org ls lists the maintainer."
    why_human: "External services and a signed-in account. The verification was not allowed to use credentials."
---

# Quick task 261223-gds: verification report

**Goal:** all user documentation says what Atlas does today, each page is one Diataxis type, and the package is ready to be released as 0.1.0-alpha.0.
**Verified:** 2026-12-23, branch docs/state-for-the-alpha at 4869be7.
**Status:** human_needed. All ten truths hold. One sentence on the explanation page is still wrong (warning 1), and the release guide's checks against GitHub and npm were not run. Nothing found blocks packing or publishing the package.
**Re-verification:** yes, after commit 4869be7. The first pass found 9/10 at 2584be2.

## Truths

| # | Truth | Status | Evidence |
| --- | --- | --- | --- |
| 1 | README says what Atlas does today, and that no rules and no SDK facts exist, so nothing blocks an edit | VERIFIED | README.md:13 and :15 name the Guide, one host for each user, the hooks, the profile, no rules, no SDK facts, the four `not_built` tools. Matches src/guide/tell.ts (`decide` returns only `proceed`), src/guide/schema.ts:22. `node --test scripts/docs-reference.test.ts scripts/alpha-verdicts.test.ts`: 48 pass. |
| 2 | One changelog entry that names every command and all fourteen tools and says `atlas_tell` writes | VERIFIED | One dated 0.1.0-alpha.0 entry and an empty Unreleased. Its command list equals the 21 names of `COMMANDS` (printed from src/cli/tool-commands.ts). Fourteen tools equal src/query/tools.ts (7) plus src/guide/tools.ts (7); only `atlas_tell` has `readOnlyHint: false`. See information 2 about `hook`. |
| 3 | No user page tells a reader to run the retired evaluation or its gates, or says it blocks development | VERIFIED | Search of README, CHANGELOG and the four folders: only past-tense mentions. The gates guide is deleted and no link remains. docs/PRD.md:323 records the retirement. |
| 4 | A guide to confirm the profile, and a guide to ask the Guide from the command line and from an agent | VERIFIED | Both run in a temporary HOME. The sample report matches the program line for line. Confirm at a pseudo-terminal wrote only okf/atlas/environment-profile.md; empty id wrote nothing; no terminal gave `profile_needs_terminal`, exit 1; `changed` and `edited_after_confirmation` appeared as described. `ask how`, `ask impact`, `--path`, repeated `--symbol`, the limit of 5, `not_indexed`, `no_rules`, `not_built` and the `tell` verdict matched, the verdict JSON byte for byte. The new restore text was run: see the re-check table. |
| 5 | A reader learns why the Guide advises only, why hooks fail open and why there is one host | VERIFIED | The explanation page answers all three. Checked against src/bin/host-lifetime.ts, src/hook-adapters/claude-code.ts, src/bin/hook-command.ts, ADR 31 decision 8, ADR 32 decision 6. See warning 1. |
| 6 | The tutorial's outputs are those of a fresh build of a commit in the history | VERIFIED | Marker names 66a6911, which is in the history. All 7 marked commands were run again on the current build with the tutorial's files: all equal after removing ids and nonces. |
| 7 | npm and clone readers can both follow every guide | VERIFIED | 4869be7 adds the npm-and-clone sentence to docs/how-to/exclude-files-from-the-index.md:3. The other user guides carry it or are clone-only by nature. `node --test scripts/docs-reference.test.ts scripts/alpha-verdicts.test.ts` at 4869be7: 48 pass. |
| 8 | A maintainer can follow the release guide from its first line | VERIFIED | Compared with .github/workflows/release.yml: job names, box label, guard, inputs, secret, `release-check` output line all match. `npm audit --omit=dev` finds nothing; `npm outdated` lists only typescript and @types/node, both covered by the page. The `gh` checks and the settings screens were not run. See the re-check table and Human verification. |
| 9 | The tarball passes release-check and the installed copy answers `--version`, `init --dry-run`, `build`, `ask` | VERIFIED | `release-check --channel alpha`: ok. `npm pack` and a global install into a temporary prefix: all five runs answered; `skills/`, `modules/`, `schemas/` present; the skills path of the install guide is right. The full suite log of the run in this checkout: 5647 pass, 0 fail, 3 skipped, as the summary now records. `npm publish --dry-run` was not repeated. |
| 10 | Nothing published, tagged, pushed or changed on GitHub | VERIFIED | `npm view @opengsd/gsd-atlas version` answers E404; no tag at HEAD; the branch has no upstream and no remote branch holds HEAD. GitHub settings were not queried. |

**Score:** 10/10.

## Re-check of the earlier findings

| Earlier finding | Result | Evidence |
| --- | --- | --- |
| 1. Confirm guide: "confirm again" fails on an unreadable file | Closed | docs/how-to/confirm-the-environment-profile.md:63. Run in a temporary home: with the file broken, `profile` exits 2 and `profile confirm` exits 2, both with `existing_unreadable`. After `git restore` of the file, and again after deleting it, `profile confirm` wrote it and `profile` reported `Status: confirmed`. |
| 2. Explanation page: an event is decided once whichever way it arrives | Still open, narrower | The old claim is gone, and "the same rules and the same profile" holds. The new sentence on the first verdict is wrong for two event kinds: see warning 1. |
| 3. Exclude guide: no clone wording | Closed | Line 3 of the page. |
| 4. Release guide step 4: no check | Closed | Line 20 on. `npm org ls orgname [<username>]` is the syntax that `npm org --help` prints. The command was not run. |
| 5. Release guide: real release without a new version | Closed | The step now asks for a new version first and links `#release-a-later-version`, which exists. This agrees with docs/reference/release-channels.md: a published version number is not used again. |
| 6. Release guide: environment secret or repository secret | Not a gap, agreed | .github/workflows/release.yml:111 puts the `publish` job in `environment: npm-publish`, and line 163, in that job, is the only use of `secrets.NPM_TOKEN`; a job in an environment reads that environment's secrets. The page is right. The header comment at release.yml:11 says "repository secret", which is loose wording in a file this task does not change. |
| 7. `gsd-atlas hook` not in the changelog or limitations lists | Information, unchanged | See information 2. |

## Wrong or incomplete statements

1. **Warning. docs/explanation/how-the-guide-hooks-and-resident-host-work-together.md:9.** "An event that is sent again with the same id in one session gets its first verdict again." This is not so for `session_start` and `before_compaction`: the host decides those every time (src/host/guide.ts:36, `DECIDED_EVERY_TIME`), and docs/reference/mcp.md:95 says so. Run in a temporary home: a `session_start` event sent with one id before and after confirming the profile answered `unconfirmed` and then `confirmed`, while a `before_action` event with one id answered `unconfirmed` both times. A correct wording: "Apart from session start and compaction, an event that is sent again with the same id in one session gets its first verdict again."
2. **Information.** CHANGELOG.md and the "Commands and tools" section of docs/reference/alpha-limitations.md do not name `gsd-atlas hook session-start` and `hook pre-compact`, which docs/reference/cli.md:412 documents. A person does not type them.

## Advisory (new scope, unevidenced)

None.

## Human verification

1. **Release guide checks against GitHub and npm.**
   - Test: before the first release, run `gh repo view`, `gh api` for the environments and `npm org ls opengsd` as the page gives them, and look at the settings screens it names.
   - Expected: each is as the page says. The check of step 4 also needs `@opengsd` to be an npm organisation and not a user account.
   - Why a person: external services and a signed-in account.

## Scope and notes

- Commit 4869be7 changes four documentation pages only; nothing under `src/`, `scripts/` or `.github` changed since the first pass.
- From 57ad250, `src/`, `.github`, docs/PRD.md and docs/adr differ only in src/project-model/install.test.ts, which belongs to quick task 261223-h0d. The version is unchanged.
- No `TBD`, `FIXME` or `XXX` marker in the changed files.
- The note files are deleted on purpose. The summary and this report are not committed yet.
- The fingerprint above was computed after the suite result was filled into the summary.
- The hosts started for this verification were stopped by pid after their command lines were checked, and the temporary homes were removed.

---

_Verifier: Claude (gsd-verifier)_

## After the verification

The orchestrator corrected the sentence of warning 1 with the wording suggested there, ran `scripts/docs-reference.test.ts` (29 pass, 0 fail) and recomputed the fingerprint.
