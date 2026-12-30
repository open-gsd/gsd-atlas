# Roadmap: gsd-atlas

The v0.1 roadmap (old 0.1.0 PRD, Phases 1 to 3) is closed and archived at `milestones/v0.1-ROADMAP.md`. This roadmap is built from `docs/PRD.md` (rewritten 2026-12-21) and the ADRs in `docs/adr/`. Atlas is alpha: the PRD and every ADR are Proposed, and nothing in this roadmap makes any of them Accepted. "Team direction" means the Open GSD team's interview answers in PRD section 14.1.

## Milestones

- **v0.1 Local code-and-SDK fact server** - Phases 1-3 (closed and superseded; archived in `milestones/`)
- 🚧 **v0.2 Guide, Map and Memory** - Phases 4-13 (planning)

## Overview

Milestone v0.2 rebuilds Atlas around the rewritten PRD on top of the kept alpha code ("evaluate as you go"). Each phase is a vertical slice an agent can use end to end, TypeScript on gsd-core first and the Apple SDK set after it. Phase 4 gives agents one resident Guide over MCP, the CLI and a Claude Code hook, with a person confirming the TypeScript environment profile as an OKF concept. Phase 5 delivers the core value: the first block and redirect, with the Rulebook and Node/TypeScript SDK facts, the diff check, pre-commit and CI as the backstop. Phase 6 adds the Code Map front (codegraph through Atlas's own adapter, beside the alpha back-end) and code history; Phase 7 adds Memory beside MemPalace, one palace per repository; Phase 8 adds grilling and the completeness checklist through gsd-core. Phases 9 and 10 reuse the whole stack for the Apple SDK set (exact facts and the parser tier, then signed guidance and the precise Swift tier on a Mac). Phase 11 adds the Improver with a person approving by default and opt-in usage counts, off by default. Phase 12 adds multi-agent coordination, then published review verdicts (team order: coordination, then review; the style fingerprint is deferred, see REQUIREMENTS.md Future Requirements). Phase 13 adds the Docker Compose and Kubernetes (Azure AKS) compositions.

The three open evaluations in PRD section 14.2 sit inside the phases that build their instruments, as evaluation items: alpha indexer vs codegraph (Phase 6, Swift half in Phase 9), linked projects (Phase 7) and the server store for teams (Phase 13). Each gathers evidence and reports it to the Open GSD team; none makes the decision.

Progress is judged by the PRD section 12 measures (completeness against the request's checklist, vague points that reached code unresolved, rules followed when first written, wrong-platform API use reaching a commit, reverted pull requests, dismissed findings, work that does not complete, memory questions answered with a cited source). Success is never time-bound, the retired registered evaluation is not a gate, and no phase adds a gate until the team agrees what the new evaluation tests (EVAL-04). Atlas, gsd-core and Warden meet at published interfaces only; nothing here pins one to a version of another.

**Granularity note (standard, 4-6 guide):** ten phases. The milestone holds 151 requirements across seven product modules, the integrations, the deployments and three evaluations; folding to six would give phases of 25 to 35 requirements and hide the two HIGH-risk upstream integrations (codegraph, MemPalace) inside larger slices. The research's ten-slice structure (`research/SUMMARY.md`, "Implications for Roadmap") is kept because each slice is usable on its own. Phase 10 is the smallest (four requirements) and is kept apart from Phase 9 because Apple exact facts can enforce at once (team direction), while prose-interpreted guidance and the precise Swift tier are the heaviest Apple pieces and need their own research.

**Dependency note:** Phase 9 lists Phase 8 so that the TypeScript stack is proven end to end on gsd-core before the Apple set starts ("the Apple is a heavier lift than typescript"); its technical needs are Phases 5 and 6. Phase 11 needs Memory (Phase 7) and Phase 12 needs `touch` (Phase 6) and Memory's event log (Phase 7), so either may run before the Apple phases if the team prefers.

## Phases

**Phase Numbering:**
- Integer phases (4, 5, 6): Planned milestone work, continuing from v0.1
- Decimal phases (4.1, 4.2): Urgent insertions (marked with INSERTED)

Decimal phases appear between their surrounding integers in numeric order.

- [x] **Phase 4: Resident Guide, Hook Path and Environment Profile** - Agents ask one resident Guide over MCP, CLI and a Claude Code hook; a person confirms the TypeScript profile as OKF; advising only until then (completed 2026-12-23)
- [x] **Phase 5: Rulebook and Node/TypeScript SDK Facts: First Block and Redirect** - A rule-breaking edit on gsd-core is denied with the rule, the approved way and cited facts, with the diff check, pre-commit and CI as the backstop (completed 2026-12-25)
- [ ] **Phase 6: Code Map, codegraph Adapter and Code History** - Blast radius, affected tests and "when did this change?" with the tier named, codegraph behind Atlas's own adapter, and the alpha-vs-codegraph evidence gathered
- [ ] **Phase 7: Memory beside MemPalace** - "When was this decided?" answered with a cited source; one palace per repository; verdicts unaffected when MemPalace is absent; linked-projects evidence gathered
- [ ] **Phase 8: Grilling and Completeness through gsd-core** - Feature requests grilled before work starts and held to a checklist; PRD section 12 measures reported in `status`
- [ ] **Phase 9: Apple SDK Set: Exact Facts and the Parser Tier** - Above-target, deprecated and required-reason Apple API use redirected with facts built on the developer's Mac; Swift answered by the parser tier
- [ ] **Phase 10: Apple Guidance and the Precise Swift Tier** - HIG and App Store Review Guidelines as cited guidance enforced only once signed; compiler-exact Swift answers on a Mac
- [ ] **Phase 11: Improver, Autonomy as Configuration and Opt-in Usage Counts** - Atlas proposes its own improvements for a person to approve; usage counts off by default and opt-in only
- [ ] **Phase 12: Coordination, then Published Review Verdicts** - Two agents in one repository claim targets and are redirected off each other's leases; review verdicts published for gsd-core and Warden to read
- [ ] **Phase 13: Deployments and the Team-Store Evaluation** - The same modules run from reference Docker Compose and Kubernetes files with a Mac runner; server-store evidence gathered

## Phase Details

### Phase 4: Resident Guide, Hook Path and Environment Profile

**Goal:** On gsd-core, an agent asks Atlas through MCP, the CLI or a Claude Code hook and gets profile-scoped, cited answers from one resident host per user, while a person proposes and confirms the TypeScript environment profile as an OKF concept; until it is confirmed, Atlas says it is advising only, and when Atlas is down edits are not blocked and the outage is visible.
**Depends on:** Nothing
**Requirements:** FOUND-01, FOUND-02, FOUND-03, FOUND-04, FOUND-07, PROF-01, PROF-03, PROF-04, PROF-05, PROF-07, GUIDE-01, GUIDE-02, GUIDE-03, GUIDE-04, GUIDE-07, GUIDE-11, GUIDE-12, GUIDE-14, GUIDE-15, GUIDE-16, INTG-06
**Success Criteria** (what must be TRUE):
  1. On gsd-core a person asks the CLI for a profile and sees one proposed from `package.json` `engines`, `tsconfig` `target` and `lib`, `.nvmrc` and the installed `typescript` and `@types/node`, with the evidence for each field; confirming it (as proposed or edited) writes an OKF profile concept reviewable in a pull request; a confirmation sent by an agent is refused with `not_permitted`; changing a profile input shows a proposed difference while the confirmed profile keeps applying.
  2. An agent calls one MCP tool per Guide intent (generated from one published schema) and the CLI returns identical JSON for the same request; every `ask` answer carries citations, the tier, the watermark and `degraded`, is cut to the token budget with a cursor, fences repository text as untrusted and writes nothing durable; `tell` returns `proceed`, `redirect` or `escalate`, the same verdict on every surface, and a replayed event id returns the same verdict.
  3. A second start of `gsd-atlas-mcp` joins the running resident host instead of starting another, a stdio client keeps working across a host restart between two tool calls, and a Claude Code `http` hook reaches `tell` without a Node process per call; the cold and warm hook round trip is measured and reported, not used as a gate, and the verdict schema is published in the repository for gsd-core and Warden to read without either pinning a version.
  4. With the host stopped, edits proceed (fail open) and the next SessionStart context and `gsd-atlas status` show the outage; the hook adapter passes its malformed-output, timeout and Atlas-down fixtures; before confirmation every verdict, the SessionStart context and `status` say the profile is unconfirmed and Atlas is advising only, and with no facts every verdict is `proceed` with the reason in `degraded`.
  5. CI and the required checks no longer run the retired registered evaluation or fetch a corpus; one CLI command installs Atlas for each detected agent host at user scope, never into repository configuration: the MCP server, hooks and the rewritten ask-then-follow skills (process only, no facts or rules in skill text) for Claude Code, the MCP server and those skills for Codex, and the MCP server for Claude in Xcode when a person asks for it by name; each alpha part this phase touches has its PRD section 11 verdict recorded with evidence.
**Research needed at plan time:** MEDIUM. Hook adapter behaviour per host (fail-open, malformed output, timeout, parallel Stop hooks); the stdio MCP shim forwarding to the resident host; the hot-path cost on a resident Node process; where Atlas's runtime hook ships (its own plugin or user settings rather than gsd-core's hook projection). Open questions for the team, not decided here: whether the alpha's seven `code_*` MCP tools stay as aliases or map onto intents (SUMMARY open question 8), and whether the retired gate scripts are deleted or archived (open question 2).
**Plans:** 29/29 plans complete; 29 plans in 14 waves

Plans:
**Wave 1**
- [x] 04-01-PLAN.md — Retire the registered evaluation from every workflow and the package scripts; team decides the gate scripts, corpus tooling, grammar budget, where alpha verdicts live and what cold and warm mean; admin updates required checks (wave 1)
- [x] 04-02-PLAN.md — Guide contract: verdict and intents/events schemas published and drift-checked, event ids, degraded codes, lint walls for the four new modules (wave 1)
- [x] 04-19-PLAN.md — Team rulings before dependent work: published surfaces first (code_* tools, profile concept path, type, id and floor rule), then how the resident host runs (launch, CLI route, upgrade handoff, ledger persistence) (wave 1)
- [x] 04-23-PLAN.md — project-model reads the profile inputs (engines, declared and installed packages, .nvmrc, tsconfig target and lib) as data with evidence; profile fixture repositories (wave 1)

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 04-03-PLAN.md — Profile proposal with evidence per field over project-model's facts, floor rule as ruled; yaml and semver behind the legitimacy check (wave 2)
- [x] 04-04-PLAN.md — Resident host transport: lease election, Unix socket, tokens and hook token rotation, origin header, hello and drain, cross-process tests (wave 2)
- [x] 04-05-PLAN.md — Guide ask and tell: typed verdicts, idempotent ledger persisted as ruled, no facts no block, profile status on every verdict, session context with the outage port (wave 2)
- [x] 04-06-PLAN.md — Skills rewritten around ask-then-follow, process only, enforced by the skill tests (wave 2)
- [x] 04-22-PLAN.md — Exact-shape Command Runner built-in launches the resident host detached, as ruled; ADR 4 amendment proposed (wave 2)

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 04-07-PLAN.md — Resident host bin and socket HostClient launching it through the built-in, surviving a restart, version skew handled as ruled (wave 3)
- [x] 04-08-PLAN.md — Loopback hook route (token re-read on rotation) and the Claude Code adapter, failing open on every bad input; SessionStart and PreCompact outputs; the command hook timeout bound (wave 3)
- [x] 04-09-PLAN.md — Person-only profile confirmation as an OKF concept at the ruled path; drift and tamper status (wave 3)

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 04-17-PLAN.md — Origin per request (cli, mcp, hook) in the one resident host; the CLI routed as the team ruled (wave 4)

**Wave 5** *(blocked on Wave 4 completion)*
- [x] 04-10-PLAN.md — The resident host serves the Guide, the profile kinds and the hook route on one configured port with no process per hook call (wave 5)
- [x] 04-21-PLAN.md — Gate scripts, corpus tooling and grammar budget handled as the team chose; nothing imports a removed file (wave 5)

**Wave 6** *(blocked on Wave 5 completion)*
- [x] 04-11-PLAN.md — One MCP tool per intent plus atlas_tell and matching CLI commands, alpha tools as ruled; CLI/MCP and hook/MCP/CLI parity (wave 6)
- [x] 04-12-PLAN.md — SessionStart and PreCompact command hooks with origin hook, failing open with the outage shown next session through the Guide's outage port (wave 6)
- [x] 04-18-PLAN.md — gsd-atlas profile and profile confirm with the terminal check; direct-socket residual risk stated (wave 6)

**Wave 7** *(blocked on Wave 6 completion)*
- [x] 04-13-PLAN.md — init installs skills and Claude Code hooks at user scope with the hook port written once, command hook timeouts above their bound, token rotation honoured by a running host; team decides hook token delivery and hook values (wave 7)
- [x] 04-15-PLAN.md — Team decides the MCP SDK bump; contract tests on the chosen version (wave 7)

**Wave 8** *(blocked on Wave 7 completion)*
- [x] 04-14-PLAN.md — init for Codex skills and Xcode's agent configuration, layout reported from a Mac first or the gap recorded with the team's word on moving it (wave 8)
- [x] 04-20-PLAN.md — Host start and exit record: a host killed or stopped between hook calls is reported at the next start, so the next SessionStart shows the outage; status shows profile, host and outages (wave 8)

**Wave 9** *(blocked on Wave 8 completion)*
- [x] 04-16-PLAN.md — Hook round trip measured and reported, not a gate; alpha verdict records where the team chose (wave 9)

**Wave 10** *(blocked on Wave 9 completion)*
- [x] 04-24-PLAN.md — `status` shows waiting outages and the last one told (wave 10)

**Wave 11** *(blocked on Wave 10 completion)*
- [x] 04-25-PLAN.md — Edit hooks a hung host never answered are recorded (wave 11)

**Wave 12** *(blocked on Wave 11 completion)*
- [x] 04-26-PLAN.md — A connected MCP server keeps the resident host running (wave 12)

**Wave 13** *(blocked on Wave 12 completion)*
- [x] 04-27-PLAN.md — `init` registers a Node path that survives an upgrade (wave 13)
- [x] 04-29-PLAN.md — A held connection never delays a drain, a signal or an older build; ADR 16 amendment (wave 13)

**Wave 14** *(blocked on Wave 13 completion)*
- [x] 04-28-PLAN.md — Only a differing profile value makes a confirmed profile changed, then the full local check (wave 14)

### Phase 5: Rulebook and Node/TypeScript SDK Facts: First Block and Redirect

**Goal:** An agent on gsd-core that writes code breaking an environment rule (a Node API above the confirmed `engines` floor or marked experimental, a deprecated API with a replacement) is denied with the rule, the approved way and cited facts built on the developer's machine; its compliant retry passes; and the same change made any other way is caught by the diff check, the git pre-commit hook and the CI check.
**Depends on:** Phase 4
**Requirements:** FOUND-06, PROF-06, SDK-01, SDK-02, SDK-03, SDK-07, RULE-01, RULE-02, RULE-03, RULE-04, RULE-05, RULE-06, RULE-07, RULE-08, RULE-11, RULE-12, RULE-13, RULE-14, RULE-15, RULE-16, GUIDE-05, GUIDE-06, GUIDE-08, GUIDE-09, GUIDE-13, INTG-01, MEAS-01, COORD-08
**Success Criteria** (what must be TRUE):
  1. With a confirmed profile, a Claude Code `Write`/`Edit` on gsd-core that uses a Node API above the `engines` floor is denied with the rule, the approved way and the cited facts (source, version or date read, who verified it), judged against the proposed content, and the compliant retry passes; the same change through Codex `apply_patch` gets the same deny shape; reads and searches are never blocked; an agent is never told to use an API above its target without an availability guard.
  2. The same change written through a shell command is caught by the diff check after the shell call or at Stop, and writing a redirected target another way escalates; the third attempt on the same session, rule and target is `escalate`, and the session ledger survives a host restart.
  3. The git pre-commit hook and the CI check run the `full` lane (typescript-eslint through the Command Runner) with the same verdict schema, exit non-zero with the redirect text on a block and report how many rules came back `unchecked`; `ask({intent: 'check'})` over a diff returns the same verdicts as the hooks; a missing source lists its rules under `unchecked`, never as findings, and a finding that is not proven, not enforceable under its class or has no approved way is served as advice.
  4. Rules are OKF concepts: a handful of exact-fact rule families over the SDK tables, the repository's bundle and a business's shared bundle; the stricter rule wins and a repository rule cannot weaken a business rule; repository configuration that registers an exact-fact source is refused; unreadable OKF files are reported by name and count; an agent's edit to a rule, profile or checklist file is redirected to `apply` as a draft; `apply` refuses approvals sent by an agent, runs one change at a time, lists each source failure separately and marks a vanished source's rules stale; lifecycle writes never reset a signed rule's verification.
  5. No fetched or built SDK content is in the repository or the npm package (a CI check fails if it is); the Fact Store's new typed tables pass conformance on `node:sqlite` and `better-sqlite3`; local Metrics records verdicts, findings followed and overruled and `unchecked` counts with no source text, paths, symbols or prompts, so rules followed when first written and wrong-platform API use reaching a commit can be counted.
**Research needed at plan time:** MEDIUM-LOW. A short check of the OKF v0.3 concept shapes for rule families and the profile; Node `all.json`, the TypeScript 6 and 7.x lib layouts and typescript-eslint metadata were read during milestone research. The Xcode MCP write-tool matcher in GUIDE-05 is tested here against synthetic payloads and exercised on a Mac in Phase 9.
**Plans:** 69/69 plans complete; 6 gap closure plans added after the first verification, 5 after the second, 1 after the third, 1 after the fourth, 1 after the fifth, 1 after the sixth, 4 after the seventh, 1 after the eighth, 1 after the ninth, 2 after the live test

Plans:
**Wave 1**
- [x] 05-01-PLAN.md — Tracer: a Claude Code `Write` that adds an experimental Node API is denied with the rule, the approved way and a cited fact; the compliant retry passes (wave 1)
- [x] 05-02-PLAN.md — A check that fails when SDK content is in the repository or the package (wave 1)
- [x] 05-03-PLAN.md — Git reads for staged files, diffs and the hooks folder in the Source Tree (wave 1)
- [x] 05-04-PLAN.md — Verdict and event schemas extended once, additively (wave 1)
- [x] 05-05-PLAN.md — Session ledger remembers repeats, snapshots and open breaks across a restart (wave 1)
- [x] 05-06-PLAN.md — Closed metrics vocabulary and storage for rule outcomes (wave 1)
- [x] 05-07-PLAN.md — Which Node versions of an `engines` range lack an API (wave 1)
- [x] 05-08-PLAN.md — OKF shapes for rules, exceptions and lowered rules, and when an approval is current (wave 1)
- [x] 05-09-PLAN.md — The project's own typescript-eslint through the Command Runner (wave 1)

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 05-10-PLAN.md — Parser for Node's API documents (wave 2)
- [x] 05-11-PLAN.md — Catalog tables on both SQLite drivers, and one typed lookup (wave 2)
- [x] 05-12-PLAN.md — Uses of an API that the code itself proves (wave 2)
- [x] 05-13-PLAN.md — Facts from the TypeScript library and installed type packages (wave 2)
- [x] 05-14-PLAN.md — The Guide decides: all breaks at once, two redirects, then an escalation (wave 2)
- [x] 05-15-PLAN.md — Edits and patches applied to get the resulting file (wave 2)
- [x] 05-16-PLAN.md — Rule bundle loader that names what it could not read (wave 2)
- [x] 05-45-PLAN.md — What is not proven never blocks: no profile, no facts, a broken catalog, unparsed code (wave 2)

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 05-17-PLAN.md — Availability guards that Atlas can prove (wave 3)
- [x] 05-18-PLAN.md — Node data downloaded safely and built into the catalog (wave 3)
- [x] 05-19-PLAN.md — Claude Code edits judged on the whole resulting file; block text as decided (wave 3)

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 05-20-PLAN.md — All built-in rule families in the judge (wave 4)
- [x] 05-21-PLAN.md — When Node's data is downloaded, rechecked and left alone (wave 4)

**Wave 5** *(blocked on Wave 4 completion)*
- [x] 05-22-PLAN.md — Hand-written rules, exceptions and precedence in the judge (wave 5)
- [x] 05-23-PLAN.md — TypeScript library and `@types` marks in the judge (wave 5)

**Wave 6** *(blocked on Wave 5 completion)*
- [x] 05-24-PLAN.md — One person-only writer for exceptions, lowered rules and approvals; drafts (wave 6)
- [x] 05-25-PLAN.md — Repository and shared rule sets loaded in the host (wave 6)

**Wave 7** *(blocked on Wave 6 completion)*
- [x] 05-26-PLAN.md — `gsd-atlas rules`, `allow`, `lower`, `approve` and `refresh` (wave 7)
- [x] 05-27-PLAN.md — Diff check core: shell writes and subagents held, changes by others named (wave 7)
- [x] 05-28-PLAN.md — The project's linter joins the full lane (wave 7)

**Wave 8** *(blocked on Wave 7 completion)*
- [x] 05-29-PLAN.md — Rule, profile and checklist files protected from agents (wave 8)
- [x] 05-30-PLAN.md — Diff check through Claude Code's hooks (wave 8)
- [x] 05-31-PLAN.md — One judgement of a whole diff in the full lane; an ask runs the linter only with the committed ESLint config (wave 8)

**Wave 9** *(blocked on Wave 8 completion)*
- [x] 05-32-PLAN.md — `gsd-atlas check` for commits and CI, with exit codes (wave 9)
- [x] 05-33-PLAN.md — CI asks for a person's approval when rules or the profile change (wave 9)
- [x] 05-34-PLAN.md — Codex adapter: the same block, diff check and Stop (wave 9)
- [x] 05-35-PLAN.md — `ask how` names the rules, and `ask check` gives the verdict of commit and CI (wave 9)

**Wave 10** *(blocked on Wave 9 completion)*
- [x] 05-36-PLAN.md — `gsd-atlas git-hook install` (wave 10)
- [x] 05-46-PLAN.md — Rules, facts and agent hosts in `status`, rules at session start and a one-time notice (wave 10)

**Wave 11** *(blocked on Wave 10 completion)*
- [x] 05-37-PLAN.md — Codex hooks installed for a person, with the trust step and the reference page (wave 11)
- [x] 05-38-PLAN.md — Rule outcomes counted from every surface (wave 11)
- [x] 05-39-PLAN.md — Dated ADR amendments, as proposals (wave 11)
- [x] 05-40-PLAN.md — gsd-atlas checks its own pull requests in a job that is not required (wave 11)
- [x] 05-41-PLAN.md — Reference pages: what Atlas checks, and rule files (wave 11)

**Wave 12** *(blocked on Wave 11 completion)*
- [x] 05-42-PLAN.md — One verdict on every surface; a stubborn agent is handed to a person (wave 12)
- [x] 05-43-PLAN.md — How-to guides and explanations (wave 12)

**Wave 13** *(blocked on Wave 12 completion)*
- [x] 05-44-PLAN.md — The whole flow on a fresh clone of gsd-core, the full suite once, and the two steps for a person (wave 13)

**Gap closure** *(after the first verification: 05-47, then 05-48 and 05-49, then 05-50, 05-52 and 05-51; after the second: 05-53, 05-54 and 05-55, then 05-56 and 05-57; after the third: 05-58; after the fourth: 05-59; after the fifth: 05-60; after the sixth: 05-61; after the seventh: 05-62, then 05-63 after its review, then 05-64 for one rule logic, then 05-65 after its review; after the eighth: 05-66; after the ninth, by decisions of the team: 05-67; after the live test: 05-68, then 05-69)*
- [x] 05-47-PLAN.md — Facts for what stands below a property or a method, one key for a module's part, catalogs read again (gap wave 1)
- [x] 05-48-PLAN.md — Section levels, and facts for modules, objects and globals under each of their names (gap wave 2)
- [x] 05-49-PLAN.md — A browser global blocks only in Node code; an undocumented line is not a missing API (gap wave 2)
- [x] 05-50-PLAN.md — JavaScript built-ins as replacements, and both gaps closed on every surface (gap wave 3)
- [x] 05-52-PLAN.md — One verdict for a range on every machine: levels from its own lines, newer lines fetched (gap wave 4)
- [x] 05-51-PLAN.md — `ask how` finds an API by each of its names; user pages and proposed ADR amendments (gap wave 5)
- [x] 05-53-PLAN.md — A finding after a command and at Stop counts when its own facts were there (gap wave 6)
- [x] 05-54-PLAN.md — Facts for deprecated constructors, removed APIs, `import.meta` and self-named exports (gap wave 6)
- [x] 05-55-PLAN.md — Uses of `import.meta`, of making an instance, and of a member below a marked API (gap wave 6)
- [x] 05-56-PLAN.md — An API that Node removed before the range blocks, with its replacement (gap wave 7)
- [x] 05-57-PLAN.md — Every kind of break through every route as one test; user pages and proposed ADR amendments (gap wave 8)
- [x] 05-58-PLAN.md — An approved way that works where the module itself is missing (gap wave 9)
- [x] 05-59-PLAN.md — Every reason at the first refusal, also the level of the module (gap wave 10)
- [x] 05-60-PLAN.md — The level of the module for a name that only newer documents describe (gap wave 11)
- [x] 05-61-PLAN.md — The promises API of the inspector, and no block for a type name (gap wave 12)
- [x] 05-62-PLAN.md — Correct code that asks for an API, names a type or loads a stable class is not refused (gap wave 13)
- [x] 05-63-PLAN.md — One test in a file makes the other uses of the same API advice (gap wave 14)
- [x] 05-64-PLAN.md — One rule logic for every SDK, with facts and a description from each (gap wave 15)
- [x] 05-65-PLAN.md — One comparison of the version makes the uses it covers advice, and each decision is asked of the policy (gap wave 16)
- [x] 05-66-PLAN.md — Right dates for sections about another module, and comparisons of the version that count however the value got there (gap wave 17)
- [x] 05-67-PLAN.md — What became stable later is advice, and every usual way of loading a module is judged (gap wave 18)
- [x] 05-68-PLAN.md — The check after a shell command works in a project with many uncommitted files (gap wave 19)
- [x] 05-69-PLAN.md — The check after a shell command stops its git processes and works in a large repository (gap wave 20)

### Phase 6: Code Map, codegraph Adapter and Code History

**Goal:** An agent, or gsd-core's planner, asks Atlas what a change touches and when code changed, and gets the blast radius, affected tests, SDK uses and git history with the answering back-end and tier named, with codegraph reached only through Atlas's own adapter beside the alpha back-end; the evidence for the alpha-indexer-versus-codegraph evaluation is gathered for the team.
**Depends on:** Phase 5
**Requirements:** FOUND-05, FOUND-08, FOUND-09, MAP-01, MAP-02, MAP-03, MAP-04, MAP-05, MAP-06, MAP-07, MAP-08, MAP-09, MAP-10, MAP-13, MAP-14, MAP-15, MAP-16, MAP-17, MAP-18, MAP-19, MAP-20, HIST-01, HIST-02, HIST-03, HIST-04, INTG-02, INTG-03, EVAL-01, EVAL-05
**Success Criteria** (what must be TRUE):
  1. On gsd-core `touch(target)` returns the resolved targets, dependents to a depth, affected subsystems, affected tests, the SDK symbols used, the back-end and tier for each section, and gaps; definitions, references, callers, callees, hierarchy, imports, paged impact, routes, cycles and dead code are answered; a list of references or callers holds the files a text search finds using the name or says that places may be missing; pending content for unwritten paths is answered on a throw-away overlay; `status` shows the active tiers, the routing table, back-end versions and the watermark per back-end.
  2. codegraph runs out of Atlas's process as a child started through the Command Runner's `start(spec)` on its own supported Node, only at the locked version (any other version drops it from routing with a gap, not an error); its usage tracking and update check stay off unless the person opted in (a network-denied test shows nothing leaves), its watcher is never started and its database files stay out of git; changing the routing table needs no caller change, and shadow-back-end disagreements are counted; the next codegraph version is checked against the team's definition of breakage, with re-index cost and node-id stability recorded.
  3. Every result carries Atlas's symbol identity, back-end ids never leave the Code Map, and the identity contract tests (rename, move, overload, same name in two files) pass across a re-index, a file move and a codegraph version change; answers stay current on every branch and worktree with one watcher per worktree; the TypeScript compiler refiner rebinds name-matched edges over either back-end.
  4. "When did this change?" for a file or symbol, "what changed since commit X or session Y?" and "when did this rule change?" are answered from git with the commits cited, through the Command Runner allowlist with `--no-ext-diff` and `--no-textconv`, cached per commit, with no separate history store.
  5. gsd-core's planner, through Atlas's capability manifest (open-ended `engines.gsd`, never a pin, installed through gsd-core's consent gate) and a read-only `plan:pre` contribution with `onError: skip`, receives the environment's rules, the blast radius, affected tests and SDK-fit warnings for the phase's targets.
  6. With twelve known worktrees of a built repository, a host start wakes none, and a question about one leaves only that one awake in `status`; after one folder is deleted without git, the others are still answered correctly and the deleted one is forgotten after its grace period; a new worktree is indexed at its first question instead of answering `not_indexed` (subject to the team's answer to ADR 65 open question 2); files written in a worktree nested in the main checkout start no git work for the main checkout. This is in place before the codegraph adapter, which builds, syncs and deletes its database per worktree by the same rule (ADR 65 sections 1 to 4).
  7. A worktree that differs from another by one line adds only the compiler answers that differ, and gets the same answers as before; this is planned after the store's growth per worktree has been measured with criterion 6 in place (ADR 65 section 5 step 1).
  8. The skills, `.claude/CLAUDE.md`, the MCP tool descriptions, the hook messages and `okf/` pass the ASD-STE100 test and a review of word choice; the approvals in `okf/` are current; nothing of the standard's text is in the repository.
  9. In a project with TypeScript 7 the compiler tier answers with the project's own 7.x and gives no `compiler_fallback`; the owner has chosen the bundled version after the trial.
  10. With a port range in the user settings, `init` picks a port inside it and refuses one outside it; without the setting nothing changes.
**Evaluation item (PRD 14.2 item 1, alpha indexer vs codegraph):** run the shadow comparison on gsd-core at a recorded commit, by question kind, against the TypeScript compiler tier and the files that import a name (ADR 60 decision 9) as references, recording agreement, gaps, freshness catch-up in events, database size and peak memory per worktree, and report it to the Open GSD team. The alpha back-end stays behind the seam; no winner is declared, and changing routing after the team's call is configuration. The Swift half runs in Phase 9.
**Evaluation item (ADR 60, what else has to change):** run the commit cases on gsd-core and this repository, each up to a recorded commit: the eight published commits of issue 60 come first and have to give their author's lists, then a person reads the keys of twenty cases, and once both back-ends answer `touch` the four answerers take the same cases and the report goes to the Open GSD team beside the comparison above. It changes no routing and fails no check, and a report that says which cases could not be answered completes it.
**Research needed at plan time:** HIGH. The codegraph child-process host on its bundled Node; database location per worktree (SUMMARY open question 7); whether `sync` works on a database copied from a sibling worktree; the node-kind vocabulary map; identity stability across re-index; re-index cost per worktree; which daemon switch the codegraph library honours; what it costs codegraph and the alpha back-end to move to each case's parent commit, and how an answerer is kept from seeing later commits.
**Plans:** 37/65 plans executed

Plans:
**Wave 1**
- [x] 06-01-PLAN.md — Give each worktree only the effort that its use earns: the first slice, end to end (wave 1)
- [x] 06-12-PLAN.md — Let the check around a shell command finish in large repositories and with older git (wave 1)
- [x] 06-17-PLAN.md — Measure all text that agents read, and make the list of it (wave 1)
- [x] 06-23-PLAN.md — Answer one reference question with a project's own TypeScript 7 (wave 1)

**Wave 2** *(blocked on Wave 1 completion)*
- [x] 06-02-PLAN.md — Put an unused worktree to sleep and wake it within a bounded wait (wave 2)
- [x] 06-05-PLAN.md — Drop events of nested worktrees by path, and keep the list of worktrees right without an event (wave 2)
- [x] 06-13-PLAN.md — Make the check around a shell command quicker and more complete (wave 2)
- [x] 06-16-PLAN.md — Let a person limit the hook port to a range (wave 2)
- [x] 06-18-PLAN.md — Rewrite the MCP tool descriptions (wave 2)
- [x] 06-24-PLAN.md — Bring the 7.x side of the compiler worker to the level of the 6.x side (wave 2)

**Wave 3** *(blocked on Wave 2 completion)*
- [x] 06-03-PLAN.md — Index a new worktree of a built repository at its first question (wave 3)
- [x] 06-06-PLAN.md — Stop the Indexer from doing the same work twice (wave 3)
- [x] 06-14-PLAN.md — Keep two things that a restart or a switched-off download loses today (wave 3)
- [x] 06-15-PLAN.md — Remove only what was installed, and pick up changed settings (wave 3)

**Wave 4** *(blocked on Wave 3 completion)*
- [x] 06-04-PLAN.md — Forget worktrees by comparing the store with git (wave 4)
- [x] 06-19-PLAN.md — Rewrite the hook messages (wave 4)
- [x] 06-25-PLAN.md — Count and end the native program of TypeScript 7 (wave 4)

**Wave 5** *(blocked on Wave 4 completion)*
- [x] 06-07-PLAN.md — Tell a damaged git index, survive a vanished file and stop without waiting (wave 5)
- [x] 06-08-PLAN.md — Keep idle work out of the way of real work (wave 5)
- [x] 06-20-PLAN.md — Rewrite the skills and the project instructions (wave 5)
- [x] 06-26-PLAN.md — Run the trial of both compilers on gsd-core (wave 5)

**Wave 6** *(blocked on Wave 5 completion)*
- [x] 06-09-PLAN.md — Prove the worktree block as a whole, measure the store and write it down (wave 6)
- [x] 06-21-PLAN.md — Rewrite the decision concepts and the text of the environment profile (wave 6)
- [x] 06-27-PLAN.md — Let the owner choose the bundled TypeScript version, then apply the choice (wave 6, stops for a person)

**Wave 7** *(blocked on Wave 6 completion)*
- [x] 06-10-PLAN.md — Store the compiler's answers once for each content (wave 7)
- [x] 06-22-PLAN.md — Rewrite the approved exception and have a person approve it again (wave 7, stops for a person)

**Wave 8** *(blocked on Wave 7 completion)*
- [x] 06-11-PLAN.md — Collect unused answer sets and measure the effect (wave 8)

**Wave 9** *(blocked on Wave 8 completion)*
- [x] 06-28-PLAN.md — Answer `atlas_impact` through the new Code Map, for direct users of one target (wave 9)
- [x] 06-31-PLAN.md — Capture the ways of using a name that the grammar misses today (wave 9)
- [x] 06-36-PLAN.md — Let git's history be read, and nothing be run by it (wave 9)

**Wave 10** *(blocked on Wave 9 completion)*
- [x] 06-29-PLAN.md — Give `touch` distances, affected tests and one order (wave 10)
- [x] 06-37-PLAN.md — Read history from git in Source Tree, once (wave 10)

**Wave 11** *(blocked on Wave 10 completion)*
- [x] 06-30-PLAN.md — Add subsystems and SDK uses to `touch` (wave 11)

**Wave 12** *(blocked on Wave 11 completion)*
- [x] 06-32-PLAN.md — Answer the kinds of question of MAP-02 through the Code Map (wave 12)

**Wave 13** *(blocked on Wave 12 completion)*
- [x] 06-33-PLAN.md — Say when a list of users may be incomplete, and where to look (wave 13)

**Wave 14** *(blocked on Wave 13 completion)*
- [x] 06-34-PLAN.md — Answer `touch` over content that is not written yet (wave 14)

**Wave 15** *(blocked on Wave 14 completion)*
- [x] 06-35-PLAN.md — Show the Code Map in `status` (wave 15)

**Wave 16** *(blocked on Wave 15 completion)*
- [ ] 06-38-PLAN.md — Answer when a file or a symbol changed (wave 16)
- [ ] 06-41-PLAN.md — Write down what identity means, before a second back-end arrives (wave 16)

**Wave 17** *(blocked on Wave 16 completion)*
- [ ] 06-39-PLAN.md — Answer what changed since a commit or a session (wave 17)

**Wave 18** *(blocked on Wave 17 completion)*
- [ ] 06-40-PLAN.md — Answer when a rule changed (wave 18)

**Wave 19** *(blocked on Wave 18 completion)*
- [ ] 06-42-PLAN.md — Finish the Code Map and history block: equal surfaces, docs and the amendment to ADR 34 (wave 19)

**Wave 20** *(blocked on Wave 19 completion)*
- [ ] 06-43-PLAN.md — Give the Command Runner a program that stays (wave 20)
- [ ] 06-45-PLAN.md — Lock codegraph's version and checksums, and have a person check them (wave 20, stops for a person)

**Wave 21** *(blocked on Wave 20 completion)*
- [ ] 06-44-PLAN.md — Allow one exact way to start codegraph, with git made harmless (wave 21)

**Wave 22** *(blocked on Wave 21 completion)*
- [ ] 06-46-PLAN.md — Give people one command that installs the locked codegraph (wave 22)

**Wave 23** *(blocked on Wave 22 completion)*
- [ ] 06-47-PLAN.md — Run codegraph beside Atlas and talk to it (wave 23)

**Wave 24** *(blocked on Wave 23 completion)*
- [ ] 06-48-PLAN.md — Give each worktree its codegraph database, and take it away again (wave 24)

**Wave 25** *(blocked on Wave 24 completion)*
- [ ] 06-49-PLAN.md — Make codegraph a back-end of the Code Map, in Atlas's words (wave 25)

**Wave 26** *(blocked on Wave 25 completion)*
- [ ] 06-50-PLAN.md — Answer routes, cycles and dead code with codegraph (wave 26)

**Wave 27** *(blocked on Wave 26 completion)*
- [ ] 06-51-PLAN.md — Handle a codegraph that fails (wave 27)

**Wave 28** *(blocked on Wave 27 completion)*
- [ ] 06-52-PLAN.md — Check edges that were found by name with the compiler (wave 28)

**Wave 29** *(blocked on Wave 28 completion)*
- [ ] 06-53-PLAN.md — Let codegraph shadow the alpha back-end on a sample (wave 29)

**Wave 30** *(blocked on Wave 29 completion)*
- [ ] 06-54-PLAN.md — Prove the codegraph back-end with the real program, and describe it (wave 30)

**Wave 31** *(blocked on Wave 30 completion)*
- [ ] 06-55-PLAN.md — Check a new version of codegraph before Atlas moves to it (wave 31, stops for a person)
- [ ] 06-56-PLAN.md — Print a brief that a planner can use (wave 31)
- [ ] 06-58-PLAN.md — Build the floor: who uses this name, read from the import lines (wave 31)
- [ ] 06-61-PLAN.md — Draw cases from past commits (wave 31)

**Wave 32** *(blocked on Wave 31 completion)*
- [ ] 06-57-PLAN.md — Bring the brief to gsd-core's planner (wave 32)
- [ ] 06-59-PLAN.md — Build the comparison of the two back-ends (wave 32)
- [ ] 06-62-PLAN.md — Show the first twenty keys to the owner, and wait (wave 32, stops for a person)

**Wave 33** *(blocked on Wave 32 completion)*
- [ ] 06-60-PLAN.md — Run the comparison on gsd-core and write it down (wave 33)
- [ ] 06-63-PLAN.md — Let four answerers take the cases, and count (wave 33)

**Wave 34** *(blocked on Wave 33 completion)*
- [ ] 06-64-PLAN.md — Run the commit cases and hand the report to the team (wave 34)

**Wave 35** *(blocked on Wave 34 completion)*
- [ ] 06-65-PLAN.md — Close the phase: read every new text once more, and check the whole (wave 35)

### Phase 7: Memory beside MemPalace

**Goal:** A person or agent asks "when was this decided?" or "when did this change?" and gets an answer with a cited source, leading from a symbol to the decision and the activity behind it, with Atlas recording verdicts, decisions and external events in one MemPalace palace per repository, and verdicts unaffected when MemPalace is absent; the linked-projects evidence is gathered for the team.
**Depends on:** Phase 6
**Requirements:** MEM-01, MEM-02, MEM-03, MEM-04, MEM-05, MEM-06, MEM-07, MEM-08, MEM-09, MEM-10, MEM-11, MEM-12, HIST-05, GUIDE-10, MEAS-03, EVAL-02
**Success Criteria** (what must be TRUE):
  1. Asking "when was this decided?" for a symbol returns the decision and the activity behind it with a cited source, and history answers link to the decisions and activity that explain a change, so memory questions answered with a cited source can be counted.
  2. Every verdict, redirect, escalation, dismissed finding and decision is recorded verbatim with its source and actor, arriving only through `tell` and queued so no verdict waits on Memory; secrets are scrubbed before writing and recalled text is fenced as untrusted; GitHub issues, triage, pull requests and reviews arrive as external events, and reverted pull requests are counted and marked where Atlas held a rule or finding covering the change.
  3. Each repository has one palace served by one MemPalace server on loopback with a token, started through `start(spec)` with its model-runtime telemetry off; a palace path inside a tracked directory is refused; on connect the adapter checks MemPalace's version and tool list and a mismatch degrades memory answers with the reason; each MemPalace release is checked against the team's definition of breakage; with MemPalace absent or down memory answers are `degraded` and verdicts are unaffected, and Atlas's tests pass without Python installed.
  4. Links tie a memory record to a symbol (Atlas identity, span and commit), a rule or a decision; links that no longer resolve are reported as a count and never dropped; a person promotes a recorded decision to an OKF Decision concept through `apply` after seeing its source, and an agent cannot.
  5. With MemPalace's own Stop and PreCompact hooks enabled, Atlas merges its findings into at most one Stop redirect per stop attempt and escalates on the second consecutive one.
**Evaluation item (PRD 14.2 item 2, linked projects):** instrument whether cross-repository questions are asked, spike the smallest option (search-only fan-out across the gsd-atlas and gsd-core palaces from a user-level workspace declaration) measured by memory questions answered with a cited source, and report to the Open GSD team. Shared decisions, shared rules and cross-repository blast radius are described for the team, not built.
**Open question for the team before capture is wired:** gsd-core's own `mempalace` capability writes a wing per project while team direction is one palace per repository for Atlas; how the two share a palace and who writes what is put to the Open GSD team (SUMMARY open question 1).
**Research needed at plan time:** HIGH. A MemPalace HTTP server per palace in solo use; whether MemPalace's own capture hooks can write through that server rather than the palace files; tool-surface churn; the gsd-core capability overlap; GitHub events intake (app or webhook vs polling through `gh`); embedding model licences.
**Plans:** TBD

### Phase 8: Grilling and Completeness through gsd-core

**Goal:** A feature request on gsd-core is grilled before work starts (by gsd-core's planner when one is in use, by Atlas in a direct conversation) and turned into a checklist that Atlas holds the agent to, so features and enhancements are not quietly dropped and vague points do not reach code unresolved; `status` reports the PRD section 12 measures Atlas can count.
**Depends on:** Phase 7
**Requirements:** GRILL-01, GRILL-02, GRILL-03, GRILL-04, GRILL-05, GRILL-06, GRILL-07, GRILL-08, GRILL-09, INTG-04, INTG-05, MEAS-02, MEAS-04, EVAL-04
**Success Criteria** (what must be TRUE):
  1. For a feature request, `ask({intent: 'plan'})` returns numbered questions in rounds, each with Atlas's recommended answer and the environment's rules and facts; points the Code Map, SDK Catalog or Memory can answer are looked up instead of asked and counted; gsd-core's discuss and spec steps receive the questions through a `discuss:pre` contribution and the planner asks the person; in a direct conversation Atlas asks itself; Atlas never runs its own interview inside a gsd-core session.
  2. A point left unanswered or answered `unknown` is researched and reported as pitfalls and issues needing resolution, never silently guessed; settled answers become OKF Decision and glossary proposals linked to the request that a person approves.
  3. The request becomes a checklist of its features and enhancements; only a person removes an item; an open item produces a redirect on stop, commit and pull-request events (merged into the one Stop verdict); an item counts as delivered only with evidence (linked symbols reachable, an affected test calls them, no stub markers); a contradiction between an item and an environment rule escalates at once; the checklist artifact's `items_open: N` is readable by gsd-core's `artifact-frontmatter-equals` gate, whose blocking is gsd-core's choice.
  4. `gsd-atlas status` reports per repository the PRD section 12 measures Atlas can count (completeness against the request checklist, vague points that reached code unresolved, rules followed when first written, wrong-platform API use reaching a commit, dismissed findings, work that does not complete for a reason Atlas should have answered, memory questions answered with a cited source), as counts and never as gates.
  5. A new evaluation (an agent following the environment's rules while building a real feature, on gsd-core and on the private Apple validation app) is drafted with the Open GSD team from these measures, and no gate is added until the team agrees what it tests.
  6. For a repository with a confirmed profile, a person can have past commits judged under today's rules and a seeded random sample of the blocks written to two answer sheets, which two readers fill in without seeing each other's, by four answers that the sheet defines (right; as written, but harmless; wrong; cannot tell); a person settles the differences and, without being told which is which, also answers 5 blocks of each rule on which two agent sessions agreed; the report gives for each rule the share of wrong blocks, alone and together with the harmless ones, each with its 95% interval and its number per 1,000 commits, how often the readers agreed, how many agreed blocks the person answered differently and what could not be judged; nothing from the repository is run, nothing leaves the machine and no number is a gate. The first plan does this for one built-in rule on this repository, up to 30 blocks (ADR 55).
**Research needed at plan time:** LOW-MEDIUM. Check the gsd-core side of the contract only: the capability manifest, `discuss:pre` and `plan:pre` contributions and the `artifact-frontmatter-equals` gate; grilling follows a documented skill pattern.
**Plans:** TBD

### Phase 9: Apple SDK Set: Exact Facts and the Parser Tier

**Goal:** On an Apple project, an agent using an API above a platform's deployment target, a deprecated API with a replacement, or a required-reason API without a privacy reason is redirected with cited facts built on the developer's Mac from their own tools, never from a shipped corpus; Swift and Objective-C code questions are answered by the parser tier, which says so; and a run without Apple facts reports Apple rules as `unchecked` instead of passing quietly.
**Depends on:** Phase 8
**Requirements:** PROF-02, SDK-04, SDK-05, SDK-06, SDK-08, SDK-09, MAP-11, INTG-07
**Success Criteria** (what must be TRUE):
  1. On an Apple project Atlas proposes a profile per target from Xcode build settings and each installed SDK's `SDKSettings.json`, covering the platforms the project selects (macOS, iOS, iPadOS, watchOS, tvOS, visionOS), and a person confirms it through the Phase 4 CLI.
  2. On a Mac, Apple facts are built from the installed SDKs (`xcrun`, `SDKSettings.json`, `.swiftinterface`, `swift-symbolgraph-extract`) keyed by USR; documentation JSON is fetched on the user's machine, lazily for symbols in use, refreshed with `ETag`/`Last-Modified`, and stored as facts, ids, links and brief quotes only; the installed SDK wins where the two disagree, a missing field is `unknown`, and whether an API category needs a privacy reason code is an exact fact. On the private Apple validation app the three exact-fact redirects occur, with only the outcome reported here.
  3. Swift and Objective-C questions are answered by codegraph's parser tier where no Mac build is available, and the answer says so; an edit through an Xcode MCP write tool meets the same `PreToolUse` redirect as a file edit.
  4. A missing Xcode, SDK or source lists the dependent rules under `unchecked` with the reason, and a Linux CI run without Apple facts reports the count of unchecked Apple rules instead of passing quietly.
  5. Every Apple fixture in the repository is synthetic or from public sample code and carries a provenance header, and CI fails on one without; no code, results, store, palace or diagnostics data from the private Apple validation app enter the repository.
  6. On a Mac with Xcode, `gsd-atlas init` finds Xcode and installs, as far as Xcode supports it, Atlas's skills and hooks for Claude in Xcode and its MCP server, skills and hooks for Codex in Xcode; what Xcode does not support is named in the docs.
**Evaluation item (PRD 14.2 item 1, Swift and Objective-C half):** run the alpha-versus-codegraph comparison for Swift on the private Apple validation app on a Mac, with results kept off this repository, and report the outcome to the Open GSD team.
**Research needed at plan time:** HIGH. The Apple documentation JSON shape (undocumented); `swift-symbolgraph-extract` flags on a Mac; Xcode target-to-file mapping; Xcode MCP tool names and surfaces; whether Claude and Codex in Xcode read skills and hooks, and from which folders.
**Plans:** TBD

### Phase 10: Apple Guidance and the Precise Swift Tier

**Goal:** On a Mac, the Human Interface Guidelines, the App Store Review Guidelines and swift.org guidelines reach the agent as cited guidance that becomes enforceable only after a person signs it and keeps its signed meaning when the source moves, and Swift references and call hierarchy come from the compiler-exact tier, falling back to the parser tier and saying so.
**Depends on:** Phase 9
**Requirements:** RULE-09, RULE-10, MAP-12, SDK-10
**Success Criteria** (what must be TRUE):
  1. HIG per platform, App Store Review Guidelines cited by number and swift.org guidelines are served as cited guidance and never block until a person signs a rule, from a sign-off queue ordered by how often a rule would fire and grouped by source page and platform.
  2. When an exact-fact source changes, its rules move to the new revision at once and the change is listed; when a prose source changes, the signed revision keeps enforcing, flagged `source-changed`, until a person signs the new one.
  3. On a Mac with Xcode, the precise Swift tier (sourcekit-lsp and IndexStoreDB, started through the Command Runner) answers references and call hierarchy labelled with its tier and build watermark, and falls back to the parser tier, saying so, when its index is stale or missing.
  4. When Xcode is running, Atlas uses Xcode MCP as an optional source, reading its tool list live; when it is absent, answers degrade without failing.
**Research needed at plan time:** HIGH. Xcode-project index completeness through xcode-build-server vs sourcekit-xcode-bsp (licence and release status unchecked; spike on a public sample app); USR stability across Xcode versions; feature-detecting the experimental `sourcekit/*` requests; the sign-off queue design.
**Plans:** TBD

### Phase 11: Improver, Autonomy as Configuration and Opt-in Usage Counts

**Goal:** Atlas reviews its own verdict history and proposes improvements (a hook for a rule agents keep breaking, a skill for a question asked often, a review of a rule people keep dismissing, a refresh for a changed source) that a person approves by default and can revert, and a person can opt in to usage counts that are off by default and send only the published list.
**Depends on:** Phase 7
**Requirements:** IMPR-01, IMPR-02, IMPR-03, IMPR-04, IMPR-05, IMPR-06, TELE-01, TELE-02, TELE-03, TELE-04, TELE-05, TELE-06, TELE-07, TELE-08
**Success Criteria** (what must be TRUE):
  1. `review(since)` runs on demand, at ship or when recorded events cross a configured threshold, never as a constantly running scheduler, and proposes hooks, skills, rule reviews and source refreshes, each showing its evidence and none resting only on a measure the proposal itself would move.
  2. Every proposal goes through `apply` as a draft and a person approves each by default; the autonomy level is user-level configuration set by a person, which an agent, an MCP tool or repository configuration cannot raise; stable prose-interpreted and business rules never change without a person; every change Atlas writes is recorded in Memory with its OKF difference and can be reverted from that record.
  3. Usage counts are off by default: the installer asks once ("Would you be willing to provide…"), lists exactly what is sent, says it is used only to improve Atlas and never sold or shared, and defaults to No; MCP-only and `npx` installs stay off; only a person can opt in, through `gsd-atlas telemetry on|off|show` or user-level configuration; counts are always off when `CI` is set, `DO_NOT_TRACK=1` or `ATLAS_TELEMETRY=0`; codegraph's and MemPalace's model-runtime telemetry follow the same answer, and a network-denied test shows nothing leaves when off.
  4. A report holds only the ten published counts with sizes and times as ranges and no ID of any kind, is written locally as readable JSON before it is sent and kept, and goes over OTLP/HTTP to the team's collector, whose configuration and aggregation code are public in the repository and which drops anything not on the list, keeps no IP addresses or access logs, deletes raw files under ADR 15's retention limit and publishes totals only; the published list matches `telemetry show` in CI, and a newly added count stays off for an existing opt-in until the person opts in again.
**Research needed at plan time:** LOW. A small module over existing Metrics and Memory; ADR 15 and the team's telemetry decisions set the rules. Open question for the team: update `DESIGN.md` and `DIAGNOSTICS.md`, which still say "no telemetry", in this phase (SUMMARY open question 13).
**Plans:** TBD

### Phase 12: Coordination, then Published Review Verdicts

**Goal:** Two agents in one repository work without silently overwriting each other: each claims its targets and gets their blast radius, an edit into another agent's lease is redirected naming the other intent, and review verdicts are published in a schema gsd-core's `code-review` lane and Warden can read.
**Depends on:** Phase 6, Phase 7
**Requirements:** COORD-01, COORD-02, COORD-03, COORD-04, COORD-05, COORD-06, COORD-07, COORD-09
**Success Criteria** (what must be TRUE):
  1. An agent claims an intent for its targets and gets a lease with the targets' blast radius from `touch`, and releases it; claims are all-or-nothing on direct targets, and dependents of another agent's targets come back as warnings, not conflicts.
  2. A second agent's edit to a target under the first agent's lease gets a redirect naming the other intent and agent, under the same block, redirect and escalate rules, and the pre-commit check honours other agents' leases by their generation numbers.
  3. Leases renew on every `tell` and expire on session end, after a configured idle period or on missed renewals; crashed, paused and two-agent-cycle cases are tested and never deadlock; leases are recorded in Memory's event log; `status` states that coordination covers one machine until the team-store evaluation reports.
  4. Review verdicts are published in a schema that gsd-core's `code-review` lane and Warden can read, and Atlas posts no review comments itself.
**Research needed at plan time:** MEDIUM. Lease and fencing patterns are well known; the risk is `touch` completeness, measured in Phase 6 (EVAL-05). The style fingerprint (third in team order) is deferred past v0.2 as STYL-01; whether it belongs in v0.2 is put to the team (SUMMARY open question 10).
**Plans:** TBD

### Phase 13: Deployments and the Team-Store Evaluation

**Goal:** A team runs the same Atlas modules from reference Docker Compose or Kubernetes (Azure AKS) files, with CI and pull-request events reaching the server, Apple facts arriving from a Mac runner, and developers keeping a local Atlas for edit-time hooks; the server-store evidence is gathered for the team.
**Depends on:** Phase 10, Phase 12
**Requirements:** DEPL-01, DEPL-02, DEPL-03, DEPL-04, DEPL-05, DEPL-06, DEPL-07, DEPL-08, EVAL-03
**Success Criteria** (what must be TRUE):
  1. A team runs Atlas from the reference Docker Compose file, with one MemPalace container per palace (embedding model pre-seeded) and the store on local block storage, and runs the same modules from the reference Kubernetes manifests with Azure AKS as the enterprise case; every module can be deployed on its own with its configuration documented.
  2. In the server deployments the Guide is reached over HTTP routed by repository and worktree, and a test with two replicas and a pod restart mid-session keeps sessions on the right replica; CI and pull-request events reach the server Atlas through `tell`.
  3. A Mac runner builds an Apple SDK facts snapshot keyed by SDK id that a server imports and answers precise Swift questions at a commit, with uncommitted files falling back to the parser tier and the answer saying so; a Linux CI job runs the reference compositions and shows no Mac-only binary is called.
  4. The deployment docs state that developers keep a local Atlas for edit-time hooks, because a server cannot see uncommitted edits.
**Evaluation item (PRD 14.2 item 3, server store for teams):** compare per-repository SQLite on block storage, a server database as a second Fact Store implementation, and the hybrid (a server database only for leases and the session ledger) in the Docker Compose and Kubernetes deployments, against criteria the Open GSD team chooses (SUMMARY open question 6), and report the evidence to the team.
**Research needed at plan time:** HIGH. The team-store evaluation; multi-replica session state; Mac-runner capacity.
**Plans:** TBD

## Progress

**Execution Order:**
Phases execute in numeric order: 4 → 5 → 6 → 7 → 8 → 9 → 10 → 11 → 12 → 13

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 4. Resident Guide, Hook Path and Environment Profile | 29/29 | Complete    | 2026-12-23 |
| 5. Rulebook and Node/TypeScript SDK Facts: First Block and Redirect | 69/69 | Complete    | 2026-12-25 |
| 6. Code Map, codegraph Adapter and Code History | 37/65 | In Progress | - |
| 7. Memory beside MemPalace | 0/TBD | Not started | - |
| 8. Grilling and Completeness through gsd-core | 0/TBD | Not started | - |
| 9. Apple SDK Set: Exact Facts and the Parser Tier | 0/TBD | Not started | - |
| 10. Apple Guidance and the Precise Swift Tier | 0/TBD | Not started | - |
| 11. Improver, Autonomy as Configuration and Opt-in Usage Counts | 0/TBD | Not started | - |
| 12. Coordination, then Published Review Verdicts | 0/TBD | Not started | - |
| 13. Deployments and the Team-Store Evaluation | 0/TBD | Not started | - |

---
*Roadmap created: 2026-12-21 for milestone v0.2 Guide, Map and Memory*
