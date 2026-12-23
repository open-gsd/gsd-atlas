# How to install the gsd-atlas skills

This guide gives your agent the Agent Skills that ship with gsd-atlas. It assumes a clone of gsd-atlas or an installed package, and Claude Code. `gsd-atlas init` copies both skills for Claude Code where the `~/.claude` folder exists, and into `~/.agents/skills` where Codex is detected, so the steps below are for installing one by hand, for example into one project.

The skills in the package:

| Skill | What it is for |
| --- | --- |
| `gsd-atlas` | Use gsd-atlas to ask Atlas before planning a change, before editing a file and before using an SDK symbol, then follow the answer. |
| `gsd-atlas-module-author` | Walks a contributor through writing a gsd-atlas language module: the atlas-lang.json manifest, the three query files (tags.scm, refs.scm, imports.scm), fixtures with golden files, the grammar lock and the parse-error budget, using the built-in TypeScript module as the worked example. |

`gsd-atlas-module-author` is marked `disable-model-invocation: true` in its front matter. Each skill is one folder with a `SKILL.md`.

1. Find the skills. They ship inside the [npm package](../reference/release-channels.md#channels) under `skills/`; in a clone they are in the repository's `skills/` folder. After a global install, `npm root -g` prints the folder that holds global packages, and the skills are in `@opengsd/gsd-atlas/skills` below it.

2. Copy the folder of the skill you want to your personal skills folder. Claude Code reads a personal skill from `~/.claude/skills/<skill name>/SKILL.md`. In the commands below, `/path/to/gsd-atlas` is your clone, or the `@opengsd/gsd-atlas` folder of a global install:

   ```sh
   mkdir -p ~/.claude/skills
   cp -R /path/to/gsd-atlas/skills/gsd-atlas ~/.claude/skills/gsd-atlas
   ```

3. Start a new Claude Code session, so that it loads the skill.

## If you want to load the skill for one run only

Claude Code loads a plugin directory with `--plugin-dir`, so a headless run needs no copy into your skills folder. Make a folder with a manifest and the skill:

```sh
mkdir -p /path/to/atlas-plugin/.claude-plugin /path/to/atlas-plugin/skills
cp -R /path/to/gsd-atlas/skills/gsd-atlas /path/to/atlas-plugin/skills/gsd-atlas
```

Write the manifest to `/path/to/atlas-plugin/.claude-plugin/plugin.json`:

<!-- verified-by: code: scripts/eval/arms.ts -->
```json
{
  "name": "gsd-atlas-local",
  "version": "0.0.0",
  "description": "The gsd-atlas skill."
}
```

Then start Claude Code with the folder:

```sh
claude --plugin-dir /path/to/atlas-plugin
```

The skill is listed under the plugin's name, here as `gsd-atlas-local:gsd-atlas`. The retired evaluation of gsd-atlas built the same kind of folder with the plugin name `gsd-atlas-eval`, so there it loaded as `gsd-atlas-eval:gsd-atlas`.

## If the agent is not Claude Code

For Codex, `gsd-atlas init` uses `~/.agents/skills/<skill name>/SKILL.md`, the user skill folder that OpenAI's [Codex documentation](https://developers.openai.com/codex/skills) names (read 2026-12-22); copy the folder there to install one by hand. This guide gives no folder for other agents. The skill is a `SKILL.md` file with a name and a description in its front matter; see your agent's own documentation for where it reads skills from.

## If you want the server too

The skills describe the tools of the MCP server, so register it as well: [How to register the MCP server with Claude Code, Cursor and Codex](register-the-mcp-server.md).

For what the tools return, see [the MCP reference](../reference/mcp.md).
