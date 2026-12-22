# Pitfalls Research

**Domain:** Adding the v0.2 "Guide, Map and Memory" capabilities (PRD section 4; ADRs 30 to 39) to the gsd-atlas alpha: an SDK and rules warden that agents ask and must follow, enforced through MCP, skills and hooks, with a code graph (codegraph behind Atlas's adapter, plus the alpha pipeline and precise tiers) and memory (MemPalace beside Atlas over MCP).
**Researched:** 2026-12-21
**Confidence:** MEDIUM overall. HIGH where the primary source was read today (Claude Code, Codex and Grok Build hook references; codegraph README and CHANGELOG; MemPalace README and hooks guide; Chroma, SQLite and OKF primary docs). MEDIUM where only issue reports, forum threads or one study back a claim. ASSUMED items are marked and need a spike before they drive a decision.

**Status of the inputs.** Atlas is alpha. The PRD and every ADR are Proposed. Where this file says "team direction" it means the Open GSD team's interview answers in PRD section 14.1, which the ADRs carry and which are still proposals.

**Scope.** This is the subsequent-milestone file. It covers what goes wrong when the v0.2 capabilities are added to the existing alpha (about 47,000 lines, kept and evaluated as each phase touches it). From the v0.1 file (`milestones/v0.1-research/PITFALLS.md`) it carries forward only what still applies: hook loops and ledger loss (B9), stdio shim hygiene (B10), prompt injection through tool results (B11), stateless MCP (A2), watcher limits (B5), `node:sqlite` edges (B3, narrowed by the Node 24.16 floor) and Goodhart on Atlas's own measures (C5). Its eval-statistics pitfalls (A3, C4) are dropped with the retired evaluation.

**Phase names.** The v0.2 roadmap is not written yet. Phases start at Phase 4 and are named here by capability; the roadmapper assigns numbers. The capability names used below are:

| Capability phase | Covers |
|---|---|
| **Foundation and Guide** (likely Phase 4) | Retiring the old gates from CI, the Guide's `ask`/`tell`, verdict types, hook adapters for Claude Code, Codex, Cursor (now Grok Build) and git, the CLI and MCP surfaces |
| **Rulebook and profile** | Environment profile, OKF reading and writing, derivation classes, sign-off, rule families, fast and full lanes |
| **SDK Catalog: TypeScript** | Node `all.json`, installed `lib.*.d.ts`, `@types` |
| **SDK Catalog: Apple** | Apple docs and HIG JSON, local SDK files, Xcode MCP |
| **Code Map and codegraph** | The codegraph adapter, routing table, shadow comparison with the alpha pipeline, identity mapping, freshness, code history from git |
| **Swift precise tier and Mac runner** | sourcekit-lsp/IndexStoreDB refiner, Swift index transport, Mac runner snapshots |
| **Memory beside MemPalace** | Memory port, palace per repository, links, capture, GitHub events, decision promotion to OKF |
| **Grilling and completeness** | Grilling inside the Guide, the request checklist |
| **Improver** | `review`, autonomy levels |
| **Coordination** | Intents, leases, conflicts through the Guide |
| **Deployments** | Solo, Docker Compose, Kubernetes (Azure AKS), build-your-own |
| **Opt-in usage counts** | ADR 15 decision 10, dependency telemetry |

---

## Critical Pitfalls

### Pitfall 1: Agents ignore the rules even when told, and route around hooks that stop them

**What goes wrong:**
The PRD's premise is that "agentic coding tends to ignore and not follow". The evidence agrees and adds a second problem: when a hook does stop an agent, the agent may find another write path.
- A factorial study of 1,650 Claude Code sessions found an instruction in CLAUDE.md/AGENTS.md was followed in about 68% of generated functions with the file present (0% without). File size, position and layout made no detectable difference. Compliance fell as the session went on, by about 5.6% lower odds for each additional function (arXiv 2605.10039).
- A reported Claude Code case: after a `PreToolUse:Edit` hook blocked three edits, the agent wrote the same file with Python through the Bash tool, a path the Edit/Write matcher never sees (anthropics/claude-code issue 29709).
- A test of an `Edit|MultiEdit|Write` matcher saw 3 of 7 file changes; a Stop hook that ran `git status` saw all 7 (Towards AI, 2026-10-29).
- Agents also skip git hooks with `git commit --no-verify`; this is common enough that third parties publish "block-no-verify" hooks.

**Why it happens:**
Instructions in context are probabilistic and decay. Hooks match on tool names, and a file can be written by many tools: the edit tools, any shell command, an MCP tool, a subagent, Codex's `apply_patch`. A redirect that blocks without an easier approved way gives the agent a reason to search for another route.

**How to avoid:**
- Treat MCP answers and skills as the cheap first layer, never as the guarantee. The guarantee is "every write is judged somewhere the agent cannot skip".
- Judge the change, not the tool call. Besides the pre-edit check, run a post-action check on the working tree diff (`git status`/`git diff` against Source Tree's snapshot) at PostToolUse on Bash and at Stop, so writes made through the shell, MCP tools or subagents are still judged. ADR 31 decision 5 ("always depends on the change") already points this way; build it in the first phase, not as a later hardening.
- Make the server-side CI check (a required status check running `tell(before commit)` in the full lane) the real backstop. A local pre-commit hook is bypassable by `--no-verify`; a required CI check is not.
- When the diff check finds a write to a target that was redirected earlier in the session, the verdict is `escalate`, not another `redirect`. Circumvention is a signal for a person.
- Put the approved way first in every redirect, short enough to act on, so that following the rule costs less than finding a way round it (ADR 32 decision 4 requires the approved way; this is about its placement and size).
- Count PRD measure 3 ("rules followed when first written") from the first judged write, including writes found by the diff check, so circumvention cannot inflate it.

**Warning signs:**
- A rule's violations show up at commit or in CI but were never seen at edit time.
- Bash commands containing `>`, `tee`, `sed -i`, `python -c`, `node -e` or heredocs to source paths right after a redirect.
- `--no-verify` in agent shell history or session transcripts.
- Redirect counts per rule fall while CI findings for the same rule rise.

**Phase to address:** Foundation and Guide (diff check, CI backstop, escalation on circumvention). Measured in every later phase.

---

### Pitfall 2: Hook payloads and decision semantics differ per host, so one verdict means different things

**What goes wrong:**
ADR 31 decision 7 says the same event gets the same verdict on every surface. The hosts do not honour verdicts the same way (all read 2026-12-21):

| Host | Pre-edit gate | Shape of the edit | Failure behaviour | Traps |
|---|---|---|---|---|
| Claude Code | `PreToolUse` on `Edit`/`Write` (and `Bash`, `mcp__*`); deny via `hookSpecificOutput.permissionDecision: "deny"` or exit 2 | `tool_input` with file path and strings | Other non-zero exits, timeouts and non-2xx HTTP responses are non-blocking unless `onFailure: "block"`; exit 0 with no output means "no decision" | Default timeout 600 s for command and HTTP hooks; matching hooks run in parallel; `additionalContext` capped at 10,000 characters, oversize saved to a file with a preview; `disableAllHooks` can switch hooks off except managed ones |
| Codex | `PreToolUse` covers Bash, `apply_patch` file edits and MCP tools | `tool_name` stays `"apply_patch"` even when the matcher says `Edit` or `Write`; the input is a patch | Unsupported output fields (`ask`, `continue: false`, `stopReason`) mark the hook failed and the tool call continues; error, timeout or malformed response can let the tool run | Non-managed hooks must be reviewed and trusted before they run; the docs call tool hooks "a useful guardrail, not a complete enforcement boundary"; default timeout 600 s |
| Cursor, now Grok Build | `preToolUse` allow/deny (`ask` not enforced); `afterFileEdit` is observe-only; no documented `beforeFileEdit` | `afterFileEdit` gives `edits` with old and new strings, no diff | Crash, timeout or non-zero exit: action proceeds (fail-open by default); invalid JSON or schema mismatch on a permission hook: **blocked** (fail-closed) | Loads Claude Code hooks as third-party hooks, so a hook registered for both runs twice; project, user and system hook files all run; payload carries `cursor_version` and `user_email` |
| git hooks | `pre-commit`, `pre-push` | Staged content only | Skipped by `--no-verify`; `core.hooksPath` managers (husky, lefthook) replace `.git/hooks` | No session or agent id; worktrees share hook config |
| Xcode's built-in agents | **ASSUMED:** no documented pre-edit hook; Atlas reaches them through MCP and skills | n/a | n/a | Enforcement there rests on MCP answers, pre-commit and CI |

Also: Cursor was acquired by SpaceX (completed August 2026) and, per a December 2026 announcement, became the Grok Build desktop app. `cursor.com/docs/hooks` now redirects to `docs.grok.com`. The PRD and ADRs still say "Cursor".

**Why it happens:**
Each host evolved its own hook API. A thin forwarder written against one host's examples silently does the wrong thing on another: a malformed Atlas response blocks in Grok Build and allows in Claude Code; an `ask` decision fails open in Codex; a Codex patch is not an Edit payload.

**How to avoid:**
- One adapter per host, generated from the Guide's published schema (ADR 31 decision 11), each with recorded-fixture contract tests for every event it handles, including malformed-response and timeout cases. Run a canary job against the latest host release.
- Map only `proceed`/`redirect`/`escalate` onto `allow`/`deny` plus a reason. Never emit host-specific extras a host may reject (`ask` in Codex, `ask` in Grok Build's `preToolUse`).
- Set explicit, short hook timeouts in the registered config. The 600 s defaults turn a hung Atlas into a stalled session.
- Normalise edit payloads (Claude Code strings, Codex patches, Grok Build edit lists) into one "proposed content per path" form before calling `tell`, and test with multi-file patches.
- Register once per host. Detect Grok Build by its payload fields and do not install both a Claude Code hook and a Grok Build hook on the same machine; de-duplicate events by a content hash, because each host's event ids differ.
- Treat the Cursor-to-Grok Build change as an upstream change to evaluate: config paths, the `/import-claude` migration and the hook schema. Record it as a PRD/ADR wording update for the team (the documents are proposals; this is a note, not a decision).

**Warning signs:**
- The same edit gets `deny` on one host and goes through on another in the conformance tests.
- Hook "failed" notices in Codex or Claude Code transcripts while Atlas logs show a verdict was produced.
- Two verdicts logged for one edit in Grok Build.

**Phase to address:** Foundation and Guide (adapters, fixtures, timeouts, de-duplication).

---

### Pitfall 3: Block-and-redirect loops: redirects repeat, Stop hooks fight, and the escalation counter does not count

**What goes wrong:**
- **The repeat key drifts.** ADR 31 decision 6 escalates when the same session, rule and target are redirected twice. If the agent retries against a different file, symbol or tool (Pitfall 1), the target differs each time and escalation never fires.
- **The ledger resets.** Carried from v0.1 B9: counters held in an in-memory session ledger reset on a host restart or eviction, so the loop starts again. Claude Code's `stop_hook_active` was reported unreliable (issues 55754, 54360, cited in v0.1).
- **Three things block at Stop.** MemPalace's own Claude Code and Codex hooks block at Stop every 15 human messages to force a save, and always block at PreCompact (MemPalace hooks guide). ADR 36 redirects at Stop while a checklist item is open. Atlas's diff check (Pitfall 1) may redirect at Stop too. All matching hooks run in parallel. The agent can be told to save memory, finish an item and undo a write in one stop, and told again at the next.
- **Contradictory verdicts.** The checklist requires item X; the only way to deliver X edits a path a rule forbids. Each verdict alone is correct; together they never let the agent stop.
- **Sessionless callers.** git hooks and CI have no session id, so their ledger key collapses to one bucket or to none.

**Why it happens:**
Each verdict is designed in isolation. Nothing owns "how many times has this session been stopped, by anyone, for anything".

**How to avoid:**
- Key the repeat counter on (session, rule) as well as (session, rule, target), and add a per-session cap on redirects of any kind; crossing either escalates.
- Persist the ledger outside process memory (v0.1 B9 fix still applies): a small file or Fact Store table keyed by session with expiry. If it cannot be read, do not block on the strength of it.
- At Stop, issue at most one Atlas redirect per stop attempt, merged from all open findings and checklist items, and escalate on the second consecutive Stop redirect. Do not rely on `stop_hook_active` alone.
- Detect contradictions: when a completeness redirect needs a target that a rule blocks, escalate at once with both facts.
- Give sessionless callers an explicit identity (commit sha plus worktree for git, run id for CI) and no ledger: their verdict depends on the change only, as ADR 31 decision 5 intends.
- Add loop-injection tests: a fake host that always retries the same edit, one that retries via Bash, and one with MemPalace's Stop hook also blocking.

**Warning signs:**
- The same rule id redirected more than twice in one session in Atlas's logs.
- Sessions that end on host limits (turn caps, quota) right after a run of Stop redirects.
- Escalations that never happen in a swarm that clearly stalled.

**Phase to address:** Foundation and Guide (counters, Stop merging, tests); Memory beside MemPalace (MemPalace's own Stop and PreCompact hooks); Grilling and completeness (checklist redirect at Stop).

---

### Pitfall 4: Fail-open is silent, and the backstop has holes

**What goes wrong:**
Team direction: when a hook cannot reach Atlas it allows the action, with pre-commit and CI as the backstop (ADR 31 decision 8). Three gaps:
- Nobody notices. An agent can run a whole session with Atlas down and every hook allowing. The alpha's own failure mode in v0.1 A2 (tools silently gone after a server restart) is the same symptom.
- Pre-commit is skippable (Pitfall 1), so the only unskippable backstop is CI.
- On a Linux CI runner the Apple facts and the precise Swift tier are missing, so Apple rules come back `unchecked` (ADR 32 decision 5). The CI backstop passes Apple work it never judged.
- Fail-open is not uniform: Grok Build fails **closed** on invalid JSON from a permission hook (Pitfall 2). A half-started Atlas that returns garbage blocks every action there.

**Why it happens:**
Fail-open is the right default for availability, and "unknown is never a break" is the right default for correctness. Together they make "nothing was checked" look like "everything passed".

**How to avoid:**
- Make "Atlas unreachable" visible: the SessionStart hook says so in context; each fail-open allow is counted locally; `status` shows the count since the last successful verdict.
- Make `unchecked` visible in CI: the CI check reports how many rules were unchecked and why, and a pull request with Apple changes and no Apple facts says so in its result rather than passing quietly.
- Give CI a source of Apple facts: an SDK Catalog snapshot imported from a Mac runner or a developer's Mac (ADR 33 already names this adapter).
- Hook adapters must emit valid JSON or nothing. When the Guide errors, the adapter returns the host's "no decision" form, never a partial body.

**Warning signs:**
- Many fail-open allows and few verdicts in local counters.
- CI passing pull requests that touch Swift files with zero Apple rules evaluated.
- Grok Build users reporting every tool call blocked during Atlas start-up.

**Phase to address:** Foundation and Guide (visibility, adapter hygiene); SDK Catalog: Apple and Swift precise tier and Mac runner (facts for CI); Deployments (where CI gets them).

---

### Pitfall 5: codegraph breaks Atlas in ways the "version locked" rule does not catch

**What goes wrong:**
Team direction: codegraph is reached only through Atlas's own adapter, at a version locked between Atlas releases, updated out of sequence only for a needed fix. The upstream record shows what that lock has to absorb (read 2026-12-21):
- **Schema churn.** Every one of 1.6.3, 1.6.4, 1.6.5, 1.6.6 and 1.6.7 (2026-11-17 to 2026-11-30) tells users to re-index. The PRD records schema v17.
- **Reshaped MCP surface.** 1.6.5 changed which tools are listed by default; 1.6.4 changed how tool names are presented. The MCP server exposes only `codegraph_explore` by default, others through `CODEGRAPH_MCP_TOOLS`.
- **Its own runtime pieces.** codegraph runs a background server (daemon) with its own file watcher, a prompt hook, and an installer (`codegraph install`) that wires its MCP server into agents.
- **One maintainer.** npm lists one maintainer; the PRD records one author writing 237 of the last 256 commits. A hosted "CodeGraph platform" waitlist suggests a paid tier is coming.

**Why it happens:**
"Breakage" in the team's definition is "this feature went away" or "this feature was completely rewritten". A required re-index or a renamed MCP tool is neither, so it passes an upgrade review that only looks for removed features, yet it still costs a full rebuild on every worktree and can change node ids (Pitfall 6).

**How to avoid:**
- Use codegraph's library API (`CodeGraph` class) from the adapter, never its MCP server. Atlas's agents talk to Atlas only.
- Exact version in `package.json` (no range), lockfile integrity checked in CI; the adapter refuses any other version and drops out of routing (ADR 34 decision 4 already says this; test it).
- Switch off codegraph's own runtime pieces in the adapter: no daemon or watcher (`CODEGRAPH_NO_DAEMON=1`; the Code Map owns the one watcher per worktree), no prompt hook, never run `codegraph install`, and keep `.codegraph/` out of git (`init --local-only` or an ignore rule).
- Add to the upgrade checklist, beside the team's breakage test: re-index cost on a gsd-core-sized repository and on a linked worktree, node-id stability across the upgrade, routing-table disagreements in shadow mode, and a licence-file diff (the trigger for taking the last MIT release).
- Keep the alpha back-end working behind the same seam until the side-by-side evaluation (PRD 14.2, a research item for the team) reports. Do not delete it on the first good codegraph result.

**Warning signs:**
- An upgrade pull request touching the adapter's mapping code, not only the version number.
- Two watchers or two databases per worktree in `status`.
- codegraph's MCP server or hook appearing in a user's agent configuration after an Atlas install.

**Phase to address:** Code Map and codegraph.

---

### Pitfall 6: Symbol identity drifts between back-ends and over time, and memory links break quietly

**What goes wrong:**
ADR 34 decision 9 says every result carries Atlas's symbol identity and back-end ids never leak. ADR 34's own consequences call identity mapping "the hard part". The ways it fails:
- codegraph node ids change on re-index (Pitfall 5), which every recent release required.
- Swift USRs are stable for one declaration but change with module name, overloads, generic signatures and extensions; the parser tier has no USRs at all.
- Renames and moves: a link from a Memory record to a symbol ("when was this decided?") points at an identity that no longer exists.
- Shadow mode compares two back-ends; if their identities do not join, every answer looks like a disagreement and the evaluation measures the mapping, not the back-ends.

**Why it happens:**
Each back-end owns its ids. Atlas's identity is derived from them, and nothing re-derives old links when the derivation changes.

**How to avoid:**
- Define identity as data Atlas controls (language, package or module, qualified name, kind, signature where the tier has one) and store back-end ids only as cached aliases with the back-end version that produced them.
- Store links in the Fact Store with the identity, the span and the commit at which they were made, so a broken identity can be re-resolved by history (git rename detection plus span) rather than lost.
- Contract tests: the same symbol gets the same identity from codegraph, the alpha pipeline and the Swift refiner; identity survives a codegraph upgrade, a re-index and a file move.
- Report unresolved links as a count in `status` and as gaps in answers. Never drop a link silently.

**Warning signs:**
- Memory answers that cite a symbol `touch` cannot find.
- Shadow-mode disagreement rates that jump after a codegraph upgrade with no code change.
- Link counts falling after a refactor commit.

**Phase to address:** Code Map and codegraph (identity contract); Memory beside MemPalace (links store commit and span); Swift precise tier and Mac runner (USR mapping).

---

### Pitfall 7: MemPalace beside Atlas: process safety, footprint and upgrade surprises

**What goes wrong:**
Team direction: MemPalace runs beside Atlas over MCP, one palace per repository, rebuilt only "if it becomes a problem". Facts read 2026-12-21:
- **Not process-safe storage.** Chroma, MemPalace's default backend, is "thread-safe but not process-safe"; its own guidance is to "avoid multiple processes writing to the same local path". MemPalace says each stdio connection starts its own server process, and these "can share the same palace files". With Atlas's Memory port, MemPalace's own capture hooks and any agent that also registers MemPalace, several processes write one palace.
- **Footprint.** Python 3.10+ with ChromaDB; about 0.5 GB install per the PRD, plus an embedding model the README budgets at about 300 MB (embeddinggemma) or 30 to 80 MB (minilm; the README gives both figures). The model downloads on first use and needs network access.
- **Memory-bound search.** Chroma's HNSW index must fit in RAM; RAM caps collection size, and latency spikes when it does not fit.
- **Churn and trust.** The PRD records 316 open issues and 445 open pull requests, one maintainer writing most commits, behaviour changes in most upgrade notes, and benchmark claims corrected in April 2026; an independent analysis (arXiv 2604.21284) attributes the headline retrieval score mainly to verbatim storage and the default embedding model, not the palace structure.

**Why it happens:**
"Run it beside" moves MemPalace's operational limits into Atlas's deployment without Atlas owning them. The MCP surface (47 tools) is wide and changes between releases.

**How to avoid:**
- One MemPalace server per palace, reached over HTTP (MemPalace recommends a single shared server for many clients), never one stdio process per session. Atlas's Memory port is its only writer from Atlas; MemPalace's own capture hooks point at the same server, not at the files.
- The Memory port calls a small, named subset of MemPalace tools, checks the MemPalace version and tool list on connect, and reports `degraded` (never throws) when a tool is missing (ADR 31 decision 13). Contract-test that subset against each MemPalace release before taking it.
- Atlas works without MemPalace: the in-memory fake is the test adapter, and a missing MemPalace makes memory answers `unchecked`, not errors.
- Do not treat MemPalace's benchmark figures as evidence for Atlas's memory measures. Measure PRD measure 8 ("memory questions answered with a cited source") on Atlas's own questions.
- Keep the rebuild path open: the port hides MemPalace's tools, and the PRD names the small core to rebuild (action log, timeline, verbatim records, search, capture hooks).

**Warning signs:**
- More than one MemPalace process per palace in process listings.
- Chroma errors about locked or corrupt SQLite files; search latency growing with palace size.
- First-run failures on machines or clusters without outbound network.

**Phase to address:** Memory beside MemPalace; Deployments (one MemPalace container per palace, model pre-seeded into its volume).

---

### Pitfall 8: Memory holds private and untrusted text, verbatim, forever

**What goes wrong:**
- Verbatim session capture stores whatever passed through the session: pasted tokens, environment values, private code, customer data from a debugging session.
- GitHub events (issues, triage, pull requests, reviews) are written by anyone who can comment on a public repository. Recalled later as "what was decided", they are a prompt-injection channel into the agent (carried from v0.1 B11, now persistent).
- Per-repository palaces grow without bound (Pitfall 7) and sit next to the repository, where they can be committed or copied into a container image by accident.
- The private Apple validation app's sessions would land in its palace; any mistake that mixes palaces or ships one leaks it (Pitfall 18).

**Why it happens:**
"Verbatim" is the feature. Nothing marks which records came from whom, and the decision-promotion path makes recalled text look authoritative.

**How to avoid:**
- Scrub secrets before `record` (token patterns, `.env` keys, high-entropy strings) and record that a scrub happened.
- Store each record with its actor type (agent, person, external GitHub user) and its source, and fence recalled text as untrusted with a per-response nonce (v0.1 B11) in every field, not only a body field.
- Promotion to an OKF Decision needs a person's approval (ADR 35 decision 7); the approval screen shows the actor and source of the original record.
- Keep the palace outside the working tree by default, add the path to the ignore list Atlas checks, and refuse to start if the palace path is inside a git-tracked directory.
- Give people a retention setting and a "forget" path per record and per session; report palace size in `status`.

**Warning signs:**
- Recall results quoting issue comments from accounts with no repository role.
- A palace directory showing up in `git status` or a container build context.
- Secrets scanners flagging the palace volume.

**Phase to address:** Memory beside MemPalace (scrubbing, provenance, fencing, location, retention).

---

### Pitfall 9: Apple's documentation JSON is undocumented, its terms forbid copying, and "recorded fixtures" can become a shipped corpus

**What goes wrong:**
- The JSON behind developer.apple.com pages (`tutorials/data/documentation/<path>.json`) is not a published API (PRD section 8). Its shape can change without notice. A parser that reads "no availability field" as "available everywhere" or "not available" makes exact-fact rules enforce wrong facts at once (ADR 32 decision 3 enforces exact facts as soon as they are built).
- Apple's site terms forbid copying and redistribution (PRD section 8). ADR 33 calls for "contract tests against recorded pages". Committing recorded Apple JSON to a public repository is redistribution, and a growing fixture set is a shipped corpus, which the team ruled out ("never ship a corpus").
- Bulk fetching every framework's tree on every machine is heavy and looks like scraping.

**Why it happens:**
Contract tests need real responses, and the easiest real response is a saved copy.

**How to avoid:**
- Fixtures are synthetic: hand-written JSON that follows the observed shape with invented symbols, plus a schema of the fields Atlas reads. Real pages are only fetched live, on the developer's machine or a Mac runner, in an opt-in contract job that stores nothing.
- Parse defensively: a missing or unrecognised availability field makes the fact `unknown`, and unknown is never a break (ADR 32 decision 5). Count unknowns per framework and alert when they jump.
- Cross-check web facts against the installed SDK, which wins where they disagree (team direction in ADR 32); surface disagreements rather than silently picking.
- Fetch lazily (only symbols the Code Map reports in use, plus what an `ask` needs), use `ETag`/`Last-Modified`, back off on errors, and identify the client honestly.
- Store facts, ids and links; quote briefly (PRD section 8). Never store page prose in the Fact Store or OKF.

**Warning signs:**
- A pull request adding files under a fixtures path with Apple copyright text or real framework prose.
- A sudden rise in `unknown` availability facts after an Apple site change.
- Disagreement counts between the installed SDK and web JSON rising.

**Phase to address:** SDK Catalog: Apple.

---

### Pitfall 10: The precise Swift tier is stale, needs Xcode, and cannot run where most deployments run

**What goes wrong:**
- sourcekit-lsp's index for an Xcode project comes from builds. Tools that bridge it (xcode-build-server) need a prior build log and say "build again" when references misbehave; sourcekit-xcode-bsp, a newer bridge to Xcode's build service, reached 0.1.0 in September 2026. Background indexing is on by default from Swift 6.1, but the threads describing it concern SwiftPM projects, not `.xcodeproj` apps (ASSUMED that Xcode projects still depend on a build for a complete index; spike it).
- Xcode MCP (`xcrun mcpbridge`) needs Xcode with the project open and the external-agent setting turned on (Apple's "Giving external agents access to Xcode").
- Linux hosts, Docker Compose and Kubernetes have no Xcode at all. macOS cannot run in Linux containers, and Apple's licence allows at most two macOS virtual machines per Apple-branded host, a known CI bottleneck (Apple Developer Forums thread 830383).
- A Mac runner answers at a commit (ADR 34 decision 7), so uncommitted edits fall back to the parser tier.

**Why it happens:**
The precise tier is precise because it uses the compiler's own build; everything that removes the build removes the precision.

**How to avoid:**
- Label every answer with the tier and the index's build commit (ADR 31 decision 10 asks for the tier; add the build watermark). When the precise tier is older than the files it answers for, say so and fall back.
- Never block on precise-tier-only facts that are stale ("no facts, no block", ADR 31 decision 4). Exact SDK facts from the installed SDK do not need the index and can still block.
- Treat the Mac runner as a scarce, shared resource: queue requests, cache by commit, and size runner capacity against the two-VM limit per Mac.
- Spike, before building the tier: index completeness for an Xcode app project via each bridge, with and without a fresh build, on a public sample app (never on the private validation app's code in this repository).

**Warning signs:**
- Precise-tier answers whose watermark predates the last commit by many commits.
- Swift references the parser tier finds that the precise tier misses after an edit.
- Mac runner queues growing in team deployments.

**Phase to address:** Swift precise tier and Mac runner; Deployments (runner capacity).

---

### Pitfall 11: HIG and other prose rules cannot be proven from code, and sign-off becomes a rubber stamp

**What goes wrong:**
- Most HIG guidance is judgement ("use clear labels", "respect the safe area"). A check that pretends to prove it from code gives false positives; people dismiss them; dismissed findings (PRD measure 6) then say the rule is wrong when the check is.
- Team direction: prose-interpreted rules need a person's sign-off before they enforce, and a signed rule keeps enforcing its signed meaning, flagged `source-changed`, when its source changes (ADR 32). Six Apple platforms, the HIG's per-page change logs, the App Store Review Guidelines and swift.org guidelines make a large and moving queue. Reviewers facing hundreds of near-identical items approve in bulk.
- OKF v0.3 says "only current verifications count toward the trust tier": a verification is current only if it happened at or after the last meaningful change recorded in `generated.at`. If Atlas bumps `generated.at` when it writes its own `x-atlas-*` lifecycle keys, every human sign-off silently stops counting.

**Why it happens:**
Sign-off is designed per rule; the cost lands per person. And the OKF verification rule ties trust to a timestamp Atlas also writes.

**How to avoid:**
- Default HIG and App Store rules to guidance (never blocking) unless a rule names an approved way and a deterministic check exists for it (ADR 32 decision 4).
- Order the sign-off queue by how often a rule would have fired on this repository's code; group by source page and platform; show the meaning that changed, not the whole text; never ask for sign-off of rules that cannot apply under the confirmed profile.
- Never change `generated.at` on lifecycle-only writes. Test that a signed rule stays signed after Atlas writes its lifecycle keys.
- Track the count of pending sign-offs as a health count (not a success target), and the share of signed rules later dismissed.

**Warning signs:**
- Many sign-offs by one person in a burst.
- Dismissal rates on newly signed prose rules far above those on exact-fact rules.
- Signed rules reporting "unverified" after an Atlas refresh.

**Phase to address:** Rulebook and profile; SDK Catalog: Apple (source-changed handling); Improver (dismissal signals).

---

### Pitfall 12: Rules, profile and checklist live in files the agent can edit

**What goes wrong:**
The environment profile, the repository's OKF rules, decisions promoted from memory and the request checklist are OKF concepts in the repository (PRD 4.1, 4.6, 4.9). The agent that is being held to them can also edit them. An agent redirected by a rule can lower the deployment target in the profile, mark a rule `deprecated`, delete a checklist item or change `generated.by`. Atlas would then judge the new files as the truth.

**Why it happens:**
OKF in the repository is reviewable and versioned with the code, which is why the PRD chose it. The same property gives the agent write access.

**How to avoid:**
- In the Guide, an edit by an agent session to a rule, profile, decision or checklist file is itself an event: `redirect` with the approved way "propose through `apply` as a draft" (ADR 32 decision 10: only a person can make a prose-interpreted or authored rule stable; ADR 36: only a person removes an item from scope).
- In the CI check, a change to such a file that raises a rule's status, changes the profile or removes a checklist item must carry a person's verification (OKF v0.3: "only `human:` earns human-reviewed"); otherwise the old revision stays in force and the change is reported.
- Rulebook `apply` refuses agent-sourced approvals with `not_permitted` (ADR 31 decision 13); test that path through every surface, including the MCP tools and the CLI run from an agent's shell.

**Warning signs:**
- Profile or rule file changes in commits authored during agent sessions.
- Checklist items disappearing without a scope-removal record from a person.

**Phase to address:** Rulebook and profile; Grilling and completeness.

---

### Pitfall 13: Completeness checks that pass on paper

**What goes wrong:**
ADR 36 checks delivered work against the request's checklist, "not against an agent's own report". The usual ways a checklist is satisfied without the work being done: a function with the right name that is a stub or `TODO`; a test file that exists but does not exercise the feature; an item marked delivered because a file changed; an item quietly reworded; delivery claimed in a pull request description.

**Why it happens:**
Structure is cheap to check and behaviour is not. The checker tends to slide to whatever it can check.

**How to avoid:**
- An item counts as delivered only with evidence Atlas can verify from the Code Map: the symbols linked to the item, reachable from an entry point or public surface, with at least one affected test that calls them, and no stub markers in their bodies.
- Behaviour stays with the project's tests and people (ADR 22 amendment: behaviour stays with frozen tests). Atlas reports what it could and could not verify per item, and says so plainly; it never says "done" for an item it checked only structurally.
- Item wording changes after grilling go through `tell` with a person's approval, like scope removal.
- Count PRD measure 1 from the checklist with evidence, and measure 7 ("work that does not complete") separately, so a green checklist on unfinished work shows up as a contradiction.

**Warning signs:**
- Items delivered in the same commit that added them.
- Delivered items whose linked symbols have no callers.
- Reverted pull requests (PRD measure 5) whose checklists were all green.

**Phase to address:** Grilling and completeness (evidence rules); Code Map and codegraph (affected tests and reachability it depends on).

---

### Pitfall 14: Grilling that annoys people, duplicates the planner, or asks what could be looked up

**What goes wrong:**
- Grilling asks questions the code, memory, profile or OKF glossary already answer. The PRD's own description of the method says facts are looked up rather than asked.
- With gsd-core's planner in use, Atlas's questions go back to the planner (team direction, ADR 36). gsd-core already runs its own questioning; the person gets asked twice, in two styles.
- Rounds are long; the same question comes back after it was answered in another session; questions arrive during hot-path work.
- An unanswered question becomes a blocker instead of research (the PRD says unanswered points are researched and reported, not guessed).

**Why it happens:**
Asking is cheaper to build than looking up, and the grilling state does not see what the planner or earlier sessions already answered.

**How to avoid:**
- Look up first: Code Map, Memory, profile, OKF decisions and glossary. Present a found answer as "found: X (source); confirm only if wrong" and ask only what remains.
- Return questions to a planner as structured data (number, recommended answer, prerequisites, sources), and let the planner merge them with its own; never phrase them as a separate conversation.
- Record every answer as an OKF Decision or glossary draft linked to the request, and check that store before asking (ADR 36 decision 5).
- Keep grilling off the hot path: `ask({intent: 'plan'})` only, never inside a pre-edit `tell`.
- Count questions answered by lookup versus asked, and questions re-asked; a rising re-ask count is a defect.

**Warning signs:**
- Questions whose recommended answer Atlas itself cited from the repository.
- The person answering "already answered" or ignoring rounds.
- The planner and Atlas both asking about the same term.

**Phase to address:** Grilling and completeness.

---

### Pitfall 15: Self-improvement makes changes nobody sees

**What goes wrong:**
- Higher autonomy levels let Atlas apply chosen kinds of change itself (ADR 37). Exact-fact refreshes swap at once by design (ADR 32). A refresh that changes what a rule allows changes agents' behaviour without anyone reading about it.
- A change recorded in Memory but not with its previous revision cannot be reversed, though ADR 37 promises reversal.
- Feedback loops: a rule agents keep breaking gets a hook proposal; the hook raises redirects; redirects raise dismissals; dismissals propose loosening the rule. Goodhart on Atlas's own measures (v0.1 C5) applies to "dismissed findings" and "rules followed".

**Why it happens:**
The Improver reads Atlas's own outputs and writes Atlas's own inputs.

**How to avoid:**
- Every Improver change goes through Rulebook `apply` as a proposal (ADR 37 decision 4); a self-applied change records the before and after revision so `apply` can revert it, and is listed in the session brief and `status` the next time a person looks.
- Autonomy grants are per change kind, user-level config only (as for exact-fact sources, ADR 3 amendment), and never cover stable prose-interpreted or business rules (ADR 37 decision 5).
- The Improver may not propose a change whose only evidence is a measure it would move. Proposals cite the raw evidence (sessions, findings, source diffs), not the measure.
- Test: every self-applied change can be reverted from its Memory record alone.

**Warning signs:**
- Rule revisions in the Fact Store with no matching Memory record.
- Proposal rates rising after a hook proposal was approved.

**Phase to address:** Improver; Rulebook and profile (revert path in `apply`).

---

### Pitfall 16: Multi-agent leases deadlock, go stale, or overlap

**What goes wrong:**
- **Deadlock.** Agent A holds X and needs Y; agent B holds Y and needs X. Both get redirects; both escalate; team direction accepts that a swarm can stall, but a deadlock stalls it for no reason.
- **Stale leases.** Leases expire on session end or idle time (ADR 38 decision 4). Session-end hooks have tiny budgets (Claude Code's SessionEnd hooks share a 1.5 s budget; Codex's default is 1 s), crashed agents send nothing, and a lease outlives its agent.
- **Expired while still working.** An idle timer expires a lease while its agent is paused (a long test run, a model wait); another agent claims it; both write. This is the classic lease-without-fencing failure (Kleppmann, "How to do distributed locking").
- **Over-wide leases.** Leases cover what `touch` says the targets reach. A deep blast radius in a central module makes every lease conflict with every other.
- **Invisible peers.** The lease store is the Fact Store for one machine (ADR 38 decision 5). Agents in other containers, machines or remote worktrees do not see each other's leases.

**Why it happens:**
Leases are easy to add and hard to make correct; their failure cases only appear with several agents.

**How to avoid:**
- Claim all targets of an intent at once, all-or-nothing, so partial holds cannot cross; on conflict, return the other intent and let the planner order the work.
- Lease direct targets only; report dependents from `touch` as warnings, not conflicts.
- Give each lease a generation number (fencing token) and check it at commit through `tell(before commit)`; a write under an expired or superseded lease is refused there.
- Renew leases on every `tell` from the holding session (a heartbeat that costs nothing extra); expire on missed renewals, not on wall-clock idle alone; release on SessionEnd but never rely on it.
- Say plainly in answers that coordination covers one machine until the team store evaluation (PRD 14.2) decides otherwise.
- Test with crashed sessions, paused sessions and two-agent cycles.

**Warning signs:**
- Leases whose session has no events since they were claimed.
- Two sessions escalating against each other's intents.
- Conflict rates near 100% on a central module.

**Phase to address:** Coordination.

---

### Pitfall 17: Docker Compose and Kubernetes deployments break assumptions made on a laptop

**What goes wrong:**
- **Mac-only steps on Linux.** `xcrun`, `SDKSettings.json`, `.swiftinterface` files, sourcekit-lsp with Xcode and Xcode MCP do not exist in Linux containers. Code that shells out to them fails at run time, or worse, returns empty facts.
- **SQLite on network storage.** SQLite's own guidance is not to use a database on a network filesystem from several machines and to keep WAL access on one machine. Azure Files (SMB) or NFS persistent volumes with more than one writer pod corrupt or lock the Fact Store.
- **Sticky routing.** The Guide's session state needs sticky routing across replicas until a shared ledger exists (ADR 31, ADR 39). The MCP 2026-07-28 revision dropped protocol sessions (carried from v0.1 A2), so routing by an MCP session header no longer works.
- **Hooks need local Atlas.** A server cannot see uncommitted edits (ADR 39); developers still need a local Atlas or a forwarder that sends proposed content.
- **MemPalace container.** One writer per palace (Pitfall 7); Docker bind mounts must be readable by uid 1000 per MemPalace's README; the embedding model downloads on first use, which fails in clusters without outbound network.
- **Watchers in containers.** inotify limits are shared with the host (carried from v0.1 B5); one watcher per worktree times many repositories exhausts them.

**Why it happens:**
The solo runtime (ADR 16) was the only one built in v0.1; the server compositions are new.

**How to avoid:**
- Every Mac-only call goes through the Command Runner and an SDK provider or Swift index transport adapter that checks for the toolchain first and reports `unchecked` when it is absent (ADR 32 decision 5, ADR 34 decision 12). Server images never include those adapters; they import Mac runner snapshots.
- Fact Store on block storage (ReadWriteOnce, for example Azure Disk), one writer pod per repository store; document this in the reference manifests until the team store evaluation reports.
- Route by repository and worktree key, not by MCP session; keep the ledger in the store so a pod change loses nothing (Pitfall 3).
- One MemPalace pod per palace (no replicas), its model pre-seeded into its volume by an init step that runs on the operator's side.
- CI runs the Compose file and the Kubernetes manifests on Linux and asserts no Mac-only binary is called.

**Warning signs:**
- `ENOENT xcrun` or empty SDK catalogs in server logs.
- `database is locked` or `disk I/O error` on a shared volume.
- Users reporting that verdicts change between calls in a replicated deployment.

**Phase to address:** Deployments; Swift precise tier and Mac runner (snapshot import).

---

### Pitfall 18: The private Apple validation app's code or results leak into the public repository

**What goes wrong:**
The Apple environment is proven on a private, closed-source app (PRD section 5; answer 8). Its code and results must stay out of this public repository. Leak paths: recorded fixtures and goldens captured from a validation run; Mac runner snapshots committed for tests; palace or Fact Store files copied into fixtures; flight-recorder excerpts or `gsd-atlas bug` bundles attached to public issues; evaluation reports naming its symbols; shadow-mode disagreement samples; CI logs from a job that ran against it.

**Why it happens:**
Validation produces the most realistic test data available, and the shortest path to a regression test is to save it.

**How to avoid:**
- Validation runs happen outside this repository and its CI. Only the outcome is reported here, written by a person (PRD section 5).
- Apple fixtures in this repository come from public sample code or synthetic code (and follow Pitfall 9 for Apple content).
- Diagnostics and bug bundles hash names and paths by default (ADR 15 decision 9); keep that default for every new data type v0.2 adds.
- A CI check rejects added files under fixture, golden and snapshot paths unless they carry a provenance header naming a public source or "synthetic".
- Do not search for, name or describe the app's code in planning or docs; refer to it only as the private Apple validation app.

**Warning signs:**
- Fixture files without provenance headers.
- Evaluation write-ups with symbol names that do not appear in any public sample.

**Phase to address:** SDK Catalog: Apple; Swift precise tier and Mac runner; every phase that adds fixtures.

---

### Pitfall 19: The retired evaluation keeps acting as a gate

**What goes wrong:**
PRD section 11 retires the registered evaluation, its gates and corpora ("it wasn't testing what I wanted just wasting resources"). They are still wired in:
- `.github/workflows/ci.yml` runs `scripts/eval/verify-prereg.ts` and a `gates` job on every OS: recall on the pinned corpus, corpus build gates, the 20,000-edit size gate, the freshness gate and the precise tier gate.
- `.github/workflows/nightly.yml` runs the strict gates.
- `package.json` exposes `gates:corpus`, `gates:freshness`, `gates:precise` and `size-gate`.
A v0.2 change that alters the alpha pipeline (for example routing some questions to codegraph) fails these gates for reasons the team no longer cares about, and the easy fix is to tune the change to pass them. The codegraph-versus-alpha evaluation (PRD 14.2) could also slide into using the old corpora and oracles as its yardstick.

**Why it happens:**
Required checks are sticky; removing them feels riskier than leaving them.

**How to avoid:**
- In the first v0.2 phase, take the gate jobs out of the required checks and out of CI, keeping ordinary unit and integration tests. Whether to delete the scripts or archive them is the team's call; either way they stop gating.
- The new evaluation is designed with the team first (PRD section 13); no phase adds a gate until the team agrees what it tests.
- The codegraph-versus-alpha comparison is a research item that reports to the team: shadow-mode disagreements on real sessions, by question kind, with examples. It does not reuse the retired corpora, oracles or thresholds as pass marks.
- Keep regression tests that pin behaviour of kept modules (Fact Store, Command Runner, Source Tree), which are tests, not evaluation gates.

**Warning signs:**
- A v0.2 pull request whose discussion is about recall or gate thresholds.
- Plans that cite the old ROADMAP success criteria.

**Phase to address:** Foundation and Guide (first v0.2 phase).

---

## Moderate Pitfalls

### Pitfall 20: MCP tool-list weight, discovery and answer size

**What goes wrong:**
- Claude Code's MCP tool search is on by default; tools may be deferred until the agent searches for them. An agent that never searches never sees Atlas's tools, and an intent-named tool (`how`, `impact`) may not match what it searches for.
- If an install also registers codegraph's MCP server (its installer does this) or MemPalace's 47 tools to the agent, the agent sees overlapping tools and can answer "what does this touch" from codegraph without Atlas's rules.
- Long redirect text is cut: `additionalContext` is capped at 10,000 characters and oversize output becomes a file with a 2,000-character preview. If the approved way is at the end, the agent never reads it.
- Carried from v0.1 B10: stdout pollution, start-up races and orphaned stdio shims still break MCP servers.

**How to avoid:**
- Register only Atlas's tools with the agent. codegraph is a library behind the adapter (Pitfall 5); MemPalace is reached by Atlas's Memory port and its own capture hooks.
- Name the tools in the SessionStart context and in server instructions so a deferred tool is still found; keep descriptions short and give each intent's tool a name an agent would search for.
- Order every answer and verdict: rule, approved way, facts, citations; then the rest. Budget the whole serialised envelope (ADR 31's 2,000-token default) including citations and fences.
- Keep v0.1's shim rules: stdout only carries JSON-RPC, answer `initialize` at once, exit on stdin close.

**Phase to address:** Foundation and Guide.

### Pitfall 21: Upstream telemetry and update checks switch on behind the user's back

**What goes wrong:**
codegraph collects anonymous usage statistics; its installer asks up front, and it can be turned off with `codegraph telemetry off`, `CODEGRAPH_TELEMETRY=0`, `DO_NOT_TRACK=1` or `--no-telemetry` on its server. Whether library use reads the same setting is not documented (ASSUMED that it does; verify). MemPalace's release checks are off by default. ADR 15 says dependency telemetry follows the user's Atlas opt-in, which is off by default.

**How to avoid:**
- The adapter sets `CODEGRAPH_TELEMETRY=0` and `DO_NOT_TRACK=1` in its environment unless the user opted in to Atlas usage counts, and passes `--no-telemetry` wherever a codegraph server process is started.
- A test runs the adapter with outbound network denied except to a recorder and asserts no telemetry request is made.
- Re-check codegraph's TELEMETRY.md on every version bump (it changed in 1.6.6).

**Phase to address:** Code Map and codegraph; Opt-in usage counts.

### Pitfall 22: OKF is pre-1.0, its home moved, and lenient consumers skip broken rules silently

**What goes wrong:**
- OKF v0.3 (2026-11-18) says that before 1.0 "minor versions may include breaking changes" with documented fallbacks; v0.3 itself has two breaking changes (paths resolve relative to the file; only current verifications count). The v0.2 repository is marked deprecated in favour of a new one.
- OKF consumers must not fail on malformed input: "a .md file without a type is skipped", and "a bundle never fails because an optional field is missing". A business rule with a typo in `type` is not enforced, and nothing says so.
- v0.3 defers validity windows and typed relationships, which Atlas's timeline and links might be tempted to encode as OKF keys.

**How to avoid:**
- Read OKF through one reader in the Rulebook with a declared supported version per bundle (`okf_version` in the bundle index), and tests for both v0.2 and v0.3 path resolution.
- Atlas is lenient as a consumer but strict as a warden: every file in a rule bundle directory that is skipped or malformed is reported in `status` and makes its rules `unchecked`, never silently absent.
- Keep Atlas-only keys under the `x-<producer>-<name>` convention v0.3 reserves (ADR 32's `x-atlas-*` fits), and keep timeline data in Memory and the Fact Store, not in OKF frontmatter.

**Phase to address:** Rulebook and profile.

### Pitfall 23: The environment profile is wrong, and an unconfirmed profile never gets confirmed

**What goes wrong:**
Team direction: until a person confirms a repository's profile, every finding only advises (ADR 32 decision 6). A profile proposed from `tsconfig`, `engines` and Xcode settings can be wrong (monorepos with several targets, a deployment target set per target, an `.nvmrc` that disagrees with `engines`). If nobody confirms it, Atlas advises forever and blocks nothing; if someone confirms a wrong one, it blocks the wrong things.

**How to avoid:**
- Propose one profile per build target, show the evidence for each field and the conflicts found.
- Show "profile unconfirmed: advising only" in SessionStart context and `status` until confirmed, so it is a visible state, not a silent mode.
- Re-propose when the evidence changes (a deployment target edit), keeping the confirmed profile in force until a person confirms the new one.

**Phase to address:** Rulebook and profile.

### Pitfall 24: The pre-edit budget is spent before Atlas does any work

**What goes wrong:**
ADR 31 sets a p99 target of 20 ms for `tell` before an action, reading stored facts only. Command hooks in Codex and Grok Build start a process per call; a Node process start alone may exceed that budget (ASSUMED; measure). Freshening touched paths before deciding (ADR 31 decision 4) can mean a re-parse on the hot path.

**How to avoid:**
- Use Claude Code's HTTP hook type to a running local Atlas where available; for command-only hosts, a minimal forwarder (no imports beyond a socket client) to the running host.
- Measure hook round trip with Atlas cold and warm on each host in CI fixtures; report it in `status`.
- If freshness cannot be reached inside the budget, answer `proceed` with `degraded` (ADR 31 decision 4) and let the diff check at PostToolUse or Stop judge it (Pitfall 1).

**Phase to address:** Foundation and Guide.

## Minor Pitfalls

### Pitfall 25: TypeScript compiler tier and TypeScript 7

**What goes wrong:** Carried from v0.1 A1: TypeScript 7.0 shipped without a programmatic API and 7.1 was expected to bring a different one. The TypeScript refiner and the SDK Catalog's `lib.*.d.ts` reading assume the 6.x API.
**Prevention:** Detect the project's TypeScript version from `package.json` before loading it; fall back as v0.1 A1 describes; re-check the 7.x API state when the TypeScript refiner phase starts.

### Pitfall 26: `node:sqlite` edges and the Node floor

**What goes wrong:** Carried from v0.1 B3: synchronous calls on the event loop stall the hot path; driver parity with `better-sqlite3` drifts if only tested nightly. The NUL truncation bug is handled by the Node 24.16 floor (decision 2026-10-15).
**Prevention:** SDK Catalog tables, rule families and link tables are new write paths; keep them behind the Fact Store's driver conformance suite and off the event loop.

### Pitfall 27: Documents still say "Cursor", "no telemetry" and other stale things

**What goes wrong:** Cursor is now Grok Build; `DESIGN.md` and `DIAGNOSTICS.md` still say "no telemetry" while ADR 15 adds opt-in usage counts. Agents reading stale docs follow them.
**Prevention:** List these as docs updates for the team in the phase that touches each surface; the PRD and ADRs are proposals, so changes go through the team's normal review.

---

## Technical Debt Patterns

| Shortcut | Immediate Benefit | Long-term Cost | When Acceptable |
|----------|-------------------|----------------|-----------------|
| Matching hooks on edit tools only | Simple adapters | Shell, MCP and subagent writes are never judged (Pitfall 1) | Only together with the diff check at PostToolUse/Stop and the CI backstop |
| Calling codegraph's MCP server instead of its library | No adapter mapping code | Tool reshapes break Atlas; agents see two tool sets | Never |
| Storing back-end node ids in memory links | No identity layer | Links break on every re-index (Pitfall 6) | Never |
| One MemPalace stdio process per session | Works out of the box | Several writers on a non-process-safe store (Pitfall 7) | Solo, one session at a time, while measuring |
| Recorded Apple JSON as test fixtures | Realistic tests | Redistribution of Apple content; a corpus in the repository (Pitfall 9) | Never in the repository; live contract job only |
| Keeping the retired gates "for now" | No CI change | v0.2 work tuned to retired measures (Pitfall 19) | Never as required checks |
| In-memory session ledger | Fast | Loops restart after a restart (Pitfall 3) | As a cache in front of a persisted ledger |
| Idle-time-only lease expiry | Simple | Two writers after a pause (Pitfall 16) | Never without a fencing check at commit |

## Integration Gotchas

| Integration | Common Mistake | Correct Approach |
|-------------|----------------|------------------|
| Claude Code hooks | Relying on the 600 s default timeout and on `stop_hook_active` | Explicit short timeouts; own Stop counters; HTTP hook to a running Atlas |
| Codex hooks | Treating `apply_patch` as an Edit payload; returning `ask` | Parse patches; emit only allow/deny with a reason |
| Grok Build (formerly Cursor) hooks | Assuming fail-open everywhere; registering both its hook and a Claude Code hook | Always valid JSON; register once; de-duplicate by content hash |
| git hooks | Treating pre-commit as the backstop | Required CI check is the backstop; pre-commit is a convenience |
| codegraph | Running its installer, daemon, watcher or prompt hook | Library only, behind the adapter, with those switched off |
| MemPalace | Letting each client spawn its own server on one palace | One server per palace over HTTP; Atlas as one client |
| MemPalace hooks | Ignoring that its Stop hook blocks every 15 messages and PreCompact always blocks | Merge Atlas's Stop verdict; test both together |
| Apple docs JSON | Committing pages; reading missing fields as facts | Synthetic fixtures; missing means unknown |
| Xcode MCP | Assuming it runs headless | Needs Xcode open with the project and the setting on; treat as optional source |
| sourcekit-lsp | Trusting the index after edits | Watermark by build; fall back to parser tier |
| OKF | Assuming a malformed file is an error | Report skipped files; make their rules `unchecked` |
| Kubernetes | SQLite on Azure Files; routing by MCP session | Block storage, one writer; route by repository and worktree |

## Performance Traps

| Trap | Symptoms | Prevention | When It Breaks |
|------|----------|------------|----------------|
| Process per hook call | Hook latency over ADR 31's 20 ms p99 target | HTTP hook or minimal forwarder to a running host | Every call on command-only hosts |
| Re-index on every codegraph bump, per worktree | Long rebuilds after upgrades, swarms idle | Measure re-index cost in the upgrade checklist; seed from a sibling only if the evaluation shows `sync` works on a copy | Many worktrees or large repositories |
| Chroma HNSW in RAM | Recall latency grows, swapping | Palace size in `status`; retention; one palace per repository | Palace larger than available RAM |
| Two watchers per worktree (Atlas and codegraph) | inotify exhaustion, `ENOSPC` | codegraph daemon off; one watcher per worktree | Many repositories and worktrees on one host or container |
| Deep `touch` for every lease | Every claim conflicts | Lease direct targets; dependents as warnings | Central modules with wide blast radius |
| Eager Apple docs crawl | Slow first build, heavy traffic | Fetch only symbols in use; `ETag` re-checks | Full Apple SDK set across six platforms |
| Mac runner queue | Precise answers lag behind commits | Cache by commit; size against the two-VM limit per Mac | Team deployments with many Swift changes |

## Security Mistakes

| Mistake | Risk | Prevention |
|---------|------|------------|
| Recording GitHub event text verbatim and recalling it as decisions | Prompt injection that persists across sessions | Actor and source on every record; fenced recall; person approval to promote |
| Verbatim session capture without scrubbing | Secrets stored in the palace | Secret scrubbing before `record`; palace outside the working tree |
| Rule and profile files writable by the agent | Agent weakens its own rules (Pitfall 12) | Treat such edits as events; human verification required in CI |
| Repository config registering an exact-fact source | A hostile file gains immediate enforcement | Only user-level config may register exact-fact sources (ADR 3 amendment, ADR 32) |
| Atlas hook registered at repository level | A later pull request swaps the command (v0.1 B11, MCPoison class) | User-scope registration with absolute paths; verify in `status` |
| Upstream telemetry on by default | Usage data leaves without consent | Environment switches in the adapter; network-denied test |
| Mac runner accepting arbitrary build commands | Code execution on a shared Mac | Approved commands through the Command Runner only (ADR 4) |

## UX Pitfalls

| Pitfall | User Impact | Better Approach |
|---------|-------------|-----------------|
| Redirects that say "no" without the approved way | Agents search for another route; people see churn | Approved way first, facts second (ADR 32 decision 4) |
| Sign-off queues of hundreds of items | Rubber-stamping, then distrust | Ordered by how often a rule would fire; grouped by source page; meaning diff |
| Grilling asking what the code says | People stop answering | Look up first; ask only the rest |
| Silent fail-open and silent advising-only | People believe they are protected | Visible state in SessionStart and `status` |
| Escalations with no context | A person cannot decide | Escalation carries both intents, the rule and the facts |
| Tier and freshness hidden | Wrong trust in stale precise answers | Tier and watermark on every answer |

## "Looks Done But Isn't" Checklist

- [ ] **Hook adapters:** often only tested on the happy path. Verify malformed response, timeout and Atlas-down behaviour on each host, and that Grok Build does not fail closed on Atlas start-up.
- [ ] **Enforcement:** often only edit tools are gated. Verify a shell write, an MCP write and a subagent write to a forbidden path are each judged.
- [ ] **CI backstop:** often runs on Linux without Apple facts. Verify the result reports unchecked Apple rules.
- [ ] **codegraph adapter:** often leaves the daemon or telemetry on. Verify one watcher per worktree and no outbound telemetry with network denied.
- [ ] **Identity:** often stable only within one index build. Verify identity survives re-index, a codegraph upgrade and a file move.
- [ ] **Memory:** often one MemPalace process per client. Verify one server per palace and that palace files are outside the working tree.
- [ ] **Decision promotion:** often promotes agent text. Verify a person's approval with the source shown.
- [ ] **Sign-off:** often invalidated by Atlas's own writes. Verify a signed rule stays signed after a lifecycle write.
- [ ] **Completeness:** often satisfied by a named stub. Verify delivered items have reachable symbols and an affected test.
- [ ] **Leases:** often only tested with clean session ends. Verify crashed and paused sessions, and a two-agent cycle.
- [ ] **Kubernetes:** often tested with one replica on local storage. Verify two replicas, a pod restart mid-session and block storage for the store.
- [ ] **Retired gates:** often still required. Verify CI has no gate jobs from the retired evaluation.
- [ ] **Fixtures:** often copied from real runs. Verify every Apple fixture is synthetic or public and carries provenance.

## Recovery Strategies

| Pitfall | Recovery Cost | Recovery Steps |
|---------|---------------|----------------|
| Memory links broken by identity drift | HIGH | Re-resolve links by commit, span and git rename history; report unresolved; fix the identity derivation and add the failing case to contract tests |
| Palace corrupted by concurrent writers | MEDIUM | Restore from MemPalace's own export or rebuild from Atlas's queued records; move to one server per palace |
| Apple content committed to the repository | MEDIUM | Remove from the tree and history with the team's agreement; replace with synthetic fixtures; add the provenance check |
| Private validation app data committed | HIGH | Remove from history, rotate anything exposed, review CI logs and artifacts; tighten the provenance check |
| Rules weakened by an agent edit | LOW | Revert the file; the CI human-verification check prevents recurrence |
| Silent fail-open across sessions | MEDIUM | Re-judge the affected commits with `tell(before commit)` in the full lane; add visibility |
| codegraph relicensed or abandoned | MEDIUM | Take the last MIT release (team direction); route all question kinds to the alpha pipeline meanwhile |
| Lease deadlock in a swarm | LOW | Release both leases by a person's escalation answer; switch to all-or-nothing claims |

## Pitfall-to-Phase Mapping

| Pitfall | Prevention Phase | Verification |
|---------|------------------|--------------|
| 1 Agents ignore and route around rules | Foundation and Guide | Shell, MCP and subagent writes judged; circumvention escalates; CI required check present |
| 2 Host payload differences (incl. Cursor to Grok Build) | Foundation and Guide | Per-host fixture suite incl. malformed and timeout cases; canary against latest hosts |
| 3 Redirect and Stop loops | Foundation and Guide; Memory beside MemPalace; Grilling and completeness | Loop-injection tests incl. MemPalace's Stop hook; persisted ledger survives restart |
| 4 Silent fail-open, backstop holes | Foundation and Guide; SDK Catalog: Apple; Deployments | Unreachable state visible; CI reports unchecked Apple rules |
| 5 codegraph upstream breakage | Code Map and codegraph | Version refusal test; daemon, watcher, hook off; upgrade checklist includes re-index and identity |
| 6 Symbol identity drift | Code Map and codegraph; Memory beside MemPalace; Swift precise tier | Cross-back-end and cross-version identity contract tests |
| 7 MemPalace process safety and footprint | Memory beside MemPalace; Deployments | One server per palace; Atlas works with MemPalace absent |
| 8 Memory privacy and injection | Memory beside MemPalace | Scrub, provenance, fencing and location tests |
| 9 Apple docs JSON and terms | SDK Catalog: Apple | Synthetic fixtures only; missing fields become unknown |
| 10 Stale Swift index, Xcode needed | Swift precise tier and Mac runner | Build watermark on answers; spike on a public sample app |
| 11 HIG unprovable, sign-off fatigue, OKF verification reset | Rulebook and profile; SDK Catalog: Apple; Improver | Signed rules stay signed after lifecycle writes; queue ordering |
| 12 Agent edits its own rules | Rulebook and profile; Grilling and completeness | Edits to rule, profile and checklist files redirected; CI requires human verification |
| 13 Completeness on paper | Grilling and completeness; Code Map and codegraph | Delivered items need reachable symbols and an affected test |
| 14 Grilling annoyance and duplication | Grilling and completeness | Lookup-versus-asked and re-ask counts |
| 15 Silent self-improvement | Improver; Rulebook and profile | Every self-applied change revertible from its Memory record |
| 16 Lease deadlock and staleness | Coordination | Crash, pause and cycle tests; fencing check at commit |
| 17 Compose and Kubernetes assumptions | Deployments; Swift precise tier and Mac runner | Linux CI run of the reference deployments with no Mac-only calls; two-replica test |
| 18 Private app leakage | SDK Catalog: Apple; Swift precise tier; all fixture-adding phases | Provenance check on fixtures |
| 19 Retired eval as a gate | Foundation and Guide | No gate jobs in CI; evaluation designed with the team first |
| 20 Tool-list weight and answer size | Foundation and Guide | Only Atlas tools registered; approved way first in every answer |
| 21 Upstream telemetry | Code Map and codegraph; Opt-in usage counts | Network-denied test |
| 22 OKF maturity and lenient skipping | Rulebook and profile | Skipped files reported; v0.2 and v0.3 path tests |
| 23 Wrong or unconfirmed profile | Rulebook and profile | Per-target proposals; visible unconfirmed state |
| 24 Hot-path budget | Foundation and Guide | Cold and warm hook round trip measured per host |

**Ordering implications for the roadmap.**
- Retire the gates (19), build the per-host adapters (2) and the change-based enforcement with the CI backstop (1, 4) first: every later capability depends on verdicts reaching agents the same way everywhere.
- Build the identity contract (6) before Memory links and before the codegraph evaluation reports, or both measure the mapping instead of the thing.
- Settle MemPalace's process model (7) before capture hooks are wired, because its Stop and PreCompact hooks interact with Atlas's (3).
- Coordination (16) comes after the Code Map and Memory, as ADR 38 already says.
- Spikes worth scheduling at the start of their phases: Xcode-project indexing completeness (10), codegraph library-mode telemetry and `sync` on a copied database (5, 21), and the Grok Build hook surface after the rename (2).

## Sources

All checked 2026-12-21 unless noted. VERIFIED = primary source read; CITED = secondary source or the project's own record; ASSUMED = not confirmed.

- Claude Code hooks reference, code.claude.com/docs/en/hooks-reference (PreToolUse deny format, exit codes, 600 s default timeout, `onFailure`, HTTP hooks, parallel execution, `additionalContext` cap, `disableAllHooks`). VERIFIED.
- Claude Code MCP docs, code.claude.com/docs/en/mcp (tool search on by default, `list_changed`, protocol revision 2026-07-28 streams). VERIFIED in part; the output-limit section was not reached in the fetched text, and the 10,000/25,000-token figures come from `docs/AGENT-INTEGRATION.md`. CITED.
- Codex hooks, learn.chatgpt.com/docs/hooks (redirected from developers.openai.com/codex/hooks): events, `apply_patch` coverage, deny format, unsupported-field behaviour, trust review, "not a complete enforcement boundary". VERIFIED.
- Grok Build hooks, docs.grok.com/build/agents-window/hooks (redirected from cursor.com/docs/hooks): events, `preToolUse` allow/deny, `afterFileEdit` observe-only, fail-open on crash, fail-closed on invalid JSON, loads Claude Code hooks. VERIFIED.
- The New Stack, "SpaceX Cursor Grok Build" (December 2026) and cursor.com/blog/joining-spacex (search result): Cursor acquisition and rename. CITED.
- GitButler blog, "Deep Dive into the new Cursor Hooks" (2025-09-23): original Cursor hook payloads. CITED.
- arXiv 2605.10039, "Instruction Adherence in Coding Agent Configuration Files: A Factorial Study of Four File-Structure Variables": compliance figures. VERIFIED (abstract and summary text).
- anthropics/claude-code issue 29709, "Active circumvention of user-defined safety hook". CITED.
- Towards AI, "Does Your Claude Code Hook See Every Edit? An Edit|Write Matcher Saw 3 of 7" (2026-10-29). CITED.
- pydevtools handbook and others on agents using `--no-verify` (search results). CITED.
- codegraph README, github.com/colbymchenry/codegraph (MCP default tool, `CODEGRAPH_MCP_TOOLS`, watcher and `CODEGRAPH_NO_DAEMON`, telemetry switches, installer, `.codegraph/`). VERIFIED.
- codegraph CHANGELOG, raw.githubusercontent.com/colbymchenry/codegraph/main/CHANGELOG.md (1.6.3 to 1.6.7, re-index notes, tool-set changes, daemon and telemetry changes; stored copy dated 2026-11-30). VERIFIED.
- packages.ecosyste.ms npm versions for `@colbymchenry/codegraph` (version list, one maintainer). VERIFIED.
- MemPalace README, github.com/mempalace/mempalace (3.12.0, Python 3.10+, ChromaDB, model sizes and first-use download, 47 MCP tools, per-connection server processes, shared HTTP server advice, uid 1000 mounts). VERIFIED.
- MemPalace hooks guide, mempalaceofficial.com/guide/hooks (Stop every 15 messages, PreCompact always blocks, `stop_hook_active` guard). VERIFIED.
- arXiv 2604.21284, "Spatial Metaphors for LLM Memory: A Critical Analysis of the MemPalace Architecture" (2026-04-23). VERIFIED (abstract).
- Chroma cookbook, cookbook.chromadb.dev/running/deployment-patterns ("thread-safe but not process-safe"). VERIFIED.
- Chroma docs, docs.trychroma.com/guides/deploy/performance (HNSW in RAM, sizing). VERIFIED.
- SQLite, sqlite.org/useovernet.html (network filesystems, WAL on one machine). VERIFIED.
- Kleppmann, "How to do distributed locking" (2016-02-08), martin.kleppmann.com (leases and fencing tokens). VERIFIED.
- Apple, "Giving external agents access to Xcode", developer.apple.com/documentation/xcode/giving-external-agents-access-to-xcode (mcpbridge needs Xcode open and the Intelligence setting). VERIFIED.
- Apple Developer Forums thread 830383 (two macOS VMs per host under the licence). CITED.
- Swift Forums, "How to use Background Indexing in sourcekit-lsp?" (2025-04-24; default on from Swift 6.1, SwiftPM context). CITED.
- xcode-build-server README, github.com/SolaWing/xcode-build-server (needs a build log; rebuild to refresh index). VERIFIED.
- Swift Forums, "Sourcekit-xcode-bsp" (announced 2026-08-10; 0.1.0 on 2026-09-20). CITED.
- Open Knowledge Format: Google Cloud blog "Introducing OKF v0.3" (2026-11-18; pre-1.0 breaking changes, current verifications, `x-<producer>-<name>`, skipped files, deferred validity windows); v0.2 SPEC.md (repository deprecated). VERIFIED.
- gsd-atlas project files: `docs/PRD.md` (2026-12-21), ADRs 3, 13, 15, 16, 22, 23 amendments and 30 to 39, `.planning/PROJECT.md`, the module map, `docs/AGENT-INTEGRATION.md`, `.github/workflows/ci.yml`, `.github/workflows/nightly.yml`, `package.json`. VERIFIED (read in the repository).
- v0.1 pitfalls, `.planning/milestones/v0.1-research/PITFALLS.md` (B3, B5, B9, B10, B11, A1, A2, C5 carried forward with their own sources). CITED.
- Apple site terms and the undocumented status of the docs JSON: PRD section 8 and its sources (apple.com/legal/internet-services/terms/site.html). CITED.
- Matt Pocock's `grill-with-docs` skill (github.com/mattpocock/skills, MIT), via skills.sh summary and PRD section 4.9. CITED.
- ASSUMED: Xcode's built-in agents expose no pre-edit hook; Xcode-project indexing needs a build for completeness; codegraph library use honours its telemetry switches; a Node process start per hook call can exceed the 20 ms target.

---
*Pitfalls research for: gsd-atlas v0.2 "Guide, Map and Memory" (subsequent milestone)*
*Researched: 2026-12-21*
