# gsd-atlas alpha limitations reference

What this alpha of gsd-atlas does and does not do, and the status of its decision records and of its evaluation. The page states facts and gives no instructions; the guides and the other references are linked where a fact has one.

## Status

- This release is an alpha. It is published on the `alpha` channel of npm as `@opengsd/gsd-atlas` and is installed with `npm install -g @opengsd/gsd-atlas@alpha`; building from a clone also works (see [the release channels](release-channels.md)).
- The commands, the MCP tools and the stored index format can change between builds. An index written by an earlier development build is derived data: the build that opens it deletes and recreates it, and the repository reports `not_indexed` until `gsd-atlas build` has run once (see [how to keep the store healthy](../how-to/keep-the-store-healthy.md)).
- No compatibility between builds, no release date and no stable release are promised.

## Supported

### Platforms

Windows is not supported in the alpha. gsd-atlas is built and tested on macOS and Linux. Continuous integration runs no Windows job, because Windows is postponed past the alpha. Windows support is planned after the alpha.

### Node and git

Node 24.16.0 or newer, and `git` on the path. CI runs Node 24.16.0 and 26 on Linux and macOS.

### Languages

The `typescript` module reads `.ts`, `.cts` and `.mts` files. The `javascript` module reads `.js`, `.cjs`, `.mjs` and `.jsx` files. A file that no module claims, such as a `.tsx` file, is not indexed. See [the TypeScript support reference](typescript-support.md#modules-and-files).

### Commands and tools

The command line has `find`, `refs`, `context`, `impact`, `explain`, `history`, `ask`, `tell`, `health`, `build`, `maintain`, `status`, `rate`, `init`, `allow`, `diagnostics`, `bug`, `profile`, `profile confirm`, `rules allow`, `rules lower`, `rules approve`, `rules refresh`, `check`, `git-hook install`, `lang list` and `lang test` ([the CLI reference](cli.md)). The MCP server offers fourteen tools over stdio: `atlas_how`, `atlas_impact`, `atlas_history`, `atlas_check`, `atlas_plan`, `atlas_review`, `atlas_tell`, `code_find`, `code_refs`, `code_context`, `code_impact`, `code_explain`, `atlas_status` and `lang_list` ([the MCP reference](mcp.md)).

### Precise tier

The precise tier asks the TypeScript compiler. It is on by default for the `typescript` module. It uses the project's own TypeScript when that is a 6.x release, or 7.1 or newer, and otherwise the 6.0.3 copy that ships with gsd-atlas, and the answer is then `degraded` with `compiler_fallback`. A project with TypeScript 7.0 is answered by the shipped copy. The memory of the native program of 7.1 is measured on macOS and Linux; on Windows, which is not supported in the alpha, it is not. A file that no usable `tsconfig.json` covers is answered by the grammar tier, and the answer carries `precise_unavailable`. See [the TypeScript support reference](typescript-support.md#compiler-selection).

### Rules and checks

Built-in rules about Node APIs and a repository's own rules judge a change in an agent's hooks, in `check`, at commit and in CI. They block only with a confirmed environment profile, and only what a change adds. Without one, an edit gets advice and nothing is looked at around a shell command. [What gsd-atlas checks](what-atlas-checks.md) lists what each moment covers and what it leaves out.

### Feedback

`gsd-atlas rate`, `gsd-atlas bug` and `gsd-atlas diagnostics` work on this machine and send nothing. See [how to rate an answer, a feature or a session](../how-to/rate-an-answer.md), [how to report a bug](../how-to/report-a-bug.md) and [how to turn diagnostics on and off](../how-to/turn-diagnostics-on-and-off.md).

### Approved commands

A language module can declare a `precise.command`. It runs only after the user approves that exact command for one repository with `gsd-atlas allow`, and only its exit status, signal, time-out flag and duration are reported, never its output. See [the CLI reference](cli.md#gsd-atlas-allow).

## Not available

- **Windows.** Windows is not supported in the alpha; see [Platforms](#platforms).
- **Rule packs.** No rule pack is downloaded or shipped. The rules are the built-in ones, the files under a repository's `okf/` folder and the person's shared rule folder.
- **Two of the Guide's questions.** `atlas_plan` and `atlas_review`, and the same words of `gsd-atlas ask`, answer `not_built`. A decision told with `atlas_tell` is not added to a memory.
- **codegraph, and what needs it.** One back-end of the Code Map exists: the alpha, which reads the Atlas index. Atlas lists no routes, finds no cycles and finds no dead code. These need codegraph, which is work of a later block.
- **A list of users that is known to be complete.** `atlas_impact` compares its lists with a text search and says what that search found. A list without that line can still miss a use, for example in a file that the index does not hold, such as a shell script or a JSON file, through a load from a calculated path, or by a new name that a re-export gave ([the incomplete field](mcp.md#the-incomplete-field)).
- **A mark on old facts in the lookups.** When an indexed file grows too large or no longer parses, `code_find`, `code_refs`, `code_context` and `code_impact` can show the facts of its older content, with no mark. `atlas_impact` marks such a file.
- **History that the answer does not give.** `atlas_history` lists no merge commits, names no author, does not follow a copy of a file and does not say why a change was made. It does not report files that change together.
- **A TypeScript 7.0 resolver.** A 7.0 project is answered by the shipped 6.0.3 compiler.
- **An importer for a module's `precise.command`.** The command is gated by approval and only its exit status, signal, time-out flag and duration are reported.
- **Submission or automatic intake of diagnostics.** A diagnostics report and a bug bundle are files on this machine. Nothing is submitted.
- **An MCP rating tool.** `gsd-atlas rate` is a command that a person runs; the host refuses it from an MCP server.
- **SDK facts beyond Node and TypeScript.** The facts are Node's API data and the `@deprecated` marks of the installed TypeScript library and type packages. No facts for Apple platforms are built, and no built-in module has a `platform` tier.
- **Swift.** No Swift module exists.
- **A host that is always running.** One resident host serves each user, but nothing restarts a host that crashes or is stopped while a session is open, a session without the Atlas MCP server does not keep it running, and no service starts it at login. See [the status section of the CLI reference](cli.md#gsd-atlas-status).
- **Complete enforcement.** Nothing requires an agent to use the atlas tools. An edit goes ahead when a hook that `gsd-atlas init` installs for Claude Code or Codex fails or Atlas is not running. Codex runs a hook only after a person trusts it with `/hooks`. The hooks were tried in a few live Claude Code and Codex sessions on one Mac. A `Stop` that holds a session was seen in automated tests only. `init` installs no hooks for Cursor, and no skills for Cursor. For Claude Agent in Xcode it registers the MCP server only, on request (`--agent xcode-claude`); the place comes from published documentation, and the registration was tried in Xcode on one Mac only, without comparing Xcode's other agent settings. It installs nothing for Codex in Xcode. Hooks on Windows are not supported yet.
- **The dashboard.** `gsd-atlas status` prints local metrics as JSON; no dashboard exists.
- **A record of use by a follower.** A process without the writer lease records no use of a worktree, so the holder can forget a worktree that only that process serves ([worktree states](mcp.md#worktree-states)).
- **A status question that does not wake.** `atlas_status` and `gsd-atlas health` are requests of the worktree they are asked from, so a client that polls them keeps it awake.
- **The reason `git_unreadable` before the first reconcile.** A worktree whose git index is damaged when it is first watched is not watched and its answers carry `stale`, but its state does not have the reason `git_unreadable`.
- **A difference between a prunable worktree and a missing folder.** A worktree that git calls prunable counts as one whose folder is gone.
- **An integrity check in every round.** The store is checked once a day and after a crash; `gsd-atlas maintain check` checks it at once.
- **Resolved references between packages.** References between the packages of a multi-package repository are not claimed.
- **Checks of some uses and files.** A `.tsx` file is not read by the built-in rules, and a method on a value of unknown type is not judged. A [global that browsers have too](what-atlas-checks.md#globals-that-browsers-have-too) is only advised in a file that loads no Node module, also when that file runs in Node. An API that Node dropped without an entry in its list of deprecations gets no finding. [What gsd-atlas checks](what-atlas-checks.md#gaps) lists the other gaps.
- **A signed approval.** An approval of a rule or a profile is a hash and a typed id, not a signature. It does not prove who typed it; the reviewer of the pull request is the safeguard.
- **A way back after a store upgrade.** An upgrade of the session ledger, the SDK catalog or the metrics store is one-way: an older gsd-atlas refuses the upgraded store.

## Privacy

- gsd-atlas opens no network connection when it indexes a repository. It sends no telemetry and no usage data. The resident host listens on 127.0.0.1 for the Claude Code hook.
- For each agent session and worktree that it hears of, gsd-atlas keeps in its session ledger, on this machine, the commit and the number of changed files. When at most 2,000 files have changes, it also keeps the path and a hash of each. Above that number, it keeps only the commit and the number. It sends none of this, and at this time does not remove it ([what changed since a start](mcp.md#what-changed-since-a-start)).
- Once a person has confirmed a profile that names a Node range, gsd-atlas downloads Node's API data from `https://nodejs.org`. The requests carry no name, path, code or setting of the project. `nodejs-api-data` in `providers.disabled` of [the user configuration](cli.md#environment-and-user-configuration) turns the download off.
- A check that runs the project's linter loads the repository's ESLint configuration as code (see [the linter](what-atlas-checks.md#the-linter)).
- Diagnostics are off by default, each data type is approved separately, and a report is a local file. `gsd-atlas bug` writes a bundle on this machine and uploads nothing.
- Permissions come only from the user's own configuration folder, never from a repository. The reasons are in [about how atlas decides what to trust](../explanation/how-atlas-decides-what-to-trust.md).

## Decision records

The decision records under [docs/adr](../adr/README.md) are numbered and Proposed: each one is an open proposal under the Open GSD team's review. A record changes only by a dated amendment section appended to it, or by a new record that supersedes it. The section [Ratification status](../adr/README.md#ratification-status) of that folder says when and how.

The diagnostics record is one of these proposals, and its submission and automatic-intake parts are not built: [the user-controlled diagnostics record](../adr/15-user-controlled-diagnostics.md) and the design document [docs/DIAGNOSTICS.md](../DIAGNOSTICS.md) describe them, and they do not exist in this release.

## Evaluation status

The Open GSD team has retired this evaluation, as the product requirements ([../PRD.md](../PRD.md)) record. It gates nothing, and no workflow or release check runs it. The evaluation was completed before that, and its registered verdict is quoted from [the analysis](../eval/analysis.md):

```text
OVERALL: MVP not met
```

The accuracy criterion was met. The token criterion was not met. The citation criterion was not met.

The atlas arm had the gsd-atlas tools and the gsd-atlas skill, which the model could see and load, and the grep arm had neither. The design was registered in [the pre-registration](../eval/preregistration.md).

The figures were copied from the analysis, which also holds the rules and the other figures:

| Criterion | Atlas arm | Grep arm | Result |
| --- | --- | --- | --- |
| Accuracy | 0.8000 | 0.7511 | met |
| Mean billable tokens per session | 47375.1 | 29393.1 | not met |
| Non-abstain sessions with verifiable citations | 72.7% | 73.7% | not met (threshold 80.0%) |

[The diagnosis](../eval/diagnosis.md) was a separate, descriptive document and did not change the verdict.
