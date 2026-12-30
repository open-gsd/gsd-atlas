# How to ask the Guide before a change

This guide shows you how to ask what a piece of code is, what rules hold for it and what a change to it reaches, before you make the change, and how to check the change before you commit it. It assumes a repository that has an index (`gsd-atlas build`).

`gsd-atlas` is the command that the npm package installs; in a clone, type `node /path/to/gsd-atlas/dist/bin/gsd-atlas.js` instead.

## Steps

The examples ask about a function named `parseConfig`. Name your own symbol instead.

1. Ask what the code is and what is around it:

   ```sh
   gsd-atlas ask how --symbol parseConfig
   ```

   Read `data.rules` first: what is enforced, each rule with its approved way. `data.optional` is advice and `data.unchecked` names what could not be checked. While the profile is unconfirmed, `data.rules` is empty and `data.enforcement` says that nothing is enforced. Then read `data.result`: the definition, the imports and exports of its file and its direct references, each with a citation. If no definition has the name exactly, the answer lists names near it. Add `--path` to get the rules of one file or folder.

2. Ask what a change reaches:

   ```sh
   gsd-atlas ask impact --symbol parseConfig
   ```

   Read the answer in this order.

   1. `data.result.incomplete`, when it is there: files can be missing from `users`, `tests` or `distant`. Do a text search for the name in each file of `data.result.incomplete.check`. [The reference](../reference/mcp.md#the-incomplete-field) gives each reason. When the line is not there, the list is still not known to be complete: it can miss a use in a file that the index does not hold, such as a shell script or a JSON file.
   2. `data.result.users.items`: the files that use it directly. Each place of a use has a citation. `data.result.targets` holds what the name is.
   3. `data.result.tests.items`: the test files that the change can break. Read `data.result.tests.note`: the list can miss a test.

   `data.result.distant.items` lists the files that use it through other files, `data.result.subsystems.items` names the packages or folders that those files are in, and `data.result.sdk.items` lists the SDK symbols that the files of the targets and of their direct users use, each with its facts. `data.result.gaps` says what the answer lacks. With `--path` and no `--symbol`, the question is about the file.

3. If several definitions have the name, pick one by its file:

   ```sh
   gsd-atlas ask impact --symbol parseConfig --path src/config.ts
   ```

   Without `--path`, `how` answers about one definition and lists the others in `data.result.alternatives`, and `impact` takes all of them as targets, lists them in `data.result.targets` and has the gap `ambiguous`.

To ask about several symbols at once, repeat `--symbol`. At most 5 are answered, and the budget is 2000 tokens unless you give `--budget`. For `how`, each symbol gets its own entry in `data.result.symbols`, and they share the budget. For `impact`, they are the targets of one answer.

## Check the change before you commit it

1. Make the change, and ask for it to be checked:

   ```sh
   gsd-atlas ask check
   ```

   The working tree is compared with the last commit. Add `--path` to hear about some files only.

2. Read `data.result.verdict`. With `redirect`, change the code the way `data.approved_way` says, for the reasons in `data.facts`, and ask again. Asking is not counted, so ask as often as you like.

3. Before you read `proceed` as clean, read `data.unchecked` and `data.result.not_read`: what is listed there was not judged.

The check gives the verdict that the commit hook and CI give. For a rule that needs the linter it runs your project's ESLint, and only while the ESLint config files are those of the last commit; see [rules that need the linter](../reference/mcp.md#rules-that-need-the-linter). An agent can also pass `base`, to compare with the merge base of a branch, and `include_older`, to list the breaks that were there before; the command has no flag for either.

## From an agent

An agent asks the same questions with the MCP tools `atlas_how`, `atlas_impact` and `atlas_check`, with `symbols` and `paths` as arguments. Before it writes a change, it can give `atlas_impact` the new text of the files in [`pending`](../reference/mcp.md#content-that-is-not-written). To ask when the code changed, see [How to see when code changed](see-when-code-changed.md). The `gsd-atlas` skill tells an agent when to ask. See [How to register the MCP server](register-the-mcp-server.md) and [How to install the gsd-atlas skills](install-the-skills.md).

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
- `data.result` is `null` for `how`: the question named no symbol. Name one with `--symbol`. For `impact`, the gap `no_target` says that the question named no symbol and no path. No back-end reads the words of `--question` yet.
- `linter_config_not_committed` in `data.unchecked`: an ESLint config file is not that of the last commit, or could not be compared. The commit hook and CI judge those rules.
- `not_built`: `plan` and `review` are not built yet. Read the code, or ask a person.

For every argument and field, see [the intent tools](../reference/mcp.md#the-intent-tools) and [`atlas_tell`](../reference/mcp.md#atlas_tell).
