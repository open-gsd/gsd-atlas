# gsd-atlas

A live, local map of a codebase and the platform SDKs it targets, served to coding agents. This glossary fixes the words used across the design docs and ADRs.

## Code facts

**Local fact**:
A fact derivable from one file's content alone, such as a definition, an import as written, or a reference site. Shared by every branch and worktree that has that content.
_Avoid_: raw fact, file fact

**Resolved edge**:
A reference bound to the definition it points at. Depends on the rest of the project, so it belongs to one overlay snapshot and resolution context.
_Avoid_: link, binding, resolved fact

**Overlay**:
The mapping from a worktree's or branch's paths to the content each path currently has.
_Avoid_: view, snapshot (a snapshot is one overlay at one moment)

**Symbol identity**:
What makes a symbol "the same symbol" across edits: its repo, path, qualified name, kind and overload discriminator. A symbol's content version is separate.
_Avoid_: symbol id, symbol hash

**Package**:
A unit of code distribution that files import from, such as an npm package or a Swift package.
_Avoid_: module (see **Language module**)

**Confidence**:
How certain a fact is: `EXTRACTED` (read directly or compiler-resolved) or `INFERRED` (matched by name).
_Avoid_: score, certainty

**Watermark**:
The point up to which a worktree's files have been indexed, attached to every answer.
_Avoid_: freshness token, version stamp

## Languages and tiers

**Language module**:
A data folder that teaches gsd-atlas a language: manifest, grammar, queries and fixtures. Always written "language module" in full.
_Avoid_: plugin, language pack, module (unqualified)

**Grammar Engine**:
The one shared implementation that runs every language module's grammar and queries and resolves references by name.
_Avoid_: parser, extractor

**Tier**:
A level of precision a language can reach: Grammar (always), Precise (optional), Platform (optional).
_Avoid_: level, mode

**Precise resolver**:
A pluggable source of compiler- or index-accurate resolved edges, such as a SCIP index or a compiler adapter, that supersedes name-matched edges at the same span.
_Avoid_: compiler tier, LSP

## Platform

**SDK provider**:
A registered source of platform API facts (Apple, Node, glibc, Go, and so on), chosen by a project's targets rather than by file extension.
_Avoid_: platform plugin, language platform

**SDK id**:
The identity of one installed SDK: platform, version, build and variant, so betas and variants never collide.
_Avoid_: SDK version

**Symbol key**:
A provider's own identifier for an SDK symbol. It is meaningful only within one SDK id.
_Avoid_: USR (an Apple-specific kind of symbol key)

**Availability**:
When an SDK symbol was introduced, deprecated, obsoleted or renamed, on one or more axes such as an OS or a browser.
_Avoid_: since-data, version info

## Running things

**Command runner**:
The single place where gsd-atlas starts an external program, and the only place that decides whether it may.
_Avoid_: executor, shell helper

**Built-in provider**:
A first-party provider shipped with gsd-atlas that runs a fixed, known command and is on by default.
_Avoid_: default plugin, trusted plugin

**Fact Store**:
The one module that holds, lifecycles and serves everything gsd-atlas has learned about a repo.
_Avoid_: database, index, cache

## Runtime structure

**Host**:
The one per-user process that accepts requests and builds a tenant for each repo.
_Avoid_: daemon, server

**Tenant**:
Everything held for one repo: its Source Tree, Fact Store, Indexer, Query and Policy. Isolated from every other repo's tenant.
_Avoid_: session, project

**Source Tree**:
The git-derived view of a worktree: which files count as source, their content hashes, what a file looked like at a commit, and the repo's identity.
_Avoid_: workspace, git layer

**Indexer**:
The module that turns file and git changes into stored facts and can bring named paths up to date on demand.
_Avoid_: watcher, crawler

**Governor**:
The one machine-wide scheduler that decides what runs when and within what memory budget.
_Avoid_: scheduler, resource manager

**Query**:
The module that turns a request into a ranked, cited, budgeted answer. MCP, CLI and hooks are only ways of calling it.
_Avoid_: search, API

**Policy**:
The module that decides whether an agent's action is allowed, adjusted or blocked, using what that agent has already done.
_Avoid_: enforcement, rules engine

**Workspace**:
A set of repos the user has declared may be queried together.
_Avoid_: monorepo, project group

## Value measurement

**Metrics**:
The module that records, locally and best-effort, what atlas did and what it cost, and builds the dashboard report from it.
_Avoid_: telemetry, analytics

**Dashboard**:
The local report of what atlas delivered and cost, where every figure is labeled by how it was obtained.
_Avoid_: scoreboard, ROI report

**Measured / Estimated / A/B**:
The three classes of figure. Measured is observed directly; estimated is modelled from a stated method with a range; A/B is a difference observed between runs with hooks off, advise and enforce.
_Avoid_: savings (unqualified)

**Context kept out**:
An estimate of how much file content an agent did not have to read because an atlas answer replaced a search or read.
_Avoid_: tokens saved

## Technical names and verbs in agent text

Agent text may use these names and verbs as they stand. The other terms of this glossary are technical names too. Words from code, such as a command, a tool name or a key, stand in code marks.

### Names

**Worktree**:
One checked-out folder of a repository, with its own files and its own place in the history.

**Index**:
The stored facts about the files of a worktree, which answers are built from.

**Overlay**, **Watermark**:
As defined under [Code facts](#code-facts).

**Blast radius**:
The callers, referrers and importing files that a change to a symbol can reach.

**Code map**:
The answers about how code connects: definitions, references, callers and imports.

**Adapter**:
The code that lets Atlas ask another program a question and read its answer in Atlas's own form.

**Citation**:
The file, line and column, or the source, that shows where a fact comes from.

**Environment profile**:
The record of the platforms and versions a project targets, which a person confirms.

**Rule**:
A statement that a change is checked against, with its source.

**Break**:
One place where a change does not follow a rule.

**Approved way**:
What a rule says to do in place of a break.

**Verdict**:
The answer of a check: the change can proceed, it gets a redirect or it must escalate.

**Hook**:
A command that a coding tool runs at a set moment, such as before an edit or a commit.

**Session**:
One run of an agent, from its start to its end.

**Question**:
One message that asks Atlas for knowledge.

**Answer**:
The data that Atlas gives for a question or a lookup.

**Event**:
One message that tells Atlas about a moment in a session, for example an edit or a decision.

**Commit**:
One recorded change in the history of a repository.

**ADR**:
A record of one design decision, with its status.

**Exception**:
A record that a person approves and that permits one use which a rule does not permit.

**Draft**:
A file that an agent writes to propose a rule or an exception, before a person approves it.

**Planner**:
The role that writes the plan an agent works from.

**Session context**:
The short text that Atlas gives an agent at the start of a session and before compaction.

**Checklist**:
A list of points that a person wrote, which an agent goes through for a task.

**Writer lease**:
The right of one process to write the index of a repository.

**Required reason**:
An approved code in a privacy manifest that tells why an app uses one of a group of APIs.

**Plan**:
A record of the work that the project or an agent will do, and in which steps.

**Proposal**:
A record of a decision that the team has not accepted, such as an ADR with the status "Proposed".

**Amendment**:
Text with a date that is added at the end of a record to change it.

**Evaluation**:
The set of scripts and data that measured the results of Atlas.

**Success measure**:
A value that shows if the project does what it is for.

**Goal**:
A result that the work must get.

### Verbs

**Index**:
Read files and store the facts about them.

**Reconcile**:
Compare the stored facts with the files as they are now, and correct the facts.

**Redirect**:
Stop a change and name the approved way, so that the agent can try again.

**Escalate**:
Stop a change and give the decision to a person.

**Check**:
Compare a change with the rules.

**Commit**:
Record a change in the history of a repository.

**Lint**:
Run the linter of a project on its code.

**Ask**:
Send a question to Atlas, or to a person.

**Tell**:
Send Atlas an event.

**Explain**:
Give the source and the details of a fact or of an answer.

**Run**:
Start a program or a command.

**Load**:
Read a part of a program, for example a language module, into the program that uses it.

**Edit**:
Change the text of a file. An edit is one such change.

**Match**:
Find that two names or two texts agree. A match is one such result.

**Resolve**:
Find the definition that a reference points at.

**Confirm**:
State as a person that a record, for example the environment profile, is correct.

**Depend on**:
Use another part of the code, and thus change with it.

**Plan**:
Decide the steps of a piece of work before you do it.

**Deny**:
Refuse an edit or a command, as a hook of a coding tool does.

**Implement**:
Give the code for what an interface declares.

**Compile**:
Make a program, or a file that a computer can run, from source code.

**Parse**:
Read source code and find its structure.

**Capture**:
Of a query, select a part of the code and give it a name.

**Import**, **Export**:
Use a name from a different file, or give a name that a different file can use.

**Pass**, **Fail**:
Of a check, a test or a command, end without an error, or end with an error.
