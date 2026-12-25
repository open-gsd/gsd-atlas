---
status: testing
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
source: [05-VERIFICATION.md]
started: 2026-12-25T01:23:00Z
updated: 2026-12-25T01:23:00Z
---

## Current Test

number: 1
name: Live session in Claude Code and Codex with gsd-atlas installed and initialised on a fresh gsd-core clone
expected: |
  Both agents are stopped before the edit with the approved way, correct themselves, hear about a shell write after it; Stop holds once; status shows both hosts
awaiting: user response

## Tests

### 1. Live session in Claude Code and Codex with gsd-atlas installed and initialised on a fresh gsd-core clone
expected: Both agents are stopped before the edit with the approved way, correct themselves, hear about a shell write after it; Stop holds once; status shows both hosts
result: [pending]

### 2. Confirm the profile of gsd-atlas and approve or refuse the draft exception for node:sqlite
expected: The next pull request's Atlas check lists the new profile and exception first and says what it checked
result: [pending]

### 3. Push the branch, open a pull request and read the atlas-check job
expected: The job runs check --base, passes while no profile is confirmed, and says nothing is enforced
result: [pending]

### 4. Predict verdicts for some version checks and feature tests from the Guards sections of docs/reference/what-atlas-checks.md
expected: The prediction matches what Atlas says
result: [pending]

### 5. Review the judgment-tier prohibitions (table in the report)
expected: A person agrees or names the prohibition that does not hold
result: [pending]

## Summary

total: 5
passed: 0
issues: 0
pending: 5
skipped: 0
blocked: 0

## Gaps
