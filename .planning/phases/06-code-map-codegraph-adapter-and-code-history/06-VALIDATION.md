---
phase: "06"
slug: "code-map-codegraph-adapter-and-code-history"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-29"
---

# Phase 06 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Seeded from 06-RESEARCH.md, "Validation Architecture".

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | `node:test` |
| **Config file** | none |
| **Quick run command** | `node --test "src/<module>/**/*.test.ts"` |
| **Full suite command** | `npm run lint && npm run typecheck && npm run schema:check && npm test` |
| **Estimated runtime** | not measured |

The full suite deletes and rebuilds `dist/` and needs the network. Never run two at once in one checkout.

---

## Sampling Rate

- **After every task commit:** the tests of the module that changed, or the plan's own verify command
- **At the end of each block of plans (D-01):** static checks and the full suite, once
- **Before `/gsd-verify-work`:** the full suite must be green

---

## Per-Task Verification Map

Task, plan, wave and threat are filled in from the plans. The rows are per requirement.

| Task ID | Plan | Wave | Requirement | Threat Ref | Behavior | Test Type | Automated Command or test file | Status |
|---------|------|------|-------------|------------|----------|-----------|--------------------------------|--------|
| TBD | TBD | TBD | FOUND-05 | TBD | start, stop, same gate and environment filter; lint boundary holds | unit | `node --test "src/command-runner/**/*.test.ts"` (start cases new) | ⬜ pending |
| TBD | TBD | TBD | FOUND-08 | TBD | measurable limits over the inventory | unit | `node --test scripts/ste100.test.ts` + reviewer checklist (manual) | ⬜ pending |
| TBD | TBD | TBD | FOUND-09 | TBD | range draw, refusal, none free, unchanged without setting, repo cannot set | unit | `node --test src/cli/init.test.ts scripts/hook-port.test.ts` (exist) | ⬜ pending |
| TBD | TBD | TBD | MAP-01 | TBD | every section, its back-end and tier, gaps | integration | `node --test "src/code-map/**/*.test.ts"` | ⬜ pending |
| TBD | TBD | TBD | MAP-02 | TBD | each kind and `status` fields | integration | same | ⬜ pending |
| TBD | TBD | TBD | MAP-03 | TBD | wrong version drops out with a gap | unit | `src/code-map/codegraph/adapter.test.ts` | ⬜ pending |
| TBD | TBD | TBD | MAP-04 | TBD | child on bundle Node through `start` | unit (fake runner) + real-bundle job | same | ⬜ pending |
| TBD | TBD | TBD | MAP-05 | TBD | env switches set, `watch` never called, exclude entry, nothing sent | real-bundle job with the network preload; marker-script test | `scripts/codegraph-e2e.test.ts` | ⬜ pending |
| TBD | TBD | TBD | MAP-06 | TBD | change table, no caller change; disagreement counted | unit | `src/code-map/routing.test.ts`, `shadow.test.ts` | ⬜ pending |
| TBD | TBD | TBD | MAP-07 | TBD | identity cases across re-index, move, version | contract | `src/code-map/identity.contract.ts` run for both back-ends | ⬜ pending |
| TBD | TBD | TBD | MAP-08 | TBD | branch switch, linked worktree, watermark | integration | `scripts/` e2e | ⬜ pending |
| TBD | TBD | TBD | MAP-09 | TBD | pending content answered, store and watermark unchanged | integration | `src/code-map/pending.test.ts` | ⬜ pending |
| TBD | TBD | TBD | MAP-10 | TBD | rebinding over either back-end, non-ASCII columns | integration | `src/code-map/refine.test.ts` | ⬜ pending |
| TBD | TBD | TBD | MAP-13 | TBD | report on a second version; posts nothing | unit with fake version | `scripts/codegraph-check.test.ts` | ⬜ pending |
| TBD | TBD | TBD | MAP-14 to MAP-17 | TBD | ADR 65 table rows with a moved clock; twelve worktrees; deleted folder; nested events start no git | unit + e2e | `src/tenant/working-set.test.ts`, `scripts/working-set-e2e.test.ts` | ⬜ pending |
| TBD | TBD | TBD | MAP-18 | TBD | one-line difference adds only differing sets; equal answers | unit | `node --test "src/fact-store/**/*.test.ts"` | ⬜ pending |
| TBD | TBD | TBD | MAP-19 | TBD | three fixtures (member read, name from variable, computed require) and the eight published cases | unit + script | `src/code-map/complete.test.ts` | ⬜ pending |
| TBD | TBD | TBD | MAP-20 | TBD | 7.x project answers with its own compiler, no `compiler_fallback` | integration | `scripts/precise-e2e.test.ts` (exists) | ⬜ pending |
| TBD | TBD | TBD | HIST-01 to HIST-03 | TBD | answers, caps, total, no author, hostile fixture runs nothing | unit + e2e | `src/source-tree/*.test.ts`, `src/command-runner/git-allowlist.test.ts` (exist), `scripts/changes-e2e.test.ts` | ⬜ pending |
| TBD | TBD | TBD | HIST-04 | TBD | walk yields each non-merge commit with blobs; allowlist shape | unit | same | ⬜ pending |
| TBD | TBD | TBD | INTG-02 | TBD | manifest valid, open range, installs | integration | `scripts/capability.test.ts` | ⬜ pending |
| TBD | TBD | TBD | INTG-03 | TBD | brief size, sections, no target case, read-only, skip on failure | e2e | same plus `src/code-map/brief.test.ts` | ⬜ pending |
| TBD | TBD | TBD | EVAL-01 | TBD | report has every listed measure; routing unchanged | script + manual read | `scripts/` | ⬜ pending |
| TBD | TBD | TBD | EVAL-05 | TBD | eight published cases reproduce; isolation; twenty keys read by the owner (checkpoint) | script + manual | `scripts/commit-cases/*.test.ts` | ⬜ pending |

---

## Wave 0 Requirements

- [ ] A fake codegraph host that speaks the line protocol
- [ ] A hostile git fixture for `log`, including `log.showSignature` with a marker program
- [ ] A worktree fixture with a movable clock
- [ ] Identity fixtures: rename, move, overload, same name in two files
- [ ] The inventory of texts for the STE100 test

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Word choice follows ASD-STE100 | FOUND-08 | A script cannot judge approved words or active voice (D-23) | A reviewer compares each text with the owner's copy of the standard, which stays outside the repository |
| The approval of `okf/atlas/exceptions/node-sqlite.md` is current after the rewrite | FOUND-08 | Only a person may approve | A person approves again after the last edit, then the CI check passes |
| The keys of the first twenty cases, and the files taken out as generated, are right | EVAL-05 | The owner reads them before any number is reported (D-20) | The owner reads one short sheet per case |
| The bundled TypeScript version is chosen | MAP-20 | The owner decides after the trial (D-25) | The owner reads the trial report and picks 7.x or 6.0.3 |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
