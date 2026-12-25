# gsd‑atlas — Agent integration: skill, MCP and enforcement hooks

**Status:** Draft · 2026‑10‑15 · companion to `PRD.md` §8 and `DESIGN.md` A32–A38, A58 and the query‑and‑policy ADR

gsd‑atlas only helps if agents use it. Left alone, an agent will often decide "I can just do it": grep its way around the repo, edit a function without checking its callers, write iOS 18 code from memory, and declare the job done. This document covers three layers that make atlas the path of least resistance and, where it matters, the required path:

1. **MCP**: the tools, shaped so they are cheaper and better than grep.
2. **Skill**: tells the agent when to use which tool.
3. **Hooks**: watch what the agent actually does, answer for it, gate risky edits, and check work before the agent stops.

---

## 1. Failure modes this targets

This section is the October design; some of its tools, skill texts and measurements do not exist. The [MCP reference](reference/mcp.md) says what exists.

| # | "I can just do it" behaviour | Cost | Layer that catches it |
|---|------------------------------|------|-----------------------|
| F1 | Grep/find/read sweeps to locate code | Tokens, missed definitions, wrong overloads | Skill routing; hook answers the search from atlas |
| F2 | Editing a symbol without checking its callers | Broken callers across files | Edit gate (code_context first) |
| F3 | Platform or library API from memory | iOS 18 APIs in an iOS 27 app; invented symbols | Post‑edit `sdk_check`; Stop gate |
| F4 | Syntax newer than the project's language level | Code that doesn't compile | Post‑edit `syntax_check`; Stop gate |
| F5 | Ignoring the ADRs that govern the code | Decisions silently violated | `code_context` returns cited ADRs; edit gate shows them |
| F6 | Declaring done with known problems | Broken work handed back | Stop / SubagentStop gate |
| F7 | Swarm agents re‑exploring the same code | Hundreds of agents paying the same search cost | Shared daemon answers; `atlas-scout` subagent |

---

## 2. MCP surface

This section is the October design; some of its tools, skill texts and measurements do not exist. The [MCP reference](reference/mcp.md) says what exists.

### Tools
| Tool | Purpose | Replaces |
|------|---------|----------|
| `code_find` | Definitions by name, fuzzy name or kind | grep for a name |
| `code_refs` | Callers and references with spans | grep for usages |
| `code_context` | One symbol: definition, signature, callers, callees, cited ADRs, tests that touch it, within a token budget | Reading 5–10 files |
| `code_impact` | What a change to a symbol or file reaches: transitive callers, dependent modules, tests | Guessing blast radius |
| `platform_card` | Installed SDKs, project targets, language level | Training‑data assumptions |
| `sdk_lookup` | One API: declaration, availability, deprecation | Memory |
| `sdk_check` | Files or a diff against the installed SDK and package versions | Nothing (missing today) |
| `syntax_check` | Syntax newer than the project's language level | Nothing |
| `atlas_status` | Freshness, watermark, health, policy mode | — |
| `lang_list` | Modules and active tiers | — |
| `atlas_build` | Build or refresh (privileged, `--allow-build`) | — |

### Response envelope (every tool)
```json
{
  "data": { "...": "..." },
  "citations": [{ "file": "src/decisions.cts", "line": 42, "fact": "f:9c1e…" }],
  "watermark": { "worktree": "/repo-wt-3", "indexed_through": "2026-10-15T14:02:11Z", "stale_paths": [] },
  "truncated": false,
  "more": null,
  "hints": ["code_context(\"parseDecisions\") for callers and ADRs"]
}
```

### Rules
- **Token budget per call:** every tool takes `budget_tokens` (default 2,000). Results are ranked and cut to fit, with a `more` cursor. Claude Code warns at 10,000 tokens and moves anything over 25,000 to a file, so atlas never comes near either.
- **Freshness is explicit:** `watermark` and `stale_paths` on every answer; `fresh: [paths]` on any call makes Query bring those paths up to date through `Indexer.ensureFresh` before it reads (A26, A58).
- **Worktree identity:** taken from MCP roots when the client provides them, otherwise from a `worktree` argument or the server's working directory.
- **Read tools are marked read‑only** (`readOnlyHint`); only `atlas_build` writes.
- **Short server instructions** in the MCP initialize result carry the routing table. Whether every client shows them to the model isn't verified, so the same routing also lives in the skill and the SessionStart context.
- **Resources:** `atlas://platform-card`, `atlas://status`.
- **Transport:** Unix socket or named pipe where the client supports it, otherwise loopback HTTP at a fixed per‑user port; token on every route; browser‑style requests rejected; routed to the agent's repo tenant; stdio shim for stdio‑only clients (A27).
- **Untrusted text:** doc comments, ADR excerpts and package or SDK prose come back in a fenced, length‑capped `untrusted_text` field, never mixed into `hints` (A44).

---

## 3. Skill

This section is the October design; some of its tools, skill texts and measurements do not exist. The [MCP reference](reference/mcp.md) says what exists.

### `gsd-atlas` (auto‑invoked router)
- **Description** written for auto‑invocation: "Use before searching for code, before editing a function or type, and before writing code that calls platform or library APIs. Finds definitions, callers, impact, governing ADRs and the installed SDK."
- **Body, under 150 lines:**
  - routing table: question → tool;
  - three rules: `code_context` before editing a symbol; `sdk_check` and `syntax_check` before proposing a diff; `fresh` after your own edits;
  - CLI fallback when MCP isn't registered;
  - what the hooks will do, so a gate isn't a surprise.
- **Supporting files**, loaded on demand: `references/tools.md` (arguments and examples), `references/languages.md` (module tiers per language), `references/policy.md` (modes and how to request an override).
- Same banner and structure conventions as the `gsd-graph` skill.

### `gsd-atlas-module-author` (user‑invoked only)
- `disable-model-invocation: true`. Walks a contributor through writing a language module: manifest, queries, `features.json`, fixtures, `gsd-atlas lang test`.

### `atlas-scout` subagent
- A read‑only exploration agent for swarms: atlas MCP tools plus Read, no Grep/Glob/Bash.
- Orchestrators send "find where X happens" questions to it instead of general agents, so a swarm's exploration costs atlas queries, not repeated repo sweeps.

---

## 4. Enforcement hooks

This section follows [ADR 31](adr/31-guide-ask-and-tell.md) (Proposed). It replaces an earlier design in which each repository chose how hard the hooks pushed.

### One behavior on every surface
- A hook turns what the agent is about to do into a `tell` call to the Guide and translates the verdict: `proceed`, `redirect` or `escalate`. The same event gets the same verdict from a hook, MCP, the CLI and CI, in every deployment (ADR 31 decision 7). The surface changes only who receives grilling questions.
- **Answer, don't just refuse.** A block carries the rule, the approved way and the facts with their sources, so the agent's next try can pass.
- **No facts, no block.** When the facts stay stale, or Atlas has no approved way to offer, the verdict is `proceed` with the context and the reason in `degraded` (decision 4).
- Whether a change is blocked depends on the change, not on whether the agent asked first (decision 5). A second redirect for the same session, rule and target becomes `escalate` (decision 6).
- An agent can't approve its own exception: an approval comes from a person.

### Advising only until a person confirms the profile
Until a person confirms the environment profile with `gsd-atlas profile confirm`, Atlas advises and blocks nothing.

### Atlas unreachable: fail open
A hook that cannot reach the Guide allows the action: Atlas being down must never stop work (decision 8). The git pre-commit hook of `gsd-atlas git-hook install` and `gsd-atlas check` in CI are the backstop. The next session is told about the outage.

### What `gsd-atlas init` installs for Claude Code

| Event | Kind of hook | What it does |
|-------|--------------|--------------|
| SessionStart | command: `gsd-atlas hook session-start` | Starts or joins the resident host and adds the Guide's context, including where the profile stands |
| PreToolUse on Write, Edit, MultiEdit and Xcode's write tools | `http`, to the host on loopback | Sends the proposed change to the Guide and returns the verdict. It never grants permission, so the person's own permission settings still apply |
| PreToolUse on Bash | `http` | Notes the state of the files before the command. It refuses nothing. Only under a confirmed environment profile |
| PostToolUse and PostToolUseFailure on Bash | `http` | Tells the agent what the command's changes break. It undoes nothing. Only under a confirmed environment profile |
| Stop | `http` | Holds the session once while breaks are open. Only under a confirmed environment profile |
| PreCompact | command: `gsd-atlas hook pre-compact` | Adds the Guide's context to the compaction instructions |

The `http` hook starts no process for each call. It sends a token that works only for hooks, to a port chosen for each user. CI measures and reports the round trip of the PreToolUse and SessionStart hooks; the numbers gate nothing.

### Other agent hosts
`gsd-atlas init` also installs Codex hooks, as commands in the person's own Codex settings, for PreToolUse, PostToolUse, Stop, SessionStart and PreCompact. Codex runs them only after the person trusts them with `/hooks`. No hooks are installed for Cursor or other agent hosts, and none on Windows. There the skill and the MCP tools advise, and the pre-commit and CI checks are the backstop.

### Session ledger
The Guide owns it, and no surface reads it directly (decision 9). It trims facts a session was already given and counts repeated redirects. It never decides on its own whether a change is allowed.

### Local metrics (no telemetry)
A design idea, not built: `atlas_status` and `gsd-atlas status` would count, per session and in total, the verdicts of each kind and the searches Atlas answered. The counts would stay on the machine and never be sent anywhere.

---

## 5. Evaluation

This section is the October design; some of its tools, skill texts and measurements do not exist. The [MCP reference](reference/mcp.md) says what exists.

Run the same task set with hooks off and with hooks on, on gsd‑core and a Swift app, single agent and a 50‑agent swarm:
- tokens and tool calls to the first correct edit;
- broken‑caller rate after edits;
- stale or invented API uses that reach a commit;
- syntax‑level violations that reach a commit;
- time and tokens spent on gates (overhead).

Hooks earn their place only if they improve correctness without costing more tokens than they save.

---

## Sources
- Claude Code docs: [hooks](https://code.claude.com/docs/en/hooks), [Agent SDK hooks](https://code.claude.com/docs/en/agent-sdk/hooks), [MCP](https://code.claude.com/docs/en/mcp), [skills](https://code.claude.com/docs/en/skills), [subagents](https://code.claude.com/docs/en/sub-agents), [plugins reference](https://code.claude.com/docs/en/plugins-reference)
- gsd‑core: `hooks/hooks.json`, `hooks/lib/hook-exit.js`, `src/hook-bus.cts`, `src/runtime-hooks-surface.cts`
- gsd‑graph: `skills/gsd-graph/SKILL.md`
