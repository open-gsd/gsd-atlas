---
phase: 05
review: 05-REVIEW.md
titles: json
findings:
  - id: CR-01
    severity: critical
    disposition: fixed
    title: "An existing Node deprecated use is reported as a new break when the TypeScript part is active"
  - id: CR-02
    severity: critical
    disposition: fixed
    title: "A banned symbol written as `fs#promises.x` or `global#process.x` never matches and is reported as checked"
  - id: CR-03
    severity: critical
    disposition: fixed
    title: "`banned_import` misses every dynamic `import()` that is not directly awaited"
  - id: CR-04
    severity: critical
    disposition: fixed
    title: "Two events of one session overlap and an open break is erased"
  - id: CR-05
    severity: critical
    disposition: fixed
    title: "A look that passes its deadline loses the command's write for good"
  - id: CR-06
    severity: critical
    disposition: fixed
    title: "A shell write the rules cannot read passes with no `unchecked` entry"
  - id: CR-07
    severity: critical
    disposition: fixed
    title: "One unprotected file write turns all judging off"
  - id: CR-08
    severity: critical
    disposition: fixed
    title: "Words of an unapproved rule reach the agent as Atlas's own text, unfenced"
  - id: CR-09
    severity: critical
    disposition: fixed
    title: "Node 25 and 26 documents give almost no property rows, so breaks on those lines pass"
  - id: WR-01
    severity: warning
    disposition: fixed
    title: "Folder rules, exception scopes and the code-file test ignore where a path lands"
  - id: WR-02
    severity: warning
    disposition: skipped
    title: "A file that did not parse before turns every use added to it into advice"
  - id: WR-03
    severity: warning
    disposition: fixed
    title: "An early \"exit\" is read from a brace that belongs to a nested statement, so a use passes as guarded"
  - id: WR-04
    severity: warning
    disposition: fixed
    title: "A file name goes unfiltered into a command the agent is told to ask a person to run"
  - id: WR-05
    severity: warning
    disposition: fixed
    title: "An approval time without a time zone is valid on one machine and not on another"
  - id: WR-06
    severity: warning
    disposition: fixed
    title: "A failure to read the committed profile is swallowed and ends enforcement"
  - id: WR-07
    severity: warning
    disposition: fixed
    title: "A change Atlas cannot work out is dropped with no `unchecked` entry"
  - id: WR-08
    severity: warning
    disposition: fixed
    title: "With a symlinked session directory, a file named by its real path is not judged"
  - id: WR-09
    severity: warning
    disposition: fixed
    title: "A patch `parsePatch` refuses produces no event at all"
  - id: WR-10
    severity: warning
    disposition: fixed
    title: "While grammars load, edits to protected files pass, and the reply names only three rules"
  - id: WR-11
    severity: warning
    disposition: fixed
    title: "An agent can use up its own Stop hold through `atlas_tell`"
  - id: WR-12
    severity: warning
    disposition: fixed
    title: "After a refresh repairs the catalog, the resident host keeps reading the deleted one"
  - id: WR-13
    severity: warning
    disposition: fixed
    title: "A mistake in the user's settings turns the linter and the download back on"
  - id: WR-14
    severity: warning
    disposition: fixed
    title: "A fix to a parser never reaches a catalog that already holds the release"
  - id: WR-15
    severity: warning
    disposition: fixed
    title: "Two processes that create a store at once: one fails with \"database is locked\""
  - id: WR-16
    severity: warning
    disposition: fixed
    title: "A `--rules-dir` that does not exist ends the check with 0"
  - id: WR-17
    severity: warning
    disposition: fixed
    title: "With `CODEX_HOME` set, `init` puts the Codex hooks there and the MCP entry in `~/.codex`"
  - id: IN-01
    severity: info
    disposition: skipped
    title: "A second `rules allow` for the same rule and key replaces the first exception"
  - id: IN-02
    severity: info
    disposition: skipped
    title: "An Atlas rule's linter options are dropped when the project already enables the linter rule"
  - id: IN-03
    severity: info
    disposition: skipped
    title: "The folder reader and the commit reader differ by one level"
  - id: IN-04
    severity: info
    disposition: fixed
    title: "Redundant condition in `linterFindings`"
  - id: IN-05
    severity: info
    disposition: fixed
    title: "The file noted as written for a person is read back after the write"
  - id: IN-06
    severity: info
    disposition: skipped
    title: "MCP tool hints overstate what two tools do"
  - id: IN-07
    severity: info
    disposition: fixed
    title: "The last cut can shorten the allow command"
  - id: IN-08
    severity: info
    disposition: fixed
    title: "`check --json` skips the CI log marking"
  - id: IN-09
    severity: info
    disposition: fixed
    title: "Some `lib` names TypeScript accepts read another file or none"
  - id: IN-10
    severity: info
    disposition: fixed
    title: "The hook token is rotated before the settings can still be refused"
  - id: IN-11
    severity: info
    disposition: fixed
    title: "A settings file that is itself inside a repository still gets the literal token"
  - id: IN-12
    severity: info
    disposition: fixed
    title: "Some `@deprecated` notes that name a replacement give none"
open: 0
total: 38
recorded: 2026-12-24T04:52:14.629Z
---

# Phase 05: Code Review Disposition

| Finding | Severity | Disposition | Source |
|---------|----------|-------------|--------|
| CR-01 | critical | fixed | 05-REVIEW-FIX.md |
| CR-02 | critical | fixed | 05-REVIEW-FIX.md |
| CR-03 | critical | fixed | 05-REVIEW-FIX.md |
| CR-04 | critical | fixed | 05-REVIEW-FIX.md |
| CR-05 | critical | fixed | 05-REVIEW-FIX.md |
| CR-06 | critical | fixed | 05-REVIEW-FIX.md |
| CR-07 | critical | fixed | 05-REVIEW-FIX.md |
| CR-08 | critical | fixed | 05-REVIEW-FIX.md |
| CR-09 | critical | fixed | 05-REVIEW-FIX.md |
| WR-01 | warning | fixed | 05-REVIEW-FIX.md |
| WR-02 | warning | skipped | 05-REVIEW-FIX.md |
| WR-03 | warning | fixed | 05-REVIEW-FIX.md |
| WR-04 | warning | fixed | 05-REVIEW-FIX.md |
| WR-05 | warning | fixed | 05-REVIEW-FIX.md |
| WR-06 | warning | fixed | 05-REVIEW-FIX.md |
| WR-07 | warning | fixed | 05-REVIEW-FIX.md |
| WR-08 | warning | fixed | 05-REVIEW-FIX.md |
| WR-09 | warning | fixed | 05-REVIEW-FIX.md |
| WR-10 | warning | fixed | 05-REVIEW-FIX.md |
| WR-11 | warning | fixed | 05-REVIEW-FIX.md |
| WR-12 | warning | fixed | 05-REVIEW-FIX.md |
| WR-13 | warning | fixed | 05-REVIEW-FIX.md |
| WR-14 | warning | fixed | 05-REVIEW-FIX.md |
| WR-15 | warning | fixed | 05-REVIEW-FIX.md |
| WR-16 | warning | fixed | 05-REVIEW-FIX.md |
| WR-17 | warning | fixed | 05-REVIEW-FIX.md |
| IN-01 | info | skipped | 05-REVIEW-FIX.md |
| IN-02 | info | skipped | 05-REVIEW-FIX.md |
| IN-03 | info | skipped | 05-REVIEW-FIX.md |
| IN-04 | info | fixed | 05-REVIEW-FIX.md |
| IN-05 | info | fixed | 05-REVIEW-FIX.md |
| IN-06 | info | skipped | 05-REVIEW-FIX.md |
| IN-07 | info | fixed | 05-REVIEW-FIX.md |
| IN-08 | info | fixed | 05-REVIEW-FIX.md |
| IN-09 | info | fixed | 05-REVIEW-FIX.md |
| IN-10 | info | fixed | 05-REVIEW-FIX.md |
| IN-11 | info | fixed | 05-REVIEW-FIX.md |
| IN-12 | info | fixed | 05-REVIEW-FIX.md |

Dispositions: `open` (recorded, not yet triaged), `fixed`, `skipped`, `deferred`.
Set `deferred` by hand and put the reason in the Source cell; both are preserved. A `|` in the reason is kept as prose and escaped on the next run.
Re-running the gate keeps every row it can. A row the current review no longer reports is kept and its Source cell flagged, so a finding does not leave this record silently. ONE exception: when a finding id is REUSED by a different finding, the earlier decision cannot keep a row — the id is taken — and it is dropped. A RECORDED decision (anything but `open`) is named on the console when that happens; a row still at `open` is replaced silently, because `open` records no decision to lose.
