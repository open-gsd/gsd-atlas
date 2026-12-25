# How to register the MCP server with Claude Code, Cursor and Codex

This guide registers the `gsd-atlas-mcp` server in the user-level configuration of the coding agents installed on your machine. It assumes an installed package or a built clone, with Node 24.16.0 or newer. `gsd-atlas` is the command that the [npm package](../reference/release-channels.md#channels) installs; in a clone, type `node /path/to/gsd-atlas/dist/bin/gsd-atlas.js` instead.

1. Preview what `init` would do:

   ```sh
   gsd-atlas init --dry-run
   ```

   The output is one JSON envelope. Read `data.hosts`: each entry names an `agent`, the `file` it would change and the `action` it would take (`created`, `updated`, `unchanged`, `skipped` or `refused`). A dry run writes nothing.

2. Register the server:

   ```sh
   gsd-atlas init
   ```

   To register with one agent only, name it; `--agent` is repeatable and takes `claude`, `cursor`, `codex` or `xcode-claude` ([Claude Agent in Xcode](#claude-agent-in-xcode), which a run without `--agent` leaves alone):

   ```sh
   gsd-atlas init --agent cursor
   ```

   Each host is edited in its own file:

   | Agent | File | What `init` writes |
   | --- | --- | --- |
   | `claude` | `~/.claude.json` | `mcpServers["gsd-atlas"]`, only if the file already exists |
   | `cursor` | `~/.cursor/mcp.json` | `mcpServers["gsd-atlas"]`, creating the file if the `~/.cursor` folder exists |
   | `codex` | `~/.codex/config.toml` | the table `[mcp_servers.gsd-atlas]`, creating the file if the `~/.codex` folder exists. With `CODEX_HOME` set, both are under that folder |

   The entry runs the Node executable that ran `init`, with the absolute path of `dist/bin/gsd-atlas-mcp.js` in the package or the clone as its argument. Where the path of that Node names its version, `init` registers a link from your `PATH` that leads to the same Node and does not name the version, such as Homebrew's `bin/node`, when there is one. It takes none that lies in or leads through a git repository, Homebrew's `/opt/homebrew` excepted. When `init` changes an existing file for the first time, it keeps the original beside it as `<file>.gsd-atlas-backup`.

3. Build the repository you want to ask about, before the agent starts. After a registration that is not a dry run, `init` prints a hint like this on stderr when it finds a git repository above the working directory that has no index:

   ```
   gsd-atlas: to index /path/to/atlas-demo, run `gsd-atlas build` inside it
   ```

   In that repository, run:

   ```sh
   gsd-atlas build
   ```

   Only `build` creates an index. It also works while an agent session is open, because the same resident host serves both; see [why](../explanation/how-freshness-and-the-writer-lease-work.md).

4. Check that the registration took. Run `init` again: every host you registered with now reports `unchanged`.

## Claude Agent in Xcode

The place this writes to comes from published documentation. It was tried in a real Xcode on 2026-12-23, on one Mac: Claude Agent listed the Atlas tools after a restart, and `--remove` took the entry out. Whether Xcode's other agent settings stayed the same was not compared. Only the MCP server is registered, with no skills or hooks, and Codex in Xcode is not supported.

Claude Agent in Xcode keeps its own configuration, so register with it by name:

```sh
gsd-atlas init --agent xcode-claude
```

`init` writes `mcpServers["gsd-atlas"]` to `~/Library/Developer/Xcode/CodingAssistant/ClaudeAgentConfig/.claude.json`, only if the `ClaudeAgentConfig` folder exists. Restart Xcode, open a project and ask Claude Agent which tools it has. To take the entry out again:

```sh
gsd-atlas init --agent xcode-claude --remove
```

`init` and `init --remove` without `--agent` write nothing under `~/Library/Developer/Xcode`. See [the CLI reference](../reference/cli.md#claude-agent-in-xcode).

## If a host is skipped

- `not_detected`: neither the config file nor the agent's folder (`~/.claude`, `~/.cursor` or `~/.codex`) exists under your home directory. Nothing was changed; `init` registers only with agents it finds. When no host is found at all, stderr says `gsd-atlas: init: no agent host was found under <home>`.
- `config_not_found`: the `~/.claude` folder exists but `~/.claude.json` does not, and Claude Code creates that file itself. `init` prints a command to register by hand on stderr:

  ```
  claude mcp add --scope user gsd-atlas -- /path/to/node /path/to/gsd-atlas/dist/bin/gsd-atlas-mcp.js
  ```

## If a host is refused

`init` leaves the file untouched, reports `refused` with a reason, and exits 2.

- The file is not valid JSON, its top level is not an object, or `mcpServers` is not an object: fix the file by hand, then run `init` again.
- The Codex file has a `gsd-atlas` table that `init` cannot edit safely as text (the reason names the line): edit that table by hand.
- `config_in_use`: the operating system refused to replace the file, because another program holds it open or its folder is not writable. Close the program or fix the folder permissions, then run `init` again. Nothing was changed.
- `config_changed_during_init`: the file changed while `init` was running. Nothing was written; run `init` again.

## If the clone moved or Node changed

The entry holds two absolute paths, the Node path (`command`) and the path of `gsd-atlas-mcp` (in `args`), and the hooks that run a command, for Claude Code and Codex, hold the Node path and the path of `gsd-atlas`. Both have to outlast a change.

- The Node path survives an upgrade when it does not name a version. To see whether it does, read `command` in the host's file from the table above: a folder such as `26.1.0` or `v24.16.0` in it means the next upgrade can remove it. `init` registers such a path when your `PATH` offers no other link to the running Node that it accepts, for example because your home folder is a git repository; see [which path it registers](../reference/cli.md#the-registered-node-path).
- The path of gsd-atlas is where the package is installed. It does not last with a version manager that keeps global packages in a folder for each Node version, for a package that `npx` ran from its cache, or for a clone that you moved.

When either path no longer works, run `init` again, from the new location or with the new Node: it reports `updated` and rewrites the entry. A Codex hook that changed this way waits to be trusted again with `/hooks`. With a version manager of that kind, install gsd-atlas for the new Node first. For Xcode, run `init --agent xcode-claude` too. An entry written by an earlier `init` gets the current choice of Node path the same way.

## What else `init` does

`init` also sets up, at user scope, what lets Atlas judge an agent's work:

- Where the `~/.claude` folder exists: the two skills and the [hooks for Claude Code](../reference/cli.md#hooks-for-claude-code).
- Where Codex is detected: the two skills in `~/.agents/skills`, and the [hooks for Codex](../reference/cli.md#hooks-for-codex) in `hooks.json` under `$CODEX_HOME`, or under `~/.codex` when that is not set. The MCP entry goes into `config.toml` of the same folder.

`init --remove` takes all of it out again. See [`gsd-atlas init`](../reference/cli.md#gsd-atlas-init). The alpha on npm today, `0.1.0-alpha.0`, sets up less than this; [build from a clone](../../README.md#developer-quickstart) for all of it.

## Trust the hooks in Codex

Codex does not run a new hook until you trust it. `init` says so:

```
gsd-atlas: init codex: open Codex, run /hooks and trust the Atlas entries; they do nothing before that
```

Open Codex, run `/hooks` and trust the Atlas entries. After a later `init` changes an entry, look there again.

## Check that a call arrives

Start a session in the agent, in your repository, then run:

```sh
gsd-atlas status
```

Among its lines, each agent has one. Before any call:

```text
gsd-atlas: Claude Code: not seen yet
gsd-atlas: Codex: not seen yet; it runs a new hook only after it is trusted with /hooks
```

After a call has arrived, the line reads `last seen` and a time. `not seen yet` after a session means that the hooks did not run.

## If you have approved a command with `gsd-atlas allow`

`init` registers the server without `--allow-build`, so the server never runs an approved command. See [How to approve a precise command for one repository](approve-a-precise-command.md).

## If you want to know what the agent can now call

The server offers fourteen tools: `atlas_how`, `atlas_impact`, `atlas_history`, `atlas_check`, `atlas_plan`, `atlas_review`, `atlas_tell`, `code_find`, `code_refs`, `code_context`, `code_impact`, `atlas_status`, `lang_list` and `code_explain`. All are read-only except `atlas_tell`, which records the event it is told. See [the MCP reference](../reference/mcp.md).

For every option and the `init` envelope, see [the CLI reference](../reference/cli.md).
