---
phase: 04-resident-guide-hook-path-and-environment-profile
plan: 14
subsystem: cli
tags: [init, codex, xcode, skills, mcp]

requires:
  - phase: 04-13
    provides: SkillTarget, data.files[], Target.remove, the skills installer
provides:
  - init copies Atlas's two skills to ~/.agents/skills where Codex is detected
  - init --agent xcode-claude registers the MCP server with Claude Agent in Xcode, only when named
affects: [04-16, phase-04-verification]

actuals:
  tokens: 8634
  tasks: 3
  commits: 4
commits: 4
plan_head_before: 1577e805d1d6c8257682a82698c4aa11c070e93a
plan_head_after: 2f695c02819f9275586bcaa17d131c34e2ff5698

tech-stack:
  added: []
  patterns:
    - "A Target names its own skill folder; init installs skills for every selected target that has one"
    - "A Target marked onlyWhenNamed is left out of the default set; a run without --agent reads it and writes nothing"

key-files:
  created:
    - src/cli/init-xcode.test.ts
  modified:
    - src/cli/init-targets.ts
    - src/cli/init-skills.ts
    - src/cli/init.ts
    - src/cli/tool-commands.ts
    - src/bin/gsd-atlas.ts
    - src/cli/init.test.ts
    - src/cli/init-skills.test.ts
    - docs/reference/cli.md
    - docs/reference/alpha-limitations.md
    - docs/how-to/register-the-mcp-server.md
    - docs/how-to/install-the-skills.md

key-decisions:
  - "Codex skills go to ~/.agents/skills, the user location OpenAI's documentation names"
  - "Claude Agent in Xcode is built from published documentation, written only on --agent xcode-claude (team decision)"
  - "Xcode gets the MCP server only; no Xcode skills or hooks and no Codex in Xcode"
  - "The settings_in_repository refusal for a symlinked settings.json stays (team confirmed, 2026-12-22)"

requirements-completed: [INTG-06]

coverage:
  - id: D1
    description: "init installs Atlas's skills for Codex at user scope, a second run changes nothing, --remove takes only Atlas's folders"
    requirement: "INTG-06"
    verification:
      - kind: integration
        ref: "src/cli/init.test.ts#codex gets the skills at user scope"
        status: pass
    human_judgment: false
  - id: D2
    description: "init --agent xcode-claude registers the MCP server in Xcode's Claude Agent file and --remove takes it out"
    requirement: "INTG-06"
    verification:
      - kind: integration
        ref: "src/cli/init-xcode.test.ts#xcode targets install in the reported layout"
        status: pass
    human_judgment: true
    rationale: "Tested in a temporary home shaped like published documentation; never tried with a real Xcode"
  - id: D3
    description: "A run without --agent writes nothing under Xcode's folder and says what it left there"
    requirement: "INTG-06"
    verification:
      - kind: integration
        ref: "src/cli/init-xcode.test.ts#a plain init and a plain --remove leave the Xcode file byte-identical"
        status: pass
    human_judgment: false

duration: about 25min
completed: 2026-12-22
status: complete
---

# Phase 4 Plan 14: Codex skills and Claude Agent in Xcode Summary

**`gsd-atlas init` now copies Atlas's skills to Codex's user skill folder, and `init --agent xcode-claude` registers the MCP server with Claude Agent in Xcode, untested in Xcode and never part of the default run.**

## Performance

- **Duration:** about 25 min
- **Completed:** 2026-12-22
- **Tasks:** 3 (Task 2 was answered before execution and changed no file)
- **Files modified:** 12

## Accomplishments

- Codex: both skills go to `~/.agents/skills/<name>/`. Source: OpenAI, "Build skills", https://developers.openai.com/codex/skills (redirects to https://learn.chatgpt.com/docs/build-skills), read 2026-12-22. CITED, not tried with a real Codex.
- Xcode: new agent id `xcode-claude`, `mcpServers["gsd-atlas"]` in `~/Library/Developer/Xcode/CodingAssistant/ClaudeAgentConfig/.claude.json`, with absolute paths for node and the entry file. Nothing is written without the `ClaudeAgentConfig` folder.
- `init` and `init --remove` without `--agent` write nothing under Xcode's folder. They say on stderr how to ask for Xcode, that its entry is out of date, that the entry is still there (`--remove`), or that the file could not be checked.
- The init output and the user docs say the Xcode part is based on published documentation and has not been tested in Xcode. A change tells the person to restart Xcode.

## Task Commits

1. **Task 1 (tracer): Codex skills** - `97d708c` (test), `70e0477` (feat). The tracer gate re-ran the verify command and passed (149 tests).
2. **Task 2: Xcode layout checkpoint** - no commit; answered below.
3. **Task 3: Xcode target** - `d389805` (test), `2f695c0` (feat).

## TDD Gate Compliance

Both TDD tasks have a RED commit before the GREEN commit. `check tdd-red-evidence` returned `RED_EVIDENCE_OK` for each.

- **Task 1 RED:** `codex gets the skills at user scope` failed on the planned assertion (`data.files` was empty, two created skill files expected); 122 pass, 2 fail. The case for "not detected or refused" passed before the change, as a negative case does.
- **Task 3 RED:** `xcode targets install in the reported layout` failed on the exit code assertion with `unknown agent "xcode-claude"`; 0 pass, 8 fail. A first run failed on a JSON parse of empty output, so the test helper was changed and RED was recorded again.

## Team decisions

### Xcode agent configuration layout (INTG-06)

Credited to the Open GSD team, 2026-12-22.

1. To the request for a test on a Mac, verbatim: "research xcode doumentation to understand this, do not want to modify my configuration while its in use by another project"
2. After the research, to "How should plan 04-14 handle Xcode?", verbatim: "Build it, only on request (Recommended)". That option read: "The executor adds Claude Agent in Xcode (MCP server only), based on GitHub's guide. `gsd-atlas init` writes there only when a person names Xcode explicitly, so an ordinary init never touches it. The docs say it is untested. Skills, hooks and Codex in Xcode stay recorded gaps."

This replaces Task 3's precondition (a reply from a real Mac) and its "detected means installed" behaviour.

**The listing on record (04-CONTEXT.md)**, reported 2026-12-22 from a Mac with Xcode 27.3 (27C47), under `~/Library/Developer/Xcode/CodingAssistant/`:

| Folder | Found |
|--------|-------|
| `ClaudeAgentConfig` | `.claude.json` (its top-level `mcpServers` is empty), `backups/`, `sessions/`, and one third-party skill linked directly at the top level. No `settings.json`, no `skills/` folder. |
| `codex` | Does not exist. |

**Research, with its limits.** The listing's top-level `mcpServers` key fits GitHub's guide but does not prove Xcode reads it.

| Source | What it gives | Limit |
|--------|---------------|-------|
| Apple, https://developer.apple.com/documentation/xcode/extending-and-customizing-agents | Names the folders `ClaudeAgentConfig` and `codex`; MCP servers and own skills can be added | No file names. Hooks are not mentioned. |
| GitHub, `docs/installation-guides/install-xcode.md` and `install-claude.md` in `github/github-mcp-server` | `.claude.json` with top-level `mcpServers` for Claude Agent, `config.toml` for Codex, minimal `PATH`, restart Xcode | A third party's guide. Read again during execution, 2026-12-22. |
| https://fatbobman.com/en/posts/xcode-263-claude/ (Xcode 26.3 RC) | The author tested MCP; community source for `ClaudeAgentConfig/skills` | Describes MCP under `projects -> path -> mcpServers`, which conflicts with GitHub's guide. |
| https://developer.apple.com/forums/thread/814973 | One user reports that Xcode rewrites the Codex `config.toml` | Seen only as a search summary; not read directly. |

### Hook token and a symlinked settings.json

The `settings_in_repository` refusal that plan 04-13 added stays as it is. The team confirmed it on 2026-12-22.

## Gaps

For the phase verifier. INTG-06's Xcode part is not proven.

- **Claude Agent in Xcode is untested on a real Xcode.** The file and key come from published documentation.
- **Xcode skills and hooks have no confirmed location.** Neither is written.
- **Codex in Xcode is not built.** The `codex` folder did not exist on the Mac that was checked.
- **The Task 3 human check was not run:** on a Mac, run `gsd-atlas init --agent xcode-claude`, restart Xcode, open a project and ask Claude Agent which tools it has. It is in `.planning/WINDOWS.md` as an open `unrun-verify` entry.
- Also untested: whether the MCP server, started with Xcode's short `PATH`, finds the other programs it runs. Only node and the entry file are given as absolute paths.

## Decisions Made

- The package's skills folder for hosts other than Claude Code is `InitEnvironment.skillsSource`; `ClaudeInstall.skillsDir` is unchanged.
- `init` creates `.claude.json` when only the `ClaudeAgentConfig` folder exists. It never creates the folder.
- A plain run stays silent about Xcode when its entry is already current.

## Deviations from Plan

**Team decision applied over the plan text**

- One agent id, `xcode-claude`; no `xcode-codex`, no Xcode skills or hooks, so `init-hooks.ts` is unchanged.
- `xcode-claude` is written only when named, not whenever detected.
- Task 3's commit subject is "init registers Atlas with Claude Agent in Xcode on request", because the plan's subject names Codex, which is not built.

**Changes beyond the plan's file list**

- `tool-commands.ts` (usage text), `bin/gsd-atlas.ts` (`skillsSource`), and four documentation pages.
- `installSkills` and `removeSkills` take the skill folder in place of `home` and `target`; `SkillTarget` is gone. Their tests changed the call, not the assertions.
- The usage-text assertion in `init.test.ts` includes `xcode-claude`.

**Total deviations:** no Rule 1 to 4 fixes; the changes above follow the team's decision.

## Threat notes

- T-04-43 (a guessed file breaking Xcode's setup): the plan's mitigation was no write until a person reports the layout. By the team's decision it is now write only on request, with parse, foreign entries kept, backup and rename. The residual risk is that the documented layout is wrong for this Xcode.
- The one-time backup `.claude.json.gsd-atlas-backup` sits in Xcode's folder and holds whatever the person's file held. `--remove` leaves it, as for the other hosts.

## Verification

- `node --test src/cli/init-xcode.test.ts src/cli/init.test.ts src/cli/init-hooks.test.ts src/cli/init-skills.test.ts src/cli/init-toml.test.ts`: 180 pass, 0 fail.
- `node --test scripts/docs-reference.test.ts`: 28 pass, 0 fail.
- `npm test`, with a temporary `HOME`: exit 0; 5444 tests, 5441 pass, 0 fail, 3 skipped.
- `npm run lint`, `npm run typecheck`, `npm run schema:check`: exit 0.
- No test or manual run read or wrote a real agent configuration folder.

## Issues Encountered

- A source-read guard blocked shell reads and searches of indexed source; reads went through CodeGraph, after building an index in the worktree. A few test and documentation edits were made by small scripts.

## Known Stubs

None.

## User Setup Required

None.

## Other work noticed, left alone

- Where `~/.claude/skills` is itself a link to `~/.agents/skills`, `--remove` for either host removes the folders both read.
- INTG-06 is left unchecked in `REQUIREMENTS.md`; whether it can close with the gaps above is for the orchestrator and the verifier.

## Next Phase Readiness

- 04-16 and the phase verifier read the Gaps section above.

## Self-Check: PASSED

The new test file and this summary exist, and the four task commits are ancestors of HEAD.
