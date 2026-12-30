# gsd-atlas

gsd-atlas builds a local index of a code repository and answers cited, fresh, worktree-correct questions about it for coding agents: where a symbol is defined, who refers to it, what surrounds it and what depends on it. It answers through the `gsd-atlas` command and a stdio MCP server. Its Guide, which an agent asks before a change, answers from the same index.

## Status

This is an alpha. It indexes TypeScript and JavaScript repositories on macOS and Linux (Windows is not supported in the alpha), and asks the TypeScript compiler for exact references. It requires Node 24.16.0 or newer (24.15.0 truncates TEXT at an embedded NUL in `node:sqlite`), and CI runs Node 24.16.0 and 26 on Linux and macOS. Indexing uses no network. Once a person has confirmed a profile that names a Node range, gsd-atlas downloads Node's API data from nodejs.org, which `providers.disabled` in the user configuration turns off. It sends no telemetry and no usage data. For each agent session that it hears of, it keeps on your machine the commit and the number of changed files, so that it can tell what changed since that session began. When at most 2,000 files have changes, it also keeps the path and a hash of each. It keeps these entries for 30 days.

The decision records under [docs/adr](docs/adr/README.md) are numbered and Proposed: each one is an open proposal under the Open GSD team's review. A record changes only by a dated amendment or by a new record that supersedes it. [The alpha limitations](docs/reference/alpha-limitations.md) say what is and is not done yet and hold the [evaluation status](docs/reference/alpha-limitations.md#evaluation-status). No date for a stable release is promised.

Beyond lookups, `gsd-atlas ask` and the `atlas_*` tools let an agent ask the Guide before a change; today `how`, `impact`, `history` and `check` are built: `how` names the rules and the facts, `impact` lists the files and tests that a change reaches, `history` tells when code or a rule changed, and `check` judges a change before it is committed. One resident host for each user serves the commands, the MCP servers and the hooks. `gsd-atlas init` registers the server, installs the skills and installs the hooks for Claude Code and Codex; Codex runs its hooks only after a person trusts them with `/hooks`. `gsd-atlas profile` proposes the environment profile of a TypeScript repository, which only a person confirms.

Atlas checks a change against built-in rules about Node APIs and against a repository's own rules ([what Atlas checks](docs/reference/what-atlas-checks.md)). It blocks only after a person has confirmed the profile, and only what a change adds. Not built yet: `atlas_plan` and `atlas_review` answer `not_built`, and there are no SDK facts for Apple platforms.

## Set it up

1. To install the alpha from npm, run `npm install -g @opengsd/gsd-atlas@alpha`, then `gsd-atlas --version`. Keep the `@alpha`: without it, npm can install an older version ([the release channels](docs/reference/release-channels.md)). To build from a clone instead, use `npm ci --ignore-scripts` and `npm run build`; [the tutorial](docs/tutorials/index-and-ask.md) walks through it.
2. Connect Claude Code, Cursor and Codex with `gsd-atlas init`; `gsd-atlas init --dry-run` shows first what it would change. Then start your agent sessions anew. In Codex, also run `/hooks` and trust the Atlas entries. If an agent is skipped or refused, see [how to register the MCP server](docs/how-to/register-the-mcp-server.md).
3. In each repository you want to ask about, run `gsd-atlas build`. It creates the index.
4. To let Atlas block rule breaks in that repository, read what `gsd-atlas profile` proposes, run `gsd-atlas profile confirm` at a terminal and commit the file it writes ([how to confirm the profile](docs/how-to/confirm-the-environment-profile.md)). Until then Atlas only advises.
5. After an agent session in the repository, run `gsd-atlas status`: the line of Claude Code or Codex reads `last seen` and a time.

To update, repeat steps 1 and 2. To disconnect the agents, run `gsd-atlas init --remove`.

## Where to go

- Learn: [Index a repository and ask it questions](docs/tutorials/index-and-ask.md).
- Do:
  - [Register the MCP server with Claude Code, Cursor and Codex](docs/how-to/register-the-mcp-server.md)
  - [Install the gsd-atlas skills](docs/how-to/install-the-skills.md)
  - [Confirm the environment profile](docs/how-to/confirm-the-environment-profile.md)
  - [Ask the Guide before a change](docs/how-to/ask-the-guide-before-a-change.md)
  - [Allow a blocked use](docs/how-to/allow-a-blocked-use.md)
  - [Write a rule for your repository](docs/how-to/write-a-rule-for-your-repository.md)
  - [Check commits and pull requests](docs/how-to/check-commits-and-pull-requests.md)
  - [Answer a question about an older commit](docs/how-to/answer-a-question-about-an-older-commit.md), or [see when code changed](docs/how-to/see-when-code-changed.md)
  - [See why atlas gave an answer](docs/how-to/see-why-atlas-gave-an-answer.md)
  - [Find the code that cites an ADR](docs/how-to/find-the-code-that-cites-an-adr.md)
  - [Exclude files from the index](docs/how-to/exclude-files-from-the-index.md)
  - [Approve a precise command for one repository](docs/how-to/approve-a-precise-command.md)
  - [Keep the store healthy](docs/how-to/keep-the-store-healthy.md)
  - [Contribute a change](docs/how-to/contribute-a-change.md)
  - [Release an alpha to npm](docs/how-to/release-an-alpha.md) (for maintainers)
- Look up: [the command-line reference](docs/reference/cli.md), [the MCP reference](docs/reference/mcp.md), [what Atlas checks](docs/reference/what-atlas-checks.md), [the format of rule files](docs/reference/rule-files.md), [TypeScript support](docs/reference/typescript-support.md), [ADR citations](docs/reference/adr-citations.md), [the index exclusions](docs/reference/index-exclusions.md), [the release channels](docs/reference/release-channels.md), [the alpha limitations](docs/reference/alpha-limitations.md), the [decision records](docs/adr/README.md) and the [product requirements](docs/PRD.md).
- Understand: [what Atlas blocks and why](docs/explanation/how-atlas-decides-what-to-block.md), [the Guide, the hooks and the resident host](docs/explanation/how-the-guide-hooks-and-resident-host-work-together.md), [freshness and the writer lease](docs/explanation/how-freshness-and-the-writer-lease-work.md), [the precise TypeScript tier](docs/explanation/how-the-precise-tier-works.md) and [what atlas trusts and never sends](docs/explanation/how-atlas-decides-what-to-trust.md).
- Give feedback: [rate an answer](docs/how-to/rate-an-answer.md), [report a bug](docs/how-to/report-a-bug.md) and [turn diagnostics on and off](docs/how-to/turn-diagnostics-on-and-off.md). All three stay on your machine.

## Developer quickstart

Run these from the repository root.

```sh
npm ci --ignore-scripts   # install the pinned dependencies without install scripts
npm run build             # compile src/ to dist/
npm test                  # the full suite; its pack step needs the network
npm run lint
npm run typecheck
npm run schema:check
npm run grammar:budget    # parse-error budget over the grammar fixtures
node scripts/ensure-tree-sitter.ts   # download the tree-sitter CLI binary
npm run grammar:verify    # rebuild the grammars and compare them with grammar.lock
node dist/bin/gsd-atlas.js lang test test/fixtures/modules/toy
node dist/bin/gsd-atlas.js lang list
```

What each command proves is in [How to contribute a change](docs/how-to/contribute-a-change.md).

## Licence

MIT. See [LICENSE](LICENSE).
