# Architecture Research

**Domain:** Agent-facing code warden and atlas (SDK and rules manager, code graph, agent memory) for milestone v0.2 "Guide, Map and Memory"
**Researched:** 2026-12-21
**Confidence:** MEDIUM overall. HIGH for what the alpha code does today (read directly); MEDIUM for upstream integration (codegraph, MemPalace, Claude Code hooks: primary pages read, some through stored copies dated below); LOW where marked ASSUMED.

**Status of the inputs.** Atlas is alpha. The PRD (rewritten 2026-12-21) and every ADR, including 30 to 39 and the 2026-12-21 amendments, are **Proposed**. "Team direction" below means the Open GSD team's interview answers in PRD section 14.1. The three items in PRD section 14.2 (alpha indexer vs codegraph, linked projects, server store for teams) are researched here, not decided.

**Evidence labels.** VERIFIED: read in the primary source (the alpha code at `9802f05`, the gsd-core clone, an upstream page). CITED: taken from a secondary source or a stored copy of a page. ASSUMED: reasoning not yet checked.

---

## Key findings for the roadmapper (read first)

1. **The solo host of ADR 16 is a design, not code.** VERIFIED: `gsd-atlas-mcp` composes an in-process Host per stdio MCP process (`src/bin/gsd-atlas-mcp.ts`, `src/host-client/in-process.ts`, whose comment says "The transport changes in Phase 4"). There is no socket, no token file, no lock election and no supervisor anywhere in `src/` (only `fact-store/specifier.ts` matches `net.`). The v0.1 "Phase 4: Host Hardening" that would have built it never started (`.planning/milestones/v0.1-ROADMAP.md`). The Guide's `tell(before edit)` has a p99 target of 20 ms (ADR 31 decision 12) and Claude Code HTTP hooks need a resident URL, so **a resident solo host with a local socket and an HTTP hook route is the first thing v0.2 must build.** Nothing about hooks works without it.
2. **Fail-open is Claude Code's default, so the hook adapter must not opt out of it.** VERIFIED (code.claude.com/docs/en/hooks, checked 2026-12-21): for an `http` hook, a connection failure, non-2xx status or timeout is a "non-blocking error" and the tool call goes ahead, unless the hook sets `"onFailure": "block"`. A block is a 2xx JSON body with `permissionDecision: "deny"` and a reason. ADR 31 decision 8 (fail open, pre-commit and CI as backstop) therefore falls out of the platform: the Atlas hook config must leave `onFailure` at its default and use a short `timeout`.
3. **The code has no Rulebook, SDK Catalog, OKF reader, hook, Memory or Coordination code at all.** VERIFIED (`grep` for `okf`, `frontmatter`, `hook`, `sdk` across `src/`). Those modules are new. What exists is the map (grammar tier plus a TypeScript precise tier), the store, freshness and the surfaces.
4. **gsd-core already has the published integration surface Atlas needs, and already integrates MemPalace.** VERIFIED in the gsd-core clone: `capabilities/<id>/capability.json` declares `steps`, `contributions` and `gates` at twelve loop points (`discuss:pre` to `ship:post`), each with `when` and `onError: skip|halt`; `capabilities/mempalace/capability.json` already recalls at `plan:pre` and captures at phase boundaries, with a palace **wing** per project and an optional `cross_project_tunnels` setting. An Atlas capability is the meeting point with gsd-core's planner. Its points are "best-effort prose dispatch" (`gsd-core/references/loop-hook-dispatch.md`), so enforcement must stay in the runtime hooks and git, not in planner steps.
5. **codegraph node ids are not stable identities.** CITED (codegraph `src/index.ts`, stored copy of 2026-10-13): "A node's id contains its start line", so ids change after any edit above a symbol. The ADR 6 amendment's identity mapping must key on (path, qualified name, kind, discriminator) via `getNodesByQualifiedName`, never cache codegraph ids in Memory links.
6. **codegraph writes its database inside the project root.** CITED (codegraph README, stored copy of 2026-12-17): the index is `.codegraph/codegraph.db` under the project root; `CODEGRAPH_DIR` changes only the folder name. The alpha deliberately never writes into a working tree (`src/fact-store/location.ts`, store under the git common dir). Where the codegraph database lives, per worktree, is an adapter problem for the evaluation phase.
7. **The SQL driver seam cannot hold a server database.** VERIFIED: the internal `Db` interface is synchronous and SQLite-shaped (`pragma`, `BEGIN IMMEDIATE`, `savepoint`; `src/sqlite/driver.ts`), while the fact-level `Reader` is async (`src/fact-store/types.ts`). A server database for teams would be a second implementation of the Fact Store interface, not a third SQL driver.
8. **History from git needs a Command Runner amendment.** VERIFIED: the runner allows only `ls-files`, `ls-tree`, `hash-object`, `cat-file`, `rev-parse`, `rev-list --max-parents=0` and `check-attr` (`src/command-runner/decide.ts`). `git log` and `git diff-tree` (for "when did this change" and co-change) are denied today and need an exact option allowlist, including `--no-ext-diff` and `--no-textconv`, because diff drivers are repo-controlled code (ASSUMED that these two flags suffice; check against the runner's existing hardening rules).

---

## Standard Architecture

### System Overview

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ SURFACES (adapters of the Guide's surface seam; generated from one schema)   │
│  MCP tools   CLI    Claude Code     Codex/Cursor   git pre-commit   Skills   │
│  (1 per      (person  HTTP hooks     forwarder      + CI (tell       (process │
│   intent)    approvals) (fail open)  (fail open)    before commit)   only)    │
│  gsd-core capability (plan:pre steps, gates)   Xcode (MCP + skills)          │
│  Warden: reads published verdicts only                                       │
├───────────────┬──────────────────────────────────────────────────────────────┤
│ GUIDE TRANSPORT seam: in-process │ local socket + HTTP hook route (solo host) │
│                                  │ HTTP (Docker Compose, Kubernetes)          │
├──────────────────────────────────┴───────────────────────────────────────────┤
│ GUIDE  ask(question, session) → Answer     tell(event, session) → Verdict     │
│  envelope/budget/fence/cite (from alpha query/)  session ledger, loop guard   │
│  grilling + completeness checklist (ADR 36)     verdict = proceed|redirect|   │
│                                                   escalate                    │
├──────────┬────────────┬──────────────┬───────────┬────────────┬──────────────┤
│ RULEBOOK │ SDK CATALOG│  CODE MAP    │  MEMORY   │ IMPROVER   │ COORDINATION │
│ judge    │ lookup     │ touch ask    │ record    │ review     │ claim        │
│ apply    │ build      │ status       │ recall    │            │ release      │
│ profile  │ providers: │ routing tbl  │ link      │ autonomy   │ leases on    │
│ OKF r/w  │ Node/TS,   │ + shadow     │ Memory    │ = config   │ touch +      │
│ sources  │ Apple,     │ back-ends:   │ port:     │            │ event log    │
│ checks   │ Mac-runner │  alpha|code- │ MemPalace │            │              │
│ (fast/   │ snapshot   │  graph|fixt. │ over MCP  │            │              │
│  full)   │            │ refiners:    │ | fake    │            │              │
│          │            │  TS | Swift  │           │            │              │
├──────────┴────────────┴──────────────┴───────────┴────────────┴──────────────┤
│ KEPT: FACT STORE (facts, SDK tables, rule families, memory links, leases)     │
│       COMMAND RUNNER (git, linters, sourcekit-lsp, MemPalace stdio child)     │
│       METRICS (local counters, opt-in usage counts of ADR 15)                 │
│ SOLO RUNTIME (ADR 16): Host · Tenant per repo · Governor · Source Tree        │
├──────────────────────────────────────────────────────────────────────────────┤
│ OUTSIDE ATLAS: MemPalace process (Python, one palace per repo) · codegraph    │
│ library (locked version, own SQLite per worktree) · Xcode / xcrun mcpbridge · │
│ developer.apple.com JSON · nodejs.org all.json · OKF bundles in the repo      │
└──────────────────────────────────────────────────────────────────────────────┘
```

### Component Responsibilities

| Component | Responsibility | Implementation in v0.2 |
|-----------|----------------|------------------------|
| Guide | The one entry for every surface; composes the four knowledge modules; owns block-and-redirect, the session ledger, grilling and the checklist | New module; absorbs `query/`'s envelope, budget, cursor, fence and citation code (ADR 13 merged, ADR 12 superseded, both Proposed) |
| Rulebook | Environment profile; rule sources and derivation classes; OKF read and write; `judge` (fast lane reads stored facts only; full lane runs linters) and `apply` (one writer per repo) | New module; OKF reader new; check runners reuse Command Runner and Grammar Engine queries |
| SDK Catalog | SDK facts built on the developer's machine; SDK ids; `lookup` and `build` | New module; Node/TypeScript provider can reuse `project-model/` (tsconfig, install detection) |
| Code Map | Routes question kinds to whole back-ends; freshness watermark; identity mapping; refiners; history and co-change | New front over the alpha pipeline; codegraph adapter new |
| Memory | `record`, `recall`, `link`; hides MemPalace's tool names | New module; MemPalace child process started through the Command Runner |
| Improver | `review(since)` into proposed rules via `Rulebook.apply` | New, small; reads Metrics, ratings and Memory |
| Coordination | `claim`, `release`; conflicts through the Guide | New; built last among the product modules |
| Fact Store | Fact-level reader and single writer; new typed tables | Kept, extended (ADR 7 amendment) |
| Command Runner | Only place a child process starts | Kept; amendments for `git log`/`diff-tree`, linters, sourcekit-lsp, the MemPalace server |
| Solo runtime | Host, Tenant, Governor; per-repo isolation; scheduling | Kept; Host becomes resident (socket, token, lock election) |

---

## 1. Alpha `src/` mapped to ADR 30 modules and PRD section 11 verdicts

Line counts are non-test TypeScript, counted 2026-12-21 at `9802f05` (VERIFIED). "Code check" is what reading the code adds to the PRD's first-pass verdict.

| Alpha dir | Lines | ADR 30 home | PRD §11 verdict | Code check (VERIFIED unless marked) | v0.2 change |
|---|---|---|---|---|---|
| `host/` | 3,304 | Solo runtime (ADR 16) | Keep | Composition root; `HostOrigin` `cli` vs `mcp` already separates people from agents (agents cannot `allow`), which is the seed of `not_permitted` in ADR 31 | **Modified:** becomes resident; composes the Guide; routes grow from request kinds to Guide intents and events |
| `tenant/` | 3,666 | Solo runtime, per repo | Keep | Composes Source Tree, Fact Store, Indexer and Query per repo; holds the flight recorder (`flight.ts`) and ratings (`rate.ts`) | **Modified:** composes Code Map, Rulebook, Memory per repo; ratings and flight events become Improver inputs |
| `source-tree/` | 3,639 | Code Map (freshness truth) | Keep | path to blob-id snapshot, hardened git, `.atlasignore` | **Modified:** adds history and co-change reads (needs the runner amendment, finding 8) |
| `fact-store/` | 8,883 | Fact Store (kept) + alpha back-end's store | Keep, extend | Fact-level async `Reader`, single `Writer` lease, overlays, compaction | **Modified:** typed tables for SDK catalog, rule families, memory links, leases; the closed `FactKind` list grows (ADR 7 amendment) |
| `sqlite/` | 1,158 | Fact Store internal (SQL driver seam) | Keep | Sync `Db`; WAL on every writable store; drivers `node:sqlite`, `better-sqlite3` | Unchanged; also hosts nothing new (team store sits above it, section 5) |
| `facts/` | 1,068 | Shared kernel | Keep, extend | `SymbolIdentity` (repo, path, qualifiedName, kind, discriminator); `Answer`, `Watermark`; closed `DEGRADED_CODES` | **Modified:** add tier/back-end naming per answer; degraded codes for back-end failure, `unchecked`, profile unconfirmed |
| `grammar-engine/` | 2,749 | Code Map, alpha back-end; Rulebook check runner (tree-sitter queries) | Evaluate against codegraph | WASM pool with deadlines | Kept behind the back-end seam while the evaluation runs; also reused as a Rulebook check runner |
| `indexer/` | 2,800 | Code Map, alpha back-end | Evaluate against codegraph | Owns the one watcher (`@parcel/watcher`) and the queue | **Modified:** its watcher becomes the Code Map's one watcher per worktree, feeding every back-end |
| `lang/` + `modules/` | 1,456 + data | Code Map, alpha back-end (ADR 5 merged into 34) | Evaluate against codegraph | Only `typescript` and `javascript` modules exist | Kept as the alpha back-end's language data; no new languages added here until the evaluation says so |
| `precise-resolver/` | 3,150 | Code Map refiner seam | Keep the approval model; add Swift | TypeScript worker pool, memory budget, store adapter | **Modified:** generalised from "resolver for the alpha store" to a refiner over any back-end's hits (ADR 34 decision 6); Swift refiner new |
| `project-model/` | 1,401 | SDK Catalog (Node/TS provider) and Rulebook profile proposal | Not listed in PRD §11 | Compiler-free tsconfig reader, TypeScript install detection, emit map | **Reused:** it already reads half of what the environment profile needs from a TypeScript repo (tsconfig `target`/`lib`, installed compiler) |
| `command-runner/` | 1,894 | Command Runner (kept) | Keep | Exact git allowlist; built-ins; approvals per command | **Modified:** built-ins for `git log`/`diff-tree`, linters, sourcekit-lsp, MemPalace server |
| `query/` | 3,519 | Split: Guide (envelope, budget, cursor, fence, cite, ranking) and Code Map alpha back-end (find, refs, context, impact, explain, ADR citations) | Keep and extend | `Query.ask(request) → Envelope`; `adr.ts` joins code comments citing an ADR number to ADR files | **Split.** Envelope code moves under the Guide; question answering becomes the alpha back-end's `ask`. `adr.ts` is a ready-made source for Memory links ("which code cites decision N") |
| `mcp-shim/` | 217 | Surfaces (MCP adapter) | Keep and extend | Loops over one tool table shared with the CLI | **Modified:** table generated from the Guide's intent schema; the seven `code_*` tools map onto `how`/`impact`/`check` intents or stay as aliases (a choice for the planner) |
| `cli/` | 2,723 | Surfaces (CLI adapter, person-facing) | Keep and extend | Same tool table; `allow`, `bug`, `diagnostics`, `init` | **Modified:** adds profile confirm, rule review (approve, reject), memory questions; human approvals only from `cli` origin |
| `bin/` | 480 | Composition roots | Keep | `gsd-atlas`, `gsd-atlas-mcp` | **Modified:** add a resident host entry and a thin hook forwarder for hosts without HTTP hooks |
| `host-client/` | 69 | Guide transport seam | Not listed in PRD §11 | In-process only | **Modified:** becomes the Guide transport port with in-process, local socket and HTTP adapters |
| `governor/` | 1,251 | Solo runtime | Keep | Job classes `interactive > fresh > indexing > maintenance` | **Modified:** a `hook` (fast lane) class above `interactive` so `tell` meets its budget (ASSUMED need) |
| `diagnostics/` | 1,865 | ADR 15 (kept) | Keep | Consent per data type, scrubbed bundles | Unchanged in shape; gains Guide and Memory data types only through ADR 15's consent model |
| `metrics/` | 1,091 | Metrics (kept, narrowed) | Keep; feeds self-improvement | Closed vocabulary; `TOOL_NAMES` hard-codes the seven tools | **Modified:** vocabulary from the Guide schema; adds verdict, dismissal, shadow-disagreement counters; opt-in usage counts (ADR 15, telemetry-options) |
| `lint/` | test only | Repo hygiene | Not listed | Enforces module boundaries (index-only imports; `child_process` only in `command-runner`; SQLite drivers only in `sqlite`) | **Extended:** boundary rules for each new module. Consequence: the MemPalace stdio client and codegraph's helpers may not spawn processes outside the Command Runner |
| `test-kit/` | 449 | Test support | Not listed | Fake clock, temp git repos | Kept; add recorded fixtures for source and back-end seams |
| `skills/gsd-atlas*` | n/a | Surfaces (skills) | Rewrite around ask-then-follow | Current skill teaches the seven lookup tools | **Rewritten:** process only (when to ask, how to record a decision); facts live in OKF and the store |
| `docs/eval`, `scripts/*gate*`, `scripts/eval`, `scripts/key-oracle`, `docker/cleanroom` | n/a | None | **Retire** | `docker/` holds only the clean-room eval image, not a deployment | **Retired** (scripts and `package.json` gate scripts removed); `docker/` is not a starting point for ADR 39 |

**New in v0.2 (no alpha code):** Guide (ask/tell, verdicts, ledger, grilling, checklist), Rulebook (profile, sources, classes, OKF reader/writer, judge lanes, redirects), SDK Catalog (providers, SDK ids, refresh), Code Map front (routing table, shadow, identity mapping, `touch`), codegraph adapter, Swift refiner and Swift index transport, Memory (MemPalace port), Improver, Coordination, resident host transport, hook adapters, gsd-core capability manifest, Docker Compose and Kubernetes compositions, Mac runner.

**Modified:** host, tenant, source-tree, fact-store, facts, indexer, precise-resolver, command-runner, query (split), mcp-shim, cli, bin, host-client, governor, metrics, lint, skills.

**Kept as is, behind seams:** sqlite, grammar-engine, lang, modules, project-model (reused), diagnostics, test-kit.

---

## Recommended Project Structure

New modules sit beside the alpha ones as `src/<module>/index.ts`, so the existing boundary rules (`lint/boundaries.test.ts`, `eslint.config.js`) apply unchanged.

```
src/
├── guide/              # ask, tell, Verdict types, ledger, grilling, checklist
│   ├── schema.ts       # published intents and event kinds (MCP/CLI/skills generated from it)
│   ├── envelope/       # moved from query/: budget, cursor, fence, cite, ranking
│   └── decide.ts       # pure decide(event, ledger, judged) — internal seam for tests
├── rulebook/           # judge, apply, profile, classes, redirects
│   ├── okf/            # OKF concept reader/writer (frontmatter + Markdown)
│   ├── sources/        # one adapter per source; each declares its derivation class
│   └── checks/         # fact lookup, linters via command-runner, tree-sitter queries
├── sdk-catalog/        # lookup, build; providers/node-ts, providers/apple, providers/snapshot
├── code-map/           # touch, ask, status; routing table; shadow; identity map
│   ├── backends/alpha/ # wraps indexer + fact-store + query answering
│   ├── backends/codegraph/  # the only file set that imports @colbymchenry/codegraph
│   └── refiners/       # typescript (from precise-resolver), swift
├── memory/             # record, recall, link; port/mempalace-mcp.ts, port/fake.ts
├── improver/           # review(since)
├── coordination/       # claim, release
├── host-transport/     # socket + HTTP hook route (solo); HTTP for servers
└── (alpha modules unchanged in place)
```

### Structure Rationale

- **`code-map/backends/codegraph/` is the only importer of codegraph.** Team direction: upstream code is reached only through Atlas's own adapter. A boundary rule in `eslint.config.js` makes that structural, the same way `sqlite/` is the only importer of SQLite drivers today.
- **`rulebook/sources/` declares the derivation class in code, per adapter.** ADR 32 decision 3 says the source, not the rule file, sets the class; putting the class in the adapter's type keeps a rule file from loosening it.
- **`guide/schema.ts` is the single source for surfaces.** ADR 31 decision 11; the alpha already does this for seven tools (`query/tools.ts` shared by CLI and MCP), so the pattern is proven.

---

## Architectural Patterns

### Pattern 1: Verdicts that cannot be built without the rule, the way and the facts

**What:** `redirect` and `escalate` are types whose constructors require the rule reference, the approved way and the facts. **When:** every `tell` result. **Trade-offs:** callers branch on three cases only; a rule with no approved way can only produce advice (ADR 32 decision 4).

```typescript
type Verdict =
  | { kind: 'proceed'; context?: Answer; degraded?: DegradedCode[] }
  | { kind: 'redirect' | 'escalate'; rule: RuleRef; approvedWay: ApprovedWay; facts: CitedFact[] };

// Claude Code HTTP hook adapter: the whole mapping
function toClaudeHook(v: Verdict) {
  if (v.kind === 'proceed') return { hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: render(v.context) } };
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny',
           permissionDecisionReason: renderRedirect(v) } };
}
```

### Pattern 2: Route each question kind to a whole back-end, shadow the other

**What:** a routing table `(questionKind, language) → [primary, ...fallbacks], shadow?`. The shadow runs off the hot path and its disagreements go to Metrics. **When:** the PRD 14.2 item 1 evaluation. **Trade-offs:** no fact mixing across back-ends (ADR 34 decision 3); the cost is running two back-ends on the same worktree during evaluation.

### Pattern 3: Ports for things outside the process, configuration for things that are not yet two

**What:** Memory port, Guide transport, Swift index transport, SDK providers are ports with two adapters now. Team store, lease store, shared ledger, autonomy engine stay as plain code or configuration (ADR 30 decision 5). **Trade-offs:** later server work adds a port when the second adapter appears, not before.

---

## Data Flow

### 2. `guide.ask` and `guide.tell`

#### `ask` (knowledge out; writes nothing durable)

```
agent/person ─► surface (MCP tool per intent | CLI | skill-led call | gsd-core plan:pre step)
   │
   ▼ Guide transport (in-process | local socket | HTTP)
Guide.ask(question{intent, text?, anchors?, budget, cursor}, session)
   ├─ Rulebook.judge(subject, {depth:'fast'})      → findings, guidance, unchecked, profile status
   │     └─ SDK Catalog.lookup(symbol, sdkId)       (rule families read SDK tables in the Fact Store)
   ├─ Code Map.touch(anchors) / Code Map.ask(q)     → dependents, tests, SDK uses, co-change, tier, gaps
   ├─ Memory.recall(q)            [intent history]  → cited records (MemPalace) + links (Fact Store)
   └─ shape: rank, cut to budget, cite, fence untrusted text, `more` cursor, name the tier
   ▼
Answer (envelope of ADR 13) ; Guide sets a disposable "consulted" mark in the session ledger
```

Per intent: `how` = Rulebook guidance + SDK Catalog + Code Map examples; `impact` = Code Map `touch`; `history` = Code Map history + Memory `recall`; `check` / `review` = Rulebook `judge` full lane over a diff; `plan` = grilling (ADR 36), which pulls all four.

#### `tell` (events in; the only path that changes state)

```
Claude Code PreToolUse (HTTP hook, short timeout, onFailure left at "continue")
Codex/Cursor forwarder · git pre-commit · CI · gsd-core gate · GitHub event · person (CLI)
   │
   ▼ Guide.tell(event{kind, target, pendingContent?}, session)
   ├─ Code Map: bring touched paths up to date (bounded wait); pendingContent answered on a throw-away overlay
   ├─ Rulebook.judge(subject, {depth: fast for edits | full for commit/CI/PR})
   ├─ Coordination: does the target fall under another session's lease? (later phase)
   ├─ checklist: on stop/commit/PR, is every request item delivered or removed by a person?
   ├─ decide(event, ledger, judged): proceed | redirect | escalate (twice redirected → escalate)
   └─ enqueue Memory.record(verdict, event)  ── async, never on the hot path
   ▼
Verdict ─► adapter renders: proceed = allow + context; redirect/escalate = deny + rule, way, facts
```

**Where hooks, skills and MCP sit.** MCP and the CLI are request surfaces for `ask`. Skills carry process only (when to call `ask`, how to `tell` a decision); they never carry rules (ADR 23 amendment). Hooks are event surfaces for `tell`. The gsd-core capability uses `steps` at `plan:pre` for grilling (`ask` intent `plan`) and can declare a `gate` at `execute:wave:post` or `ship:pre` that runs `tell(before PR)`; gsd-core decides itself whether that gate is `blocking` (VERIFIED shape from `capabilities/ui` and `capabilities/drift`). Because gsd-core's points are best-effort prose dispatch, the Claude Code hook and git pre-commit remain the enforcement path.

#### Block-and-redirect and fail-open in the process model

| Situation | Solo (ADR 16 host) | Docker Compose / Kubernetes (ADR 39) |
|---|---|---|
| Guide reachable, rule broken, enforceable, fresh facts, approved way | Hook gets 2xx `deny` with reason; agent retries the approved way; a compliant retry passes on its own merits (ledger-free "always") | Same verdict (no modes). Hooks still talk to a **local** Atlas on the developer's machine, because a server cannot see uncommitted edits (ADR 39 consequence); the server serves `ask`, CI and PR events |
| Same session, rule and target redirected twice | `escalate`: still a block, handed to the planner (gsd-core) or a person | Same; needs sticky routing by session until a shared ledger exists |
| Facts stale after the bounded freshness wait, or no approved way | `proceed` with context and reason in `degraded` | Same |
| Profile unconfirmed | Every finding advises only; first session never blocks | Same |
| Host not running / socket refused / timeout | Claude Code treats the HTTP failure as non-blocking: the edit goes ahead (VERIFIED platform default). Command-type forwarders must exit 0 with no output on failure | Same on the client side; the server being down never blocks an edit |
| Backstop | git pre-commit runs `tell(before commit)` with the full lane; if the host is down the pre-commit hook itself starts a one-shot in-process Guide (ASSUMED design: reuses `createInProcessHostClient`) | CI runs `tell(before PR)` against the server or a one-shot container |

Lane timing: `tell` before an edit uses the fast lane (stored facts only, no process start; ADR 32 decision 8). Linter-only rules surface at commit or CI, and the redirect says so.

### Key Data Flows

1. **Profile to enforcement:** `project-model/` and toolchain probes propose a profile → OKF concept in the repo → person confirms through the CLI (`cli` origin) → `Rulebook.apply` commits a revision → `judge` reads the newest committed revision.
2. **SDK facts:** `SDK Catalog.build(profile)` → providers fetch on the developer's machine (`ETag`/`Last-Modified`) → SDK tables keyed by SDK id → Rulebook rule families join them; nothing shipped.
3. **Memory capture:** MemPalace's own hooks capture transcripts; Atlas's `tell` queue records verdicts, decisions and GitHub events into the repo's palace; `link` rows in the Fact Store tie record ids to `SymbolIdentity`, rule ids and OKF Decision ids.

---

## 3. codegraph behind the Code Map's graph back-end seam

### Placement

```
Code Map.ask(q) ─► routing table[(q.kind, lang)] ─► primary back-end ─► identity map ─► refiners ─► answer
                                                 └► shadow back-end (async) ─► diff ─► Metrics
                    alpha back-end:  indexer + fact-store + query answering (today's pipeline)
                    codegraph back-end: CodeGraph.open(worktreeRoot) at the locked version
                    fixture back-end: recorded answers (tests)
```

- **Library, in process, through one adapter.** codegraph exposes a `CodeGraph` class (`init`, `open`, `openSync`, `indexAll`, `indexFiles`, `sync({paths})`, `watch`, `unwatch`, `getCallers`, `getCallees`, `getImpactRadius`, `findUsages`, `getTypeHierarchy`, `getFileDependents`, `findCircularDependencies`, `findDeadCode`, `getRoutingManifest`, `close`; CITED, stored copy of `src/index.ts` 2026-10-13). npm `@colbymchenry/codegraph` latest is 1.6.7 (published 2026-11-30), MIT, no runtime dependencies listed (VERIFIED, npm registry, 2026-12-21).
- **Atlas owns the watcher.** The Indexer's watcher stays the one watcher per worktree (ADR 34 decision 8). The adapter never calls `watch()`; it calls `sync({paths})` with the changed paths the Code Map hands it, and reports its synced snapshot so the watermark compares it with Source Tree's. Set `CODEGRAPH_NO_DAEMON=1` and `CODEGRAPH_TELEMETRY=0` in the adapter's process environment (CITED, README) so codegraph starts no daemon and sends no usage data, in line with the off-by-default rule.
- **Version lock.** The adapter refuses any codegraph version but the locked one and drops out of routing (ADR 34 decision 4). The lock is a property of the Atlas release, not of gsd-core or Warden.
- **Database location (open problem).** codegraph derives its database from the project root (`.codegraph/` inside it; CITED). Options for the evaluation: (a) accept a per-worktree `.codegraph/` and add it to Atlas's ignore rules and to `.git/info/exclude`; (b) open codegraph on a mirror root outside the working tree; (c) ask upstream for a database-path option (feedback upstream is team direction). Whether `sync` works on a database seeded from a sibling worktree is unchecked (ADR 34). These belong in the evaluation phase's plan, not here.
- **Two tree-sitter runtimes in one process.** The alpha loads `web-tree-sitter` 0.27.1; codegraph bundles its own tree-sitter wasm (CITED, PRD section 6.1). Memory and WASM-heap interaction is unchecked (ASSUMED risk); the Governor's memory budget should count both.

### Symbol identity across back-ends (ADR 6 amendment)

Atlas's identity is `{repo, path, qualifiedName, kind, discriminator?}` (VERIFIED, `src/facts/resolution.ts`). Mapping rules:

| Back-end | Native id | Mapping to Atlas identity | Contract test |
|---|---|---|---|
| alpha | Atlas identity itself | none | existing fact-model tests |
| codegraph | node id containing the start line (CITED), unstable across edits | read node's file path, qualified name, kind; `discriminator` from overload position or signature; reverse lookup by `getNodesByQualifiedName` | rename, move-above, overload and same-name-in-two-files cases, re-run after every codegraph version bump |
| Swift refiner | USR from sourcekit-lsp / IndexStoreDB | USR is a refiner key only; refiner rebinds edges at the same span onto Atlas identities (alpha `PreciseResolver` model) | USR stability across Xcode versions (ASSUMED stable within one SDK id) |

Rules that follow: back-end ids never leave the Code Map; Memory links store Atlas identities only; joins across back-ends use identity plus span; a `kind` vocabulary map (codegraph's 23 node kinds to the alpha's kinds) is part of the adapter and of its contract tests.

### Shadow comparison as the PRD 14.2 item 1 evaluation (ADR 34)

1. **Questions:** definitions, references, callers/callees, hierarchy, impact at depth N, affected tests, routes, cycles, dead code, SDK uses, per language (TypeScript first; Swift and Objective-C later).
2. **Running it:** for a question kind under evaluation, the primary answers the caller; the shadow runs after the answer is returned (Governor `maintenance` class), on the same worktree snapshot. Disagreements are recorded as closed-vocabulary counters (Metrics has no free text, VERIFIED) plus, with consent under ADR 15, a sample for a person to judge.
3. **Comparison unit:** answers normalised to Atlas identity plus span; differences classed as missing, extra, different target, different tier.
4. **What "better" means:** judged by people and the PRD section 12 measures (rules followed, wrong-platform API use reaching a commit, work that does not complete), never by the retired registered evaluation or its gates. The evaluation design is the Open GSD team's to agree (PRD 13).
5. **Outcome path:** changing the routing table is configuration; if one back-end wins every kind, the deletion test is run again and the seam may be removed (ADR 30, ADR 34). Coincert runs stay on the private machine; only the outcome is reported.

---

## 4. Linked projects (PRD 14.2 item 2) — research only, no decision

What exists today (VERIFIED): no code dependency between gsd-atlas and gsd-core in either direction (no import of the other's package; they meet at published interfaces only). ADR 16 decision 11 designed cross-repo queries "only within a workspace declared in user config ... by fan-out across stores (never `ATTACH`)", but nothing in `src/` implements a workspace. gsd-core's MemPalace capability already has `cross_project_tunnels` between wings (off by default).

| Option | What it would give | What it needs architecturally | Cost and risk |
|---|---|---|---|
| **Search only** | One question answered across both repos' code and memory ("where did we decide X, in either repo") | A workspace declaration in **user-level** config (ADR 3: never from a repo); Guide fans out `ask` to each repo's Code Map and Memory and merges by rank; MemPalace: query two palaces (two ports) or use tunnels | Smallest. No new store; per-repo isolation intact. Latency and budget split across repos |
| **Shared decisions** | A decision recorded in one repo is visible, cited, in the other | OKF Decision concepts read from the other repo as an **authored** source in the Rulebook (an "other bundle" source adapter already fits ADR 32's source seam); Memory `link` rows whose target names the other repo's decision id | Medium. Needs a stable decision id across repos and a rule for which repo's approval counts. Must follow the other repo's current revision with a revision stamp in answers, never a fixed version of the other project |
| **Shared rules** | One business or team bundle enforced in both | Same source adapter; precedence "stricter wins, a repo never weakens a business rule" already in ADR 32 decision 9 | Medium. Largely covered by ADR 32's "business's shared bundle"; linking two repos is a special case of it |
| **Cross-repo blast radius** | "Changing this in gsd-core affects that in gsd-atlas" | Edges that cross repos. Because the repos share no code, symbol-level edges would be near empty; the real edges are published interfaces (MCP tool schemas, OKF concept types, hook and capability contracts). It would need a new fact kind for published-interface nodes in each repo and a join on interface id; `SymbolIdentity.repo` already distinguishes repos | Largest, and lowest yield for this pair today (ASSUMED: yield would be higher for repos linked by a package dependency) |

Research note for the team: the first three need no change to the per-repo store or the one-palace-per-repo decision; the fourth needs a new fact kind. An evaluation could start with search only, measured by the PRD's "memory questions answered with a cited source", and see whether people ask cross-repo questions at all.

---

## 5. Server store for teams (PRD 14.2 item 3) — research only, no decision

**What a team deployment stores, by owner:**

| Data | Owner | Store today |
|---|---|---|
| Code facts (alpha back-end) | Fact Store | SQLite per repo, under the git common dir, WAL (VERIFIED) |
| codegraph index | codegraph | Its own SQLite per project root (CITED) — not affected by Atlas's choice |
| SDK tables, rule families, memory links | Fact Store (new tables) | Planned in the same SQLite |
| Memory records, timeline, search | MemPalace | ChromaDB by default; `MEMPALACE_BACKEND` also offers pgvector, Qdrant, Milvus (CITED, MemPalace README stored copy 2026-12-18) |
| Leases, session ledger | Coordination, Guide | Fact Store (one machine); hypothetical seams for replicas |

### Option A: SQLite per repository in Docker Compose and Kubernetes

- **What changes behind the Fact Store seam:** nothing in the interface. The store directory is set by the existing user-level `store.dir` override (VERIFIED, `location.ts`).
- **Hard constraint:** "All processes using a database must be on the same host computer; WAL does not work over a network filesystem" (VERIFIED, sqlite.org/wal.html, 2026-12-21). The alpha already detects network mounts and moves the store to the cache directory (`CacheReason 'network_mount'`, VERIFIED), so an Azure Files (SMB/NFS) volume would be silently bypassed. A Kubernetes design needs block storage (ReadWriteOnce, for example Azure Disk) mounted by one pod per repository: a StatefulSet or a repo-sharded deployment, with Guide replicas routed by repository and session.
- **Fit:** matches the single writer lease, the per-tenant isolation of ADR 16 and one-palace-per-repo. Scaling unit is the repository.
- **Weak spots:** leases and the session ledger stay pod-local, so Coordination across replicas and cross-replica `escalate` counting need sticky routing; backup is file-level per volume.

### Option B: a server database (for example PostgreSQL)

- **What changes behind the Fact Store seam:** a second implementation of the `FactStore` interface. It cannot be a third SQL driver: the `Db` seam is synchronous and SQLite-specific (VERIFIED), while `Reader` is async, so the async fact-level interface is the right seam. About 8,900 lines of `fact-store/` encode SQLite schema, overlays, compaction and lease semantics (VERIFIED size); each would need a server equivalent (overlays as rows, the writer lease as an advisory lock, compaction replaced by the database's own maintenance — ASSUMED mapping).
- **Fit:** shared leases and the shared session ledger (both hypothetical seams in ADR 30) become natural; Guide replicas need no stickiness; MemPalace could use the same server through its pgvector backend (CITED option, untested here).
- **Weak spots:** codegraph keeps its own SQLite regardless, so the graph side still needs per-repo volumes if codegraph serves any question; solo and server stores diverge, doubling Fact Store tests (the existing conformance suite `fact-store/contract.ts` already runs per driver and could run per implementation).

### Option C (hybrid, for comparison)

Per-repo SQLite for code facts and SDK tables; a small server database only for the cross-replica state (leases, session ledger). This is what ADR 30's hypothetical seams point at: it adds the lease-store and ledger ports without touching the Fact Store.

**Evaluation criteria the team could use** (not decided): does a team deployment need more than one Guide replica per repository; how many repositories per cluster; whether Coordination across machines is in use; operating cost of volumes vs a managed database on AKS.

---

## 6. Suggested build order for v0.2 (phases from 4)

Principles: each phase is a vertical slice an agent can use end to end; TypeScript on gsd-core first, the Apple set after the stack is proven; nothing pins Atlas to gsd-core (they meet at MCP, OKF, hook and capability contracts). Progress is judged by the PRD section 12 measures, never by dates or durations.

| Phase | Slice an agent can use | Builds | Depends on | Research flag |
|---|---|---|---|---|
| **4. Guide and the resident solo host** | On gsd-core an agent calls Guide intents (`impact`, `how` from the map) over MCP; a Claude Code PreToolUse HTTP hook calls `tell` and gets `proceed` with context; killing the host leaves edits unblocked | Resident host (socket, token file, lock election, HTTP hook route; ADR 16 subset), Guide transport port, `guide/` with `ask`/`tell` and Verdict types, schema-generated MCP tools and CLI, envelope code moved from `query/`, hook adapters (Claude Code HTTP, command forwarder), retire eval scripts and gate scripts | alpha only | Medium: hook latency budget on a resident Node process; stdio MCP clients still need a thin shim to the host |
| **5. Rulebook, profile and Node/TypeScript SDK facts: first block-and-redirect** | Agent on gsd-core is redirected when it uses a Node API above the profile's `engines` floor or one marked experimental, with the rule, the approved way and cited facts; pre-commit runs the full lane | `rulebook/` (OKF reader/writer, profile proposal via `project-model/`, person confirmation in CLI, classes, fast and full lanes), `sdk-catalog/` Node/TS provider (`lib.*.d.ts`, `@types`, nodejs.org `all.json`), git pre-commit and CI `tell`, typescript-eslint as a check runner | 4 | Medium: OKF v0.3 concept shapes for rule families and the profile |
| **6. Code Map front, codegraph adapter and history** | `touch` answers blast radius, affected tests and co-change for gsd-core; `history` answers "when did this change"; shadow comparison of codegraph vs alpha runs continuously | `code-map/` routing table and shadow, identity map and contract tests, codegraph adapter at a locked version (telemetry and daemon off), Code Map-owned freshness, Command Runner amendment for `git log`/`diff-tree`, refiner seam over the TypeScript tier | 4 (5 for SDK-use reporting into the Rulebook) | **High:** codegraph database location per worktree, `sync` on seeded copies, two tree-sitter runtimes, identity stability |
| **7. Memory beside MemPalace** | "When was this decided?" answered with a cited source, from a symbol to the decision and the activity; verdicts and decisions recorded; a person promotes a decision to an OKF Decision | `memory/` port over MemPalace MCP (child started by the Command Runner), one palace per repo, link tables, `tell` queue, GitHub event intake, decision promotion through `Rulebook.apply` | 4, 6 (identities for links) | **High:** MemPalace's tool surface churn, Python runtime install, coexistence with gsd-core's MemPalace capability (wing vs palace per repo) |
| **8. Grilling and completeness through gsd-core** | gsd-core's planner gets numbered questions with recommended answers at `plan:pre`; the request becomes a checklist; stop/commit/PR redirect while an item is undelivered | Grilling state inside the Guide, `plan` intent, `answer` event, checklist checks, research of unanswered points via Code Map and Memory, an Atlas capability manifest for gsd-core (steps and optional gate) | 5, 6, 7 | Medium: capability contract details on the gsd-core side |
| **9. Apple SDK set** | On the private Apple app an agent is redirected for an API above the deployment target or missing a privacy reason; HIG guidance served cited, enforced only after sign-off | SDK Catalog Apple provider (installed SDK, docs JSON with ETag, Xcode MCP), HIG and App Store guideline sources (prose class, sign-off flow), SwiftLint/swift-format check runners, codegraph Swift parser tier routed, Swift refiner and Swift index transport (local), validation results kept off the public repo | 5, 6 | **High:** undocumented Apple JSON, Xcode MCP availability, USR mapping, Apple site terms (store facts, ids and links; quote briefly) |
| **10. Improver, autonomy levels and usage counts** | Atlas proposes a hook for a rule agents keep breaking, a review of a rule people keep dismissing, a refresh for a changed source; a person approves by default; opt-in usage counts off by default | `improver/`, Metrics vocabulary for verdicts, dismissals and shadow disagreements, autonomy as configuration, reversible self-applied changes recorded in Memory, ADR 15 usage counts | 5, 7 | Low |
| **11. Coordination** | Two agents in one repo: the second gets a redirect naming the other's intent when it edits what the first's lease covers | `coordination/` claim/release on `touch` and Memory's event log, lease expiry, conflicts through `tell` | 6, 7 | Medium: depends on how complete dependents are, which phase 6's evaluation measures |
| **12. Deployments and the team-store evaluation** | A team runs Atlas from the Docker Compose or Kubernetes reference; CI and PR events reach the server; Apple facts come from a Mac runner snapshot | Guide HTTP transport, MemPalace container, Mac runner adapters (SDK snapshot, Swift index at a commit), reference Compose and Kubernetes files; PRD 14.2 items 2 and 3 evaluated here with the evidence of phases 6 to 11 | 4 to 11 | **High:** the team-store question (section 5) and multi-replica session state |

**Ordering rationale.** The host comes first because every hook depends on a resident process (finding 1). Rules come before the graph swap because block-and-redirect is the core value and the alpha map is already good enough to answer `impact` on gsd-core. The Code Map front comes before Memory because Memory links must point at stable Atlas identities. Grilling needs the Rulebook, the map and Memory for its research step. Apple follows the full TypeScript stack, as the team asked ("the Apple is a heavier lift than typescript"). Code review and the style fingerprint are not phases: review is the `check`/`review` intent over a diff (available from phase 5), and the fingerprint is a prose-class Rulebook source that can join any phase after 5 in the team's order (coordination, then review, then fingerprint).

---

## Scaling Considerations

| Scale | Architecture Adjustments |
|-------|--------------------------|
| One developer, a few repos | Solo host; tenants per repo; SQLite per repo; MemPalace local; codegraph database per worktree |
| A team, tens of repos | Docker Compose or Kubernetes; Guide over HTTP for `ask`, CI and PRs; local hosts still answer edit-time hooks; per-repo volumes or a server store (section 5) |
| Many concurrent agents in one repo | Coordination leases; shared session ledger needed once Guide replicas exceed one per repo |

### Scaling Priorities

1. **First bottleneck:** `tell` latency on the edit path, since the Guide must bring touched paths up to date before judging. Keep the fast lane to stored facts, cap the freshness wait, answer `proceed` with `degraded` when it runs out.
2. **Second bottleneck:** codegraph's per-worktree databases (disk and indexing time multiply by worktree count), measured in phase 6.

---

## Anti-Patterns

### Anti-Pattern 1: Feeding codegraph's facts into the Atlas store

**What people do:** import codegraph nodes and edges into the Fact Store to get one store.
**Why it's wrong:** it re-implements codegraph's resolver and queries over a schema it changes often; that is a fork without the name (ADR 34 decision 3).
**Do this instead:** route whole question kinds to a back-end; join only on Atlas identity and span.

### Anti-Pattern 2: Enforcing through planner steps or skills

**What people do:** rely on a gsd-core `plan:pre` step or a skill telling the agent to follow rules.
**Why it's wrong:** gsd-core's loop points are best-effort prose dispatch; skills are advice the agent can skip.
**Do this instead:** the hooks and git pre-commit call `tell`; planner steps and skills only route agents to `ask`.

### Anti-Pattern 3: A hook that fails closed

**What people do:** set `onFailure: "block"` or a long timeout to make sure a rule is never skipped.
**Why it's wrong:** an Atlas outage would stop every edit; the team chose fail open with pre-commit and CI as the backstop.
**Do this instead:** default `onFailure`, short timeout, backstop at commit and CI.

### Anti-Pattern 4: Storing back-end ids in Memory links

**What people do:** link a decision to a codegraph node id.
**Why it's wrong:** the id contains a start line and moves on unrelated edits; links break quietly.
**Do this instead:** link to Atlas `SymbolIdentity`; map ids at the Code Map boundary.

### Anti-Pattern 5: A per-agent MCP process composing its own Host

**What people do:** keep today's per-process in-process Host for every agent.
**Why it's wrong:** ADR 16's own evidence: one process per agent costs tens of MB each and hundreds with a TypeScript program; hooks need one resident address.
**Do this instead:** stdio MCP shims forward to the resident host; in-process remains for tests and the pre-commit fallback.

---

## Integration Points

### External Services

| Service | Integration Pattern | Notes |
|---------|---------------------|-------|
| codegraph 1.6.7 (MIT) | In-process library behind `code-map/backends/codegraph/`, version locked between Atlas releases, updated out of sequence only for a needed fix | Telemetry off (`CODEGRAPH_TELEMETRY=0`), daemon off (`CODEGRAPH_NO_DAEMON=1`); database under the project root; unstable node ids |
| MemPalace 3.12.0 (MIT, Python >= 3.10) | Beside Atlas over MCP, stdio child started through the Command Runner in solo use; its own container in server deployments | Upstream MCP transport documented as stdio; HTTP needs a separate server guide or a wrapper (CITED: README; Red Hat Developer, 2026-06-19, which wrapped it in FastAPI/WebSocket at `replicas: 1` because ChromaDB is local) |
| Claude Code hooks | HTTP hook to the resident host; command forwarder elsewhere | Fail open by default; `deny` plus reason blocks; `additionalContext` capped at 10,000 characters |
| gsd-core | Capability manifest (steps at `plan:pre`, optional gate), MCP | Never pinned; gsd-core's own capability carries its own engine floor for gsd-core's contract, which is gsd-core's concern, not a pin of Atlas |
| Xcode / `xcrun mcpbridge` | Called by the Apple SDK provider and the Swift tier on a Mac | Mac runner for servers |
| developer.apple.com JSON, nodejs.org `all.json` | SDK providers, fetched on the developer's machine, `ETag`/`Last-Modified` | Never shipped; facts, ids and links stored; brief quotes |

### Internal Boundaries

| Boundary | Communication | Notes |
|----------|---------------|-------|
| Surfaces ↔ Guide | Guide transport port (in-process, socket, HTTP) | One schema generates MCP, CLI and skill routing |
| Guide ↔ Rulebook / SDK Catalog / Code Map / Memory | Direct calls inside the host | Guide never writes Memory on the hot path (queue) |
| Rulebook ↔ SDK Catalog | `lookup` plus rule families over SDK tables | Exact-fact class |
| Code Map ↔ back-ends | Back-end seam per question kind | Identity mapped at the boundary |
| Memory ↔ MemPalace | Memory port over MCP | Tool names hidden; churn changes one adapter |
| Everything ↔ processes | Command Runner only | Enforced by lint boundary rules |
| Everything ↔ SQLite | Fact Store, then `sqlite/` | Server store, if chosen, replaces the Fact Store implementation, not the driver |

---

## Sources

All checked 2026-12-21 unless a stored-copy date is given.

- gsd-atlas at `9802f05` on branch `gsd/milestone-v0.2-plan` (VERIFIED): `src/bin/gsd-atlas-mcp.ts`, `src/host-client/*.ts`, `src/host/types.ts`, `src/tenant/types.ts`, `src/tenant/flight.ts`, `src/query/tools.ts`, `src/query/types.ts`, `src/query/adr.ts`, `src/fact-store/types.ts`, `src/fact-store/location.ts`, `src/fact-store/schema.ts`, `src/sqlite/driver.ts`, `src/sqlite/open.ts`, `src/facts/resolution.ts`, `src/facts/degraded.ts`, `src/command-runner/decide.ts`, `src/command-runner/git-spec.ts`, `src/governor/types.ts`, `src/metrics/types.ts`, `src/project-model/index.ts`, `src/lint/boundaries.test.ts`, `eslint.config.js`, `package.json`, `skills/gsd-atlas/SKILL.md`; line counts by directory.
- gsd-atlas docs (Proposed): `docs/PRD.md`; `docs/adr/README.md`, 30 to 39, and the 2026-12-21 amendments of 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 16, 22, 23; `.planning/PROJECT.md`; `.planning/milestones/v0.1-ROADMAP.md`; `.planning/MILESTONES.md`; module map `/mnt/project-files/gsd-atlas/module-map.md`.
- gsd-core clone (VERIFIED): `capabilities/mempalace/capability.json`, `capabilities/graphify/capability.json`, gates in `capabilities/{ui,drift,security,tdd,gap-analysis,ai-integration,broken-windows}/capability.json`, `gsd-core/references/loop-hook-dispatch.md`, `hooks/`.
- codegraph: npm registry `@colbymchenry/codegraph` (latest 1.6.7, 2026-11-30, MIT; VERIFIED 2026-12-21); README (CITED, stored copy 2026-12-17); `src/index.ts` (CITED, stored copy 2026-10-13) — https://github.com/colbymchenry/codegraph
- MemPalace: PyPI `mempalace` 3.12.0, requires Python >= 3.10 (VERIFIED 2026-12-21); README (CITED, stored copy 2026-12-18) — https://github.com/mempalace/mempalace ; Red Hat Developer, "Deploy MemPalace MCP server on Red Hat OpenShift AI", 2026-06-19 (CITED, stored copy 2026-10-17) — https://developers.redhat.com/articles/2026/06/19/deploy-mempalace-mcp-server-red-hat-openshift-ai
- Claude Code hooks reference (VERIFIED) — https://code.claude.com/docs/en/hooks
- SQLite write-ahead logging (VERIFIED) — https://www.sqlite.org/wal.html

---
*Architecture research for: gsd-atlas milestone v0.2 "Guide, Map and Memory"*
*Researched: 2026-12-21*
