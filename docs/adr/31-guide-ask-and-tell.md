# ADR: The Guide asks and tells

- **Status:** Proposed (2026-12-21). Atlas is alpha; this record is an open proposal.
- **Issue:** [#31](https://github.com/open-gsd/gsd-atlas/issues/31)
- **Supersedes (proposed):** [12-query-and-policy](12-query-and-policy.md)
- **Merges (proposed):** [13-mcp-contract](13-mcp-contract.md)
- **Part of:** [30-atlas-module-map](30-atlas-module-map.md)
- **Built on:** [PRD](../PRD.md) sections 4.3, 4.9 and 7
- **Checked against:** `main` at 417b812

## Context

Every surface reaches Atlas: MCP, the CLI, hooks in Claude Code, Codex, Cursor and git, skills, Xcode, gsd-core's planner and Warden. The hot path is a pre-edit hook with a budget near 20 ms; the slow path is grilling a feature request. The Open GSD team settled that when an agent asks, Atlas is the enforcer, and that a hook should "block and redirect to appropriate path, always", the same for solo and enterprise use.

The alpha split answering (Query, `ask(request) → Envelope`) from enforcing (Policy, a pure `decide(event, ledger, answer)` that was never built). Each hook adapter had to fetch the one answer a rule needed and pass it to Policy, so the sequencing lived in every adapter.

## Decision

1. **One module, the Guide, with two entry points.**
   - `ask(question, session) → Answer`: knowledge out. A question has an intent (`how`, `impact`, `history`, `check`, `plan`, `review`), optional text and optional anchors (symbols, files, a diff, SDK symbols, a request id), a token budget and a cursor.
   - `tell(event, session) → Verdict`: something happened, so what now? Events are session start and end, stop, before and after an action (edit, write, search, command, commit, push, pull request), an answer to a grilling question, a decision, and an external event such as a GitHub event.
   - The session names the worktree, the session and agent ids where the host has them, who is calling (an agent or a person), the surface, and the planner if one is in use.
2. **`ask` writes nothing durable.** Its one write is a disposable "consulted" mark in the session. Memory, decisions, answers and checklists change only through `tell`.
3. **A verdict is `proceed`, `redirect` or `escalate`.** `redirect` and `escalate` carry the rule, the approved way and the facts by type, so a block without them cannot be built.
4. **No facts, no block.** A verdict blocks only on a broken rule that may be enforced ([32](32-rulebook-and-rule-lifecycle.md)), with fresh facts and an approved way. The Guide brings touched paths up to date before deciding. If the facts stay stale, or Atlas has no approved way to offer, it answers `proceed` with the context and the reason in `degraded`.
5. **"Always" depends on the change, not on the ledger.** Whether a change is blocked depends on the change, not on whether the agent asked first. A compliant retry passes because it no longer breaks the rule. The session ledger only trims facts already given and counts repeats.
6. **Repeated redirects escalate.** When the same session, rule and target are redirected twice, the next verdict is `escalate`: still a block, now handed to the planner or a person. The Open GSD team accepted (2026-12-21) that this can stall an unattended swarm; it never quietly opens.
7. **No modes.** The same event gets the same verdict on every surface and in every deployment. The surface changes only who receives grilling questions.
8. **Atlas unreachable: fail open.** When a hook cannot reach the Guide, it allows the action; the git pre-commit hook and CI run `tell(before commit)` as the backstop (the Open GSD team, 2026-12-21).
9. **Enforcement state is internal.** The session ledger, consulted marks, open findings and the loop guard live inside the Guide. The alpha's pure `decide` stays as an internal seam for its own tests, not part of the interface.
10. **The response envelope carries over from [13](13-mcp-contract.md):** data, citations, watermark, `degraded`, `truncated`, the `more` cursor and hints; token budgets; fencing of untrusted text. Each answer also names the tier that produced it.
11. **Generated surfaces.** The MCP tools, CLI subcommands and skill routing are generated from a published schema of question intents and event kinds. The MCP adapter exposes one named tool per intent, because agents pick tools by name.
12. **Performance.** `tell` before an action reads stored facts only, with a p99 target of 20 ms. `ask` is cut to the token budget (default 2,000) with a cursor for the rest. Memory writes never sit on the hot path.
13. **Errors.** Domain problems come back in `degraded`, never as throws. The calls reject only `bad_request`, `unknown_worktree`, `not_permitted` (for example an approval sent by an agent) and, for the remote adapter, `unavailable`. Events are idempotent by id.

## Consequences

- Each hook adapter shrinks to a few lines: `proceed` becomes allow with context; `redirect` and `escalate` become a block whose reason is the rule, the approved way and the facts.
- Warden and gsd-core read the same published verdict, so neither is pinned to Atlas.
- Session state makes the Guide stateful; replicas in Kubernetes need sticky routing until a shared ledger exists (a hypothetical seam in [30](30-atlas-module-map.md)).
- `Answer` is a wide type that each intent fills in part, so callers learn which fields each intent returns.

## Alternatives considered (design it twice)

| Design | Interface | Why not picked |
|---|---|---|
| Minimal: `ask` and `tell` | Two calls; verdict types carry rule, way and facts | **Picked**, with the additions below |
| Flexible: `ask`, `judge`, `record`, `catalogue`, open string kinds in a registry | Four calls, surfaces generated from the catalogue | String kinds give up compile-time checks and tend to become a plugin system with stability promises. Its generated surfaces are kept (decision 11) |
| Common caller: one `guide(moment)` taking a union or plain text | One call returning ready-to-paste text | One entry point serving 20 ms hooks and long grilling hides cost in the moment kind, and structured callers (Warden, the planner) learn more interface, not less. Its "no facts, no block" and ledger-free "always" are kept (decisions 4 and 5) |

Sources: PRD sections 4.3, 4.9 and 7; [13-mcp-contract](13-mcp-contract.md); [12-query-and-policy](12-query-and-policy.md); `docs/AGENT-INTEGRATION.md`; the Open GSD team's answers of 2026-12-21.

## Amendment 2026-12-23: several breaks, repeats, the diff check, Stop and an asked check (Proposed)

Phase 5 built the enforcing part of the Guide. This section says what the code does where it adds to or differs from the decisions above.

1. **The verdict has more fields, all additive, under the same id `gsd-atlas.verdict/1`.** One verdict holds the breaks of a change: the first in `rule`, `approved_way` and `facts`, the others in `more_breaks`, and `omitted` counts those left out. It can also hold `advice`, `unchecked` (rule and reason), `checked`, `elsewhere`, `already_written`, `draft_path` and `escalation`. A reader of the earlier shape sees one true break, and a stored verdict of that shape still reads.
2. **Only what a change adds blocks.** A use that was there before is advice, and moving code adds none.
3. **The target of a repeat is the file** (decision 6). Redirects are counted for each session, rule and file, and the agents of one session share the count. After two, the next verdict for that rule and file is `escalate`. A count of one rule over several files is kept and does not escalate by itself. No event clears a count.
4. **The check after a shell command.** Atlas looks at the working tree just before and just after the command and holds the session only to uses the command added. A file that matches `HEAD` afterwards brings no break, since commit and CI judge what is committed. Changes that are not from this session are listed in `elsewhere` and hold nobody. A break is redirected as already written, and Atlas changes and reverts nothing. When the same rule and file were redirected before, it escalates at once (`another_way`). A look that takes too long is given up and holds nothing against the session. A single command that writes and commits is not seen here.
5. **One hold at Stop.** The first Stop with open breaks holds the agent with all of them in one message. A later Stop with one still open escalates (`still_open_at_stop`) and the session can end. This differs from "still a block" in decision 6: at Stop the second verdict does not hold the agent. The break is still judged at commit and in CI.
6. **`ask` with the check intent runs the full lane.** It judges the working tree against `HEAD`, or against the merge base with a given base, with the linter, and gives older breaks as a count. It counts no redirect, so it never escalates. It gives the verdicts of the commit hook and CI with one exception: while the repository's ESLint configuration files are not those of the last commit, the linter's rules are unchecked with that reason ([4](4-command-runner.md)). That does not cover a local file or package that the configuration loads. Also, an ask about the working tree asks for no approval of a changed rule file, which the commit hook and CI do ([32](32-rulebook-and-rule-lifecycle.md)).
7. **The backstop and failing open** (decision 8). The pre-commit hook and CI run `gsd-atlas check` rather than `tell`. One case stops a commit: when Atlas fails to load once and starts again right after, the hook cannot tell this from a refused command line, so that commit stops and the message says to commit again. A failure that lasts lets the commit go ahead with a warning.
8. **Codex.** `gsd-atlas hook codex <event>` answers Codex's hooks from the same Guide. Those hooks belong in the user's own Codex settings, never in the repository.
9. **Limits.** Neither the Claude Code hooks nor the Codex hooks were tried in a live session. The session ledger's upgrade is one-way: an older Atlas refuses the newer file.

Sources: [PRD](../PRD.md) sections 4.3 and 4.9; the Open GSD team's phase 5 decisions D-27, D-28, D-29, D-30, D-32, D-50, D-51 and D-52 in `05-CONTEXT.md`; `src/guide/`, `src/host/diff-check.ts`, `src/host/check.ts`, `src/hook-adapters/`.

## Amendment 2026-12-25: no check around shell commands without a confirmed profile (Proposed)

The Open GSD team decided that the check around shell commands stays quiet in a project without a confirmed profile. This section narrows points 4 and 5 of the amendment of 2026-12-23.

1. **What is off.** Where the environment profile is known not to be confirmed (missing, a draft, changed since its confirmation with no confirmed one committed, or unreadable), Atlas takes no look before or after a shell command or at Stop. It asks the rules nothing there, says nothing and holds nobody.
2. **Why.** The hooks are installed for the user and run in every project. There the look could only advise, and it cost time.
3. **What stays.** The advice before an edit and the asked checks are as before.
4. **A profile that is or may be in force keeps the check on.** A confirmed and committed profile stays in force while its file is changed or removed. While git cannot say whether the committed profile is confirmed, the look is made as before.
5. **A profile confirmed in a session.** The first command that starts after it is checked. A command that began without a confirmed profile and ends under one lists the rules as unchecked (`look_unfinished`) and holds nobody for what it wrote, also where the command itself brought the profile back. Until the first check after the confirmation, no changed file is named as another's, whoever changed it. What was written unwatched is left to commit and CI. For this Atlas keeps notes in the session ledger: one for the session, and one for each unwatched command while it runs.
6. **A profile lost in a session.** The check ends. Open breaks stay in the ledger and count again after a new confirmation. A record of an earlier command that no look finished, with nothing noted of what the command left, counts nothing where commands ran unwatched after it, and the rules are listed as `look_unfinished`. Where one command takes the profile away and a later one brings it back, what was written in between is not checked here; commit and CI still judge it.
7. **The built-in rules for the protected files.** This also narrows point 8 of the amendment of 2026-12-23 in [32](32-rulebook-and-rule-lifecycle.md): without a confirmed profile they advise before an edit and in an asked check, and after a shell command they now say nothing.

Sources: [PRD](../PRD.md) sections 4.3 and 4.9; the Open GSD team's decision of 2026-12-25; `src/host/guide.ts`, `src/host/diff-check.ts`.

## Amendment 2026-12-27: answers that look right, repeats, and the tools that are listed (Proposed)

From Google Cloud's guide to agent design patterns and the evidence listed in [22](22-guide-role-in-the-software-factory.md), amendment of 2026-12-27. Nothing here changes a verdict. The decisions above stand unedited.

1. **A gap is stated beside the data (extends decision 10).** An agent carries a wrong result that looks whole into every later step, and recovers from it far less often than from an error. Where Atlas knows that a list may be incomplete or old, the list itself says so, in one sentence next to its items. `degraded` keeps the code for programs. This applies to every intent, as PRD section 4.4 already asks of the code graph.
2. **Nothing found is not the same as nothing there.** An empty answer says which of the two it is: Atlas looked everywhere it covers and there is none, or there are places it could not look, with the reason.
3. **A repeat says what repeated (extends decision 6).** Redirects are counted for each session, rule and file, and the agents of one session share the count. Two cases therefore look alike: an agent that sends the same change again, and one that tries another way or is a different agent. For each redirect the ledger also notes whether the change is the same as the last one, and which agent sent it where the host says. The escalation text names the case, so that a planner or a person knows whether the agent is stuck or the approved way doesn't fit.
4. **The rule for escalating stays as it is.** The notes of point 3 show how often two agents of one session use up each other's tries. Whether to count for each agent is the Open GSD team's decision, taken from those counts.
5. **A tool that can't answer yet isn't listed (narrows decision 11).** `atlas_history`, `atlas_plan` and `atlas_review` are offered to agents today and answer `not_built`. Google's guide warns that an agent can get worse as its tools grow in number, and [OpenAI's guide](https://openai.com/business/guides-and-resources/a-practical-guide-to-building-ai-agents/) says that overlap between tools matters as well as their number. Neither gives a measurement. An intent's tool is listed once a back-end answers it. `not_built` stays in the schema for callers that ask anyway.
6. **Two tools for one question is a question for the team.** The server lists 14 tools, and the descriptions of the older `code_` tools name the intent tool that asks the same thing. The proposal is to leave a `code_` tool out of the default list once its intent tool gives everything it gives, and to keep it on the command line. Until then nothing is removed.

**Measures, none based on time.** Answers later found incomplete that didn't say so; escalations by case (same change, another way, another agent); and calls that ask a `code_` tool and its intent tool the same question in one session.

Sources: [22](22-guide-role-in-the-software-factory.md), amendment of 2026-12-27; `docs/reference/mcp.md` and `src/guide/ledger.ts` at c01f3b8; [PRD](../PRD.md) sections 4.3 and 4.4.
