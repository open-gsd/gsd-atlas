# Notes of the executor of part 2A (quick task 261223-gds)

## What changed, and what each page was compared with

| Page | Compared with | Change |
| --- | --- | --- |
| docs/tutorials/index-and-ask.md | A replay of every step, at commit 66a6911 | New outputs and marker; `tier` in the `context` and `impact` answers; one answer id in Step 7; Node v26.15.1; the sentence for an npm install; the `npm ci` sentence; a link to the Guide guide under Next |
| docs/how-to/confirm-the-environment-profile.md (new) | src/cli/profile.ts, src/rulebook/profile/status.ts, `profile` and `profile confirm` at a pseudo-terminal | New |
| docs/how-to/ask-the-guide-before-a-change.md (new) | src/guide/ask.ts, src/guide/tell.ts, src/guide/schema.ts, src/host/guide.ts, `ask` and `tell` in the replay | New |
| docs/explanation/how-the-guide-hooks-and-resident-host-work-together.md (new) | src/hook-adapters/claude-code.ts, src/bin/hook-command.ts, src/bin/host-lifetime.ts, src/guide/context.ts, ADR 16, ADR 31, ADR 32 decision 6 | New |
| README.md | The new pages | Three links; 64 lines |
| docs/AGENT-INTEGRATION.md | The plan's wording | The same note under the headings of sections 1, 2, 3 and 5 |
| docs/reference/cli.md, docs/reference/mcp.md | The new pages | "See also" only: the three new pages |

## Commands and results

- `codegraph init -y`, `npm ci --ignore-scripts` in the worktree: done.
- Replay: a local clone of this worktree in a temporary folder, `npm ci --ignore-scripts`, `npm run build`, then `--version`, `build`, `find`, `refs`, `context`, `impact`, `explain`, `find`, all exit 0, with a temporary HOME and its own hook port. In the same home: `health`, `profile`, `profile confirm`, `ask`, `tell`.
- The host started for the replay was stopped by its pid after its command line was checked. The temporary folder is removed.
- `npm ci` in the clone reported 14 vulnerabilities (13 moderate, 1 critical); `npm audit --omit=dev` found 0. The critical one is `cross-spawn`; its three advisory titles name Windows.
- `node --test scripts/docs-reference.test.ts` with the new pages and the old README: 28 passed, 1 failed ("every page is linked from the readme"), as intended.
- `node --test scripts/docs-reference.test.ts scripts/alpha-verdicts.test.ts scripts/skills.test.ts`: 63 passed, 0 failed.
- Tutorial checks: old marker 0, `"tier":"grammar","degraded"` 2.

## What the replay showed

- `profile` and `profile confirm` need no index. `ask` answers `not_indexed` without one.
- The demo repository of the tutorial gives `unknown` for every profile field, so the report on the profile page comes from a second scratch repository with a `package.json` and a `tsconfig.json`.
- After `profile confirm --set` with a value the files do not give, `profile` says `Status: confirmed` and also lists what confirming again would change.
- A repeated event id returned the first verdict, also after the profile had changed.
- `ask how` with two definitions of a name answers about one and lists the other in `alternatives`; `ask impact` starts from both.

## Deviations from the plan's wording

- The tutorial said the install ends with `found 0 vulnerabilities`. It does not; the sentence now says what the replay showed.
- The tutorial's sentence for npm readers also tells them to skip the `cd ..` of Step 3.
- The explanation page gives the recorded reason for advising only (ADR 32 decision 6, Proposed), not "it could judge against the wrong environment", which no record says.
- Commits are signed with the model that made them (Claude Sonnet 5.6).

## Doubts, for the pages of the other executor

- docs/reference/mcp.md, `atlas_tell`, row `id`, says an id is decided once for every `kind`. The host decides `session_start` and `before_compaction` every time (`DECIDED_EVERY_TIME` in src/host/guide.ts).
