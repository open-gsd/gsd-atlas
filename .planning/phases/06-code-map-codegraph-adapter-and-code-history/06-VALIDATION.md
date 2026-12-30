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

Task, plan, wave and threat come from the plans; the threats are the high and critical ones that a plan mitigates. The rows are per requirement.

| Task ID | Plan | Wave | Requirement | Threat Ref | Behavior | Test Type | Automated Command or test file | Status |
|---------|------|------|-------------|------------|----------|-----------|--------------------------------|--------|
| 06-43 T1-T2 | 06-43 | 20 | FOUND-05 | T-06-96, T-06-97 | start, stop, same gate and environment filter; lint boundary holds | unit | `node --test "src/command-runner/**/*.test.ts"` (start cases new) | ⬜ pending |
| 06-17 T1-T3, 06-18 T1-T2, 06-19 T1-T3, 06-20 T1-T2, 06-21 T1-T3, 06-22 T1-T3, 06-65 T1-T3 | 06-17, 06-18, 06-19, 06-20, 06-21, 06-22, 06-65 | 1-35 | FOUND-08 | T-06-38, T-06-40, T-06-41, T-06-42, T-06-44, T-06-45, T-06-47, T-06-48, T-06-49, T-06-151 | measurable limits over the inventory | unit | `node --test scripts/ste100.test.ts` + reviewer checklist (manual) | ⬜ pending |
| 06-16 T1-T3 | 06-16 | 2 | FOUND-09 | T-06-35 | range draw, refusal, none free, unchanged without setting, repo cannot set | unit | `node --test src/cli/init.test.ts scripts/hook-port.test.ts` (exist) | ⬜ pending |
| 06-28 T1-T3, 06-29 T1-T3, 06-30 T1-T2, 06-42 T1-T3 | 06-28, 06-29, 06-30, 06-42 | 9-19 | MAP-01 | T-06-61, T-06-95 | every section in the order of D-14, its back-end and tier, gaps | integration | `node --test "src/code-map/**/*.test.ts" scripts/code-map-e2e.test.ts` | ⬜ pending |
| 06-32 T1-T2, 06-35 T1-T2, 06-42 T1-T3, 06-50 T1-T2 | 06-32, 06-35, 06-42, 06-50 | 12-26 | MAP-02 | T-06-95 | each kind and `status` fields | integration | same | ⬜ pending |
| 06-45 T1-T2, 06-46 T1-T3, 06-49 T1-T2, 06-51 T1-T2 | 06-45, 06-46, 06-49, 06-51 | 20-27 | MAP-03 | T-06-102, T-06-103, T-06-104, T-06-105, T-06-106, T-06-114, T-06-119 | wrong version drops out with a gap | unit | `src/code-map/codegraph/adapter.test.ts` | ⬜ pending |
| 06-44 T1-T3, 06-46 T1-T3, 06-47 T1-T2, 06-54 T1-T3 | 06-44, 06-46, 06-47, 06-54 | 21-30 | MAP-04 | T-06-99, T-06-100, T-06-101, T-06-103, T-06-104, T-06-105, T-06-106, T-06-107, T-06-108, T-06-125, T-06-126 | child on bundle Node through `start` | unit (fake runner) + real-bundle job | same | ⬜ pending |
| 06-44 T1-T3, 06-47 T1-T2, 06-48 T1-T2, 06-54 T1-T3 | 06-44, 06-47, 06-48, 06-54 | 21-30 | MAP-05 | T-06-99, T-06-100, T-06-101, T-06-107, T-06-108, T-06-110, T-06-111, T-06-125, T-06-126 | env switches set, `watch` never called, exclude entry, nothing sent; no program of the repository, a submodule or a nested repository runs, ignored nested ones that a `codegraph.json` names included | real-bundle job with the network preload; marker-script test over codegraph's own git commands | `scripts/codegraph-e2e.test.ts` | ⬜ pending |
| 06-28 T1-T3, 06-32 T1-T2, 06-50 T1-T2, 06-53 T1-T3 | 06-28, 06-32, 06-50, 06-53 | 9-29 | MAP-06 | T-06-61, T-06-122 | change table, no caller change; disagreement counted | unit | `src/code-map/routing.test.ts`, `shadow.test.ts` | ⬜ pending |
| 06-41 T1-T2, 06-49 T1-T2, 06-55 T1-T3 | 06-41, 06-49, 06-55 | 16-31 | MAP-07 | T-06-93, T-06-114, T-06-128 | identity cases across re-index, move, version | contract | `src/code-map/identity/contract.ts` run for both back-ends | ⬜ pending |
| 06-05 T1-T2, 06-06 T1-T2, 06-07 T1-T3, 06-09 T1-T3, 06-12 T1-T2, 06-13 T1-T2, 06-14 T1-T2, 06-35 T1-T2, 06-41 T1-T2, 06-48 T1-T2, 06-51 T1-T2 | 06-05, 06-06, 06-07, 06-09, 06-12, 06-13, 06-14, 06-35, 06-41, 06-48, 06-51 | 1-27 | MAP-08 | T-06-16, T-06-29, T-06-93, T-06-110, T-06-111, T-06-119 | branch switch, linked worktree, watermark | integration | `scripts/` e2e | ⬜ pending |
| 06-34 T1-T3 | 06-34 | 14 | MAP-09 | T-06-73, T-06-74 | pending content answered, store and watermark unchanged | integration | `src/code-map/pending.test.ts` | ⬜ pending |
| 06-24 T1-T2, 06-52 T1-T2 | 06-24, 06-52 | 2-28 | MAP-10 | T-06-53 | rebinding over either back-end, non-ASCII columns | integration | `src/code-map/refine.test.ts` | ⬜ pending |
| 06-55 T1-T3 | 06-55 | 31 | MAP-13 | T-06-128 | report on a second version; an unapproved version is refused without a terminal; posts nothing | unit with fake version | `scripts/codegraph-check.test.ts` | ⬜ pending |
| 06-01 T1-T3, 06-02 T1-T2, 06-03 T1-T2, 06-04 T1-T2, 06-05 T1-T2, 06-07 T1-T3, 06-08 T1-T3, 06-09 T1-T3, 06-15 T1-T2 | 06-01, 06-02, 06-03, 06-04, 06-05, 06-07, 06-08, 06-09, 06-15 | 1-6 | MAP-14 to MAP-17 | T-06-06, T-06-09, T-06-16 | ADR 65 table rows with a moved clock; twelve worktrees; deleted folder; nested events start no git | unit + e2e | `src/tenant/working-set.test.ts`, `scripts/working-set-e2e.test.ts` | ⬜ pending |
| 06-10 T1-T2, 06-11 T1-T2 | 06-10, 06-11 | 7-8 | MAP-18 | T-06-23, T-06-25 | one-line difference adds only differing sets; equal answers | unit | `node --test "src/fact-store/**/*.test.ts"` | ⬜ pending |
| 06-31 T1-T2, 06-33 T1-T2 | 06-31, 06-33 | 9-13 | MAP-19 | none high | three fixtures (member read, name from variable, computed require), the eight published cases, and every file that changed during the search is named | unit + script | `src/code-map/complete.test.ts`; the search itself (06-29 T2): `src/code-map/alpha/search.test.ts` | ⬜ pending |
| 06-23 T1-T2, 06-24 T1-T2, 06-25 T1-T3, 06-26 T1-T2, 06-27 T1-T3 | 06-23, 06-24, 06-25, 06-26, 06-27 | 1-6 | MAP-20 | T-06-50, T-06-51, T-06-53, T-06-55, T-06-59, T-06-60 | 7.x project answers with its own compiler, no `compiler_fallback` | integration | `scripts/precise-e2e.test.ts` (exists) | ⬜ pending |
| 06-38 T1-T3, 06-39 T1-T3, 06-40 T1-T2, 06-42 T1-T3 | 06-38, 06-39, 06-40, 06-42 | 16-19 | HIST-01 to HIST-03 | T-06-84, T-06-87, T-06-95 | answers, caps, total, no author, hostile fixture runs nothing | unit + e2e | `src/source-tree/*.test.ts`, `src/command-runner/git-allowlist.test.ts` (exist), `scripts/timeline-e2e.test.ts` | ⬜ pending |
| 06-36 T1-T3, 06-37 T1-T2 | 06-36, 06-37 | 9-10 | HIST-04 | T-06-78, T-06-79 | walk yields each non-merge commit with blobs; allowlist shape | unit | same | ⬜ pending |
| 06-57 T1-T3 | 06-57 | 32 | INTG-02 | none high | manifest valid, open range, installs | integration | `scripts/capability.test.ts` | ⬜ pending |
| 06-56 T1-T3, 06-57 T1-T3 | 06-56, 06-57 | 31-32 | INTG-03 | none high | brief size, sections, no target case, read-only, skip on failure | e2e | same plus `src/code-map/brief.test.ts` | ⬜ pending |
| 06-58 T1-T2, 06-59 T1-T2, 06-60 T1-T2 | 06-58, 06-59, 06-60 | 31-33 | EVAL-01 | T-06-136, T-06-140 | report has every listed measure; the content of the routing table is unchanged | script + manual read | `scripts/` | ⬜ pending |
| 06-61 T1-T3, 06-62 T1-T2, 06-63 T1-T3, 06-64 T1-T2 | 06-61, 06-62, 06-63, 06-64 | 31-34 | EVAL-05 | T-06-142 | eight published cases reproduce; isolation; twenty keys read by the owner (checkpoint); the stamp covers keys, values and rules | script + manual | `scripts/commit-cases/*.test.ts` | ⬜ pending |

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
| A codegraph version whose checksum nobody approved is checked | MAP-13 | Only a person runs an archive that nobody approved (T-06-128) | At the checkpoint of plan 06-55 a person runs the check at a terminal, on a machine or in a container without secrets of a release, or says that it is not run now |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
