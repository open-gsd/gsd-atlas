# Changelog

All notable changes to `@opengsd/gsd-atlas` are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions are published on three npm channels: `alpha` (`X.Y.Z-alpha.N`), `next` (`X.Y.Z-next.N` or `X.Y.Z-rc.N`) and `latest` (`X.Y.Z`, no prerelease).

## [Unreleased]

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
