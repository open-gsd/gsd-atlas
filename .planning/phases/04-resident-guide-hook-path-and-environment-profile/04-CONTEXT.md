# Phase 4: Resident Guide, Hook Path and Environment Profile - Context

**Gathered:** 2026-12-22
**Status:** Decided; ready to execute (one Mac-only check left, see "Still open")

Written after planning: discuss-phase did not run for this phase, so the plans carried the questions as checkpoints. The Open GSD team has now answered them. A plan task that names a `D-NN` below reads its answer here and does not ask again.

<domain>
## Phase Boundary

The phase goal, requirements and success criteria are in ROADMAP.md, Phase 4. Nothing here changes them. The ADRs and the PRD stay Proposed; these are build decisions for this phase, not acceptances.

</domain>

<decisions>
## Implementation Decisions

The team was shown all thirteen choices, each with a recommended pick, and the two new packages. Its reply, verbatim: "ok on the decision points." Every pick therefore stands as recommended.

### Published surfaces (plan 04-19 Task 1)
- **D-01:** Keep the five alpha `code_*` MCP tools registered as aliases for the new intent tools. `Q1 = aliases`
- **D-02:** The confirmed environment profile is saved at `okf/atlas/environment-profile.md` with type `Environment Profile`; the person types their id when confirming; `engines` in `package.json` sets the Node floor. `Q7.path = okf/atlas/environment-profile.md`, `Q7.type = Environment Profile`, `Q7.human_id = typed`, `Q7.floor = engines`

### Resident host runtime (plan 04-19 Task 2)
- **D-03:** Add one narrow launcher for the host now; the general `start(spec)` waits for Phase 6. `Q5 = builtin`
- **D-04:** The CLI goes through the same resident host as agents, so one process writes each store. `Q6 = through-host`
- **D-05:** On an upgrade, a newer client asks the old host to finish and exit. `Q11 = drain`
- **D-06:** The session ledger is saved to disk in Phase 4, so a restart does not lose earlier verdicts. `Q12 = persist`

### Gate scripts and cleanup (plan 04-01 Task 2; applied by plans 04-16 and 04-21)
- **D-07:** Delete the retired eval scripts and their tests; git history keeps them. `A = delete`
- **D-08:** Keep both grammar checks in CI; they are not part of the old eval. `B = keep`
- **D-09:** Delete the corpus tooling too, except files a remaining test reads. `C = same-as-A`
- **D-10:** Record each verdict on alpha code as a draft OKF decision in `okf/decisions/`. `D = okf-decisions`
- **D-11:** Report hook speed as first call (cold) versus later calls (warm), never as a pass/fail gate. `E = default`

### Installed on users' machines (plans 04-13 and 04-15)
- **D-12:** `init` writes a hook-only token into `~/.claude/settings.json`, on port 46375. Hooks run before edits, at session start and before compaction. Resolved to plan 04-13 Task 2 option `A` with every default: port 46375; timeouts PreToolUse 2, SessionStart 5, PreCompact 5 seconds; PreToolUse on `Write|Edit|MultiEdit`, SessionStart, PreCompact; no Stop hook until Phase 5.
- **D-13:** Move `@modelcontextprotocol/server` from 2.3.1 to 2.6.0, with the contract tests as the check. `bump`

### New packages (plan 04-03 Task 1)
- **D-14:** `yaml` 2.9.1 and `semver` 7.8.6 are approved as runtime dependencies. `approved: yaml semver`. Checked on the npm registry on 2026-12-22 before the team was asked: both ISC, from `github.com/eemeli/yaml` and `github.com/npm/node-semver`, no install scripts. The approval covers these two versions only.

### Required status checks (plan 04-01 Task 3)
- **D-15:** No required check has to be removed. `none-required`. The team approved removing any required check named "Gates (...)"; read from GitHub on 2026-12-22, `main` had no required check, so nothing was removed. Later that day the team turned on a ruleset for `main`: changes go through a pull request, and seven checks are required: "Static checks", the four "Test (...)" jobs and the two "Grammar rebuild (...)" jobs. None is a "Gates (...)" check, so removing those jobs blocks nothing. A plan that renames or drops one of the seven jobs, or changes the Node versions in the test matrix, needs the ruleset changed by the team first.

### Decided while the plans were executed (2026-12-22)
`[informational]` marks a decision that needs no new plan: it is already built, already written down, or it accepts what exists.

- **D-16 [informational]:** The hook port is random per user, from 20000 to 32767, saved as `host.hookPort`. This replaces the port 46375 in D-12. A setting for an allowed range comes after the MVP (pending to-do).
- **D-17 [informational]:** Xcode's Claude Agent gets the MCP server only on request, with `init --agent xcode-claude`.
- **D-18 [informational]:** Threat T-04-57 (another local account listening on the hook port while no host runs) is accepted for the alpha. See R-04-04 in 04-SECURITY.md.
- **D-28 [informational]:** `status`, `health` and `atlas_status` show the profile, the host and the outages on a repository without an index too. The team answered "Fix now"; commit 6f4a63a did it.
- **D-29 [informational]:** `init` registers no Node link that lies in or leads through any git repository. Homebrew is excepted, because its own folder can be a repository. The team answered "Refuse any repository"; 57d9b46 did it, with `/opt/homebrew` on macOS as the only exception. Without a link that qualifies, the path of the running Node is registered as before.
- **D-30 [informational]:** The team resolved the 15 prohibitions of plans 04-24 to 04-29 on 2026-12-23. For "init registers no path a repository can later re-point" it accepts two exceptions for the alpha: `/opt/homebrew` on macOS, and the fallback to the path of the running Node, which `init` does not check for a repository.
- **D-31 [informational]:** The team accepts the 13 draft records in `okf/decisions/` as proposals; they stay drafts. It is enough for the alpha that an outage is told only once something starts a host.

### Decided on the verification gaps (2026-12-23, after 04-VERIFICATION.md)
The accepted differences (D-22 to D-25) are also `overrides` in 04-VERIFICATION.md, where the verifier reads them.

- **D-19 [informational]:** The missing Xcode parts (default detection, skills, hooks, and Codex inside Xcode) move to a later phase, after someone has tried the MCP setup in a real Xcode. For Phase 4, the on-request MCP setup of D-17 is enough. The team chose Phase 9 (Apple). Done on 2026-12-23, before the gap plans were written: INTG-06 and ROADMAP success criterion 5 ask only for what Phase 4 built, and the moved parts are INTG-07 and success criterion 6 of Phase 9.
- **D-20:** The outage gap (GUIDE-12, success criterion 4) is fixed in the gap plan: `status` shows outages that wait in the log, and the last one stays visible after a host restart.
- **D-21:** The idle stop is fixed in the gap plan too. Today the host ends after its idle time, the `http` edit hook cannot start it, and later edits go unanswered with nothing shown. One possible fix is to keep the host running while an agent session is connected to it.
- **D-22 [informational]:** For Phase 4 it is accepted that an agent which simulates a terminal can confirm a profile (PROF-03), and that the CLI refuses with `profile_needs_terminal` where MCP and hooks give `not_permitted`. Pull-request review of the concept and Phase 5's CI check (RULE-14) are the backstop.
- **D-23 [informational]:** Accepted for GUIDE-04: `session_start` and `before_compaction` are decided again on a repeated event id, so that they do not repeat an old outage note.
- **D-24 [informational]:** Accepted for GUIDE-15: the module-author skill stays as it is. It is process only and holds no facts or rules.
- **D-25 [informational]:** Accepted for GUIDE-02: `degraded` is left out when nothing is degraded, and `not_built` answers and answers to a question without a symbol carry no citations or watermark.
- **D-26:** The gap plan fixes the Node path that `init` registers. Today it is `process.execPath`, which on a Homebrew Mac lies in a folder named after the Node version, so a Node upgrade can break the MCP server and the command hooks until `init` runs again. `init` registers a path that survives an upgrade when there is one, still as an absolute path.
- **D-27:** The gap plan stops the false profile change. Today any edit to an evidence file, such as the description in `package.json`, turns a confirmed profile to `changed` with an empty difference. A confirmed profile counts as changed only when a profile field differs.

</decisions>

<specifics>
## What a Mac showed (plan 04-14 Task 2)

Reported by the team on 2026-12-22 from a Mac with Xcode 27.3 (27C47), under `~/Library/Developer/Xcode/CodingAssistant/`:

| Folder | Found |
|--------|-------|
| `ClaudeAgentConfig` | `.claude.json` (its top-level `mcpServers` is empty), `backups/`, `sessions/`, and one third-party skill linked directly at the top level. No `settings.json`, no `skills/` folder. |
| `codex` | Does not exist. |

No MCP server was ever added there by hand, so the empty `mcpServers` list is the normal state. It does not show where Xcode reads servers a person adds.

Apple's page "Extending and customizing agents" (read 2026-12-22) says extra MCP servers and skills can go in these folders but names no file inside them. It also describes installing plug-ins with MCP servers and skills from Xcode's Intelligence settings.

</specifics>

<open_items>
## Still open

None of these is answered. Do not treat a default as the team's word.

1. **Where Xcode's Claude Agent reads added MCP servers, and whether it reads skills or hooks from that folder.** The MCP part was confirmed in a real Xcode on 2026-12-23 (04-UAT.md, test 4). Skills and hooks are still open and moved to a later phase (D-19).
2. **Codex inside Xcode.** No layout is on record, because the folder does not exist on the Mac that was checked. Moved to a later phase (D-19).

</open_items>

<canonical_refs>
## Canonical References

- `.planning/ROADMAP.md`, Phase 4: goal, requirements, success criteria
- `04-RESEARCH.md`, Open Questions: the evidence and alternatives behind each decision
- `04-19-SUMMARY.md`: D-01 to D-06 as the dependent plans read them
- `docs/PRD.md` and `docs/adr/`: the design, all Proposed

</canonical_refs>

<deferred>
## Deferred Ideas

None.

</deferred>

---

*Phase: 04-resident-guide-hook-path-and-environment-profile*
*Context gathered: 2026-12-22*
