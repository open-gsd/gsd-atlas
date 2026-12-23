# Notes of the executor of Task 1 (quick task 261223-gds)

## What changed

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

## Commands and results

- `codegraph init -y`, `npm ci --ignore-scripts`: done. `npm audit --omit=dev`: found 0 vulnerabilities (the full `npm ci` output points to `npm audit` for development dependencies; not looked into).
- `node --test scripts/docs-reference.test.ts` with the changed tests and unchanged pages: the two platform cases and the new two-word case failed. After the parser change the two platform cases still failed, as intended. That state is commit `0de90f2`.
- `node --test scripts/docs-reference.test.ts scripts/alpha-verdicts.test.ts scripts/skills.test.ts scripts/release-check.test.ts scripts/ci-config.test.ts`: 147 passed, 0 failed.
- `node scripts/release-check.ts --channel alpha --skip-pack`: `release-check: ok (channel alpha, version 0.1.0-alpha.0, tag alpha)`.
- Links to the deleted guide: 0 files. `verify-prereg` in the channel page: 0. Old Windows job claims: 0 files under docs, 0 lines in the test.
- `npm run typecheck`: passed.
- Read-only checks of the release guide's commands, run on 2026-12-23: the repository reports `PUBLIC`; the environments list names `npm-publish`; `npm view @opengsd/gsd-atlas version` answers E404. The reviewer and the `NPM_TOKEN` secret of the environment were not looked at. Nothing on GitHub or npm was changed.
- The GitHub page linked in the release guide was fetched and says that a workflow that names a missing environment creates it.

## Deviations from the plan's wording

- The plan says `atlas_tell` records the event it is told. The ledger (src/guide/ledger.ts) stores the verdict under the event's key, not the event, so the changelog says it records the verdict it gives for each event.
- The changelog says the host starts when a command, a tool call or a session hook needs it. The edit hook starts none.
- Release guide, step 1: the diff also prints files when `main` is ahead, so the page says to merge or to check out `main`.
- The verify command's `git grep` over a source file is stopped by a tool guard; the test file was searched through `codegraph node -f` instead.
- Commits are signed with the model that made them (Claude Sonnet 5.6), not the model named in the common rules.

## For the executors that follow

- A shell command with a source file as an operand (`cat`, `grep`, `git grep`, `eslint` on `scripts/*.ts` or `src/`) is stopped by the guard. Use `codegraph node -f` or `codegraph explore`.
- The docs-reference test now has 29 cases.
