# gsd-atlas: Product Requirements (draft, rewritten from the start)

- **Status:** Draft for Tom's review. Atlas is alpha. Nothing in this document, the old PRD or any ADR is settled.
- **Date:** 2026-12-21
- **Replaces:** the 0.1.0 PRD (2026-10-15). The old PRD and the ADRs were read as background only.
- **Changes:** this draft is updated through pull requests as the open questions in §14 are settled.
- **How to read it:** Lines quoted in "double quotes" are Tom's words. **[I]** marks my interpretation of them, **[A]** marks an assumption I made, and **[R]** marks a research finding with its source in §15. Every open choice is collected in §14.

---

## 1. Purpose, in Tom's words

> "The goal of gsd-atlas is to be the code warden and atlas. You use it to assign the SDKs for the environment you are using, and the language rules for the code you are using."

> "While designing the application, the agents can inquire to the atlas how to do functions they're doing, and are required to follow the specs defined that the atlas provides. This is done via combination of MCP, Skills, or hooks, whatever required to keep the agent on task."

> "gsd-core is the builder, it exists already and has a model, the goal is to plug in the atlas to it to give it a full code base map. The idea being a SDK manager + code graph."

> "The next piece is agentic memory. I use PRDs and ADRs today, but agentic coding tends to ignore and not follow (this project is an example of that)."

**[I] Atlas is three things behind one interface:**

1. **The atlas (SDK and rules manager).** It knows which SDKs, platforms and languages a project targets and what the rules for them are. Those rules come from canonical sources plus the project's own and the business's rules.
2. **The map (code graph).** It knows what is in the code and what a change will touch before anyone writes it.
3. **The memory.** It knows what was done, by whom, when and why. It uses that history to answer questions and to improve itself.

When an agent asks, Atlas is the warden: its answer is the rule the agent must follow.

## 2. Who uses it

- "Any AI Agent uses it, gsd-core is just the builder we support if they want it, they can use atlas standalone, but our focus is to enable gsd-core."
- **[I]** Atlas works standalone with any agent that speaks MCP or runs skills and hooks (Claude Code, Codex, Cursor, Xcode's built-in agents). gsd-core is the first-class integration and the one whose needs set priorities.
- People use it too. They set the environment, write or approve rules, approve Atlas's own changes, and ask the memory questions such as "when did this change?" and "when was this decided?".

## 3. Principles

1. **Alpha, nothing settled.** Decisions are proposals until Tom accepts them. Documents must not say otherwise.
2. **OKF is the documentation engine, and it is central.** Rules, decisions and business standards are written as Open Knowledge Format concepts (Markdown with YAML frontmatter). People who are not developers can read them, and Atlas can check against them. **[A]** Business rules are authored in OKF too; Tom didn't restate this for rules.
3. **Don't reinvent, and don't break when upstream changes.** "I do not want to waste time re-inventing it", and no "conflicts and branching or changes in upstream cause breakage". Adopt existing open-source code where its licence allows, and evaluate each upstream release before taking it.
   - **Breakage, in Tom's words:** "a breakage is 'this feature went away' or 'this feature was completely rewritten'".
   - **Not breakage:** "a token for security is not a breakage". The same goes for other security changes.
   - **Local models are fine:** "I'm perfectly fine using an embedded model that isn't a cost."
4. **Never pinned to gsd-core or Warden.** The three are developed in parallel. They meet at published interfaces (MCP tools, OKF concepts, hook contracts), never at a fixed version of each other.
5. **Canonical sources.** "Rules are created and interpreted from canonical sources (developer.apple.com). Xcode MCP, and other sources." Network access is allowed ("no-network isn't a rule it was a misinterpretation").
6. **Enforcer when asked.** "If it's inquired, its the enforcer. Warden and gsd-core have their own enforcement mechanisms as well." Atlas doesn't need to be the only gate.
7. **A person approves by default.** Atlas's own changes to rules, skills or memory need approval, unless the user grants more autonomy (§6.7).
8. **Flexible deployment.** It runs as one person's local tool or as an enterprise service on Azure AKS, with modular subsystems (§10).
9. **Success is never time-bound** (§12).

## 4. Requirements by capability

### 4.1 Environment profile (the "assign the SDKs" step)

- A project declares its environment. That covers platforms and SDKs (for example macOS, iOS, iPadOS and watchOS "as your app needs"), deployment targets, languages and their levels, and the rule packs that apply (Apple HIG for those platforms, the App Store Review Guidelines, the team's standards).
- Atlas proposes a profile from the project's own files and the installed toolchain. The person confirms it. For example:
  - Xcode project settings and `SDKSettings.json`;
  - `package.json` `engines`, `tsconfig` `target`/`lib`, `.nvmrc`.
- The profile is an OKF concept in the repository, so it is reviewable and versioned with the code. **[A]**
- The profile decides which facts and rules every answer uses. An agent working on an iOS 18 target never gets told to use an iOS 27-only API without an availability guard.

### 4.2 Rules: sources, kinds and lifecycle

**Sources** (see §8 for how each is pulled):

| Source | What Atlas gets from it |
|---|---|
| Apple developer documentation | Symbols, availability (introduced, deprecated, with replacement) per platform |
| Human Interface Guidelines | Per-platform guidance with dated change logs |
| App Store Review Guidelines | Numbered guidelines, cited by number |
| Privacy manifest required-reason codes | Machine-readable reason codes |
| Local SDK files | `SDKSettings.json`, `.swiftinterface`, symbol graphs |
| Xcode MCP | Doc search, build diagnostics, tests, previews |
| TypeScript side | Node API stability data, TypeScript lib files and handbook, typescript-eslint metadata |
| Swift side | swift.org guidelines, SwiftLint and swift-format rule catalogues |
| The project's and business's own rules | "Think business rules if being used in a corporate environment, standards that must be followed" |

**Kinds of rule** **[I]**:

- **Fact rules** are checkable from data. Examples: "this API needs iOS 17", "this API is deprecated, use X", "this API category needs a privacy reason code", "this Node API is experimental".
- **Check rules** are deterministic checks that Atlas runs, or that it maps to a linter rule and runs through it.
- **Guidance rules** are judgement-level advice (most of the HIG). Atlas serves them as cited guidance when asked, and can't prove them from code alone.

**Every rule carries:**

- its source and the version or date it was read;
- the platforms and environments it applies to;
- a status (draft, stable, deprecated, superseded);
- who verified it;
- how it is enforced (answer, hook, check, linter).

**Lifecycle:**

- Rules drawn from canonical sources refresh when the source changes. Apple pages carry change logs and `Last-Modified` headers [R].
- A changed source puts its derived rules back up for review, and nothing silently changes meaning.
- Business rules change only by a person's edit or approval.

### 4.3 Ask, then follow (the warden role)

- Agents ask Atlas how to do a thing in this environment. Example: "present a sheet on iOS and macOS with SwiftUI at our targets". The answer is the rule set, the facts behind it and citations.
- "Required to follow the specs" is held by layers. **[I]** Each is optional and configurable:
  1. **MCP answers** state the rules as requirements, not suggestions.
  2. **Skills** tell the agent when to ask (before planning, before editing a file, before using an SDK symbol).
  3. **Hooks** check at the moments agents skip: before an edit is written, before a commit, at session start and before compaction. A hook can block, warn or log, as the user sets it.
  4. **Checks after the fact** (lint and build) catch what slipped through, and the result goes to memory.
- Atlas is the enforcer for what it was asked. Warden and gsd-core may enforce on their own as well. Atlas publishes its rules and verdicts so they can reuse them, and doesn't require them to.

### 4.4 Code graph (the map)

Before an agent starts a request, Atlas must be able to answer what is affected:

- definitions, references, calls, imports, inheritance and conformance;
- routes linked to their handlers;
- **blast radius:** callers and dependents up to a set depth;
- **affected subsystems and affected tests;**
- circular imports and dead code;
- which SDK symbols the code uses, and whether each one fits the environment profile (deprecated, above the deployment target, missing a privacy reason).

The graph must also:

- stay current as files change, on every branch and worktree, cheaply enough to run all day;
- be precise for Swift on a Mac, using the compiler's index through sourcekit-lsp/IndexStoreDB. Use a parser-based graph where a build isn't possible (Linux CI, unbuildable code) and say which tier answered. **[R]** neither codegraph nor Memtrace models Apple SDK symbols.

### 4.5 Code history

These are taken from Memtrace's ideas, not its code:

- "When did this change?" for a symbol, file or rule, across commits.
- Which files tend to change together (co-change).
- What changed since a given commit or session, and the evolution of a symbol over time.
- Answers link back to the decisions and activity that explain them (§4.6).

### 4.6 Agent memory (activity and decisions)

- "Share memory for actions taken so past issue/triage/pr by agents and humans can be reviewed for diag or finding reasons. When did this change? When was this decided? That type of questions."
- **What it records** **[I]**:
  - the actions of agents and people: sessions, issues, triage, pull requests, reviews, rule changes and approvals;
  - the decisions taken along the way, kept verbatim with their source;
  - a timeline of when each fact became true and when it stopped.
- **Where it lives:** MemPalace, running beside Atlas as its own MCP server. Tom: "run it beside for now, we'll rebuild if it becomes a problem."
  - **MemPalace keeps:** verbatim records, a timeline of facts with "valid from / valid to", the event log and hybrid search.
  - **Atlas keeps:** the links between MemPalace's records and its own code, rule and decision facts. So "when was this decided?" can lead from a symbol to the decision and the activity behind it.
- **Capture:** MemPalace's own hooks in Claude Code, Codex and Cursor (session end and before compaction). Atlas adds GitHub events (issues, triage, pull requests, reviews) and explicit "record this decision" calls, written into MemPalace over MCP. **[I]**
- **Search:** MemPalace's keyword plus vector search, with an embedded local model, so there is no per-use cost.
- **Scope:** "Not shared across repos by default, can link 'similar projects' like we would probably link gsd-atlas and gsd-core together possibly, I'm not sure on the use case there." Memory is per repository by default. Linking projects is an opt-in (open question 14.6).
- **Decisions as OKF:** a decision recorded in memory can be promoted to an OKF Decision concept after a person approves it. That way PRDs and ADRs become something Atlas checks against, not files agents ignore.

### 4.7 Self-improvement

- Atlas reviews its activity memory and proposes improvements. Examples:
  - a rule agents keep breaking, which needs a hook;
  - a question asked often, which needs a skill;
  - a source that changed;
  - a finding people keep dismissing, which means the rule may be wrong.
- "User configurable, must approve everything to allow self resolution as with varying levels of autonomy granted."
  - **Default:** a person approves every change.
  - **Higher levels** let Atlas apply chosen kinds of change itself, for example refreshing facts from a canonical source. Every change it makes is recorded in memory and can be reversed.
- Stable rules and business rules never change without a person. **[A]**

### 4.8 Other Memtrace ideas (priority is an open question)

- **Style fingerprint:** a description of how this repository writes code, served to agents so new code matches.
- **Code review:** Atlas's rules and graph applied to a change or pull request. **[I]** This overlaps Warden; Atlas would supply verdicts and Warden would act on them.
- **Coordination across agents:** intents, leases and conflict warnings when several agents work in one repository. MemPalace has an event log for this [R].

### 4.9 Grilling the spec, and completeness

Before a feature request is built, Atlas grills it for vagueness, in the style of Matt Pocock's `grill-with-docs` skill (github.com/mattpocock/skills, MIT). That skill loads `grilling` and `domain-modeling`.

**[R] How grilling works there:**

- The plan is mapped as a design tree.
- Each round asks every question whose prerequisites are already settled. Each question is numbered and comes with a recommended answer.
- Facts are looked up rather than asked.
- Decisions go to the person.
- Fuzzy terms are sharpened into a glossary, and decisions are recorded as they settle.

**Atlas's version** **[I]**:

- **Questions get asked.** They go to the person (or to gsd-core's planning step, which asks the person), with Atlas's recommended answer and the environment's rules as context.
- **Unanswered questions get researched.** Where no answer comes, Atlas researches the point (code graph, memory, canonical sources) and reports the pitfalls and the issues that need resolution. It doesn't silently guess.
- **What settles goes into OKF.** Answers and decisions become OKF concepts, such as Decisions and glossary terms, linked to the request.
- **The request becomes a checklist.** Its list of features and enhancements is what completeness (§12) is checked against when the work is delivered.

## 5. First environments

"Do both, the Apple is a heavier lift than typescript, and want to test the full sdk set."

1. **TypeScript, with gsd-core as the first real codebase.** Node, TypeScript lib levels, `@types` packages, and gsd-core's own conventions and decisions as OKF rules.
2. **Apple, with the full SDK set.** macOS, iOS, iPadOS, watchOS, tvOS and visionOS, as the project's profile selects. Includes HIG per platform, App Store Review Guidelines, privacy manifest reasons, Swift and Objective-C code, and Xcode MCP integration. **[A]** It is proven on a real multi-platform app; which app is an open question (14.8).

## 6. Build or adopt (research, 2026-12-21)

Tom's question 4: "I don't know yet, research the options. Since code is MIT we can, I am not married to a particular code base and not against using existing but don't want to have conflicts and branching or changes in upstream cause breakage, but I do not want to waste time re-inventing it."

### 6.1 What each project offers [R]

| | codegraph | MemPalace | Memtrace |
|---|---|---|---|
| Licence | MIT | MIT | Closed (proprietary EULA), paid tiers |
| Runtime | TypeScript, Node's built-in SQLite, tree-sitter wasm (optional Rust kernel) | Python 3.10+, ChromaDB; about 0.5 GB install plus a 30–300 MB model | Hosted/closed binary |
| Library API | Yes: `CodeGraph` class, about 100 methods | MCP (47 tools), CLI, Python import | n/a |
| Health | Active (149 commits in Nov). One author wrote 237 of the last 256 commits. Schema v17, and the MCP surface was reshaped several times. Usage tracking on by default. A "Pro" waitlist suggests a paid tier. | Very active, many contributors, but one maintainer wrote 1,730 of 2,937 commits. 316 issues and 445 PRs open. Most releases list behaviour changes in upgrade notes. 3.13.0 is dated Dec 19 in the changelog but not yet released. Some benchmark claims were retracted in April 2026. | n/a |
| Code graph | Yes: 23 node kinds, about 37 languages, impact, affected tests, cycles, routes, dead code. Swift full, Objective-C partial, Swift↔ObjC bridging. | No: code is stored as text chunks only | Yes |
| Semantic search | No (name search only) | Yes (hybrid keyword and vector) | Yes |
| History over time | No | Yes for memories (validity windows, timeline), not for code commits | Yes (episodes, time travel, co-change) |
| Decision memory | No | Partly (decisions as facts and triples) | Yes ("Cortex": decisions, bans, contracts, checked against code) |
| Style fingerprint | No | No | Yes |
| Code review | No | No | Yes |
| Multi-agent coordination | No | Yes (event log, per-agent diaries, shared hub) | Yes (intents, leases, conflicts) |
| Apple SDK symbols | No | No | No |

### 6.2 The ways to bring code in, against Tom's two constraints

| Option | Upstream breakage | Reinvention | Verdict |
|---|---|---|---|
| Depend on the package as is | Depends on how upgrades are checked; an adapter and a locked version lower it (open, 14.2) | None | **Chosen for codegraph, with feedback upstream and a fork as the worst case** |
| Vendor a copy | None until you want fixes, then manual merges | None | Becomes a fork without saying so |
| Fork | Atlas owns every merge ("branching") | None | Only if upstream is abandoned or goes closed; MIT keeps this door open |
| Run it beside Atlas as its own MCP server or process | Tool names and arguments can change; also a second runtime to install | None | **Chosen for MemPalace, for now** |
| Rebuild | None | Yes | Fallback for MemPalace if it becomes a problem; Atlas's own job for the Memtrace ideas |

### 6.3 Direction

1. **codegraph: use it, evaluate it and upgrade as we go.** Tom (2026-12-21): "not sure on wrapping codegraph, would like to evaluate and upgrade as we go, we can provide feedback and worst case fork it if it changes."
   - Atlas takes codegraph's releases as they come, after checking each one, and sends problems and fixes upstream as feedback.
   - If upstream changes in a way that breaks Atlas, or moves features to a paid tier, Atlas forks it (MIT allows this).
   - Usage tracking is switched off in Atlas's use. **[A]**
   - Whether Atlas wraps codegraph behind its own adapter, and whether it locks a version between upgrades, are open (14.2).
2. **MemPalace: run it beside Atlas over MCP, for now.** Tom (2026-12-21): "run it beside for now, we'll rebuild if it becomes a problem."
   - Atlas talks to MemPalace through its MCP tools and keeps the links to its own code and rule facts.
   - Each MemPalace release is evaluated the same way as codegraph's, against Tom's definition of breakage (§3).
   - **[R] Breakage by that definition so far:**
     - v3.11 removed a pair of entity "research" calls;
     - v3.10 replaced one command option;
     - the unreleased 3.13.0 notes remove nothing.

     None of these touch the log, timeline, hooks or search Atlas uses.
   - **Runtime:** Python and ChromaDB with an embedded model. On a server it runs as its own container in the Docker Compose and Kubernetes deployments.
   - **If it becomes a problem, rebuild its small core in Atlas.** That core is the action log, the fact timeline, verbatim records, search and the transcript hooks.
3. **Memtrace: take ideas only.** Decision checks, code history, style fingerprint, review and coordination are Atlas's own build. They are the heart of the warden role, so building them is the work itself, not reinvention.
4. **Swift precision** comes from Apple's open-source sourcekit-lsp/IndexStoreDB on a Mac. codegraph's parser-based Swift graph serves everywhere else.

### 6.4 Still to decide

See 14.1–14.4: codegraph vs the alpha's own indexer, how codegraph upgrades are checked, how MemPalace's palaces map to repositories, and the Swift back-end.

## 7. Integrations

- **MCP server:** the main surface for any agent.
- **Skills:** process only (when to ask Atlas, how to record a decision). Facts and rules live in OKF and the store, not in skill text. **[A]**
- **Hooks:** Claude Code, Codex and Cursor; git hooks; and a gsd-core hook contract.
- **Xcode:** Atlas installs as an MCP server plus skills into Xcode's agent configuration, and calls Xcode's own MCP (`xcrun mcpbridge`) for doc search, build diagnostics, tests and previews [R].
- **gsd-core:** first-class. Atlas answers its planning and pre-edit questions, and receives its activity. They are never pinned to each other's versions.
- **Warden:** consumes Atlas's rules and verdicts through the same published interfaces. It is not developed by or against Atlas.
- **GitHub (and GitHub Enterprise):** issues, triage, pull requests and reviews flow into memory.

## 8. Canonical sources: what and how [R]

| Source | How Atlas gets it | Freshness | Terms |
|---|---|---|---|
| Apple docs | JSON behind every page: `developer.apple.com/tutorials/data/documentation/<path>.json`, plus framework index trees. Holds availability per platform, deprecation messages and Swift USRs. | `Last-Modified`/`ETag`, so cheap re-checks | Apple's site terms forbid copying or redistributing. Fetch on the user's machine; store facts, IDs and links; quote briefly. Undocumented API, so it can change |
| HIG | Same JSON pattern, `tutorials/data/design/human-interface-guidelines/<page>.json`. Per-platform sections and a dated change log on each page. | Change-log dates | Same as docs |
| App Store Review Guidelines | HTML, numbered anchors | Page date | Same; cite by number |
| Privacy required-reason codes | Docs JSON (`nsprivacyaccessedapitypereasons`) | As docs | Same |
| Xcode MCP | `xcrun mcpbridge` (Xcode 26.3+), with Xcode running and the project open | Live | Local use |
| Local SDKs (Mac) | `xcrun --show-sdk-path`; `SDKSettings.json`, `.swiftinterface`, `swift-symbolgraph-extract` | Matches the installed Xcode exactly | Local use, no redistribution |
| swift.org guidelines | Website repository | Git | Apache-2.0, can be stored with attribution |
| SwiftLint, swift-format | Rule catalogues | Releases | MIT, Apache-2.0 |
| Node | `nodejs.org/api/all.json` (stability index, added and deprecated per version) | Per release | Permissive |
| TypeScript | `lib.*.d.ts` from the installed compiler; handbook | Per release | CC BY 4.0 for the handbook |

**[I]** Atlas never ships a pre-built Apple corpus. Each installation builds its own from Apple's sources, on its own machine.

## 9. Architecture (modular)

**Subsystems** **[I]**. Each sits behind a published interface so it can be replaced or deployed separately:

1. **Store:** facts, graph, rules and memory. SQLite locally, with an interface that allows a server database for teams. **[A]**
2. **Graph back-ends:** codegraph (upgraded as we go), the precise Swift tier (sourcekit-lsp/IndexStoreDB), the TypeScript compiler tier, and the alpha's own tiers where they win (§11).
3. **SDK providers:** Apple (web JSON plus local SDK) and Node/TypeScript, then more languages through the same provider interface.
4. **Rules engine:** OKF reader; fact, check and guidance rules; linter bridges.
5. **Memory:** MemPalace beside Atlas over MCP (action log, timeline, verbatim records, search, capture hooks), plus Atlas's own links from those records to code, rules and decisions.
6. **Improver:** reviews memory, proposes changes, applies them per the autonomy level.
7. **Surfaces:** MCP server, CLI, skills, hooks, Xcode integration.

**Upstream code (open, 14.2):** whether code taken from upstream is reached only through an Atlas adapter with its own tests is not decided. For codegraph, Tom prefers to evaluate and upgrade as Atlas goes, give feedback upstream, and fork in the worst case.

## 10. Deployment

- "Flexibility is the key, could be an enterprise Azure AKS application, could be one person using it... make the subsystem modular so anyone can build their own deployment but we should deploy on a kubernetes or docker compose."
- **Solo:** a local install (CLI and MCP over stdio), with MemPalace installed beside it as a Python tool or run as a container. **[A]**
- **Reference deployments:** Docker Compose and Kubernetes (Azure AKS as the enterprise case).
- **Build your own:** every subsystem is deployable on its own, with documented configuration.
- **Apple work on a server:** steps that need Xcode (the precise Swift tier, local SDK extraction, Xcode MCP) need a Mac. Server deployments get those facts from a Mac runner or a developer's machine. **[I]**

## 11. What the alpha already has, and how it maps

Tom: "I don't want to trash and start over, evaluate as you go." The alpha (main at `d64614a`) holds about 47,000 lines of TypeScript. The first-pass verdicts below get checked as each part is built.

| Alpha part | Size (lines) | Maps to | First-pass verdict |
|---|---|---|---|
| `host`, `tenant`, `source-tree` (worktrees, freshness, writer lease) | ~10,600 | Store and freshness | Keep: this is the "current on every branch" work codegraph does less of |
| `fact-store`, `sqlite`, `facts` | ~11,100 | Store | Keep. Extend for rules, memory and the timeline |
| `grammar-engine`, `indexer`, `lang`, `modules/` | ~7,000 | Graph adapters | **Evaluate against codegraph**, side by side on gsd-core and a Swift app; keep whichever answers better behind the same interface |
| `precise-resolver`, `command-runner` (approved build commands) | ~5,000 | Precise tier | Keep the approval model; add the Swift tier |
| `query`, `mcp-shim`, `cli`, `bin` (7 read-only MCP tools) | ~6,900 | Surfaces | Keep and extend with rule, environment and memory tools |
| `governor`, `diagnostics`, `metrics` | ~4,200 | Improver input, health | Keep; metrics feed self-improvement |
| `docs/SDK-PROVIDERS.md` (research) | n/a | SDK providers | Useful research. No provider code exists in `src/` yet |
| Skills `gsd-atlas`, `gsd-atlas-module-author` | n/a | Surfaces | Rewrite around ask-then-follow |
| Registered evaluation, gates and corpora (`docs/eval`, `scripts/*gate*`) | n/a | n/a | **Retire.** Tom: "it wasn't testing what I wanted just wasting resources" |
| ADRs 1–23 | n/a | Background | All proposals. Re-decide each one as the new PRD needs it |

## 12. Success measures

Never time-bound. Tom (answer 13): "examples are good, code completeness. All features delivered in a feature request, all enhancements delivered, vagueness in spec is grilled... if there are questions they are asked and if answers aren't provided it researches and provides feedback on pitfalls and issues that need resolution."

1. **Code completeness:** every feature in a feature request is delivered, and every enhancement is delivered. Atlas holds the request's list of features and enhancements and checks delivered work against it, so nothing is quietly dropped.
2. **Vagueness grilled before work starts:** each vague point in a spec is either answered by a person or researched, with the pitfalls reported (§4.9). The measure is vague points that reached code unresolved.
3. **Rules followed:** agent code meets the environment's rules when first written, rather than being caught later by a hook, check or reviewer.
4. **Wrong-platform API use:** deprecated, unavailable or above-target SDK calls that reach a commit.
5. **Reverted pull requests:** changes later reverted for a reason Atlas knew or should have known.
6. **Dismissed findings:** Atlas rules or verdicts that people overrule. These signal that a rule is wrong and feed self-improvement (§4.7).
7. **Work that does not complete:** requests where an agent stopped or failed for a reason Atlas should have answered.
8. **Memory questions answered:** "when did this change" and "when was this decided" answered with a cited source.

## 13. Evaluation

The old registered evaluation is dropped. A new one is designed with Tom around what he wants Atlas to do: make an agent follow the environment's rules while building a real feature, on gsd-core and on an Apple app. Gates come only after Tom agrees what they test.

## 14. Open questions for Tom

1. **codegraph vs the alpha's indexer:** adopt codegraph as the default graph and keep the alpha's indexer only where it answers better? Or keep the alpha's indexer and borrow codegraph's ideas?
2. **codegraph upgrades:** Atlas evaluates and upgrades codegraph as it goes, with a fork as the worst case. Should Atlas also reach it through its own adapter, or lock a version between upgrades? Either one would make a breaking upstream change fail a test before it reaches users.
3. **MemPalace and repositories:** memory is per repository by default. Should each repository get its own palace, or should one palace hold a wing per repository? MemPalace scopes wings by metadata filters, so separate palaces keep repositories apart more firmly.
4. **Swift precision:** require a Mac with Xcode for the precise Swift tier, with a parser-based fallback elsewhere?
5. **Business rules:** written in OKF, like project rules? (assumed)
6. **Linked projects:** what should linking gsd-atlas and gsd-core give you? Shared decisions, shared rules, cross-repo blast radius, or search only?
7. **Enforcement defaults:** should a hook block, warn or only log by default, and does that differ between solo and enterprise?
8. **First Apple app:** which real app proves "the full SDK set"?
9. **Grilling owner:** should Atlas run the grilling itself, or supply questions and research to gsd-core's planner, which already talks to the person?
10. **Priority of the extras:** where do style fingerprint, code review and multi-agent coordination sit, given Warden's overlap on review?
11. **Apple terms:** is "fetch on each machine, store facts and links, never ship Apple text" acceptable, or should Atlas ask Apple for consent to ship a corpus?
12. **Server store:** should team deployments keep SQLite per repository, or use a server database?

## 15. Sources (checked 2026-12-21)

- codegraph: github.com/colbymchenry/codegraph (LICENSE, `src/index.ts`, `src/db/migrations.ts`, CHANGELOG, TELEMETRY.md); npm `@colbymchenry/codegraph` 1.6.7.
- MemPalace: github.com/mempalace/mempalace (LICENSE, `pyproject.toml`, `docs/schema.sql`, `docs/HISTORY.md`, `hooks/README.md`); PyPI `mempalace` 3.12.0.
- Memtrace: memtrace.io/docs, including enterprise/plans; github.com/syncable-dev/memtrace-public README.
- Apple:
  - developer.apple.com/tutorials/data/documentation/swiftui.json, `.../technologies.json`, `.../xcode/giving-external-agents-access-to-xcode.json`;
  - `.../design/human-interface-guidelines.json`;
  - apple.com/legal/internet-services/terms/site.html;
  - Apple Newsroom, "Xcode 26.3 unlocks the power of agentic coding" (2026-02-03).
- Open source: swift.org website repository LICENSE (Apache-2.0); TypeScript-Website LICENSE (CC BY 4.0); nodejs.org/api/all.json.
- Open Knowledge Format v0.3 (Apache-2.0), as cited in gsd-atlas ADR 23 (background only).
