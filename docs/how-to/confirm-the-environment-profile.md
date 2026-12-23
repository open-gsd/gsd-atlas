# How to confirm the environment profile

This guide shows you how to review the environment profile that gsd-atlas proposes for a TypeScript repository, and how to confirm it. It assumes a git repository and a terminal. It needs no index.

`gsd-atlas` is the command that the npm package installs; in a clone, type `node /path/to/gsd-atlas/dist/bin/gsd-atlas.js` instead.

## Steps

1. In the repository, read the proposal. Each field comes with the file and the key it was read from:

   ```sh
   gsd-atlas profile
   ```

   For a repository whose `package.json` declares a Node floor and TypeScript, with a `tsconfig.json` and no installed packages, the report is:

   ```text
   Environment profile proposed from the files of this repository:
     node_floor: "24.16.0"
       from "package.json" engines.node: ">=24.16.0"
     node_line: unknown
     typescript: declared, not installed
       from "package.json" devDependencies.typescript: "6.0.3"
     types_node: unknown
     ts_target: "es2023"
       from "tsconfig.json" compilerOptions.target: "es2023" (through "tsconfig.json")
     ts_lib: ["es2023"]
       from "tsconfig.json" compilerOptions.lib: ["es2023"] (through "tsconfig.json")
     rule_packs: []
   Status: unconfirmed - Atlas is advising only
   ```

   A field with no source reads `unknown`: Atlas does not guess. `declared, not installed` means that `package.json` names a package that is not installed. If the report has a `Conflicts` part, two of your files disagree, and you decide which is right.

2. If a value is wrong, correct the file it comes from. For `node_floor`, `ts_target`, `ts_lib` and `rule_packs` you can instead give a value at the next step, with `--set <field>=<value>`. A value given that way is not carried forward to a later confirmation.

3. Confirm the profile:

   ```sh
   gsd-atlas profile confirm
   ```

   Read the text that will be written. Then type your reviewer id and press Enter. Enter alone cancels and writes nothing.

4. Commit `okf/atlas/environment-profile.md` and have it reviewed in a pull request. Confirming writes no other file in your working tree.

5. Check the result:

   ```sh
   gsd-atlas profile
   ```

   The last line is `Status: confirmed`. If you used `--set`, the report also lists where the confirmed value differs from what your files say.

## If the status is `changed`

A value that the profile was read from differs from what was confirmed. The confirmed profile still applies until a person confirms again. Read the difference in the report, then repeat steps 3 to 5.

## If the status is `unconfirmed` after an edit of the written file

The report gives a reason, such as `edited_after_confirmation`. Do not edit the file by hand. Confirm again, with steps 3 to 5.

If `profile` and `profile confirm` both refuse with `existing_unreadable`, Atlas cannot read the edited file. Restore `okf/atlas/environment-profile.md` from git, or delete it, and then confirm again.

## If the command says it needs a terminal

`profile_needs_terminal` means that standard input, standard output or standard error is not a terminal. A person must run `gsd-atlas profile confirm`. An agent's ordinary shell cannot, and no MCP tool does it.

## What confirming changes

`advising_only` becomes `false`, and the Claude Code hook stops adding its line about the profile before an edit. Nothing blocks an edit, because no rules exist yet.

For the fields, the accepted values and the exit codes, see [`gsd-atlas profile`](../reference/cli.md#gsd-atlas-profile) and [`gsd-atlas profile confirm`](../reference/cli.md#gsd-atlas-profile-confirm).
