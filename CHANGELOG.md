# Changelog

All notable changes to `@opengsd/gsd-atlas` are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions are published on three npm channels: `alpha` (`X.Y.Z-alpha.N`), `next` (`X.Y.Z-next.N` or `X.Y.Z-rc.N`) and `latest` (`X.Y.Z`, no prerelease).

## [Unreleased]

### Added

- `atlas_impact` and `gsd-atlas ask impact` answer what a change reaches: the files that use a symbol or a file, the tests, the files further away, the subsystems and the SDK symbols. A line at the top says when files can be missing from these lists and which files to examine. With `pending`, an agent asks about files as it will write them, and Atlas keeps none of that content.
- `atlas_history` and `gsd-atlas ask history` answer when a file or a symbol changed, what changed since a commit or since a session began, and when a rule or the environment profile changed. To compare with the start of a session, Atlas keeps the commit of that start and the number of changed files, on your machine only. When at most 2,000 files have changes, it also keeps the path and a hash of each. Atlas keeps these entries for 30 days.

### Changed

- A name that is read from a variable that holds a module, as in `limits.MAX` or `const { MAX } = limits`, is now a reference to that name, and `require(name)` and `import(name)` are recorded as imports from a calculated path. After the update, Atlas extracts the TypeScript and JavaScript files of each index again.

### Fixed

- With four or more edit hooks or questions at the same moment, each waited two seconds and then went on with files that were not up to date, because each held one of the places that the work it waited for needed. A request now takes its place after it has waited.
- A worktree folder deleted without git, while Atlas was not running, stopped Atlas from watching and updating every worktree of the repository, with nothing in the answers to say so. The others now start. A folder that was missing then is watched once it is back, and until then its answers carry `stale` and `gsd-atlas status` names it under `unwatched`, with why. The same goes for a worktree that git cannot read, for example because its index file is damaged: it no longer keeps the others from being brought up to date, and it is tried again until that succeeds. When watching cannot start for another reason, `status` says `startup: failed`, and code and `atlas_status` answers carry `stale`.
- A look at the files around a shell command read the record of each earlier look that had run out of time three times, so in a large repository one such look made the next ones slower. Each record is now read once.

## [0.1.0-alpha.1] - 2026-12-25

The first version with rules. Once a person has confirmed the environment profile of a repository, Atlas refuses an edit that breaks a rule and names the approved way.

### Added

- Built-in rules about Node APIs: an API that is newer than the lowest Node version in `engines`, an experimental API and a deprecated API with a replacement. Each finding names the rule, the approved way and the facts it rests on. Only what a change adds blocks; a use that was there before is advice.
- SDK facts, built on your machine: Node's API data, downloaded from nodejs.org, and the `@deprecated` marks of the TypeScript library and type packages your project has installed. None of it ships in the package.
- Rules of your own, as files under `okf/` in a repository or in a folder that you share over your repositories. A rule can point at a rule of your own ESLint setup.
- `gsd-atlas rules`, which lists the rules that apply, and `rules allow`, `rules lower`, `rules approve` and `rules refresh`. Only a person at a terminal can allow a use, lower a rule or approve one.
- `gsd-atlas check`, which judges a change: the uncommitted one, what is staged (`--staged`) or a branch (`--base <commit>`), for commit hooks and CI. `gsd-atlas git-hook install` sets up the commit hook.
- The `check` question of the Guide, as `gsd-atlas ask check` and `atlas_check`. `how` now names the rules and the facts.
- Hooks for Codex, and more hooks for Claude Code: before an edit, around a shell command and at the end of a turn. Codex runs its hooks only after you trust them with `/hooks`.
- `gsd-atlas status` shows the rules in force, the state of the SDK facts and local counts of verdicts and findings.

### Changed

- Shell commands are looked at only in a repository with a confirmed profile. Elsewhere Atlas gives advice before an edit and nothing more.
- A branch switch costs the code map much less work, and a switch whose file event was lost is noticed.
- A hook call whose caller went away is recorded, so that `status` can show it.
- A project that is too large for the memory limit of the code map is always reported as that. On macOS it could be reported as a crash and be tried again.

### Upgrading

- Run `gsd-atlas init` again to get the new hooks, and start your agent sessions anew.
- The session ledger, the SDK catalog and the metrics store are upgraded one way: an older gsd-atlas refuses the upgraded files.

### Privacy

- Once a person has confirmed a profile that names a Node range, Atlas downloads Node's API data from nodejs.org. The requests carry nothing about your project. `nodejs-api-data` in `providers.disabled` turns the download off.
- A check that runs your linter loads the ESLint configuration of the repository as code. An edit hook never does. `typescript-eslint` in `providers.disabled` turns it off.
- No usage data is sent.

### Known limits

- Methods on a value of unknown type are not judged, and `.tsx` files are not read by the built-in rules.
- In a large repository with many uncommitted files, a shell command can wait a little more than a second until Atlas knows those files. With git older than 2.42 it does not get to know them.
- `atlas_history`, `atlas_plan` and `atlas_review` still answer `not_built`, and there are no SDK facts for Apple platforms.
- Windows is not supported in the alpha.
- What Atlas checks at which moment, and what it leaves out, is in `docs/reference/what-atlas-checks.md` in the repository.

## [0.1.0-alpha.0] - 2026-12-23

The first version on npm, an alpha. Install it with `npm install -g @opengsd/gsd-atlas@alpha`.

### Added

- The `gsd-atlas` command: `find`, `refs`, `context`, `impact`, `explain`, `history`, `health`, `ask`, `tell`, `build`, `maintain`, `status`, `rate`, `init`, `allow`, `diagnostics`, `bug`, `profile`, `profile confirm`, `lang list` and `lang test`.
- The `gsd-atlas-mcp` stdio MCP server with fourteen tools: `atlas_how`, `atlas_impact`, `atlas_history`, `atlas_check`, `atlas_plan`, `atlas_review`, `atlas_tell`, `atlas_status`, `code_find`, `code_refs`, `code_context`, `code_impact`, `code_explain` and `lang_list`. All are marked read-only except `atlas_tell`, which records the verdict it gives for each event.
- The Guide. `gsd-atlas ask` and the six intent tools take a question; `gsd-atlas tell` and `atlas_tell` take an event and return a verdict. `how` and `impact` answer from the index. The `history`, `check`, `plan` and `review` intents answer `not_built`.
- One resident host for each user. It serves the commands, the MCP servers and the Claude Code hooks. It starts when a command, a tool call or a session hook needs it, and ends after 30 minutes with no request and no connected Atlas MCP server.
- The environment profile. `gsd-atlas profile` proposes it from `package.json`, the `tsconfig` files, `.nvmrc` and the installed packages. Only a person confirms it, at a terminal, with `gsd-atlas profile confirm`, which writes `okf/atlas/environment-profile.md`.
- `gsd-atlas init`. It registers the server with Claude Code, Cursor and Codex, and with Claude Agent in Xcode on request. It installs three hooks for Claude Code and two skills for Claude Code and Codex, and has `--dry-run` and `--remove`.
- A local index of a repository, kept fresh as files change, with answers that cite file and line. It has TypeScript (`.ts`, `.cts`, `.mts`) and JavaScript (`.js`, `.cjs`, `.mjs`, `.jsx`) modules, built-in exclusions and `.atlasignore`, ADR citations with `--kind adr`, and `gsd-atlas history` for the code as of a commit.
- A precise tier that asks the TypeScript compiler for exact references, using the project's own TypeScript when it is a 6.x release and the 6.0.3 copy that ships with the package otherwise.
- Feedback that stays on this machine: `rate`, `diagnostics` and `bug`. Diagnostics are off by default, and each data type is approved separately.

### Privacy

- Indexing and answering questions use no network, and no telemetry is sent.
- For the Claude Code hook, the resident host listens on 127.0.0.1 only.

### Known limits

- No rules and no SDK facts exist. Every verdict is `proceed`, and nothing blocks an edit.
- `atlas_history`, `atlas_check`, `atlas_plan` and `atlas_review`, and the same intents of `gsd-atlas ask`, answer `not_built`.
- A decision that Atlas is told is not added to a memory; the answer is marked `not_built`.
- Hooks exist for Claude Code only.
- Windows is not supported in the alpha. gsd-atlas is built and tested on macOS and Linux, on Node 24.16.0 or newer.
- A `.tsx` file is not indexed, and no Swift module exists.
- A project with TypeScript 7.x is answered by the shipped 6.0.3 compiler and the answer is marked `degraded`.
- No dashboard and no submission of diagnostics exist.
- Commands, MCP tools and the stored index format can change between builds. No compatibility between builds and no release date for a stable version are promised.
- The decision records under `docs/adr` are numbered and Proposed.

### Evaluation status

A registered evaluation was run in the past, and its verdict was `MVP not met`. The team has since retired it, and it gates nothing. The figures are in the alpha limitations reference (`docs/reference/alpha-limitations.md` in the repository).
