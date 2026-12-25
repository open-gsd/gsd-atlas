---
phase: "05"
slug: "rulebook-and-node-typescript-sdk-facts-first-block-and-redir"
status: validated
nyquist_compliant: true
wave_0_complete: true
created: "2026-12-23"
---

# Phase 05 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Derived from the Validation Architecture section of 05-RESEARCH.md.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | `node:test` |
| **Config file** | none (`package.json` script) |
| **Quick run command** | `node --test <touched test file>` |
| **Module run command** | `node --test "src/<module>/**/*.test.ts"` |
| **Static checks** | `npm run lint && npm run typecheck && npm run schema:check` |
| **Full suite command** | `npm test` (rebuilds `dist/`, needs the network, one run at a time per checkout) |
| **Estimated runtime** | not measured |

---

## Sampling Rate

- **After every task commit:** the touched test file
- **After every plan wave:** the touched modules' tests and the static checks
- **Before `/gsd-verify-work`:** the full suite once, green. The project rules ask for one full run at the end, not one per wave.
- **Max feedback latency:** one test file per task

---

## Per-Requirement Verification Map

Test files are targets from research. Each plan's own `<automated>` command is the one to run.

| Requirement | Behaviour | Test Type | Test Target | File Exists | Status |
|-------------|-----------|-----------|-------------|-------------|--------|
| SDK-01, PROF-06 | stability inheritance, back-port union, ranges, guards, replacement filtering | unit | `src/sdk/node/*.test.ts`, `src/rulebook/uses/*.test.ts` | ✅ | ✅ green |
| SDK-01 | conditional refetch, fixed host, size and time limits (fake fetch) | unit | `src/sdk/node/fetch.test.ts` | ✅ | ✅ green |
| SDK-02 | both TypeScript lib layouts and `@types` | unit | `src/sdk/typescript/*.test.ts` | ✅ | ✅ green |
| SDK-03, FOUND-06, RULE-16 | typed tables and lookup on both SQLite drivers; a vanished source marks rules stale | contract | `src/fact-store/catalog/catalog.test.ts`, `src/fact-store/*.test.ts` | ✅ | ✅ green |
| SDK-07 | no SDK content in the package or tracked files | integration | `scripts/package.test.ts`, `scripts/sdk-content.test.ts` | ✅ | ✅ green |
| RULE-01, 05, 06, 08 | proven, new, old and unknown classification; no process in `fast` | unit | `src/rulebook/judge.test.ts` | ✅ | ✅ green |
| RULE-02, 03, 04, 07, 15 | bundle load, unreadable-file report, class, precedence | unit | `src/rulebook/bundle/*.test.ts` | ✅ | ✅ green |
| RULE-11, 12, 13, 14 | approval, refusal of agents, drafts, lifecycle writes | unit, e2e | `src/rulebook/apply.test.ts`, `scripts/rules-e2e.test.ts` | ✅ | ✅ green |
| RULE-08 (linter) | missing linter, config error, timeout, base lint | integration | `src/rulebook/linter/*.test.ts`, `src/host/linter.test.ts` | ✅ | ✅ green |
| GUIDE-05, 06 | deny, retry passes, reads allowed, Xcode payload | unit, e2e | `src/hook-adapters/claude-code.test.ts`, `scripts/host-hook-e2e.test.ts` | ✅ | ✅ green |
| GUIDE-08 | third attempt escalates, survives a restart, replay not counted | unit, e2e | `src/guide/ledger.test.ts` | ✅ | ✅ green |
| GUIDE-09 | shell write caught, failed command too, other sessions' changes listed | e2e | `scripts/diff-check-e2e.test.ts` | ✅ | ✅ green |
| GUIDE-13, COORD-08 | staged and base checks, exit codes, `unchecked` count, same verdict as the hooks | e2e | `scripts/check-e2e.test.ts`, `scripts/verdict-parity.test.ts` | ✅ | ✅ green |
| INTG-01 | patch parse and apply, same deny shape, trust message | unit, e2e | `src/hook-adapters/codex.test.ts`, `src/hook-adapters/patch.test.ts`, `scripts/codex-hook-e2e.test.ts` | ✅ | ✅ green |
| MEAS-01 | migration 3, no free text accepted | unit | `src/metrics/metrics.test.ts` | ✅ | ✅ green |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [x] Synthetic Node data fixtures with invented API names: sub-levels, back-ports, anomalous lists, lifted page stability, `name: "Type"`
- [x] Sample repository builder with a profile, rules, exceptions and a business folder
- [x] Injectable fetch and clock for the catalog
- [x] Hand-written hook payloads for the new Claude Code events and for Codex
- [x] Not-required CI job for D-42, with `scripts/ci-config.test.ts` updated beside it

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| First block and compliant retry in a real session | GUIDE-05, INTG-01 | needs live agent hosts and the Codex trust step | D-44: one short session each in Claude Code and Codex, in the fresh temporary gsd-core clone of D-41 |
| Shell write caught after the command and at Stop | GUIDE-09 | live hosts decide how hook output is shown (research A3, A4) | same sessions |
| Profile of gsd-atlas confirmed | D-45 | only a person may confirm | a person runs `gsd-atlas profile confirm` |

---

## Validation Sign-Off

- [x] All tasks have `<automated>` verify or Wave 0 dependencies
- [x] Sampling continuity: no 3 consecutive tasks without automated verify
- [x] Wave 0 covers all MISSING references
- [x] No watch-mode flags
- [x] `nyquist_compliant: true` set in frontmatter

**Approval:** validated 2026-12-23. The three manual checks above are still open.

## Validation Audit 2026-12-24

| Metric | Count |
|---|---|
| Gaps found | 0 |
| Resolved | 0 |
| Escalated | 0 |

### Gap plans 05-47 to 05-52

Their requirements are SDK-01, RULE-01, RULE-06 and PROF-06, which the map above lists. Each task has an automated command, and each was run. New cases stand in `src/sdk/node/*.test.ts`, `src/rulebook/**/*.test.ts`, `src/host/facts.test.ts`, `src/host/rulebook.test.ts`, `src/host/guide.test.ts`, `src/host/diff-check.test.ts`, `scripts/first-block-e2e.test.ts` and `scripts/verdict-parity.test.ts`. The comparison with Node's real documents is run by hand, because these documents do not go into the repository.

### Gap plans 05-53 to 05-57

Their requirements are SDK-01, SDK-03, RULE-01, RULE-02, RULE-05, RULE-06, PROF-06, GUIDE-05, GUIDE-06, GUIDE-08, GUIDE-09, GUIDE-13, INTG-01 and COORD-08, which the map above lists. Each of the 13 tasks has an automated command, and each was run. `scripts/verdict-parity.test.ts` now takes every kind of break through every route, in a repository without TypeScript. Other new cases stand in the test files that the section above names, and in `src/rulebook/node-range.test.ts` and `src/rulebook/authored.test.ts`. The comparison with Node's real documents is run by hand here too.

### Gap plan 05-58

Its requirements are PROF-06, GUIDE-05 and RULE-01, which the map above lists. Both tasks have an automated command, and each was run. New cases stand in `src/rulebook/judge.test.ts`, `src/rulebook/uses/analyse.test.ts`, `src/host/guide.test.ts`, `src/sdk/node/stability.test.ts` and `src/host/rulebook.test.ts`. The comparison with Node's real documents is run by hand.

### Gap plan 05-59

Its requirements are GUIDE-05 and PROF-06, which the map above lists. Its task has an automated command, and it was run. New cases stand in `src/rulebook/judge.test.ts` and `src/host/rulebook.test.ts`. The check that writes every printed way back runs by hand over Node's real documents.

### Gap plan 05-60

Its requirements are RULE-01, SDK-01 and GUIDE-13, which the map above lists. Its task has an automated command, and it was run. New cases stand in `src/rulebook/judge.test.ts` and `src/host/rulebook.test.ts`. The reverse check, which lists documented names that pass silently, runs by hand over Node's real documents.

### Gap plan 05-61

Its requirements are RULE-01 and SDK-01, which the map above lists. Both tasks have an automated command, and each was run. New cases stand in `src/sdk/node/parse.test.ts`, `src/rulebook/uses/analyse.test.ts`, `src/rulebook/judge.test.ts` and `src/host/rulebook.test.ts`. The comparison with Node's real documents and with the type names of `@types/node` is run by hand.

### Gap plans 05-62 to 05-65

Their requirements are PROF-06, RULE-01 and RULE-05, which the map above lists. Each of their tasks has an automated command, and each was run. New cases stand in `src/rulebook/judge.test.ts`, `src/rulebook/uses/*.test.ts`, `src/rulebook/families/policy.test.ts`, `src/host/guide.test.ts` and `src/host/rules.test.ts`. `policy.test.ts` runs one table over Node and an invented SDK. The comparison with Node's real documents is run by hand.

### Gap plan 05-66

Its requirements are SDK-01, PROF-06, RULE-01 and RULE-05, which the map above lists. Its three tasks have an automated command, and each was run. New cases stand in `src/sdk/node/parse.test.ts`, `src/rulebook/judge.test.ts`, `src/rulebook/uses/guards.test.ts` and `src/rulebook/families/policy.test.ts`. The comparison of all rows and verdicts before and after is run by hand.

### Gap plan 05-67

Its requirements are PROF-06, RULE-01 and RULE-05, which the map above lists. Its three tasks have an automated command, and each was run. New cases stand in `src/rulebook/families/policy.test.ts`, `src/rulebook/judge.test.ts`, `src/rulebook/uses/analyse.test.ts`, `src/rulebook/uses/guards.test.ts`, `src/host/rulebook.test.ts` and `src/host/facts.test.ts`. The comparison of two repositories and of the documents of Node before and after is run by hand.

### Gap plans 05-68 and 05-69

Their requirement is GUIDE-09, which the map above lists. Each task has an automated command, and each was run. New cases stand in `src/host/diff-check.test.ts`, `src/host/rulebook.test.ts`, `src/source-tree/kept-hashes.test.ts`, `src/command-runner/real.test.ts` and `scripts/diff-check-e2e.test.ts`. The full suite at 5ced9bbc: 7,214 passed, 0 failed, 2 skipped.
