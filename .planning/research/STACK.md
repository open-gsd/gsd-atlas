# Stack Research

**Domain:** Stack additions for gsd-atlas milestone v0.2 "Guide, Map and Memory" (SDK and rules manager, code graph through codegraph, memory beside MemPalace), on top of the v0.1 alpha stack
**Researched:** 2026-12-21
**Confidence:** HIGH for package versions, codegraph's packaging and API, MemPalace 3.12.0's tools and flags, Apple and Node JSON shapes (all read from the registry, the published artifacts or the live endpoint today). MEDIUM for the Swift precise tier and Xcode MCP (Apple-side behaviour read from upstream docs and third-party references; nothing run on a Mac in this pass). LOW where marked ASSUMED.

**Scope.** The v0.1 stack in `.planning/milestones/v0.1-research/STACK.md` is validated and not re-researched: Node `>=24.16`, `node:sqlite` with `better-sqlite3` kept working, `web-tree-sitter`, the MCP TypeScript SDK v2, the TypeScript 6 precise resolver, the Command Runner. This file covers only what v0.2 adds or changes. Everything here is a proposal for the Open GSD team; the PRD and every ADR remain Proposed.

**Evidence tags.** VERIFIED = read today from the primary source (registry metadata, the published package contents, the live endpoint, the upstream repository file). CITED = read from upstream documentation or a secondary source, not exercised. ASSUMED = reasoning or memory, needs checking in the phase that uses it.

**Method note.** The gsd-tools seams (`research-plan`, `research-store put`, `classify-confidence`) are not available in this environment and were skipped; confidence tags were assigned by hand with the rule above. No package was installed. codegraph 1.6.7 (main package and the linux-x64 bundle) and the MemPalace 3.12.0 wheel were downloaded into scratch folders and read as files.

## Findings that change plans (read first)

| # | Finding | Evidence | Impact on v0.2 |
|---|---------|----------|----------------|
| 1 | **codegraph's library refuses to be a plain in-process dependency on Node 26.** The 1.6.7 library declares `engines: node >=20.0.0 <25.0.0`; its CLI exits on Node `>=25` with a banner about a V8 WASM "Zone" out-of-memory crash while compiling tree-sitter grammars, and the changelog says "Node 25+ remains blocked". Large indexing also wants the `--liftoff-only` V8 flag, which the CLI adds by re-launching itself. Atlas's CI runs Node 24.16.0 and 26. | VERIFIED: `lib/package.json`, `dist/bin/codegraph.js` lines 88-100, `dist/extraction/wasm-runtime-flags.js`, CHANGELOG | The codegraph adapter should host codegraph **out of process**, in a child started through the Command Runner, on the Node 24 runtime that codegraph's platform bundle ships (`v24.22.1` in the linux-x64 1.6.7 bundle) with `--liftoff-only`. Atlas itself stays on Node 24/26. Calling `CodeGraph` in Atlas's own process is only safe on Node 24 and is not the default. |
| 2 | **codegraph ships as a thin shim plus a ~310 MB per-platform bundle** (`@colbymchenry/codegraph-<os>-<arch>`, darwin/linux/win32 x64+arm64, **no linux-musl build**). The bundle carries its own Node binary, `web-tree-sitter` 0.25.10, `tree-sitter-wasms` 0.1.13, a native Rust parse kernel (`codegraph-kernel.node`) and CJS `lib/dist`. `require('@colbymchenry/codegraph')` re-exports `<bundle>/lib/dist/index.js`. | VERIFIED: `npm-sdk.js`, platform package metadata (unpackedSize 310,255,668 bytes), bundle listing | No version conflict with Atlas's `web-tree-sitter` 0.27 or its own grammars: codegraph's copies live in its bundle and its process. Container images must be glibc (Debian), never Alpine. Install size goes up by roughly 300 MB per platform when codegraph is enabled, so make it an optional dependency of Atlas with a clear diagnostic when missing. |
| 3 | **codegraph always writes its database inside the project root** (`.codegraph/`, or a single-segment `CODEGRAPH_DIR` override that must stay in the root). It cannot be pointed at Atlas's cache folder. | VERIFIED: `dist/directory.d.ts` | Each worktree gets its own `.codegraph*` folder inside the worktree. Atlas must keep it out of git without editing tracked files (write the pattern to `.git/info/exclude`, which is local) and must count this as the per-worktree cost ADR 34 already flags. |
| 4 | **Using codegraph as a library sends no usage telemetry; its CLI, MCP server and installer do.** `lib/dist/index.js` never touches the telemetry module; `bin`, `mcp/*` and `installer` do. Precedence is `DO_NOT_TRACK=1` > `CODEGRAPH_TELEMETRY=0/1` > dev build > stored config > default on. The daily update check is off with `CODEGRAPH_NO_UPDATE_CHECK=1` or `DO_NOT_TRACK`. | VERIFIED: grep of the bundle, `telemetry/index.js` lines 235-262, `upgrade/update-check.js` | Belt and braces: the adapter calls the library only, and still starts its child with `CODEGRAPH_TELEMETRY=0`, plus `CODEGRAPH_NO_UPDATE_CHECK=1` unless the user opted in to Atlas's usage counts (ADR 15, telemetry decisions of 2026-12-21). `gsd-atlas status` reports both. |
| 5 | **MemPalace 3.12.0 (released 2026-11-12) is still the current release**; 3.13.0 is not on PyPI. It exposes exactly 47 MCP tools, an HTTP transport with bearer token, a `--palace` flag, a `--read-only` surface, and a published image `ghcr.io/mempalace/mempalace:3.12.0`. It speaks MCP protocol `2025-11-25` and older (the `initialize` era), not `2026-07-28`. | VERIFIED: PyPI JSON, the 3.12.0 wheel, GHCR tag list | Atlas needs an MCP **client** at runtime (`@modelcontextprotocol/client` 2.6.0) using the default legacy `initialize` negotiation for MemPalace. One palace per repository maps to one MemPalace server process (or container) per repository, each with its own `--palace` path or server-backend namespace. |
| 6 | **The MCP TypeScript SDK moved from 2.3.1 to 2.6.0** (2.5.0 on 2026-12-08, 2.6.0 on 2026-12-17). 2.5 adds `@opentelemetry/api` as a dependency, experimental `extensions`, and inserts a text block when a tool returns `structuredContent` without `content`. 2.6 adds experimental Events, Tasks and Skills-as-extensions (2026-07-28 only), makes `createMcpHandler` require the `Mcp-Name` header on 2026-07-28, and returns `-32602` for invalid params. | VERIFIED: npm registry; CITED: GitHub release notes | Take 2.6.0 for `server`, `client` and `node` together at the next Atlas release, with Atlas's MCP contract tests re-run. Do not build ask/tell on the experimental Tasks or Events: `ask` and `tell` are two ordinary tools. |
| 7 | **TypeScript 7.1.2 is `latest` (2026-12-17) and now exports a public API** (`typescript/sync`, `typescript/async`, `typescript/ast`, ...). Its `lib.*.d.ts` files are **not in the `typescript` package**; they ship in the platform package `@typescript/typescript-<os>-<arch>/lib/`. typescript-eslint 8.77.0 still requires `typescript >=4.8.4 <6.1.0`. | VERIFIED: registry metadata, both tarball listings | The SDK Catalog's TypeScript provider must find lib files in either layout (TS 6: `typescript/lib/`; TS 7: the platform package's `lib/`). The repo's own compiler stays at 6.0.3 for lint. The v0.1 7.x adapter probe order still holds, with `typescript/sync` now the 7.1 path. |
| 8 | **Apple's documentation JSON carries the fields the SDK Catalog needs, with cheap revalidation.** Symbol pages give `metadata.externalID` (the Swift USR, e.g. `s:7SwiftUI4ListV`), `metadata.platforms[]` with `introducedAt`, `deprecatedAt` and a `message`, plus `deprecationSummary`; HIG pages give `customMetadata.alert-date`/`alert-text` and a "Change log" table; responses carry `ETag`, `Last-Modified` and `Cache-Control: max-age=300`. `schemaVersion` is 0.3.0. | VERIFIED: live `swiftui/list.json`, `swiftui/navigationview.json`, `design/human-interface-guidelines/sheets.json`, headers | Store USR, availability and links only (Apple terms, never ship a corpus). The USR in `externalID` is the same key sourcekit-lsp and symbol graphs use, so the SDK Catalog, the Swift precise tier and Code Map `sdkUses` can join on it. |
| 9 | **Node 26 is the active LTS (26.15.1, 2026-12-17); Node 24 is in maintenance (24.24.0).** `nodejs.org/api/all.json` (about 9.3 MB, `ETag`/`Last-Modified`) has module `stability` (e.g. `sqlite` 1.2 "Release candidate") and per-API `meta.added`/`deprecated`/`removed`/`changes`. A per-version copy exists at `nodejs.org/dist/vX.Y.Z/docs/api/all.json`. | VERIFIED: live fetch of both URLs, `dist/index.json` | The Node provider fetches the `all.json` for the version the environment profile names, not the latest one. |
| 10 | **Hooks can block and redirect in all three agents, with near-identical shapes.** Claude Code `PreToolUse` takes `hookSpecificOutput.permissionDecision: "deny"` + `permissionDecisionReason` (shown to the model) or exit 2; it also offers `http` and `mcp_tool` hook types. Codex accepts the same `permissionDecision: "deny"` shape (or legacy `decision: "block"`), covers shell, `apply_patch` (matched as `Edit`/`Write`) and MCP tools, and rejects `"ask"`. Cursor's hook file (`.cursor/hooks.json`) uses `permission: "deny"` with `user_message`/`agent_message`; its docs now redirect to docs.grok.com under the Grok Build name. | CITED: code.claude.com/docs/en/hooks, learn.chatgpt.com/docs/hooks.md, docs.grok.com hooks page | One Atlas hook binary with three small output adapters. A Claude Code `mcp_tool` hook could call Atlas's MCP tool directly, but the command hook stays the default so the fail-open rule (ADR 31) is under Atlas's control. |

## Recommended Stack

### Core Technologies (new or changed in v0.2)

| Technology | Version | Purpose | Why Recommended |
|------------|---------|---------|-----------------|
| `@colbymchenry/codegraph` | **1.6.7**, locked between Atlas releases (team direction, answer 2) | Graph back-end behind the Code Map's back-end seam (ADR 34): definitions, references, callers/callees, impact radius, file dependents, cycles, dead-code candidates, routes | MIT (VERIFIED: LICENSE). About 37 languages including Swift ("Full support", measured 95.3% cross-file coverage on Alamofire) and Objective-C ("Partial", 91.6% on SDWebImage), with Swift↔ObjC `@objc` bridging (CITED: README). Native Rust parse kernel for 20 languages. Reached only through Atlas's adapter, which refuses any other version. |
| codegraph host process (Atlas code) | n/a | Runs `CodeGraph` in a child process on codegraph's bundled Node 24 with `--liftoff-only`, one per worktree, JSON-RPC over stdio | Avoids Finding 1 on Node 26, keeps codegraph's ~300 MB of WASM, grammars and native kernel out of Atlas's heap, and makes a crash a back-end failure that the Code Map reports as a gap (ADR 34 decision 12). Started through the Command Runner (see Integration). |
| `@modelcontextprotocol/server` + `@modelcontextprotocol/node` | **2.6.0** / **2.1.3** (v0.1 shipped 2.3.1) | Atlas's MCP surface: `ask`/`tell` and the generated per-intent tools | Same SDK line as v0.1; see Finding 6 for the changes to re-test. Apache-2.0 (VERIFIED). |
| `@modelcontextprotocol/client` | **2.6.0**, runtime dependency (was dev-only in v0.1) | Memory port's MemPalace adapter; Xcode MCP (`xcrun mcpbridge`) adapter in the SDK Catalog and the Swift tier | Default `versionNegotiation` is the legacy `initialize` handshake, which is what MemPalace 3.12.0 (protocol 2025-11-25) and Xcode's bridge need; `mode: 'auto'` probes `server/discover` and falls back (CITED: Context7 `/modelcontextprotocol/typescript-sdk`, `docs/protocol-versions.md`). |
| MemPalace | **3.12.0** (PyPI `mempalace`, MIT; image `ghcr.io/mempalace/mempalace:3.12.0`) | Memory beside Atlas (ADR 35): event log, fact timeline with `valid_from`/`valid_to`, verbatim drawers, hybrid search, capture hooks | Team direction: "run it beside for now". Python `>=3.10`, `chromadb >=1.5.4,<2` (1.5.9 today), ONNX Runtime, `huggingface_hub`, `tokenizers`, `numpy` (VERIFIED: wheel METADATA). Installed by the user as a tool (`uv tool install mempalace==3.12.0` or `pipx`), or run from the image. Never bundled into Atlas's npm package. |
| sourcekit-lsp | the one in the user's installed Xcode (`xcrun sourcekit-lsp`) | Precise Swift refiner (ADR 34 decision 6) | Ships with Xcode and the Swift toolchains (CITED: upstream README). Background indexing is on by default from Swift 6.1 (CITED: `Documentation/Enable Experimental Background Indexing.md`). Gives USR-keyed requests `sourcekit/workspace/references`, `sourcekit/workspace/symbolsForUSRs`, call and type hierarchy, and `sourcekit/workspace/synchronize` to wait for indexing (CITED: `Contributor Documentation/LSP Extensions.md`; the `sourcekit/*` ones are marked experimental and are feature-detected from the server's experimental capabilities). |
| `vscode-jsonrpc` + `vscode-languageserver-protocol` | **10.0.2** / **3.18.7** (MIT) | Atlas's LSP client to sourcekit-lsp over stdio | The reference LSP framing and types; small, no install scripts. TypeScript 7 vendors the same `vscode-jsonrpc`, so it is a known quantity. |
| OKF reader (Atlas code) on `yaml` | `yaml` **2.9.1** (ISC) | Read and write OKF v0.3 concepts: environment profile, rules, rule families, decisions, glossary | OKF is the documentation engine (PRD 3.2). The format is Markdown plus YAML frontmatter with a short conformance section (SPEC §11), so a small Atlas module over `yaml` and the existing `zod` schemas is less code than adopting a young third-party library, and keeps the conformance rules where Atlas's tests can see them. |

### Supporting Libraries

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| `@typescript-eslint/eslint-plugin` (read only) | **8.77.0** | Rule catalogue for TypeScript check rules: each rule's `meta.type`, `meta.docs.description`, `meta.docs.recommended`, `meta.docs.requiresTypeChecking`, `meta.fixable`, `meta.deprecated` (VERIFIED: `dist/rules/no-floating-promises.js`; 283 rule files) | Read from the **project's own** installed copy when present; the linter itself runs through the Command Runner. Atlas keeps its own copy as a dev dependency only. |
| `typescript` (project's installed copy) | 6.0.x classic or 7.1.x native | `lib.*.d.ts` for the TypeScript SDK facts; `@types/*` declarations and their `package.json` `version` | Probe the project's compiler first (A54 from v0.1); fall back to Atlas's bundled 6.0.3. Find lib files in both layouts (Finding 7). |
| `pg` | **8.23.1** (MIT) | Only if the PRD 14.2 team-store evaluation tries a server database | Evaluation spike only. Do not add to the runtime dependencies until the team has decided. |
| `semver` | **7.8.6** | Comparing SDK ids, availability versions, codegraph's locked version | Already in the v0.1 plan; bump patch. |
| `@okfit/core` | 0.21.0 (MIT, Node `>=24.11`, first published 2026-09-04) | Optional dev-only cross-check of Atlas's OKF reader against an independent OKF v0.3 implementation | Only as a test oracle; not a runtime dependency (young, single maintainer, fast-moving 0.x). The spec's own Python `skills/okf-generate/scripts/validate.py` is the other reference. |

### External tools Atlas drives (never bundled, run through the Command Runner)

| Tool | Where it comes from | Purpose | Notes |
|------|--------------------|---------|-------|
| `xcrun --show-sdk-path`, `SDKSettings.json` | Installed Xcode | SDK ids: version, build, supported targets and deployment-target ranges per platform | Exact facts (ADR 33 decision 4). CITED. |
| `xcrun swift-symbolgraph-extract` | Installed Xcode | Symbol graphs (JSON, SymbolKit format) with availability per platform for Swift modules in an SDK, keyed by USR | Run per module and target triple (`-module-name`, `-target`, `-sdk`, `-minimum-access-level public`, `-output-dir`). CITED; exact flags to confirm on a Mac. Objective-C headers need `clang -extract-api` for the same format (CITED). |
| `.swiftinterface` files | Installed SDKs | Fallback source for declarations and `@available` attributes | Read as text; no extra library. |
| `xcrun mcpbridge` (Xcode MCP) | Xcode 26.3+ | `DocumentationSearch`, `BuildProject`, `GetBuildLog`, `XcodeListNavigatorIssues`, `RunSomeTests`, `RenderPreview`, `GetTargetBuildSettings`, and others | Needs "Allow External Agents to Use Xcode Tools" turned on in Xcode's Intelligence settings and the project open (VERIFIED: Apple's `giving-external-agents-access-to-xcode.json`). A third-party reference lists 51 tools on the headless service and 58 attached to a window, with `workspaceIdentifier`/`tabIdentifier` arguments that differ by surface (CITED: Axiom xcode-mcp-ref). Atlas must read `tools/list` live and treat every tool as optional. |
| `xcodebuild` | Installed Xcode | Produces the index store in DerivedData for Xcode projects, so sourcekit-lsp has cross-file data | An approved build command under the Command Runner's approval model (ADR 4). |
| Build Server Protocol bridge for Xcode projects | `xcode-build-server` (third party; `buildServer.json`, reads the newest Xcode build log) | sourcekit-lsp handles SwiftPM and `compile_commands.json` natively; plain `.xcodeproj`/`.xcworkspace` need a BSP bridge | CITED: upstream README. Licence and current release were not visible today; check both before recommending it to users. A newer `sourcekit-xcode-bsp` was announced on the Swift forums; evaluate both in the Swift-tier phase. |
| SwiftLint | **0.65.1** (MIT) | Swift check rules; rule catalogue from its SARIF reporter's `rules` array (added in 0.63.3) or `swiftlint rules` | CITED: GitHub releases and README. Runs on Linux too (needs `libsourcekitdInProc.so`). |
| swift-format | **604.0.0** (Apache-2.0) | Swift formatting rules; `dump-effective-configuration` (602.0.0+) gives the rule set in force | CITED: GitHub releases. |
| ESLint + typescript-eslint | the project's own | TypeScript check rules | Run the project's install, never Atlas's. |
| `git` | system | Code history and co-change (PRD 4.5) through Source Tree | Already allowlisted in the alpha's `git-spec.ts`. No new library. |

### Development Tools

| Tool | Purpose | Notes |
|------|---------|-------|
| Recorded fixtures for every new adapter | Contract tests for codegraph, MemPalace, sourcekit-lsp, Xcode MCP, Apple docs JSON, Node `all.json` | ADR 33/34/35 call for recorded fixtures. Record on a developer machine; commit only Atlas-authored fixtures and tiny synthetic projects. Never commit Apple page bodies or anything from the private Apple validation app. |
| `tree-sitter-cli` / `web-tree-sitter` | Atlas's own grammar tier | Latest is 0.27.3 for both; the alpha is on 0.27.1. Bump together, never apart (v0.1 rule). |
| ESLint | Lint | 10.17.0 is current; the alpha is on 10.12.0. Routine bump. |

## Installation

```sh
# Runtime additions (Atlas's own package.json)
npm install @modelcontextprotocol/server@2.6.0 @modelcontextprotocol/node@2.1.3 \
  @modelcontextprotocol/client@2.6.0 vscode-jsonrpc@10.0.2 \
  vscode-languageserver-protocol@3.18.7 yaml@2.9.1 semver@7.8.6

# codegraph: optional, exact version, locked between Atlas releases
npm install --save-optional --save-exact @colbymchenry/codegraph@1.6.7

# Dev only
npm install -D @typescript-eslint/eslint-plugin@8.77.0 @okfit/core@0.21.0

# MemPalace beside Atlas (user's machine; one tool install, one palace per repository)
uv tool install mempalace==3.12.0          # or: pipx install mempalace==3.12.0
# or as a container
docker pull ghcr.io/mempalace/mempalace:3.12.0
```

Notes for the planner: `optionalDependencies` plus `--save-exact` matches "version locked between Atlas releases". npm 11's `allowScripts` default is not a problem for codegraph: neither the shim nor the bundle has an install script (VERIFIED: no `scripts` in the published `package.json`).

## Integration with the alpha in `src/`

| v0.2 need | Alpha code it touches | What to add |
|-----------|----------------------|-------------|
| Long-lived child processes (codegraph host, sourcekit-lsp, MemPalace over stdio, `xcrun mcpbridge`) | `src/command-runner/` (`real.ts` spawns with `shell: false` and pipes, then waits for exit) | A `start(spec)` sibling of `run(spec)` that returns a handle with stdio streams, a stop method and the same approval and environment filtering. This keeps "the only place a child process starts" (ADR 4) true. The environment builder in `env.ts` is where `CODEGRAPH_TELEMETRY=0`, `CODEGRAPH_NO_UPDATE_CHECK=1`, `ORT_DISABLE_TELEMETRY=1` and `HF_HUB_DISABLE_TELEMETRY=1` are set. |
| codegraph back-end | `src/indexer`, `src/grammar-engine`, `src/query` (the alpha back-end), `src/source-tree` (snapshot = truth) | A `GraphBackend` adapter that talks to the codegraph host; never call `cg.watch()` (one watcher per worktree is the Code Map's, from `@parcel/watcher` 2.6.0 already in the alpha); push changed paths with `cg.sync({ paths })`; report `getIndexRevision()`/`getLastIndexedAt()` for the watermark. |
| Affected tests | none | codegraph has no public "affected tests" method; the CLI's `codegraph affected` composes file dependents and a test-code reading that lives in an internal module not exposed by the package's `exports` map (VERIFIED: `exports` has only `.` and `./package.json`). The adapter computes it from `getFileDependents(path, { skipTiers: true })` transitively plus Atlas's own test-path rules, rather than importing internals. |
| Swift refiner | `src/precise-resolver/` (`contract.ts`, the TypeScript tier) | A Swift refiner behind the same contract, using the LSP client above. A remote Mac runner adapter implements the same `SwiftIndexTransport` (ADR 34 decision 7). |
| SDK Catalog tables, rule families, memory links | `src/fact-store`, `src/sqlite` | New tables only; `node:sqlite` and `better-sqlite3` both keep working. No new database engine for solo use. |
| OKF reader | `src/project-model` (already parses `package.json`, `tsconfig`, JSONC) | The environment profile proposal reads the same project files; the OKF module writes the proposal as a concept for a person to confirm. |
| MCP surface | `src/mcp-shim`, `src/host`, `src/query` | Upgrade the SDK to 2.6.0; add `ask`/`tell` and the generated intent tools; keep stateless handlers. |

## PRD 14.2 evaluation: alpha indexer vs codegraph (method inputs, not a verdict)

This is a research and evaluation item for the team. The retired registered evaluation, its gates and corpora are not reused.

| Input | What to prepare |
|-------|-----------------|
| Subject | gsd-core at one recorded commit, indexed by both back-ends from a clean checkout; a second worktree of the same repository for the freshness and worktree-cost questions. The private Apple app is run the same way on a Mac, with results kept out of this repository. |
| Question set | One list per ADR 34 question kind: definitions, references, callers, callees, hierarchy, impact at depths 1-3, file dependents, affected tests, routes, cycles, dead code. Draw targets from symbols agents actually asked about (Atlas's own Metrics once the shadow back-end runs), plus a stratified sample of exported and internal symbols. |
| Reference answers | For TypeScript, the alpha's TypeScript compiler tier (`findAllReferences`-level precision) is the reference; for Swift, sourcekit-lsp on a built project. Where neither reaches (routes, dead code), a person reviews a sample, and each review is recorded. |
| Measures | Per question kind: agreement with the reference (missing and extra results), answers flagged as gaps, freshness after an edit (watermark catch-up measured in events, not as a time target), database size per worktree, peak memory of each back-end process, cold-index work. All are counts or sizes compared side by side; none is a pass mark until the team agrees what it tests (PRD 13). |
| Harness | The Code Map's routing table with codegraph as the shadow back-end (ADR 34 decision 5); disagreements go to Metrics. The same harness then runs continuously. |
| Open technical checks | Whether codegraph's `sync` works on a database copied from a sibling worktree (unchecked, ADR 34); identity mapping from codegraph node ids to Atlas symbol identity across renames; codegraph's behaviour under Node 26 in-process (expected to be unsupported, Finding 1). |

## Server store for teams (PRD 14.2): options at the stack level, for evaluation

Not a decision. The options and what each would need:

| Option | Stack | Known constraints |
|--------|-------|-------------------|
| Per-repository SQLite in the Atlas pod | `node:sqlite` as today; one writer pod per repository (Kubernetes `StatefulSet`, `ReadWriteOnce` volume such as an Azure Disk) | SQLite's WAL mode needs shared memory on one host and is not safe on network file systems (CITED: sqlite.org/wal.html), so Azure Files (SMB or NFS) is the wrong volume type. Matches the alpha's writer lease. Scales by repository, not by request. |
| Server database | PostgreSQL (Azure Database for PostgreSQL in the AKS case) via `pg` 8.23.1 | A second Fact Store driver behind the ADR 7 interface; SQL dialect differences (FTS5 trigram has no direct twin). MemPalace 3.12.0 also has a `pgvector` backend with a namespace setting (`MEMPALACE_PGVECTOR_DSN`, `MEMPALACE_PGVECTOR_NAMESPACE`), so one Postgres could hold Atlas's store and the palaces, with one namespace per repository (VERIFIED: env names in the 3.12.0 wheel). |
| Hybrid | SQLite per repository for the graph and facts; a server database only for shared items (rule approvals, coordination leases) | Two drivers to keep; evaluate only if the first two both fall short. |

## MemPalace details for the Memory adapter (3.12.0, VERIFIED from the wheel unless marked)

- **Tools Atlas would call:** `mempalace_event_append`, `mempalace_event_list`, `mempalace_event_wait`, `mempalace_event_ack` (event and action log); `mempalace_kg_add` (with `valid_from`, `valid_to` and provenance), `mempalace_kg_query` (with `as_of`), `mempalace_kg_timeline`, `mempalace_kg_invalidate`, `mempalace_kg_supersede` (fact timeline); `mempalace_add_drawer`, `mempalace_get_drawer`, `mempalace_update_drawer` (verbatim records); `mempalace_search` (hybrid keyword and vector; weights via `MEMPALACE_HYBRID_VECTOR_WEIGHT`/`MEMPALACE_HYBRID_BM*`); `mempalace_diary_write`/`_read` and `mempalace_task_create`, `mempalace_artifact_put`/`_get` for coordination; `mempalace_status`, `mempalace_hook_settings`. The other tools (wings, rooms, tunnels, hallways, mesh, sync) stay behind the port.
- **Transport:** stdio by default; `--transport http --host --port` (default 127.0.0.1:8765), bearer token `MEMPALACE_MCP_HTTP_TOKEN` required for non-loopback binds, optional TLS, `--read-only`. `mempalace serve` is the server command used by its team compose file.
- **One palace per repository:** run one server per repository with `--palace <path>` (or `MEMPALACE_PALACE_PATH`). Whether one server process can serve several palaces was not found in 3.12.0 (ASSUMED: it cannot; the adapter routes by repository to the right process).
- **Capture hooks:** `mempalace hook run` supports Claude Code and Codex (`SUPPORTED_HARNESSES = claude-code, codex, dsh`) for `session-start`, `stop`, `session-end`, `precompact`; Cursor has its own scripts under `hooks/cursor/` (CITED: hooks README). The supported Claude Code install is MemPalace's plugin.
- **Embedded, no-cost model:** default `minilm` (`all-MiniLM-L6-v2`, 384 dimensions, English, about 80 MB, cached by ChromaDB) or `embeddinggemma` (`onnx-community/embeddinggemma-300m-ONNX`, q8, multilingual, about 300 MB from Hugging Face), both on ONNX Runtime CPU, chosen with `MEMPALACE_EMBEDDING_MODEL`. **Recommend `minilm`** for code and English project records: smaller, already the default, and its model licence is Apache-2.0 (ASSUMED, check the model card). EmbeddingGemma's weights are under Google's Gemma terms rather than an OSI licence (ASSUMED, check before offering it as an option).
- **Telemetry:** MemPalace sets `ANONYMIZED_TELEMETRY=False` and passes `anonymized_telemetry=False` to ChromaDB itself (VERIFIED: `__init__.py`, `backends/chroma.py`). Atlas also sets `ORT_DISABLE_TELEMETRY=1` and `HF_HUB_DISABLE_TELEMETRY=1` in the environment of any MemPalace process it starts (per the telemetry decisions; the Hugging Face variable is CITED from huggingface_hub docs).
- **Storage backends:** `chroma` (default, embedded), `sqlite_exact`, `rust_exact`, `milvus`, `qdrant`, `pgvector`. Local single-user: default `chroma`. Server deployments: evaluate `qdrant` or `pgvector` with one namespace per repository.
- **Footprint:** about 0.5 GB installed plus the model (CITED: PRD 6.1 research). Image: Python 3.12 slim, non-root uid 1000, everything under one `/data` volume.

## Deployment stack (reference Docker Compose and Kubernetes)

| Piece | Image | Why |
|-------|-------|-----|
| Atlas | `node:26-trixie-slim` (Node 26 LTS; `node:24-trixie-slim` also tested) | glibc base, because codegraph publishes no musl bundle (Finding 2). The codegraph host runs on codegraph's own bundled Node 24 inside the same image. VERIFIED: Docker Hub tags. |
| MemPalace | `ghcr.io/mempalace/mempalace:3.12.0` | Published image; use the version tag, not `latest`, in line with evaluating each MemPalace release. One container (or one server process) per repository palace, `/data` on its own volume. |
| Mac runner | a Mac with Xcode, running Atlas | Builds Apple SDK facts and answers Swift precise questions at a commit (ADR 39). No container. |
| Store | see the team-store options above | Open evaluation. |

## Alternatives Considered

| Recommended | Alternative | When to Use Alternative |
|-------------|-------------|-------------------------|
| codegraph in its own process on its bundled Node 24 | `CodeGraph` imported into Atlas's process | Only when Atlas itself runs on Node 24 and the indexing load is small; on Node 26 it is outside codegraph's declared `engines`. |
| codegraph library calls from the host process | codegraph's CLI with JSON output, or its MCP server | The CLI and MCP surfaces carry the telemetry and update-check code, change shape between releases (the MCP surface was reshaped several times), and give less structured results. |
| LSP client to sourcekit-lsp | A small Swift helper linking IndexStoreDB, built on the user's Mac with `swift build` | If sourcekit-lsp's experimental `sourcekit/*` requests disappear or the LSP path is too slow for bulk refinement. IndexStoreDB is a Swift library with no command line (CITED), so this means compiling Atlas-authored Swift on the user's machine through the Command Runner. Keep as the fallback in the Swift-tier evaluation. |
| Atlas's own OKF module on `yaml` | `@okfit/core` or `@equationalapplications/core-okf` at runtime | If the team prefers to share an OKF implementation once one matures; both are MIT and young. |
| `minilm` embeddings | `embeddinggemma` | Multilingual project records; check its licence terms first. |
| MemPalace `chroma` backend locally | `qdrant`/`pgvector` | Team server deployments, as part of the PRD 14.2 evaluation. |
| `@modelcontextprotocol/client` default legacy negotiation | `versionNegotiation: { mode: 'auto' }` | Once MemPalace or Xcode's bridge serves protocol 2026-07-28. |

## What NOT to Use

| Avoid | Why | Use Instead |
|-------|-----|-------------|
| Alpine (`*-alpine`) base images for Atlas | codegraph has no linux-musl bundle; the Node binary it ships is glibc | Debian `trixie-slim` images |
| `cg.watch()` / codegraph's daemon | Two watchers per worktree; the Code Map owns freshness (ADR 34 decision 8) | Atlas's `@parcel/watcher` plus `cg.sync({ paths })` |
| Importing codegraph internals (`dist/graph/*`, `dist/db/*` beyond the exported `QueryBuilder`) | Not in the package's `exports` map, and schema v17-era internals change often; that is a fork without the name | The `CodeGraph` class and the exported building blocks only |
| codegraph's MCP server or installer inside Atlas | Telemetry default-on paths, agent config edits, a second MCP server per project | The library in Atlas's host process |
| MemPalace `latest` image or unpinned `pip install mempalace` | Each MemPalace release is evaluated against the team's definition of breakage before Atlas uses it | `mempalace==3.12.0` / `:3.12.0` until the next evaluated release |
| MemPalace's single shared team palace (its `docker-compose.server.yml` default) | Team direction is one palace per repository ("a large team could blow up a single one quickly") | One server or namespace per repository |
| Experimental MCP Tasks, Events, `extensions` for ask/tell | 2026-07-28-only, experimental in 2.6.0, and agent hosts may not support them | Two ordinary tools, `ask` and `tell` |
| Azure Files (SMB/NFS) volumes for SQLite stores | SQLite WAL is not safe on network file systems | Block volumes (Azure Disk) with one writer per repository, or the server-database option |
| Scraping developer.apple.com HTML | The JSON behind each page is structured and revalidates with `ETag` | `tutorials/data/documentation/...json` and `tutorials/data/design/human-interface-guidelines/...json`, fetched on the user's machine, facts and links stored only |
| Shipping or committing Apple doc bodies, symbol graphs or SDK files | Apple's site terms; "never ship a corpus" | Build on the user's machine; store facts, USRs and links; quote briefly |
| `typescript@7` as the repo's own compiler | typescript-eslint 8.77.0 still caps at `<6.1.0` | `typescript@6.0.3` for the repo; the project's own 7.x via the adapter probe |

## Stack Patterns by Variant

**Solo, macOS with Xcode:**
- Atlas over stdio or a local socket; codegraph host per worktree; sourcekit-lsp per worktree for Swift; Xcode MCP when Xcode is open with the setting on; MemPalace as a `uv` tool, one palace per repository.
- Because every Apple fact must come from the developer's own tools.

**Solo, Linux or CI:**
- Same, without the Swift precise tier, local SDK extraction or Xcode MCP; Swift answers come from codegraph's parser tier and say so.
- Because those need a Mac with Xcode (team direction, answer 4).

**Docker Compose / Kubernetes (AKS):**
- Atlas container (Debian slim), one MemPalace container or namespace per repository, Mac runner for Apple facts, store per the 14.2 evaluation.
- Because deployments are compositions of the same modules (ADR 39).

## Version Compatibility

| Package A | Compatible With | Notes |
|-----------|-----------------|-------|
| `@colbymchenry/codegraph@1.6.7` library | Node `>=20 <25` (declared); `node:sqlite` needs Node `>=22.5` | Run it on its bundled Node 24.22.1; Atlas on Node 24.16+ or 26. |
| codegraph bundle's `web-tree-sitter@0.25.10` | Atlas's `web-tree-sitter@0.27.x` | Separate processes, no conflict. |
| `@modelcontextprotocol/client@2.6.0` | MemPalace 3.12.0 (protocols 2025-11-25 to 2024-11-05) | Default legacy `initialize` handshake. |
| `@modelcontextprotocol/server@2.6.0` | Clients on protocol 2026-07-28 must send `Mcp-Name` | SDK clients up to 2.5.0 don't; matters only for Atlas-to-Atlas HTTP calls in team deployments. |
| `typescript-eslint@8.77.0` | `typescript >=4.8.4 <6.1.0`, `eslint ^8.57 || ^9 || ^10` | Repo stays on TypeScript 6.0.3. |
| `tree-sitter-cli` | `web-tree-sitter` | Same version, always (0.27.3 is current for both). |
| MemPalace 3.12.0 | Python 3.10 to 3.14, `chromadb >=1.5.4,<2` | Image uses Python 3.12. |
| Xcode MCP | Xcode 26.3+ | Tool set differs between the headless and window-attached surfaces. |

## Sources

All checked 2026-12-21.

- npm registry metadata (VERIFIED): `@colbymchenry/codegraph` 1.6.7 and `@colbymchenry/codegraph-linux-x64` 1.6.7 (tarballs read: `package.json`, `npm-sdk.js`, `dist/index.d.ts`, `dist/directory.d.ts`, `dist/telemetry/index.d.ts`, `lib/package.json`, `lib/dist/bin/codegraph.js`, `lib/dist/telemetry/index.js`, `lib/dist/extraction/wasm-runtime-flags.js`); `@modelcontextprotocol/server` 2.6.0, `client` 2.6.0, `node` 2.1.3; `typescript` 7.1.2 and `@typescript/typescript-linux-x64` 7.1.2 (tarball listings); `typescript-eslint` and `@typescript-eslint/eslint-plugin` 8.77.0 (tarball read); `web-tree-sitter`/`tree-sitter-cli` 0.27.3; `better-sqlite3` 13.2.0; `vscode-jsonrpc` 10.0.2; `vscode-languageserver-protocol` 3.18.7; `yaml` 2.9.1; `pg` 8.23.1; `@okfit/core` 0.21.0; `zod` 4.6.7; `@parcel/watcher` 2.6.0; `eslint` 10.17.0; `semver` 7.8.6.
- github.com/colbymchenry/codegraph raw files (VERIFIED): `LICENSE` (MIT), `CHANGELOG.md` (1.6.7 dated 2026-11-30; Node 25+ block), `TELEMETRY.md`, README (language table, coverage, library usage).
- PyPI `mempalace` JSON and the 3.12.0 wheel (VERIFIED): METADATA, `mcp_server/*.py` (47 tool names, flags, protocol versions, HTTP auth), `embedding.py`, `hooks_cli.py`, `__init__.py`, `backends/chroma.py`, `cli/cmd_serve.py`. github.com/mempalace/mempalace at tag `v3.12.0`: `README.md`, `pyproject.toml`, `hooks/README.md`; default-branch `Dockerfile`, `docker-compose.yml`, `deploy/docker-compose.server.yml` (CITED for 3.12.0). GHCR tag list for `ghcr.io/mempalace/mempalace` (VERIFIED: `3.12.0` present).
- Context7 `/modelcontextprotocol/typescript-sdk` v2.6.0: legacy handshake and `versionNegotiation` (CITED). github.com/modelcontextprotocol/typescript-sdk/releases: 2.5.0, 2.6.0 notes (CITED).
- github.com/swiftlang/sourcekit-lsp raw: `README.md`, `Documentation/Configuration File.md`, `Documentation/Enable Experimental Background Indexing.md`, `Contributor Documentation/LSP Extensions.md` (CITED).
- github.com/SolaWing/xcode-build-server README (CITED); forums.swift.org "sourcekit-xcode-bsp" announcement (search result only, not read).
- developer.apple.com live JSON (VERIFIED): `tutorials/data/documentation/xcode/giving-external-agents-access-to-xcode.json`, `.../swiftui/list.json`, `.../swiftui/navigationview.json`, `.../bundleresources/.../nsprivacyaccessedapitypereasons.json` (200), `tutorials/data/index/swiftui` (200), `tutorials/data/design/human-interface-guidelines/sheets.json`, with response headers.
- charleswiltgen.github.io/Axiom/reference/xcode-mcp-ref (CITED, third party): Xcode MCP tool list and surfaces.
- nodejs.org (VERIFIED): `api/all.json`, `dist/v24.16.0/docs/api/all.json`, `dist/index.json`.
- code.claude.com/docs/en/hooks (CITED); learn.chatgpt.com/docs/hooks.md, redirected from developers.openai.com/codex/hooks.md (CITED); docs.grok.com/build/agents-window/hooks.md, redirected from cursor.com/docs/hooks.md (CITED).
- github.com/realm/SwiftLint README and releases (CITED: 0.65.1, MIT, SARIF `rules` array); github.com/swiftlang/swift-format releases (CITED: 604.0.0).
- github.com/GoogleCloudPlatform/open-knowledge-format (also served at open-knowledge-format/open-knowledge-format): `SPEC.md` v0.3, `README.md`, `LICENSE.md` Apache-2.0 (VERIFIED).
- Docker Hub tag API for `library/node` and `library/python` (VERIFIED).
- sqlite.org/wal.html on network file systems (CITED, not re-read today).
- gsd-atlas: `docs/PRD.md`, ADRs 23, 30, 33, 34, 35, 39, `.planning/PROJECT.md`, `.planning/milestones/v0.1-research/STACK.md`, `/mnt/project-files/gsd-atlas/module-map.md`, `/mnt/project-files/gsd-atlas/telemetry-options.md`, `src/command-runner/real.ts`, `package.json`, `.github/workflows/ci.yml`.

---
*Stack research for: gsd-atlas v0.2 Guide, Map and Memory*
*Researched: 2026-12-21*
