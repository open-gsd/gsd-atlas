---
phase: quick-261223-gds
plan: 01
status: complete
completed: 2026-12-23
---

# Quick task 261223-gds: user documentation after Phase 4, and the release rehearsal

Every page of the four documentation folders was compared with the built program and corrected. The release was rehearsed. Nothing was published, tagged or changed on GitHub or npm.

## Release-facing files (Task 1)

| File | Change |
| --- | --- |
| scripts/docs-reference.test.ts | Platforms pin and contribute pin say continuous integration runs no Windows job. `invocationProblem` reads a two-word command name as `resolveCommand` does. New case with the four examples of the plan. |
| CHANGELOG.md | The 0.1.0-alpha.0 entry is rewritten and dated 2026-12-23. `[Unreleased]` stays empty. |
| README.md | One sentence on the Guide in the first paragraph, two paragraphs under Status, the link to the gates guide removed. 62 lines, so Task 2 has room for 8 more. |
| docs/reference/alpha-limitations.md | New Platforms text; `profile` and `profile confirm`; bullets "Rules" and "Four of the Guide's questions"; "advise only" dropped from "Enforcement"; the loopback port under Privacy; the evaluation as retired, in the past tense, with no new number. |
| docs/reference/release-channels.md | `verify` row without the pre-registration script and with the SHA-256 in the job summary; "The first version on npm is"; "is given no token" for the `oidc` step. The guard and the pull request rehearsal match release.yml and ci.yml and are unchanged. |
| docs/how-to/release-an-alpha.md | Each setup step checks first; new section on dating the changelog entry; job names and the `dry_run` box label as release.yml has them. |
| docs/how-to/contribute-a-change.md | The paragraph on continuous integration is rewritten from ci.yml. |
| docs/how-to/run-the-measured-gates-locally.md | Deleted. |
| docs/reference/cli.md | The "See also" link to the deleted guide removed, nothing else. |
| okf/decisions/alpha-verdict-ci-gates.md | The open question about that guide removed. |
| package.json | `description` only. |
| skills/gsd-atlas/SKILL.md | The four tools that answer `not_built`. Body 67 lines. |

## Pages compared with the program (Task 2)

| Page | Compared with | Change |
| --- | --- | --- |
| docs/tutorials/index-and-ask.md | A replay of every step, at commit 66a6911 | New outputs and marker; `tier` in the `context` and `impact` answers; one answer id in Step 7; Node v26.15.1; the sentence for an npm install; the `npm ci` sentence; a link to the Guide guide under Next |
| docs/how-to/confirm-the-environment-profile.md (new) | src/cli/profile.ts, src/rulebook/profile/status.ts, `profile` and `profile confirm` at a pseudo-terminal | New |
| docs/how-to/ask-the-guide-before-a-change.md (new) | src/guide/ask.ts, src/guide/tell.ts, src/guide/schema.ts, src/host/guide.ts, `ask` and `tell` in the replay | New |
| docs/explanation/how-the-guide-hooks-and-resident-host-work-together.md (new) | src/hook-adapters/claude-code.ts, src/bin/hook-command.ts, src/bin/host-lifetime.ts, src/guide/context.ts, ADR 16, ADR 31, ADR 32 decision 6 | New |
| README.md | The new pages | Three links; 64 lines |
| docs/AGENT-INTEGRATION.md | The plan's wording | The same note under the headings of sections 1, 2, 3 and 5 |
| docs/reference/cli.md, docs/reference/mcp.md | The new pages | "See also" only: the three new pages |
| `docs/reference/cli.md` | `--help`, `--version`, every command run; `src/cli/*`, `src/host/config.ts`, `src/host/diagnostics.ts`, `src/tenant/messages.ts`, `src/indexer/reconcile.ts`, default constants | `--path` also for `ask`; severity of the build notes; refused raw mode at a terminal; `already_written`; which answers carry `answer_id`; exit-code and diagnostic-code rows; `GSD_ATLAS_STATE_DIR` and the state folder; real `find` and `bug` samples |
| `docs/reference/mcp.md` | `initialize` and `tools/list` of the built server, error calls through it, `health`, `find`, `src/host/guide.ts`, `dist/tenant/create.js`, `src/tenant/messages.ts` | event ids (`session_start` and `before_compaction` are decided every time); two degraded rows; three index-exclusion notes; three error rows; `--allow-build` text; `typescript` precise tier in `lang_list`; real `find` and `health` samples |
| `docs/reference/adr-citations.md` | `refs`, `find`, `context`, `health` and `build` on a scratch repository: forms, refused names, file names, statuses, bounds, gap texts | nothing |
| `docs/reference/alpha-limitations.md` | `--help`, `lang list`, `ask`, `tell`, `ci.yml`, the other pages' evidence | nothing |
| `docs/reference/index-exclusions.md` | the table compared by program with `INDEX_DEFAULT_EXCLUDES` (37 of 37 rows); `build` and `health` on scratch repositories | nothing |
| `docs/reference/release-channels.md` | `release.yml`, `ci.yml`, `scripts/release-check.ts` and its run (`--channel auto`, `latest`, `next --print-tag`, `--tool-versions`) | nothing; the npm documentation facts were not re-read |
| `docs/reference/typescript-support.md` | `context`, `refs`, `impact`, `explain` on a scratch project (relations, `emittedAs`); built default constants and fixed texts | nothing |
| `docs/explanation/how-atlas-decides-what-to-trust.md` | ADR 3 and ADR 15, host origin checks, fence code, `diagnostics` and `bug` tests | network rule follows the ADR 3 amendment; record status is Proposed; usage counts paragraph; "host started for an MCP server"; what `--allow-build` permits |
| `docs/explanation/how-freshness-and-the-writer-lease-work.md` | built indexer, tenant, host and compaction constants; `scripts/` | the size check is told in the past tense (`scripts/size-gate.ts` is gone) |
| `docs/explanation/how-the-precise-tier-works.md` | the TypeScript support page as verified above | "In each of these cases the weaker answer says why" was not true of the library base class or the sandbox; narrowed |
| `docs/how-to/answer-a-question-about-an-older-commit.md` | `history` run with `--path`, `..`, `--at=-x`, an unknown revision, no match, `--more` | npm and clone wording |
| `docs/how-to/approve-a-precise-command.md` | `src/cli/allow.ts`, `src/host/allow.ts`, `src/bin/compose.ts`, `dist/host/host.js`; approval hash recomputed | npm and clone wording; the MCP section (see "Doubts") |
| `docs/how-to/contribute-a-change.md` | `ci.yml`, `package.json` scripts, `schema:check`, `grammar:budget`, `lang test` | `schema:check` covers three schemas, in its success and drift text. `npm test` and `grammar:verify` were not run |
| `docs/how-to/exclude-files-from-the-index.md` | `build` and `health` on scratch repositories, tracked and ignored files, over-size `.atlasignore` | nothing |
| `docs/how-to/find-the-code-that-cites-an-adr.md` | `refs`, `find`, `context`, `explain`, `adrDirs` on a scratch repository | npm and clone wording |
| `docs/how-to/install-the-skills.md` | `init` in a temporary home, `npm pack --dry-run`, skill front matter | npm and clone wording; where the skills are after a global install; evaluation in the past tense |
| `docs/how-to/keep-the-store-healthy.md` | `health`, `maintain` (all, `check`, `compact --full`, `collect --full`), `status` | npm and clone wording |
| `docs/how-to/rate-an-answer.md` | `rate` in each scope, two scopes, no recorded answer | npm and clone wording |
| `docs/how-to/register-the-mcp-server.md` | `init` in a temporary home: dry run, run, repeat, `--remove`, `xcode-claude`, `config_not_found`, `not_detected`, invalid JSON | npm and clone wording; commands are `gsd-atlas`. The Xcode trial and the Homebrew link rule were not re-tried |
| `docs/how-to/release-an-alpha.md` | `release.yml`, `release-check` output, `npm view` (E404) | nothing; the GitHub and npmjs.com settings screens were not checked |
| `docs/how-to/report-a-bug.md` | `bug` with and without options, scrubbing, raw mode, `--clear`, `src/cli/bug.ts` | npm and clone wording |
| `docs/how-to/see-why-atlas-gave-an-answer.md` | `explain` by answer id and handle, `adr/` handle, built reason and case strings | npm and clone wording |
| `docs/how-to/turn-diagnostics-on-and-off.md` | `preview`, `history`, `disable`, the no-terminal errors, `catalog.v1.json`, `dist/cli/diagnostics.js` | npm and clone wording |

Added afterwards: a section on updating the packages in `docs/how-to/release-an-alpha.md` (rule of the Open GSD team: each release uses the newest versions), "every answer to a question" in the tutorial, and a sentence in `docs/explanation/how-the-precise-tier-works.md` that TypeScript 7.1 is out and Atlas has no resolver for it yet.

## Rehearsal (Task 3)

Run on 2026-12-23 on this branch together with the package update of quick task 261223-h0d.

- `release-check --channel alpha`: ok, version 0.1.0-alpha.0, tag alpha. Tool versions: ok.
- `npm publish --dry-run --ignore-scripts --tag alpha`: exit 0, 582 files, 957.6 kB, no file from `docs`, `src`, `scripts` or `.planning`.
- Trial install of the packed tarball in a temporary home: `--version`, `init --dry-run`, `build`, `ask how`, `ask impact`, `profile` and `status` work. The host it started was stopped by its pid and the folder removed.
- Full suite: 5650 tests, 5647 pass, 0 fail, 3 skipped. Lint, typecheck and schema check pass.

## Found in the program, not changed

- `gsd-atlas allow` says that a running MCP server must be restarted (src/cli/allow.ts:50). The resident host reads the approvals again for each request, so the sentence looks stale. Read from code, not run end to end.
- No MCP tool starts a maintenance task, so `--allow-build` starts nothing.
- A second `gsd-atlas bug` with the same words is refused with `already_written` while the host runs, and the advice to run it again does not help.
- `precise_base_commit` is a degraded code that nothing reports.
- A comment in ci.yml about ripgrep names a test file that does not exist.

## Left for a maintainer

- Merge the package update and this branch to `main`.
- Decide on a required reviewer for the environment `npm-publish`; it had none on 2026-12-23. The environment and the secret `NPM_TOKEN` exist.
- Set the changelog date to the day of the release, run Release as a dry run, then for real.

## Not checked

The settings screens of GitHub and npmjs.com, the facts from the npm documentation, and the statement about fifteen repositories in `docs/reference/index-exclusions.md`.
