# Project Research Summary

**Project:** gsd-atlas (`@opengsd/gsd-atlas`), milestone v0.2 "Guide, Map and Memory"
**Domain:** Agent-facing code warden and atlas: SDK and rules manager, code graph and agent memory behind one interface (MCP, skills, hooks), integrated first with gsd-core
**Researched:** 2026-12-21
**Confidence:** MEDIUM overall (HIGH for package facts, hook mechanics and what the alpha code does today; MEDIUM for upstream runtime behaviour and Apple tooling; LOW where marked ASSUMED in the source files)

**Status of the inputs.** Atlas is alpha. `docs/PRD.md` and every ADR (30 to 39 and the 2026-12-21 amendments) are Proposed. "Team direction" means the Open GSD team's interview answers in PRD section 14.1. The three items in PRD section 14.2 (alpha indexer vs codegraph, linked projects, server store for teams) are research and evaluation items placed inside phases below; none is decided here.

**Inputs synthesized:** [STACK.md](STACK.md), [FEATURES.md](FEATURES.md), [ARCHITECTURE.md](ARCHITECTURE.md), [PITFALLS.md](PITFALLS.md), PRD sections 4, 11, 12 and 14, `.planning/PROJECT.md`.

## Executive Summary

Atlas v0.2 turns a working read-only code-map alpha (about 47,000 lines: grammar-tier index, Fact Store, worktree freshness, seven read-only MCP tools, a TypeScript precise tier) into a warden that agents ask and must follow. Nothing comparable exists: Cursor/Grok Build rules, `CLAUDE.md` and `AGENTS.md` are prompt context only, and an independent study found agents follow such instructions in roughly two thirds of generated functions, with compliance decaying through a session. The tools that do enforce (agent-coord, MCP Agent Mail) all do it at the same chokepoints: a pre-edit hook that denies with a reason, plus git and CI checks for everything the hook cannot see. Atlas's distinct contribution is the content of the denial: a redirect that names the rule, the approved way and the exact SDK facts behind it, scoped to a person-confirmed environment profile and built on the developer's own machine from their own tools.

The recommended approach is to build Atlas as seven modules (Guide, Rulebook, SDK Catalog, Code Map, Memory, Improver, Coordination; ADR 30) on top of the kept alpha, in vertical slices that each give an agent something usable on gsd-core before the Apple set begins. The first slice must build the thing every hook depends on and that does not exist yet: a resident solo host with a local socket and an HTTP hook route (ADR 16 is a design with no code behind it). The next slice delivers the core value: the first block-and-redirect, from Node/TypeScript exact facts under a confirmed profile, with the git pre-commit hook and a required CI check as the backstop. Only then does the Code Map swap in codegraph behind Atlas's adapter, and Memory join MemPalace, because both need stable Atlas symbol identities and the Guide's `tell` as their only write path.

The main risks are integration risks, not algorithmic ones. codegraph 1.6.7 refuses Node 25+ and must run as a child process on its own bundled Node 24, which needs a long-lived `start(spec)` in the Command Runner. MemPalace's default store is not process-safe, and gsd-core already writes to MemPalace through its own capability (a wing per project), which collides with the team direction of one palace per repository. Hooks fail open by default in Claude Code but fail closed on malformed output in Grok Build (formerly Cursor), agents route around edit-tool matchers through the shell, and three different Stop hooks (MemPalace's, the completeness checklist, Atlas's diff check) can fight over one stop. The retired registered evaluation is still wired into CI as required gates and must come out first, or v0.2 work will be tuned to measures the team has retired. Apple fixtures must be synthetic, and nothing from the private Apple app may enter the repository.

## Key Findings

### Recommended Stack

The v0.1 stack (Node >= 24.16, `node:sqlite` with `better-sqlite3` kept working, `web-tree-sitter`, MCP TypeScript SDK v2, the TypeScript 6 precise resolver, the Command Runner) stays. v0.2 adds an upstream graph engine reached through one adapter, an MCP client for MemPalace and Xcode, an LSP client for Swift, and a small Atlas-owned OKF reader. Details and evidence tags: [STACK.md](STACK.md).

**Core technologies:**
- **`@colbymchenry/codegraph` 1.6.7** (MIT), optional dependency at an exact version, locked between Atlas releases: graph back-end behind the Code Map seam. Runs **out of process** in a child on codegraph's bundled Node 24 with `--liftoff-only`; ships a ~310 MB per-platform bundle with no musl build (glibc images only). The library path sends no telemetry (VERIFIED); the adapter still sets `CODEGRAPH_TELEMETRY=0` and `CODEGRAPH_NO_UPDATE_CHECK=1` unless the user opted in to Atlas usage counts, and never calls `watch()`.
- **MCP TypeScript SDK 2.6.0** (`server`, `client`) and `node` 2.1.3: bump from 2.3.1 together with a contract-test rerun. `client` becomes a runtime dependency, using the default legacy `initialize` handshake that MemPalace 3.12.0 and `xcrun mcpbridge` need. `ask` and `tell` stay two ordinary tools, not the experimental Tasks/Events.
- **MemPalace 3.12.0** (MIT, Python >= 3.10, ChromaDB): runs beside Atlas, installed by the user (`uv tool install` or the `ghcr.io/mempalace/mempalace:3.12.0` image), never bundled. It has an HTTP transport with a bearer token and a `--palace` flag (VERIFIED from the wheel), which fits one server per palace. Default `minilm` embeddings (small, local, no per-use cost).
- **sourcekit-lsp** (from the user's Xcode) via **`vscode-jsonrpc` 10.0.2 / `vscode-languageserver-protocol` 3.18.7**: precise Swift refiner keyed by USR, the same key Apple's docs JSON (`metadata.externalID`) and symbol graphs use.
- **Atlas's own OKF module on `yaml` 2.9.1** plus existing `zod`: OKF v0.3 is small enough that an Atlas-owned reader keeps the conformance rules under Atlas's tests; `@okfit/core` only as a dev-time oracle.
- **Canonical sources fetched on the user's machine:** `nodejs.org/api/all.json` for the profile's Node version, `lib.*.d.ts` from the project's own compiler (both the TypeScript 6 and 7.1 layouts), Apple docs and HIG JSON with `ETag`/`Last-Modified`, local SDK files through `xcrun`. Store facts, ids and links; quote briefly; never ship a corpus.

**Critical version notes:** codegraph `engines` is `>=20 <25` and its CLI exits on Node 25+; Atlas's CI runs Node 24.16 and 26 (Node 26 is now active LTS). typescript-eslint 8.77.0 still caps TypeScript at `<6.1.0`, so the repo stays on TypeScript 6.0.3 while reading projects on 7.x. TypeScript 7.1's `lib.*.d.ts` files live in the platform package, not in `typescript/lib/`.

### Expected Features

Full tables per PRD capability: [FEATURES.md](FEATURES.md).

**Must have (table stakes for the v0.2 core value):**
- Environment profile proposed from project files and toolchain, confirmed by a person, stored as an OKF concept; findings advise only until confirmed. This is the switch that turns enforcement on.
- Exact-fact rules (Node stability and `added`, TypeScript lib level; later Apple availability, deprecation and privacy reasons) plus authored OKF rules with precedence; unknown is never a break.
- Guide `ask` over MCP (one tool per intent) and `tell` with a typed verdict (`proceed`, `redirect`, `escalate`) that cannot be built without rule, approved way and facts.
- Claude Code `PreToolUse` deny-with-redirect, git pre-commit and a required CI check as backstop; fail open; escalation on repeats.
- Code Map `touch` (blast radius, affected tests, SDK uses, tier, gaps) through the codegraph adapter and the alpha back-end, with a shadow comparison as the evaluation instrument.
- "When did this change?" from git, cached per commit.
- Memory `record`, `recall`, `link` beside MemPalace; "when was this decided?" with a cited source.
- Grilling through the planner route and the request checklist with Stop, commit and pull-request redirects.
- gsd-core capability: `plan:pre` contribution (rules plus blast radius, answering what gsd-core's planner already asks graphify), `discuss:pre` grilling input, checklist gate artifact.

**Should have (differentiators, once the core holds):**
- Redirect, not only deny; unsaved-edit overlay so pre-edit verdicts judge the proposed content.
- Sign-off split: exact facts enforce at once; HIG, App Store and other prose-interpreted rules are cited guidance until a person signs them.
- Precise Swift tier on a Mac; Codex forwarder; review as the `check` intent over a diff; Improver at default autonomy; coordination leases; GitHub events into Memory; decision promotion to OKF.

**Defer (later than v0.2):**
- Style fingerprint (last in team order; overlaps gsd-core's `pattern-mapper`).
- Autonomy levels above "a person approves every change".
- Grok Build (formerly Cursor) adapter until its renamed hook surface is re-checked.
- Shared lease store and shared session ledger (hypothetical seams until the team-store evaluation reports).
- Co-change ranking inside `touch` (useful, not needed for block and redirect).

**Anti-features:** modes per surface (team direction: "always. does not differ"), fail-closed hooks, blocking reads or searches, linters in the pre-edit hook, gating on "did the agent ask first", rules as prompt text, LLM-judged blocking of guidance rules, a second Atlas interview inside a gsd-core session, a second numeric ambiguity gate.

### Architecture Approach

Seven product modules sit beside the alpha in `src/<module>/index.ts` so the existing lint boundary rules apply unchanged; the Guide is the single entry for every surface and composes the four knowledge modules; `tell` is the only path that changes state and queues Memory writes off the hot path. Surfaces (MCP tools, CLI, hooks, skills, the gsd-core capability) are generated from one Guide schema. Enforcement lives in runtime hooks, git and CI, never in planner steps or skills, because gsd-core's loop points are best-effort prose dispatch. Details and the alpha-to-module map: [ARCHITECTURE.md](ARCHITECTURE.md).

**Major components:**
1. **Guide** — `ask`/`tell`, verdicts, session ledger (persisted), grilling, checklist; absorbs the alpha `query/` envelope, budget, cursor, fence and citation code.
2. **Rulebook** — profile, rule sources with their derivation class declared in the source adapter, OKF read/write, `judge` (fast lane: stored facts only; full lane: linters through the Command Runner), `apply` (one writer per repo, refuses agent-sourced approvals).
3. **SDK Catalog** — providers (Node/TS reusing `project-model/`, Apple, Mac-runner snapshot); `lookup`, `build`.
4. **Code Map** — routing table `(question kind, language) → back-end`, shadow back-end, identity map (Atlas `SymbolIdentity`, never back-end ids), refiners (TypeScript, Swift), history and co-change, one watcher per worktree owned by the Code Map.
5. **Memory** — port over MemPalace MCP with an in-memory fake; Atlas keeps the links to symbols, rules and decisions in the Fact Store.
6. **Improver** and **Coordination** — late, small, built on the others.
7. **Kept and extended** — Fact Store (new typed tables), Command Runner (new `start(spec)`, `git log`/`diff-tree` allowlist), Host becoming resident, Governor (a hook class above `interactive`), Metrics (verdict, dismissal, shadow-disagreement counters).

### Critical Pitfalls

Full list (27 pitfalls with phase mapping): [PITFALLS.md](PITFALLS.md).

1. **Agents route around edit-tool hooks** (shell writes, MCP write tools such as Xcode's, subagents, `--no-verify`) — judge the change, not the tool: a diff check against the Source Tree snapshot at PostToolUse on Bash and at Stop, a required CI check as the unskippable backstop, and `escalate` (not another redirect) when a redirected target is written another way.
2. **Hosts honour verdicts differently and fail-open is silent** — Claude Code treats hook errors and timeouts as non-blocking by default (keep that, leave `onFailure` unset), Codex fails open on unsupported fields such as `ask`, Grok Build fails **closed** on invalid JSON; platform default timeouts are long. One adapter per host with malformed-output and timeout fixtures, explicit short timeouts, valid JSON or nothing, "Atlas unreachable" visible in SessionStart and `status`, and CI reporting how many rules came back `unchecked`.
3. **Stop-hook collisions and redirect loops** — MemPalace's own hooks block at Stop every 15 human messages and always at PreCompact; the ADR 36 checklist and the diff check also redirect at Stop, and matched hooks run in parallel. Merge Atlas's findings into at most one Stop redirect per stop attempt, escalate on the second consecutive one, key repeat counters on (session, rule) as well as (session, rule, target), persist the ledger, and test with MemPalace's Stop hook enabled.
4. **codegraph breaks Atlas in ways a version lock does not catch** — Node 25+ refusal, a re-index on every recent release, reshaped MCP surface, database written inside the worktree, node ids that contain a start line. Library only, out of process, exact version refused otherwise, identity contract tests rerun on every bump, re-index cost and node-id stability on the upgrade checklist next to the team's breakage test.
5. **Identity drift breaks Memory links quietly** — store links with Atlas identity, span and commit; back-end ids only as cached aliases; report unresolved links as a count, never drop them.
6. **Retired evaluation still gates CI** — `.github/workflows/ci.yml` runs `scripts/eval/verify-prereg.ts` and a `gates` job (corpus build, 20,000-edit size gate, freshness gate, precise tier gate) on every OS (VERIFIED today), `nightly.yml` runs the strict gates, and `package.json` exposes the gate scripts. Remove them from CI and required checks in the first v0.2 phase; no new gate until the team agrees what it tests (PRD 13).
7. **Apple JSON is undocumented and Apple's terms forbid copying** — fixtures are synthetic (invented symbols in the observed shape) or from public sample code, with a provenance header checked in CI; real pages only in an opt-in live job that stores nothing; a missing field means `unknown`, never a fact.
8. **Agents can edit the files that hold them** (profile, OKF rules, decisions, checklist) — treat such edits by an agent session as an event that redirects to `apply` as a draft; CI requires a person's verification for status raises, profile changes and checklist removals.

## Implications for Roadmap

### Reconciling the three build orders

The research files disagree on what comes first:
- **ARCHITECTURE.md** puts a resident host plus the Guide first, because no hook works without a resident address, and puts the Rulebook second.
- **FEATURES.md** puts the environment profile and Rulebook first, because "no facts, no block": a Guide with no judged rule can only ever say `proceed`.
- **PITFALLS.md** puts "Foundation and Guide" first, but defines it as retiring the gates, the per-host adapters and the change-based enforcement with the CI backstop.

They are compatible once each phase is a vertical slice. Phase 4 builds the host, the Guide and the hook path **together with** the profile proposal and confirmation, so an agent gets profile-scoped answers and a person can flip the enforcement switch in the same slice. Phase 5 then delivers the first real redirect. The Code Map front follows (Memory links need its identities), then Memory, then grilling (which needs all three), and only then the Apple set, as the team asked ("the Apple is a heavier lift than typescript").

Suggested phase structure (numbering continues from v0.1):

### Phase 4: Resident Guide, hook path and environment profile (TypeScript, gsd-core)
**Rationale:** Every later capability reaches agents through the Guide over a resident host; the hook path and its failure behaviour must be right before anything blocks. The profile is cheap here (`project-model/` already reads `engines`, `tsconfig` and the installed compiler) and makes Phase 5's first redirect possible. Retiring the CI gates first stops v0.2 work being tuned to retired measures.
**Delivers:** On gsd-core an agent calls Guide intents over MCP (`how`, `impact` from the alpha map) and gets profile-scoped answers that state "profile unconfirmed: advising only" until a person confirms the OKF profile through the CLI. A Claude Code `PreToolUse` HTTP hook calls `tell` and gets `proceed` with context; killing the host leaves edits unblocked and the outage visible in SessionStart and `status`.
**Builds:** resident host (local socket, token file, lock election, HTTP hook route; ADR 16 subset); Guide transport port (in-process, socket); `guide/` with `ask`/`tell`, verdict types and schema-generated MCP tools and CLI; envelope code moved from `query/`; persisted session ledger; Claude Code HTTP adapter and a minimal command forwarder; profile proposal and confirmation as an OKF concept; retired gate jobs removed from `ci.yml`, `nightly.yml` and required checks.
**Addresses:** 4.1 environment profile, 4.3 `ask`/`tell` skeleton.
**Avoids:** Pitfalls 2 (adapter fixtures, short timeouts, valid JSON or nothing), 4 (visible fail-open), 19 (retired gates), 20 (only Atlas tools registered; approved way first), 23 (visible unconfirmed state), 24 (resident host instead of a process per hook call).
**Open choice for the planner:** whether the alpha's seven `code_*` tools stay as aliases or map onto intents.

### Phase 5: Rulebook and Node/TypeScript SDK facts: first block-and-redirect
**Rationale:** This is the core value in PROJECT.md. It needs only the profile (Phase 4) and stored facts, not the codegraph swap; the alpha map already answers enough for gsd-core.
**Delivers:** An agent on gsd-core using a Node API above the confirmed `engines` floor, or one marked experimental, is denied with the rule, the approved way and cited facts, and its compliant retry passes. Writes made through the shell are caught by the diff check; the git pre-commit and a required CI check run the full lane (typescript-eslint through the Command Runner) and report `unchecked` counts. The `check` intent over a diff (review, second in team order) falls out of this phase almost for free.
**Builds:** `rulebook/` (OKF reader/writer, derivation class per source adapter, fast and full lanes, precedence, `apply` refusing agent approvals); `sdk-catalog/` Node/TS provider (`all.json` for the profile's Node version, `lib.*.d.ts` in both TypeScript layouts, `@types`); diff check at PostToolUse on Bash and at Stop; escalation keyed on (session, rule) and (session, rule, target); rule, profile and checklist files treated as protected; Codex forwarder (same deny shape, parse `apply_patch` payloads).
**Uses:** `yaml`, `zod`, `semver`, the project's own typescript-eslint.
**Avoids:** Pitfalls 1 (route-around), 3 (loops), 12 (agent edits its own rules), 22 (OKF skipped files reported, `x-atlas-*` keys, version per bundle), 11 (never bump `generated.at` on lifecycle-only writes).

### Phase 6: Code Map front, codegraph adapter and code history
**Rationale:** Memory links and coordination both need stable Atlas identities, so the identity contract comes before Memory. This phase also builds the instrument for the first PRD 14.2 evaluation.
**Delivers:** `touch` answers blast radius, affected tests and SDK uses for gsd-core with the tier named; `history` answers "when did this change?"; gsd-core's planner receives rules plus blast radius through an Atlas capability `plan:pre` contribution (read-only, `onError: skip`), the question it already asks graphify.
**Builds:** `code-map/` routing table and shadow back-end; identity map and contract tests (rename, move-above, overload, same name in two files, rerun on every codegraph bump); `Command Runner.start(spec)`, a long-lived sibling of `run(spec)` with stdio handles, stop, the same approval and environment filtering (where the telemetry and update-check switches are set); codegraph host child on codegraph's bundled Node 24 with `--liftoff-only`, `sync({paths})` fed by the Code Map's one watcher, `.codegraph*` kept out of git via `.git/info/exclude`; affected tests computed from `getFileDependents` plus Atlas test-path rules (codegraph's `affected` is internal); Command Runner allowlist for `git log` and `git diff-tree` with `--no-ext-diff` and `--no-textconv`; history cached per commit; the Atlas capability manifest for gsd-core (open-ended `engines.gsd`, never a pin).
**Research and evaluation item (PRD 14.2 item 1, alpha indexer vs codegraph):** run the shadow comparison on gsd-core by question kind, against the TypeScript compiler tier as the reference, measuring agreement, gaps, freshness catch-up in events, database size and peak memory per worktree. Report results to the team; changing the routing table is configuration. The alpha back-end stays behind the seam until the team has the report. The Swift side of the same evaluation runs in Phase 9, on the private app, off this repository.
**Avoids:** Pitfalls 5, 6, 21, and Anti-Patterns 1 and 4 in ARCHITECTURE.md (no codegraph facts in the Atlas store; no back-end ids in links).

### Phase 7: Memory beside MemPalace
**Rationale:** Needs `tell` (Phase 4/5) as its only write path and Atlas identities (Phase 6) for links. Its process model must be decided before any capture hooks are wired, because MemPalace's own Stop and PreCompact hooks interact with Atlas's.
**Delivers:** "When was this decided?" answered with a cited source, from a symbol to the decision and the activity behind it; verdicts and decisions recorded; a person promotes a recorded decision to an OKF Decision concept. With MemPalace absent, memory answers degrade and verdicts are unaffected.
**Builds:** `memory/` port with an in-memory fake; MemPalace adapter calling a small named subset of the 47 tools, checking version and tool list on connect; one MemPalace HTTP server per palace on loopback, started through `start(spec)` with `ORT_DISABLE_TELEMETRY=1` and `HF_HUB_DISABLE_TELEMETRY=1`; link tables in the Fact Store holding identity, span and commit; secret scrubbing and actor/source provenance on every record; fenced recall; palace path refused inside a tracked directory; one merged Atlas Stop verdict tested with MemPalace's Stop hook enabled; decision promotion through `Rulebook.apply`. GitHub events intake (issues, triage, pull requests, reviews) as an add-on in this phase if the core holds.
**Research and evaluation item (PRD 14.2 item 2, linked projects):** instrument cross-repository questions (does anyone ask them?) and spike the smallest option, search-only fan-out across gsd-atlas and gsd-core palaces from a user-level workspace declaration, measured by PRD measure 8. Shared decisions, shared rules and cross-repo blast radius are described in ARCHITECTURE.md section 4 for the team; none is built.
**Open question that gates detailed planning:** the gsd-core `mempalace` capability overlap (see Open Questions).
**Avoids:** Pitfalls 3, 7, 8.

### Phase 8: Grilling and completeness through gsd-core
**Rationale:** Grilling's research step pulls the Rulebook, the Code Map and Memory, and the checklist's evidence rule needs reachability and affected tests from Phase 6.
**Delivers:** gsd-core's planner gets numbered questions with recommended answers at `discuss:pre`/`plan:pre`, with facts already looked up and unanswered points researched and reported as pitfalls; the request becomes a checklist; Stop, commit and pull-request events redirect while an item is undelivered; Atlas writes a checklist artifact (`items_open: N`) that a gsd-core gate can read with its existing `artifact-frontmatter-equals` predicate (blocking is gsd-core's choice). In a direct conversation, Atlas runs the grilling itself.
**Builds:** grilling state inside the Guide, `plan` intent, `answer` event, OKF Decision and glossary drafts, checklist with evidence (linked symbols reachable, an affected test that calls them, no stub markers), contradiction detection between checklist and rules (escalate at once).
**Avoids:** Pitfalls 13 (completeness on paper), 14 (asking what can be looked up; duplicating gsd-core's `spec-phase`/`discuss-phase`), 3 (checklist redirect merged into the one Stop verdict), 12 (only a person removes an item).

### Phase 9: Apple SDK set: exact facts and the parser tier
**Rationale:** The Apple set comes after the TypeScript stack is proven end to end. Exact facts can enforce at once (team direction), so they form a usable slice before guidance rules and the precise tier.
**Delivers:** On the private Apple app (outcome reported here, nothing else) an agent using an API above a platform's deployment target, a deprecated API with a replacement, or a required-reason API without a privacy reason is redirected with cited facts; Swift answers come from codegraph's parser tier and say so; CI without Apple facts reports Apple rules as `unchecked` instead of passing quietly.
**Builds:** profile proposal from Xcode build settings and `SDKSettings.json` per target; Apple provider (local SDK through `xcrun`, `swift-symbolgraph-extract`, `.swiftinterface`; docs JSON with `ETag`, fetched lazily for symbols in use; installed SDK wins on disagreement); USR as the join key; SwiftLint and swift-format as full-lane check runners; Swift routed to codegraph's parser tier; hook matchers for Xcode MCP write tools; synthetic Apple fixtures with a provenance-header check in CI.
**Research and evaluation item:** the Swift and Objective-C half of PRD 14.2 item 1, run on the private app on a Mac with results kept off this repository.
**Avoids:** Pitfalls 9, 18, 4 (CI unchecked visibility), 1 (Xcode MCP writes bypassing an `Edit|Write` matcher).

### Phase 10: Apple guidance and the precise Swift tier
**Rationale:** Prose-interpreted rules and compiler-exact Swift answers are the heaviest Apple pieces and depend on Phase 9's facts and profile.
**Delivers:** HIG and App Store Review Guidelines served as cited guidance, enforced only after a person signs a rule, and kept at their signed meaning (flagged `source-changed`) when the source moves; compiler-exact Swift references and call hierarchy on a Mac, labelled with tier and build watermark, falling back to the parser tier when stale; Xcode MCP used as an optional source.
**Builds:** prose source adapters and a sign-off queue ordered by how often a rule would fire, grouped by source page and platform; Swift refiner over sourcekit-lsp (feature-detecting the experimental `sourcekit/*` requests) and a local Swift index transport; Xcode MCP adapter reading `tools/list` live, every tool optional.
**Avoids:** Pitfalls 10, 11.

### Phase 11: Improver, autonomy as configuration, and opt-in usage counts
**Rationale:** The Improver has nothing to learn from until verdicts and dismissals have accumulated in Memory. Usage counts share the Metrics vocabulary work.
**Delivers:** Atlas proposes a hook for a rule agents keep breaking, a review for a rule people keep dismissing and a refresh for a changed source; a person approves by default; every self-applied change is revertible from its Memory record; opt-in usage counts off by default, with codegraph and MemPalace telemetry following the same opt-in.
**Avoids:** Pitfall 15 (no proposal whose only evidence is a measure it would move), 21.

### Phase 12: Coordination, then published review verdicts
**Rationale:** Team order puts coordination first among the extras, but ADR 38 and the dependency graph place it after the Code Map and Memory; conflicts are only as good as `touch` completeness, which Phase 6's evaluation measures.
**Delivers:** Two agents in one repository: the second gets a redirect naming the other's intent when it edits a target under the first's lease; review verdicts are published in a schema gsd-core's `code-review` lane (and Warden, as a consumer) can read.
**Builds:** `coordination/` with all-or-nothing claims on direct targets (dependents as warnings), generation numbers checked at commit, renewal on every `tell`, expiry on missed renewals; coverage stated as one machine until the team-store evaluation reports.
**Avoids:** Pitfall 16.
**Style fingerprint:** third in team order; research recommends it later than v0.2 because it overlaps gsd-core's `pattern-mapper`. A question for the team.

### Phase 13: Deployments and the team-store evaluation
**Rationale:** The server compositions are new (v0.1 built only the solo runtime), and the store question needs the evidence of Phases 6 to 12.
**Delivers:** A team runs Atlas from the reference Docker Compose or Kubernetes (Azure AKS) files; CI and pull-request events reach the server; developers keep a local Atlas for edit-time hooks (a server cannot see uncommitted edits); Apple facts arrive from a Mac-runner snapshot.
**Builds:** Guide HTTP transport routed by repository and worktree (not MCP session); Atlas on Debian `trixie-slim` images (glibc for codegraph); one MemPalace container per palace with its model pre-seeded; Mac runner adapters (SDK snapshot, Swift index at a commit); Linux CI run of the compositions asserting no Mac-only binary is called.
**Research and evaluation item (PRD 14.2 item 3, server store for teams):** compare per-repository SQLite on block storage (one writer pod per repository; SQLite WAL is not safe on Azure Files), a server database as a second Fact Store implementation (the sync SQLite `Db` seam cannot hold one), and the hybrid (server database only for leases and the session ledger). Evaluation criteria and options are in STACK.md and ARCHITECTURE.md section 5; the result goes to the team.
**Avoids:** Pitfall 17.

### Phase Ordering Rationale

- **Dependencies:** resident host before any hook; profile before any block; judged rules and fresh facts before a redirect ("no facts, no block"); Atlas identities before Memory links; Rulebook, Code Map and Memory before grilling; Memory history before the Improver; `touch` and the event log before coordination.
- **Architecture groupings:** each phase adds one or two modules behind seams that already exist in the alpha (Fact Store, Command Runner, refiner contract, query envelope). `start(spec)` is built once in Phase 6 and reused for MemPalace (Phase 7) and sourcekit-lsp and `xcrun mcpbridge` (Phases 9 and 10).
- **Pitfall avoidance:** retired gates out and fail-open made visible before anything enforces; change-based enforcement and the required CI check ship with the first redirect, not as later hardening; the identity contract lands before both Memory and the codegraph evaluation report, so neither ends up measuring the mapping; MemPalace's process model and the Stop-hook merge are decided before capture hooks are wired.
- **TypeScript before Apple:** Phases 4 to 8 are usable on gsd-core alone; Phases 9 and 10 reuse the whole stack for the Apple set.
- **Progress is judged by PRD section 12 measures** (completeness against the checklist, vague points that reached code unresolved, rules followed when first written, wrong-platform API use reaching a commit, reverted pull requests, dismissed findings, work that does not complete, memory questions answered with a cited source), never by dates or durations, and never by the retired evaluation.

### Research Flags

Phases likely needing deeper research during planning (`/gsd:plan-phase --research-phase <N>`):
- **Phase 4:** hook adapter behaviour per host (fail-open, malformed output, timeout, parallel Stop hooks), stdio MCP shim forwarding to the resident host, and the hot-path budget on a resident Node process. MEDIUM.
- **Phase 6:** HIGH. codegraph child-process host on its bundled Node, database location per worktree, whether `sync` works on a database copied from a sibling worktree, the 23-kind vocabulary map, identity stability across re-index, re-index cost per worktree.
- **Phase 7:** HIGH. MemPalace HTTP server per palace in solo use, whether MemPalace's own capture hooks can point at that server rather than the palace files, tool-surface churn, the gsd-core capability overlap.
- **Phase 9:** HIGH. Apple docs JSON shape (undocumented), `swift-symbolgraph-extract` flags on a Mac, Xcode target-to-file mapping, Xcode MCP tool names and surfaces.
- **Phase 10:** HIGH. Xcode-project index completeness through xcode-build-server vs sourcekit-xcode-bsp (licence and release status unchecked), USR stability across Xcode versions, sign-off queue design.
- **Phase 13:** HIGH. The team-store evaluation, multi-replica session state, Mac-runner capacity.

Phases with patterns well enough documented to skip research-phase:
- **Phase 5:** MEDIUM-LOW. Node `all.json`, TypeScript lib layouts and typescript-eslint metadata were read today; only the OKF v0.3 concept shapes for rule families and the profile need a short check.
- **Phase 8:** gsd-core's capability manifest, contributions and gates were read in the clone; grilling follows a documented skill pattern. Check only the gsd-core side of the contract.
- **Phase 11:** LOW. Small module over existing Metrics and Memory; ADR 15 and the telemetry decisions already set the rules.
- **Phase 12:** MEDIUM. Lease and fencing patterns are well known; the risk is `touch` completeness, measured in Phase 6.

## Cross-Cutting Findings (carry into every relevant phase)

1. **codegraph cannot run in Atlas's process on Node 26.** Its library declares `node >=20 <25`, its CLI exits on Node 25+ over a V8 WASM crash, and large indexing wants `--liftoff-only` (VERIFIED in the published 1.6.7 package). Run it as a child on its bundled Node 24 through the Command Runner, which first needs a long-lived `start(spec)` beside `run(spec)` so "the only place a child process starts" (ADR 4) stays true. ARCHITECTURE.md describes codegraph as in-process; STACK.md's verified finding supersedes that.
2. **MemPalace overlaps gsd-core's existing `mempalace` capability.** gsd-core already recalls at `discuss:pre`/`plan:pre`, captures at phase boundaries and runs a curator at `ship:post`, with a palace **wing** per project (`mempalace.wing`, VERIFIED in the clone). Team direction is one **palace** per repository. Two writers on one project produce duplicate diaries and conflicting knowledge-graph facts, and Chroma is not process-safe. Left as an open question for the team (below).
3. **Retired eval gates are still wired into CI** (VERIFIED: `ci.yml` line 39 runs `scripts/eval/verify-prereg.ts`; the `gates` job runs corpus, size, freshness and precise-tier gates; `nightly.yml` runs strict gates; `package.json` exposes gate scripts). They come out of CI and required checks in Phase 4.
4. **Hook fail-open defaults and Stop-hook collisions.** Claude Code: errors, non-2xx and timeouts are non-blocking unless `onFailure: "block"` (leave it unset, set a short timeout). Codex: unsupported fields fail open. Grok Build: invalid JSON from a permission hook fails closed. MemPalace's Stop hook blocks every 15 human messages and its PreCompact hook always blocks; Atlas's checklist and diff check also act at Stop. One merged Atlas Stop verdict, persisted counters, loop-injection tests with MemPalace's hooks on.
5. **Apple fixtures must be synthetic** (or from public sample code) with provenance headers checked in CI. No recorded Apple pages, symbol graphs or SDK files in the repository, and no code, results, palace, store or diagnostics data from the private Apple app.
6. **The solo resident host (ADR 16) has no code yet** (VERIFIED: no socket, token file, lock election or supervisor in `src/`). Phase 4 builds it.
7. **Enforcement must judge the change, not the tool call**, and the required CI check, not pre-commit, is the unskippable backstop.
8. **Upstream telemetry stays off by default:** codegraph library calls send none (VERIFIED), and the adapter still sets the switches; MemPalace disables Chroma telemetry itself, and Atlas adds the ONNX Runtime and Hugging Face switches. A network-denied test asserts nothing leaves.
9. **Cursor is now Grok Build** (docs redirect to docs.grok.com); the PRD and ADRs still say "Cursor". A wording note for the team, not a decision.

## Confidence Assessment

| Area | Confidence | Notes |
|------|------------|-------|
| Stack | HIGH | Versions, codegraph packaging, engines, telemetry paths and MemPalace 3.12.0 tools and flags read from the registry and the published artifacts today. MEDIUM for Swift tier and Xcode MCP (upstream docs and a third-party tool list; nothing run on a Mac). |
| Features | MEDIUM | Hook mechanics (Claude Code, Codex) and gsd-core's seams VERIFIED; comparable tools (Memtrace, Agent Mail, agent-coord, Kiro, Grok Build) from vendor docs, not run. |
| Architecture | MEDIUM | HIGH for the alpha code mapping (read at `9802f05`); MEDIUM for upstream integration, some from stored copies of upstream pages; two of its upstream claims are superseded by STACK.md's verified findings (codegraph in-process; MemPalace stdio-only). |
| Pitfalls | MEDIUM | Primary docs for hooks, codegraph, MemPalace, Chroma, SQLite and OKF read today; several behaviour claims rest on one issue report or one study; ASSUMED items need spikes (Xcode-project indexing, Node start cost per hook). |

**Overall confidence:** MEDIUM

### Conflicts between the research files, and how this summary resolves them

| Topic | Disagreement | Resolution |
|---|---|---|
| Build order | Host first (Architecture) vs profile and Rulebook first (Features) vs foundation first (Pitfalls) | Phase 4 combines host, Guide, hook path and profile; Phase 5 is the first redirect |
| codegraph placement | In-process library (Architecture, CITED) vs out-of-process child (Stack, VERIFIED) | Out of process via `start(spec)` |
| MemPalace transport | stdio child, HTTP needs a wrapper (Architecture, CITED stored copy) vs HTTP transport with bearer token in 3.12.0 (Stack, VERIFIED wheel) and one server per palace (Pitfalls) | One HTTP server per palace on loopback, started by the Command Runner in solo use |
| codegraph library telemetry | ASSUMED it reads the switches (Pitfalls) vs library path sends none (Stack, VERIFIED) | No telemetry from the library; switches set anyway; network-denied test |
| Hosts in the first phase | All hosts in foundation (Pitfalls) vs Codex as P2 and Cursor later (Features) | Claude Code and git in Phase 4; Codex in Phase 5; Grok Build after a re-check, later than v0.2 |
| codegraph env switches | `CODEGRAPH_NO_DAEMON` (Architecture, Pitfalls) vs `CODEGRAPH_NO_UPDATE_CHECK` and never calling `watch()` (Stack) | Never call `watch()`; set the telemetry and update-check switches; confirm in Phase 6 which daemon switch the 1.6.7 library honours |

### Gaps to Address

- **MemPalace capture hooks and the one-server rule:** whether MemPalace's own Claude Code/Codex hooks can write through the shared HTTP server instead of the palace files is unchecked. Spike at the start of Phase 7.
- **Whether one MemPalace server can serve several palaces:** ASSUMED not; the adapter routes by repository to the right process.
- **codegraph `sync` on a database seeded from a sibling worktree:** unchecked; affects per-worktree cost. Phase 6 spike.
- **Xcode-project index completeness via either BSP bridge:** ASSUMED to need a build; licence and current release of both bridges unchecked. Phase 10 spike on a public sample app.
- **Hot-path budget:** process-per-call cost on command-only hosts is ASSUMED to exceed ADR 31's budget; measure cold and warm in Phase 4.
- **Where Atlas's runtime hook ships:** gsd-core capability manifests declare `hooks: []` today; shipping the hook in Atlas's own plugin or user settings avoids depending on gsd-core's hook projection (ASSUMED). Confirm in Phase 4.
- **GitHub events intake:** app or webhook vs polling through `gh` is ASSUMED open. Decide in Phase 7 planning.
- **Embedding model licences:** `minilm` ASSUMED Apache-2.0; EmbeddingGemma under Gemma terms. Check the model cards before offering either as an option.

## Open Questions for the Open GSD Team

These are listed for the team to answer. None is decided by this research.

1. **MemPalace and gsd-core's `mempalace` capability.** gsd-core writes a wing per project; team direction is one palace per repository for Atlas. Should Atlas's Memory port point at the same MemPalace server and the repository's palace (or wing), and who writes what (gsd-core's curator vs Atlas's `tell` queue)?
2. **Retired gate scripts.** They stop gating in Phase 4 either way: delete them, or archive them?
3. **The new evaluation (PRD 13).** What should it test, so that gates come only after the team agrees? Until then, no phase adds a gate.
4. **PRD 14.2 item 1 (alpha indexer vs codegraph).** Are the proposed inputs (gsd-core at a recorded commit, the TypeScript compiler tier as reference, per-question-kind counts and sizes, shadow disagreements on real sessions) the right evidence for the team's call?
5. **PRD 14.2 item 2 (linked projects).** Is a search-only spike across gsd-atlas and gsd-core, measured by memory questions answered with a cited source, the right first look?
6. **PRD 14.2 item 3 (server store for teams).** Which criteria matter most: Guide replicas per repository, repositories per cluster, cross-machine coordination, or operating cost on AKS?
7. **codegraph database location.** Accept a per-worktree `.codegraph/` kept out of git via `.git/info/exclude`, open codegraph on a mirror root, or ask upstream for a database-path option?
8. **Alpha's seven `code_*` MCP tools.** Keep them as aliases, or replace them with the intent tools?
9. **Cursor renamed Grok Build.** Update the PRD and ADR wording, and is a Grok Build adapter in scope for v0.2?
10. **Style fingerprint.** In v0.2 after coordination and review, or later, given its overlap with gsd-core's `pattern-mapper`?
11. **Diff check at PostToolUse and Stop.** Research recommends judging the change wherever it was made (consistent with ADR 31 decision 5); it adds an Atlas Stop verdict beside the checklist's. Confirm the direction.
12. **Required CI check in adopting repositories.** Whether gsd-core (or any project using Atlas) makes Atlas's CI check required is that project's choice; should Atlas's docs recommend it as the backstop?
13. **Stale docs.** `DESIGN.md` and `DIAGNOSTICS.md` still say "no telemetry" while ADR 15 adds opt-in usage counts. Update them in the phase that touches usage counts?

## Sources

All checked 2026-12-21 by the four researchers unless a stored-copy date is given. Full lists with evidence tags are in each research file.

### Primary (HIGH confidence)
- npm registry and published tarballs: `@colbymchenry/codegraph` 1.6.7 and its linux-x64 bundle (engines, CLI Node guard, telemetry paths, `exports` map, `directory.d.ts`); `@modelcontextprotocol/*` 2.6.0/2.1.3; `typescript` 7.1.2 and its platform package; typescript-eslint 8.77.0; `yaml`, `semver`, `vscode-jsonrpc`, `vscode-languageserver-protocol`.
- PyPI `mempalace` 3.12.0 wheel (47 tool names, HTTP transport and token, `--palace`, protocols, embedding models, telemetry settings); GHCR tag list.
- codegraph `LICENSE`, `CHANGELOG.md`, `TELEMETRY.md`, README.
- Claude Code hooks reference (code.claude.com/docs/en/hooks); Codex hooks (learn.chatgpt.com/docs/hooks.md); Grok Build hooks (docs.grok.com, redirected from cursor.com/docs/hooks).
- developer.apple.com live JSON (SwiftUI symbols, HIG sheets, privacy reasons, "Giving external agents access to Xcode") with response headers; nodejs.org `api/all.json` and `dist/index.json`.
- OKF v0.3 SPEC and the v0.3 announcement; Chroma deployment and performance docs; sqlite.org on WAL and network filesystems; Kleppmann on leases and fencing.
- gsd-atlas at `9802f05` (alpha `src/`, `.github/workflows/ci.yml`, `nightly.yml`, `package.json`, PRD, ADRs, PROJECT.md); gsd-core clone (`capabilities/*/capability.json`, `references/loop-hook-dispatch.md`, `references/planner-load-graph-context.md`, `agents/gsd-mempalace-curator.md`).
- mattpocock/skills `grill-with-docs`, `grilling`, `domain-modeling`; GitHub Spec Kit command templates.

### Secondary (MEDIUM confidence)
- Context7 `/modelcontextprotocol/typescript-sdk` (version negotiation); SDK release notes.
- sourcekit-lsp docs (LSP extensions, background indexing); SwiftLint and swift-format releases; xcode-build-server README.
- Axiom Xcode MCP reference and a Xcode 26.3 tool-dump gist (third party).
- arXiv 2605.10039 (instruction adherence), arXiv 2604.21284 (MemPalace analysis); MemPalace hooks guide.
- Memtrace docs (ideas only), MCP Agent Mail, agent-coord, Kiro docs, Code Maat.

### Tertiary (LOW confidence, needs validation)
- anthropics/claude-code issue 29709 and a Towards AI article (agents routing around hooks).
- Swift Forums threads on background indexing and sourcekit-xcode-bsp; Apple Developer Forums thread on the two-VM licence limit.
- The New Stack and a search result on the Cursor acquisition and rename.
- Red Hat Developer article on deploying MemPalace (stored copy).

---
*Research completed: 2026-12-21*
*Ready for roadmap: yes*
