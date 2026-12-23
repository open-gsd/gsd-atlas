# How to ask the Guide before a change

This guide shows you how to ask what a piece of code is and what a change to it reaches, before you make the change. It assumes a repository that has an index (`gsd-atlas build`).

`gsd-atlas` is the command that the npm package installs; in a clone, type `node /path/to/gsd-atlas/dist/bin/gsd-atlas.js` instead.

## Steps

The examples ask about a function named `parseConfig`. Name your own symbol instead.

1. Ask what the code is and what is around it:

   ```sh
   gsd-atlas ask how --symbol parseConfig
   ```

   Read `data.result`: the definition, the imports and exports of its file and its direct references, each with a citation. If no definition has the name exactly, the answer lists names near it. `data.rules` is empty and `data.approved_way` is `null`, because no rules exist yet.

2. Ask what a change reaches:

   ```sh
   gsd-atlas ask impact --symbol parseConfig
   ```

   `data.result` lists the callers, referrers and importing files that depend on the symbol.

3. If several definitions have the name, pick one by its file:

   ```sh
   gsd-atlas ask impact --symbol parseConfig --path src/config.ts
   ```

   Without `--path`, `how` answers about one definition and lists the others in `data.result.alternatives`, and `impact` starts from all of them and lists them in `data.result.seeds`.

To ask about several symbols at once, repeat `--symbol`. Each gets its own entry in `data.result.symbols`. At most 5 are answered, and they share the budget, which is 2000 tokens unless you give `--budget`.

## From an agent

An agent asks the same questions with the MCP tools `atlas_how` and `atlas_impact`, with `symbols` and `paths` as arguments. The `gsd-atlas` skill tells an agent when to ask. See [How to register the MCP server](register-the-mcp-server.md) and [How to install the gsd-atlas skills](install-the-skills.md).

## If you want the verdict on an action

Tell the Guide what you are about to do. Write the event to a file, here `event.json`. `worktree` is the absolute path of your repository:

<!-- verified-by: code: src/guide/schema.ts -->
```json
{
  "id": "edit-config-1",
  "kind": "before_action",
  "action": "edit",
  "session": {
    "surface": "terminal",
    "session_id": "demo",
    "caller": "person",
    "worktree": "/path/to/your/repository"
  },
  "paths": ["src/config.ts"]
}
```

```sh
gsd-atlas tell --event event.json
```

An agent sends the same fields to the `atlas_tell` tool. The answer for a repository with no confirmed profile is:

<!-- verified-by: cli: gsd-atlas tell --event event.json -->
```json
{"schema":"gsd-atlas.verdict/1","ok":true,"data":{"kind":"proceed","degraded":["no_rules","profile_unconfirmed"],"profile":{"status":"unconfirmed","advising_only":true}},"diagnostics":[],"degraded":["no_rules","profile_unconfirmed"]}
```

The verdict is `proceed` with `no_rules`. `profile_unconfirmed` stays in it until a person [confirms the environment profile](confirm-the-environment-profile.md). If you send the same `id` again in the same session, you get the first verdict again, so give each new action a new `id`.

## If the answer is weaker than you need

- `not_indexed`: the repository has no index. Run `gsd-atlas build`.
- `no_rules` with `data.result` `null`: the question named no symbol. Name one with `--symbol`. No back-end reads the words of `--question` yet.
- `not_built`: `history`, `check`, `plan` and `review` are not built yet. Read the code, or ask a person.

For every argument and field, see [the intent tools](../reference/mcp.md#the-intent-tools) and [`atlas_tell`](../reference/mcp.md#atlas_tell).
