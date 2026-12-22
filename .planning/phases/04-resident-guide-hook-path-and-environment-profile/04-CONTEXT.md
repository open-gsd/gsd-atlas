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

1. **Where Xcode's Claude Agent reads added MCP servers, and whether it reads skills or hooks from that folder.** Plan 04-14 Task 2 asks for one test on a Mac before anything is written there. It is the only checkpoint left in the phase, and it is in wave 8.
2. **Codex inside Xcode.** No layout is on record, because the folder does not exist on the Mac that was checked. It stays a recorded gap.
3. **When `status` shows an outage.** The plan checker's last warning: after the host dies, `gsd-atlas status` shows the outage only once the next session has started and read the log (plan 04-20). Whether that is good enough for ROADMAP success criterion 4 is for the team; the phase verifier reports it.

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
