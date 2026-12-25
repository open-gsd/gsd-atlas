# gsd-atlas

## What This Is

gsd-atlas is the code warden and atlas for agentic coding. A project assigns it the SDKs for its environment and the language and business rules for its code. Agents ask Atlas how to do a thing before they do it, and must follow the answer, which arrives through MCP, skills and hooks. Atlas is three things behind one interface: the atlas (SDK and rules manager), the map (a code graph that knows the blast radius of a change before it is written) and the memory (what was done, by whom, when and why). gsd-core is the builder it plugs into first; any agent that speaks MCP or runs skills and hooks can use it standalone. MIT. Package `@opengsd/gsd-atlas`, CLI `gsd-atlas`, MCP shim `gsd-atlas-mcp`.

Source of truth: `docs/PRD.md` (rewritten 2026-12-21) and the ADRs in `docs/adr/` (records 30 to 39 and the amended earlier records). Atlas is alpha: every ADR and the PRD are proposals under the Open GSD team's review, never Accepted until the team says so.

## Core Value

When an agent asks Atlas how to do something in this environment, the answer is the rule it must follow, with the facts and citations behind it, and Atlas holds the agent to it (block and redirect) at the moments agents skip.

## Business Context

- **Customer**: Coding agents and the people who direct them, first in the open-gsd ecosystem (gsd-core as the builder), then anyone running an MCP-capable agent, solo or in an enterprise.
- **Revenue model**: None. Open source (MIT).
- **Success measures** (PRD section 12; never time-bound): code completeness against the request's checklist; vague points that reached code unresolved; rules followed when first written; wrong-platform API use reaching a commit; reverted pull requests Atlas should have caught; dismissed findings; work that does not complete for a reason Atlas should have answered; memory questions answered with a cited source.
- **Strategy notes**: `docs/PRD.md` sections 1 to 3, `docs/adr/22-guide-role-in-the-software-factory.md`, `docs/adr/30-atlas-module-map.md`.

## Current Milestone: v0.2 Guide, Map and Memory

**Goal:** Rebuild Atlas around the rewritten PRD so an agent working on gsd-core (TypeScript) and on a private Apple app (full SDK set) asks Atlas, gets the environment's rules with facts and citations, and is blocked and redirected when it breaks one, with the code map and memory behind every answer.

**Target features:**
- Environment profile proposed from project files and the installed toolchain, confirmed by a person, stored as an OKF concept (PRD 4.1)
- Rulebook: fact, check and guidance rules from canonical sources and OKF, with the lifecycle and sign-off split (PRD 4.2; ADR 32, 23)
- SDK Catalog built on the developer's machine from their own tools, never shipped: Node/TypeScript and the full Apple SDK set (PRD 5, 8; ADR 33)
- Guide `ask` and `tell` over MCP, skills and hooks; block and redirect, always (PRD 4.3; ADR 31)
- Code Map routing questions to codegraph (through Atlas's own adapter) or the alpha pipeline, with the evaluation side by side; precise Swift tier on a Mac (PRD 4.4, 6.3, 14.2; ADR 34)
- Code history from git (PRD 4.5)
- Memory beside MemPalace, one palace per repository, with Atlas's links to symbols, rules and decisions (PRD 4.6; ADR 35)
- Spec grilling and the completeness checklist (PRD 4.9; ADR 36)
- Improver with autonomy levels, a person approving by default (PRD 4.7; ADR 37)
- Multi-agent coordination, then review verdicts, then style fingerprint (PRD 4.8; ADR 38)
- Deployments: solo, Docker Compose and Kubernetes as compositions of the same modules, Mac runner for Apple work (PRD 10; ADR 39)
- Opt-in usage counts, off by default (ADR 15)

## Requirements

### Validated

- ✓ Command Runner seam (one place a child process starts, approvals) — v0.1 Phase 1
- ✓ Fact Store over `node:sqlite` with `better-sqlite3` fallback, overlays, writer lease — v0.1 Phases 1 and 2
- ✓ Source Tree, worktree freshness and git hardening — v0.1 Phases 1 and 2
- ✓ Grammar-tier indexer and stateless stdio MCP host with seven read-only tools — v0.1 Phase 2
- ✓ TypeScript precise resolver and `explain` — v0.1 Phase 3
- ✓ Resident host per user, serving MCP, the CLI and Claude Code hooks; edits go ahead and the outage is shown when Atlas is down — v0.2 Phase 4
- ✓ Guide `ask` and `tell` with one verdict on every surface — v0.2 Phase 4 (rules since Phase 5)
- ✓ TypeScript environment profile, proposed from project files and confirmed by a person as an OKF concept — v0.2 Phase 4
- ✓ `gsd-atlas init` for Claude Code, Cursor and Codex at user scope, and Claude Agent in Xcode on request — v0.2 Phase 4
- ✓ Registered evaluation removed from CI — v0.2 Phase 4
- ✓ Node and TypeScript SDK facts, built on the developer's machine from Node's own documents and the installed compiler; nothing of them is in the repository or the package — v0.2 Phase 5
- ✓ Rulebook: rule families over exact facts, repository rules and a business's shared rules as OKF concepts, exceptions and lowered rules that only a person approves — v0.2 Phase 5
- ✓ Block and redirect before an edit in Claude Code and Codex, a check around shell commands and at Stop, a commit hook and a CI check, with the same verdict on every surface — v0.2 Phase 5
- ✓ Atlas checks its own repository with a confirmed profile — v0.2 Phase 5

All of the above are alpha code. The PRD's section 11 verdicts (keep, extend, evaluate against codegraph, retire) are checked as each v0.2 phase touches them.

### Active

See `.planning/REQUIREMENTS.md` for the v0.2 requirements with IDs.

### Out of Scope

- The registered evaluation, its gates and corpora (`docs/eval`, `scripts/*gate*`) — retired by the PRD: "it wasn't testing what I wanted just wasting resources". A new evaluation is designed with the Open GSD team first (PRD 13).
- Shipping any SDK or rules corpus — "never ship a corpus, built from developers tools only" (PRD 8).
- Memtrace code — ideas only; it is closed and paid (PRD 6.3).
- A fork or vendored copy of codegraph — only if its licence changes, then from its last MIT release (PRD 6.3).
- Pinning Atlas to a version of gsd-core or Warden — they meet at published interfaces only (PRD 3.4).
- Time-based success measures — success is never time-bound (PRD 3.9, 12).
- Windows support in the alpha — postponed past the initial alpha (decision 2026-10-18); Windows CI legs stay non-blocking.

## Context

- **Alpha code exists.** About 47,000 lines of TypeScript on `main` from v0.1 (see `milestones/v0.1-ROADMAP.md` and `MILESTONES.md`). The team: "I don't want to trash and start over, evaluate as you go."
- **Design records.** ADR 30 maps seven product modules (Guide, Rulebook, SDK Catalog, Code Map, Memory, Improver, Coordination) and the seams with two real adapters. ADRs 31 to 39 design each. Earlier records carry dated amendments saying whether each is kept, merged, superseded or retired. All Proposed.
- **Upstreams.** codegraph (MIT, TypeScript, `@colbymchenry/codegraph`) reached through Atlas's own adapter at a version locked between Atlas releases. MemPalace (MIT, Python, ChromaDB) run beside Atlas over MCP. Each upstream release is evaluated against the team's definition of breakage: "this feature went away" or "this feature was completely rewritten"; a security token is not breakage.
- **First environments.** TypeScript with gsd-core as the first real codebase; Apple with the full SDK set, proven on Coincert, a private, closed-source app whose code and results stay out of this public repository.
- **Open evaluations** (PRD 14.2): alpha indexer vs codegraph; linked projects; server store for teams. These are research and evaluation items inside the phases, not decisions made up front.
- **Telemetry.** Opt-in usage counts to the Open GSD team, off by default, totals published only (ADR 15).

## Constraints

- **Tech stack**: TypeScript, Node >= 24.16, SQLite via `node:sqlite` with `better-sqlite3` kept working — ADR 8
- **Upstream code**: reached only through an Atlas adapter with its own tests; version locked between Atlas releases; updated out of sequence only for a fix Atlas needs — PRD 9, answer 2
- **Never pinned**: no fixed version dependency on gsd-core or Warden in either direction — PRD 3.4
- **OKF is the documentation engine**: rules, decisions, the environment profile and business rules are Open Knowledge Format concepts — PRD 3.2, ADR 23
- **Network**: allowed; canonical sources are fetched on the user's machine — PRD 3.5, ADR 3 amendment
- **Apple terms**: fetch on the user's machine, store facts, IDs and links, quote briefly, never redistribute — PRD 8
- **Mac-only work**: the precise Swift tier, local SDK extraction and Xcode MCP need a Mac with Xcode; servers get those facts from a Mac runner — PRD 10, ADR 33, 39
- **Approval**: a person approves Atlas's own changes by default — PRD 3.7, ADR 37
- **Enforcement default**: block and redirect, always, the same for solo and enterprise; hooks fail open when Atlas is down, with pre-commit and CI as the backstop — PRD 4.3, ADR 31
- **Platforms**: macOS and Linux blocking in CI; Windows advisory in the alpha
- **Privacy of the Apple validation app**: no code or results from it in this repository; only the outcome is reported

## Key Decisions

Every decision below is a proposal until the Open GSD team accepts it. "Team direction" means the team's own answer in the 2026-12-21 interview, recorded in PRD section 14.1; the ADRs that carry it are still Proposed.

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| Close v0.1 and start v0.2 from the rewritten PRD | The 0.1.0 product (gsd-graph sibling, no network, registered eval) no longer matches the PRD | — Pending (v0.1 archived in `milestones/`) |
| Seven product modules behind published interfaces (ADR 30) | Each passed the deletion test; seams only where two adapters vary | — Proposed |
| codegraph through Atlas's own adapter, locked between releases | "atlas should reach through own adapter" (answer 2) | — Team direction |
| MemPalace beside Atlas over MCP, one palace per repository | "run it beside for now, we'll rebuild if it becomes a problem" (answer 3) | — Team direction |
| Precise Swift tier on a Mac, parser-based elsewhere | Answer 4 | — Team direction |
| Business rules in OKF | Answer 5 | — Team direction |
| Block and redirect, always | Answer 7 | — Team direction |
| Grilling owned by the planner when one is in use | Answer 9 | — Team direction |
| Coordination, then review, then style fingerprint | Answer 10 | — Team direction |
| Never ship a corpus | Answer 11 | — Team direction |
| Exact SDK facts enforced at once; prose-interpreted rules need sign-off | Sign-off split (ADR 23 amendment, ADR 32) | — Proposed |
| Continue phase numbering from v0.1 (v0.2 starts at Phase 4) | GSD default; v0.1 phase history stays addressable | — Pending |
| Node floor 24.16.0 | `node:sqlite` on 24.15.0 truncates TEXT at an embedded NUL (verified) | Decided 2026-10-15 |
| Windows postponed past the initial alpha | No local Windows box; known test problems on the sibling gsd-core | Decided 2026-10-18 |
| The CLI uses the same resident host as MCP and hooks; no in-process fallback for store commands | One answer on every surface | Team decision, Phase 4 (04-CONTEXT.md) |
| Hook port picked at random per user; an allowed range comes after the MVP | Avoids a fixed, guessable port | Team decision, Phase 4 (D-16) |
| `init` registers no Node link in a git repository; `/opt/homebrew` and the running Node's own path are accepted exceptions for the alpha | A repository must not redirect what an agent starts | Team decision, Phase 4 (D-29, D-30) |
| Correct code that is blocked, a miss in a commonly used API and a failing route hold work open; a rare miss is a documented limit | A bar was needed for a check that can never be complete | Team decision, Phase 5 (D-57) |
| What a rule says about an SDK is decided by one general mechanism, not by special cases for Node | The next SDKs must not repeat the same logic in another way | Team direction, Phase 5 (D-60) |
| Without a confirmed profile the check around shell commands stays quiet | The hooks run in every project of a user | Team decision, 2026-12-25; not built yet (see `todos/pending`) |

## Evolution

This document evolves at phase transitions and milestone boundaries.

**After each phase transition** (via `/gsd-transition`):
1. Requirements invalidated? → Move to Out of Scope with reason
2. Requirements validated? → Move to Validated with phase reference
3. New requirements emerged? → Add to Active
4. Decisions to log? → Add to Key Decisions
5. "What This Is" still accurate? → Update if drifted

**After each milestone** (via `/gsd-complete-milestone`):
1. Full review of all sections
2. Core Value check — still the right priority?
3. Audit Out of Scope — reasons still valid?
4. Update Context with current state

---
*Last updated: 2026-12-25 after Phase 5*
