---
phase: quick-261223-gds
plan: 01
type: execute
wave: 1
depends_on: []
files_modified:
  - CHANGELOG.md
  - README.md
  - package.json
  - skills/gsd-atlas/SKILL.md
  - scripts/docs-reference.test.ts
  - okf/decisions/alpha-verdict-ci-gates.md
  - docs/AGENT-INTEGRATION.md
  - docs/tutorials/index-and-ask.md
  - docs/how-to/answer-a-question-about-an-older-commit.md
  - docs/how-to/approve-a-precise-command.md
  - docs/how-to/ask-the-guide-before-a-change.md
  - docs/how-to/confirm-the-environment-profile.md
  - docs/how-to/contribute-a-change.md
  - docs/how-to/exclude-files-from-the-index.md
  - docs/how-to/find-the-code-that-cites-an-adr.md
  - docs/how-to/install-the-skills.md
  - docs/how-to/keep-the-store-healthy.md
  - docs/how-to/rate-an-answer.md
  - docs/how-to/register-the-mcp-server.md
  - docs/how-to/release-an-alpha.md
  - docs/how-to/report-a-bug.md
  - docs/how-to/see-why-atlas-gave-an-answer.md
  - docs/how-to/turn-diagnostics-on-and-off.md
  - docs/reference/adr-citations.md
  - docs/reference/alpha-limitations.md
  - docs/reference/cli.md
  - docs/reference/index-exclusions.md
  - docs/reference/mcp.md
  - docs/reference/release-channels.md
  - docs/reference/typescript-support.md
  - docs/explanation/how-atlas-decides-what-to-trust.md
  - docs/explanation/how-freshness-and-the-writer-lease-work.md
  - docs/explanation/how-the-guide-hooks-and-resident-host-work-together.md
  - docs/explanation/how-the-precise-tier-works.md
files_deleted:
  - docs/how-to/run-the-measured-gates-locally.md
autonomous: true
requirements: []

estimate:
  tokens: 210000
  raw_tokens: 210000
  tasks: 3
  confidence: low

must_haves:
  truths:
    - "A person who opens README.md learns what Atlas does today: the code map, the Guide, one resident host for each user, the environment profile and the hooks that init installs, and that no rules and no SDK facts exist, so nothing blocks an edit."
    - "CHANGELOG.md has one entry, for 0.1.0-alpha.0, that names every command and all fourteen tools and says that atlas_tell writes."
    - "No user page tells a reader to run the retired evaluation or its gates, or says that the evaluation blocks development."
    - "A person can follow a guide to confirm the environment profile, and another to ask the Guide before a change from the command line and from an agent."
    - "A person can read why the Guide advises only, why the hooks fail open and why there is one host."
    - "The tutorial's outputs are those of a fresh build of a commit in this repository's history."
    - "A reader who installed from npm and a reader who works in a clone can both follow every guide."
    - "A maintainer can follow the release guide from its first line, whether or not a setup step was done before."
    - "The tarball that would be published passes release-check, and the installed copy answers --version, init --dry-run, build and ask."
    - "Nothing was published, tagged, pushed or changed on GitHub."
  artifacts:
    - path: "CHANGELOG.md"
      provides: "The single 0.1.0-alpha.0 entry"
      contains: "## [0.1.0-alpha.0] - 2026-12-23"
    - path: "docs/how-to/confirm-the-environment-profile.md"
      provides: "Guide to review and confirm the environment profile"
      contains: "# How to confirm the environment profile"
    - path: "docs/how-to/ask-the-guide-before-a-change.md"
      provides: "Guide to ask and tell from the command line and from MCP"
      contains: "# How to ask the Guide before a change"
    - path: "docs/explanation/how-the-guide-hooks-and-resident-host-work-together.md"
      provides: "Why the Guide advises only, fails open and has one host"
      contains: "# About how the Guide, the hooks and the resident host work together"
    - path: "docs/tutorials/index-and-ask.md"
      provides: "Replayed tutorial"
      contains: "<!-- replayed: 2026-12-23 at "
    - path: "docs/how-to/release-an-alpha.md"
      provides: "Release steps that check first"
      contains: "npm-publish"
  key_links:
    - from: "README.md"
      to: "docs/how-to/confirm-the-environment-profile.md"
      via: "relative link in Where to go"
      pattern: "docs/how-to/confirm-the-environment-profile\\.md"
    - from: "README.md"
      to: "docs/how-to/ask-the-guide-before-a-change.md"
      via: "relative link in Where to go"
      pattern: "docs/how-to/ask-the-guide-before-a-change\\.md"
    - from: "README.md"
      to: "docs/explanation/how-the-guide-hooks-and-resident-host-work-together.md"
      via: "relative link in Where to go"
      pattern: "docs/explanation/how-the-guide-hooks-and-resident-host-work-together\\.md"
    - from: "scripts/docs-reference.test.ts"
      to: "docs/reference/alpha-limitations.md"
      via: "PLATFORM_SENTENCES holds the Platforms entry word for word"
      pattern: "Continuous integration runs no Windows job"
    - from: "scripts/release-check.ts"
      to: "CHANGELOG.md"
      via: "dated heading for the package.json version"
      pattern: "## \\[0\\.1\\.0-alpha\\.0\\] - "
---

<objective>
Bring every user document to what Atlas does today, and make the 0.1.0-alpha.0 release ready for a maintainer to run.

Purpose: the documents stop at October. They leave out the Guide, the resident host, the environment profile and the hooks, they send readers to scripts that no longer exist, and they present a retired evaluation as a gate.
Output: corrected pages, three new pages, one deleted page, one changelog entry, and a rehearsed tarball. Nothing is published.
</objective>

<execution_context>
@.claude/gsd-core/workflows/execute-plan.md
@.claude/gsd-core/templates/summary.md
</execution_context>

<context>
@.planning/STATE.md
@.claude/CLAUDE.md

Rules for all three tasks:

- **Four executors, one part each.** Task 1 runs first (12 files, about 50k tokens). Task 2 is then split between two executors that run at the same time and touch separate files:
  - *Part 2A* (about 70k tokens): the replay and docs/tutorials/index-and-ask.md; the three new pages; README.md; docs/AGENT-INTEGRATION.md; and only the "See also" lists of docs/reference/cli.md and docs/reference/mcp.md.
  - *Part 2B* (about 80k tokens): everything else in Task 2, with its own temporary repository for the samples: the wording for npm and clone in the guides, the two explanation pages, the other changes in cli.md and mcp.md, and the accuracy pass. It does not touch the files of part 2A and does not link to the new pages. It checks the tutorial's row of the table by reading only.
  Task 3 runs last (about 30k tokens). Each executor works in its own worktree that starts from the merged result before it, commits its work before it finishes, and writes its notes to `261223-gds-NOTES-<1|2A|2B>.md` in this quick task's folder, committed. The executor of Task 3 joins the notes into the summary and removes the note files.
- **Prepare only.** No publish without `--dry-run`, no git tag, no push, no GitHub setting, no workflow run. The version stays 0.1.0-alpha.0.
- **Isolation.** Run every `init`, `build`, `ask`, `profile` or other Atlas command that can start a host with a temporary `HOME` made with `mktemp -d`, with `GSD_ATLAS_USER_DIR`, `GSD_ATLAS_STORE_DIR`, `GSD_ATLAS_STATE_DIR`, `XDG_CACHE_HOME`, `XDG_STATE_HOME` and `XDG_CONFIG_HOME` unset. Before the first command, write a `config.json` with `host.hookPort` set to a free port between 20000 and 32767 into `.config/gsd-atlas/` of that home, because the default port 46375 (`src/host-transport/defaults.ts:47`) belongs to the person's own host. Never read or write the real agent settings or `~/Library/Developer/Xcode`. Never touch another folder under `~/projects`.
- **Stopping a host.** Stop only the host started here. Take its pid from `data.guide.host.pid` of `status --json` in that temporary home, check that the command line of that pid holds the temporary folder's path or this checkout's `dist`, then send it SIGTERM. Never select a process by name.
- **Memtrace.** Never run a `memtrace` command, a request to ports 3030 or 3031, or a process command that names one of its processes.
- **Diataxis.** One type for each page. Link instead of repeating. No empty page or section. Rules: `~/.claude/skills/writing-docs-with-diataxis/SKILL.md` and its `references/types.md`.
- **Wording.** Plain, short sentences. No claim beyond the code. No person's name or handle, no Apple or vendor text, no goal as a date, no version pin of gsd-core or Warden. The PRD and the ADRs are open proposals: do not edit them, and do not call one accepted, settled or final. The retired evaluation is not run or extended.
- **Pins.** `scripts/docs-reference.test.ts` checks README and the four folders. It forbids phase numbers, plan ids, `D-nn` ids, requirement ids, issue numbers, home and temporary paths, and words of ratification outside README and the limitations page. Each `json` fence must be one JSON value with a `verified-by` marker directly above it; use a `text` fence for anything else. Every sentence that names Windows needs one of the words the test lists, such as "not supported" or "postponed". Change a test only where this plan says so, and never weaken one.
- **Reading code.** Use `codegraph explore "<names>"` or `codegraph node -f <file> --offset N --limit N` for source files. In a worktree, run `codegraph init -y` first if `.codegraph/` is missing.
- **Install.** If `node_modules/` is missing in this checkout, run `npm ci --ignore-scripts`. Add no dependency.
</context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: The release-facing pages say what is true today</name>
  <files>scripts/docs-reference.test.ts, CHANGELOG.md, README.md, package.json, skills/gsd-atlas/SKILL.md, okf/decisions/alpha-verdict-ci-gates.md, docs/how-to/run-the-measured-gates-locally.md (deleted), docs/how-to/contribute-a-change.md, docs/how-to/release-an-alpha.md, docs/reference/alpha-limitations.md, docs/reference/release-channels.md, docs/reference/cli.md</files>
  <read_first>scripts/docs-reference.test.ts, .github/workflows/release.yml, .github/workflows/ci.yml, src/cli/tool-commands.ts, docs/PRD.md section 11 (table, the "Retire." row) and section 13</read_first>
  <behavior>
    - The Platforms pin and the contribute pin say that continuous integration runs no Windows job. Both cases fail before the pages change.
    - A guide may show `gsd-atlas profile confirm --set ts_target=es2024`: no problem is reported.
    - `gsd-atlas profile --set ts_target=es2024` is still reported, and so is `gsd-atlas profile confirm --json`.
    - `gsd-atlas lang nothing` is still reported as an unknown command.
  </behavior>
  <action>
**Test first (scripts/docs-reference.test.ts).** Make three edits, run the file and see the first two fail.

1. `PLATFORM_SENTENCES` becomes: "Windows is not supported in the alpha. gsd-atlas is built and tested on macOS and Linux. Continuous integration runs no Windows job, because Windows is postponed past the alpha. Windows support is planned after the alpha."
2. In the case "platform wording follows the alpha decision", the second contribute fragment becomes: "continuous integration runs no Windows job (Windows is postponed past the alpha)". The fragment "on Linux and macOS run the build" stays.
3. `invocationProblem` treats the first two words as the command name when `COMMANDS` holds a command of that name, as `resolveCommand` in src/cli/tool-commands.ts does; `lang` keeps its two-word form so an unknown `lang` command is still reported. Add a case with the four examples of the behavior block.

Proof for 1 and 2: `ci.yml` has only ubuntu-latest and macos-latest, its comments say Windows is not run, and scripts/ci-config.test.ts asserts it. Leave every other pin alone, including `ALLOWED_INSTALL_COMMANDS`.

**The measured-gates guide.** Delete the file that `files` marks as deleted: its npm scripts are not in package.json. Remove its links in README.md ("Where to go"), docs/how-to/contribute-a-change.md (the paragraph on continuous integration) and docs/reference/cli.md ("See also"). In okf/decisions/alpha-verdict-ci-gates.md remove only the open question about that guide. Change nothing else in that record; scripts/alpha-verdicts.test.ts guards it.

**CHANGELOG.md.** Keep the introduction and an empty `## [Unreleased]`. Keep one entry, headed `## [0.1.0-alpha.0] - 2026-12-23`, because the version was never published. Rewrite its body:

- Opening: the first version on npm, an alpha. Install with `npm install -g @opengsd/gsd-atlas@alpha`. Do not write "the first alpha": a GitHub pre-release `v0.0.1-alpha` exists.
- Added, the command `gsd-atlas`: `find`, `refs`, `context`, `impact`, `explain`, `history`, `health`, `ask`, `tell`, `build`, `maintain`, `status`, `rate`, `init`, `allow`, `diagnostics`, `bug`, `profile`, `profile confirm`, `lang list` and `lang test` (`COMMANDS` in src/cli/tool-commands.ts). Do not say that every command prints JSON: `profile` prints a report unless `--json` is given.
- Added, the MCP server `gsd-atlas-mcp` with fourteen tools: `atlas_how`, `atlas_impact`, `atlas_history`, `atlas_check`, `atlas_plan`, `atlas_review`, `atlas_tell`, `atlas_status`, `code_find`, `code_refs`, `code_context`, `code_impact`, `code_explain`, `lang_list`. All only read, except `atlas_tell`, which records the event it is told (src/guide/tools.ts, src/query/tools.ts).
- Added, the Guide: `ask` and the six intent tools take a question, `tell` and `atlas_tell` take an event and return a verdict. `how` and `impact` answer from the index; the other four intents answer `not_built` (`BUILT_INTENTS` in src/guide/schema.ts, src/guide/ask.ts, src/guide/tell.ts).
- Added, one resident host for each user. It serves the commands, the MCP servers and the Claude Code hooks, starts when one of them needs it, and ends after 30 minutes with no request and no connected Atlas MCP server (src/bin/host-lifetime.ts, docs/reference/cli.md "gsd-atlas status").
- Added, the environment profile: `gsd-atlas profile` proposes it from `package.json`, the `tsconfig` files, `.nvmrc` and the installed packages. Only a person confirms it, at a terminal, and confirming writes `okf/atlas/environment-profile.md` (src/cli/profile.ts, src/rulebook/profile/).
- Added, `gsd-atlas init`: registers the server with Claude Code, Cursor and Codex, and with Claude Agent in Xcode on request; installs three hooks for Claude Code and two skills for Claude Code and Codex; has `--dry-run` and `--remove` (src/cli/init.ts, src/cli/init-hooks.ts, src/cli/init-skills.ts).
- Added, the index: kept fresh as files change, cited by file and line, with TypeScript (`.ts`, `.cts`, `.mts`) and JavaScript (`.js`, `.cjs`, `.mjs`, `.jsx`) modules, built-in exclusions and `.atlasignore`, ADR citations with `--kind adr`, and `history` for the code as of a commit.
- Added, the precise tier: keep the present line about the project's TypeScript 6.x and the shipped 6.0.3 copy.
- Added, feedback: `rate`, `diagnostics` and `bug` stay on this machine; diagnostics are off by default and each data type is approved separately.
- Privacy: indexing and answering use no network, and no telemetry is sent. The host listens for the hook on 127.0.0.1 only.
- Known limits: no rules and no SDK facts exist, so every verdict is `proceed` and nothing blocks an edit; the four intents answer `not_built`; a decision that Atlas is told is not added to a memory (`not_built`, src/guide/tell.ts); hooks exist for Claude Code only; Windows is not supported; a `.tsx` file is not indexed and no Swift module exists; a TypeScript 7.x project is answered by the shipped 6.0.3 compiler and marked `degraded`; no dashboard; no submission of diagnostics; commands, tools and the index format can change between builds, and no release date for a stable version is promised.
- Evaluation, three sentences at most: a registered evaluation was run in the past and its verdict was `MVP not met`; the team has since retired it and it gates nothing; the figures are in the alpha limitations reference. Make no claim of better, cheaper or fewer-token answers.
- Records: the decision records under `docs/adr` are numbered and Proposed. Remove the sentence that calls them drafts.

**README.md** (at most 70 lines). Keep word for word every sentence of the present lines 7, 9 and 11, which the test pins. Add to Status one short paragraph on what works beyond lookups: `gsd-atlas ask` and the `atlas_*` tools let an agent ask the Guide before a change, today with facts from the index for how and impact; one resident host for each user serves the commands, the MCP servers and the Claude Code hooks; `gsd-atlas init` registers the server and installs the hooks and skills; `gsd-atlas profile` proposes the environment profile, which only a person confirms. Add one short paragraph on what is not built: no rules, no SDK facts, and `atlas_history`, `atlas_check`, `atlas_plan` and `atlas_review` answer `not_built`; so Atlas advises and blocks no edit. In the first line of the page, name the Guide in one sentence. The links to the three new pages come in Task 2.

**docs/reference/alpha-limitations.md.**
- Platforms: the new pinned text, word for word.
- Commands and tools: add `profile` and `profile confirm` to the command list.
- Not available: add a bullet "Rules" (no rule pack exists, so every answer has an empty `rules`, every verdict is `proceed`, and nothing blocks an edit, also after a person has confirmed the profile) and a bullet "Four of the Guide's questions" (`atlas_history`, `atlas_check`, `atlas_plan` and `atlas_review`, and the same words of `gsd-atlas ask`, answer `not_built`; a decision told with `atlas_tell` is not added to a memory). Windows stays the first bullet. In "Enforcement", keep the text and drop only what the new bullets now say.
- Privacy: after "opens no network connection ...", add that the resident host listens on 127.0.0.1 for the Claude Code hook.
- Evaluation status: open with: the Open GSD team has retired this evaluation, as the product requirements ([../PRD.md](../PRD.md)) record; it gates nothing, and no workflow or release check runs it. Do not call the PRD accepted. Then keep the quoted line `OVERALL: MVP not met`, the three pinned criterion sentences, the "neither" sentence, the table and the three links, in the past tense. Remove the sentence that says further development is blocked. Add no number: every number in the section must occur in docs/eval/analysis.md.

**docs/reference/release-channels.md.** In the `verify` row remove the pre-registration script, which release.yml does not run, and say that the job summary shows the tarball's SHA-256. "The first alpha is" becomes "The first version on npm is". Then compare every statement of "The release workflow", "The guard" and "The pull request rehearsal" with release.yml and ci.yml, line by line, and correct what differs.

**docs/how-to/release-an-alpha.md.** Restructure "Before the first release" so that each step first says how to check, then what to do if it is missing. The steps must stay true for a reader who finds a step done:
1. Everything the release is to hold is merged to `main`, with the current release.yml, because the workflow packs the branch it runs from. Check: `git fetch origin`, then `git diff --stat origin/main` prints nothing in the commit you want to release.
2. The repository is public. Check: `gh repo view open-gsd/gsd-atlas --json visibility --jq .visibility` prints `PUBLIC`. If not, the present step 2.
3. The environment `npm-publish` exists and has a required reviewer. Check: `gh api repos/open-gsd/gsd-atlas/environments --jq '.environments[].name'`. Create it before the first run, dry run included: GitHub creates an environment that a workflow names and that does not exist (https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments), and nobody has set a reviewer on that one. Keep the present instructions for creating it.
4. You can publish under `@opengsd`, as now.
5. The token for the first publish, as now, needed only while `npm view @opengsd/gsd-atlas version` answers with error E404.

Before "Run a dry run", add the step: set the date in the heading `## [0.1.0-alpha.0] - YYYY-MM-DD` of CHANGELOG.md to the day you publish, and merge that. Say why: `release-check` checks that a date is there and not which one (`checkChangelog` in scripts/release-check.ts). Keep the rest, comparing the inputs and job names with release.yml. State no present state of the repository or of npm on the page.

**docs/how-to/contribute-a-change.md.** Rewrite the paragraph on continuous integration from ci.yml: Node 24.16.0 and 26 on Linux and macOS run the build, the tests and the parse-error budget; Node 24.16.0 on Linux runs lint, typecheck, the schema check, the build and a dry run of the release; the grammar rebuild runs on Linux and macOS; continuous integration runs no Windows job (Windows is postponed past the alpha). Keep the two pinned fragments. Mention no gate.

**package.json**: only `description`, because no SDK facts exist: "A local, cited code map of a TypeScript or JavaScript repository for coding agents, with a command line and an MCP server." Do not touch the version.

**skills/gsd-atlas/SKILL.md**: in "The tools", after the list, add: `atlas_history`, `atlas_check`, `atlas_plan` and `atlas_review` are not built yet and answer `not_built`; that is no answer, so read the code or ask the person. The body stays within 80 lines (scripts/skills.test.ts). Change nothing else.
  </action>
  <verify>
    <automated>node --test scripts/docs-reference.test.ts scripts/alpha-verdicts.test.ts scripts/skills.test.ts scripts/release-check.test.ts scripts/ci-config.test.ts && node scripts/release-check.ts --channel alpha --skip-pack</automated>
    Links to the deleted guide: number of files printed by `git grep -l "run-the-measured-gates" -- README.md CHANGELOG.md docs okf skills scripts` [HEAD=4 EXPECT==0].
    Pre-registration script in the channel page: `grep -c "verify-prereg" docs/reference/release-channels.md` [HEAD=1 EXPECT==0].
    Windows job claims: number of files printed by `git grep -l -e "Windows CI jobs run" -e "Windows jobs run too" -- docs/how-to docs/reference scripts/docs-reference.test.ts` [HEAD=3 EXPECT==0].
  </verify>
  <done>The changelog has one complete entry; README, the limitations, the release pages, the package description and the router skill match the code and the workflows; the gates guide is gone and nothing links to it; the changed pins were seen to fail first.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: The Guide pages exist, the tutorial is replayed and every other page is checked</name>
  <files>docs/how-to/confirm-the-environment-profile.md, docs/how-to/ask-the-guide-before-a-change.md, docs/explanation/how-the-guide-hooks-and-resident-host-work-together.md, README.md, docs/tutorials/index-and-ask.md, docs/AGENT-INTEGRATION.md, docs/reference/cli.md, docs/reference/mcp.md, docs/reference/adr-citations.md, docs/reference/index-exclusions.md, docs/reference/typescript-support.md, docs/explanation/how-atlas-decides-what-to-trust.md, docs/explanation/how-freshness-and-the-writer-lease-work.md, docs/explanation/how-the-precise-tier-works.md, docs/how-to/register-the-mcp-server.md, docs/how-to/install-the-skills.md, docs/how-to/keep-the-store-healthy.md, docs/how-to/see-why-atlas-gave-an-answer.md, docs/how-to/find-the-code-that-cites-an-adr.md, docs/how-to/rate-an-answer.md, docs/how-to/report-a-bug.md, docs/how-to/turn-diagnostics-on-and-off.md, docs/how-to/approve-a-precise-command.md, docs/how-to/answer-a-question-about-an-older-commit.md, docs/how-to/exclude-files-from-the-index.md</files>
  <precondition>Task 1 is committed, so the commit that the tutorial is replayed at is in the history.</precondition>
  <read_first>src/cli/profile.ts, src/rulebook/profile/status.ts, src/guide/ask.ts, src/guide/tell.ts, src/guide/context.ts, src/hook-adapters/claude-code.ts, src/bin/hook-command.ts, src/bin/host-lifetime.ts, docs/reference/cli.md (profile, ask, tell, hook, status, init), docs/reference/mcp.md (The intent tools, atlas_tell)</read_first>
  <behavior>
    - "every page is linked from the readme" fails once the three new pages exist, and passes once README links them.
    - Every command shown in a new guide passes "how-to commands are real".
  </behavior>
  <action>
**Replay first; its outputs feed the other pages.** Make a temporary folder and clone this checkout into it as `gsd-atlas` with a local `git clone`, so that the build is of this branch's HEAD and not of the public `main`. In the clone run `npm ci --ignore-scripts` and `npm run build`. Follow docs/tutorials/index-and-ask.md step by step in a sibling `atlas-demo` with exactly the files it gives, under the isolation rules. Keep the outputs of `profile`, `ask`, `tell` and `health` in the same repository for the pages below, then stop the host.

**docs/tutorials/index-and-ask.md.** Paste the real outputs. Replace the temporary folder by `/path/to` everywhere. The marker becomes `<!-- replayed: 2026-12-23 at <short commit of the clone> -->`. Known changes: the answers of `context` and `impact` now carry `tier`, the ids and nonces differ, and `node --version` prints the version used. Use one consistent answer id in Step 7 (text, command, marker and output). Keep the clone as the one path, and keep the pinned sentences and the build banner. Add one sentence at the start of Step 2: a reader who installed gsd-atlas from npm (link [the release channels](../reference/release-channels.md#channels)) skips the step and types `gsd-atlas` where a command says `node ../gsd-atlas/dist/bin/gsd-atlas.js`. Put no install command on the page. In "Next", link the guide on asking the Guide.

**docs/how-to/confirm-the-environment-profile.md**, "How to confirm the environment profile". For a person with a TypeScript repository and a terminal. Check in the replay whether an index is needed (the errors of `profile` in cli.md do not name `not_indexed`) and say what was seen. Steps:
1. Run `gsd-atlas profile` in the repository and read each field with the file and key it came from. Show a short real report in a `text` fence. A source that is missing gives `unknown`; Atlas does not guess.
2. If a value is wrong, correct the file it comes from. For `node_floor`, `ts_target`, `ts_lib` and `rule_packs`, a value can be given instead with `--set <field>=<value>` at the next step; it is not carried forward to a later confirmation.
3. Run `gsd-atlas profile confirm`, read the text that will be written, type your reviewer id and press Enter. Enter alone cancels and writes nothing.
4. Commit `okf/atlas/environment-profile.md` and have it reviewed in a pull request. It is the one file Atlas writes in a repository.
5. Run `gsd-atlas profile` again: the last line is `Status: confirmed`.
Then short sections: if the status is `changed` (a value the profile was read from differs; the confirmed profile applies until a person confirms again); if it is `unconfirmed` again after an edit of the written file (confirm again, do not edit the file by hand); if the command says it needs a terminal (`profile_needs_terminal`: a person must run it, an agent cannot, and no MCP tool does it). Close with what confirming changes: `advising_only` becomes false and the hook stops adding its line about the profile; nothing blocks an edit, because no rules exist. Link cli.md for the fields and exit codes.

**docs/how-to/ask-the-guide-before-a-change.md**, "How to ask the Guide before a change". Assumes a built index. Steps:
1. `gsd-atlas ask how --symbol parseConfig`: what the code is and what is around it. Read `data.result`. `data.rules` is empty and `data.approved_way` is null, because no rules exist.
2. `gsd-atlas ask impact --symbol parseConfig`: what a change reaches.
3. When several symbols have the name, add `--path <file>` to pick the defining file. To ask about several symbols, repeat `--symbol`; at most 5 are answered, and they share the budget (`--budget`, 2000 by default).
Section "From an agent": the same questions are the tools `atlas_how` and `atlas_impact`, with `symbols` and `paths`; the `gsd-atlas` skill tells an agent when to ask. Link the registration and skills guides.
Section "If you want the verdict on an action": write an event to a file and run `gsd-atlas tell --event event.json`; an agent calls `atlas_tell`. Give one `before_action` event with `id`, `kind`, `action`, `session` (`surface`, `session_id`, `caller`, `worktree`) and `paths`, checked by sending it in the replay, and its real verdict. The verdict is `proceed` with `no_rules`, and `profile_unconfirmed` until a person confirms the profile. The same id returns the first verdict.
Section "If the answer is weaker than you need": `not_indexed` (run `gsd-atlas build`), `no_rules` with a null result (name a symbol; the words of `--question` are read by no back-end yet), `not_built` (`history`, `check`, `plan` and `review`). Link mcp.md for the fields.

**docs/explanation/how-the-guide-hooks-and-resident-host-work-together.md**, "About how the Guide, the hooks and the resident host work together". Discursive, with no steps and no option lists. The records behind it are proposals: say "the record proposes" and link docs/adr/16-host-process-model.md and docs/adr/31-guide-ask-and-tell.md. Cover:
- What the three parts are: the Guide answers questions and judges events; hooks and tools carry them; the host holds the Guide and the store.
- Why one host for each user: the commands, all MCP servers and the hooks reach the same Guide and the same writer, so one event gets one verdict whichever way it arrives, and a build works while agents are open. It is not a system service, and hooks alone do not keep it running.
- Why Atlas only advises today: before a person confirms the profile, it could judge against the wrong environment; and no rules exist yet, so there is nothing to block with. Confirming the profile alone blocks nothing.
- Why the hook never says "allow": an allow would skip the person's own permission question in Claude Code, so a `proceed` stays silent, or adds one line while the profile is unconfirmed.
- Why hooks fail open: an outage of Atlas must not stop a person's work. The price is that an edit can go ahead unchecked, so Claude Code shows the person a failed hook, and Atlas tells the agent at the next session start or compaction. Link cli.md "gsd-atlas status" for the cases it does not record.
- Which two events start a host (session start and compaction), and that the edit hook does not.
Verify each statement in the files of `read_first`; leave out what you cannot find there.

**README.md**: link the two guides under "Do" and the explanation under "Understand". See the readme case of the test fail before adding them. At most 70 lines.

**One wording for npm and clone.** In the nine guides that say `gsd-atlas` stands for `node /path/to/gsd-atlas/dist/bin/gsd-atlas.js`, or that type that path, use: `gsd-atlas` is the command that the npm package installs; in a clone, type `node /path/to/gsd-atlas/dist/bin/gsd-atlas.js` instead. Then write the commands with `gsd-atlas`. In docs/how-to/register-the-mcp-server.md, "assumes a built clone" becomes "assumes an installed package or a built clone", the commands use `gsd-atlas init`, and the entry points at `dist/bin/gsd-atlas-mcp.js` of the package or the clone. In docs/how-to/install-the-skills.md, say how to find the package's `skills/` folder after a global install (`npm root -g`, then `@opengsd/gsd-atlas/skills`; check it in Task 3) and put the evaluation's plugin name in the past tense; `gsd-atlas-eval:gsd-atlas` is pinned. Put no `npm install` command on these pages: the test allows it on four pages only. Link the release channels reference where a reader needs it.

**docs/AGENT-INTEGRATION.md.** Under the headings of sections 1, 2, 3 and 5 add the same short note: this section is the October design; some of its tools, skill texts and measurements do not exist; the [MCP reference](reference/mcp.md) says what exists. Do not rewrite the design. scripts/alpha-verdicts.test.ts forbids some phrases in this file.

**docs/explanation/how-freshness-and-the-writer-lease-work.md**, last paragraph of "Why does compaction wait for idle?": it speaks of the size gate as if it ran. Say in the past tense that a size check, since retired with the evaluation, measured the store after idle maintenance alone; keep the reason (nobody should have to remember to tidy it) and the two figures as what was measured then.

**docs/explanation/how-atlas-decides-what-to-trust.md**, "Why is there no telemetry ...": "is an accepted decision" becomes a statement that the record is Proposed. Add from docs/adr/15-user-controlled-diagnostics.md, decision 10: the record also proposes usage counts that a person can opt in to, off by default, with a published list of what is counted; none of it is built, and Atlas sends no usage data. Keep a negation in each sentence that speaks of submission or intake.

**docs/reference/cli.md.**
- `--path` row of "Query": add `ask` to its Commands column.
- "gsd-atlas build", `diagnostics`: `atlasignore_unusable` is a warning, the other notes are info (docs/reference/index-exclusions.md:80-82, src/source-tree/atlasignore.test.ts). Check the order of the notes against the code; say only what the code fixes (`buildNotes` in src/tenant/messages.ts keeps the order of the build and puts `resolver_timeout` last).
- "Environment and user configuration": add `GSD_ATLAS_STATE_DIR` (an absolute directory that replaces `<state root>/gsd-atlas`; `src/host/diagnostics.ts:463-478`).
- Replace the `find` and `bug` samples with real ones. The `find` sample lacks `answer_id`, and the `bug` sample comes from an unreleased version.
- "See also": add the three new pages.

**docs/reference/mcp.md.**
- "Diagnostics of a build": add the three index-exclusion notes with their severities (`BUILD_NOTE_CODES`, src/tenant/messages.ts:61-67).
- Replace the `find` and `health` samples with real ones; the `health` sample lacks `guide`.
- "See also": add the three new pages.

**The accuracy pass over every other page of the four folders.** Compare each command, flag, default, message, tool list and link with the code and the built program. Correct what is wrong, and leave a correct page as it is. No restyling. If a statement cannot be proved from the code, remove it or say what is known. Record the pass as a table in the summary with one row for each file that `ls docs/tutorials docs/how-to docs/reference docs/explanation` shows: the page, what it was compared with (source file or command run), and what changed or "nothing". A page without a row is not done.
  </action>
  <verify>
    <automated>node --test scripts/docs-reference.test.ts scripts/alpha-verdicts.test.ts scripts/skills.test.ts scripts/package.test.ts</automated>
    Old replay marker: `grep -c "replayed: 2026-10-19" docs/tutorials/index-and-ask.md` [HEAD=1 EXPECT==0].
    `tier` in the tutorial's context and impact answers: `grep -c '"tier":"grammar","degraded"' docs/tutorials/index-and-ask.md` [HEAD=0 EXPECT==2].
    Clone-only wording: number of files printed by `git grep -l "stands for" -- docs/how-to` [HEAD=7 EXPECT==0].
    Claimed acceptance: `grep -c "accepted decision" docs/explanation/how-atlas-decides-what-to-trust.md` [HEAD=1 EXPECT==0].
    Accuracy table: every file name that `ls docs/tutorials docs/how-to docs/reference docs/explanation` prints occurs in the table of the summary.
    No temporary path: the docs-reference case "no machine paths or secrets" passes.
  </verify>
  <done>Three new pages exist, each of one type and linked from README; the tutorial shows real output of a commit in the history; the guides serve npm and clone readers; the reference samples and tables match the code; the summary lists every page checked. The host started for the replay is stopped and the temporary folders are gone.</done>
</task>

<task type="auto">
  <name>Task 3: The release is rehearsed and the full checks pass</name>
  <files>No file is planned. If the rehearsal shows a wrong statement, correct it on its page (files of Task 1 and Task 2 only).</files>
  <precondition>Tasks 1 and 2 are committed. No other `npm test` runs in this checkout. The network is reachable.</precondition>
  <action>
1. `npm run build`, then `node scripts/release-check.ts --tool-versions` and `node scripts/release-check.ts --channel alpha`. The second prints `release-check: ok (channel alpha, version 0.1.0-alpha.0, tag alpha)`.
2. `npm publish --dry-run --ignore-scripts --tag alpha`. The flag `--dry-run` is required: never run the command without it. Read the file list: no `docs`, `src`, `scripts` or `.planning`.
3. Rehearse an install. In a temporary folder with a temporary `HOME` and the isolation rules of the context section: `npm pack --ignore-scripts --pack-destination <folder>` from this checkout, then `npm install -g --prefix <folder>/prefix --ignore-scripts <tarball>`. With `<folder>/prefix/bin/gsd-atlas` run `--version` (prints `gsd-atlas 0.1.0-alpha.0`), `init --dry-run` (exit 0; with no agent folder in the temporary home it says that no agent host was found), and, in a small git repository with the tutorial's two files, `build`, `ask how --symbol parseConfig` and `ask impact --symbol parseConfig`. Check that the packed `skills/`, `modules/` and `schemas/` folders are in the installed package, and that the path which docs/how-to/install-the-skills.md gives for the skills is right. Read the installed README.md once as a user would.
4. Stop the host started in step 3 as the context section says, then remove the temporary folder.
5. Run lint, typecheck, the schema check and one full `npm test`, once, at the end. `npm test` deletes and rebuilds `dist/`. If a test fails, find the cause; do not weaken the test.
6. In the summary, record the results and what a maintainer still has to do, as facts seen on that day and not as page text: merge this branch to `main` (the copy of release.yml that is on `main` now still runs the pre-registration step; the copy on this branch has no such step, and this plan does not change that file), create the `npm-publish` environment with a reviewer, add the npm token, set the changelog date, run the dry run and then the release. Do none of them.
  </action>
  <verify>
    <automated>npm run build && node scripts/release-check.ts --channel alpha && npm run lint && npm run typecheck && npm run schema:check && npm test</automated>
    Nothing left the machine: `git tag --points-at HEAD` prints nothing, and no push was made. Scope: `git diff --stat 57ad250 -- package.json src .github docs/PRD.md docs/adr` names package.json only, with one changed line.
  </verify>
  <done>release-check, the dry-run publish, the rehearsed install and the full suite all pass; the host and the folders of the rehearsal are gone; nothing was published, tagged or pushed.</done>
</task>

</tasks>

<threat_model>
## Trust Boundaries

| Boundary | Description |
|----------|-------------|
| checkout to npm registry | A publish command sends the package to a public registry and cannot be repeated for a version |
| rehearsal to the person's machine | init, build and the host can write agent settings, the cache and a hook port |
| captured output to public docs | Pasted output can hold paths, tokens or a user name; the repository is public |

## STRIDE Threat Register

| Threat ID | Category | Component | Severity | Disposition | Mitigation Plan |
|-----------|----------|-----------|----------|-------------|-----------------|
| T-gds-01 | Tampering | npm publish in the rehearsal | high | mitigate | Only the form with `--dry-run --ignore-scripts --tag alpha` is run; no token is configured; the summary confirms that nothing was published |
| T-gds-02 | Tampering | init and host start in Tasks 2 and 3 | high | mitigate | Temporary HOME, unset Atlas and XDG variables, own hook port, and only the host started here is stopped, by pid after its command line is checked |
| T-gds-03 | Information disclosure | Pasted outputs in the tutorial, guides and references | medium | mitigate | Paths become `/path/to`; no settings file with a hook token is pasted; the docs-reference case for machine paths and secrets and the release-check text scan both run |
| T-gds-04 | Spoofing | Release guide, environment `npm-publish` | medium | mitigate | The guide says to create the environment with a reviewer before the first run, because GitHub creates a missing one without anyone having set a reviewer |
| T-gds-05 | Repudiation | Statements about what Atlas checks or blocks | medium | mitigate | README, changelog, limitations and the router skill say that no rules exist, that four tools answer `not_built` and that nothing blocks an edit |
| T-gds-SC | Tampering | npm installs | high | mitigate | No new package: `npm ci --ignore-scripts` from the lockfile, and the rehearsal installs this repository's own tarball with its exact dependency versions |
</threat_model>

<verification>
- `node --test scripts/docs-reference.test.ts scripts/alpha-verdicts.test.ts scripts/skills.test.ts scripts/package.test.ts scripts/release-check.test.ts scripts/ci-config.test.ts` passes.
- `node scripts/release-check.ts --channel alpha` passes on the built package.
- The full suite and the static checks pass once, at the end.
- `git status --short` shows no file outside `files_modified`, `files_deleted` and this quick task's folder, apart from the `.claude/` files that were untracked before.
</verification>

<success_criteria>
- Each truth in `must_haves` holds.
- Every page of the four documentation folders was compared with the code, and the summary says what changed on each.
- The only changed tests are the two corrected Windows pins and the `profile confirm` parsing, with its new case.
- The version, the PRD, the ADRs, the workflows and the source under `src/` are unchanged.
</success_criteria>

<output>
Create `.planning/quick/261223-gds-update-all-user-documentation-to-the-sta/261223-gds-SUMMARY.md` when done
</output>
