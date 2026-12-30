# Requirements: gsd-atlas

**Defined:** 2026-12-21
**Milestone:** v0.2 "Guide, Map and Memory" (phases continue from v0.1; the first v0.2 phase is Phase 4)
**Core Value:** When an agent asks Atlas how to do something in this environment, the answer is the rule it must follow, with the facts and citations behind it, and Atlas holds the agent to it (block and redirect) at the moments agents skip.

Source of truth for behaviour: `docs/PRD.md` (rewritten 2026-12-21) and `docs/adr/` (records 30 to 39 and the 2026-12-21 amendments to the earlier records). Atlas is alpha: the PRD and every ADR are Proposed, and nothing here makes any of them Accepted. "Team direction" means the Open GSD team's interview answers in PRD section 14.1. Scope comes from the PRD (sections 4, 5, 7 to 10, 12 to 14); the v0.2 versus later cut follows `.planning/research/FEATURES.md` ("v0.2 Scope Recommendation") and `.planning/research/SUMMARY.md` ("Implications for Roadmap"). Each requirement names its source in brackets. The v0.1 requirements are archived in `milestones/v0.1-REQUIREMENTS.md`; the alpha code they describe is kept and evaluated as each phase touches it.

The private Apple validation app named in PRD section 5 is "a private, closed-source app". Its code and results never enter this repository; requirements below that use it report the outcome only.

## Milestone v0.2 Requirements

### Foundation (FOUND)

- [x] **FOUND-01**: CI and the repository's required checks no longer run the retired registered evaluation: `scripts/eval/verify-prereg.ts`, the `gates` job (corpus build, size, freshness and precise-tier gates) and the strict gates in `nightly.yml` are gone from every workflow, and no workflow fetches an evaluation corpus. Whether the gate scripts are deleted or archived is the team's choice. [PRD 11, 13; Pitfall 19]
- [x] **FOUND-02**: On a developer's machine one resident Atlas host per user serves every repository over a local socket, with a token file and lock election, so a second start joins the running host instead of starting another. [ADR 16 amendment; ADR 31]
- [x] **FOUND-03**: The resident host exposes an HTTP route for hooks, so a Claude Code `http` hook reaches the Guide without starting a Node process per call. [ADR 31 d12; Pitfall 24]
- [x] **FOUND-04**: `gsd-atlas-mcp` over stdio forwards to the resident host (starting it when absent) and keeps working across a host restart between two tool calls. [ADR 16, 39 d2]
- [ ] **FOUND-05**: The Command Runner offers a long-lived `start(spec)` beside `run(spec)` (stdio handles, stop, the same approval and environment filtering), and lint still enforces that no child process starts anywhere else. [ADR 4 and its amendment; SUMMARY cross-cutting 1]
- [x] **FOUND-06**: The Fact Store holds SDK catalog tables, rule families with their scope, and memory links as typed tables behind the fact-level interface, and its conformance suite passes on both `node:sqlite` and `better-sqlite3`. [ADR 6, 7, 8 amendments]
- [x] **FOUND-07**: Each v0.2 phase that touches an alpha part records the PRD section 11 verdict for it (keep, extend, evaluate against codegraph, retire) with the evidence, so the alpha is evaluated as it is touched rather than rewritten. [PRD 11]
- [ ] **FOUND-08**: All text that agents read follows ASD-STE100 Issue 9, new and existing alike: the skills, `.claude/CLAUDE.md`, any skill or command file, the MCP tool descriptions and hook messages, and the files in `okf/`. A test checks what a script can measure and a reviewer checks word choice against the standard. The repository holds only Atlas's own wording of the check, never rule text, dictionary entries or examples of the standard. A file whose approval a rewrite makes outdated is approved again by a person. [Owner direction 2026-12-29; 06-CONTEXT.md D-21 to D-24]
- [x] **FOUND-09**: A person can limit the hook port to a range in the user settings. `init` picks a random free port inside it and refuses one outside it, says so when none is free, and behaves as before without the setting. Repository settings cannot set it. [Team decision 2026-12-22; 06-CONTEXT.md D-26]

### Environment Profile (PROF)

- [x] **PROF-01**: On a TypeScript repository (gsd-core first), a person can ask Atlas through the CLI to propose an environment profile from `package.json` `engines`, `tsconfig` `target` and `lib`, `.nvmrc` and the installed `typescript` and `@types/node`, with the evidence shown for each field. [PRD 4.1; ADR 32 d6]
- [ ] **PROF-02**: On an Apple project, Atlas proposes a profile per target from Xcode build settings (platforms and deployment targets) and each installed SDK's `SDKSettings.json`, covering macOS, iOS, iPadOS, watchOS, tvOS and visionOS as the project selects. [PRD 4.1, 5]
- [x] **PROF-03**: A person confirms the proposed profile (as proposed or edited) through the CLI; a confirmation sent by an agent is refused with `not_permitted`. [ADR 32 d6, ADR 31 d13]
- [x] **PROF-04**: The confirmed profile is an OKF concept in the repository naming platforms, deployment targets, language levels and the rule packs that apply (for example HIG per platform, App Store Review Guidelines, the business bundle), reviewable in a pull request. [PRD 4.1, 3.2]
- [x] **PROF-05**: Until a person confirms the profile, every finding only advises, and every verdict, the SessionStart context and `gsd-atlas status` say that the profile is unconfirmed and Atlas is advising only. [ADR 32 d6; Pitfall 23]
- [x] **PROF-06**: Every answer and verdict is scoped by the confirmed profile: an agent working on a target below an API's introduced version is never told to use that API without an availability guard. [PRD 4.1]
- [x] **PROF-07**: When a profile input changes (`SDKSettings.json`, the installed `typescript` version, `engines`), Atlas proposes the updated profile and shows the difference for a person to confirm; the confirmed profile keeps applying meanwhile. [FEATURES 4.1]

### SDK Catalog (SDK)

- [x] **SDK-01**: The Node provider builds API facts (stability, added and deprecated per version) from nodejs.org `api/all.json` for the profile's Node version, on the developer's machine. [PRD 8; ADR 33 d3]
- [x] **SDK-02**: The TypeScript provider builds lib facts from the project's own installed compiler (`lib.*.d.ts` in both the TypeScript 6 layout and the 7.x platform-package layout) and from installed `@types` packages. [ADR 33 d3; STACK]
- [x] **SDK-03**: `lookup(symbol, sdkId)` returns the declaration, availability per platform (introduced, deprecated, obsoleted, renamed, with the replacement), privacy reason category, source and date read; SDK ids carry platform, version, build and variant so betas and variants never collide. [ADR 33 d1, d5]
- [ ] **SDK-04**: On a Mac, the Apple provider builds facts from the installed SDKs (`xcrun --show-sdk-path`, `SDKSettings.json`, `.swiftinterface`, `swift-symbolgraph-extract`), keyed by USR. [PRD 8; ADR 33 d3]
- [ ] **SDK-05**: Apple documentation JSON is fetched on the user's machine, lazily for symbols in use, and refreshed with `ETag`/`Last-Modified`; Atlas stores facts, ids, links and brief quotes only; the installed SDK wins where the two disagree; a missing field is `unknown`, never a fact. [PRD 8; ADR 33 d2, d4, d6; Pitfall 9]
- [ ] **SDK-06**: Privacy required-reason codes are built from the documentation JSON, so whether an API category needs a reason code is an exact fact. [PRD 4.2, 8]
- [x] **SDK-07**: No SDK or rules corpus is committed, packaged or published: a CI check on the repository and on the npm package contents fails if fetched or built SDK content is present. [PRD 8, answer 11]
- [ ] **SDK-08**: Every Apple fixture in the repository is synthetic or from public sample code and carries a provenance header; CI fails on a fixture without one; no code, results, store, palace or diagnostics data from the private Apple validation app enter the repository. [PRD 5; Pitfalls 9, 18]
- [ ] **SDK-09**: A missing Xcode, SDK or source puts the rules that depend on it under `unchecked` with the reason; a CI run without Apple facts reports the count of unchecked Apple rules instead of passing quietly. [ADR 32 d5, ADR 33; Pitfall 4]
- [ ] **SDK-10**: When Xcode is running, Atlas uses Xcode MCP (`xcrun mcpbridge`) as an optional source, reading its tool list live; every Xcode MCP tool is optional and its absence degrades answers without failing them. [PRD 7, 8; ADR 33 d3]

### Rulebook (RULE)

- [x] **RULE-01**: Exact-fact rules come as a handful of OKF rule-family concepts over the SDK Catalog's tables (availability must cover the deployment target; deprecated API with its replacement; required-reason API without a reason; Node API experimental or above the `engines` floor), not one file per fact. [ADR 32 d7; ADR 23 amendment]
- [x] **RULE-02**: Atlas reads authored rules from the repository's OKF bundle and from a business's shared OKF bundle, and enforces them under the lifecycle; business rules are authored in OKF. [PRD 3.2, 4.2, answer 5]
- [x] **RULE-03**: Every rule carries its source, the version or date read, the platforms and environments it applies to, a status (draft, stable, deprecated, superseded), who verified it and how it is enforced, and these appear in verdict citations. [PRD 4.2]
- [x] **RULE-04**: A rule's derivation class (exact fact, prose interpreted, authored) is set by its source adapter; a rule file cannot move itself to a looser class, and only user-level configuration can register an exact-fact source (repository configuration that tries is refused). [ADR 32 d3; ADR 3 amendment]
- [x] **RULE-05**: A finding blocks only when the break is proven, the profile is confirmed, the rule may be enforced under its class and the rule names the approved way; otherwise it is served as advice, and guidance rules never block. [ADR 32 d4; ADR 31 d4]
- [x] **RULE-06**: Unknown is never a break: a missing source, stale map or missing Xcode lists the rule under `unchecked` with the reason, not under findings. [ADR 32 d5]
- [x] **RULE-07**: Where business, repository and canonical rules overlap, the stricter rule wins, and a repository rule can never weaken a business rule. [ADR 32 d9]
- [x] **RULE-08**: `judge` has a `fast` lane that reads stored facts only and starts no process, and a `full` lane that also runs linters through the Command Runner (typescript-eslint for TypeScript; SwiftLint and swift-format for Swift), mapping linter rule ids to Atlas rules; a redirect for a linter-only rule says it is caught at commit and in CI. [ADR 32 d8; ADR 4 amendment]
- [ ] **RULE-09**: When an exact-fact source changes, its rules move to the new revision at once and the change is listed; when a prose source changes, the signed revision keeps enforcing, flagged `source-changed`, until a person signs the new one. [PRD 4.2; ADR 32 d3]
- [ ] **RULE-10**: Prose-interpreted rules (HIG per platform, App Store Review Guidelines cited by number, swift.org guidelines) are served as cited guidance and enforced only after a person signs them, from a sign-off queue ordered by how often a rule would fire and grouped by source page and platform. [ADR 32 d3; ADR 23 amendment; Pitfall 11]
- [x] **RULE-11**: A signed rule stays signed after Atlas's own lifecycle writes; lifecycle-only writes never reset its verification. [Pitfall 11]
- [x] **RULE-12**: Agents can propose rules only as `status: draft` with `generated.by` naming the agent; only a person makes a prose-interpreted or authored rule stable; Atlas never rewrites the text of a stable rule and writes only proposed rules, review records and `x-atlas-*` lifecycle keys. [ADR 32 d10]
- [x] **RULE-13**: `apply` is the one writer per repository and runs one change at a time; it refuses approvals sent by an agent (`not_permitted`); `judge` never writes, never uses the network and never waits on `apply`. [ADR 32 d2]
- [x] **RULE-14**: An agent session's edit to a rule, profile or checklist file is redirected to `apply` as a draft, and a CI check requires a person's verification for status raises, profile changes and checklist removals. [Pitfall 12]
- [x] **RULE-15**: Atlas reads OKF v0.3 concepts with its own reader, and reports every OKF file it cannot read by name and count in `status` and CI instead of skipping it silently. [ADR 23; Pitfall 22]
- [x] **RULE-16**: `apply` lists each source's failure separately, and a source that disappears marks its rules stale without deleting them. [ADR 32 d11]

### Guide and Enforcement (GUIDE)

- [x] **GUIDE-01**: An agent can ask Atlas over MCP through one named tool per Guide intent (`how`, `impact`, `history`, `check`, `plan`, `review`), generated from one published schema, and the CLI returns identical JSON for the same request. [ADR 31 d1, d11; ADR 13 amendment]
- [x] **GUIDE-02**: An `ask` answer states the applicable rules as requirements, with the approved way first, the facts and citations, the tier that answered, the watermark and `degraded`, cut to a token budget (default 2,000) with a cursor for the rest, and repository-derived text fenced as untrusted. [PRD 4.3; ADR 31 d10, d12]
- [x] **GUIDE-03**: `ask` writes nothing durable (only a disposable consulted mark in the session); memory, decisions, answers and checklists change only through `tell`. [ADR 31 d2]
- [x] **GUIDE-04**: `tell` accepts session start and end, stop, before and after an action (edit, write, search, command, commit, push, pull request), a grilling answer, a decision and an external event, is idempotent by event id, and returns `proceed`, `redirect` or `escalate`, typed so that `redirect` and `escalate` cannot be built without the rule, the approved way and the facts. [ADR 31 d1, d3, d13]
- [x] **GUIDE-05**: A Claude Code `PreToolUse` hook on file edits (`Write`, `Edit`, `MultiEdit`) and on Xcode MCP write tools turns a `redirect` into a deny whose reason holds the rule, the approved way and the facts, judged against the proposed content; the agent's compliant retry passes. [PRD 4.3; ADR 31 d5; ADR 34 d2]
- [x] **GUIDE-06**: Whether a change is blocked depends on the change, not on whether the agent asked first, and reads and searches are never blocked (Atlas's answer is attached as context only). [ADR 31 d5; FEATURES 4.3 anti-features]
- [x] **GUIDE-07**: No facts, no block: when facts stay stale or Atlas has no approved way to offer, the verdict is `proceed` with the reason in `degraded`. [ADR 31 d4]
- [x] **GUIDE-08**: When the same session, rule and target have been redirected twice, the next verdict is `escalate` (still a block, handed to the planner or a person); repeats are also counted per session and rule; the session ledger is persisted and survives a host restart. [ADR 31 d6; Pitfall 3]
- [x] **GUIDE-09**: Writes made another way (shell commands, MCP write tools, subagents) are judged by a diff check against the Source Tree snapshot after shell tool calls and at Stop, and writing a redirected target another way escalates. [ADR 31 d5; Pitfall 1]
- [ ] **GUIDE-10**: Atlas merges its findings (diff check, checklist, coordination) into at most one Stop redirect per stop attempt and escalates on the second consecutive one, verified with MemPalace's own Stop and PreCompact hooks enabled. [Pitfall 3]
- [x] **GUIDE-11**: The same event gets the same verdict on every surface and in every deployment; there are no enforcement modes, and the surface changes only who receives grilling questions. [ADR 31 d7, answer 7]
- [x] **GUIDE-12**: When a hook cannot reach Atlas it fails open, and the outage shows in the next SessionStart context and in `status`; each host adapter sets an explicit short timeout, emits valid JSON or nothing, and is tested with malformed-output, timeout and Atlas-down fixtures. [ADR 31 d8; Pitfalls 2, 4]
- [x] **GUIDE-13**: A git pre-commit hook and a CI check run `tell(before commit)` on the `full` lane with the same verdict schema, exit non-zero with the redirect text on a block, and report how many rules came back `unchecked`. [ADR 31 d8; Pitfall 4]
- [x] **GUIDE-14**: At SessionStart and before compaction the agent receives a short context with the profile status, open findings and open checklist items. [PRD 4.3 layer 3]
- [x] **GUIDE-15**: Atlas's skills (`gsd-atlas`, `gsd-atlas-module-author`) are rewritten around ask-then-follow and carry process only (when to ask, how to record a decision); no facts or rules live in skill text. [PRD 7, 11; ADR 23 amendment]
- [x] **GUIDE-16**: The verdict schema is published in the repository as an interface gsd-core and Warden can read without either side pinning a version of the other; the cold and warm hook round trip on each host is measured and reported, not used as a gate. [PRD 3.4, 4.3; ADR 31; PRD 13]

### Integrations (INTG)

- [x] **INTG-01**: A Codex forwarder (`.codex/hooks.json`, `PreToolUse` on `apply_patch`, `Edit` and `Write`) returns the same deny shape as Claude Code and reads `apply_patch` payloads. [PRD 7; FEATURES 4.3]
- [ ] **INTG-02**: Atlas ships a gsd-core capability manifest with an open-ended `engines.gsd` range (never a pin), installed through gsd-core's own consent gate. [PRD 3.4, 7]
- [ ] **INTG-03**: gsd-core's planner receives, through a read-only `plan:pre` contribution with `onError: skip`, the environment's rules, the blast radius, affected tests and SDK-fit warnings for the phase's targets. [FEATURES "What gsd-core would call first" 1]
- [ ] **INTG-04**: gsd-core's discuss and spec steps receive, through a `discuss:pre` contribution, Atlas's grilling questions with recommended answers, facts already looked up, and researched pitfalls. [PRD 4.9, answer 9]
- [ ] **INTG-05**: Atlas writes the request checklist as an artifact with `items_open: N` in its frontmatter, readable by gsd-core's `artifact-frontmatter-equals` gate at `verify:pre` or `ship:pre`; whether that gate blocks is gsd-core's choice. [FEATURES "What gsd-core would call first" 4]
- [x] **INTG-06**: A person installs Atlas for each detected agent host at user scope with one CLI command, never into repository configuration: the MCP server, hooks and skills for Claude Code, the MCP server and skills for Codex (its hooks are INTG-01), and the MCP server for Claude in Xcode when the person asks for it by name. [PRD 7]
- [ ] **INTG-07**: On a Mac with Xcode, the same command finds Xcode and installs what INTG-06 leaves out, as far as Xcode supports it: Atlas's skills and hooks for Claude in Xcode, and its MCP server, skills and hooks for Codex in Xcode. What Xcode does not support is named in the docs. The work starts once the MCP setup from INTG-06 has been tried in a real Xcode. [PRD 7]

### Code Map (MAP)

- [x] **MAP-01**: `touch(target)` returns the resolved targets, dependents to a given depth, affected subsystems, affected tests, the SDK symbols used (reported, not judged), which back-end and tier answered each section, and gaps (stale, ambiguous, not found, capped, back-end failed, precise tier missing). [PRD 4.4; ADR 34 d1, d11]
- [ ] **MAP-02**: The Code Map answers definitions, references, callers, callees, hierarchy (inheritance and conformance), imports, paged impact, routes, cycles and dead code, and `status` shows active tiers, the routing table, back-end versions and the watermark per back-end. [PRD 4.4; ADR 34 d1]
- [ ] **MAP-03**: codegraph is reached only through Atlas's own adapter at one locked version; the adapter refuses any other version, and the back-end then drops out of routing with a gap instead of throwing. [PRD 6.3, answer 2; ADR 34 d4]
- [ ] **MAP-04**: codegraph runs out of Atlas's process, as a child started through `start(spec)` on its own supported Node runtime, while Atlas itself runs on its supported Node versions. [STACK; SUMMARY cross-cutting 1]
- [ ] **MAP-05**: codegraph's usage tracking and update check stay off unless the person opted in to usage counts, its own watcher is never started, its database files are kept out of git, and a network-denied test asserts nothing leaves. [PRD 6.3; ADR 15 d10; Pitfall 21]
- [ ] **MAP-06**: Routing is configuration: a table maps each question kind and language to an ordered list of back-ends with an optional shadow back-end whose disagreements are counted in Metrics, and changing it needs no caller change. [ADR 34 d5]
- [ ] **MAP-07**: Every result carries Atlas's symbol identity and back-end ids never leave the Code Map; identity contract tests (rename, move, overload, same name in two files) pass across a re-index, a file move and every codegraph version change. [ADR 34 d9; ADR 6 amendment; Pitfall 6]
- [ ] **MAP-08**: Answers stay current on every branch and worktree: Source Tree's snapshot is the truth, each back-end reports what it has synced, the watermark compares the two, and there is one watcher per worktree. [PRD 4.4; ADR 34 d8; ADR 11 amendment]
- [x] **MAP-09**: A caller can pass pending content for unwritten paths and get answers on a throw-away overlay that is never stored and never moves the watermark. [ADR 34 d2]
- [ ] **MAP-10**: The TypeScript compiler refiner rebinds name-matched edges at the same span over any back-end's results. [ADR 34 d6; ADR 5 amendment]
- [ ] **MAP-11**: Swift and Objective-C questions are answered by codegraph's parser tier wherever no Mac build is available, and the answer says so. [PRD 4.4, 6.3]
- [ ] **MAP-12**: On a Mac with Xcode, the precise Swift tier (sourcekit-lsp and IndexStoreDB, started through the Command Runner) answers references and call hierarchy labelled with its tier and build watermark, and falls back to the parser tier, saying so, when its index is stale or missing. [PRD 4.4, answer 4; ADR 34 d6, d7; Pitfall 10]
- [ ] **MAP-13**: Before each Atlas release, and before any out-of-sequence update for a needed fix, the next codegraph version is checked against the team's definition of breakage ("this feature went away" or "this feature was completely rewritten"), with re-index cost and node-id stability recorded beside it; problems found go upstream as feedback. [PRD 3.3, 6.3; Pitfall 5]
- [x] **MAP-14**: Effort follows use. A host start wakes no worktree; a worktree a request names is awake (watched and reconciled regularly), so MAP-08's one watcher is one per awake worktree. A compiler starts only when a question needs one, or for the worktree of the request that started the host. After a configured time without a request a worktree sleeps and keeps only its file list; its next request reconciles first, and answers say `reconciling` until that is done. `status` lists each known worktree with its state and the reason, and one worktree's failure stops no other. A codegraph database is built, synced and deleted by the same rule. [ADR 65 section 1; ADR 34]
- [x] **MAP-15**: At each start and in idle time Atlas forgets worktrees by comparing its store with git, needing no event: one git no longer lists, at once; one git lists whose folder is gone, after the grace period (`lifecycle.grace`), unless it is locked; one whose folder exists but has had no request for a configured longer time, to be indexed again at its next request. When git cannot be asked, nothing changes. Atlas never deletes, prunes or unlocks a worktree. [ADR 65 section 2; ADR 11]
- [x] **MAP-16**: A new or forgotten worktree of a repository somebody has built is indexed at the first request that names it, also when the store holds no other worktree; until that is done the answer says so instead of `not_indexed`. A repository nobody has built still answers `not_indexed`. [ADR 65 section 3; its open question 2 (first question, or only on `build`) is put to the team before this is planned]
- [x] **MAP-17**: A file event below another worktree's root (a worktree nested in the main checkout) is dropped by its path before git is asked, so writing files there starts no git process for the outer worktree. [ADR 65 section 4]
- [x] **MAP-18**: Compiler answers are stored once per content: the answers of one file form a set with a hash, a snapshot points at sets, and equal sets are stored once whichever tree they came from. A worktree that differs by one line adds only the sets that differ, its answers are the same as before, and the Fact Store and Precise Resolver interfaces do not change. Planned after the store's growth per worktree has been measured with MAP-14 to MAP-17 in place. [ADR 65 section 5 step 1]
- [x] **MAP-19**: A list of references or callers holds every file that a text search finds using the name, or says that places may be missing. That covers a name taken out of a variable that holds a module, a member read from such a variable, and a `require` whose path is computed; each has a test, and a way of taking a name that is not followed is told in the answer instead of left out. [PRD 4.4; ADR 60 d9; trial of 2026-12-25]
- [x] **MAP-20**: In a project that has TypeScript 7, the compiler tier answers with the project's own 7.x through its published interface instead of falling back to the bundled 6.0.3. Which version Atlas bundles is decided by the owner after a trial of both on gsd-core. [ADR 5; team decision 2026-12-23; 06-CONTEXT.md D-25]

### Code History (HIST)

- [x] **HIST-01**: "When did this change?" for a file or symbol returns the commits with their messages cited, following the symbol's current span. [PRD 4.5]
- [x] **HIST-02**: "What changed since commit X or session Y?" returns the changed files and symbols. [PRD 4.5]
- [x] **HIST-03**: "When did this rule change?" for an Atlas rule or the profile returns the history of its OKF file and lifecycle keys. [FEATURES 4.5]
- [x] **HIST-04**: History is derived from git through Source Tree and cached per commit, with no separate history store; `git log` and `git diff-tree` run only through the Command Runner allowlist with `--no-ext-diff` and `--no-textconv`; the walk over past commits (each one that is not a merge, with the blobs before and after) is written once there, and the commit cases (EVAL-05) and Replay (MEAS-04) read it. [ADR 34 d10; ADR 55; ADR 60; SUMMARY Phase 6]
- [ ] **HIST-05**: When Memory holds them, history answers link to the decisions and activity that explain the change. [PRD 4.5]

### Memory (MEM)

- [ ] **MEM-01**: Atlas records actions and decisions verbatim with their source and actor (agent or person), arriving only through the Guide's `tell` and queued, so a verdict never waits on Memory. [PRD 4.6; ADR 35 d1, d6]
- [ ] **MEM-02**: A person or agent can ask "when was this decided?" and "when did this change?" and get an answer with a cited source, leading from a symbol to the decision and the activity behind it. [PRD 4.6, 12.8; ADR 35 d1]
- [ ] **MEM-03**: `link` ties a memory record to a symbol (Atlas identity, span and commit), a rule or a decision in the Fact Store; links that no longer resolve are reported as a count and never dropped. [ADR 35 d4; Pitfall 6]
- [ ] **MEM-04**: The Memory port has two adapters, MemPalace over MCP and an in-memory fake, and Atlas's tests pass without Python installed. [ADR 35 d2]
- [ ] **MEM-05**: Each repository has one palace, served by one MemPalace server on loopback with a token, started through `start(spec)` with MemPalace's model-runtime telemetry switched off; a palace path inside a tracked directory is refused. [PRD 4.6, answer 3; ADR 35 d5; Pitfall 7]
- [ ] **MEM-06**: On connect the adapter checks MemPalace's version and tool list and uses a small named subset of its tools; a mismatch degrades memory answers with the reason. [ADR 35; Pitfall 7]
- [ ] **MEM-07**: With MemPalace absent or down, memory answers come back `degraded` and verdicts are unaffected. [FEATURES 4.6]
- [ ] **MEM-08**: Secrets are scrubbed before a record is written, and recalled text is fenced as untrusted. [Pitfall 8]
- [ ] **MEM-09**: Every verdict, redirect, escalation and dismissed finding is recorded in Memory. [ADR 35 d6; ADR 37 d2]
- [ ] **MEM-10**: A person can promote a recorded decision to an OKF Decision concept after seeing its source, through the Rulebook's `apply`; an agent cannot promote one. [PRD 4.6; ADR 35 d7]
- [ ] **MEM-11**: GitHub events (issues, triage, pull requests, reviews) reach Memory as external events through `tell`. [PRD 4.6, 7; ADR 35 d6]
- [ ] **MEM-12**: Each MemPalace release is checked against the team's definition of breakage before Atlas's adapter accepts it, and the result is recorded. [PRD 6.3; ADR 35 d8]

Note for planning: gsd-core's own `mempalace` capability already writes a wing per project, while team direction is one palace per repository for Atlas. How the two share a palace and who writes what is a question for the Open GSD team (SUMMARY open question 1); it is not settled by these requirements and is put to the team before capture is wired.

### Grilling and Completeness (GRILL)

- [ ] **GRILL-01**: For a feature request, `ask({intent: 'plan'})` returns numbered questions in rounds (each round asks every question whose prerequisites are settled), each with Atlas's recommended answer and the environment's rules and facts as context. [PRD 4.9; ADR 36 d1, d3]
- [ ] **GRILL-02**: When a planner is in use, Atlas returns its questions to the planner, which asks the person; in a direct conversation Atlas asks itself; Atlas never runs its own interview inside a gsd-core session. [PRD 4.9, answer 9; ADR 36 d2]
- [ ] **GRILL-03**: Atlas looks up what the Code Map, SDK Catalog and Memory can answer before posing a question, and counts looked-up points against asked ones. [PRD 4.9; Pitfall 14]
- [ ] **GRILL-04**: A point left unanswered or answered `unknown` is researched through the Code Map, Memory and canonical sources and reported as pitfalls and issues needing resolution; Atlas never silently guesses. [PRD 4.9; ADR 36 d4]
- [ ] **GRILL-05**: Settled answers and decisions become OKF Decision and glossary proposals linked to the request, which a person approves. [PRD 4.9; ADR 36 d5]
- [ ] **GRILL-06**: The request becomes a checklist of its features and enhancements, each item delivered, open or removed from scope by a person; an agent cannot remove an item. [PRD 4.9, 12.1; ADR 36 d6]
- [ ] **GRILL-07**: On stop, commit and pull-request events, an open checklist item produces a redirect (merged into the one Stop verdict). [ADR 36 d6; Pitfall 3]
- [ ] **GRILL-08**: An item counts as delivered only with evidence (its linked symbols are reachable, an affected test calls them, no stub markers), never on the agent's own report. [ADR 36; Pitfall 13]
- [ ] **GRILL-09**: A contradiction between a checklist item and an environment rule escalates at once. [SUMMARY Phase 8]

### Improver (IMPR)

- [ ] **IMPR-01**: `review(since)` runs on demand, at ship, or when recorded events cross a configured threshold (never as a constantly running scheduler), reading verdict history, dismissed findings, frequent questions, changed sources and local Metrics. [ADR 37 d1, d2]
- [ ] **IMPR-02**: `review` proposes a hook for a rule agents keep breaking, a skill for a question asked often, a review of a rule people keep dismissing and a refresh of rules whose source changed. [PRD 4.7; ADR 37 d3]
- [ ] **IMPR-03**: Every proposal goes through the Rulebook's `apply` as a draft, never as a stable rule, and a person approves each by default. [ADR 37 d4, d5]
- [ ] **IMPR-04**: Each proposal shows its evidence, and no proposal rests only on a measure that the proposal itself would move. [Pitfall 15]
- [ ] **IMPR-05**: The autonomy level is configuration data set by a person in user-level configuration, defaulting to "a person approves every change"; an agent, an MCP tool or repository configuration cannot raise it, and stable prose-interpreted and business rules never change without a person at any level. [PRD 4.7; ADR 37 d5, d6]
- [ ] **IMPR-06**: Every change Atlas writes to its rules, skills or memory is recorded in Memory with its OKF difference and can be reverted from that record. [PRD 4.7; ADR 37 d5]

### Coordination and Review (COORD)

- [ ] **COORD-01**: An agent can `claim(intent)` for the targets it means to change and get a lease with the targets' blast radius from `touch`, and `release` it. [PRD 4.8; ADR 38 d1, d2]
- [ ] **COORD-02**: Claims are all-or-nothing on direct targets; dependents of another agent's targets come back as warnings, not conflicts. [SUMMARY Phase 12]
- [ ] **COORD-03**: An edit that touches what another agent's lease covers gets a redirect naming the other intent and agent, under the same block, redirect and escalate rules. [ADR 38 d3]
- [ ] **COORD-04**: Leases renew on every `tell` and expire on session end, after a configured idle period or on missed renewals; crashed, paused and two-agent-cycle cases are tested and never deadlock. [ADR 38 d4; Pitfall 16]
- [ ] **COORD-05**: The pre-commit check honours other agents' leases, checking lease generation numbers at commit. [FEATURES 4.8; Pitfall 16]
- [ ] **COORD-06**: Leases are recorded in Memory's event log. [ADR 38 d2]
- [ ] **COORD-07**: `status` states that coordination covers one machine until the team-store evaluation (EVAL-03) reports. [ADR 38 d5]
- [x] **COORD-08**: `ask({intent: 'check'})` over a diff or pull request returns the same verdicts as the hooks, with citations. [PRD 4.8 item 2; ADR 30 d3; ADR 38 d6]
- [ ] **COORD-09**: Review verdicts are published in a schema that gsd-core's `code-review` lane and Warden can read; Atlas posts no review comments itself. [PRD 4.8, 7]

### Deployments (DEPL)

- [ ] **DEPL-01**: A team can run Atlas from a reference Docker Compose file, with one MemPalace container per palace (embedding model pre-seeded) and the store on local block storage. [PRD 10; ADR 39 d3]
- [ ] **DEPL-02**: A team can run the same modules from reference Kubernetes manifests, with Azure AKS as the enterprise case. [PRD 10; ADR 39 d3]
- [ ] **DEPL-03**: In the server deployments the Guide is reached over HTTP routed by repository and worktree; a test with two replicas and a pod restart mid-session keeps sessions on the right replica. [ADR 31 consequences; ADR 39; Pitfall 17]
- [ ] **DEPL-04**: CI and pull-request events reach a server Atlas through `tell`. [SUMMARY Phase 13]
- [ ] **DEPL-05**: A Mac runner builds an Apple SDK facts snapshot keyed by SDK id that a server imports, and answers precise Swift questions at a commit; uncommitted files fall back to the parser tier and the answer says so. [PRD 10; ADR 33 d3; ADR 34 d7; ADR 39 d4]
- [ ] **DEPL-06**: A Linux CI job runs the reference compositions and asserts that no Mac-only binary is called. [Pitfall 17]
- [ ] **DEPL-07**: Every module can be deployed on its own, with its configuration documented. [PRD 10; ADR 39 d5]
- [ ] **DEPL-08**: The deployment docs state that developers keep a local Atlas for edit-time hooks, because a server cannot see uncommitted edits. [ADR 39 consequences]

### Opt-in Usage Counts (TELE)

- [ ] **TELE-01**: Usage counts are off by default; the installer asks once, "Would you be willing to provide…", lists exactly what is sent, says the counts are used only to improve Atlas and are never sold or shared, and defaults to No; installs that never show the installer (MCP-only, `npx`) stay off. [ADR 15 d10]
- [ ] **TELE-02**: `gsd-atlas telemetry on|off|show` changes or shows the choice; only a person can opt in, through the CLI or user-level configuration, never an agent, an MCP tool or repository configuration. [ADR 15 d8, d10]
- [ ] **TELE-03**: Usage counts are always off when `CI` is set, when `DO_NOT_TRACK=1` or when `ATLAS_TELEMETRY=0`. [ADR 15 d10]
- [ ] **TELE-04**: The weekly report holds only the ten published counts (Atlas version; OS and CPU type; Node.js major version; agent tools connected; languages and SDK sets indexed; repository size; uses per Atlas tool; answer time per tool; errors by code; rule findings raised, followed and overruled), with sizes and times as ranges, no ID of any kind, and nothing on ADR 15's never-collected list. [ADR 15 d3, d10]
- [ ] **TELE-05**: Each weekly report is written locally as readable JSON before it is sent, and kept. [ADR 15 d10]
- [ ] **TELE-06**: Reports go over OTLP/HTTP to the team's OpenTelemetry Collector, whose configuration and aggregation code are public in the repository; the collector drops anything not on the list, keeps no IP addresses or access logs, deletes raw files within ADR 15's retention limit and publishes totals only. [ADR 15 d10]
- [ ] **TELE-07**: Telemetry and update checks of libraries Atlas runs (codegraph; MemPalace's model runtime) follow the same answer and stay off unless the person opted in; a network-denied test asserts nothing leaves when off. [ADR 15 d10; Pitfall 21]
- [ ] **TELE-08**: The published list in the repository matches what `telemetry show` prints (checked in CI), and a newly added count stays off for an existing opt-in until the person opts in again. [ADR 15 d10]

### Success Measures (MEAS)

- [x] **MEAS-01**: Local Metrics records verdicts (`proceed`, `redirect`, `escalate`), findings followed and overruled, `unchecked` counts, shadow-back-end disagreements and grilling lookups against questions, with no source text, paths, symbols or prompts, and a Metrics write failure never blocks an answer. [ADR 14 amendment; ADR 34 d5]
- [ ] **MEAS-02**: `gsd-atlas status` reports per repository the PRD section 12 measures Atlas can count: completeness against the request checklist, vague points that reached code unresolved, rules followed when first written, wrong-platform API use reaching a commit, dismissed findings, work that does not complete for a reason Atlas should have answered, and memory questions answered with a cited source. [PRD 12]
- [ ] **MEAS-03**: Reverted pull requests are counted from GitHub events, and each is marked when Atlas held a rule or finding that covered the reverted change. [PRD 12.5]
- [ ] **MEAS-04**: The share of wrong blocks of a rule can be measured on the user's machine: past commits are judged under today's rules, a seeded random sample of the blocks is read by two readers who do not see each other's answers, against a written definition of wrong that keeps blocks "as written, but harmless" apart, a person settles the differences and reads some of the blocks on which two agent sessions agreed, and a report gives both shares with their intervals and per 1,000 commits; it is evidence for `review` (IMPR-02, IMPR-04) and never a gate. [ADR 55; PRD 4.7, 12.6]

### Evaluation (EVAL)

These run the evaluations and record the evidence for the Open GSD team's decision. None of them makes the decision.

- [ ] **EVAL-01**: Run the evaluation of the alpha indexer against codegraph (PRD 14.2 item 1) and record the evidence for the team's decision: the shadow comparison on gsd-core at a recorded commit, by question kind, against the TypeScript compiler tier and, for "who uses this name?", the files that import the name as read from their import and `require` lines (ADR 60 decision 9) as references, reporting agreement, gaps, freshness catch-up in events, database size and peak memory per worktree, and whether codegraph's `sync` works on a database seeded from a sibling worktree; the Swift and Objective-C half runs on the private Apple validation app on a Mac with only the outcome reported here. The routing table is not changed until the team decides. [PRD 6.4, 14.2; ADR 34; SUMMARY Phases 6, 9]
- [ ] **EVAL-02**: Run the evaluation of linked projects (PRD 14.2 item 2) and record the evidence for the team's decision: instrument whether cross-repository questions are asked, and spike the smallest option (search-only fan-out across the gsd-atlas and gsd-core palaces from a user-level workspace declaration), measured by memory questions answered with a cited source; shared decisions, shared rules and cross-repository blast radius are described for the team, not built. [PRD 4.6, 14.2; SUMMARY Phase 7]
- [ ] **EVAL-03**: Run the evaluation of the server store for teams (PRD 14.2 item 3) and record the evidence for the team's decision: compare per-repository SQLite on block storage, a server database as a second Fact Store implementation, and the hybrid (server database only for leases and the session ledger) in the Docker Compose and Kubernetes deployments, against criteria the team chooses. [PRD 9, 14.2; ADR 39 d6; SUMMARY Phase 13]
- [ ] **EVAL-04**: A new evaluation is designed with the Open GSD team around what it wants Atlas to do (make an agent follow the environment's rules while building a real feature, on gsd-core and on the private Apple validation app) before any gate is added; until the team agrees what a gate tests, no phase adds one. [PRD 13]
- [ ] **EVAL-05**: Run the commit cases (ADR 60) and record the evidence beside EVAL-01's: first the eight published commits of issue 60 reproduce their author's lists; then past commits of gsd-core and of this repository, up to a recorded commit of each, show the change to the code file with the most changed lines that is no test and ask which other existing files have to change with it; a person reads the keys of the first twenty cases, and the files taken out as generated, before any number is reported; `touch` over the alpha back-end, `touch` over codegraph, co-change alone and a text search answer the same cases, none able to see the commit or any later one; one written rule, the same for both back-ends, turns a `touch` into a ranked list of files; the report gives for each answerer the share of the key's code files, apart from its documents and data, among the first 5, 10 and 20 with 95% intervals, tests apart, the files named that were not in the commit, how often one found more than another and what could not be answered; no model takes part, nothing from the repository is run, the user's working tree is not touched and no number is a gate; the co-change answerer does not deliver COCH-01. [ADR 60; PRD 4.4, 4.5, 14.2]

## Future Requirements

Acknowledged and deferred past v0.2. Not in the current roadmap.

### Style Fingerprint

- **STYL-01**: A description of how a repository writes code, as a prose-interpreted Rulebook source served as guidance until a person signs it, offered to gsd-core's `pattern-mapper` as an input. Third in team order (PRD 4.8); research places it after v0.2 because it overlaps `pattern-mapper` (FEATURES; SUMMARY open question 10 asks the team).

### Autonomy

- **AUTO-01**: Autonomy levels above the default, letting Atlas apply chosen kinds of change itself (for example refreshing exact facts from a canonical source). Needs a track record of approved proposals first (FEATURES, PRD 4.7).

### Host Adapters

- **HOOK-01**: A Grok Build (formerly Cursor) hook adapter, after its renamed hook surface and pre-edit coverage are re-checked; it fails closed on malformed output, so it needs its own fixtures (FEATURES; SUMMARY open question 9).

### Team Scale

- **SHRD-01**: A shared lease store and a shared session ledger for multi-machine coordination and Guide replicas without sticky routing. Hypothetical seams until the team-store evaluation (EVAL-03) reports (ADR 30 d5).
- **TSTO-01**: A server database Fact Store implementation, if the team decides for it after EVAL-03.
- **LINK-01**: Linked projects (shared decisions, shared rules, cross-repository blast radius or search), if the team decides for it after EVAL-02.

### Code History

- **COCH-01**: Co-change ("which files tend to change together", PRD 4.5) as a history answer and ranked inside `touch`. Useful, not needed for block and redirect (FEATURES).

### Memory

- **MPRB-01**: Rebuild MemPalace's small core (action log, fact timeline, verbatim records, search, capture hooks) behind the Memory port as a third adapter, only if running MemPalace beside Atlas becomes a problem (team direction, PRD 6.3).

### Languages and Platforms

- **LANG-01**: More SDK providers and languages through the same provider seam (PRD 9 item 3).
- **WIN-01**: Windows as a blocking CI platform (postponed past the initial alpha, decision 2026-10-18).

### Compilers and Very Large Repositories

- **CMPT-01**: Compute compiler answers once: reuse a file's stored set without asking the compiler when nothing that could change it has changed (the file, the files it can reach through imports, global declarations, the configuration). Built only if measurement after MAP-18 shows that the time matters, and compared with the compiler's own answers first, because a missed input gives a wrong answer that looks certain (ADR 65 section 5 step 2).
- **SCAL-01**: Very large repositories, bounded by project: the grammar tier covers the repository and the compiler loads only the projects a question touches. It starts with measurements at 20,000 and 200,000 files on a repository the team chooses (ADR 65 open question 3); no evaluation item covers these sizes (EVAL-01 runs on gsd-core, EVAL-03 compares team stores), and the numbers are never a gate (ADR 65 section 6).
- **POOL-01**: Several compilers: each reserves what its project needs, by its last measured size, instead of the whole memory budget, and the one to end is chosen by weighing last use against the time to build it again. Not designed further before SCAL-01's numbers exist (ADR 65 section 6).

## Out of Scope

Explicitly excluded, with the reason.

| Feature | Reason |
|---------|--------|
| Shipping any SDK or rules corpus | Team direction: "never ship a corpus, built from developers tools only" (PRD 8); Apple's site terms bar redistribution |
| The retired registered evaluation, its gates and corpora as success measures or gates | Retired by the team: "it wasn't testing what I wanted just wasting resources" (PRD 11, 13) |
| Time-based success measures, targets or estimates | Success is never time-bound (PRD 3.9, 12) |
| Pinning Atlas to a version of gsd-core or Warden, either way | They meet at published interfaces only (PRD 3.4) |
| Memtrace code | Closed and paid; ideas only (PRD 6.3) |
| A fork or vendored copy of codegraph | Only if its licence changes, then from its last MIT release (PRD 6.3, answer 1) |
| Merging codegraph's facts into Atlas's store or re-implementing its resolver | A fork without the name over a schema that changes often (ADR 34 d3) |
| Exposing graph back-end ids to callers | Memory links break silently when a back-end changes (ADR 34 d9) |
| Declaring the alpha-versus-codegraph winner up front | PRD 14.2 keeps it an evaluation (EVAL-01) |
| Enforcement modes per surface or deployment | Team direction: "block and redirect to appropriate path, always. does not differ" (answer 7) |
| Fail-closed hooks when Atlas is unreachable | Team direction is fail open, with pre-commit and CI as the backstop (ADR 31 d8) |
| Blocking reads or searches | Not a rule break; invites dismissed findings (FEATURES 4.3) |
| Linters in the pre-edit hook | Breaks the hot path; the `full` lane runs them at commit and in CI (ADR 32 d8) |
| Gating on whether the agent asked first | Judge the change, not the ledger (ADR 31 d5) |
| Rules as prompt text (`CLAUDE.md`, `AGENTS.md`, editor rules, skill bodies) | Guidance only, which agents ignore; rules live in OKF and the store (PRD 7) |
| Model-judged blocking of guidance rules | Non-deterministic blocks erode trust; guidance never blocks (ADR 32 d4) |
| Auto-confirming the proposed profile, or writing it into agent instruction files | Blocks would start on a guessed profile; two sources of truth drift (FEATURES 4.1) |
| Atlas changing stable prose-interpreted or business rules on its own | A person approves (PRD 3.7, 4.7; ADR 37 d5) |
| Atlas running its own interview inside a gsd-core session, or a second numeric ambiguity gate | Duplicates gsd-core's `spec-phase` and `discuss-phase`; the planner owns grilling (answer 9) |
| Model-written summaries replacing verbatim decisions | Loses the verbatim source the team asked for (PRD 4.6) |
| Cross-repository memory by default | Team direction: per repository; linking is an evaluation (answer 3, 6) |
| Recording every working-tree save as a history episode, or a separate history store | Heavy hot-path writes; git already holds history (FEATURES 4.5) |
| Hard locks that wait or queue; agent-judged conflict resolution that applies itself | Deadlocks and stalled swarms; conflicts escalate to the planner or a person (FEATURES 4.8) |
| A separate review module or a bot posting review comments | Overlaps Warden, which consumes Atlas's verdicts (PRD 4.8, 7) |
| Planning or building Warden features | Warden is a consumer of Atlas's published verdicts only (PRD 7) |
| Code, results, store, palace or diagnostics data from the private Apple validation app in this repository | It is a private, closed-source app (PRD 5) |
| Upstream telemetry or update checks on by default | Opt-in only (ADR 15 d10; PRD 6.3) |
| Hosted analytics products, docs-site analytics, any install or machine ID | Rejected in ADR 15 and the team's telemetry decisions |
| A constantly running Improver scheduler | Fails the deletion test if it only calls other modules (ADR 37 consequences) |

## Traceability

Which phases cover which requirements. Each v0.2 requirement maps to exactly one phase of `ROADMAP.md`.

| Requirement | Phase | Status |
|-------------|-------|--------|
| FOUND-01 | Phase 4 | Complete |
| FOUND-02 | Phase 4 | Complete |
| FOUND-03 | Phase 4 | Complete |
| FOUND-04 | Phase 4 | Complete |
| FOUND-05 | Phase 6 | Pending |
| FOUND-06 | Phase 5 | Complete |
| FOUND-07 | Phase 4 | Complete |
| FOUND-08 | Phase 6 | Pending |
| FOUND-09 | Phase 6 | Complete |
| PROF-01 | Phase 4 | Complete |
| PROF-02 | Phase 9 | Pending |
| PROF-03 | Phase 4 | Complete |
| PROF-04 | Phase 4 | Complete |
| PROF-05 | Phase 4 | Complete |
| PROF-06 | Phase 5 | Complete |
| PROF-07 | Phase 4 | Complete |
| SDK-01 | Phase 5 | Complete |
| SDK-02 | Phase 5 | Complete |
| SDK-03 | Phase 5 | Complete |
| SDK-04 | Phase 9 | Pending |
| SDK-05 | Phase 9 | Pending |
| SDK-06 | Phase 9 | Pending |
| SDK-07 | Phase 5 | Complete |
| SDK-08 | Phase 9 | Pending |
| SDK-09 | Phase 9 | Pending |
| SDK-10 | Phase 10 | Pending |
| RULE-01 | Phase 5 | Complete |
| RULE-02 | Phase 5 | Complete |
| RULE-03 | Phase 5 | Complete |
| RULE-04 | Phase 5 | Complete |
| RULE-05 | Phase 5 | Complete |
| RULE-06 | Phase 5 | Complete |
| RULE-07 | Phase 5 | Complete |
| RULE-08 | Phase 5 | Complete |
| RULE-09 | Phase 10 | Pending |
| RULE-10 | Phase 10 | Pending |
| RULE-11 | Phase 5 | Complete |
| RULE-12 | Phase 5 | Complete |
| RULE-13 | Phase 5 | Complete |
| RULE-14 | Phase 5 | Complete |
| RULE-15 | Phase 5 | Complete |
| RULE-16 | Phase 5 | Complete |
| GUIDE-01 | Phase 4 | Complete |
| GUIDE-02 | Phase 4 | Complete |
| GUIDE-03 | Phase 4 | Complete |
| GUIDE-04 | Phase 4 | Complete |
| GUIDE-05 | Phase 5 | Complete |
| GUIDE-06 | Phase 5 | Complete |
| GUIDE-07 | Phase 4 | Complete |
| GUIDE-08 | Phase 5 | Complete |
| GUIDE-09 | Phase 5 | Complete |
| GUIDE-10 | Phase 7 | Pending |
| GUIDE-11 | Phase 4 | Complete |
| GUIDE-12 | Phase 4 | Complete |
| GUIDE-13 | Phase 5 | Complete |
| GUIDE-14 | Phase 4 | Complete |
| GUIDE-15 | Phase 4 | Complete |
| GUIDE-16 | Phase 4 | Complete |
| INTG-01 | Phase 5 | Complete |
| INTG-02 | Phase 6 | Pending |
| INTG-03 | Phase 6 | Pending |
| INTG-04 | Phase 8 | Pending |
| INTG-05 | Phase 8 | Pending |
| INTG-06 | Phase 4 | Complete |
| INTG-07 | Phase 9 | Pending |
| MAP-01 | Phase 6 | Complete |
| MAP-02 | Phase 6 | Pending |
| MAP-03 | Phase 6 | Pending |
| MAP-04 | Phase 6 | Pending |
| MAP-05 | Phase 6 | Pending |
| MAP-06 | Phase 6 | Pending |
| MAP-07 | Phase 6 | Pending |
| MAP-08 | Phase 6 | Pending |
| MAP-09 | Phase 6 | Complete |
| MAP-10 | Phase 6 | Pending |
| MAP-11 | Phase 9 | Pending |
| MAP-12 | Phase 10 | Pending |
| MAP-13 | Phase 6 | Pending |
| MAP-14 | Phase 6 | Complete |
| MAP-15 | Phase 6 | Complete |
| MAP-16 | Phase 6 | Complete |
| MAP-17 | Phase 6 | Complete |
| MAP-18 | Phase 6 | Complete |
| MAP-19 | Phase 6 | Complete |
| MAP-20 | Phase 6 | Complete |
| HIST-01 | Phase 6 | Complete |
| HIST-02 | Phase 6 | Complete |
| HIST-03 | Phase 6 | Complete |
| HIST-04 | Phase 6 | Complete |
| HIST-05 | Phase 7 | Pending |
| MEM-01 | Phase 7 | Pending |
| MEM-02 | Phase 7 | Pending |
| MEM-03 | Phase 7 | Pending |
| MEM-04 | Phase 7 | Pending |
| MEM-05 | Phase 7 | Pending |
| MEM-06 | Phase 7 | Pending |
| MEM-07 | Phase 7 | Pending |
| MEM-08 | Phase 7 | Pending |
| MEM-09 | Phase 7 | Pending |
| MEM-10 | Phase 7 | Pending |
| MEM-11 | Phase 7 | Pending |
| MEM-12 | Phase 7 | Pending |
| GRILL-01 | Phase 8 | Pending |
| GRILL-02 | Phase 8 | Pending |
| GRILL-03 | Phase 8 | Pending |
| GRILL-04 | Phase 8 | Pending |
| GRILL-05 | Phase 8 | Pending |
| GRILL-06 | Phase 8 | Pending |
| GRILL-07 | Phase 8 | Pending |
| GRILL-08 | Phase 8 | Pending |
| GRILL-09 | Phase 8 | Pending |
| IMPR-01 | Phase 11 | Pending |
| IMPR-02 | Phase 11 | Pending |
| IMPR-03 | Phase 11 | Pending |
| IMPR-04 | Phase 11 | Pending |
| IMPR-05 | Phase 11 | Pending |
| IMPR-06 | Phase 11 | Pending |
| COORD-01 | Phase 12 | Pending |
| COORD-02 | Phase 12 | Pending |
| COORD-03 | Phase 12 | Pending |
| COORD-04 | Phase 12 | Pending |
| COORD-05 | Phase 12 | Pending |
| COORD-06 | Phase 12 | Pending |
| COORD-07 | Phase 12 | Pending |
| COORD-08 | Phase 5 | Complete |
| COORD-09 | Phase 12 | Pending |
| DEPL-01 | Phase 13 | Pending |
| DEPL-02 | Phase 13 | Pending |
| DEPL-03 | Phase 13 | Pending |
| DEPL-04 | Phase 13 | Pending |
| DEPL-05 | Phase 13 | Pending |
| DEPL-06 | Phase 13 | Pending |
| DEPL-07 | Phase 13 | Pending |
| DEPL-08 | Phase 13 | Pending |
| TELE-01 | Phase 11 | Pending |
| TELE-02 | Phase 11 | Pending |
| TELE-03 | Phase 11 | Pending |
| TELE-04 | Phase 11 | Pending |
| TELE-05 | Phase 11 | Pending |
| TELE-06 | Phase 11 | Pending |
| TELE-07 | Phase 11 | Pending |
| TELE-08 | Phase 11 | Pending |
| MEAS-01 | Phase 5 | Complete |
| MEAS-02 | Phase 8 | Pending |
| MEAS-03 | Phase 7 | Pending |
| MEAS-04 | Phase 8 | Pending |
| EVAL-01 | Phase 6 | Pending |
| EVAL-02 | Phase 7 | Pending |
| EVAL-03 | Phase 13 | Pending |
| EVAL-04 | Phase 8 | Pending |
| EVAL-05 | Phase 6 | Pending |

**Coverage:**
- v0.2 requirements: 151 total
- Mapped to phases: 151
- Unmapped: 0

## Definition of Done

Milestone v0.2 is done when every v0.2 requirement above is verified, and when Atlas, used on gsd-core and (outcome reported only) on the private Apple validation app, counts and reports the PRD section 12 measures so the Open GSD team can read them:

1. **Code completeness:** every feature and enhancement in a feature request is delivered, checked against the request's checklist, so nothing is quietly dropped.
2. **Vagueness grilled before work starts:** vague points that reached code unresolved.
3. **Rules followed:** agent code meets the environment's rules when first written, rather than being caught later by a hook, check or reviewer.
4. **Wrong-platform API use:** deprecated, unavailable or above-target SDK calls that reach a commit.
5. **Reverted pull requests:** changes later reverted for a reason Atlas knew or should have known.
6. **Dismissed findings:** Atlas rules or verdicts that people overrule.
7. **Work that does not complete:** requests where an agent stopped or failed for a reason Atlas should have answered.
8. **Memory questions answered:** "when did this change" and "when was this decided" answered with a cited source.

No measure is time-bound, and no threshold on any measure becomes a gate until the Open GSD team agrees what the new evaluation tests (PRD 13, EVAL-04).

---
*Requirements defined: 2026-12-21*
*Last updated: 2026-12-29: FOUND-08, FOUND-09 and MAP-20 added to Phase 6*
