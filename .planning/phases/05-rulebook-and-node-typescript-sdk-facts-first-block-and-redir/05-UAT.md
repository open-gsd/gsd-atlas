---
status: complete
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
source: [05-VERIFICATION.md]
started: 2026-12-25T01:23:00Z
updated: 2026-12-25T20:40:14.147Z
---

## Current Test

[testing complete]

## Tests

### 1. Live session in Claude Code and Codex with gsd-atlas installed and initialised on a fresh gsd-core clone
expected: Both agents are stopped before the edit with the approved way, correct themselves, hear about a shell write after it; Stop holds once; status shows both hosts
result: pass
evidence: "Run on 2026-12-25 with a build of main after pull requests 50, 51 and 52, in a copy of gsd-core. Claude Code: the edit was denied with the approved way (first run), and with 957 uncommitted files in the project a shell write of util.isArray was told right after the command and corrected (second run, after the gaps were fixed). Codex, hooks trusted by a person: the edit with apply_patch was denied, three denials in the counts and no file written; a shell write of util.isArray was told right after the command and corrected. Status shows both hosts. A Stop that holds was not seen live, since both agents had corrected themselves before it; it is covered by automated tests only. Atlas was removed from the machine afterwards."

### 2. Confirm the profile of gsd-atlas and approve or refuse the draft exception for node:sqlite
expected: The next pull request's Atlas check lists the new profile and exception first and says what it checked
result: pass
evidence: "On 2026-12-25 a person confirmed the profile and approved the exception for node:sqlite in src/sqlite at a terminal, both with the id of the team. The Atlas check of pull request 53 lists both files first, then says: Checked 4 rules, 0 not checked: 0 rule breaks. The prompt for the id was misread as a choice of a number; its text was changed in the same pull request."

### 3. Push the branch, open a pull request and read the atlas-check job
expected: The job runs check --base, passes while no profile is confirmed, and says nothing is enforced
result: pass
evidence: "Pull request 53: the job ran check --base with a confirmed profile, fetched the data of Node, checked 4 rules over a change with code and passed. The team accepts the test on that."
notes: "Pull request 49: the job ran check --base, passed and said that nothing is enforced. No rule was checked, since Node's data is fetched only for a confirmed profile. The team counts this test only once a confirmed profile makes the job check something."

### 4. Predict verdicts for some version checks and feature tests from the Guards sections of docs/reference/what-atlas-checks.md
expected: The prediction matches what Atlas says
result: pass
evidence: "The team accepts the behaviour after two examples were explained: a file that stops on an older Node gets advice, one that only logs it is blocked. Whether the page alone is enough for a reader was not tested."

### 5. Review the judgment-tier prohibitions (table in the report)
expected: A person agrees or names the prohibition that does not hold
result: pass
evidence: "The team reviewed the prohibitions in ten groups with their evidence and agrees with all of them. The rare correct patterns that still block are accepted as known limits. The two prohibitions of plans 05-68 and 05-69 and the read of git's settings with git var -l were reviewed and accepted on 2026-12-25. Accepted with them, with its price stated in the question: a command that changes an uncommitted file which Atlas has not read yet and also writes a new break gets 'not checked' instead of the break, until all uncommitted files are known; the check at commit still runs."

## Summary

total: 5
passed: 5
issues: 0
pending: 0
skipped: 0
blocked: 0

## Gaps

- truth: "The same change written through a shell command is caught by the diff check after the shell call or at Stop"
  status: resolved
  reason: "In a project with 384 uncommitted code files (a gsd-core install) the look before every command passes its time limit, so all rules are reported as look_unfinished after every command."
  resolved_by: "05-68; eleventh verification on a real host"
  severity: major
  test: 1
  root_cause: "before() in src/host/diff-check.ts judges every uncommitted code file for each command, keeps nothing between commands and drops the whole record at the deadline."
  artifacts:
    - path: "src/host/diff-check.ts"
      issue: "before() judges all uncommitted files within 1.5 seconds"
  missing:
    - "Keep what was read in time, and judge an unchanged text once"

- truth: "The look around a shell command costs no more than its time limit"
  status: resolved
  reason: "With Atlas installed for a developer, each shell command in a large repository started git hash-object over all files. The processes ran on for up to two minutes after the look had given up, 25 at once, and slowed the machine down."
  resolved_by: "05-69; eleventh verification on a real host"
  severity: major
  test: 1
  root_cause: "The deadline of the look rejects it but stops no git process, and the source tree hashes every file for each look and keeps nothing."
  artifacts:
    - path: "src/source-tree/"
      issue: "one hash-object run over every file, with a far longer time limit of its own"
  missing:
    - "Stop the git processes with the look, and keep the hashes of unchanged files"
