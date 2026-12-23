---
phase: 04-resident-guide-hook-path-and-environment-profile
verified: 2026-12-23T05:44:04Z
status: gaps_found
score: 1/5 must-haves verified
covered_files: [".github/workflows/ci.yml",".github/workflows/release.yml",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-01-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-01-SUMMARY.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-02-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-02-SUMMARY.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-03-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-03-SUMMARY.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-04-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-04-SUMMARY.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-05-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-05-SUMMARY.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-06-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-06-SUMMARY.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-07-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-07-SUMMARY.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-08-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-08-SUMMARY.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-09-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-09-SUMMARY.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-10-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-10-SUMMARY.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-11-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-11-SUMMARY.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-12-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-12-SUMMARY.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-13-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-13-SUMMARY.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-14-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-14-SUMMARY.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-15-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-15-SUMMARY.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-16-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-16-SUMMARY.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-17-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-17-SUMMARY.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-18-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-18-SUMMARY.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-19-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-19-SUMMARY.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-20-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-20-SUMMARY.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-21-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-21-SUMMARY.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-22-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-22-SUMMARY.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-23-PLAN.md",".planning/phases/04-resident-guide-hook-path-and-environment-profile/04-23-SUMMARY.md","eslint.config.js","okf/decisions/alpha-verdict-bin.md","okf/decisions/alpha-verdict-ci-gates.md","okf/decisions/alpha-verdict-cli.md","okf/decisions/alpha-verdict-command-runner.md","okf/decisions/alpha-verdict-fact-store.md","okf/decisions/alpha-verdict-facts.md","okf/decisions/alpha-verdict-host-client.md","okf/decisions/alpha-verdict-host.md","okf/decisions/alpha-verdict-lint.md","okf/decisions/alpha-verdict-mcp-shim.md","okf/decisions/alpha-verdict-project-model.md","okf/decisions/alpha-verdict-query.md","okf/decisions/alpha-verdict-skills.md","package-lock.json","package.json","schemas/gsd-atlas-guide.schema.json","schemas/gsd-atlas-verdict.schema.json","scripts/ci-config.test.ts","scripts/hook-roundtrip.ts","scripts/host-outage-e2e.test.ts","scripts/host-resident-e2e.test.ts","scripts/schema-build.ts","scripts/schema-lib.ts","scripts/skills.test.ts","scripts/verdict-parity.test.ts","skills/gsd-atlas-module-author/SKILL.md","skills/gsd-atlas/SKILL.md","src/bin/cli-main.ts","src/bin/compose.ts","src/bin/gsd-atlas-host.ts","src/bin/gsd-atlas-mcp.ts","src/bin/gsd-atlas.ts","src/bin/hook-command.ts","src/bin/host-exit.ts","src/bin/host-lifetime.ts","src/bin/shutdown.ts","src/cli/index.ts","src/cli/init-files.ts","src/cli/init-hooks.ts","src/cli/init-port.ts","src/cli/init-skills.ts","src/cli/init-targets.ts","src/cli/init.ts","src/cli/profile.ts","src/cli/tool-commands.ts","src/command-runner/builtins.ts","src/command-runner/index.ts","src/command-runner/real.ts","src/fact-store/index.ts","src/fact-store/lease.ts","src/facts/degraded.ts","src/facts/request.ts","src/guide/ask.ts","src/guide/context.ts","src/guide/event-id.ts","src/guide/guide.ts","src/guide/index.ts","src/guide/ledger.ts","src/guide/schema.ts","src/guide/tell.ts","src/guide/tools.ts","src/guide/verdict.ts","src/hook-adapters/claude-code-output.ts","src/hook-adapters/claude-code.ts","src/hook-adapters/index.ts","src/host-client/index.ts","src/host-client/socket.ts","src/host-transport/defaults.ts","src/host-transport/election.ts","src/host-transport/exchange.ts","src/host-transport/hook-route.ts","src/host-transport/host-record.ts","src/host-transport/index.ts","src/host-transport/outage.ts","src/host-transport/paths.ts","src/host-transport/server.ts","src/host-transport/tokens.ts","src/host/allow.ts","src/host/config.ts","src/host/guide.ts","src/host/host.ts","src/host/index.ts","src/host/profile.ts","src/host/types.ts","src/lang/test-runner.ts","src/mcp-shim/server.ts","src/project-model/index.ts","src/project-model/install.ts","src/project-model/package-facts.ts","src/project-model/tsconfig.ts","src/project-model/types.ts","src/query/context.ts","src/query/envelope.ts","src/query/impact.ts","src/query/index.ts","src/query/status.ts","src/query/tools.ts","src/query/types.ts","src/rulebook/index.ts","src/rulebook/okf/frontmatter.ts","src/rulebook/profile/concept.ts","src/rulebook/profile/confirm.ts","src/rulebook/profile/propose.ts","src/rulebook/profile/semver.d.ts","src/rulebook/profile/status.ts","src/rulebook/profile/types.ts","src/tenant/create.ts","src/tenant/status-port.ts","src/tenant/types.ts","src/test-kit/git-repo.ts"]
covered_digest: "v4:sha256:223c01a8a58029cf77ec303ed65406fd26e4b16e37c68b0aff922bca3c1a8d8a"
behavior_unverified: 0
overrides_applied: 0
overrides:
  - must_have: "a confirmation sent by an agent is refused with not_permitted (success criterion 1, PROF-03)"
    reason: "An agent with a shell can simulate a terminal and confirm; the CLI refuses with profile_needs_terminal where MCP and hooks give not_permitted. The profile is a file in the repository that a person sees in the pull request, and the CI check in Phase 5 (RULE-14) is the second backstop. 04-CONTEXT.md D-22."
    accepted_by: "Open GSD team"
    accepted_at: "2026-12-23T11:15:48Z"
  - must_have: "a replayed event id returns the same verdict (success criterion 2, GUIDE-04)"
    reason: "session_start and before_compaction are decided again on a repeated event id, so that they do not repeat an old outage note. Every other event kind returns its stored verdict. 04-CONTEXT.md D-23."
    accepted_by: "Open GSD team"
    accepted_at: "2026-12-23T11:15:48Z"
  - must_have: "Atlas's skills gsd-atlas and gsd-atlas-module-author are rewritten around ask-then-follow and carry process only (GUIDE-15)"
    reason: "The module-author skill stays as it is. It is process only and holds no facts or rules. 04-CONTEXT.md D-24."
    accepted_by: "Open GSD team"
    accepted_at: "2026-12-23T11:15:48Z"
  - must_have: "every ask answer carries citations, the tier, the watermark and degraded (success criterion 2, GUIDE-02)"
    reason: "degraded is left out when nothing is degraded. not_built answers, and answers to a question without a symbol, carry no citations or watermark, because they hold no content to cite. 04-CONTEXT.md D-25."
    accepted_by: "Open GSD team"
    accepted_at: "2026-12-23T11:16:34Z"
gaps:
  - truth: "With the host stopped, the next SessionStart context and `gsd-atlas status` show the outage (ROADMAP success criterion 4, GUIDE-12)"
    status: partial
    reason: "The SessionStart half works. `status` reports only outages that the running host has already told to a session. It does not show an outage that is waiting in the log, and it forgets every reported outage when the host restarts."
    artifacts:
      - path: "src/host/guide.ts"
        issue: "outageCounts is in-memory and is filled only when a session takes the log (lines 307, 314-323, 383)"
      - path: "src/query/status.ts"
        issue: "outageLine reads only those counts (lines 119-124)"
      - path: "src/host-transport/outage.ts"
        issue: "takeOutages consumes the log (line 109), so nothing else keeps a history"
    missing:
      - "status reads pending outage lines without consuming them"
      - "a reported outage (at least the last one) survives a host restart and shows in status"
  - truth: "One CLI command installs the MCP server, hooks and skills for each detected agent host, including Xcode's agent configuration (ROADMAP success criterion 5, INTG-06)"
    status: partial
    reason: "Claude Code gets all three. Codex gets the MCP server and skills (its hooks are INTG-01, Phase 5). Xcode's Claude Agent gets the MCP server only, only with `--agent xcode-claude`, and has never been tried in Xcode. No Xcode skills or hooks and no Codex inside Xcode are built, and no later phase claims them."
    artifacts:
      - path: "src/cli/init-targets.ts"
        issue: "xcode-claude is onlyWhenNamed and has no skillsDir (lines 691-708)"
    missing:
      - "Xcode default detection, skills and hooks, or a recorded override or requirement change by the Open GSD team"
deferred:
  - truth: "Codex hooks installed for the Codex host"
    addressed_in: "Phase 5"
    evidence: "INTG-01: a Codex forwarder (`.codex/hooks.json`, PreToolUse) returns the same deny shape as Claude Code"
  - truth: "Ask answers carry applicable rules and an approved way (GUIDE-02; both are always empty now)"
    addressed_in: "Phase 5"
    evidence: "Phase 5 delivers the Rulebook (RULE-01 onward) and success criterion 1 requires the rule, the approved way and cited facts"
human_verification:
  - test: "In a temporary home, run `gsd-atlas init`, start a Claude Code session on a gsd-core checkout, read the SessionStart context, edit a file, kill the resident host process (find its pid in the process list; `guide.host.pid` in `gsd-atlas status --json` comes with plan 04-20, a later wave), and edit again. (The next session's outage note is checked live in plan 04-20.)"
    expected: "The session shows \"advising only\"; both edits proceed (fail open); `~/.claude/settings.json` holds Atlas's three entries beside the person's own."
    why_human: "Needs a real agent session and a real gsd-core checkout; tests use recorded payloads and a fixture"
  - test: "In a temporary home, run `gsd-atlas init`, start a Claude Code session on a gsd-core checkout, read the SessionStart context, edit a file, kill the resident host process (its pid is `guide.host.pid` in `gsd-atlas status --json`), edit again, then start a new session."
    expected: "The first session shows \"advising only\"; both edits proceed; the new session's context says Atlas was unreachable (reason `host_died`); `gsd-atlas status` shows the outage."
    why_human: "Real agent behaviour. In the same session, also confirm that Claude Code loads all atlas_* tools, `atlas_tell` included, without an API error, and that PreCompact text reaches the compaction"
  - test: "On a gsd-core checkout, a person runs `gsd-atlas profile`, then `gsd-atlas profile confirm`, and reviews the written profile concept and its git diff."
    expected: "The proposal shows evidence for every field and the @types/node conflict; the written concept names platforms, deployment targets, language levels and rule packs, has a human verification with the id typed, and shows as one new file in `git status`."
    why_human: "Nobody has run Atlas on a real gsd-core checkout; needs a person at a terminal"
  - test: "On the same Mac, run `gsd-atlas init`, restart Xcode, open a project, and ask Claude Agent in Xcode which tools it has. Note that a plain `init` does not write Xcode's file; `--agent xcode-claude` is needed."
    expected: "The `atlas_*` tools are listed; Xcode's other agent settings are unchanged."
    why_human: "Needs Xcode; the file layout comes from published documentation only"
  - test: "The Open GSD team reads the thirteen draft verdict records in okf/decisions/."
    expected: "Each verdict and its evidence is one the team accepts as a proposal or marks for change; none is treated as decided."
    why_human: "A team judgment (the host record still asks about status on an unindexed repository, which 6f4a63a has since changed)"
  - test: "Decide on PROF-03: an agent with a shell can confirm a profile by allocating a pseudo-terminal, and on the CLI the refusal code is `profile_needs_terminal`, not `not_permitted`."
    expected: "The team accepts the residual risk (override) or asks for a stronger check"
    why_human: "The verifier (an agent) confirmed a profile through `expect` in a throwaway repository. R-04-01 records the risk as accepted by a plan"
  - test: "Decide on the literal differences in criterion 2 (GUIDE-02, GUIDE-04): session_start and before_compaction are decided again on a replayed event id; `degraded` is omitted when empty; not_built and no-symbol answers carry no citations or watermark."
    expected: "Accept (override) or change"
    why_human: "Intent question about the requirement text"
  - test: "Decide on GUIDE-15: the module-author skill was not rewritten around ask-then-follow (one line changed)."
    expected: "Accept that an authoring walkthrough only needs to be process only, or ask for the rewrite"
    why_human: "Reading of the requirement text"
  - test: "Decide whether idle exit is acceptable: the host ends after 30 minutes without a request, and the http PreToolUse hook cannot start one, so later edits in that session go unanswered with nothing shown until a SessionStart, PreCompact, CLI or MCP request."
    expected: "Accept for Phase 4, or require a fix before Phase 5 adds blocking"
    why_human: "Read from the code (src/bin/host-lifetime.ts:49, src/bin/gsd-atlas-host.ts:149), not waited out"
---

# Phase 4: Resident Guide, Hook Path and Environment Profile - Verification Report

**Phase Goal:** On gsd-core, an agent asks Atlas through MCP, the CLI or a Claude Code hook and gets profile-scoped, cited answers from one resident host per user, while a person proposes and confirms the TypeScript environment profile as an OKF concept; until it is confirmed, Atlas says it is advising only, and when Atlas is down edits are not blocked and the outage is visible.

**Verified:** 2026-12-23
**Status:** gaps_found
**Re-verification:** No, initial verification. HEAD 11ecd92.

The core path works end to end in a throwaway home: init, one shared host, MCP, CLI and hook answers, propose and confirm, advising only, fail open. Two things the code does not do keep the phase from passing: `status` does not reliably show an outage, and Xcode is only partly installed.

## Goal Achievement

### Observable Truths (ROADMAP success criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | Profile proposed with evidence per field; confirmation writes a reviewable OKF concept; an agent is refused; drift shows a difference while the confirmed profile applies | UNCERTAIN (needs person) | All reproduced on a gsd-core-shaped fixture, not on gsd-core. A pseudo-terminal passes the agent check |
| 2 | One MCP tool per intent, identical CLI JSON, cited and budgeted ask answers, fenced text, nothing durable; tell verdicts identical across surfaces and on replay | UNCERTAIN (needs decision) | parity and verdict-parity tests pass; how/impact answers carry 4 and 1 citations, tier, watermark, cursor. Replay of session_start returned a different verdict body after confirmation |
| 3 | Second MCP start joins the host; client survives a host restart; http hook needs no Node process; round trip reported; verdict schema published | VERIFIED | Two MCP servers, one host; killed it between calls, next call ok on a new pid; PreToolUse POST 200 in 2.6 ms; hook-roundtrip.ts reports cold and warm; schemas/gsd-atlas-verdict.schema.json is packaged |
| 4 | Host stopped: edits proceed and SessionStart and status show the outage; adapter fixtures pass; unconfirmed is stated everywhere; no facts gives proceed with a reason | FAILED | All holds except the status half (see gap 1) |
| 5 | CI no longer runs the retired evaluation; one command installs per detected host at user scope; section 11 verdicts recorded | FAILED (partial) | CI and required checks are clean; 13 draft records exist; Xcode is partial (gap 2) |

**Score:** 1/5 success criteria verified (2 failed, 2 awaiting a person; 0 present but behavior-unverified). Plan must-have truths are folded into these and the requirements below.

### Required Artifacts and Key Links

`verify.artifacts` and `verify.key-links` were run over all 23 plans. Every artifact and link passed except these, none of which is a real break:

| Plan | Reported | Finding |
|------|----------|---------|
| 04-19 | link source not found | The `from` field is prose, not a file path |
| 04-20 | `advising_only` and `guide(` not matched in src/query/status.ts | The behaviour is present in `status` text and JSON (observed) |
| 04-21 | archive/retired-eval/README.md missing | Required only for an archive choice; the choice was delete |

### Data-Flow Trace

| Artifact | Data | Source | Status |
|----------|------|--------|--------|
| Ask answer | result, citations, watermark | alpha code_context and code_impact over the built index | FLOWING |
| Verdict and context | profile status | OKF concept and repository files | FLOWING |
| Session context | open findings, checklist | empty lists; no source exists until later phases | STATIC (expected) |
| status guide part | outages | in-memory counts of one host | HOLLOW for pending and past outages (gap 1) |

### Behavioral Spot-Checks

| Behavior | Result |
|----------|--------|
| init into a throwaway home, then `--remove` | Atlas entries added beside the existing ones at user scope, then removed; the repository stayed unchanged |
| status on an unindexed repository | not_indexed plus profile, host and outage lines |
| Hooks | SessionStart and PreCompact say advising only; PreToolUse 200; wrong token 401 |
| Confirm without a terminal | refused, `profile_needs_terminal` |
| engines changed after confirmation | `node_floor 24.0.0 -> 26.0.0`, confirmed profile still applies |
| Host killed | curl refused (fail open); next SessionStart says unreachable, host_died |
| Host hung | SessionStart command hook prints "unreachable ... run `gsd-atlas status`"; status then shows nothing about it |
| Host restarted after a reported outage | status count went from 2 to "none told to a session by this host" |
| 30 resident-host, guide, profile and init test files, then the adapter, transport and client tests | all pass |

### Probe Execution

Step 7c: no `probe-*.sh` scripts belong to this phase.

The full suite and build were not re-run, as instructed.

### Requirements Coverage

All 21 IDs appear in at least one plan; none is orphaned. REQUIREMENTS.md marks all 21 complete.

| Requirement | Plans | Status | Evidence |
|-------------|-------|--------|----------|
| FOUND-01 | 01, 16, 21 | SATISFIED | No workflow runs a retired gate; main's required checks are the 7 current jobs; 13 listed files remain for kept importers |
| FOUND-02 | 04, 07, 17, 19 | SATISFIED | One host, token files 0600, lease election |
| FOUND-03 | 08, 10 | SATISFIED | Loopback hook route answered (see idle-exit item) |
| FOUND-04 | 07, 11, 15, 17, 19, 22 | SATISFIED | Survived a host kill between tool calls |
| FOUND-07 | 16 | SATISFIED | 13 records, status draft; team review pending |
| PROF-01 | 03, 18, 19, 23 | SATISFIED | Evidence per field (gsd-core run pending) |
| PROF-03 | 09, 10, 18, 19 | NEEDS HUMAN | Pseudo-terminal passes; CLI code differs |
| PROF-04 | 09, 19 | SATISFIED | okf/atlas/environment-profile.md written as described |
| PROF-05 | 05, 09, 10, 12, 20 | SATISFIED | Verdicts, context and status all say it |
| PROF-07 | 09, 18 | SATISFIED | Difference shown (see noise warning) |
| GUIDE-01 | 02, 11, 15, 19 | SATISFIED | Six intent tools plus atlas_tell; parity test passes |
| GUIDE-02 | 05, 10 | NEEDS HUMAN | Holds for how and impact; omissions above; rules arrive in Phase 5; history, check, plan and review say not_built |
| GUIDE-03 | 05, 10 | SATISFIED | Only an in-memory mark (local metrics still count the alpha query) |
| GUIDE-04 | 02, 05, 19 | NEEDS HUMAN | Idempotent for stored kinds; two context kinds are decided again |
| GUIDE-07 | 05, 10 | SATISFIED | proceed with `no_rules` |
| GUIDE-11 | 08, 11 | SATISFIED | verdict-parity test passes |
| GUIDE-12 | 08, 12, 13, 20 | BLOCKED (partial) | gap 1. PreCompact prints plain text, as planned |
| GUIDE-14 | 05, 12 | SATISFIED | Context at SessionStart and PreCompact |
| GUIDE-15 | 06 | NEEDS HUMAN | gsd-atlas skill rewritten; module-author skill nearly unchanged |
| GUIDE-16 | 02, 16 | SATISFIED | Schema published; round trip reported |
| INTG-06 | 13, 14 | BLOCKED (partial) | gap 2 |

15 satisfied, 4 need a person, 2 blocked.

### Anti-Patterns Found

No TBD, FIXME, XXX, TODO, HACK or PLACEHOLDER marker was added by the phase.

| File | Line | Finding | Severity |
|------|------|---------|----------|
| src/bin/host-lifetime.ts | 49 | Idle exit leaves mid-session PreToolUse edits unanswered and unrecorded; a hook that times out on a hung host leaves no record either | Warning |
| src/rulebook/profile/propose.ts | 139-144 | Any edit to an evidence file (for example a package.json description) flips the profile to `changed` with no field difference | Warning |
| src/cli/init.ts | - | Hooks and MCP entry get the versioned Node path (`/opt/homebrew/Cellar/node/26.13.1_4/bin/node` here); a Node upgrade would break them until init is re-run | Warning |
| src/bin/gsd-atlas-host.ts | 149 | The resident host uses the default idle time, not the user's `host.idleEvictMs` | Info |
| .github/workflows/ci.yml | 68 | Comment still justifies ripgrep by a deleted script's test | Info |
| okf/decisions/alpha-verdict-host.md | open_questions | The unindexed-status question is out of date | Info |

### Gaps Summary

**Gap 1, outage in status.** The hook's own unreachable message tells the person to run `gsd-atlas status`, and status then shows no trace of that timeout until another session starts. After any host restart, including the idle exit, reported outages are gone. 04-CONTEXT.md leaves this open for the team, and the existing e2e test asserts the present behaviour. If the team accepts it:

```yaml
overrides:
  - must_have: "With the host stopped, the next SessionStart context and gsd-atlas status show the outage"
    reason: "status reports outages once a session has been told; the SessionStart context is the primary surface"
    accepted_by: "Open GSD team"
    accepted_at: "<ISO timestamp>"
```

**Gap 2, Xcode.** The recorded team choice was to build Claude Agent in Xcode only on request, and to keep skills, hooks and Codex in Xcode as recorded gaps. The requirement text is unchanged and no later phase claims them. To accept:

```yaml
overrides:
  - must_have: "One CLI command installs the MCP server, hooks and skills for each detected agent host, including Xcode's agent configuration"
    reason: "Xcode's layout for skills and hooks is unconfirmed; MCP only, on request, for the alpha"
    accepted_by: "Open GSD team"
    accepted_at: "<ISO timestamp>"
```

---

_Verified: 2026-12-23_
_Verifier: Claude (gsd-verifier)_
