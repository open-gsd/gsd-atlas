---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
plan: "43"
subsystem: docs
tags: [how-to, explanation, rules, exceptions, git-hook, ci, codex, claude-code, linter]

requires:
  - phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
    provides: "05-28 check, 05-33 approvals, 05-38 rule counts, 05-40 git hook, 05-41 reference pages"
provides:
  - "How-to guides: allow a blocked use, write a rule for a repository, check commits and pull requests"
  - "Explanation: how Atlas decides what to block"
  - "Registration, profile, trust and host pages say what now blocks, what is downloaded and when the linter runs"
  - "Reference entries for the rule counts of status and atlas_status"
affects: []

tech-stack:
  added: []
  patterns:
    - "Printed output in a guide is copied from a run in a temporary repository with invented API names"

key-files:
  created:
    - docs/how-to/allow-a-blocked-use.md
    - docs/how-to/write-a-rule-for-your-repository.md
    - docs/how-to/check-commits-and-pull-requests.md
    - docs/explanation/how-atlas-decides-what-to-block.md
  modified:
    - README.md
    - docs/how-to/register-the-mcp-server.md
    - docs/how-to/confirm-the-environment-profile.md
    - docs/reference/cli.md
    - docs/reference/mcp.md
    - docs/explanation/how-atlas-decides-what-to-trust.md
    - docs/explanation/how-the-guide-hooks-and-resident-host-work-together.md
    - .planning/WINDOWS.md

key-decisions:
  - "The GitHub Actions example builds gsd-atlas from a clone at a chosen commit, because the alpha on npm (0.1.0-alpha.0) has no check, rules or git-hook command."
  - "The guides for the new commands say that the npm alpha is older than them; those sentences need removal at the next release."

patterns-established: []

requirements-completed: [GUIDE-13, INTG-01, RULE-12, GUIDE-05]

coverage:
  - id: D1
    description: "How-to guides for allowing a blocked use and writing a rule"
    requirement: "RULE-12"
    verification:
      - kind: other
        ref: "node --test scripts/docs-reference.test.ts; the steps run in a temporary repository"
        status: pass
    human_judgment: true
    rationale: "No test compares the prose with the behaviour of the code"
  - id: D2
    description: "How-to guide for the commit hook and CI, registration and profile updates, rule counts in the reference"
    requirement: "INTG-01"
    verification:
      - kind: other
        ref: "node --test scripts/docs-reference.test.ts scripts/ci-config.test.ts"
        status: pass
    human_judgment: true
    rationale: "The workflow example never ran on GitHub; husky, lefthook, the pre-commit framework and live Claude Code or Codex sessions were not tried"
  - id: D3
    description: "Explanation of what Atlas blocks and why, and corrected trust and host pages"
    requirement: "GUIDE-05"
    verification:
      - kind: other
        ref: "node --test scripts/docs-reference.test.ts scripts/adr-citations-check.test.ts"
        status: pass
    human_judgment: true
    rationale: "The reasons given are prose"

duration: not recorded
completed: 2026-12-24
status: complete

actuals:
  tokens: 17542
  tasks: 3
  commits: 3
commits: 3
plan_head_before: 9a722862715912e179730cb0dc006394b022ff1b
plan_head_after: e0605453b5137b0d2229ffd6f20fd9311743f145
---

# Phase 05 Plan 43: Guides for rules, exceptions and checks Summary

**Three how-to guides and one explanation for Atlas's blocking, with the older pages corrected: a confirmed profile now blocks, Node's data is downloaded, and a check can run the project's linter.**

## Accomplishments

- Task 1 (`2a1da80`): guides for allowing a blocked use and for writing, changing, retiring and sharing a rule.
- Task 2 (`8af830c`): guide for the commit hook and CI with one GitHub Actions workflow; registration and profile guides updated; rule counts described in the CLI and MCP references.
- Task 3 (`e060545`): explanation of what Atlas blocks and why; trust and host pages corrected.

## Verification

- Task verify commands pass: documentation test 29 of 29 (task 1); with the CI configuration test 81 of 81 (task 2); with the decision record citation test 50 of 50 (task 3).
- `npm run lint`, `npm run typecheck` and `npm run schema:check` pass. `npm test` was not run.
- The printed output in the guides came from real runs in temporary repositories with a scratch home folder. The terminal-only approval commands were answered by the agent through a pseudo-terminal, and wrote only in those temporary repositories.
- Not run: the GitHub Actions workflow and its clone and build steps (recorded in `.planning/WINDOWS.md`, entry 4); real husky, lefthook and pre-commit; live Claude Code and Codex sessions.

## Deviations from Plan

**1. [Plan note] `docs/reference/mcp.md` edited, outside `files_modified`**
- The `guide` row of `atlas_status` did not name the rules, the agent hosts or the counts.

**2. [Rule 1 - Bug] `providers.disabled` row of the CLI reference**
- It did not name `typescript-eslint`. Added.

**3. [Rule 1 - Bug] Stale statements beyond the plan notes**
- The profile guide said an edit of the written file makes the status `unconfirmed`. A committed profile now stays confirmed with a change waiting; `unconfirmed` happens only with no committed confirmed version. Both were run.
- The registration guide said `init` installs three hooks and no Codex hooks.

**4. [Protocol] `.planning/WINDOWS.md`**
- One `unrun-verify` entry appended. It is open and `/gsd-ship` blocks on open entries when enforcement is on.

`.planning/REQUIREMENTS.md`, `STATE.md` and `ROADMAP.md` were not changed.

## Things the guides had to say that are worth a look

Not changed here:

- `docs/reference/what-atlas-checks.md:19` says a second block of the same rule and target asks for a person. For an edit it is the third attempt; only a break that returns through a shell command goes to a person the second time (`src/guide/tell.ts:138-145`, `src/guide/blocks.ts:89`). The new explanation follows the code.
- The alpha on npm lacks `check`, `rules` and `git-hook`, so users need a release before the guides work from npm.
- With `--rules-dir` naming a missing folder, `check` passes when other rules were checked, and only lists the shared rules as not checked.
- A change of `rules.sharedDir` or `providers.disabled` waits for the next start of the resident host, and no command restarts it.
- `rules approve` cannot sign a deprecated rule, so retiring one needs a hand edit of the file.
- Retiring and removing a rule must be merged separately: one pull request with both fails the CI check.

## Known Stubs

None. `<full commit id of gsd-atlas>` and `your-org/shared-rules` in the workflow example are values the reader fills in.

## Self-Check: PASSED

- The four created pages exist, and commits `2a1da80`, `8af830c` and `e060545` are ancestors of HEAD.
