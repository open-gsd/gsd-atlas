# Feature Research

**Domain:** Code warden and atlas for agentic coding: SDK and rules manager, code graph and agent memory behind one interface (MCP, skills, hooks), first integrated with gsd-core
**Milestone:** v0.2 "Guide, Map and Memory" (subsequent milestone; alpha features from v0.1 are not re-researched)
**Researched:** 2026-12-21
**Confidence:** MEDIUM overall. HIGH for hook mechanics (Claude Code, Codex) and for gsd-core's integration seams (read in the clone). MEDIUM for comparable tools (vendor docs read, behaviour not run). LOW where marked.

**Scope.** Only the v0.2 capabilities in PRD section 4 (4.1 to 4.9) and ADRs 31 to 39. The Validated alpha features in `.planning/PROJECT.md` count as dependencies, not research subjects: grammar-tier index, Fact Store, worktree freshness, seven read-only MCP tools, TypeScript precise resolver, `explain`.

**Labels.** VERIFIED means the primary source was read on 2026-12-21. CITED means a secondary source or a vendor page that was summarised but not cross-checked. ASSUMED means inferred and not checked. Complexity is relative build cost: LOW, MEDIUM or HIGH. It never stands for time. Every PRD and ADR reference is to a Proposed document. "Team direction" means the Open GSD team's interview answers in PRD section 14.1.

---

## Feature Landscape

Each capability has its own table-stakes, differentiator and anti-feature lists, a "how others do it" note and its dependencies. The cross-capability graph, the v0.2 scope cut and the prioritisation follow after the capabilities.

### 4.1 Environment profile ("assign the SDKs")

**How others do it today.** No comparable tool keeps an explicit, person-confirmed environment profile.
- Agents infer targets from scattered files: `package.json` `engines`, `tsconfig` `target`/`lib`, `.nvmrc`, Xcode build settings.
- The alpha's SDK research lists, per language, where the project level is read from (`docs/SDK-PROVIDERS.md`, verified 2026-10-15).
- Apple's own guidance for external agents is to "add hints about Xcode and your project" to `AGENTS.md` or `CLAUDE.md`, which is free text (VERIFIED, developer.apple.com "Giving external agents access to Xcode").
- AGENTS.md is guidance only, with no fields and no enforcement (VERIFIED, agents.md).

#### Table stakes

| Feature | Why expected | Complexity | Notes |
|---|---|---|---|
| Propose a profile from project files and the installed toolchain | Without it, every rule is unscoped and wrong for half the platforms | MEDIUM | TypeScript: `engines`, `tsconfig` `target`/`lib`, `.nvmrc`, installed `typescript` and `@types/node`. Apple: Xcode build settings (deployment targets per platform), `SDKSettings.json` per installed SDK. The readers are already researched in `docs/SDK-PROVIDERS.md`. |
| Person confirms; findings stay advisory until confirmed | Team direction: a repository's first session never blocks (ADR 32, decision 6) | LOW | `judge` reports the profile status in every verdict. |
| Profile stored as an OKF concept in the repository | Reviewable and versioned with the code (PRD 4.1, 3.2) | LOW | Frontmatter holds platforms, deployment targets, language levels and rule packs. Body is prose for people. |
| Profile-scoped answers | An iOS 18 target is never told to use an iOS 27-only API without an availability guard (PRD 4.1) | MEDIUM | Lives in the Rulebook, not the SDK Catalog (ADR 30, "not modules"). |
| Drift detection | Toolchain upgrades silently change what is "installed SDK wins" | LOW | Re-propose when `SDKSettings.json`, the `typescript` version or `engines` change, and show the diff for confirmation. |

#### Differentiators

| Feature | Value proposition | Complexity | Notes |
|---|---|---|---|
| Multi-platform profile in one repository (macOS, iOS, iPadOS, watchOS, tvOS, visionOS, as the app needs) | No other tool scopes rules per platform and target together | MEDIUM | Rules apply to the intersection of the targets a file builds for. Needs the target-to-file map from the Xcode project (ASSUMED reachable through Xcode MCP `XcodeLS` or the project file). |
| Rule packs named in the profile (HIG per platform, App Store Review Guidelines, the team's business bundle) | Makes "which rules apply here" an inspectable fact | LOW | The pack list is data. Packs themselves are Rulebook sources. |

#### Anti-features

| Feature | Why requested | Why problematic | Alternative |
|---|---|---|---|
| Auto-confirming the proposed profile | Fewer clicks | Blocks begin on a guessed profile, which breaks the "first session never blocks" direction | Propose, show evidence per field, a person confirms. |
| Writing the profile into `CLAUDE.md`, `AGENTS.md` or Cursor rules | Every agent reads those | Two sources of truth that drift. Those files are guidance only. | One OKF concept. At most a one-line pointer in `AGENTS.md` telling agents to ask Atlas. |

**Dependencies.** SDK Catalog `build(profile)` needs the profile. Rulebook `judge` scopes by it. Alpha: Fact Store (profile facts), Source Tree (watch the profile's input files).

---

### 4.2 Rules: sources, kinds and lifecycle (Rulebook and SDK Catalog)

**How others do it today.**
- **Cursor and Grok Build rules** (`.cursor/rules`, MDC frontmatter `alwaysApply`, `globs`, `description`) are prompt context. Admins can "enforce" Team Rules, but that only stops members disabling them. The docs say "AI guidance should not be your only security control" (CITED; cursor.com/docs/rules redirected to docs.grok.com "Grok Build" on 2026-12-21).
- **Claude Code** loads `CLAUDE.md` and `.claude/rules/*.md`, including path-glob matched rules (the `InstructionsLoaded` matcher value `path_glob_match`). These are context, not checks (VERIFIED, code.claude.com hooks reference).
- **Memtrace** keeps "Cortex" decisions, bans and contracts.
  - `governing_contracts` and `verify_intent` return Held, ViolatedAt or an explicit "CannotProve" instead of guessing.
  - ADRs and standing rules ingested through `memtrace govern` skip its learned noise gate (CITED, memtrace.io/docs/features/cortex; ideas only).
- **Spec Kit** treats its constitution as "non-negotiable" during `/speckit.analyze`: conflicts with it are automatically CRITICAL (VERIFIED, github/spec-kit `templates/commands/analyze.md`).

#### Table stakes

| Feature | Why expected | Complexity | Notes |
|---|---|---|---|
| Fact rules from exact SDK data: availability, deprecation with replacement, privacy reason category, Node stability | The core of "wrong-platform API use" (PRD 12.4). These are checkable, not opinions. | HIGH | Apple: local SDK (`.swiftinterface`, symbol graphs, `SDKSettings.json`) plus docs JSON. TypeScript: `lib.*.d.ts`, `@types`, nodejs.org `all.json`. Rule families keep thousands of facts to one OKF concept (ADR 32, decision 7). |
| Authored rules in OKF (repository and business bundles) | Team direction: business rules in OKF. People who are not developers must read them. | MEDIUM | Reading exists conceptually in ADR 23. The lifecycle keys are `x-atlas-*`. |
| Every rule carries source, version or date read, platforms, status, verifier, enforcement path | PRD 4.2. Without provenance a block is not credible. | LOW | Goes into the verdict's citations. |
| Derivation class set by the source, not the rule file | An agent-proposed rule must not promote itself to "exact" (ADR 32, decision 3) | LOW | Only user-level config registers an exact-fact source. |
| Unknown is never a break | Missing Xcode or SDK, or a stale source, puts a rule under `unchecked` (ADR 32, decision 5) | LOW | Matches Memtrace's "CannotProve" stance. |
| Source refresh with `ETag`/`Last-Modified`, and changed sources flagged | PRD 4.2 lifecycle | MEDIUM | Prose-interpreted rules keep enforcing the signed revision, flagged `source-changed`. |
| Precedence: the stricter rule wins; a repository rule can't weaken a business rule | Enterprise expectation (ADR 32, decision 9) | LOW | |
| Two lanes: `fast` (stored facts only, no process) and `full` (linters through the Command Runner) | Pre-edit hooks can't run linters. Pre-commit and CI can. | MEDIUM | The linter bridge maps SwiftLint, swift-format and typescript-eslint rule ids to Atlas rules. |

#### Differentiators

| Feature | Value proposition | Complexity | Notes |
|---|---|---|---|
| Sign-off split: exact facts enforce as soon as built; prose-interpreted rules (HIG, App Store Review Guidelines, swift.org) need a person's sign-off and are served as cited guidance until then | Nobody else separates "proven from data" from "read from prose" | MEDIUM | Team direction (ADR 23 amendment, ADR 32). |
| Built on the developer's machine, never shipped | Respects Apple's site terms and stays matched to the installed Xcode | MEDIUM | Facts, ids and links stored, brief quotes only (PRD 8). A Mac-runner snapshot for servers (ADR 33). |
| Installed SDK wins over the web source | Exactness: the compiler's view beats documentation | LOW | Team direction. |
| A block must name the approved way | Turns enforcement into redirection (ADR 32, decision 4) | LOW | A rule with no approved way is downgraded to advice. |

#### Anti-features

| Feature | Why requested | Why problematic | Alternative |
|---|---|---|---|
| Shipping a rules or SDK corpus | Faster first run | Team direction forbids it. Apple's terms bar redistribution. It goes stale against the installed SDK. | Build on the user's machine from their tools. |
| Rules as prompt text (CLAUDE.md, Cursor rules, skill bodies) | Every agent reads them | Guidance only. Agents ignore them, which is the PRD's own stated motivation. | Rules in OKF and the store. Skills carry process only (PRD 7). |
| LLM-judged blocking of guidance rules | Covers HIG-style advice | Non-deterministic blocks erode trust and feed dismissed findings | Guidance never blocks. Only exact or signed rules with an approved way block. |
| Atlas rewriting the text of a stable rule | Self-healing rules | Breaks the person-approves default (PRD 3.7) | Proposed rules plus review records only (ADR 32, decision 10). |

**Dependencies.**
- Requires the environment profile (4.1) and the SDK Catalog providers.
- Alpha: Fact Store (rule families, SDK tables), the Command Runner (linters, `xcrun`), and the writer lease that serialises `apply`.
- Feeds 4.3 (verdicts), 4.4 (SDK uses are judged here, not in the Code Map), 4.7 (proposals go through `apply`) and 4.9 (rules as grilling context).

---

### 4.3 Ask, then follow (Guide `ask`/`tell`, block and redirect)

**How others do it today** (all VERIFIED unless marked).

- **Claude Code hooks.**
  - **Blocking an edit.** `PreToolUse` blocks with `hookSpecificOutput.permissionDecision: "deny"` and a `permissionDecisionReason` that is shown to the model. Silence (exit 0) neither approves nor blocks. Exit 2 also blocks, with stderr as the reason.
  - **Handler types.** Besides `command`, handlers can be `http` (POST to a URL) or `mcp_tool` (call a tool on a configured MCP server directly). `mcp_tool` hooks don't run at launch `SessionStart`.
  - **Failure.** By default a hook that fails or times out lets the action go ahead. `onFailure: "block"` reverses that.
  - **Stop.** `Stop` exit 2 (or `decision: "block"` with a `reason`) prevents the agent from stopping.
  - **Compaction.** `PreCompact` stdout becomes instructions for the compaction summary.
  - **Scope.** Hooks from settings and plugins also fire inside subagents, with `agent_id` and `agent_type` in the input.
- **Codex hooks** are on by default and must be trusted with `/hooks`.
  - **Edits are covered.** `PreToolUse` covers file edits: `apply_patch` matches as `apply_patch`, `Edit` or `Write`. It also covers Bash and MCP tools, but not hosted tools. It blocks with the same `permissionDecision: "deny"` and `permissionDecisionReason` shape.
  - **Stop.** `Stop` `decision: "block"` turns the `reason` into a continuation prompt, with `stop_hook_active` as a loop guard.
  - **Vendor caveat.** OpenAI calls tool hooks "a useful guardrail, not a complete enforcement boundary".
- **Cursor** (docs now served as "Grok Build" with `.cursor/` paths; CITED).
  - `preToolUse`, `beforeShellExecution`, `beforeMCPExecution` and `beforeReadFile` can deny.
  - There is no dedicated before-edit hook. `afterFileEdit` runs after the write. Whether `preToolUse` covers file writes is not stated.
  - `stop` can return a `followup_message`, capped by `loop_limit`.
  - Hooks are fail-open by default, with `failClosed` available.
- **Xcode 26.3 MCP** exposes its own write tools (`XcodeWrite`, `XcodeUpdate`, `XcodeMV`, `XcodeRM`) beside build, test, preview and `DocumentationSearch` (CITED, tool dump gist of 2026-02-04; tool list unconfirmed against Apple docs). An agent editing through Xcode MCP bypasses an `Edit|Write` matcher.
- **agent-coord** (an open-source coordination tool) states the pattern plainly: "enforcement at the chokepoints". A `PreToolUse` block (exit 2) for hook-capable agents, plus a git pre-commit and pre-push guard for every committer (CITED, github.com/v2matosevic/agent-coord).

#### Table stakes

| Feature | Why expected | Complexity | Notes |
|---|---|---|---|
| `ask` over MCP: rules plus facts plus citations for "how do I do X here", stated as requirements | PRD 4.3 layer 1 | MEDIUM | Reuses the alpha envelope: budget, cursor, citations, fencing, `degraded`, tier. One named MCP tool per intent (ADR 31, decision 11). |
| Claude Code `PreToolUse` on `Write\|Edit\|MultiEdit` returning `deny` with rule, approved way and facts in the reason | The only hard pre-write gate in the primary agent | MEDIUM | Use `http` or `mcp_tool` handlers to avoid a Node start per call, the cost the alpha's AGENT-INTEGRATION flagged. Leave `onFailure` unset, which matches team direction (fail open). Set an explicit short `timeout`. |
| Also match MCP write tools (`mcp__xcode__XcodeWrite`, `XcodeUpdate`, and the plugin-scoped `mcp__plugin_<p>_<s>__` forms) | Otherwise Xcode-driven edits skip the warden | LOW | Matchers on the regular-expression path. Verify actual tool names when integrating (LOW confidence on names). |
| Git pre-commit and CI running `tell(before commit)` on the `full` lane | Backstop for every agent and for fail-open moments (ADR 31, decision 8) | MEDIUM | Same verdict schema. Exit non-zero with the redirect text. |
| Codex forwarder (`.codex/hooks.json`, `PreToolUse` on `apply_patch\|Edit\|Write`) | Second-tier agent named in the PRD | LOW | Same JSON shape as Claude Code, so the adapter is thin. Needs `/hooks` trust by the person. |
| `SessionStart` and `PreCompact` context: profile, open findings, open checklist items | Agents lose rules on compaction | LOW | Claude Code `PreCompact` stdout steers the summary. Use `command` handlers here (`mcp_tool` is unavailable at launch). |
| Verdict is `proceed`, `redirect` or `escalate`, typed so a block can't be built without rule, way and facts | ADR 31, decision 3 | LOW | |
| No facts, no block; a stale map or missing source gives `proceed` plus `degraded` | Trust | LOW | ADR 31, decision 4. |
| Same verdict on every surface and deployment ("does not differ") | Team direction, answer 7 | LOW | The surface changes only who receives grilling questions. |

#### Differentiators

| Feature | Value proposition | Complexity | Notes |
|---|---|---|---|
| Redirect, not just deny: the reason carries the approved way and the facts | Comparable tools deny with a message. Atlas tells the agent the compliant path, so the retry passes on its own merits. | MEDIUM | "Always" depends on the change, not on whether the agent asked first (ADR 31, decision 5). |
| Escalation after repeated redirects on the same session, rule and target | Stops redirect loops without opening the gate | LOW | Team direction accepts that an unattended swarm can stall (ADR 31, decision 6). |
| One verdict schema published for gsd-core and Warden to reuse | "Atlas publishes its rules and verdicts so they can reuse them" (PRD 4.3) | LOW | A published interface. No version pinning in either direction. |
| Unsaved-edit overlay: judge the proposed content before it is written | Pre-edit checks see the edit, not the old file | MEDIUM | `tool_input` on `PreToolUse` carries the new content. Code Map `where.pending` (ADR 34, decision 2). |

#### Anti-features

| Feature | Why requested | Why problematic | Alternative |
|---|---|---|---|
| Strict, advisory or off modes per surface or deployment | Familiar from the alpha design (R1 to R4 modes) | Team direction: "always. does not differ". Modes multiply test surfaces. | One verdict. Advisory only through an unconfirmed profile or unsigned rule. |
| Fail-closed hooks when Atlas is unreachable | Feels safer | Bricks every agent session when a local daemon dies. Team direction is fail open. | Fail open, with pre-commit and CI as the backstop. |
| Blocking searches and reads (the alpha's R1 search assist in strict mode) | Steers agents to the graph | Not a rule break. It is a cost preference and invites dismissals. | Attach the Atlas answer as `additionalContext`, never deny. |
| Linters in the pre-edit hook | Catch more at once | Breaks the hot-path budget (ADR 31, decision 12) | `fast` lane pre-edit, `full` lane at commit and CI. The redirect says which lane will catch it. |
| Gating on "did the agent call `ask` first" | Forces consultation | A compliant change would still be blocked. ADR 31 rejects ledger-based "always". | Judge the change. The ledger only trims repeats. |

**Dependencies.**
- Requires 4.2 (`judge`), 4.4 (`touch` for fresh facts and the overlay) and 4.1 (profile status).
- Writes to 4.6 through `tell` (queued, never on the hot path).
- Alpha: the query envelope (budget, cursor, citations, fencing), `mcp-shim`, `host-client`, the session-ledger design in `docs/AGENT-INTEGRATION.md`, `governor`.
- The alpha's seven tools are read-only (`readOnlyHint`). `tell` is the first tool that writes, so its MCP annotation and approval model change.

---

### 4.4 Code graph (Code Map)

**How others do it today.**
- **codegraph** (MIT; CITED from README 2026-12-21, PRD 6.1).
  - Exposes only `codegraph_explore` by default. The others (`codegraph_node`, `search`, `callers`, `callees`, `impact`, `files`, `status`) are unlisted unless enabled with `CODEGRAPH_MCP_TOOLS`.
  - CLI analyses: `codegraph impact`, `codegraph affected` (test files reached through imports, accepts piped `git diff`), `codegraph cycles`, and route detection for 20+ frameworks.
  - A native file watcher with debounce, a staleness banner, and reconciliation on connect.
  - Swift with Objective-C bridging. No Apple SDK symbol model.
  - Usage tracking on by default (PRD 6.1). An `upgrade --check` exists.
- **gsd-core's own graph** today is graphify. The planner's `load_graph_context` step runs `graphify query` and `graphify affected --depth 2` for "which subsystems may be affected by changes in this phase" (VERIFIED, gsd-core `references/planner-load-graph-context.md`).
- **Memtrace** returns an `impact_preview` (graph blast radius) when an agent publishes an intent (CITED, memtrace.io fleet docs).

#### Table stakes

| Feature | Why expected | Complexity | Notes |
|---|---|---|---|
| `touch(target)`: dependents to a depth, affected subsystems, affected tests, SDK uses, which tier answered, and gaps | "What is affected" before a request starts (PRD 4.4). It is what gsd-core's planner already asks graphify. | HIGH | The single most-called Code Map entry. Routing to codegraph or the alpha per question kind (ADR 34, decision 5). |
| Definitions, references, callers, callees, hierarchy (inheritance and conformance), imports | Basic graph questions | MEDIUM | The alpha already answers several (seven tools). codegraph answers the rest. |
| Freshness on every branch and worktree, with the watermark reported | Stale answers produce wrong blocks | HIGH | The alpha's Source Tree is the truth. codegraph's own watcher is off. One watcher per worktree (ADR 34, decision 8). Open: codegraph has no overlays, so each worktree needs its own database. |
| Which tier answered, on every section | PRD 4.4 | LOW | Exists in the alpha envelope. |
| Cycles and dead code | PRD 4.4 | LOW | codegraph `cycles`. Dead code is not confirmed in codegraph's visible README (LOW). |
| Routes linked to handlers | PRD 4.4 | LOW | codegraph route detection. Mostly irrelevant to the first two environments (TypeScript CLI, Apple app). |

#### Differentiators

| Feature | Value proposition | Complexity | Notes |
|---|---|---|---|
| SDK-symbol uses per file, judged against the profile by the Rulebook | Neither codegraph nor Memtrace models Apple SDK symbols (PRD 4.4 [R]) | HIGH | Needs identity mapping from codegraph node ids and Swift USRs to Atlas symbol identity (ADR 34, decision 9). Contract tests. |
| Precise Swift tier (sourcekit-lsp and IndexStoreDB) on a Mac, parser tier elsewhere, labelled | Compiler-exact answers where it matters | HIGH | Refiner seam over any back-end. Command Runner starts it. Mac runner for servers. |
| Routing as configuration with a shadow back-end whose disagreements go to Metrics | Turns the PRD 14.2 "alpha vs codegraph" evaluation into a continuous measurement, not a one-off decision | MEDIUM | The evaluation is research. This only provides the instrument. |
| Pending-content overlay | Pre-edit verdicts on unwritten content | MEDIUM | Throw-away, never moves the watermark. |

#### Anti-features

| Feature | Why requested | Why problematic | Alternative |
|---|---|---|---|
| Merging codegraph's facts into the alpha store, or re-implementing its resolver | One store | A fork without the name, over a schema codegraph changes often (ADR 34, decision 3) | Route each question kind to a whole back-end. Join on Atlas identity and span. |
| codegraph's telemetry, self-upgrade check or own watcher left on | Defaults | Violates opt-in telemetry and the version-lock direction. A second watcher fights Source Tree. | The adapter forces them off and refuses any version but the locked one. |
| Exposing back-end ids to callers | Convenient | Memory links break silently when a back-end changes | Atlas symbol identity only. |
| Declaring the alpha-vs-codegraph winner up front | Simplifies the plan | PRD 14.2 keeps it an evaluation | Ship the routing table and shadow comparison. Report results to the team. |

**Dependencies.**
- Alpha: Source Tree (snapshot, freshness, git), grammar engine and indexer (alpha back-end), Fact Store, TypeScript precise resolver (refiner), Command Runner (sourcekit-lsp).
- The codegraph adapter is new.
- Feeds 4.3 (fresh facts, overlay), 4.5 (history and co-change live behind `touch` and `ask`), 4.8 (coordination conflicts depend on how complete the dependents are) and 4.9 (research for unanswered grilling points).

---

### 4.5 Code history

**How others do it today.**
- **Memtrace** stores code with time attached: saves become `working_tree` episodes and commits become `git_commit` episodes. `get_evolution`, `get_timeline`, `detect_changes` and a `memtrace-cochange` skill rank files that change together (CITED, memtrace.io capabilities and skills; ideas only).
- **Co-change ("logical coupling")** from git history is an established technique, for example Code Maat (CITED, github.com/adamtornhill/code-maat).
- Plain git already answers per-file history (`log --follow`) and line-range history (`log -L`) (ASSUMED common knowledge).

#### Table stakes

| Feature | Why expected | Complexity | Notes |
|---|---|---|---|
| "When did this change?" for a file or symbol, with the commit, author role and message cited | PRD 4.5, 12.8 | MEDIUM | Symbol-level history means mapping spans across commits. Start file-level plus the symbol's current span via `log -L`. |
| "What changed since commit X or session Y" | Session review and resume | LOW | Source Tree snapshots and git. |
| Cached per commit | Cheap repeated questions | LOW | ADR 34, decision 10. |

#### Differentiators

| Feature | Value proposition | Complexity | Notes |
|---|---|---|---|
| History answers linked to the decision and activity behind them (Memory links) | Turns "when" into "when and why" | MEDIUM | Needs 4.6 links. This is the PRD's distinctive ask. |
| Co-change in `touch` results | Finds the files the graph can't see (config, fixtures, docs) | MEDIUM | Ranked by co-occurrence, capped. |
| "When did this rule change?" for Atlas's own rules | Rule history as first-class | LOW | Rules are OKF files in git. Lifecycle keys give status history. |

#### Anti-features

| Feature | Why requested | Why problematic | Alternative |
|---|---|---|---|
| Recording every working-tree save as an episode (Memtrace style) | Fine-grained timeline | Heavy writes on the hot path. Overlaps MemPalace's session capture. | Git commits plus session events through `tell`. |
| A separate history store | Isolation | Duplicates git | Derive from git and cache per commit. |

**Dependencies.** Alpha: Source Tree (git access, blob ids). Enhanced by 4.6 (links). Feeds 4.4 (`touch` co-change) and 4.7 (churn and repeat signals).

---

### 4.6 Agent memory (activity and decisions)

**How others do it today.**
- **MemPalace** (MIT, 3.12.0; CITED from README 2026-12-21; PRD 6.1).
  - Stores verbatim records: wings for people and projects, rooms for topics, drawers for content.
  - Keeps a temporal entity-relationship graph with validity windows (add, query, invalidate, timeline).
  - Gives each agent its own diary.
  - Offers hybrid search with a local embedding model.
  - Saves through hooks for Claude Code, Codex and Cursor periodically and before compaction.
  - Exposes 47 MCP tools and an optional shared hub over HTTP.
- **gsd-core already ships a `mempalace` capability** (VERIFIED, gsd-core `capabilities/mempalace/capability.json`, `agents/gsd-mempalace-curator.md`).
  - Recall at `discuss:pre` and `plan:pre` (`MEMORY-RECALL.md`).
  - Capture at `discuss:post`, `plan:post` and `verify:post`.
  - A curator agent at `ship:post` writes diaries and mirrors learnings into the temporal knowledge graph with `valid_from`, using `kg_invalidate` instead of delete.
  - Each project gets one **wing** (`mempalace.wing`).
  - Everything is `onError: skip`.
- **Memtrace Cortex** separates "why" (decisions, bans, contracts) from "what" (graph).
  - Capture is deliberately generous, and a local classifier filters noise from recall.
  - ADR-sourced decisions bypass the filter.
  - Answers are "Held", "ViolatedAt" or an honest "CannotProve" (CITED; ideas only).

#### Table stakes

| Feature | Why expected | Complexity | Notes |
|---|---|---|---|
| `record` actions and decisions verbatim with their source | PRD 4.6 | MEDIUM | Through the Memory port to MemPalace MCP. Queued, never on a verdict's path (ADR 35, decision 6). |
| `recall` "when was this decided?" and "when did this change?" with citations | PRD 12.8 | MEDIUM | MemPalace search plus Atlas links. |
| `link` a memory record to a symbol, rule or decision in the Fact Store | The part MemPalace lacks: code and rule identity | MEDIUM | Links break if identity drifts (see 4.4). |
| Every verdict and redirect recorded | Input for the Improver and for "dismissed findings" | LOW | Through `tell`. |
| One palace per repository | Team direction, answer 3 | LOW | Linked projects stay an evaluation (PRD 14.2). |
| Port with an in-memory fake | MemPalace's tool names churn. Tests can't need Python. | LOW | ADR 35, decision 2. |
| Graceful absence: no MemPalace means memory questions degrade, verdicts unaffected | Python and ChromaDB are a second runtime | LOW | Same `onError: skip` stance gsd-core uses. |

#### Differentiators

| Feature | Value proposition | Complexity | Notes |
|---|---|---|---|
| Decision promotion to an OKF Decision concept after a person approves | PRDs and ADRs become something Atlas checks against | MEDIUM | ADR 35, decision 7. Closes the "agents ignore ADRs" gap the team named. |
| GitHub events (issues, triage, pull requests, reviews) into memory | Agent and human activity in one timeline | MEDIUM | Arrives through `tell` (external events). Needs a GitHub app or webhook, or polling through `gh` (ASSUMED). |
| Symbol to decision to activity traversal | "Why is this here?" with code identity | MEDIUM | Memtrace's `why_is_this_here` as the idea. |

#### Anti-features

| Feature | Why requested | Why problematic | Alternative |
|---|---|---|---|
| A second, independent palace beside gsd-core's MemPalace capability for the same repository | Atlas owns its memory | Two writers, duplicate diaries and conflicting knowledge-graph facts for one project. gsd-core already writes to a per-project wing. | Open question for the team: point Atlas's Memory port at the same MemPalace server and the repository's palace or wing, and agree who writes what. Don't decide it in planning. |
| Cross-repository memory by default | Shared learning | Team direction: per repository, linking is to be evaluated | Keep per repository. Linking is a research item. |
| Rebuilding MemPalace's core now | Fewer runtimes | Team direction: "run it beside for now" | Port plus adapter. A rebuild is a later third adapter if needed. |
| LLM summarising decisions into new wording | Shorter memory | Loses the verbatim source the team asked for | Verbatim records. Summaries only as derived, cited views. |

**Dependencies.**
- Requires 4.3 (`tell` is the only write path) and a MemPalace install (Python runtime, deployment 39).
- Enhances 4.5 (why), 4.7 (signals), 4.8 (the event log as shared record) and 4.9 (research for unanswered points).
- Alpha: Fact Store (links), metrics.

---

### 4.7 Self-improvement (Improver and autonomy levels)

**How others do it today.**
- Memtrace runs an idle "consolidation" pass that scores captured decision candidates locally and fails open (CITED).
- MemPalace hooks capture sessions automatically (CITED).
- No surveyed tool proposes its own rule, hook or skill changes from verdict history under person approval. Spec Kit's `/speckit.analyze` is read-only and "can optionally suggest remediations for you to approve", the closest pattern (VERIFIED).

#### Table stakes

| Feature | Why expected | Complexity | Notes |
|---|---|---|---|
| `review(since)` producing proposals from verdict history, dismissed findings, frequent questions and changed sources | PRD 4.7 | MEDIUM | ADR 37. Needs history in Memory first. |
| Proposals go through Rulebook `apply` as drafts | Person approves by default (PRD 3.7) | LOW | Never stable. |
| Default autonomy: a person approves every change | Team direction | LOW | |
| Every self-applied change recorded and reversible | PRD 4.7 | MEDIUM | Memory record plus an OKF diff. |

#### Differentiators

| Feature | Value proposition | Complexity | Notes |
|---|---|---|---|
| "Dismissed findings" drive rule review | Turns the PRD 12.6 measure into action | LOW | Counted from overrides recorded through `tell`. |
| Configurable autonomy per kind of change (for example, refresh exact facts from a canonical source automatically) | Less approval toil for mechanical changes | MEDIUM | Configuration data, not a policy engine (ADR 37, decision 6). |
| Proposing a new hook for a rule agents keep breaking, or a skill for a frequent question | Self-tuning enforcement | MEDIUM | Output is a proposal artefact, not an installed hook. |

#### Anti-features

| Feature | Why requested | Why problematic | Alternative |
|---|---|---|---|
| Atlas changing stable prose-interpreted or business rules on its own | Full autonomy | Forbidden by PRD 4.7 and ADR 37 | Never without a person, at any level. |
| A scheduler that runs reviews constantly | "Always learning" | Adds a daemon, and the deletion test fails if it only calls other modules | Run on demand, at ship, or on a `tell` event threshold. |
| Using the retired registered evaluation as the improvement signal | Existing data | Retired by the team ("wasn't testing what I wanted") | PRD 12 measures only. |

**Dependencies.** Requires 4.6 (history), 4.2 (`apply`) and 4.3 (recorded verdicts and dismissals). Alpha: metrics, diagnostics. Lowest value until real usage history exists, so it belongs late in v0.2.

---

### 4.8 Coordination, then review, then style fingerprint (team order)

**How others do it today.**
- **Memtrace Fleet** (CITED, memtrace.io/docs/features/fleet; ideas only).
  - Agents publish typed intents and get back an `impact_preview` and `active_conflicts`.
  - Exclusive leases cover destructive edits, with queueing and priority preemption.
  - Every edit is recorded as an episode with a conflict class: A (additive), B (overlap, re-read), C (destructive, escalated to a needs-human queue with wait, proceed, defer and review directives).
  - Intents carry a short TTL, renewed by activity. Coordination is scoped per repository and branch.
- **MCP Agent Mail** (CITED).
  - Advisory file reservations on globs, exclusive or shared, with a TTL.
  - Conflicts are reported, not waited on.
  - A pre-commit and pre-push guard blocks commits that touch another agent's exclusive reservation.
  - Single machine.
- **agent-coord** (CITED). Hard block at Claude Code `PreToolUse` and at git hooks. "Warm/cold" self-healing locks. Fails open but loud.
- **Review.**
  - Memtrace reviews diffs and pull requests deterministically (AST detectors, YAML rule packs, graph cross-module checks, no LLM in the path). Local `--diff` and `--base/--head` modes never contact the network (CITED).
  - gsd-core already has a `code-review` capability at `execute:post` or `execute:wave:post` producing `REVIEW.md` with reviewer lanes (VERIFIED).
- **Style fingerprint.**
  - Memtrace's `get_style_fingerprint` gives histograms of competing AST idioms (ternary vs if-else, `const` vs `let`, `await` vs `.then`, early return) and the dominant ones. It is "descriptive, not prescriptive", and ratios are null below a minimum sample (CITED).
  - gsd-core's `pattern-mapper` already produces `PATTERNS.md` at `plan:pre` (VERIFIED).

#### Table stakes (coordination, first priority)

| Feature | Why expected | Complexity | Notes |
|---|---|---|---|
| `claim(intent)` returning a lease and the blast radius of the targets | Base of every comparable tool | MEDIUM | `touch` supplies "who touches what" (ADR 38, decision 2). |
| Conflicts delivered in the Guide's verdict at pre-edit, under block and redirect | Hard enforcement at the chokepoint, which advisory leases lack | MEDIUM | The redirect names the other intent and its agent. |
| Expiry on session end and after a configured idle period | Crashed agents must not hold locks | LOW | Self-healing, as in agent-coord's warm/cold model. |
| Pre-commit guard honours other agents' leases | Covers agents with no hooks | LOW | Same `tell(before commit)`. |
| Single-machine lease store in the Fact Store | Solo first | LOW | The shared store is a hypothetical seam until the team store is evaluated. |

#### Differentiators

| Feature | Value proposition | Complexity | Notes |
|---|---|---|---|
| Conflict on dependents, not only on the same file or symbol | File-glob leases miss a caller broken by a signature change | MEDIUM | Quality depends on Code Map completeness. |
| Leases recorded in MemPalace's event log | One shared record for review and diagnostics | LOW | |

#### Review and fingerprint (second and third)

| Feature | Category | Complexity | Notes |
|---|---|---|---|
| `ask({intent: 'check'})` over a diff returns the same verdicts, citable | Table stakes for review | LOW | Not a module (ADR 30). Cheap once the Guide and Rulebook exist. Warden and gsd-core's `code-review` lane can consume it. |
| Verdicts formatted for gsd-core's `REVIEW.md` or a reviewer lane | Differentiator | LOW | A published schema. gsd-core decides whether to consume it. |
| Style fingerprint as a prose-interpreted Rulebook source, served as guidance until a person signs it | Differentiator, last priority | MEDIUM | Must stay descriptive by default. Overlaps gsd-core's `pattern-mapper`, so offer it as an input there rather than a rival. |

#### Anti-features

| Feature | Why requested | Why problematic | Alternative |
|---|---|---|---|
| Hard locks that wait or queue | Simple mental model | Deadlocks and stalled swarms. Comparable tools moved to advisory, expiring leases. | Leases that expire. Conflicts become redirects, and repeats escalate. |
| Agent-judged conflict resolution that auto-applies (Memtrace's agent verdicts) | Autonomy | Conflicts with "a person approves by default" | Escalate to the planner or a person. |
| A separate review module or GitHub app posting comments | Feature parity with Memtrace | Overlaps Warden, which the brief keeps out of scope beyond consuming verdicts | Publish verdicts. Consumers act. |
| Enforcing the style fingerprint immediately | Consistency | It is inferred from prose-like evidence and would generate dismissals | Prose-interpreted class: sign-off first. |
| Worktree-per-agent isolation as the coordination answer | Common practice | Atlas already tracks worktrees, and isolation still shares ports, databases and pushes (agent-coord's point) | Leases across worktrees of one repository (the branch scope is open). |

**Dependencies.**
- Coordination requires 4.4 (`touch`), 4.3 (verdict delivery) and 4.6 (event log). ADR 38: built after the Guide, Rulebook and Code Map.
- Review requires 4.2 and 4.3 only.
- Fingerprint requires 4.2 (source adapter) and the alpha grammar engine (AST idiom counts).

---

### 4.9 Spec grilling and the completeness checklist

**How others do it today.**
- **mattpocock/skills** (MIT; VERIFIED, raw SKILL.md files 2026-12-21).
  - `grill-with-docs` calls two skills, `grilling` and `domain-modeling`.
  - `grilling` maps a design tree, works in rounds, and asks the whole frontier each round (decisions whose prerequisites are settled). Questions are numbered, each with a recommended answer, and worded so "yes" accepts it.
  - Facts are looked up by a fresh-context sub-agent, never asked. Decisions go to the person. Done when the frontier is empty.
  - `domain-modeling` challenges terms against `GLOSSARY.md`, updates it inline, and offers ADRs only when a decision is hard to reverse, surprising and a real trade-off.
- **GitHub Spec Kit** (VERIFIED).
  - `/speckit.clarify` asks at most five questions, one at a time, each with a recommended option and "why it matters".
  - `/speckit.analyze` is strictly read-only. It reports requirements with zero tasks and tasks with no requirement, plus a coverage percentage.
  - `/speckit.checklist` is "unit tests for English" for requirement quality. Agents must not self-approve it.
- **Kiro** (CITED).
  - EARS-format requirements and a `tasks.md` with dependencies. "Sync Files" marks tasks already implemented.
  - An optional requirements analysis uses LLM-plus-SMT checks for ambiguity, contradiction and incompleteness, each surfaced as a two-option question.
- **gsd-core already has** (VERIFIED):
  - `spec-phase`: a Socratic interview with a weighted ambiguity score and a gate, producing `SPEC.md`.
  - `discuss-phase`: interview or assumptions mode, producing `CONTEXT.md`.
  - `checkpoint:decision` tasks in plans.
  - A `gap-analysis` gate at `plan:post`.
  - Gates that block `ship:pre` on artifact frontmatter (`security`: `threats_open` equals 0; `broken-windows`: `open_count` equals 0).

#### Table stakes

| Feature | Why expected | Complexity | Notes |
|---|---|---|---|
| Grilling through `ask({intent:'plan'})` and `tell({kind:'answer'})`: numbered questions, a recommended answer each, the environment's rules and facts as context | PRD 4.9, the grilling pattern | MEDIUM | Inside the Guide (ADR 36). |
| Planner route: when a planner is in use, questions go back to it; Atlas asks directly only in a direct conversation | Team direction, answer 9 | LOW | A session property. In gsd-core the person-facing asker is the discuss or spec workflow, so that is where questions land. |
| Facts looked up, not asked: the Code Map, SDK Catalog and Memory answer what they can before a question is posed | Grilling discipline. Saves the person's attention. | MEDIUM | Atlas's advantage: it has the facts locally. |
| Unanswered points researched and reported as pitfalls and open issues, never silently guessed | PRD 4.9, 12.2 | MEDIUM | Output is a report the planner can show. |
| Request becomes a checklist of features and enhancements; delivered, open or removed-by-a-person per item | PRD 12.1, ADR 36 | MEDIUM | An agent cannot remove an item from scope. |
| Completeness check on stop, commit and pull request events; open items redirect | "Nothing quietly dropped" | MEDIUM | Claude Code and Codex `Stop` can force continuation with a reason. Cursor `stop` `followup_message`. Pre-commit or CI for the rest. |

#### Differentiators

| Feature | Value proposition | Complexity | Notes |
|---|---|---|---|
| Environment-aware questions ("this needs watchOS 11; your target is 10: guard or raise the target?") | No generic griller knows the SDK facts | MEDIUM | Joins 4.1, 4.2 and the grilling loop. |
| The person's answers written as OKF Decision and glossary proposals linked to the request | Decisions become checkable, not ignorable | MEDIUM | `domain-modeling` pattern, but in OKF and person-approved. |
| Completeness judged against the checklist, not the agent's own report | Addresses agents claiming "done" | MEDIUM | Spec Kit warns against self-approval. Atlas makes it structural. |
| Counting "vague points that reached code unresolved" | Directly feeds the PRD 12.2 measure | LOW | From the checklist plus Memory. |

#### Anti-features

| Feature | Why requested | Why problematic | Alternative |
|---|---|---|---|
| Atlas running its own interview inside a gsd-core session | Atlas "owns" grilling | Duplicates `spec-phase` and `discuss-phase` and breaks the planner-owns-it direction | Hand questions to gsd-core's discuss or spec step. Gsd-core asks the person. |
| A numeric ambiguity gate inside Atlas | gsd-core's spec-phase has one | Two competing scores for one spec | Supply questions, facts and researched pitfalls. Gsd-core keeps its own gate. |
| Treating a completed task list as a completed request | Easy signal | Tasks can be done while features are dropped, which is the exact failure the team named | Checklist items are features and enhancements from the request, checked against delivered code and verdicts. |
| Unbounded question rounds | Thoroughness | Fatigue and stalled work | Frontier-based rounds. Facts looked up. The person ends the session. |
| Auto-resolving vague points with an LLM critic (as Kiro offers) | Speed | "It doesn't silently guess" (PRD 4.9) | Research and report. The person decides. |

**Dependencies.**
- Requires 4.3 (Guide entry points and Stop/commit verdicts), 4.2 and 4.1 (rules and facts as context), 4.4 and 4.6 (research for unanswered points), and OKF writing (proposals).
- In gsd-core it meets `spec-phase`, `discuss-phase`, `gap-analysis` and the `ship:pre` gates.

---

## What gsd-core would call first

gsd-core is a capability host. Its twelve Loop Extension Points (`discuss:pre/post`, `plan:pre/post`, `execute:pre`, `execute:wave:pre/post`, `execute:post`, `verify:pre/post`, `ship:pre/post`) take three hook kinds: `step`, `contribution` (text injected into the planner, executor or verifier prompt) and `gate` (a check that may block). Third-party capabilities install through a versioned manifest with a consent gate (VERIFIED: gsd-core ADR-857, ADR-1244, `capabilities/*/capability.json`).

An Atlas capability is therefore the natural first integration. It meets gsd-core at published interfaces: a manifest, fragments, MCP tools and artefact frontmatter. Its `engines.gsd` range must stay open-ended and never become a pin (rule 4).

Ranked by value to gsd-core and by how little it risks gsd-core's loop. Every entry is `onError: skip` unless noted.

1. **`plan:pre` contribution into the planner: environment rules plus blast radius.**
   - The fragment calls `ask({intent:'plan'})` and `touch` for the phase's targets and returns rules, facts, affected subsystems and tests, and SDK-fit warnings.
   - gsd-core's planner already asks graphify the same question (`graphify affected --depth 2`), so Atlas answers a question gsd-core already has.
   - Read-only, no blocking risk.
   - Needs 4.1, 4.2 (fact rules), 4.4 `touch`.
2. **`discuss:pre` contribution, and `spec-phase` input: grilling questions with recommended answers, facts already looked up, and researched pitfalls.**
   - The planner route from team direction.
   - Needs the 4.9 question generation, but not the checklist yet.
3. **Pre-edit hook in the runtime** (Claude Code first, then the Codex forwarder): `tell(before edit)`, giving `deny` with rule, way and facts.
   - Ships as Atlas's own hook (plugin `hooks/hooks.json` or project settings). It runs alongside gsd-core's existing `PreToolUse` guards on `Write|Edit`. Claude Code runs matched hooks in parallel.
   - gsd-core's capability manifests declare `hooks: []` today, so a capability-declared runtime hook would be a first for gsd-core. Shipping Atlas's hook in Atlas's own plugin avoids depending on that (ASSUMED; check with gsd-core's hook projection).
4. **`verify:pre` or `ship:pre` gate: completeness checklist.**
   - Atlas writes a checklist artefact with frontmatter `items_open: N`. The gate uses gsd-core's existing `artifact-frontmatter-equals` predicate, the same pattern `security` and `broken-windows` use.
   - Blocking is gsd-core's choice (`blocking: true|false`).
5. **`execute:wave:post` gate: the `full` lane** (linters, SDK availability over the wave's diff), mirroring the `drift` gates.
6. **`verify:post` and `ship:post`: `tell` decisions and pull-request events into Memory.**
   - Must be reconciled with gsd-core's `mempalace` capability, which already captures at those points (see 4.6 anti-features).
7. **Later:** review verdicts as input to gsd-core's `code-review` step, and coordination leases when gsd-core runs parallel executors in one repository.

The first two calls are reads that improve plans immediately. The third is the core value from PROJECT.md (block and redirect). The fourth turns the PRD's completeness measure into a gsd-core gate without Atlas owning gsd-core's loop.

---

## Feature Dependencies

```
[Environment profile 4.1]
    └──scopes──> [Rulebook judge 4.2] <──facts── [SDK Catalog build/lookup]
                         │                              ▲
                         │                              └── providers: TS (lib.d.ts, @types, all.json), Apple (local SDK, docs JSON, Xcode MCP)
                         ▼
[Code Map touch 4.4] ──fresh facts, overlay──> [Guide ask/tell 4.3] ──surfaces──> MCP, Claude Code/Codex hooks, pre-commit/CI, gsd-core capability
       │   ▲                                         │
       │   └── alpha: Source Tree, indexer, Fact Store, TS precise resolver, Command Runner
       │                                             ▼ (tell is the only write path, queued)
       └──history/co-change 4.5 ──links──> [Memory record/recall/link 4.6] ──> MemPalace (beside, MCP)
                                                     │
[Grilling + checklist 4.9] <── rules, facts, research ┘ ; checklist verdicts on Stop/commit/PR via Guide
[Improver 4.7] <── verdict history, dismissals (Memory) ──proposes via──> Rulebook apply
[Coordination 4.8] <── touch (4.4) + event log (4.6) ; conflicts delivered by Guide (4.3)
[Review 4.8] = Guide ask(check) over a diff (needs 4.2, 4.3 only)
[Style fingerprint 4.8] ──is a prose-interpreted source of──> Rulebook (sign-off before enforcing)
```

### Dependency notes

- **The Guide (4.3) requires the Rulebook (4.2) and the Code Map (4.4).** "No facts, no block" means a redirect can't be built without a judged rule and fresh facts. Build the `fast` lane of `judge` and `touch` before the hooks.
- **The Rulebook requires the environment profile (4.1).** Until a person confirms it, everything advises, so the profile is the switch that turns enforcement on.
- **Memory (4.6) requires the Guide's `tell`.** All writes arrive through it. Memory can trail the Guide, because verdicts never wait on it.
- **The Improver (4.7) requires Memory history.** It has nothing to learn from until verdicts and dismissals accumulate. It belongs at the end of v0.2.
- **Coordination (4.8) requires `touch` and Memory's event log.** ADR 38 places it after the Guide, Rulebook and Code Map.
- **The completeness checklist (4.9) enhances the Guide.** Its Stop, commit and pull-request redirects reuse the verdict path.
- **Review (4.8) is nearly free once 4.2 and 4.3 exist.** It is a `check` intent over a diff.
- **Atlas Memory may conflict with gsd-core's `mempalace` capability.** Both write to MemPalace for the same project, unless they share a palace or wing and split responsibilities. This is a team question.

---

## v0.2 Scope Recommendation

### In v0.2 (validates the core value: ask, get the rule, be redirected)

- [ ] Environment profile: propose, confirm, OKF (TypeScript first, then Apple). This is the switch for enforcement.
- [ ] SDK Catalog: Node and TypeScript provider, then the Apple local-SDK provider. Docs JSON for availability. Built on the machine.
- [ ] Rulebook `judge`/`apply` with exact-fact rule families and authored OKF rules. Guidance served with citations, never blocking. `fast` and `full` lanes.
- [ ] Guide `ask`/`tell` over MCP. Claude Code `PreToolUse` deny with redirect (including Xcode MCP write tools). Git pre-commit and CI backstop. Fail open. Escalation on repeats.
- [ ] Code Map `touch` through the codegraph adapter (locked version, telemetry, watcher and upgrade check off) and the alpha back-end. Routing table with shadow comparison as the instrument for the PRD 14.2 evaluation.
- [ ] Code history: "when did this change?" from git, cached per commit.
- [ ] Memory port to MemPalace (`record`, `recall`, `link`) for verdicts and decisions. "When was this decided?" with citations.
- [ ] Grilling through the planner route, plus the request checklist with Stop, commit and pull-request redirects.
- [ ] gsd-core capability: `plan:pre` contribution, `discuss:pre` contribution, checklist gate at `verify:pre` or `ship:pre`.

### Add after the core works, still within v0.2 if the core holds

- [ ] Codex forwarder. Add it once the Claude Code adapter is proven, since the shapes match.
- [ ] Prose-interpreted rules (HIG, App Store Review Guidelines) with sign-off. Add them once authored and exact rules enforce cleanly.
- [ ] Precise Swift tier on a Mac. Needed for Apple validation on the private app, and its absence only produces `unchecked` gaps.
- [ ] Coordination `claim`/`release` with conflicts in verdicts. First priority among the extras, but it depends on `touch` completeness.
- [ ] Review `check` intent over a diff. Cheap once the Guide exists.
- [ ] Improver `review(since)` at default autonomy. Add it when verdict history exists.
- [ ] GitHub events into Memory.

### Later than v0.2

- [ ] Style fingerprint. Last in team order, and it overlaps gsd-core's `pattern-mapper`.
- [ ] Autonomy levels above the default. They need a track record of proposals.
- [ ] Cursor adapter. Its hook docs moved to "Grok Build" during research and its pre-edit coverage is unclear, so re-check first.
- [ ] Shared lease store and shared session ledger. Hypothetical seams until the team store is evaluated.
- [ ] Linked projects. A PRD 14.2 evaluation item.
- [ ] Co-change ranking in `touch`. Valuable, but not needed for block and redirect.

---

## Feature Prioritization Matrix

| Feature | User value | Implementation cost | Priority |
|---|---|---|---|
| Environment profile (propose and confirm) | HIGH | MEDIUM | P1 |
| Exact-fact rules (TypeScript, Apple availability and deprecation) | HIGH | HIGH | P1 |
| Authored OKF rules and precedence | HIGH | MEDIUM | P1 |
| Guide `ask` over MCP | HIGH | MEDIUM | P1 |
| Claude Code pre-edit deny with redirect | HIGH | MEDIUM | P1 |
| Pre-commit and CI backstop | HIGH | LOW | P1 |
| Code Map `touch` (codegraph adapter plus alpha) | HIGH | HIGH | P1 |
| gsd-core `plan:pre` and `discuss:pre` contributions | HIGH | LOW | P1 |
| Grilling (planner route) | HIGH | MEDIUM | P1 |
| Completeness checklist and gate | HIGH | MEDIUM | P1 |
| Memory `record`/`recall`/`link` for decisions | HIGH | MEDIUM | P1 |
| "When did this change?" from git | MEDIUM | LOW | P1 |
| Codex forwarder | MEDIUM | LOW | P2 |
| Prose-interpreted rules with sign-off | MEDIUM | MEDIUM | P2 |
| Precise Swift tier | MEDIUM | HIGH | P2 |
| Coordination leases | MEDIUM | MEDIUM | P2 |
| Review `check` over a diff | MEDIUM | LOW | P2 |
| Improver at default autonomy | MEDIUM | MEDIUM | P2 |
| GitHub events into Memory | MEDIUM | MEDIUM | P2 |
| Style fingerprint | LOW | MEDIUM | P3 |
| Higher autonomy levels | LOW | MEDIUM | P3 |
| Cursor adapter | LOW | MEDIUM | P3 |
| Co-change in `touch` | MEDIUM | MEDIUM | P3 |

**Priority key.** P1: needed for the v0.2 core value. P2: add once P1 holds. P3: later.

---

## Competitor and Comparable Feature Analysis

| Feature | Memtrace (ideas only) | codegraph | MemPalace | Agent Mail / agent-coord | Spec Kit / Kiro | gsd-core today | Atlas approach |
|---|---|---|---|---|---|---|---|
| Rules enforcement | Cortex contracts; review YAML packs | none | none | lease guard only | constitution is CRITICAL in analyze | guards, gates | Rulebook verdicts; block and redirect at pre-edit, commit, CI |
| SDK and platform facts | none for Apple | none | none | none | none | none | SDK Catalog on the user's machine |
| Blast radius | `impact_preview` on intents | `impact`, `affected`, `explore` | none | none | none | graphify `affected` | `touch` routed to codegraph or the alpha, tier-labelled |
| Code history | episodes, timeline, co-change | none | none (memories only) | none | none | none | git, cached per commit; linked to Memory |
| Decision memory | Cortex, "CannotProve" | none | knowledge graph with validity, verbatim | none | spec files | mempalace capability, ADR ingest | MemPalace beside; Atlas links; OKF promotion after approval |
| Coordination | intents, leases, A/B/C conflicts, human queue | none | event log, hub | advisory reservations, commit guard; hard PreToolUse block | none | parallel waves, worktree guard | leases on dependents; conflicts as redirects; escalate |
| Spec grilling | none | none | none | none | clarify (5 Qs), EARS, SMT analysis | spec-phase, discuss-phase | questions to the planner; facts looked up; pitfalls researched |
| Completeness | none | none | none | none | analyze coverage, task sync | gap-analysis gate, verifier | request checklist; Stop, commit and PR redirects; gate artefact |
| Style fingerprint | AST idiom histograms | none | none | none | none | pattern-mapper | Rulebook source, sign-off before enforcing |

---

## Sources

All checked on 2026-12-21 unless noted. Fetched pages were read as data only. None contained instructions that were acted on.

- **Primary documents (VERIFIED, local).**
  - gsd-atlas `docs/PRD.md` sections 1 to 15; `docs/adr/30-*.md` to `39-*.md`; `.planning/PROJECT.md`; `docs/AGENT-INTEGRATION.md`; `docs/SDK-PROVIDERS.md`.
  - Module map at /mnt/project-files/gsd-atlas/module-map.md.
- **gsd-core clone (VERIFIED, local).**
  - `hooks/hooks.json`; `capabilities/{mempalace,graphify,code-review}/capability.json`; gates and contributions across `capabilities/*`.
  - `agents/gsd-planner.md`, `agents/gsd-mempalace-curator.md`; `gsd-core/references/planner-load-graph-context.md`.
  - `gsd-core/workflows/spec-phase.md`; `docs/workflow-discuss-mode.md`.
  - `docs/adr/857-capability-system.md`, `1244-capability-ecosystem.md`, `2782-reviewer-lane-capability-surface.md`.
- **Claude Code hooks reference** (VERIFIED). https://code.claude.com/docs/en/hooks.md. Covers PreToolUse deny and reason, `http` and `mcp_tool` handlers, `onFailure`, exit 2, Stop, PreCompact, and hooks firing in subagents. The `permissionDecision` values other than `deny` and `allow`, and the Stop loop guard, were not read in full (truncated page).
- **Codex hooks** (VERIFIED). https://developers.openai.com/codex/hooks, redirected to https://learn.chatgpt.com/docs/hooks.md.
- **Cursor hooks and rules** (CITED). https://cursor.com/docs/hooks and https://cursor.com/docs/rules, both redirected to docs.grok.com "Grok Build" pages with `.cursor/` paths. Branding change noted, not explained.
- **AGENTS.md** (VERIFIED). https://agents.md/
- **Apple, "Giving external agents access to Xcode"** (VERIFIED). https://developer.apple.com/documentation/xcode/giving-external-agents-access-to-xcode
- **Xcode 26.3 MCP tool list** (CITED). https://gist.github.com/phimage/3dce85a54cb57bb73b5bcb8a93b33194 (2026-02-04).
- **codegraph README** (CITED). https://github.com/colbymchenry/codegraph. Default telemetry was not visible in the part read; PRD 6.1 states it is on by default.
- **MemPalace README** (CITED). https://github.com/mempalace/mempalace (v3.12.0 badge).
- **Memtrace docs, ideas only** (CITED). https://www.memtrace.io/docs/features/fleet, /features/cortex, /capabilities, /mcp/skills, /features/search (style fingerprint), /features/code-reviewer, /cli/code-review.
- **MCP Agent Mail** (CITED). https://github.com/Dicklesworthstone/mcp_agent_mail and the _rust README; https://mcpagentmail.com/
- **agent-coord** (CITED). https://github.com/v2matosevic/agent-coord
- **mattpocock/skills** (VERIFIED). Repository page plus raw `skills/engineering/grill-with-docs/SKILL.md`, `skills/productivity/grilling/SKILL.md` and `skills/engineering/domain-modeling/SKILL.md` (MIT).
- **GitHub Spec Kit** (VERIFIED). `docs/reference/agentic-sdd.md`; `templates/commands/{analyze,clarify,checklist}.md` at https://github.com/github/spec-kit
- **Kiro** (CITED). https://kiro.dev/docs/specs.md; https://kiro.dev/docs/specs/feature-specs/requirements-first/; https://kiro.dev/blog/deep-spec-analysis/ (2026-05-12).
- **Code Maat, change coupling** (CITED). https://github.com/adamtornhill/code-maat

## Process notes

- **Skipped** (gsd-tools CLI unavailable, per the brief): `gsd_run query research-plan`, `classify-confidence`, `research-store put`, and the `agent-skills` self-load. Confidence labels were set by hand: VERIFIED for primary sources read, CITED for summarised vendor or secondary pages, ASSUMED where inferred.
- **Not researched:** deployments (ADR 39) and opt-in usage counts (ADR 15), which are outside PRD section 4. They appear only as dependencies.

---
*Feature research for: gsd-atlas v0.2 "Guide, Map and Memory"*
*Researched: 2026-12-21*
