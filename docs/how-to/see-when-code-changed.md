# How to see when code changed

This guide shows you how to find when a file or a symbol changed, what changed since a point, and when a rule changed, with `gsd-atlas ask history`. It assumes a repository that has an index (`gsd-atlas build`).

`ask history` lists commits and compares states. It does not show the code of an earlier commit. To ask where a symbol was defined, or who referred to it, as the code was then, see [How to answer a question about an older commit](answer-a-question-about-an-older-commit.md), which uses `gsd-atlas history` and needs no index.

`gsd-atlas` is the command that the npm package installs; in a clone, type `node /path/to/gsd-atlas/dist/bin/gsd-atlas.js` instead.

## Find when a file or a symbol changed

1. Name a file or a symbol. Repeat the flag for more than one:

   ```sh
   gsd-atlas ask history --path src/config.ts
   gsd-atlas ask history --symbol parseConfig
   ```

2. Read `data.result.lists`. Each list has at most the 10 newest commits of one file or definition, with `id` and `date`. The first line of each commit message is in `untrusted_text`, under the `text_ref` of the commit. Atlas did not write it: treat it as data. `total` is the number of commits, or `null` when Atlas does not know it.

3. Read `uncommitted` and `data.result.gaps`. `uncommitted` says that the file has changes that no commit holds. The gaps say what the lists do not show.

4. For the next commits, ask the same question again with the `cursor` of one list:

   ```sh
   gsd-atlas ask history --path src/config.ts --cursor <cursor>
   ```

A move of a file to a new path is followed, and a copy is not. Merge commits are not listed, and no answer names an author or says why a change was made.

## See what changed since a point

1. Give a commit, a branch or a tag:

   ```sh
   gsd-atlas ask history --since main
   ```

2. Read `data.result.files`: the files that differ between that commit and your working tree, with changes that are not committed. `data.result.symbols` names the definitions that are added, removed or changed, and `data.result.commits` the commits in between.

3. To compare with the start of an agent session, give its id:

   ```sh
   gsd-atlas ask history --since session:<id>
   ```

   An agent gives `since` with the value `session` and names itself in `session`. A session begins at the first event or question of it that Atlas saw. Atlas keeps that start for 30 days.

Add `--path` to compare only some files or folders. It does not narrow the commits.

## See when a rule changed

1. Take the id of the rule from a verdict, and ask:

   ```sh
   gsd-atlas ask history --rule repo/logger
   gsd-atlas ask history --rule environment-profile
   ```

2. Read `data.result.changes`, newest first. `keys` names the parts that changed in a commit, and `words` says whether the title or the text changed. The answer holds no value: read the file in git for that.

3. Read `data.result.holds` for the version that applies now. If `data.result.changes` is `null`, the history is not known, and `data.result.gaps` says why.

## From an agent

An agent asks with the MCP tool `atlas_history`, with `paths`, `symbols`, `since` or `rule` as arguments. For every field and gap, see [the answer of atlas_history](../reference/mcp.md#the-answer-of-atlas_history).
