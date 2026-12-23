# 261223-gds, Task 2 part 2B: notes

Scope: every page of Task 2 except the tutorial (read only), the three new pages, `README.md`, `docs/AGENT-INTEGRATION.md` and the "See also" lists of `cli.md` and `mcp.md`.

How the comparisons were made: the worktree was built (`npm ci --ignore-scripts`, `npm run build`) and the built program was run in temporary homes with scratch repositories. Source was read with `codegraph`; the built `dist/` was read where a string had to be found.

## Accuracy table

| Page | Compared with | Changed |
| --- | --- | --- |
| `docs/tutorials/index-and-ask.md` | read only; part 2A edits it | not edited; two statements are wrong, see "For part 2A" |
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

## Commands and results

- `node --test scripts/docs-reference.test.ts scripts/alpha-verdicts.test.ts scripts/skills.test.ts scripts/package.test.ts`: 73 tests, 73 pass, 0 fail, 0 skipped.
- `git grep -l "stands for" -- docs/how-to`: 0 files.
- `grep -c "accepted decision" docs/explanation/how-atlas-decides-what-to-trust.md`: 0.
- `node scripts/release-check.ts --channel auto`: `release-check: ok (channel alpha, version 0.1.0-alpha.0, tag alpha)`.
- `npm view @opengsd/gsd-atlas version`: E404 (not published).
- `npm audit`: 14 vulnerabilities (13 moderate, 1 critical). `npm audit --omit=dev`: 0.

## For part 2A (the tutorial, not edited here)

- "The install ends with a line like `found 0 vulnerabilities`." `npm ci --ignore-scripts` now reports 14 vulnerabilities in development dependencies. A count of advisories changes over time, so the sentence is better without one.
- "Every answer ends with an `answer_id`." A `build` answer has none.

## Found in the program, not changed (source was out of scope)

- `gsd-atlas allow` says "A running MCP server must be restarted to see this approval" (`src/cli/allow.ts`). The resident host reads the permission list again for each request, so the sentence appears to be stale.
- No MCP tool starts a maintenance task, and only `maintain resolve` runs a module's `precise.command`. `--allow-build` therefore changes what an MCP server is told about the tier, and starts nothing.
- A second `gsd-atlas bug` with the same words, while the same host runs, is refused with `already_written`, and the message says to run the command again for a new one. Running it again gives the same refusal.
- `precise_base_commit` is in the list of degraded codes and nothing reports it.
- The comment in `ci.yml` about installing ripgrep names `scripts/corpus-survey/survey.test.ts`, which does not exist.

## Doubts

- `release-channels.md` and `alpha-limitations.md` speak of `0.1.0-alpha.0` as published. That is true only after the publish.
- The approve guide now says that no restart is needed although `allow` says otherwise. The evidence is the code (`dist/host/host.js`, `userList()` is called for each request); no approval was recorded and run end to end, because `allow` needs a terminal.
- The statement in `index-exclusions.md` about a measurement over fifteen public repositories cannot be checked from the code.

## Deviations

- The commit trailer names Claude Sonnet 5.6, the model that ran, not the name in the common rules.
- Text changed beyond the plan's list where the program showed it to be wrong: the event-id sentence (asked for during the run), the ADR 3 network rule, the precise-tier closing paragraph, the approve guide's MCP section, the `schema:check` text and `--allow-build`.
