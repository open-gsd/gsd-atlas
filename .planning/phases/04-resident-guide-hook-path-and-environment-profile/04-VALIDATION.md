---
phase: "4"
slug: "resident-guide-hook-path-and-environment-profile"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
# audit-milestone §5.5 distinguishes NOT-VALIDATED (draft) from PARTIAL (validated + nyquist_compliant: false) (#2117)
status: validated
nyquist_compliant: true
wave_0_complete: true
created: "2026-12-21"
---

# Phase 4 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.
> Seeded from `04-RESEARCH.md` § Validation Architecture. Task IDs filled from plans 04-01 to 04-29 (format `04-<plan>-<task>`); automated commands are copied from each task's `<verify>`.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | `node:test` with `node:assert/strict` (built in); c8 12.0.0 for coverage |
| **Config file** | none (`package.json` scripts; tests are co-located `*.test.ts`, plus `scripts/**/*.test.ts`) |
| **Quick run command** | `node --test "src/<module>/**/*.test.ts"` for the module the task touched |
| **Full suite command** | `npm run lint && npm run typecheck && npm run schema:check && npm test` |
| **Estimated runtime** | full suite observed at 287 to 308 s on a heavily loaded macOS machine (an observation, not a bound) |

Runs need Node >=24.16.0 (repository `engines`) and `npm ci --ignore-scripts`. The research environment had Node 22.24.0 and no install, so nothing was run there; CI (Linux and macOS, Node 24.16.0 and 26) is the reference.

---

## Sampling Rate

- **After every task commit:** run the quick run command for the touched module; add `npm run lint` when a module, adapter or import boundary changes.
- **After every plan wave:** run the full suite command.
- **Before `/gsd:verify-work`:** full suite green on the CI matrix, and the manual checks below recorded.
- **Max feedback latency:** no bound is set; the observed full-suite runtime is in the table above.

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 04-01-01 | 01 | 1 | FOUND-01 | T-04-02 | No workflow runs a retired gate or fetches a corpus; inverted CI shape tests guard it | unit (YAML shape) | `node --test scripts/ci-config.test.ts && npm test` | ✅ (invert) | ✅ green |
| 04-01-02 | 01 | 1 | FOUND-01 | — | Team chooses delete, archive or keep for the gate scripts and the corpus tooling, the grammar budget, where alpha verdicts are recorded (Open Question 8) and what cold and warm mean (Open Question 10) | recorded decision (04-CONTEXT.md D-07 to D-11) | — (reply recorded in 04-01-SUMMARY.md) | N/A | ✅ green |
| 04-01-03 | 01 | 1 | FOUND-01 | T-04-01 | Admin removes retired gate checks from required status checks before merge | settled (D-15: none required); read again before the pull request | — (reply recorded in 04-01-SUMMARY.md) | N/A | ⬜ pending |
| 04-02-01 | 02 | 1 | GUIDE-16, GUIDE-04 | T-04-03 | Published verdict schema matches its zod source; redirect/escalate rejected without rule, approved way and facts | unit + schema | `node --test src/facts/facts.test.ts src/guide/verdict.test.ts src/lang/schema-parity.test.ts && npm run schema:check && npm run typecheck` | ✅ created in task | ✅ green |
| 04-02-02 | 02 | 1 | GUIDE-01, GUIDE-04 | T-04-04 | Intents and event kinds from one schema; event ids deterministic and include agent id | unit + typecheck | `node --test src/guide/schema.test.ts src/guide/verdict.test.ts src/host-client/host-client.test.ts && npm run schema:check && npm run typecheck` | ✅ created in task | ✅ green |
| 04-02-03 | 02 | 1 | GUIDE-01 | T-04-05 | Lint walls: only the Command Runner starts processes, only named owners open SQLite, adapters import host-client only | unit (lint) | `node --test src/lint/boundaries.test.ts && npm run lint && npm run typecheck && npm test` | ✅ (extend) | ✅ green |
| 04-03-01 | 03 | 2 | PROF-01 | T-04-SC | Person checks yaml and semver on the registry before install | approved (D-14); registry check before install | — (reply recorded in 04-03-SUMMARY.md) | N/A | ✅ green |
| 04-03-02 | 03 | 2 | PROF-01 | T-04-07 | Proposal built only from project-model facts (04-23), compiler-free; declared vs installed kept apart; evidence per field | unit + lint | `node --test src/rulebook/profile/propose.test.ts src/project-model/project-model.test.ts && npm run typecheck && npm run lint` | ✅ created in task | ✅ green |
| 04-03-03 | 03 | 2 | PROF-01 | T-04-07 | Aliases, unparseable engines and bad JSON become `unknown` fields or notes, never a guess or a throw; a symlink outside the root leaves `declared_not_installed` | unit | `node --test src/rulebook/profile/propose.test.ts && npm run typecheck && npm run lint && npm test` | ✅ created in task | ✅ green |
| 04-04-01 | 04 | 2 | FOUND-02 | T-04-08 | One host elected; authorised Request answered over the socket | integration | `node --test src/host-transport/server.test.ts src/fact-store/lease.test.ts && npm run typecheck && npm run lint` | ✅ created in task | ✅ green |
| 04-04-02 | 04 | 2 | FOUND-02 | T-04-08, T-04-10, T-04-11 | Client token on every request; origin header `cli`, `mcp` or `hook`; hook token refused; host dir 0700, tokens 0600; body cap; short socket path fallback; drain; `rotateHookToken` replaces only the hook token | integration | `node --test src/host-transport/security.test.ts src/host-transport/paths.test.ts src/host-transport/server.test.ts && npm run typecheck && npm run lint` | ✅ created in task | ✅ green |
| 04-04-03 | 04 | 2 | FOUND-02 | T-04-09 | Simultaneous starts elect one host; a SIGKILLed host is replaced; stale socket unlinked by the lease holder only | cross-process | `node --test scripts/host-election.test.ts src/host-transport/election.test.ts && npm run typecheck && npm run lint && npm test` | ✅ created in task | ✅ green |
| 04-05-01 | 05 | 2 | GUIDE-04 | T-04-12 | Replayed event id returns the stored verdict, also after reopening the ledger when the team ruled `Q12 = persist` (04-19) | unit | `node --test src/guide/tell.test.ts src/guide/ledger.test.ts && npm run typecheck && npm run lint` | ✅ created in task | ✅ green |
| 04-05-02 | 05 | 2 | GUIDE-04, GUIDE-07, PROF-05, GUIDE-14 | T-04-14 | Every event kind gives `proceed` with the reason in `degraded`; profile status on every verdict; context under the cap; outage note through the outage port | unit | `node --test src/guide/tell.test.ts src/guide/context.test.ts && npm run typecheck && npm run lint` | ✅ created in task | ✅ green |
| 04-05-03 | 05 | 2 | GUIDE-02, GUIDE-03 | T-04-13 | Repository text stays in the per-response nonce fence; budget and cursor; `ask` makes no durable write | unit | `node --test src/guide/ask.test.ts src/guide/tell.test.ts src/guide/ledger.test.ts src/guide/context.test.ts && npm run typecheck && npm run lint && npm test` | ✅ created in task | ✅ green |
| 04-06-01 | 06 | 2 | GUIDE-15 | T-04-15 | gsd-atlas skill is ask-then-follow and process only | unit | `node --test scripts/skills.test.ts` | ✅ (extend) | ✅ green |
| 04-06-02 | 06 | 2 | GUIDE-15 | T-04-15, T-04-16 | Module-author skill carries process only | unit | `node --test scripts/skills.test.ts && npm test` | ✅ (extend) | ✅ green |
| 04-07-01 | 07 | 3 | FOUND-04, FOUND-02 | T-04-50 | Shim launches the host only through the 04-22 built-in; host outlives the shim; host composed with least power until 04-17 | e2e | `node --test scripts/host-resident-e2e.test.ts && npm run typecheck && npm run lint` | ✅ created in task | ✅ green |
| 04-07-02 | 07 | 3 | FOUND-04 | T-04-20 | stdio client survives a host restart between two calls; version skew handled as ruled on Open Question 11 (04-19) | e2e + unit | `node --test src/host-client/socket.test.ts scripts/host-resident-e2e.test.ts && npm run typecheck && npm run lint && npm test` | ✅ created in task | ✅ green |
| 04-08-01 | 08 | 3 | FOUND-03 | T-04-21, T-04-25 | PreToolUse fixture becomes one tell; output accepted by the Claude Code output model; never `allow` | integration | `node --test src/hook-adapters/claude-code.test.ts src/host-transport/hook-route.test.ts && npm run typecheck && npm run lint` | ✅ created in task | ✅ green |
| 04-08-02 | 08 | 3 | GUIDE-12, GUIDE-11 | T-04-21, T-04-22, T-04-23, T-04-24, T-04-52 | A rotated hook token takes effect without a restart; token, `Origin`, `Host`, body cap and timeout refusals never reach the Guide; malformed payloads and host errors fail open | integration | `node --test src/host-transport/hook-route.test.ts src/hook-adapters/claude-code.test.ts && npm run typecheck && npm run lint` | ✅ created in task | ✅ green |
| 04-08-03 | 08 | 3 | GUIDE-12, GUIDE-14 | T-04-25 | SessionStart and PreCompact outputs, with unreachable variants, under 10,000 characters | unit | `node --test src/hook-adapters/claude-code.test.ts && npm run typecheck && npm run lint && npm test` | ✅ created in task | ✅ green |
| 04-09-01 | 09 | 3 | PROF-03, PROF-04 | T-04-28, T-04-29 | Confirm writes one OKF concept inside the repository root with a current `human:` verification | unit | `node --test src/rulebook/okf/frontmatter.test.ts src/rulebook/profile/confirm.test.ts src/rulebook/profile/propose.test.ts && npm run typecheck && npm run lint` | ✅ created in task | ✅ green |
| 04-09-02 | 09 | 3 | PROF-03 | T-04-26 | Agent origins and stale previews refused `not_permitted`; edits validated before any write | unit | `node --test src/rulebook/profile/confirm.test.ts && npm run typecheck && npm run lint` | ✅ created in task | ✅ green |
| 04-09-03 | 09 | 3 | PROF-07, PROF-05 | T-04-27 | Changed input shows a difference while the confirmed profile applies; edited concept counts as unconfirmed; unknown keys kept | unit | `node --test src/rulebook/profile/drift.test.ts src/rulebook/profile/confirm.test.ts src/rulebook/okf/frontmatter.test.ts && npm run typecheck && npm run lint && npm test` | ✅ created in task | ✅ green |
| 04-10-01 | 10 | 5 | PROF-05, GUIDE-07 | T-04-30 | tell in the resident host reports the repository's real profile status; ledger where the team ruled (Open Question 12) | integration | `node --test src/host/guide.test.ts src/host/host.test.ts && npm run typecheck && npm run lint` | ✅ created in task | ✅ green |
| 04-10-02 | 10 | 5 | GUIDE-02, GUIDE-03, PROF-03 | T-04-30, T-04-31 | ask with real Query back-ends leaves store and ledger untouched; profile confirm refused for `mcp` and `hook` | integration | `node --test src/host/guide.test.ts src/host/profile.test.ts src/host/host.test.ts && npm run typecheck && npm run lint` | ✅ created in task | ✅ green |
| 04-10-03 | 10 | 5 | FOUND-03 | T-04-32 | Hook route on the resident host starts no process; port collision keeps the socket serving; one hook port from `hookPortOf` | e2e | `node --test scripts/host-hook-e2e.test.ts src/host/guide.test.ts src/host/config.test.ts && npm run typecheck && npm run lint && npm test` | ✅ created in task | ✅ green |
| 04-11-01 | 11 | 6 | GUIDE-01 | — | atlas_how over MCP and `gsd-atlas ask how` print identical JSON | integration | `node --test src/guide/tools.test.ts scripts/parity.test.ts && npm run typecheck && npm run lint` | ✅ (extend) / ✅ created in task | ✅ green |
| 04-11-02 | 11 | 6 | GUIDE-01, FOUND-04 | T-04-34 | Every intent and atlas_tell on MCP and the CLI; alpha tools as ruled on Open Question 1 (04-19) | integration | `node --test src/mcp-shim/mcp.test.ts src/cli/tools.test.ts scripts/parity.test.ts scripts/mcp-stdio.test.ts && npm run typecheck && npm run lint` | ✅ (extend) | ✅ green |
| 04-11-03 | 11 | 6 | GUIDE-11 | T-04-33 | Same event via hook route, MCP and CLI gives the same verdict; no enforcement mode read anywhere | integration | `node --test scripts/verdict-parity.test.ts && npm test` | ✅ created in task | ✅ green |
| 04-12-01 | 12 | 6 | GUIDE-14, PROF-05 | T-04-51 | SessionStart command hook starts the host, declares origin `hook` and says advising only | e2e | `node --test src/bin/hook-command.test.ts scripts/hook-command-e2e.test.ts && npm run typecheck && npm run lint` | ✅ created in task | ✅ green |
| 04-12-02 | 12 | 6 | GUIDE-12, GUIDE-14 | T-04-36, T-04-37, T-04-38 | Stopped, hung and garbled host: exit 0, edits not blocked, outage logged and shown next SessionStart through the Guide's outage port; closed reason set holds the host's own reasons | integration + e2e | `node --test src/host-transport/outage.test.ts src/bin/hook-command.test.ts scripts/hook-command-e2e.test.ts && npm run typecheck && npm run lint && npm test` | ✅ created in task | ✅ green |
| 04-13-01 | 13 | 7 | INTG-06 | T-04-41 | Skills installed at user scope; repository untouched | unit | `node --test src/cli/init-skills.test.ts src/cli/init.test.ts src/cli/init-files.test.ts && npm run typecheck && npm run lint` | ✅ created in task / ✅ (extend) | ✅ green |
| 04-13-02 | 13 | 7 | INTG-06, GUIDE-12 | T-04-39 | Team chooses hook token delivery, port, timeouts and events; option C or dropping SessionStart or PreCompact stops for replanning | recorded decision (04-CONTEXT.md D-12) | — (reply recorded in 04-13-SUMMARY.md) | N/A | ✅ green |
| 04-13-03 | 13 | 7 | INTG-06, GUIDE-12 | T-04-39, T-04-40, T-04-42 | Hook entries at user scope; no `onFailure`; SessionStart and PreCompact timeouts at least one second above `HOOK_COMMAND_TIMEOUT_MS`; rotation honoured by a running host; gsd-core entries kept; hook port written once; unparseable file refused | unit + e2e (+ human-check) | `node --test src/cli/init-hooks.test.ts src/cli/init.test.ts src/cli/init-skills.test.ts scripts/init-rotate-e2e.test.ts && npm run typecheck && npm run lint && npm test` | ✅ created in task | ✅ green |
| 04-14-01 | 14 | 8 | INTG-06 | — | Codex skills at its documented user location, or reported unsupported with nothing written | unit | `node --test src/cli/init.test.ts src/cli/init-skills.test.ts src/cli/init-toml.test.ts && npm run typecheck && npm run lint` | ✅ (extend) | ✅ green |
| 04-14-02 | 14 | 8 | INTG-06 | T-04-44 | Person tests on a Mac where Claude Agent in Xcode reads an added MCP server (the folder listing is on record in 04-CONTEXT.md), or `no-mac` completes the plan with the gap recorded and the team's word on moving the Xcode part to a later phase | checkpoint:human-action | — (reply recorded in 04-14-SUMMARY.md) | N/A | ✅ green |
| 04-14-03 | 14 | 8 | INTG-06 | T-04-43 | Xcode targets write only in the reported layout; nothing written without the folder | unit (+ human-check) | `node --test src/cli/init-xcode.test.ts src/cli/init.test.ts src/cli/init-hooks.test.ts && npm run typecheck && npm run lint && npm test` | ✅ created in task | ✅ green |
| 04-15-01 | 15 | 7 | GUIDE-01, FOUND-04 | T-04-45 | Team decides the MCP SDK bump after a registry and install-script check | recorded decision (04-CONTEXT.md D-13) | — (reply recorded in 04-15-SUMMARY.md) | N/A | ✅ green |
| 04-15-02 | 15 | 7 | GUIDE-01, FOUND-04 | T-04-45 | MCP contract unchanged on the chosen SDK version, with the tool set ruled on Open Question 1 | e2e + integration | `node --test scripts/mcp-stdio.test.ts scripts/parity.test.ts scripts/verdict-parity.test.ts scripts/host-resident-e2e.test.ts src/mcp-shim/mcp.test.ts && npm run typecheck && npm run lint && npm test` | ✅ | ✅ green |
| 04-16-01 | 16 | 9 | GUIDE-16 | T-04-46 | Round trip measured and printed with cold and warm as ruled (Open Question 10, 04-01 part E), never asserted against a bound; CI step is `continue-on-error` | unit + script | `node --test scripts/hook-roundtrip.test.ts scripts/ci-config.test.ts && node scripts/hook-roundtrip.ts --samples 5` | ✅ created in task | ✅ green |
| 04-16-02 | 16 | 9 | FOUND-07 | T-04-47 | Verdict record with evidence for every touched alpha part, where the team ruled (Open Question 8, 04-01 part D); no names, nothing called Accepted | file check (+ team review) | `node --test scripts/alpha-verdicts.test.ts scripts/docs-reference.test.ts && npm test` | ✅ created in task | ✅ green |
| 04-17-01 | 17 | 4 | FOUND-02 | T-04-17, T-04-18 | One host, three origins (`cli`, `mcp`, `hook`), three permission lists decided per request; `--allow-build` shim on the socket | integration | `node --test src/host/host.test.ts scripts/mcp-allow-build.test.ts scripts/host-resident-e2e.test.ts && npm run typecheck && npm run lint` | ✅ (extend) | ✅ green |
| 04-17-02 | 17 | 4 | FOUND-04 | — | The CLI routed as the team ruled on Open Question 6 (04-19): through the resident host, `health` in-process when it cannot start | integration | `node --test src/bin/compose.test.ts scripts/cli-e2e.test.ts && npm run typecheck && npm run lint && npm test` | ✅ (extend) | ✅ green |
| 04-18-01 | 18 | 6 | PROF-01, PROF-03, PROF-07 | T-04-35 | `gsd-atlas profile` shows evidence; `profile confirm` needs an interactive terminal and the preview hash; direct-socket route stated as residual risk | unit + CLI (+ human-check) | `node --test src/cli/profile.test.ts src/cli/cli.test.ts && npm run typecheck && npm run lint && npm test` | ✅ created in task | ✅ green |
| 04-19-01 | 19 | 1 | GUIDE-01, PROF-01, PROF-04 | T-04-49 | Team rules on the published surfaces: `code_*` tools (Open Question 1) and the profile concept path, type, human id and floor rule (Open Question 7) | recorded decision (04-CONTEXT.md D-01, D-02) | — (reply recorded in 04-19-SUMMARY.md) | N/A | ✅ green |
| 04-19-02 | 19 | 1 | FOUND-02, FOUND-04, GUIDE-04 | T-04-49 | Team rules on the detached launch (5), the CLI route (6), upgrade handoff (11) and ledger persistence (12) | recorded decision (04-CONTEXT.md D-03 to D-06) | — (reply recorded in 04-19-SUMMARY.md) | N/A | ✅ green |
| 04-20-01 | 20 | 8 | GUIDE-12 | T-04-53 | Host killed between hook calls: the http hook fails open silently, the next SessionStart launches a new host whose start record adds `host_died`, and the context and `status` show Atlas was unreachable | e2e | `node --test scripts/host-outage-e2e.test.ts && npm run typecheck && npm run lint` | ✅ created in task | ✅ green |
| 04-20-02 | 20 | 8 | GUIDE-12, PROF-05 | T-04-53, T-04-54, T-04-55 | Signalled and idle exits after a `tell` reported as `host_stopped`, drains not; status shows unconfirmed, advising only, the host, the hook port and outages | unit + e2e (+ human-check) | `node --test src/host-transport/host-record.test.ts src/query/status.test.ts scripts/host-outage-e2e.test.ts && npm run typecheck && npm run lint && npm test` | ✅ created in task / ✅ (extend) | ✅ green |
| 04-21-01 | 21 | 5 | FOUND-01 | T-04-48 | Gate scripts and corpus tooling handled as the team chose (04-01 parts A and C); last commit holding them recorded; nothing imports a removed file | unit + typecheck | `npm run typecheck && npm run lint && node --test scripts/ci-config.test.ts && npm test` | ✅ | ✅ green |
| 04-21-02 | 21 | 5 | FOUND-01 | — | Grammar budget step as the team chose (04-01 part B), asserted by ci-config | unit (YAML shape) | `node --test scripts/ci-config.test.ts && npm run lint && npm test` | ✅ (extend) | ✅ green |
| 04-22-01 | 22 | 2 | FOUND-04 | T-04-19 | Only the exact host launcher shape (Open Question 5 ruling, 04-19) starts a detached process; every other spec refused before any spawn | unit + spawn | `node --test src/command-runner/builtins.test.ts src/command-runner/real.test.ts && npm run typecheck && npm run lint` | ✅ (extend) | ✅ green |
| 04-22-02 | 22 | 2 | FOUND-04 | — | ADR 4 amendment for the launcher headed Proposed, attributed to the Open GSD team | file check | `node --test scripts/adr.test.ts && npm test` | ✅ | ✅ green |
| 04-23-01 | 23 | 1 | PROF-01 | T-04-06 | Profile inputs read as data with file, key, raw value and sha256; `lib` replaces across `extends`; nothing written; compiler-free | unit + lint | `node --test src/project-model/package-facts.test.ts src/project-model/project-model.test.ts && npm run typecheck && npm run lint` | ✅ created in task / ✅ (extend) | ✅ green |
| 04-23-02 | 23 | 1 | PROF-01 | T-04-06, T-04-56 | Installed versions from node_modules only; symlink outside the root not followed; unreadable package.json is a note, never a throw | unit | `node --test src/project-model/package-facts.test.ts src/project-model/project-model.test.ts && npm run typecheck && npm run lint && npm test` | ✅ created in task | ✅ green |
| 04-20-02 (audit) | 20 | 8 | GUIDE-12 | T-04-53 | A host that answered a session and gets SIGHUP records `signal`, and the next session is told `host_stopped` | e2e | `node --test scripts/host-sighup-e2e.test.ts` | ✅ added by the audit | ✅ green |
| 04-15-02 (audit) | 15 | 7 | GUIDE-01 | T-04-45 | One tool call through the MCP server starts no OpenTelemetry span | unit | `node --test src/mcp-shim/telemetry.test.ts` | ✅ added by the audit | ✅ green |
| 04-20-02 (follow-up) | 20 | 8 | PROF-05, GUIDE-12 | T-04-53 | `status`, `health` and `atlas_status` on a repository with no index stay `not_indexed`, show the profile, host and outages, and create no store | e2e + integration | `node --test scripts/host-outage-e2e.test.ts src/host/read-only.test.ts` | ✅ (extend) | ✅ green |
| 04-24-01 | 24 | 10 | GUIDE-12 | T-04-63, T-04-64, T-04-65 | A waiting outage shows in `status`, which takes nothing, and the next session is still told | e2e + unit | `node --test src/host-transport/outage.test.ts src/host-client/socket.test.ts src/host/guide.test.ts src/host/status-guide.test.ts src/guide/tools.test.ts src/host/read-only.test.ts src/query/status.test.ts scripts/hook-command-e2e.test.ts scripts/host-outage-e2e.test.ts && npm run typecheck` | ✅ | ✅ green |
| 04-24-02 | 24 | 10 | GUIDE-12 | T-04-63, T-04-64 | The text of `status` names the waiting outage; docs match | unit + docs | `node --test src/query/status.test.ts scripts/host-outage-e2e.test.ts scripts/docs-reference.test.ts scripts/alpha-verdicts.test.ts && npm run typecheck` | ✅ | ✅ green |
| 04-24-03 | 24 | 10 | GUIDE-12 | T-04-64, T-04-65 | The last outage told outlives a host restart | unit + e2e | `node --test src/host-transport/outage.test.ts src/host-transport/host-record.test.ts src/host-client/socket.test.ts src/host/guide.test.ts src/host/status-guide.test.ts src/guide/tools.test.ts src/host/read-only.test.ts src/query/status.test.ts scripts/hook-command-e2e.test.ts scripts/host-outage-e2e.test.ts scripts/docs-reference.test.ts && npm run typecheck` | ✅ | ✅ green |
| 04-25-01 | 25 | 11 | GUIDE-12 | T-04-66, T-04-67 | A hook call a hung host never answered is recorded as `timeout` and told | e2e + unit | `node --test src/host-transport/hook-route.test.ts scripts/host-outage-e2e.test.ts scripts/host-hook-e2e.test.ts scripts/host-drain.test.ts scripts/docs-reference.test.ts && npm run typecheck` | ✅ | ✅ green |
| 04-26-01 | 26 | 12 | FOUND-02, FOUND-03, FOUND-04, GUIDE-12 | T-04-68, T-04-69, T-04-70, T-04-71 | A real MCP server keeps an idle host, which stops after that server ends | e2e + unit | `node --test scripts/host-hold-e2e.test.ts src/bin/host-lifetime.test.ts src/host-transport/server.test.ts src/host-transport/security.test.ts src/host-client/socket.test.ts src/host/host.test.ts src/host/guide.test.ts src/bin/compose.test.ts scripts/host-election.test.ts scripts/host-drain.test.ts scripts/host-resident-e2e.test.ts scripts/mcp-stdio.test.ts scripts/parity.test.ts && npm run typecheck` | ✅ | ✅ green |
| 04-26-02 | 26 | 12 | FOUND-02, FOUND-03, FOUND-04, GUIDE-12 | T-04-72 | The docs say how long a host runs and which sessions keep it | docs | `node --test scripts/docs-reference.test.ts` | ✅ | ✅ green |
| 04-27-01 | 27 | 13 | INTG-06 | T-04-74, T-04-75, T-04-76 | `init` registers a Node path that lasts, and none that a repository, a temporary folder or another account controls | unit + e2e | `node --test src/bin/node-path.test.ts src/cli/init.test.ts src/cli/init-hooks.test.ts src/cli/init-xcode.test.ts scripts/cli-bin.test.ts scripts/init-rotate-e2e.test.ts scripts/docs-reference.test.ts && npm run typecheck` | ✅ | ✅ green |
| 04-28-01 | 28 | 14 | PROF-07 | T-04-77, T-04-78 | Only a differing profile value makes a confirmed profile changed | unit + e2e | `node --test src/rulebook/profile/drift.test.ts src/rulebook/profile/confirm.test.ts src/rulebook/profile/propose.test.ts src/host/profile.test.ts src/host/status-guide.test.ts scripts/profile-cli-e2e.test.ts && npm run typecheck` | ✅ | ✅ green |
| 04-28-02 | 28 | 14 | PROF-07 | T-04-77 | `status`, `profile` and the docs say what counts as changed | unit + docs | `node --test src/host/status-guide.test.ts src/query/status.test.ts src/cli/profile.test.ts scripts/profile-cli-e2e.test.ts scripts/docs-reference.test.ts && npm run typecheck` | ✅ | ✅ green |
| 04-28-03 | 28 | 14 | PROF-07 | — | Static checks and the full suite over the gap set | full suite | `npm run lint && npm run typecheck && npm run schema:check && npm test` | ✅ | ✅ green |
| 04-29-01 | 29 | 13 | FOUND-02, FOUND-04 | T-04-69, T-04-70, T-04-79 | Upgrades, signals, older builds and lost hosts while a connection is held | unit + e2e | `node --test src/host-client/hold.test.ts src/bin/host-lifetime.test.ts src/host-transport/server.test.ts src/host-transport/security.test.ts src/host-client/socket.test.ts src/host/host.test.ts src/host/guide.test.ts src/bin/compose.test.ts scripts/host-hold-e2e.test.ts scripts/host-election.test.ts scripts/host-drain.test.ts scripts/mcp-stdio.test.ts scripts/parity.test.ts && npm run typecheck` | ✅ | ✅ green |
| 04-29-02 | 29 | 13 | FOUND-02, FOUND-04 | — | The ADR 16 amendment is headed Proposed and says what counts as active | file check | `node --test scripts/adr.test.ts` | ✅ | ✅ green |
| gap review (WR-05) | — | after 14 | GUIDE-12 | T-04-65 | An outage counts as told only after its reply was sent; otherwise it goes on waiting | unit + e2e | `node --test src/host/outage-told.test.ts src/host-transport/server.test.ts src/host-transport/outage.test.ts scripts/host-outage-e2e.test.ts` | ✅ | ✅ green |
| gap review (WR-06, WR-07) | — | after 14 | INTG-06 | T-04-74 | No Node path through a folder another account can change, and no refusal passed by letter case | unit + e2e | `node --test src/bin/node-path.test.ts` | ✅ | ✅ green |
| gap review (audit) | — | after 14 | PROF-01, PROF-07, FOUND-02 | T-04-78, T-04-79 | Hidden characters are escaped in the terminal; `ts_lib`, installed `types_node` and the pause between holds are tested | unit + e2e | `node --test src/cli/profile.test.ts src/rulebook/profile/drift.test.ts src/host-client/hold.test.ts` | ✅ | ✅ green |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

Threat references are the plans' own threat-register ids (`T-04-NN`, unique across the phase; `T-04-SC` is the reserved install row). The research's draft ids map to them as follows: T-4-01 browser CSRF to the loopback port → T-04-21; T-4-02 DNS rebinding → T-04-22; T-4-03 another local user on the port or socket → T-04-08; T-4-04 hook token leaked through synced settings → T-04-39; T-4-05 agent confirms its own profile → T-04-18, T-04-26, T-04-30, T-04-35 (the direct-socket route is the stated residual risk, backed by pull-request review and Phase 5's CI check); T-4-06 prompt injection through repository text in context → T-04-13; T-4-07 oversized or slow hook bodies → T-04-24; T-4-08 stale or hostile socket file → T-04-09.

---

## Wave 0 Requirements

- [x] `scripts/ci-config.test.ts` inverted for FOUND-01 (no retired gate, no corpus fetch in any workflow)
- [x] `src/host-transport/` test files plus a two-process election harness in `scripts/` (only `src/command-runner` may import `child_process`)
- [x] Claude Code hook input fixtures (PreToolUse Write/Edit/MultiEdit, SessionStart, PreCompact) built from the documented shapes, with no text from any private project
- [x] Profile fixture repositories: gsd-core-shaped conflict (engines `>=24.0.0`, `.nvmrc` `24`, `@types/node` `^22.19.19`), no `node_modules`, tsconfig `extends`, `.nvmrc` alias, unparseable `engines`
- [x] Verdict schema generation added to `scripts/schema-lib.ts` (`schemas/gsd-atlas-verdict.schema.json`)
- [x] `scripts/hook-roundtrip.ts` (prints cold and warm round trips; no bound)
- [x] New modules added to `MODULES`, and the hook adapter to `ADAPTERS`, in `eslint.config.js`, with boundary cases in `src/lint/boundaries.test.ts`

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| A live Claude Code session receives SessionStart context, PreToolUse context and fails open with the host stopped | GUIDE-12, GUIDE-14, PROF-05, FOUND-03 | Needs a real agent session; automated tests use recorded payloads (plan 04-13 human-check for the install and fail-open, plan 04-20 human-check for the next session's outage note) | Run `gsd-atlas init` in a temporary home, start a Claude Code session on a gsd-core checkout, confirm the "advising only" context, edit a file, kill the host, edit again (edit proceeds), start a new session (outage shown with reason `host_died`) |
| Person confirms the profile on gsd-core and the OKF file is reviewable in a pull request | PROF-03, PROF-04 | Needs a person at a terminal | `gsd-atlas profile` then `gsd-atlas profile confirm` in a gsd-core checkout; inspect the written concept and its diff |
| Required status checks no longer list the retired gates | FOUND-01 | GitHub settings are outside git and were not readable from the research environment | A repository admin updates branch protection or rulesets when the gate jobs are removed |
| Xcode agent configuration install (if a Mac was available; otherwise the gap recorded in 04-14-SUMMARY.md with the team's word on moving it) | INTG-06 | Needs a Mac with Xcode | Run `gsd-atlas init` on a Mac and check the Xcode agent configuration entry |
| Alpha verdict records reviewed by the Open GSD team | FOUND-07 | A team decision, not a test | Team reviews each proposed verdict and its evidence |

---

## Validation Sign-Off

- [x] All tasks have `<automated>` verify or Wave 0 dependencies
- [x] Sampling continuity: no 3 consecutive tasks without automated verify
- [x] Wave 0 covers all MISSING references
- [x] No watch-mode flags
- [x] Feedback latency recorded from the Wave 0 runtime
- [x] `nyquist_compliant: true` set in frontmatter

**Audit notes**

- Green means the task's tests passed in the full suite at `e8f100d` on macOS (5502 tests: 5500 passed, 0 failed, 2 skipped), with build, lint, typecheck and schema check at exit 0. For a decision task it means the reply is recorded in the plan's SUMMARY.
- The rows for plans 04-24 to 04-29 and the fixes after their review are green in the full suite at `0fde545` on macOS (5641 tests: 5638 passed, 0 failed, 3 skipped), with build, lint, typecheck and schema check at exit 0. No gap was left without a test.
- Not run: CI on Linux and the Node version matrix, because the branch has not been pushed.
- 04-01-03 stays pending: the required status checks are read again before the pull request.
- The manual-only checks above are still to be done.
- The telemetry test was seen to fail with the option turned on. The SIGHUP test was not made to fail; it was reviewed by reading.

**Approval:** pending the manual-only checks

## Validation Audit 2026-12-23

| Metric | Count |
|---|---|
| Gaps found | 3 |
| Resolved | 3 |
| Escalated | 0 |
