---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
fixed_at: 2026-12-24T04:49:43Z
review_path: .planning/phases/05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir/05-REVIEW.md
iteration: 1
findings_in_scope: 38
fixed: 33
skipped: 5
status: partial
---

# Phase 5: Code Review Fix Report

Each fix was made in its own worktree, reviewed and merged. The fixes for the security audit are in 05-SECURITY.md.

## Fixed Issues

### CR-01: An existing Node deprecated use is reported as a new break when the TypeScript part is active

**Commit:** badc754

### CR-02: A banned symbol written as `fs#promises.x` or `global#process.x` never matches and is reported as checked

**Commit:** 6ae1b05

### CR-03: `banned_import` misses every dynamic `import()` that is not directly awaited

**Commit:** 5b451ea

### WR-01: Folder rules, exception scopes and the code-file test ignore where a path lands

**Commit:** 1bed20f, ca5f660

### WR-03: An early "exit" is read from a brace that belongs to a nested statement, so a use passes as guarded

**Commit:** 74a21ba

### WR-04: A file name goes unfiltered into a command the agent is told to ask a person to run

**Commit:** 42770a3

### WR-05: An approval time without a time zone is valid on one machine and not on another

**Commit:** 984ffdb

### WR-06: A failure to read the committed profile is swallowed and ends enforcement

**Commit:** b3dbcbd

### IN-04: Redundant condition in `linterFindings`

**Commit:** 5d95f7d

### CR-04: Two events of one session overlap and an open break is erased

**Commit:** 9b8a60c

### CR-05: A look that passes its deadline loses the command's write for good

**Commit:** 9b8a60c

If the look before a command does not finish, what that command wrote is caught only by the commit check or CI.

### CR-06: A shell write the rules cannot read passes with no `unchecked` entry

**Commit:** 9b8a60c

### CR-07: One unprotected file write turns all judging off

**Commit:** 34ecaac

### CR-08: Words of an unapproved rule reach the agent as Atlas's own text, unfenced

**Commit:** f0ece7d

### WR-07: A change Atlas cannot work out is dropped with no `unchecked` entry

**Commit:** 3a21c25

### WR-08: With a symlinked session directory, a file named by its real path is not judged

**Commit:** 3a21c25

### WR-09: A patch `parsePatch` refuses produces no event at all

**Commit:** cde870a

### WR-10: While grammars load, edits to protected files pass, and the reply names only three rules

**Commit:** 3a21c25

### WR-11: An agent can use up its own Stop hold through `atlas_tell`

**Commit:** f5736b6

### WR-12: After a refresh repairs the catalog, the resident host keeps reading the deleted one

**Commit:** 2b61ed6

### WR-13: A mistake in the user's settings turns the linter and the download back on

**Commit:** 30c6f53

The project owner decided it: both stay off until the file is repaired.

### IN-05: The file noted as written for a person is read back after the write

**Commit:** 01ec595

### IN-07: The last cut can shorten the allow command

**Commit:** c7fe067

### CR-09: Node 25 and 26 documents give almost no property rows, so breaks on those lines pass

**Commit:** 3bf9906

### WR-14: A fix to a parser never reaches a catalog that already holds the release

**Commit:** 3d5be70, db0edce

### WR-15: Two processes that create a store at once: one fails with "database is locked"

**Commit:** e68cdf8, 33f4e83

### WR-16: A `--rules-dir` that does not exist ends the check with 0

**Commit:** 850c906

### WR-17: With `CODEX_HOME` set, `init` puts the Codex hooks there and the MCP entry in `~/.codex`

**Commit:** 311ea3d

With CODEX_HOME set, removal also removes the entry in the default Codex folder.

### IN-08: `check --json` skips the CI log marking

**Commit:** 850c906

### IN-09: Some `lib` names TypeScript accepts read another file or none

**Commit:** 190a9e3

### IN-10: The hook token is rotated before the settings can still be refused

**Commit:** 6121b87

### IN-11: A settings file that is itself inside a repository still gets the literal token

**Commit:** 6121b87

### IN-12: Some `@deprecated` notes that name a replacement give none

**Commit:** 190a9e3

## Skipped Issues

### WR-02: A file that did not parse before turns every use added to it into advice

**Reason:** Decided by the project owner: a file that did not parse before an edit is advised on only, so an agent that repairs it is not stopped for older code.

### IN-01: A second `rules allow` for the same rule and key replaces the first exception

**Reason:** Left as it is: the newer exception for the same rule and use replaces the older one.

### IN-02: An Atlas rule's linter options are dropped when the project already enables the linter rule

**Reason:** Left as it is: the project's own options stay in force for a linter rule that it already enables.

### IN-03: The folder reader and the commit reader differ by one level

**Reason:** Not a defect: both readers accept the same 13 levels.

### IN-06: MCP tool hints overstate what two tools do

**Reason:** Decided by the project owner: atlas_check keeps its read-only mark, as ADR 13 proposes. A fix was made and taken back (a4434e1, 37214fe).
