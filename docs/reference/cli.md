# gsd-atlas command-line reference

Requirements: Node 24.16.0 or newer, `git` on the path, macOS or Linux (Windows is not supported in the alpha). Node 24.15.0 truncates `TEXT` values at an embedded NUL in `node:sqlite`, which is why the floor is 24.16.0 (`engines` in `package.json`; the comment in `.github/workflows/ci.yml`).

The package has two bins, declared in `package.json`. In a built clone they are:

| Bin | Path in a built clone | Purpose |
| --- | --- | --- |
| `gsd-atlas` | `dist/bin/gsd-atlas.js` | The command line described on this page. |
| `gsd-atlas-mcp` | `dist/bin/gsd-atlas-mcp.js` | The stdio MCP server, described in the MCP reference (`docs/reference/mcp.md`). |

A command is answered by the resident host: one background process for each user, which also serves the Atlas MCP servers and the hooks of Claude Code and Codex. A command starts it when none runs, and it goes on running after the command has ended; see [how long a host runs](#gsd-atlas-status). It is no system service, and nothing starts it at login. The exceptions are `init`, `allow`, `lang list` and `lang test`, which do their work in the command's own process and start no host. So does `health` when no host can be reached; its answer then carries the `host_unreachable` warning.

## Output contract

- stdout carries exactly one JSON envelope with the values the Host returned, followed by a newline. Control and hidden characters inside it are written as JSON escapes, so the value that a JSON reader gets is unchanged. `--version` and `--help` print text instead, and `git-hook install` prints text, with an envelope only when the request failed. `allow`, `bug`, `diagnostics`, `profile confirm`, `rules allow`, `rules lower`, `rules approve` and `rules refresh` print nothing on stdout when they stop before they ask the Host, or when the person declines a question. `profile` prints a report instead of an envelope unless `--json` is given; with `--json` it prints two envelopes, one per line (see [gsd-atlas profile](#gsd-atlas-profile)). `rules`, `rules refresh` and `check` also print a report unless `--json` is given; with `--json` each prints one envelope. `check --commit-hook` prints no envelope for a run it could not judge, only its warning on stderr (see [gsd-atlas check](#gsd-atlas-check)).
- stderr carries one line per diagnostic whose severity is `error` or `warning`, in the form `gsd-atlas: <severity> <code>: <message>`. A `busy` answer appends ` (retry after <n> ms)`. Each entry of the envelope's `hints` is written as `gsd-atlas: hint: <sentence>`. An `info` diagnostic gets no stderr line, except the `diagnostics_*` notes of `diagnostics`.
- A usage error prints `gsd-atlas: <reason>` and the usage text to stderr and nothing to stdout.
- `init` prints its own envelope, with schema `gsd-atlas.init/1`. Its `data` is always present, even when a host is refused.
- A failure inside the CLI itself prints `gsd-atlas: error internal_error: <message>` to stderr and exits 2.
- The first SIGTERM or SIGINT closes the Host and exits 143 or 130. A second signal exits at once.
- A warning about the user configuration file is written to stderr when the Host is composed (see [User configuration](#environment-and-user-configuration)).

## Exit codes

| Code | Meaning | Diagnostic codes that select it |
| --- | --- | --- |
| 0 | The envelope is `ok`. For `check`, also: no rule break was found (see [the exit codes of `check`](#exit-codes-of-check)). | none |
| 1 | Usage error, invalid arguments, or a `lang test` target that is neither a module folder nor a known module id. | the CLI's own usage errors; `invalid_args`; `module_not_found`; `profile_needs_terminal`; `rules_needs_terminal` |
| 2 | Any other failure. | `not_indexed`, `not_a_repo`, `bad_cursor`, `output_too_large`, `commit_not_found`, `git_failed`, `history_unavailable`, `store_unavailable`, `schema_too_new`, `timeout`, `unknown_worktree`, `ledger_unavailable`, `host_unreachable`, `bad_request`, `not_permitted`, `tenant_closed`, `unavailable`, `internal_error`, `config_refused`, `launch_command_invalid`, `invalid_handle`, `stale_handle`, `answer_not_found`, `no_recent_answer`, `git_hook_failed`, `git_hook_reply_unreadable`, `git_hook_unavailable`, and an envelope with `ok: false` and no code above. `allow`, `bug`, `diagnostics` and `profile confirm` add exit statuses of their own (see their sections). `rules refresh` also exits 2 when its envelope is `ok` and a source failed. |
| 3 | Another process holds the writer lease, or the host is busy. | `lease_held`, `busy`; for `allow` only, `config_invalid` |
| 4 | `check` only: the change breaks a rule. | none: the result of the check decides it |
| 5 | `check` only: rules apply to the change and none of them could be checked. | none: the result of the check decides it |

Precedence when an envelope carries several codes: usage (1), then lease held or busy (3, even when other errors ride along), then any other failure (2), then ok (0). A not-ok envelope without a diagnostic list exits 2.

## Options

Options are parsed strictly: an option that is not in the table for the command is a usage error (`--<name> does not apply to <command>`), and an option value that starts with a dash must be written `--name=value`.

`--version` (`-v`) prints `gsd-atlas <version>` on stdout and exits 0. `--help` (`-h`) prints the usage text on stdout and exits 0.

### Selection

| Option | Value | Commands | Meaning |
| --- | --- | --- | --- |
| `--repo` | directory | `find`, `refs`, `context`, `impact`, `explain`, `history`, `ask`, `health`, `build`, `maintain`, `status`, `rate`, `allow`, `diagnostics`, `bug`, `profile`, `profile confirm`, `rules`, `rules allow`, `rules lower`, `rules approve`, `rules refresh`, `check`, `git-hook install` | The repository or worktree to use. |
| `--cwd` | directory | the same commands | A directory inside the worktree. Used when `--repo` is not given. On the code tools, results nearer to it rank first. `health` accepts `--cwd` and ignores it. |

A relative `--repo` or `--cwd` resolves against the process working directory. When neither is given, the process working directory is used. The directory must exist and be inside a git repository whose `git worktree list` has an entry that contains it (checked after resolving links); otherwise the answer is `not_a_repo`.

### Paging

| Option | Value | Commands | Default and limits |
| --- | --- | --- | --- |
| `--budget` | whole number of estimated tokens | `find`, `refs`, `context`, `impact`, `history`, `ask` | Positive. Default 2000. No response exceeds 8000 whatever is asked. |
| `--limit` | whole number | `find`, `refs`, `context`, `impact`, `history` | Positive. Default 50. A larger value is clamped to 200. |
| `--more` | cursor text | `find`, `refs`, `context`, `impact` | The `more` value of an earlier answer, sent with the same query. At most 1024 characters. |
| `--fresh` | repo-relative path | `find`, `refs`, `context`, `impact` | Repeatable. The paths are indexed before the answer is read; the wait is bounded by 2000 ms. |
| `--cursor` | cursor text | `ask` | The `more` value of an earlier answer about one symbol, or for `ask history` the `cursor` of one list or of a rule. Send it with the same question. |

### Query

| Option | Value | Commands | Meaning |
| --- | --- | --- | --- |
| `--kind` | text | `find`, `refs`, `history` | `find`: only symbols of this kind, for example `function` or `class`. `refs`: only definitions of this kind are followed. For both, the kind `adr` asks about an ADR number instead of a symbol. |
| `--mode` | `exact`, `prefix`, `fuzzy` or `auto` | `find`, `history` | How names match. Default `auto`. `exact` reads the exact tier, `prefix` the exact and prefix tiers, `fuzzy` and `auto` all three when the name has at least 3 characters. `bug` also takes `--mode`, with other values (see [Reports and approvals](#reports-and-approvals)). |
| `--path` | repo-relative file | `refs`, `context`, `impact`, `history`, `ask` | `refs`, `context`, `impact`: the defining file, to tell same-named symbols apart. `history`: read only this file of the commit. `ask`: repeatable, the paths the question is about. |
| `--question` | text | `ask` | The question in words. No back-end reads it yet. |
| `--symbol` | symbol name | `ask` | Repeatable. The symbols asked about; at most 5 are answered. |
| `--depth` | whole number, 0 or more | `impact`, `history` | Hops to follow outward from the symbol. Default 2, at most 5 (a larger value is reduced, with a hint). 0 follows none. |

### History

| Option | Value | Commands | Meaning |
| --- | --- | --- | --- |
| `--at` | revision name or commit id | `history` | Required. A value that is empty or starts with a dash is refused. |
| `--since` | a commit, or `session:<id>` | `ask history` | What changed since that commit, or since that session began. See [`gsd-atlas ask`](#gsd-atlas-ask). `status` has its own `--since`, a time window. |
| `--rule` | the id of a rule, or `environment-profile` | `ask history` | When that rule changed. See [`gsd-atlas ask`](#gsd-atlas-ask). |

### Maintenance, status and init

| Option | Value | Commands | Meaning |
| --- | --- | --- | --- |
| `--full` | none | `maintain` | A full compaction. Applies only to the tasks `compact` and `all`. |
| `--since` | count and unit | `status` | Pattern `[1-9][0-9]{0,3}` followed by `m`, `h` or `d` (for example `30m`, `12h`, `7d`). Default `7d`. |
| `--agent` | `claude`, `cursor`, `codex` or `xcode-claude` | `init` | Repeatable. Default: `claude`, `cursor` and `codex`; `xcode-claude` only when named. |
| `--dry-run` | none | `init` | Report what would happen and write nothing. |
| `--remove` | none | `init` | Take out what `init` put there, and nothing else. |
| `--hook-port` | port from 1024 to 65535 | `init` | Save this port for Claude Code's hooks. A port outside [`host.hookPortRange`](#hook-port-range) is refused. Default: the saved `host.hookPort`, else a free port chosen at random. |
| `--rotate-hook-token` | none | `init` | Replace the token Claude Code's hooks send. |

### Reports and approvals

Accepted by `rate`, `allow`, `diagnostics` and `bug`. The rating names and values are listed under [`gsd-atlas rate`](#gsd-atlas-rate).

| Option | Value | Commands | Meaning |
| --- | --- | --- | --- |
| `--session` | none | `rate` | Rate the session. |
| `--feature` | rating feature | `rate`, `diagnostics preview`, `bug` | `rate`: rate this feature. `diagnostics preview`: what a `--rating` is about, a rating feature, `last` or `session`; needs `--rating`. `bug`: the feature the report is about. |
| `--last` | none | `rate` | Rate the newest answer of the repository. The default when no scope option is given. |
| `--workdir` | directory | `allow` | The working directory of the approved command, relative to the repository. Default `.`. It must exist inside the repository. |
| `--module` | module name | `allow` | Propose the command the named language module declares instead of a command after `--`. |
| `--note` | text | `diagnostics preview` | A note for the report. Must not be empty. |
| `--rating` | `up`, `meh` or `down` | `diagnostics preview`, `bug` | A rating for the report. |
| `--save` | none | `diagnostics preview` | Keep the rendered report on this machine. |
| `--what`, `--expected`, `--steps` | text | `bug` | The reporter's own words. At most 10,000 characters each. |
| `--answer` | answer id | `bug` | The `answer_id` of the answer the bug is about (`a_` and 16 hexadecimal digits). |
| `--include` | comma-separated list | `bug` | The data types to include: `problem`, `versions`, `health`, `recorder`, `failing`. |
| `--mode` | `hashed`, `redacted` or `raw` | `bug` | How names and paths appear. Default `hashed`. |
| `--confirm-raw` | none | `bug` | Confirms `--mode raw` without a terminal. |
| `--clear` | none | `bug` | Empty the repository's flight recorder. Takes no other option than `--repo` and `--cwd`. |

### Environment profile

| Option | Value | Commands | Meaning |
| --- | --- | --- | --- |
| `--json` | none | `profile`, `status`, `rules`, `rules refresh`, `check` | `profile`: print the two envelopes of the Host instead of the report. `status`: leave out the text lines about the resident host and the Code Map. `rules`, `rules refresh`, `check`: print the envelope of the Host instead of the report. |
| `--set` | `<field>=<value>` | `profile confirm` | Repeatable. Confirm this value instead of the proposed one (see [gsd-atlas profile confirm](#gsd-atlas-profile-confirm)). |

### Rules

| Option | Value | Commands | Meaning |
| --- | --- | --- | --- |
| `--reason` | text | `rules allow`, `rules lower` | Why the exception or the lowered rule is needed. Without it the command asks. |
| `--in` | folder or file | `rules allow` | The exception holds only there. Written from the repository's root, with forward slashes and without `..`. Default: the whole repository. |
| `--until` | `YYYY-MM-DD` | `rules allow` | The last day the exception holds. A day that has passed is refused. Default: no last day. |

### Check

| Option | Value | Commands | Meaning |
| --- | --- | --- | --- |
| `--staged` | none | `check` | Judge what is staged against `HEAD`. Not with `--base`. |
| `--base` | commit | `check` | Judge what `HEAD` adds to its merge base with this commit. Not with `--staged`. |
| `--rules-dir` | directory | `check` | For this run, use this folder as the shared rules folder, in place of `rules.sharedDir` of the user configuration. A relative value resolves against the process working directory. A value that is not a folder that can be read is a usage error (exit 1) before any request, with `--commit-hook` too. Nothing is fetched. |
| `--commit-hook` | none | `check` | The exit codes of a git commit hook (see [the exit codes of `check`](#exit-codes-of-check)). Needs `--staged`. |
| `--older` | none | `check` | List the breaks that were in the changed files before the change, not only their number. |

### Module roots

Accepted by `lang list` and `lang test`. Each option replaces its default; a relative value resolves against the process working directory.

| Option | Value | Default |
| --- | --- | --- |
| `--repo-root` | directory | The process working directory. Modules are read from `<repo-root>/.gsd-atlas/languages/<name>/`. |
| `--user-dir` | directory | `GSD_ATLAS_USER_DIR`, else `<home>/.config/gsd-atlas`. Modules are read from `<user-dir>/languages/<name>/`. |
| `--builtin-dir` | directory | The `modules` folder of the package. |
| `--npm-root` | directory | Repeatable. The process working directory. Modules are read from `node_modules/gsd-atlas-lang-<name>` and `node_modules/@opengsd/atlas-lang-<name>` below it. |

When the same module name appears in several places, the highest precedence wins: repo, then user, then npm, then built-in. The others are listed under `shadowed`.

## Commands

Every code command takes the symbol name as its single argument.

### gsd-atlas find

```
gsd-atlas find <name> [--kind <kind>] [--mode exact|prefix|fuzzy|auto] [selection and paging flags]
```

- Options: `--repo`, `--cwd`, `--budget`, `--more`, `--fresh`, `--limit`, `--kind`, `--mode`.
- Result schema: `gsd-atlas.code-find/1`.
- `data.results[]`: `name`, `kind`, `path`, `line`, `col` (both 1-based), `exported` (when known), `confidence`, `citation`.
- `--kind adr` asks where an ADR is: `<name>` is then an ADR number (`ADR-3473`, `adr 3473`, `#3473` or `3473`) and `data` is `{ number, status, citations, results[] }` with the ADR file or files that carry the number (see [ADR citations](mcp.md#adr-citations)).
- Errors: `not_indexed`, `not_a_repo`, `invalid_args`, `bad_cursor`, `output_too_large`.

### gsd-atlas refs

```
gsd-atlas refs <name> [--kind <kind>] [--path <file>] [selection and paging flags]
```

- Options: `--repo`, `--cwd`, `--budget`, `--more`, `--fresh`, `--limit`, `--kind`, `--path`.
- Result schema: `gsd-atlas.code-refs/1`.
- `data.targets[]`: the definitions the references are to (at most 5): `name`, `kind`, `path`, `line`, `handle`.
- `data.results[]`: `target` (a target handle), `path`, `line`, `col`, `kind` (`call`, `new`, `read`, `type`, `heritage` or `member`), `enclosing`, `tier`, `confidence`, `ambiguous`, `candidates`, `citation`.
- A reference matched by name is `INFERRED`, never `EXTRACTED`.
- `--kind adr` lists the code comments that cite an ADR: `<name>` is then an ADR number, `data` is `{ adr: { number, status, files[] }, results[] }` and each result has `path`, `line`, `col`, `detail`, `attachedTo`, `confidence` and `citation` (see [ADR citations](mcp.md#adr-citations)).

### gsd-atlas context

```
gsd-atlas context <name> [--path <file>] [selection and paging flags]
```

- Options: `--repo`, `--cwd`, `--budget`, `--more`, `--fresh`, `--limit`, `--path`.
- Result schema: `gsd-atlas.code-context/1`.
- `data.results[]`: one ordered list for the best-ranked definition. Each item has a `section`: `definition`, `parent`, `child`, `import`, `export` or `reference` (at most 10 references). The other fields depend on the section and always include `name`, `kind`, `path`, `line`, `col`, `confidence`, `citation`.
- `data.alternatives[]`: the other definitions of the name (at most 5).
- `data.file`: present only when the project's compiler configuration says what the defining file compiles to: `{ path, emittedAs[] }`, with `emittedAs` the repository-relative output paths (for example `src/lib.cts` to `out/lib.cjs`). Absent for a file in no TypeScript project, and for a repository with no tsconfig.

### gsd-atlas impact

```
gsd-atlas impact <name> [--path <file>] [--depth <hops>] [selection and paging flags]
```

- Options: `--repo`, `--cwd`, `--budget`, `--more`, `--fresh`, `--limit`, `--path`, `--depth`.
- Result schema: `gsd-atlas.code-impact/1`.
- `data.seeds[]`: the matching definitions: `name`, `kind`, `path`, `line`, `handle`.
- `data.results[]`: `hop`, `via` (`call`, `reference` or `import`), `kind` (`file` for a file), `name`, `path`, `line`, `col`, `confidence` (of this edge), `chain_confidence` (of the whole chain from the seed; `INFERRED` as soon as one edge is), `handle`, `from` (the seed handle), `citation`. Each item is reported once per seed, at the smallest hop that reaches it. A hop keeps at most 200 items per seed.

### gsd-atlas explain

```
gsd-atlas explain <handle | answer id> [--repo <dir>] [--cwd <dir>]
```

- The argument is the `debug` handle of any citation, or the `answer_id` of an earlier answer; an argument shaped like an answer id (`a_` and 16 hexadecimal digits) is sent as `answer_id`, anything else as `handle`.
- Options: `--repo`, `--cwd`. Takes exactly one argument; none or two is a usage error (exit 1). The command prints the envelope of the `code_explain` MCP tool.
- Result schema: `gsd-atlas.code-explain/1`. For a handle, `data.explanation` (the extractor, tier, grammar version, file version, resolution context and cache state, overlay) and `data.tiers` (the precise tier's state and the compiler); for an answer id, `data.answer` and `data.facts[]`. The fields are in [the MCP reference](mcp.md#code_explain).
- It reads what is already stored: it runs no resolver, starts no compiler and writes nothing but the record of its own answer.
- Errors: `invalid_handle`, `stale_handle`, `answer_not_found`, `invalid_args`, `not_indexed`, `not_a_repo`.

### gsd-atlas ask

```
gsd-atlas ask <how|impact|history|check|plan|review> [--question <text>] [--symbol <name>]... [--path <file>]... [--budget <tokens>] [--cursor <cursor>] [--since <commit|session:id>] [--rule <id>] [--repo <dir>] [--cwd <dir>]
```

- Asks the Guide with one intent and prints the envelope of the `atlas_<intent>` MCP tool.
- `ask impact` tells which files and tests a change reaches, as [the answer of atlas_impact](mcp.md#the-answer-of-atlas_impact) describes. No flag gives content that is not written: `pending` is an argument of `atlas_impact` only.
- `ask history` tells when a file or a symbol changed. `--path` and `--symbol` name them. `--cursor` takes the `cursor` of one list of an earlier answer to the same question. It is not [`gsd-atlas history`](#gsd-atlas-history), which reads the code as of a commit. The fields and gaps of each `ask history` answer are in [the answer of atlas_history](mcp.md#the-answer-of-atlas_history).
- `ask history --since <commit>` tells what changed since that commit: the files, the definitions that are new, gone or different in them, and the commits in between. Changes that are not committed are part of it. `ask history --since session:<id>` compares with the start of that session. A session begins, for Atlas, at the first event or question of it that Atlas saw. Atlas keeps that start for 30 days; a later event or question of the same session then notes a new one. `--since session` names the asking session, and the command line has none, so it answers with a gap that says so. `--path` narrows the files and definitions, not the commits. `--symbol` and `--cursor` do not go with `--since`.
- `ask history --rule <id>` tells when a rule changed: the commits of its file, newest first, and the names of the keys that changed in each. Give the id as a verdict gives it, such as `repo/logger`, or `environment-profile` for the profile. `--path`, `--symbol` and `--since` do not go with `--rule`.
- Options: `--repo`, `--cwd`, `--question`, `--symbol`, `--path`, `--budget`, `--cursor`, `--since`, `--rule`. `--repo` names the worktree asked about, and `--cwd` does when `--repo` is not given.
- Takes exactly one intent. An unknown intent, none or two is a usage error (exit 1).
- Result schema: `gsd-atlas.answer/1`. The arguments and the fields of `data` are in [the MCP reference](mcp.md#the-intent-tools).
- Errors: `not_indexed`, `not_a_repo`, `unknown_worktree`, `bad_cursor`, `output_too_large`, `ledger_unavailable`, `host_unreachable`.

### gsd-atlas tell

```
gsd-atlas tell --event <file | ->
```

- Tells the Guide one event and prints the envelope of the `atlas_tell` MCP tool.
- Options: `--event`, required: a file that holds the event as JSON, or `-` to read it from standard input. A relative path is read from the working directory.
- The event's fields are in [the MCP reference](mcp.md#atlas_tell). No more than 1 MiB is read. An unreadable file, text that is not JSON or a value that is not an event is a usage error (exit 1).
- Result schema: `gsd-atlas.verdict/1`.
- Errors: `unknown_worktree`, `ledger_unavailable`, `host_unreachable`.

### gsd-atlas history

```
gsd-atlas history <find|refs|context|impact> <name> --at <revision> [--path <file>] [--kind <kind>] [--mode exact|prefix|fuzzy|auto] [--depth <hops>] [--limit <n>] [--budget <tokens>] [--repo <dir>] [--cwd <dir>]   (the code as of a commit, from git alone; never writes to the index; to ask when code changed, use ask history)
```

- Tools: `find`, `refs`, `context`, `impact`, with the result data of the command of the same name.
- Options: `--repo`, `--cwd`, `--budget`, `--limit`, `--at`, `--path`, `--kind`, `--mode`, `--depth`. `--more` and `--fresh` do not apply.
- Result schema: `gsd-atlas.history/1`.
- History reads git objects only: it never writes to the index and never contacts a remote. It parses the commit's source files into a store in a temporary directory, answers from it and removes it. It needs no index and works in a process that does not hold the writer lease.
- The first hint names the commit (12 characters) and states that the working tree and the index were not consulted.
- At most 2000 source files of a commit are read, in path order; beyond that the answer carries a `history_truncated` warning and `truncated: true`.
- Errors: `invalid_args` (exit 1), `not_a_repo`, `commit_not_found`, `git_failed`, `history_unavailable` (the temporary directory is inside the repository or its index; set `TMPDIR` elsewhere).

### gsd-atlas health

```
gsd-atlas health [--repo <dir>] [--cwd <dir>]   (index status, the atlas_status tool)
```

- Options: `--repo`, `--cwd` (ignored).
- Result schema: `gsd-atlas.atlas-status/1`. The `data` fields are listed in the MCP reference (`docs/reference/mcp.md`), under `atlas_status`.
- `data.health` is `ok` or `degraded`; `data.reasons` lists why (see [Health reasons](#health-reasons)).
- `data.states` says of each worktree whether it is `asleep`, `waking` or `awake`, and why (see [Worktree states](mcp.md#worktree-states)). The command also writes one line for each on stderr, as `<folder>: <state> (<reason>)`.
- `health` is a request of the worktree it is asked from, so it wakes that worktree and keeps it awake.
- A repository with no index answers `not_indexed` with the resident host's part in the envelope's `guide` field, as [`gsd-atlas status`](#gsd-atlas-status) does. `health` prints no text lines for it.

### gsd-atlas build

```
gsd-atlas build [--repo <dir>] [--cwd <dir>]   (index the repository; the only way an index is created)
```

- Options: `--repo`, `--cwd`.
- Result schema: `gsd-atlas.build/1`.
- `data`: `worktree`, `files` (files in the source set), `parsed` (files whose facts were extracted), `linked` (files attached to facts the store already held), `removed` (paths that left the index), `skipped` (count of skipped items), `failed` (count of files that failed), `failedCodes` (failure code to count). `skipped` is still a count; the keys and their types do not change.
- After the index is built, a repository with a precise tier (the TypeScript compiler) gets one more pass before the command returns: the compiler is asked about every reference site of the indexed files, in batches, and the answers are stored, so the first `refs` after a build is answered from the store and not from a cold compiler. The pass has a time bound (25 seconds, `precise.requestTimeoutMs`). A pass that does not finish leaves the build successful, with a `resolver_timeout` note in `diagnostics`; `gsd-atlas maintain resolve` continues it.
- `diagnostics` (the envelope field, not `data`): `[]` for a build that left nothing out. Otherwise it lists the notes of the build, in this order: the index-exclusion notes `index_excluded_by_defaults`, `index_excluded_by_atlasignore` and `atlasignore_unusable` (files left out by the built-in exclusions or by `.atlasignore`, and a `.atlasignore` that was not used; see [the index exclusions reference](index-exclusions.md)), `emit_output_not_indexed` (some files are the emit output of an included source and are not indexed), `citation_comment_too_long` (some files have ADR mentions that are not indexed, a comment over the comment size bound or more than 200 mentions in one file, so citations from them are missing; the count is read from the store, so a build that parses nothing repeats it), then `resolver_timeout` (the compiler pass above did not finish). `atlasignore_unusable` is a `warning` and the others are `info` diagnostics. The text of each is fixed, with a count where there is something to count, and carries no file path and no repository text. They are diagnostics, not degraded codes: a build sets no `degraded`. Any other note the build collects (for example files no language module claims) is counted in `skipped` and goes no further.
- Errors: `not_a_repo`, `lease_held` (exit 3), `store_unavailable`, `schema_too_new`.

### gsd-atlas maintain

```
gsd-atlas maintain [reconcile|resolve|refresh|collect|compact|check|all] [--full] [--repo <dir>] [--cwd <dir>]   (exit 3 when another process holds the writer lease)
```

- Tasks: `reconcile`, `resolve`, `refresh`, `collect`, `compact`, `check`, `all`. The default is `all`, which runs the other six in that order. `--full` is accepted only with `compact` and `all`.
- Options: `--repo`, `--cwd`, `--full`.
- Result schema: `gsd-atlas.maintain/1`. `data.tasks` maps each task that ran to `complete`, `spentMs`, `processed`, and, when present, `note` (`resolve` reports `no precise tier is active` when there is none), `ok` (`check` only) and `precise` (`resolve` only, see below).
- `resolve` asks the precise tier (the TypeScript compiler) about every reference site of the worktree's files in batches of at most 2000, stores the answers and remembers which sites were asked, so it is time-boxed, resumable and idempotent: a second run over an unchanged tree asks nothing (`processed: 0`). `processed` counts the sites asked. `precise` is `{ asked, answered, complete }`, and, when the language module declares a `precise.command`, `command`: `{ ran, ok, exitCode, signal, timedOut, ms, needsApproval }`. A module's command is never started unless you approved exactly that command with `gsd-atlas allow`; only its exit status, signal, time-out flag and duration are reported, never its output. An unapproved command is not started and the answer carries `needs_approval`.
- `resolve` also forgets a compiler memory stop, so a project that ran out of memory is tried again once.
- Every task needs the writer lease; without it the answer is `lease_held` (exit 3). `resolve` is the exception while no precise tier is active. `reconcile`, `refresh` and an active `resolve` also need the worktree to have been built.
- Errors: `not_indexed`, `not_a_repo`, `lease_held`, `store_unavailable`, `schema_too_new`.

### gsd-atlas status

```
gsd-atlas status [--since <count>m|h|d] [--repo <dir>] [--cwd <dir>] [--json]   (local metrics panels; token figures are estimates)
```

- Options: `--repo`, `--cwd`, `--since`, `--json`.
- Result schema: `gsd-atlas.status/1`.
- `data.range`: `since` and `until` in milliseconds since the epoch.
- `data.report`: `answers` (`total`, `ok`, `byTool`, `truncated`, `latency`), `degraded` (code to count), `freshness`, `indexHealth` (`files`, `errorFiles`, `staleFiles`, `sizeBytes`, `at`), `tokens` (`estimatedTotal`, `byTool`, `label`). Hour and day buckets that overlap the window are included whole. Histograms give `count`, `p50UpperBoundMs`, `p95UpperBoundMs`, `overflow` and per-bucket counts; the percentiles are bucket upper bounds. Token figures are estimates (characters divided by four) and are labelled `estimate`. `rules` holds the `verdicts`, `findings` and `unchecked` of [`data.guide.counts`](#gsd-atlas-status), with `shadow` (`agreed`, `disagreed`) and `grilling` (`lookup`, `question`), which nothing records yet.
- `data.tenant`: `storeId`, `location` (`dir`, `kind`), `leader`, `store`, `indexer`, `governor`, `metrics`, `startup`, `idle`. `startup` is `pending`, `ready`, `failed` or `none`. It is `failed` when watching the worktrees could not start: `startError` then holds the code, and the answers of `code_*` and `atlas_status` carry `stale` until a build of their worktree succeeds or the host is started again. `indexer.unwatched` lists the worktrees that the indexer was to watch and does not, each as `worktree` (the root) and `code`: `gone` when it was gone or not to be watched, else the code of the error that reading it failed with, such as `git_failed`. Their answers carry `stale` too. Each is tried again when git's list of worktrees changes and about every 10 minutes, and is watched once that succeeds. Such a worktree does not make `startup` `failed`, even when none can be read. One that was removed or pruned leaves the list when git's list changes; a worktree added at its path later is indexed when a question first names it. `indexer.unreadable` lists the covered worktrees that git could not read at their last reconcile, each as `worktree` and `code` (`git_index_unreadable` or `git_unavailable`); in `atlas_status` their state has the reason `git_unreadable`. `indexer.nestedDropped` counts the file changes that were left out because they lie in a worktree nested below the one they were reported for; no git process is started for them.
- `data.code_map`: the back-ends of the Code Map and the routing table, for the worktree asked about. The members are those of [`code_map` of `atlas_status`](mcp.md#code-map). `status` starts no index, compiler or back-end for it, and wakes no worktree: a sleeping worktree is shown as it was when it fell asleep, with `as_of: "last_request"`.
- `data.guide`: what the resident host says about the profile and about itself. It is absent where no resident host answers, as on Windows, which is not supported yet.
  - `profile` (`unconfirmed`, `confirmed` or `changed`), `advising_only` (true until a person confirms the profile) and `difference` (when `changed`, one `{ field, confirmed, proposed }` per field a new confirmation would change). The profile is `changed` only when a value of the profile differs: an edit to a file it is read from that changes no value, such as a new `description` in `package.json`, leaves it `confirmed`. `field` can also be `typescript_declared` or `types_node_declared`, the ranges `package.json` declares for `typescript` and `@types/node`.
  - `pending`: present while the profile file in the worktree waits for a person and the committed profile applies. It is `no_concept` (the file is gone), `unreadable` (it does not read as a profile), `no_current_human_verification` (no person's confirmation is recorded in it) or `edited_after_confirmation`.
  - `rules`: the rules of the repository. It is present when `profile` is `confirmed` or `changed`. When it is `unconfirmed`, it is present only if a rule file cannot be read, and then `enforced` and `advice` are 0, `facts` is absent and every list but `unreadable` is empty. Paths and ids are repository text with control characters taken out.
    - `enforced`: how many rules can block, the built-in ones included. `advice`: how many only advise.
    - `facts`: where Node's data for the rules stands. `state` is `ready` (the data the profile's Node range needs is here), `building` (it is being downloaded), `missing` (it is not here and no download runs) or `off` (`providers.disabled` holds `nodejs-api-data`). `read_at` is the time the oldest document the range needs was read, or `null` when one is lacking. `failed` holds one `{ source, reason }` for each thing the host's last download could not get.
    - `unreadable`: one `{ path, problem }` for each rule file that cannot be read. A file of the shared folder has its full path.
    - `pending`: the files with a change that waits for approval, while the committed version applies.
    - `drafts`: the proposals that wait for a person.
    - `review`: the ids of the exceptions whose recorded fact changed. They hold until a person decides. The host lists those that its own checks have found, so after a restart the list is empty until a change is checked.
    - `ended`: the ids of the exceptions whose last day has passed.
    - `sources_failed`: one `{ source, reason }` for each source of rules or of facts that failed, those of `facts.failed` among them.
  - `surfaces`: `claude_code` and `codex`, each `{ last_seen }`: the time a hook call of that agent host was last noted, in any repository, or `null` when none ever was. A time is noted at most once a minute. The member is absent where the host has no session ledger it can read. `null` does not say why: the hooks may not be installed, may not have run yet or, in Codex, may not be trusted.
  - `counts`: what the rules did in the repository in the window of `--since`. It holds `recording`, `reason` (why nothing is recorded: `disabled`, `no_state_folder`, `closed`, `open_failed` or `queue_full`), `verdicts`, `findings` and `unchecked`. The member is absent where the host keeps no state.
    - `verdicts`: the number of verdicts by moment, then by kind (`proceed`, `redirect`, `escalate`). The moments are `before_edit` (an edit judged before it is made), `after_command` (the check after a shell command), `stop`, `commit` (the commit hook, run by a person), `ci` (a check against a base, run by a person) and `asked` (any other check). `after_command` and `stop` count only events under a confirmed profile, or from a time when the committed profile could not be read.
    - `findings`: by rule family, then by outcome. The families are `api_availability`, `experimental_api`, `deprecated_api`, `required_reason_api`, `protected_files`, `unreviewed_approval`, `authored` (any rule of the repository) and `shared` (any rule of the shared folder). No id or title of a hand-written rule is recorded.
    - The outcomes are `followed_first_time` (an edit passed the family's rules with no redirect before it), `followed_after_redirect` (an edit passed them after a redirect), `reached_commit` (a break found at commit), `advice_committed_unchanged` (a commit went ahead with advice), `person_allowed` (a person allowed a use) and `rule_lowered` (a person lowered a rule).
    - `unchecked`: the number of times a rule could not be checked, by reason code. The check after a shell command and at Stop count the rules for the files they looked at; one that did not finish adds none.
    - An event that is delivered again, and a commit check of the same base and files, is counted once. A break that was corrected with a shell command is not counted as followed. The counts are kept on this machine, in `guide/metrics/<store id>.db` below the state folder, and `status` creates no such file.
  - `host`: `transport`, `pid`, `started_at` and `previous`: `null` when no host before it is known, else its `started_at` and `exit`, which is `{ at, reason }` (`idle`, `signal` or `drain`) or `none_recorded` when it ended without saying so.
  - `hook_port`: `listening`, `in_use` or `off`.
  - `hook_port_hint`: present only while the host's port lies outside [`host.hookPortRange`](#hook-port-range): `hook_port_outside_range: The hook port is outside host.hookPortRange. Run gsd-atlas init to choose a port inside it.` It adds no health reason.
  - `hook_refusals`: the calls to the hook port that this host refused since it started: `token_rejected` (no token, or not the current one), `token_unreadable` (the token file held no token), `malformed` (the call was not an edit it could read) and `last_at`, the time of the last one or `null`. Claude Code goes on with an edit whose hook call was refused, so that edit was not checked. A call refused for its token is answered with a status that is not 2xx, which Claude Code counts as a failed hook and reports to the person with a `hook failed` notice ([hooks](https://code.claude.com/docs/en/hooks)). A `malformed` call is answered with an empty success, so no notice is shown. The session context does not name refused calls; these counts do. Only counts are kept, never what a call sent.
  - `outages`: `count`, `last_reason`, `last_at` and `since`, the start of the latest window with no host. `count` is the number this host has told a session about, and starts again at 0 with each host. An outage counts as told once the answer that names it has been sent to the client. When the client has gone before that, for example a `SessionStart` hook whose 3 seconds were over, the outage goes on waiting and the next session start is told. The other three describe the last outage told, which is kept in `last-outage.json` in the host directory and so outlives a restart. `pending` holds the same four keys for the outages no session has been told of yet: they wait in the outage log, and `status` reads them there without taking them. A host that ends between sending an answer and noting it leaves its outages waiting, so a session can be told of them again.
- Without `--json`, stderr also carries lines for these, in this order: the profile, the rules, the rule counts, the host, `hook_port_hint` when present, each agent host, refused hook calls when there were any, the outages and, last, `outages no session has been told of yet: ...` when some wait. The outages line of a host that has told none names the last one an earlier host told. Then come at most 8 lines of the Code Map, each starting `code map:`: one for each back-end of `data.code_map`, then which questions Atlas asks of it. When there is more to say, the last line tells how many lines were left out. stdout is the same envelope either way.
  - The profile line ends `; a change to it waits for a person (<pending>), and the committed one applies` when `pending` is present.
  - The rule lines give `<n> enforced, <m> advice only` and the state of Node's facts, then name each unreadable file and each list that has entries.
  - The count lines are `rule verdicts: ...` by moment, `rules followed: <n> at once, <n> after a redirect; breaks that reached a commit: <n>`, `a person overruled a rule: <n> (uses allowed <n>, rules lowered <n>)`, `advice committed unchanged: <n>` and `rules not checked: ...` by reason. With nothing counted there is one line, `rule counts: none yet`. Where nothing is recorded, a line reads `rule counts: not recording (<reason>)`.
  - The agent hosts are one line each, `Claude Code: last seen <time>` and `Codex: last seen <time>`. Where `last_seen` is `null` they read `Claude Code: not seen yet` and `Codex: not seen yet; it runs a new hook only after it is trusted with /hooks`.
- When hook calls were refused, run [`gsd-atlas init`](#gsd-atlas-init). It writes the current token into Claude Code's settings, which hold an old one after the cache folder was cleared or a damaged token file was replaced. The counts stay until the host ends, so compare `last_at` with the time you ran it.
- A repository with no index answers `not_indexed` and exits 2. It is an error answer, so `data` is `null`, and the object described under `data.guide` is in the envelope's optional `guide` field instead. The same text lines follow the reason on stderr, and a `hook_port_in_use` warning is added when another program holds the hook port. Asking creates no index and writes nothing to the repository.
- Claude Code's `PreToolUse` hook is an `http` hook: while no host runs, it fails open and Atlas logs nothing. Claude Code counts a failed connection, like any answer that is not 2xx, as a failed hook: it goes on with the edit and shows a `hook failed` notice in the terminal ([hooks](https://code.claude.com/docs/en/hooks); seen on 2026-12-23 with Claude Code 2.1.357 and a stopped host). The notice is for the person: in that check the agent did not mention it when asked to edit. Atlas tells the agent at the next session start or compaction. For that, the next host reads the record its predecessor left and adds an outage: `host_died` when no exit was recorded, `host_stopped` when the predecessor stopped by itself (idle, or a signal) after answering a session. A drain (an upgrade, or `init` after a port change) adds none. The hooks send nothing when a session ends, so an idle stop is reported even if the session was already closed.
  - A host that hangs is another case: the `PreToolUse` call reaches it, Claude Code gives the call up after its time bound, and the edit goes ahead. When that host runs again, it sees that the connection was closed before its answer was sent and adds one `timeout` outage for each such call. If the hung host is killed instead, the next host reports `host_died`.
  - Not every unanswered call is recorded as such. Atlas shows no outage until a host runs, and while a host still hangs, `status` itself answers `host_unreachable`. Before it answers, the host reads what has already reached it, so a call given up while the host was stopped or blocked is recorded. A caller that goes in the instant before the answer, or before it has read the answer, can record nothing, and neither does a host that is shutting down at that moment. Nor does a host that gets stuck for more than 5 seconds after it has accepted a connection and before it has read the call on it. An edit that the person cancels during the call can be recorded as a timeout. The time recorded is when the host noticed, not when the call was given up.
- The next host starts with the next command or `SessionStart` hook. `status` shows a waiting outage as soon as a host answers, and it starts that host itself. Asking takes nothing: the next session context still says so. Until a session has been told, the outage is counted in `outages.pending` and not in `outages.count`, and `status` shows `previous.exit` as `none_recorded` for a host that died. After a restart, `status` still shows the last outage told, with `count` 0.
- How long a host runs: it ends after 30 minutes with no request and no connected Atlas MCP server. Each running `gsd-atlas-mcp` keeps it, including one on which no tool has been called, and stops keeping it when it ends, however it ends. An MCP server starts no host for this: it joins the one that serves, within 30 seconds of that host starting. A host also ends after a change of the [configuration file](#environment-and-user-configuration), without waiting for the 30 minutes, once no `gsd-atlas-mcp` keeps it; `previous.exit` shows that end as `idle`.

### gsd-atlas rate

```
gsd-atlas rate up|meh|down [--session | --feature <name> | --last] [--repo <dir>] [--cwd <dir>]
```

- Takes exactly one value. The values are `up`, `meh` and `down`. A rating carries no text.
- Options: one scope (`--session`, `--feature`, `--last`), `--repo`, `--cwd`. Giving more than one scope is a usage error (`choose one scope: --session, --feature <name> or --last`). With no scope option the newest answer of the repository is rated, as with `--last`.
- Rating features, the values `--feature` accepts: `code_find`, `code_refs`, `code_context`, `code_impact`, `atlas_status`, `lang_list`, `code_explain`, `skill`, `build` and `init`. Any other name is a usage error.
- Result schema: `gsd-atlas.rate/1`. `data`: `recorded` (`true`), `scope` (`answer`, `feature` or `session`), `value`, and one of `answer_id`, `feature` or `session_id`, according to the scope.
- stderr confirms with `gsd-atlas: recorded "<value>" for the last answer`, `for feature "<name>"` or `for the session`.
- It writes one row to the table `ratings` of `metrics.db`, in the store folder of the repository: the time, the scope, the value and the answer id, feature name or session id. It writes no text and sends nothing.
- A rating is made by a person at the command line. There is no MCP tool for it, and the Host refuses a `rate` request that comes from an MCP server with `rate_forbidden`.
- Errors: `no_recent_answer` (the repository has no recorded answer to rate; exit 2), `not_a_repo`.

<!-- verified-by: cli: gsd-atlas rate up --last -->
```json
{"schema":"gsd-atlas.rate/1","ok":true,"data":{"recorded":true,"scope":"answer","value":"up","answer_id":"a_e6bb500053f5737c"},"diagnostics":[]}
```

### gsd-atlas init

```
gsd-atlas init [--agent claude|cursor|codex|xcode-claude] [--dry-run] [--remove] [--hook-port <n>] [--rotate-hook-token]
```

- Options: `--agent`, `--dry-run`, `--remove`, `--hook-port`, `--rotate-hook-token`. Takes no arguments. `--remove` takes neither `--hook-port` nor `--rotate-hook-token`.
- Result schema: `gsd-atlas.init/1`. `data`: `dryRun`, `hosts[]` and `files[]`. `hosts[]` has one entry per selected agent for its MCP entry, each with `agent`, `file`, `action` and, when there is one, `reason`. `files[]` has one entry for each other file that `init` handles (Claude Code's hooks, hook port and skills, and Codex's hooks and skills), with `agent`, `file`, `action`, `change` (what the action does) and, when there is one, `reason`.
- Actions: `created`, `updated`, `unchanged`, `removed`, `skipped`, `refused`.
- It edits user-scope files under the home directory, and Codex's `config.toml` and `hooks.json` in the folder `CODEX_HOME` names when that is set. It starts no program. The command it registers is an absolute path of the Node executable that runs `init`, with the absolute path of the `gsd-atlas-mcp` file as its argument, under the entry name `gsd-atlas`. The only argument is that file: the entry never carries `--allow-build`. [Which Node path](#the-registered-node-path) is registered is described below. The host files in the table below hold the MCP entry. [Claude Code](#hooks-for-claude-code) and [Codex](#hooks-for-codex) also get hooks, and both get [skills](#skills-for-claude-code-and-codex).
- The first time it changes an existing file it saves the original beside it as `<file>.gsd-atlas-backup`. A write replaces the file atomically and keeps its byte-order mark, line endings and permission bits.

| Agent | File | Detected when | `init` creates the file | Entry |
| --- | --- | --- | --- | --- |
| `claude` | `~/.claude.json` | the file or the `~/.claude` folder exists | no | `mcpServers["gsd-atlas"]` with `type`, `command`, `args` |
| `cursor` | `~/.cursor/mcp.json` | the file or the `~/.cursor` folder exists | yes | `mcpServers["gsd-atlas"]` with `type`, `command`, `args` |
| `codex` | `config.toml` in `$CODEX_HOME`, else in `~/.codex` | the file or that folder exists | yes | table `[mcp_servers.gsd-atlas]` with `command` and `args` |
| `xcode-claude` | `~/Library/Developer/Xcode/CodingAssistant/ClaudeAgentConfig/.claude.json` | the `ClaudeAgentConfig` folder exists | yes | `mcpServers["gsd-atlas"]` with `type`, `command`, `args` |

Skipped reasons: `not_detected` (neither the file nor the folder exists); `config_not_found` (only the folder exists and the host creates its own file; a manual command is printed on stderr); `not_registered` (with `--remove`, there is no file to take the entry out of).

Refusal reasons (action `refused`, diagnostic `config_refused`, exit 2, file left untouched):

- the path exists but is not a regular file;
- the file could not be read or written (the message carries the operating system's reason);
- the file contains a NUL byte, or is not valid UTF-8;
- the file is not valid JSON, its top-level value is not an object, or `mcpServers` is not an object;
- a Codex table that cannot be edited safely as text (the message names the line and says to edit it by hand);
- `config_in_use`: the operating system refused to replace the file, because another process holds it open or its folder is not writable; nothing was changed;
- `config_changed_during_init`: the file changed while `init` was running; nothing was written;
- `settings_in_repository`: the Codex `config.toml` is, itself or through a symbolic link, in the `.codex` folder of a git repository.

`launch_command_invalid` (exit 2, no hosts listed) is reported when the Node executable or the server entry is not an absolute path.

#### The registered Node path

Some installations keep each Node version in a folder named after it, so the path of the running Node stops working at the next upgrade. When that is so, `init` looks through `PATH`, in order, for a folder whose `node` is the same file as the running Node and whose path does not name the version, such as Homebrew's `bin` folder. It registers the first one. The command hooks run the same path.

It passes over a relative or empty `PATH` entry, a folder that `fnm` made for one shell, and anything that lies in, or leads through, a temporary folder, a `node_modules` folder or a git repository, in whatever letter case `PATH` spells it. A repository here is any folder that holds `.git`, wherever `init` runs, and everything below that folder. The one exception is `/opt/homebrew` on macOS, Homebrew's own folder, which is a repository itself. Homebrew in a folder you chose, a version manager that is installed as a clone, and everything below a home folder that you keep in git are therefore passed over. What is registered runs with your rights at every session start, so it also passes over anything that lies in, or leads through, a folder that belongs to another account (root's are fine) or that everybody can write to, and it checks every folder above that one too. A folder its group can write to is taken, because Homebrew's `bin` is one. When no entry is left, it registers the path of the running Node as Node reports it. Windows is not supported yet, and `init` there registers that path without looking at `PATH`.

An entry holds two paths, the Node path and the path of the `gsd-atlas-mcp` file (in the command hooks, of `gsd-atlas`), and both have to outlast an upgrade. The second is where the gsd-atlas package is installed. It does not last with a version manager that keeps global packages in a folder for each Node version, for a package that `npx` ran from its cache, or for a clone that was moved. There, run `init` again after the upgrade or the move; with such a version manager, install gsd-atlas for the new Node first. To have an entry from an earlier `init` use the new path, run `init` again, and `init --agent xcode-claude` for Xcode.

#### Claude Agent in Xcode

`xcode-claude` registers the MCP server with Claude Agent in Xcode, which keeps a configuration of its own, separate from Claude Code's. The place comes from published documentation: GitHub's [installation guide](https://github.com/github/github-mcp-server/blob/main/docs/installation-guides/install-claude.md#xcode-claude-agent) gives the file and the `mcpServers` key; Apple's page [Extending and customizing agents](https://developer.apple.com/documentation/xcode/extending-and-customizing-agents) names the folder only (both read 2026-12-22). The MCP registration was tried in a real Xcode on 2026-12-23, on one Mac: Claude Agent listed the Atlas tools after a restart, and `--remove` took the entry out. Whether Xcode's other agent settings stayed the same was not compared.

- It is not part of the default set. `init` and `init --remove` without `--agent` write nothing under `~/Library/Developer/Xcode`. Ask for it with `init --agent xcode-claude`, and take it out with `init --agent xcode-claude --remove`.
- A run without `--agent` reads the file where the folder exists, and says on stderr how to ask for Xcode, that the entry there is out of date, or, with `--remove`, that the entry is still there.
- Without the `ClaudeAgentConfig` folder it reports `not_detected` and writes nothing.
- Restart Xcode after a change. Xcode runs agents with a short `PATH`; the entry holds the absolute paths of Node and of the `gsd-atlas-mcp` file.
- Only the MCP server is registered. No skills and no hooks are installed for Xcode, and Codex in Xcode is not supported: where those belong is not confirmed.

#### Hooks for Claude Code

Where the `~/.claude` folder exists and `claude` is selected, `init` adds seven entries to `~/.claude/settings.json` and keeps every other entry, including other tools' hooks:

| Event | Matcher | Type | What it calls | Timeout |
| --- | --- | --- | --- | --- |
| `PreToolUse` | `Write\|Edit\|MultiEdit\|Bash` | `http` | `http://127.0.0.1:<port>/hooks/claude-code/pre-tool-use` on the resident host | 2 s |
| `PreToolUse` | `mcp__.*__Xcode(Write\|Update\|MV\|RM)`, the write tools of Xcode's MCP server | `http` | the same address | 2 s |
| `PostToolUse` | `Bash` | `http` | `.../hooks/claude-code/post-tool-use` | 5 s |
| `PostToolUseFailure` | `Bash` | `http` | `.../hooks/claude-code/post-tool-use-failure` | 5 s |
| `Stop` | none | `http` | `.../hooks/claude-code/stop` | 5 s |
| `SessionStart` | none | `command` | `gsd-atlas hook session-start`, by absolute path | 5 s |
| `PreCompact` | none | `command` | `gsd-atlas hook pre-compact`, by absolute path | 5 s |

A shell command is never refused before it runs. The calls after it report the rule breaks it wrote, and `Stop` holds a session once while a break the session made is still open. Both happen only under a confirmed environment profile, or while git cannot read the committed one; see [When a change is checked](what-atlas-checks.md#when-a-change-is-checked).

No entry sets `onFailure`, so a hook that fails or gets no answer does not stop an edit, a command or the end of a session. A second run changes nothing. Run `init` again when gsd-atlas has moved, or when the [registered Node path](#the-registered-node-path) no longer leads to a supported Node.

A session that has Atlas's hooks and no Atlas MCP server does not keep the resident host running. After 30 minutes without a request, and with no other Atlas MCP server connected, the host ends, and that session's edits are not checked until something starts a host again: the next session start or compaction, a `gsd-atlas` command, or a tool call of an Atlas MCP server. `status` and the next session then report `host_stopped`.

- **Token.** Each `http` entry holds a token that reaches only the hook routes: it gives no access to the index or to commands. Because the token is written into `settings.json`, `init` takes the group's and other users' permissions off that file and keeps no backup of a copy that holds Atlas's hooks. Do not publish or sync the file without removing the token. `--rotate-hook-token` replaces it; a running host accepts the new one and refuses the old one at once. When the settings are then refused, the file keeps the old token and its hooks are rejected until `init` is run again, and the refusal says so. Where `settings.json` itself is inside a git repository, such as a home folder or `~/.claude` kept in git, `init` warns on stderr that the token may be committed.
- **Port.** Each user gets a port of their own, saved as `host.hookPort` in the [configuration file](#environment-and-user-configuration). A new port is chosen at random from 20000 to 32767, or from your [port range](#hook-port-range) when you set one. A random port is harder to guess, not secret: while the host runs, another account on the same computer can find the port, and once the host stops it can listen there, receive the token and the proposed edits, and answer as Atlas. Such an answer can deny an edit, give the agent text to read, and may approve an edit without the usual prompt. This risk is accepted for the alpha; take it into account on a computer you share.
- **A changed port.** The host reads the port when it starts, so `init` asks a running host to stop after it changes the port. `init` starts no host for this. Until a session starts, a compaction or a `gsd-atlas` command starts one again, edits are not checked.
- **Same environment.** The terminal that runs `init` and Claude Code must agree on `GSD_ATLAS_USER_DIR` and `XDG_CACHE_HOME`, or the hooks find another configuration or another token.
- **Windows is not supported.** The resident host has no transport on Windows yet, so `init` there installs the skills and no hooks, and reports `settings.json` as `skipped` with `unsupported_platform`.

`init` checks these files before it writes anything of Claude Code. When one is refused, nothing of Claude Code is changed, its host entry reports `skipped` with `another_claude_file_refused`, and the run exits 2. After `hook_port_outside_range`, the run changes no other host either:

- `settings.json` that is not valid JSON, or whose `hooks` or one of the six events above has another shape;
- `settings_in_repository`: a symbolic link leads `settings.json` into a git repository, where the token could be committed;
- a `config.json` that Atlas cannot read, or a `GSD_ATLAS_USER_DIR` that is not an absolute path;
- `hook_port_outside_range`: the port given with `--hook-port` is outside `host.hookPortRange`;
- `no_free_hook_port`: no free port was found. Without a range, give one with `--hook-port`. With a range, the message names it: free one of its ports, or change the range;
- `hook.token` in the host folder that does not hold a token.

##### Hook port range

`host.hookPortRange` in the [configuration file](#environment-and-user-configuration) limits the hook port, for a firewall or a policy that allows some ports only:

<!-- verified-by: test: src/host/config.test.ts -->
```json
{ "host": { "hookPortRange": { "from": 40000, "to": 40010 } } }
```

Both ends are included. Each is a whole number from 1024 to 65535, and `to` is not below `from`. A range of one port is allowed. Only the user configuration file sets the range, never a file of a repository. Without the key, any port is allowed.

| Port | What `init` does when a range is set |
| --- | --- |
| Given with `--hook-port`, inside the range | Saves it. `init` does not test whether it is free. |
| Given with `--hook-port`, outside the range | Refuses with `hook_port_outside_range`. Nothing is written for any host, and the run exits 2. |
| Saved as `host.hookPort`, inside the range | Keeps it. |
| Saved as `host.hookPort`, outside the range | Chooses a new one inside the range, saves it, writes it into the hooks and asks a running host to stop. |
| None saved | Chooses one inside the range. Every port of the range is tried once, in a random order, until a free one is found. When none is free, `init` refuses with `no_free_hook_port`. |

With `--dry-run`, the `change` of the configuration file names the range.

A range set while a saved port lies outside it does not move the port. The resident host goes on listening on the saved port, and [`status`](#gsd-atlas-status) says to run `init` (`hook_port_hint`). When no port is saved and 46375 lies outside the range, the host opens no hook port: `hook_port` is `off`.

A release of Atlas without this key, `0.1.0-alpha.1` and earlier, ignores the whole configuration file that has it. It then applies its [defaults](#environment-and-user-configuration), so it does not use your saved port.

#### Hooks for Codex

Where the Codex folder exists and `codex` is selected, `init` adds five entries to `hooks.json` in that folder and keeps every other entry and key. The folder is the one `CODEX_HOME` names, else `~/.codex`. An empty `CODEX_HOME` counts as unset. Nothing is written to a repository.

| Event | Matcher | Command, run with the [registered Node path](#the-registered-node-path) and the `gsd-atlas` file by absolute path | Timeout |
| --- | --- | --- | --- |
| `PreToolUse` | `apply_patch\|Edit\|Write\|Bash` | `gsd-atlas hook codex pre-tool-use` | 5 s |
| `PostToolUse` | `Bash` | `gsd-atlas hook codex post-tool-use` | 10 s |
| `Stop` | none | `gsd-atlas hook codex stop` | 10 s |
| `SessionStart` | none | `gsd-atlas hook codex session-start` | 10 s |
| `PreCompact` | none | `gsd-atlas hook codex pre-compact` | 10 s |

Every entry is a `command` hook. None holds a token or a port. What each command answers is under [gsd-atlas hook](#gsd-atlas-hook).

- **Trust.** Codex runs none of these entries before a person trusts them with `/hooks` in Codex. It records trust for the exact entry, so a changed entry, for example after gsd-atlas has moved, waits to be trusted again ([Codex hooks](https://learn.chatgpt.com/docs/hooks), read 2026-12-23). `init` writes no trust record. After an install that is not a dry run it prints `gsd-atlas: init codex: open Codex, run /hooks and trust the Atlas entries; they do nothing before that`. [`status`](#gsd-atlas-status) shows whether a Codex hook call was ever seen.
- **Hooks in `config.toml`.** When `config.toml` in the same folder declares hooks of its own, `init` also prints that Codex applies both those and `hooks.json`. The trust records under `[hooks.state]` are not hooks.
- **`CODEX_HOME` moves the hooks and the MCP entry.** Both go by that folder; Codex's [skills](#skills-for-claude-code-and-codex) stay where they are. `--remove` goes by the same folder, so with `CODEX_HOME` set it leaves `~/.codex` as it is. `0.1.0-alpha.0` wrote the MCP entry to `~/.codex/config.toml` also with `CODEX_HOME` set. To take out such an entry, delete the table `[mcp_servers.gsd-atlas]` from that file.
- **Dry run.** `--dry-run` prints on stderr the text `hooks.json` would hold, when it would change.
- **Removing.** `--remove` takes out every entry whose command runs `hook codex <event>` of a `gsd-atlas` file, whatever path it was installed from. Everything else in the file stays. A file that holds nothing else is deleted, unless it existed before `init` first changed it (its `hooks.json.gsd-atlas-backup` says so) or is a symbolic link.
- **No folder.** Without the folder no hooks are written. When `CODEX_HOME` names it, stderr says so.
- **Windows is not supported.** `init` there writes no hooks and reports `hooks.json` as `skipped` with `unsupported_platform`.

`init` checks `hooks.json` before it writes anything of Codex. When it is refused, nothing of Codex is changed, its host entry reports `skipped` with `another_codex_file_refused`, and the run exits 2:

- a `CODEX_HOME` that is not an absolute path;
- `hooks.json` that is not a regular file, cannot be read, contains a NUL byte or is not valid UTF-8;
- `hooks.json` that is not a JSON object, or whose `hooks` or one of the five events above has another shape;
- `hooks_in_repository`: `hooks.json` is, itself or through a symbolic link, in the `.codex` folder of a git repository. The person's own `~/.codex` is not one, also when the home folder is a repository.

#### Skills for Claude Code and Codex

`init` copies the package's two skills, `gsd-atlas` and `gsd-atlas-module-author`, into each host's user skill folder. It replaces only those two folders, and leaves one that is a symbolic link as it is.

| Agent | Skill folder | Copied when |
| --- | --- | --- |
| `claude` | `~/.claude/skills/` | `claude` is selected and the `~/.claude` folder exists |
| `codex` | `~/.agents/skills/` | `codex` is selected and Codex is detected |

`~/.agents/skills` is the user skill folder that OpenAI's [Codex documentation](https://developers.openai.com/codex/skills) names (read 2026-12-22). Other agents that read that folder see the two skills too. A refusal of a host's own file stops that host's hooks and skills too.

#### Removing

`init --remove` takes the `gsd-atlas` entry out of each selected host's file (in a Codex file, the table and its sub-tables), takes Atlas's hook entries out of `~/.claude/settings.json` and out of Codex's [`hooks.json`](#hooks-for-codex), deletes the two skill folders of each selected host and takes `host.hookPort` out of the configuration file, so a later install chooses a new port. `host.hookPortRange` stays. A running host is asked to stop. Every other entry stays. It can be combined with `--agent` and `--dry-run`.

After a registration that is not a dry run and has no refusal, `init` prints `gsd-atlas: to index <repo>, run `gsd-atlas build` inside it` on stderr when a git repository is found above the working directory and has no index.

### gsd-atlas hook

The command an agent's hook runs, not one to type. `hook session-start` answers Claude Code's SessionStart hook and `hook pre-compact` its PreCompact hook. `hook codex <event>` answers [Codex's hooks](#hooks-for-codex), where `<event>` is `pre-tool-use`, `post-tool-use`, `stop`, `session-start` or `pre-compact`. None takes an option. `init` registers them.

- It reads the hook payload as JSON on standard input, starts the resident host when none serves, and waits at most 3 seconds. A payload of a Claude Code hook may be 1 MiB, one of a Codex hook 8 MiB.
- `hook codex` prints at most one JSON object:

  | Event | What it prints |
  | --- | --- |
  | `pre-tool-use` | For a patch that breaks a rule, `hookSpecificOutput.permissionDecision` `deny` with the reason. For a patch that passes, `additionalContext` or nothing. For a shell command that applies no patch, nothing. It never allows. |
  | `post-tool-use` | The rule breaks the command wrote, as `hookSpecificOutput.additionalContext`, or nothing. It sets no decision. |
  | `stop` | `decision` `block` with a `reason`, to hold the session, or a `systemMessage`, or nothing. |
  | `session-start` | The session context, as `hookSpecificOutput.additionalContext`. |
  | `pre-compact` | The session context, as `systemMessage`, which Codex shows to the person. |

  `post-tool-use` and `stop` print nothing for a repository without a confirmed environment profile, where [nothing is looked at](what-atlas-checks.md#when-a-change-is-checked). While git cannot read the committed profile, the look is made and they may list rules as not checked.

- `session-start` prints one JSON object whose `hookSpecificOutput.additionalContext` holds the profile status, the open findings and checklist items and the intent tool names. `pre-compact` prints the same context as plain text.
- When the host can not be reached, does not answer in time or answers with something unreadable, the text of `session-start` and `pre-compact` says that Atlas is unreachable, that nothing is checked and that edits are not blocked. The other `hook codex` events then print nothing, so Codex goes on. The outage is recorded in `outage.log` in the host directory, and the next session context says that Atlas was unreachable.
- A host that died or stopped between hook calls is recorded by the next host instead. A `PreToolUse` call that a hung host did not answer in time is recorded once that host runs again, or shows as `host_died` in the next host's report if the hung host was killed. Some such calls are not recorded (see [gsd-atlas status](#gsd-atlas-status)).
- It always exits 0. A payload it can not read, or a directory that is not in a git repository, prints nothing on standard output.
- Its requests carry origin `hook`, which can not confirm a profile or approve a command.

### gsd-atlas allow

```
gsd-atlas allow [--repo <dir>] [--cwd <dir>] [--workdir <dir>] [--module <name>] -- <executable> <args...>
```

- Records one approval: one exact command for one repository. Everything after the first `--` is the command, the executable first. `--module <name>` takes the command the named language module's manifest declares instead. Exactly one of the two is required; the other cases are usage errors (exit 1), for example `allow takes either --module <name> or a command after a double dash, not both`.
- Options: `--repo`, `--cwd`, `--workdir`, `--module`. The approval is for the main worktree of the repository.
- It needs a terminal: standard input and the stream the person reads must both be a terminal. Without one it sends no request, writes nothing, prints `gsd-atlas: error allow_needs_terminal: allow needs a terminal` on stderr and exits 2. Nothing in an MCP server can start it: there is no MCP tool for it, and a Host started for an MCP server refuses the request.
- Sequence: a preview request (nothing is written), the review on stderr, one question, and, only after `y` or `yes` in any letter case, a second request that carries the hash of what was shown. The Host recomputes the hash from that request and writes only when the two are equal (`confirm_mismatch` otherwise).
- The review lists the repository, the executable, the arguments, the working directory relative to the repository and the approval hash (SHA-256 of the canonical form of the command: the executable, the arguments and the working directory). A command proposed by a module manifest is marked as such. Values are printed quoted, with control characters and characters a terminal does not show escaped. The question is `Allow this exact command to run for this repository? [y/N] `.
- Any other answer prints `gsd-atlas: nothing was approved and nothing was written` and exits 1.
- Result schema: `gsd-atlas.allow/1`, printed on stdout after the write. `data`: `written`, `sha256`, `executable`, `args`, and `already_allowed` (`true`) when an identical entry was already there. The preview reply holds `repo`, `executable`, `args`, `cwd`, `sha256` and, for a module's command, `fromModule`; it is not printed on stdout.
- stderr after the write: `gsd-atlas: approved command: "<executable>" ["<argument>", ...]`, then either `gsd-atlas: approved. A running MCP server must be restarted to see this approval, and it runs an approved command only when it was started with --allow-build.` or, for a repeat, `gsd-atlas: this exact command was already approved; nothing was changed`.
- File written: `permissions.allow` of `<user-dir>/config.json` (see [User configuration](#environment-and-user-configuration)). The entry is `{ repo, executable, sha256 }`. The file is created when absent, with mode 0600; it is written through a temporary file in the same folder and renamed; every other key is kept; a link to the file is followed.
- Exit codes: 0 written or already approved; 1 usage error, declined answer, `invalid_args`, `module_not_found`; 2 no terminal, `not_a_repo`, `invalid_workdir` (the working directory is not an existing directory inside the repository, given relative to it), `no_precise_command` (the module declares none), `confirm_mismatch`, `config_too_large` (the file would pass 64 KiB), `config_changed` (the file changed while it was written), `write_failed`; 3 `config_invalid` (the user configuration file is invalid and was left unchanged).
- An approval takes effect for the command line (for example `maintain resolve`). An MCP server uses the permission list only when it was started with `--allow-build` (see [the MCP reference](mcp.md#server)).

<!-- verified-by: cli: gsd-atlas allow -- node -e 1 -->
```json
{"schema":"gsd-atlas.allow/1","ok":true,"data":{"written":true,"sha256":"cac85afe6d9f6f7c4869b281b5a604b048ac2fb0e0ebd9080cbf5ed64c7edd43","executable":"node","args":["-e","1"]},"diagnostics":[]}
```

### gsd-atlas diagnostics

```
gsd-atlas diagnostics enable|types|preview|disable|history
```

Diagnostics are off by default. This command is the only way to turn a data type on; the choices are read from the user configuration folder and never from a repository, and a Host started for an MCP server refuses the request. This version never sends a report: `preview` shows the exact report and `--save` keeps it on this machine.

- Result schema: `gsd-atlas.diagnostics/1`. A usage error (exit 1) is `diagnostics needs one of: enable|types|preview|disable|history`; `--note`, `--rating`, `--feature` and `--save` apply only to `preview`; only `types` takes arguments.

| Sub-command | Needs a terminal | What it does |
| --- | --- | --- |
| `enable` | yes | Walks through the ten data types in order. For each it shows the fields with the values from this machine, how it helps and what it cannot reveal, then asks `Share "<title>" in reports? [a]pprove / [d]eny / ask [e]ach time (Enter = deny): `. `a`, `approve`, `y` or `yes` approves; `d`, `deny`, `n` or `no` denies; `e`, `ask`, `each` or `k` sets ask each time; an empty or unrecognised answer denies. Saves the choices. |
| `types [<type>...]` | yes | The same walk for the named types, or all ten. An empty or unrecognised answer keeps the current state. Prints `gsd-atlas: no changes` when nothing changed. |
| `preview` | no | Builds the report from the approved types. `--note <text>`, `--rating up\|meh\|down` and `--feature <name>` add a note and a rating when the `notes` and `ratings` types are approved (otherwise `gsd-atlas: --note ignored: the notes data type is not approved` and the like). A type set to ask each time is asked about on a terminal (`Include "<title>" in this report? [y/N] `) and is left out, and named on stderr, without one. `--save` writes the report. |
| `disable` | no | Resets every choice to denied, removes the saved reports and the local diagnostics folder, and empties the flight recorder of the repository. |
| `history` | no | Lists the saved reports, at most 200. |

- Without a terminal `enable` and `types` ask nothing, write nothing, print `gsd-atlas: error diagnostics_needs_terminal: diagnostics <sub-command> needs a terminal` on stderr and exit 2.
- `preview` while diagnostics are off returns `data` `{ "enabled": false }` and the `info` diagnostic `diagnostics_off`, exit 0. Diagnostics are off while the `header` type is not approved.
- `preview` data when on: `enabled`, `title`, `labels[]`, `body` (the report as text), `json` (the report fields), `ask_skipped[]` (`id`, `title`), and `note_ignored` or `rating_ignored` when that type is not approved, and `path` after `--save`. A rating `up`, `meh` or `down` appears in the report as an arrow. `--feature` is one of the rating features, `last` or `session`, and needs `--rating`.
- `history` data: `reports[]` with `file`, `title` and `bytes`; stderr lists them.
- `disable` data: `consent_reset`, `removed_reports`, `state_removed`, `flight_cleared`, and `consent_file_invalid` when the consent file fails validation and was left alone.
- Files: the choices are `<user-dir>/diagnostics.json`; saved reports are `<state dir>/diagnostics/reports/<time>.md`, written with mode 0600 in a 0700 folder and never overwritten. The state dir is `$XDG_STATE_HOME/gsd-atlas` when `XDG_STATE_HOME` is an absolute path, otherwise `<home>/.local/state/gsd-atlas`.
- A data type is approved only while the field list the person approved equals the list in `diagnostics/catalog.v1.json`. A release that changes the list turns the type off until it is reviewed again (`needs_review`). A file that is not valid is ignored whole.

The data types of `diagnostics/catalog.v1.json`, catalog version 1:

| Data type | Title | Fields |
| --- | --- | --- |
| `header` | Report header | `atlas_version`, `catalog_version`. Required: with it denied no report can be built. |
| `platform` | Platform | `os_family`, `os_major`, `node_major` |
| `agent_setup` | Agent setup | `agent_host`, `transport` |
| `languages` | Languages and index quality | `languages_active`, `tiers_active`, `parse_error_rate`, `degraded_rate` |
| `scale` | Scale profile | `repo_count_bucket`, `repo_size_bucket`, `worktree_count_bucket`, `agent_concurrency_bucket` |
| `performance` | Performance | `build_time_bucket`, `store_size_bucket`, `query_latency`, `hook_latency`, `budget_breaches` |
| `reliability` | Reliability | `error_codes`, `crash_signature` |
| `agent_behavior` | Agent behaviour | `gate_stats`, `atlas_vs_grep` |
| `ratings` | Ratings | `rating` |
| `notes` | Notes | `note` |

<!-- verified-by: cli: gsd-atlas diagnostics preview -->
```json
{"schema":"gsd-atlas.diagnostics/1","ok":true,"data":{"enabled":false},"diagnostics":[{"code":"diagnostics_off","severity":"info","message":"Diagnostics are off: nothing is collected and nothing is sent. Turn them on, one data type at a time, with \"gsd-atlas diagnostics enable\"."}]}
```

### gsd-atlas bug

```
gsd-atlas bug [--what <text>] [--expected <text>] [--steps <text>] [--feature <name>] [--rating up|meh|down] [--answer <id>] [--include problem,versions,health,recorder,failing] [--mode hashed|redacted|raw] [--confirm-raw] [--clear] [--repo <dir>] [--cwd <dir>]
```

Writes a local bundle that describes one defect. Nothing is sent: the command opens no network connection. The person reads the bundle and attaches it to a report on their own.

- Takes no arguments. Result schema: `gsd-atlas.bug/1`. `data`: `written`, `path` (the bundle folder), `files` (`bundle.json`, `preview.txt`), `included` (the data types in the bundle), `digest` (SHA-256 of `bundle.json`), `bytes` and `preview` (the exact text shown before the write).
- Files: `<cache root>/gsd-atlas/bug-reports/<id>/bundle.json` and `preview.txt`, where `<id>` is a UTC time stamp, a dash and the first eight hexadecimal digits of the digest. The cache root is `XDG_CACHE_HOME` when it is an absolute path, otherwise `<home>/.cache`. The folder is created with mode 0700 and the files with mode 0600, and a bundle is never overwritten. The bundle format is `gsd-atlas-bug-v1`.
- Always in the bundle: a header (`atlas_version`, `catalog_version`) and the reporter's own words (`--what`, `--expected`, `--steps`), scrubbed of paths, links, e-mail addresses and secret shapes. Every other part is a data type that starts denied and is in the bundle only when approved.
- At a terminal, with no `--include`: it asks `What happened? `, `What did you expect? ` and `Steps to reproduce? ` unless the option was given, then shows each data type (what it contains, how it helps, what it cannot reveal) and asks `Include "<title>"? [y/N] `, then prints the preview and asks `Write this bundle on this machine? [y/N] `. A declined write prints `gsd-atlas: nothing was written` and exits 1.
- Without a terminal: a data type is in the bundle only when `--include` names it, and at least one of `--what`, `--expected` or `--steps` is required (`bug_needs_text`, exit 2). With `--include` at a terminal the data types are not asked about, and the preview and the write question still are.
- `--mode`: `hashed` (the default) replaces names and paths by tokens of the form `<h:xxxxxxxx>`, the first eight hexadecimal digits of an HMAC-SHA256 made with a fresh random key for each bundle, so a name has the same token everywhere in one bundle and another token in the next; `redacted` leaves them out; `raw` includes them as they are and marks the preview `RAW MODE: names and paths are included as they are`. `raw` needs `--confirm-raw`, or at a terminal the answer `y` to a separate question; without a terminal and without `--confirm-raw`, `raw_not_confirmed` (exit 2). At a terminal, any other answer to that question prints `gsd-atlas: nothing was written` and exits 1.
- `--clear` empties the flight recorder of the repository and takes no option other than `--repo` and `--cwd`. `data`: `cleared`, the number of events removed. stderr reports `gsd-atlas: removed <n> events from the flight recorder` or `gsd-atlas: the flight recorder was already empty`.
- After a write, stderr reports `gsd-atlas: bundle written to <path>` and one fixed sentence that tells the person to attach `bundle.json` to a new issue of the project and that atlas uploads nothing.
- A bundle holds at most 1,048,576 bytes (`bug.bundleMaxBytes`); the flight recorder excerpt is the newest 200 events (`bug.excerptEvents`), trimmed oldest first when the bundle would be larger, with a note in the bundle.
- Usage errors (exit 1): `--mode must be one of hashed, redacted, raw`; `--rating must be one of up, meh, down`; `--feature must be one of` the rating features; `--answer must be the answer_id of an earlier answer`; `--include names unknown data types; expected problem, versions, health, recorder, failing`; `--clear takes only --repo and --cwd`.
- Other errors: `confirm_mismatch` and `already_written` (a running host writes the same bytes once, so a second run that would give the same bundle is refused).

The five data types of a bundle:

| Data type | Title | Holds |
| --- | --- | --- |
| `problem` | Problem statement | The feature and rating given with `--feature` and `--rating`. |
| `versions` | Versions and configuration | Versions of atlas, Node and SQLite, the loaded language modules and the TypeScript compiler in use, and the user configuration with paths replaced by `<path>` and permissions reduced to a count. |
| `health` | Store and host health | Counts, flags and codes: store schema version, worktree count and size bucket, whether a writer lease is held, whether the store was rebuilt, the host state and the last reconcile. |
| `recorder` | Flight recorder excerpt | The newest tool calls answered for the repository: tool, arguments, outcome, latency label, degraded codes and citation handles. |
| `failing` | Failing answer | The request that gave the wrong answer, a summary of the envelope it returned and, for up to five of its facts, the kind, tier, confidence and extractor. |

Source text is never in a bundle.

<!-- verified-by: cli: gsd-atlas bug --what "the symbol lookup was wrong" --expected "a definition" --steps "ran find" -->
```json
{"schema":"gsd-atlas.bug/1","ok":true,"data":{"written":true,"path":"/path/to/cache/gsd-atlas/bug-reports/20261223T171841Z-b8501f44","files":["bundle.json","preview.txt"],"included":[],"digest":"b8501f445e53dc077ffc5d5246593e80b168fae4ca1c51bff90e5c49a7159e12","bytes":245,"preview":"gsd-atlas bug bundle: format gsd-atlas-bug-v1, mode hashed, 245 bytes, sha256 b8501f445e53\nContains: report header, your own text\nNothing is uploaded. The bytes below are exactly what is written to bundle.json on this machine.\n----- bundle.json -----\n{\n  \"format\": \"gsd-atlas-bug-v1\",\n  \"header\": {\n    \"atlas_version\": \"0.1.0-alpha.0\",\n    \"catalog_version\": 1\n  },\n  \"problem\": {\n    \"what_happened\": \"the symbol lookup was wrong\",\n    \"expected\": \"a definition\",\n    \"steps\": \"ran find\"\n  }\n}\n"},"diagnostics":[]}
```

### gsd-atlas profile

```
gsd-atlas profile [--json] [--repo <dir>] [--cwd <dir>]
```

- Shows the environment profile Atlas proposes for a TypeScript repository, read from `package.json`, the `tsconfig` files, `.nvmrc` and the installed packages. It writes nothing.
- Options: `--repo`, `--cwd`, `--json`.
- The report on stdout lists each field (`node_floor`, `node_line`, `typescript`, `types_node`, `ts_target`, `ts_lib`, `rule_packs`) with its value and the file, key and written value it came from, then the inputs that disagree, then what confirming now would change in a confirmed profile, then the status. Values read from the repository are printed quoted. Control characters, and characters that a terminal does not show or that change the order text is read in, are escaped as in JSON (`\u202e`). `--json` prints them as the Host returned them.
- The status is one of `Status: unconfirmed - Atlas is advising only` (with a reason line when a profile file exists), `Status: confirmed`, or `Status: changed` (a value of the profile differs from what a person confirmed; the confirmed profile applies until a person confirms again). Only a value of the profile counts: an edit to a file it is read from that changes no value does not. The difference can also name the declared ranges `typescript_declared` and `types_node_declared`, which `--set` does not take.
- With `--json`, stdout holds two envelopes as the Host returned them, one per line: first the status (`gsd-atlas.profile-status/1`), then the preview (`gsd-atlas.profile-preview/1`), whose `data` holds `proposal`, `difference_from_confirmed`, `concept_text` and `sha256`.
- Exit codes: 0 shown; 1 usage error; 2 `not_a_repo`, or the existing profile file cannot be read as a concept (`bad_request`); 3 `busy`.

### gsd-atlas profile confirm

```
gsd-atlas profile confirm [--set <field>=<value> ...] [--repo <dir>] [--cwd <dir>]
```

- Confirms the profile and writes it to `okf/atlas/environment-profile.md` in the repository. Only a person confirms a profile: an agent cannot confirm it, and there is no MCP tool for it.
- It needs a terminal on standard input, standard output and standard error. Without one it sends no request, writes nothing, prints `gsd-atlas: error profile_needs_terminal: confirmation needs a person at a terminal (standard input, output and error)` on stderr and exits 1.
- Sequence: a preview request (nothing is written), the review on stderr, one question for your reviewer id, and then a second request that carries the id and the hash of the preview. The Host writes only when the files still give that preview.
- The review holds the proposal with its evidence, the text that will be written, and each value that would change in a confirmed profile. An earlier `--set` value is not carried forward: give it again.
- You type the id: 1 to 64 characters of `A-Z`, `a-z`, `0-9`, `.`, `_`, `@` and `-`. It is never read from git configuration or the machine. An empty line cancels.
- `--set` takes these fields. `node_floor`: a version of three numbers. `ts_target`: a `target` value of `tsconfig` from `es6` and `es2015` upward, or `esnext` (`es3` and `es5` cannot be set). `ts_lib` and `rule_packs`: a comma-separated list; an empty value gives an empty list. Any other field name is a usage error.
- The terminal check is made by this command. It keeps out the ordinary shell of an agent and does not prove that a person typed, so review the written file in a pull request.
- On success stdout holds the envelope `gsd-atlas.profile-confirm/1`, whose `data` holds `path`, and stderr names the written path.
- Exit codes: 0 written; 1 usage error, no terminal or an empty id; 2 `not_a_repo`, `bad_request` (a value or an id that is not accepted, an existing file that cannot be read, or a write that failed) or `not_permitted` (the files changed after the preview); 3 `busy`.

### gsd-atlas rules

```
gsd-atlas rules [--json] [--repo <dir>] [--cwd <dir>]
```

- Lists the rules that apply to the repository: the built-in ones, those of its own `okf/` folder and those of the shared folder that `rules.sharedDir` of the user configuration names. It writes no file of the repository and needs no terminal.
- Options: `--repo`, `--cwd`, `--json`.
- For each rule: its id and title, whether it blocks or only advises (and the lowered rule that makes it advise), its status and scope, the approved way, who approved it and when, and where it comes from. `approved by: nobody since it changed` marks a rule file that was edited after its approval.
- After the rules, each part that has entries: exceptions, lowered rules, drafts waiting for `rules approve`, files changed since their approval, exceptions whose last day has passed, exceptions to look at because the fact behind them changed, files that could not be read (each with its problem) and sources that failed (each with its reason).
- Text from rule files is printed quoted. Control characters, and characters that a terminal does not show or that change the order text is read in, are escaped as in JSON.
- With `--json`, stdout holds the envelope `gsd-atlas.rules/1`, whose `data` holds `rules`, `exceptions`, `lowerings`, `bundle` and `failures`.
- Exit codes: 0 listed, including when a file or a source could not be read; 1 usage error; 2 `not_a_repo`; 3 `busy`.

### gsd-atlas rules allow

```
gsd-atlas rules allow <rule> <api> [--reason <text>] [--in <folder or file>] [--until <YYYY-MM-DD>] [--repo <dir>] [--cwd <dir>]
```

- Writes an exception that lets one API pass one rule, as a file under `okf/atlas/exceptions/`. `<rule>` and `<api>` are written as a finding writes them, for example `atlas/experimental-api` and `'node:<module>#<name>'`. Quote `<api>`: `#` can start a comment in a shell. A module of Node given without `node:` gets it.
- Atlas's message for a change it has blocked again and again ends with the whole command.
- Options: `--repo`, `--cwd`, `--reason`, `--in`, `--until`.
- A shared rule takes no exception from a repository.
- When the catalog holds the fact behind the use, the file records its hash, and `rules` lists the exception for a second look once that fact changes.

#### How `rules allow`, `rules lower` and `rules approve` write

- Each needs a terminal on standard input, standard output and standard error. Without one it sends no request, writes nothing, prints `gsd-atlas: error rules_needs_terminal: this needs a person to run it at a terminal (standard input, output and error)` on stderr and exits 1. Only a person changes a rule: there is no MCP tool for it, and the Host refuses a change that does not come from this command line.
- Sequence: the reason, when `--reason` is absent (`rules allow` and `rules lower`); a preview request, which writes nothing; on stderr the path and the whole text of the file, whether it takes the place of a file and which draft is removed; one question for your reviewer id; then a second request that carries the id and the hash of the preview. The Host writes only when the files still give that preview.
- Who approved the file and when are added at the moment it is written, so the preview does not show them.
- You type the id: 1 to 64 characters of `A-Z`, `a-z`, `0-9`, `.`, `_`, `@` and `-`. It is never read from git configuration or the machine. An empty reason or an empty id cancels: nothing is written and the command exits 1.
- The terminal check is made by this command. It keeps out the ordinary shell of an agent and does not prove that a person typed, so review the changed files in a pull request.
- On success stdout holds the envelope `gsd-atlas.rules-applied/1`, whose `data` holds `path`, and stderr names the file. When the file already said the same, `data.already` is true and it is not written again. When the file was written and its draft could not be removed, `data.draftLeft` is true and stderr asks you to delete the draft.
- Exit codes: 0 written; 1 usage error, `invalid_args`, no terminal, or an empty reason or id; 2 `not_a_repo`, `bad_request` or `not_permitted`; 3 `busy`.

A refusal writes nothing. Stderr carries one sentence for it, and `diagnostics[0].subject` of the envelope names the reason:

| Reason | Code | When |
| --- | --- | --- |
| `not_a_person` | `not_permitted` | The request did not come from the command line. |
| `no_preview` | `not_permitted` | No preview was shown before the write. |
| `stale_preview` | `not_permitted` | The files or the facts changed after the preview. |
| `business_rule` | `not_permitted` | The exception is for a shared rule. |
| `protected_rule` | `not_permitted` | The exception or the lowered rule is for `atlas/protected-files`, the rule that keeps an agent from changing rule files. It takes neither. |
| `invalid_human_id` | `bad_request` | The reviewer id is not of the accepted characters or length. |
| `missing_reason` | `bad_request` | An exception or a lowered rule has no reason. |
| `unknown_rule` | `bad_request` | No rule that applies has that id. |
| `invalid_api` | `bad_request` | `<api>` is not the name of an API. |
| `invalid_folder` | `bad_request` | `--in` leads out of the repository or is not written as a path from its root. |
| `invalid_date` | `bad_request` | `--until`, or the last day of the file, is not a date or has passed. |
| `not_a_builtin_rule` | `bad_request` | `rules lower` was given a shared rule or one of the repository. |
| `not_a_draft` | `bad_request` | The path is no draft and no rule file under `okf/`. |
| `nothing_pending` | `bad_request` | Nothing in the file waits for an approval. |
| `unreadable` | `bad_request` | A file the change reads or would write is missing or does not read as a rule file. |
| `use_profile_confirm` | `bad_request` | The path is the environment profile: use [`profile confirm`](#gsd-atlas-profile-confirm). |
| `write_refused` | `bad_request` | The path leads out of the repository or cannot be used. |
| `write_failed` | `bad_request` | The file could not be written. |

### gsd-atlas rules lower

```
gsd-atlas rules lower <rule> [--reason <text>] [--repo <dir>] [--cwd <dir>]
```

- Makes one built-in rule advise instead of block in this repository, as a file under `okf/atlas/lowered/`. A rule of the repository or of the shared folder cannot be lowered.
- Options: `--repo`, `--cwd`, `--reason`.
- The terminal, the sequence, the result, the exit codes and the refusals are those of [`rules allow`](#how-rules-allow-rules-lower-and-rules-approve-write).

### gsd-atlas rules approve

```
gsd-atlas rules approve <path> [--repo <dir>] [--cwd <dir>]
```

- Approves a proposal under `okf/atlas/drafts/`, or a rule file under `okf/` that was written or edited by hand and waits for an approval. A draft changes nothing until it is approved.
- `<path>` is written from the repository's root, as `rules` lists it.
- A draft is written to the same place under `okf/atlas/` without `drafts/`, and the draft is removed. Any other file is approved where it stands.
- Options: `--repo`, `--cwd`.
- The terminal, the sequence, the result, the exit codes and the refusals are those of [`rules allow`](#how-rules-allow-rules-lower-and-rules-approve-write).

### gsd-atlas rules refresh

```
gsd-atlas rules refresh [--json] [--repo <dir>] [--cwd <dir>]
```

- Reads Node's API data from nodejs.org again for the Node lines from the lowest one the repository declares to the newest, and line 20 too for a repository that starts above it ([which lines are read](what-atlas-checks.md#where-the-facts-come-from)), and waits until that is done. It approves nothing, so it asks for no id.
- It needs a terminal on standard input and standard error. Without one it sends no request, prints `gsd-atlas: error rules_needs_terminal: …` on stderr and exits 1.
- To turn the download off, add `nodejs-api-data` to `providers.disabled` in [the user configuration](#environment-and-user-configuration). The command then requests nothing, says so, names the setting and exits 0.
- With the download turned off, the command still removes a damaged SDK catalog. It then builds the TypeScript facts of the repository into a new one, from the compiler and the type packages that the repository has installed. This needs a confirmed environment profile. Node's data is missing until you allow the download.
- Options: `--repo`, `--cwd`, `--json`.
- The report on stdout counts the sources that were built, kept and failed, then has one line for each failed source with its name and reason. One failure hides no other.
- The catalog records which parser read each release. After an upgrade of gsd-atlas with a corrected parser, the releases it holds are downloaded and read again, by this command and by the resident host's next recheck. Until a download succeeds, the earlier facts stay in use.
- A Node line whose data has fewer than half as many rows of a kind (classes, methods, properties, events or instance members) as the line before it is kept and listed as failed, with the reason `fewer_rows_than_line_before`: it can mean that nodejs.org writes a shape this version does not read.
- With `--json`, stdout holds the envelope `gsd-atlas.rules-refresh/1`, whose `data` holds `built`, `kept`, `failed` (each entry `source` and `reason`) and, when the download is turned off, `off`. When the command removed a damaged catalog with the download off, `data` also holds `repaired`.
- Exit codes: 0 no source failed; 1 usage error or no terminal; 2 a source failed, or `not_a_repo`; 3 `busy`.

### gsd-atlas check

```
gsd-atlas check [--staged | --base <commit>] [--rules-dir <folder>] [--commit-hook] [--older] [--json] [--repo <dir>] [--cwd <dir>]
```

- Judges a change against the rules that apply to the repository and says the result in its exit code. It needs no terminal, writes nothing to the repository and counts nothing against a session.
- Options: `--repo`, `--cwd`, `--staged`, `--base`, `--rules-dir`, `--commit-hook`, `--older`, `--json`.

What is compared:

| Words | Judged | Compared with |
| --- | --- | --- |
| neither `--staged` nor `--base` | the working tree | `HEAD` |
| `--staged` | what is staged | `HEAD`; before the first commit every staged file is new |
| `--base <commit>` | `HEAD` | the merge base of `<commit>` and `HEAD`, or `<commit>` itself when they have no common commit |

- With `--base`, the committed side of the rules and of the environment profile is that of the merge base, not of `HEAD`.
- With `--staged`, the index is the file that `GIT_INDEX_FILE` names, as git sets it for a commit hook, else that of the worktree. A file that is not in the git directory of the worktree is refused with `invalid_args`.
- Rules judge code files. Only new breaks count: a break that was in a changed file before the change is counted apart.
- A check can take longer than the edit hook. When the catalog has no data for a Node line from the lowest one the repository declares to the newest, it first downloads it and waits. Line 20, which is read too for a repository that starts above it, starts no download when it alone is missing. A rule that needs the project's linter runs it, with the repository's own ESLint configuration. `providers.disabled` in [the user configuration](#environment-and-user-configuration) turns the download off with `nodejs-api-data` and the linter with `typescript-eslint`.
- Without a confirmed [environment profile](#gsd-atlas-profile) nothing is enforced: what is found is advice and no rule break is reported.

The report on stdout has these parts, in this order. A part with nothing to say is left out.

1. Whether rules are enforced. Where they are not, the line names `gsd-atlas profile confirm`. A further line says so when a change to the profile waits for a person and the committed profile applies, and another when the project's files have changed since the profile was confirmed.
2. The approvals and exceptions in the change: the path, the kind, the state and the typed id, or that there is none.
3. The breaks, in the text of a block: for each the approved way, the rule, the file and the key, and the facts with their sources and dates. The line on how to ask for an exception follows them.
4. Advice, which blocks nothing.
5. The number of older breaks, and with `--older` the breaks themselves.
6. The rules that could not be checked, each with its reason.
7. Files that were not read, each with why, and sources that failed.
8. One summary line: the number of rules checked and not checked and what was found, or that no file changed, that no Atlas rule applies to the files of the change, or that nothing was checked.

- Paths, keys, rule texts and reasons come from the repository. Control and hidden characters in them are escaped as `\u` and four digits, none of them starts a line of the report, and marks that a CI system reads inside a line, such as `##[`, are escaped too. With `--json` the second `#` of such a mark is written as `\u0023`, so the value that a JSON reader gets is unchanged.
- With `--json`, stdout holds the envelope `gsd-atlas.check/1`, whose `data` holds `outcome` (`checked`, `nothing_checked` or `no_rule_applies`), `verdict` (the [verdict](mcp.md) of the change), `older`, `checked`, `unchecked`, `enforcing`, `compared`, `approvals`, `failures`, when files were not read, `not_read`, and, when a change to the profile waits for a person, `profile_pending`. The exit code is the same as without `--json`.

#### Exit codes of `check`

| Result | Code | With `--commit-hook` |
| --- | --- | --- |
| No rule break: every rule was checked, or some were and the others are listed, or no rule applies, or no file changed, or nothing is enforced | 0 | 0. When rules applied and none could be checked, stderr has the warning. |
| A usage error, such as `--staged` with `--base` | 1 | 1, with the usage text and no warning |
| The request was refused with `invalid_args` | 1 | 0 with the warning |
| The check could not be made: the host could not be started or reached, a store failed, `not_a_repo`, or a reply that cannot be read | 2 | 0 with the warning |
| The host is busy | 3 | 0 with the warning |
| A rule break | 4 | 4 |
| Enforced, rules apply to the change and none of them could be checked | 5 | 0 with the warning |

- The warning is one line on stderr, `gsd-atlas: warning: this commit was not checked: <why>`.
- With `--commit-hook`, a crash of the command ends with 0 and the warning, or with the code already decided, so a break that was found still stops the commit. A failure while Node is still loading the program, such as a module that cannot be loaded, ends with Node's own exit code 1.

### gsd-atlas git-hook install

```
gsd-atlas git-hook install [--repo <dir>] [--cwd <dir>]
```

- Installs a git pre-commit hook that runs [`gsd-atlas check --staged --commit-hook`](#gsd-atlas-check), so each commit is judged against the rules. It needs no terminal. There is no tool for it: the Host refuses the request with `not_permitted` when it comes from an agent's server or hook.
- Options: `--repo`, `--cwd`.
- It writes a hook only where the repository has none. The script is `pre-commit` in the folder git takes hooks from, which all linked worktrees share. Run again, the command renews its own script, for example after Node or Atlas moved. A script that was edited is left as it is. Deleting the file removes the hook.
- stdout is text. For an installed hook it has two lines: the path, and how to remove it. Else it says what was found, which file the text belongs in, and the text to add, and nothing is changed. Exit codes: 0 in both cases; 1 usage error; 2 `not_a_repo` or `git_hook_failed`; 3 `busy`.
- `git commit --no-verify` skips every pre-commit hook, this one too.

When one of these is found, nothing is written. The first that applies is named:

| Found | Condition |
| --- | --- |
| husky | a `.husky` folder at the root of the worktree |
| lefthook | `lefthook`, `.lefthook` or `.config/lefthook` with the ending `.yml`, `.yaml`, `.toml`, `.json` or `.jsonc` |
| the pre-commit framework | `.pre-commit-config.yaml` at the root of the worktree |
| a hooks path | `core.hooksPath` is set in any git configuration, or the `hooks` folder of the repository is a link |
| a pre-commit hook | a `pre-commit` file, folder or link that is not the unchanged script of Atlas |

What the installed script does with a commit:

| When | The commit |
| --- | --- |
| The check finds no rule break | goes ahead |
| The check finds a rule break | stops |
| Atlas runs and refuses the words the script passes | stops, and the message names `gsd-atlas git-hook install` |
| Node or Atlas is no longer at the path in the script, Atlas does not start, or the check ends in any other way | goes ahead, with a warning on stderr that says it was not checked |

The check itself lets a commit through with a warning when it cannot judge it (see [the exit codes of `check`](#exit-codes-of-check)).

For a hook that others maintain, the text runs `gsd-atlas` from the path. It stops the commit when the check exits 1 or 4. Where `gsd-atlas` is missing or does not start, the commit goes ahead with a warning. These are the texts for the three hook managers.

husky, in `.husky/pre-commit`:

```sh
if gsd-atlas --version >/dev/null 2>&1; then gsd-atlas check --staged --commit-hook || case $? in 1|4) exit 1;; *) echo "gsd-atlas broke off, so this commit was not checked" >&2;; esac; else echo "gsd-atlas is missing or does not start here, so this commit was not checked" >&2; fi
```

lefthook, in its configuration file:

```yaml
pre-commit:
  commands:
    gsd-atlas:
      run: |-
        if gsd-atlas --version >/dev/null 2>&1; then gsd-atlas check --staged --commit-hook || case $? in 1|4) exit 1;; *) echo "gsd-atlas broke off, so this commit was not checked" >&2;; esac; else echo "gsd-atlas is missing or does not start here, so this commit was not checked" >&2; fi
```

the pre-commit framework, an entry of the list under `repos` in `.pre-commit-config.yaml`:

```yaml
  - repo: local
    hooks:
      - id: gsd-atlas
        name: gsd-atlas
        language: system
        entry: >-
          sh -c 'if gsd-atlas --version >/dev/null 2>&1; then gsd-atlas check --staged --commit-hook || case $? in 1|4) exit 1;; *) echo "gsd-atlas broke off, so this commit was not checked" >&2;; esac; else echo "gsd-atlas is missing or does not start here, so this commit was not checked" >&2; fi'
        always_run: true
        pass_filenames: false
        verbose: true
```

For a hooks path or an existing hook, the text is the line shown for husky with a comment that says where it belongs. For an existing hook it also has, as a comment, the same line with the absolute paths of Node and Atlas, for a machine where git finds no `gsd-atlas` on the path.

### gsd-atlas lang list

```
gsd-atlas lang list [root flags]
```

- Options: the module roots.
- Result schema: `gsd-atlas.lang-list/1`.
- `data.modules[]`: `name`, `source` (`repo`, `user`, `npm` or `builtin`), `dir`, `version`, `schemaVersion` (the manifest version the module is written at, 1 or 2), `adrDirs` (the ADR directories its manifest names; empty for a version 1 manifest), `extensions`, `inactiveExtensions` (extensions another module owns), `tiers[]` (`tier`: `grammar`, `precise` or `platform`; `active`; `reason` when given), `shadowed[]` (`source`, `dir`).

### gsd-atlas lang test

```
gsd-atlas lang test <module-folder>|<module-id> [root flags]
```

- Takes exactly one argument. A directory wins over a module id of the same name.
- Options: the module roots.
- Result schema: `gsd-atlas.lang-test/1`. `data`: `ok`, `module`, `fixtures[]` (`file`, `ok`), `diagnostics`; `data` is `null` when the check could not run.
- Exit 0 when every check passes, 1 for `module_not_found`, 2 for a failed check.

## Result envelope

| Field | Type | Meaning |
| --- | --- | --- |
| `schema` | string | The schema id of the answer, such as `gsd-atlas.code-find/1`. An error has `gsd-atlas.error/1`. |
| `ok` | boolean | False for a failure. |
| `data` | object or `null` | The result; `null` when `ok` is false. |
| `diagnostics` | array | `{ code, severity, message, subject? }` with `severity` one of `error`, `warning`, `info`. |
| `citations` | array | Where each fact lives: `id`, `path`, `line`, `col`, `endLine`, `endCol` (1-based), `confidence`, `debug` (a handle), `text_ref`. A citation never carries source text. |
| `watermark` | object | `seq` (advances after each commit to the worktree's index) and `stalePaths` (paths the answer may not reflect yet). |
| `untrusted_text` | object | `nonce` and `entries[]` (`ref`, `text`). The only place repository text appears; each entry is tied to a citation by `text_ref`. Each text is wrapped in `BEGIN-UNTRUSTED-<nonce>` and `END-UNTRUSTED-<nonce>` lines. |
| `truncated` | boolean | The answer was cut to fit the budget or limit. |
| `more` | string | The cursor for the next page. |
| `hints` | array of strings | Fixed sentences about the answer. |
| `retry_after` | number | Milliseconds to wait; present only on a `busy` error. |
| `degraded` | array | Why the answer is weaker than a full, fresh one (see [Degraded codes](#degraded-codes)). Absent when empty. |
| `tier` | string | On `context`, `impact` and `ask` answers: the weakest tier behind the references, relations and hops shown. `precise`: the compiler resolved all of them. `grammar`: at least one was matched by name or joined through the import graph, or there is none. `none`: no code tool answered. |
| `answer_id` | string | `a_` and 16 hexadecimal digits, new for every answer. Present on the answers and error answers of the code tools and `explain`, `health` and `lang list`, and on an `ask` answer that a code tool produced; absent on `tell`, `build`, `maintain`, `status`, `history`, `rate`, `allow`, `bug`, `diagnostics`, `profile` and `init`. `explain` accepts it, and `bug --answer` names it. The flight recorder keeps only the newest answers of a repository, on this machine. |

`confidence` is `EXTRACTED` or `INFERRED`. Optional fields are left out of the JSON when they have no value.

Sample (a `find` answer; the `nonce` differs on every answer, and a `build` or `health` answer names the directory you ran in):

<!-- verified-by: cli: gsd-atlas find parseConfig -->
```json
{"schema":"gsd-atlas.code-find/1","ok":true,"data":{"results":[{"name":"parseConfig","kind":"function","path":"src/config.ts","line":6,"col":8,"exported":true,"confidence":"EXTRACTED","citation":"c1"}]},"diagnostics":[],"citations":[{"id":"c1","path":"src/config.ts","line":6,"col":8,"endLine":9,"endCol":2,"confidence":"EXTRACTED","debug":"sym/src%2Fconfig.ts/857f7ac2756066bca45830ed44fbc76df7e8cc69/3","text_ref":"ut1"}],"watermark":{"seq":3,"stalePaths":[]},"untrusted_text":{"nonce":"d7f33e5d96bc5d4462998384a3e365b9","entries":[{"ref":"ut1","text":"BEGIN-UNTRUSTED-d7f33e5d96bc5d4462998384a3e365b9\nexport function parseConfig(text: string, fallbackName: string): Config {\nEND-UNTRUSTED-d7f33e5d96bc5d4462998384a3e365b9"}]},"answer_id":"a_6d7bf5e0dda8e1cd"}
```

## Diagnostic codes

| Code | Severity | Condition | Exit |
| --- | --- | --- | --- |
| `not_indexed` | error | The repository, or the worktree, has no index to read. | 2 |
| `not_a_repo` | error | `repo` is not an existing directory inside a git repository. | 2 |
| `invalid_args` | error | A request argument was refused. | 1 |
| `bad_cursor` | error | The `more` cursor is malformed, too long or was issued for a different query. | 2 |
| `output_too_large` | error | A single result is larger than the output ceiling. | 2 |
| `commit_not_found` | error | The revision names no commit the repository holds; nothing was fetched. | 2 |
| `git_failed` | error | `git` could not read the commit. | 2 |
| `history_unavailable` | error | The temporary directory is inside the repository or its index. | 2 |
| `lease_held` | error | Another process holds the writer lease and the command needs it. | 3 |
| `busy` | error | The host is busy; `retry_after` says when to retry. | 3 |
| `store_unavailable` | error | The index could not be opened, or closed itself and cannot answer. | 2 |
| `schema_too_new` | error | The index was written by a newer gsd-atlas. | 2 |
| `timeout` | error | The request took too long and was stopped. | 2 |
| `unknown_worktree` | error | The directory is not a worktree of the repository; for `ask` and `tell`, not an absolute directory inside a git repository. | 2 |
| `ledger_unavailable` | error | `ask` or `tell`: the host could not open its session ledger. | 2 |
| `tenant_closed` | error | The repository was closed while the request ran. | 2 |
| `unavailable` | error | The index status is not available from this host right now. | 2 |
| `host_unreachable` | error | The resident host gave no answer: it could not be started, the connection to it broke, it said nothing for 60 seconds, or a host of another version is still finishing its requests. The text says which. On `health`, which then answers in its own process, it is a warning. | 2; 0 on `health` |
| `internal_error` | error | A bug inside the host; the subject names the error type. | 2 |
| `module_not_found` | error | `lang test` target is neither a module folder nor a known module id. | 1 |
| `invalid_handle` | error | `explain` was given a handle that is malformed, too long or not a fact of this index. | 2 |
| `stale_handle` | error | The file behind the handle of `explain` has changed since the handle was issued. | 2 |
| `answer_not_found` | error | The flight recorder holds no answer with the `answer_id` given to `explain`. | 2 |
| `no_recent_answer` | error | `rate` found no recorded answer to rate. | 2 |
| `allow_needs_terminal` | error | `allow` was run without a terminal. | 2 |
| `profile_needs_terminal` | error | `profile confirm` was run without a terminal. | 1 |
| `bad_request` | error | `profile` or `profile confirm` could not accept a value, an id or the existing profile file, or could not write; a `rules` change could not accept a value or a file, or could not write. | 2 |
| `rules_needs_terminal` | error | `rules allow`, `rules lower`, `rules approve` or `rules refresh` was run without a terminal. | 1 |
| `rules_reply_unreadable` | error | A `rules` command could not read the Host's answer. | 2 |
| `not_permitted` | error | `profile confirm` or a `rules` change was refused, for example because the files changed after the preview. | 2 |
| `git_hook_failed` | error | `git-hook install` could not learn where git takes its hooks from, or could not look at or write them. No hook was installed. | 2 |
| `git_hook_reply_unreadable` | error | `git-hook install` could not read the Host's answer. | 2 |
| `git_hook_unavailable` | error | This build of the command cannot tell where it is installed, so `git-hook install` sends nothing. | 2 |
| `diagnostics_needs_terminal` | error | `diagnostics enable` or `diagnostics types` was run without a terminal. | 2 |
| `bug_needs_text` | error | `bug` without a terminal was given none of `--what`, `--expected` and `--steps`. | 2 |
| `raw_not_confirmed` | error | `bug --mode raw` without a terminal and without `--confirm-raw`. | 2 |
| `invalid_fresh_path` | warning | A `--fresh` path was refused; the answer is still given. | 0 |
| `needs_approval` | warning | A command a language module declares was not run because it is not approved (see [`gsd-atlas allow`](#gsd-atlas-allow)). | 0 |
| `precise_unavailable` | info | The precise tier is off, or no `tsconfig.json` covers a TypeScript file in the answer. | 0 |
| `compiler_fallback` | info | A compiler other than the project's own did the resolving; the text names the case. | 0 |
| `diagnostics_off` | info | `diagnostics preview` while diagnostics are off. | 0 |
| `history_truncated` | warning | A commit has more than 2000 source files. | 0 |
| `index_excluded_by_defaults` | info | A build left files out of the index because of the built-in exclusions; the text gives the count. | 0 |
| `index_excluded_by_atlasignore` | info | A build left files out of the index because of `.atlasignore`; the text gives the count. | 0 |
| `atlasignore_unusable` | warning | A `.atlasignore` was not used: it is over 64 KiB in total, is not valid text, or is not a regular file. | 0 |
| `user_config_ignored` | warning | The user configuration file, or `GSD_ATLAS_STORE_DIR`, was ignored. | 0 |

When the connection to the resident host breaks while a request is under way, a question, `tell`, `status`, `health`, `history` and reading a profile are sent once more. `build`, `maintain`, `rate`, `profile confirm`, `diagnostics`, `bug`, `rules allow`, `rules lower`, `rules approve`, `rules refresh` and `git-hook install` are not, because they change something, and `rules` is not sent again either: the text of `host_unreachable` then says that it is not known whether the command was carried out. A host that falls silent is sent nothing again, and no second host is started beside it.

## Degraded codes

A degraded answer still carries its data. The `degraded` codes, their order and their meanings are in [the MCP reference](mcp.md#degraded-codes); the command line reports the same codes in the same field.

### Health reasons

`data.reasons` of `health` lists, in this order: `follower` (this process does not hold the writer lease), `rebuilding` (a corrupt store was found, moved aside and rebuilt), `reconciling`, `stale_files` (a worktree has stale paths), `watch_fallback` (the watch mode is `reconcile-only`), `indexer_failures` (the indexer gave up on one or more paths), `worktree_failed` (a worktree could not be woken, or its first index failed; its entry in `data.states` has the reason `wake_failed`). `follower`, `rebuilding`, `reconciling` and `stale_files` also appear in `degraded` as `follower`, `rebuilding`, `reconciling` and `stale`.

## Defaults and limits

| Value | Default | Meaning |
| --- | --- | --- |
| Budget | 2000 | Estimated tokens in an answer when `--budget` is not given. |
| Budget ceiling | 8000 | The most estimated tokens any answer carries, whatever budget was asked. |
| Line width | 240 | Width every line of `untrusted_text` is cut to, in UTF-16 code units. |
| Limit | 50 | Results per answer when `--limit` is not given. |
| Maximum limit | 200 | A larger `--limit` is clamped to this. |
| Cursor length | 1024 | The longest `more` cursor accepted, in characters. |
| Fresh wait | 2000 | Milliseconds an answer waits for `--fresh` paths. |
| Host silence | 60 | Seconds a command waits for a word from the resident host before it answers `host_unreachable`. A host that is working says so every 5 seconds, so a long `build` is not cut off. |
| Resolve timeout | 1500 | Milliseconds the reference resolver may take before the answer degrades. |
| Impact depth | 2 | Hops `impact` follows when `--depth` is not given. |
| Impact maximum depth | 5 | A larger `--depth` is reduced to this. |
| Impact row cap per hop | 200 | Items one hop keeps for each seed; anything cut is reported. |
| History file cap | 2000 | Source files `history` reads from one commit. |
| Sleep after | 30 minutes | Time without a request after which a worktree is no longer watched (`worktreeSleepAfterMs`). |
| Wake wait | 2000 | Milliseconds a request waits for a sleeping or a new worktree (`wakeWaitMs`); 1500 while the host is still starting. |
| Forget after | 14 days | Time without a request after which Atlas forgets what it keeps for a worktree (`worktreeForgetAfterMs`). The worktree itself is not touched. |
| Context references | 10 | References `context` shows. |
| Reference targets | 5 | Definitions `refs` and `impact` follow, and alternatives `context` lists. |

## Environment and user configuration

| Name | Meaning |
| --- | --- |
| `GSD_ATLAS_USER_DIR` | The user configuration folder. Default `<home>/.config/gsd-atlas`. |
| `CODEX_HOME` | Read by `init` only: the folder of Codex's MCP entry and [hooks](#hooks-for-codex). Default `<home>/.codex`. A relative value is refused. |
| `GSD_ATLAS_STORE_DIR` | Absolute directory under which each repository's store lives, in a folder named by its store id. Wins over `store.dir` in the configuration file. A relative value is ignored with a warning. |
| `XDG_CACHE_HOME` | Absolute path, used as the cache root. Default `<home>/.cache`. A relative value is ignored. `bug` writes its bundles below it. |
| `XDG_STATE_HOME` | Absolute path, used as the state root. Default `<home>/.local/state`. The state folder `<state root>/gsd-atlas` holds saved diagnostics reports and the session ledger of `ask` and `tell`. |
| `GSD_ATLAS_STATE_DIR` | Absolute directory that replaces the state folder `<state root>/gsd-atlas`. A relative value is ignored. |
| `TMPDIR` | The directory `history` creates its temporary store in (the operating system's temporary directory by default). |

The configuration file is `<user-dir>/config.json`, read only from there and never from a repository. It is at most 64 KiB. Every key is optional and unknown keys are not allowed:

| Key | Type | Meaning |
| --- | --- | --- |
| `store.dir` | absolute path | Same as `GSD_ATLAS_STORE_DIR`. |
| `indexer.debounceMs` | positive whole number | Debounce of file events. Default 100. |
| `indexer.maxWaitMs` | positive whole number | Longest a changed path waits before indexing; not below `debounceMs`. Default 500. |
| `gc.graceMs` | whole number, 0 or more | How long a retired file version is kept when git does not have its blob, and how long Atlas keeps what it has for a worktree whose folder is gone (not for a locked one). Default 24 hours. |
| `permissions.allow` | array of `{ repo, executable, argsPrefix?, sha256? }` | Commands the command runner may start beyond its built-in read-only git rule. `repo` is an absolute path. `sha256` binds the entry to one exact command (executable, arguments and working directory); `gsd-atlas allow` writes entries of the form `{ repo, executable, sha256 }`. |
| `host.hookPort` | whole number from 1024 to 65535 | The port the resident host serves agent hooks on, read when it starts. `gsd-atlas init` writes it; without it the host listens on 46375, unless a `host.hookPortRange` leaves that port out. |
| `host.hookPortRange` | `{ from, to }`, whole numbers from 1024 to 65535 | The ports `host.hookPort` may be, both ends included; `to` is not below `from`. See [Hook port range](#hook-port-range). |
| `rules.sharedDir` | absolute path | The folder of the rules you share over your repositories, read beside each repository's `okf/` folder (see [gsd-atlas rules](#gsd-atlas-rules)). Only this file names it, never a repository. |
| `providers.disabled` | array of strings | Ids of built-in providers to turn off. `typescript` turns off the compiler (precise) tier; `nodejs-api-data` turns off the download of Node's API data from nodejs.org; `typescript-eslint` turns off the run of the project's linter. An id nobody knows is accepted and has no effect. |

A file that is larger than the cap, cannot be read, is not valid JSON or has a wrong key or value is ignored whole. Stderr then carries `gsd-atlas: warning user_config_ignored: The user configuration file was ignored: <reason>. Defaults are in effect, but the project's ESLint run and the download of Node's data are off until the file is repaired.`

Those two are the exception to the defaults, since the file may have turned them off: the file is treated as if `providers.disabled` named `typescript-eslint` and `nodejs-api-data`. Data already in the catalog is still used, and the linter's rules are reported as not checked (`linter_disabled`). A missing file keeps both on. A resident host reads the file when it starts. When the bytes of the file change, or it is created or deleted, the host ends once no request is in flight and no Atlas MCP server is connected, and the next one reads the new file. While one is connected, the host goes on with the settings it read.

### Where the index lives

By default the store is the folder `gsd-atlas` inside the repository's git common directory, shared by every worktree of the repository; nothing is written to the working tree. The folder holds `facts.db`, `lease.db`, `metrics.db` (the metrics counters and the `ratings` table) and, while a process holds the writer lease, `lease.json`; the folder `flight` holds the flight recorder, `flight.jsonl`.

The store moves to `<cache root>/gsd-atlas/<store id>` when the git common directory is missing, not writable, inside a synced folder (iCloud Drive, Dropbox, OneDrive, Google Drive), on a network mount, or when `gsd-atlas` there is itself a symbolic link. A `store.dir` or `GSD_ATLAS_STORE_DIR` setting wins over all of this and puts the store at `<dir>/<store id>`. Only `build` creates a store. In a repository that has one, a worktree that is new to it is indexed when a question first names it.

## See also

- [Index a repository and ask it questions](../tutorials/index-and-ask.md): a first lesson
- [How to register the MCP server with Claude Code, Cursor and Codex](../how-to/register-the-mcp-server.md)
- [How to answer a question about an older commit](../how-to/answer-a-question-about-an-older-commit.md)
- [How to keep the store healthy](../how-to/keep-the-store-healthy.md)
- [How to contribute a change](../how-to/contribute-a-change.md)
- [How to see why atlas gave an answer](../how-to/see-why-atlas-gave-an-answer.md)
- [How to find the code that cites an ADR](../how-to/find-the-code-that-cites-an-adr.md)
- [How to exclude files from the index](../how-to/exclude-files-from-the-index.md)
- [How to approve a precise command for one repository](../how-to/approve-a-precise-command.md)
- [How to install the gsd-atlas skills](../how-to/install-the-skills.md)
- [How to confirm the environment profile](../how-to/confirm-the-environment-profile.md)
- [How to ask the Guide before a change](../how-to/ask-the-guide-before-a-change.md)
- [How to rate an answer, a feature or a session](../how-to/rate-an-answer.md)
- [How to report a bug](../how-to/report-a-bug.md)
- [How to turn diagnostics on and off](../how-to/turn-diagnostics-on-and-off.md)
- [gsd-atlas MCP reference](mcp.md)
- [gsd-atlas index exclusions reference](index-exclusions.md)
- [gsd-atlas TypeScript support reference](typescript-support.md)
- [gsd-atlas ADR citations reference](adr-citations.md)
- [gsd-atlas alpha limitations reference](alpha-limitations.md)
- [About how the Guide, the hooks and the resident host work together](../explanation/how-the-guide-hooks-and-resident-host-work-together.md)
- [About how freshness and the writer lease work](../explanation/how-freshness-and-the-writer-lease-work.md)
- [About how the precise TypeScript tier works](../explanation/how-the-precise-tier-works.md)
- [About how atlas decides what to trust and what it never sends](../explanation/how-atlas-decides-what-to-trust.md)
