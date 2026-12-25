---
phase: "05"
slug: "rulebook-and-node-typescript-sdk-facts-first-block-and-redir"
status: verified
# threats_open = count of OPEN threats at or above workflow.security_block_on severity (the blocking gate)
threats_open: 0
asvs_level: 1
created: "2026-12-23"
---

# Phase 5 — Security

> Per-phase security contract: threat register, accepted risks, and audit trail.

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| Repository to Atlas | code, rule files, exceptions, profile inputs and installed packages are read as data | untrusted text |
| Agent to the rulebook | hook events, `atlas_tell` and file edits | proposed edits, rule files, approvals |
| Atlas to the agent | verdicts and guide answers | Atlas's own words; repository text only inside `untrusted_text` |
| nodejs.org to the catalog | one fixed host, https, with size and time limits | published API documents |
| Host to the ESLint worker | a child process that runs the repository's own ESLint configuration | code the person or CI has accepted |
| Installers to the person's settings | Claude Code, Codex and git hooks | hook entries, hook token |
| Pull request to the CI check | rules and approvals of the base commit judge the change | code and rule files of the change |

---

## Threat Register

| Threat ID | Category | Component | Severity | Disposition | Mitigation | Status |
|-----------|----------|-----------|----------|-------------|------------|--------|
| T-05-01 | Tampering | src/rulebook/uses/analyse.ts using a language module a repository ships | high | mitigate | Only modules whose source is `builtin` are loaded for judging; the grammar's recorded hash is checked by the engine. Held by a test since 391b0a9. (05-01) | closed |
| T-05-02 | Denial of Service | judge errors or slow parsing blocking edits | medium | mitigate | Every failure becomes `unchecked` and `proceed`; the engine's parse limit applies; the hook fails open. (05-01) | closed |
| T-05-03 | Tampering | src/sdk/node/parse.ts reading hostile JSON | medium | mitigate | Shape check before use, own keys only, no evaluation, `{ error }` on any mismatch. (05-01) | closed |
| T-05-04 | Elevation of Privilege | an edit path outside the worktree | medium | mitigate | Paths go through `fromRoot` and the confined `projectFs` reader; an escaping path is not judged and never read. (05-01) | closed |
| T-05-05 | Information Disclosure | vendor SDK content committed or published | high | mitigate | `findSdkContent` over tracked files and over the packed tarball, both in the suite CI runs. (05-02) | closed |
| T-05-06 | Repudiation | an allow-list that grows without notice | low | mitigate | Each `LARGE_JSON_ALLOWED` entry is one exact path with a reason; no pattern is accepted. (05-02) | closed |
| T-05-07 | Elevation of Privilege | a wider git allow-list running repository code | high | mitigate | Two new exact shapes only; `GIT_INDEX_FILE` is set by Atlas to a path it has checked and never inherited from the host's own environment; none of the commands runs hooks, filters or a pager; filter neutralisation and the pinned environment stay. (05-03) | closed |
| T-05-08 | Tampering | a crafted path or id read as a git option | high | mitigate | Ids are matched as full hex before git starts; no path is ever passed as an argument. (05-03) | closed |
| T-05-09 | Denial of Service | a very large staged blob | medium | mitigate | Size check first, capped batch read, as `readMany` does. (05-03) | closed |
| T-05-10 | Tampering | unknown or malformed fields in an event | medium | mitigate | Strict objects refuse unknown keys; the refusal names the field and never repeats what was sent. (05-04) | closed |
| T-05-11 | Repudiation | a silent incompatible change of a published schema | medium | mitigate | A test compiles the earlier published schema and validates new verdicts with it. (05-04) | closed |
| T-05-12 | Repudiation | an agent resetting its count through a subagent or a restart | medium | mitigate | Counts leave the agent id out and are on disk; tests for both. (05-05) | closed |
| T-05-13 | Information Disclosure | file names and symbol keys in the ledger | low | accept | The file is the user's own, mode 0700 folder, never sent anywhere; snapshots and the files a session left hold hashes, not content. (05-05) | closed |
| T-05-14 | Information Disclosure | repository content in metrics.db | high | mitigate | Closed lists only, unknown keys refused, no text column a caller can fill; tests plant paths and rule ids. (05-06) | closed |
| T-05-15 | Denial of Service | a failing metrics write slowing a verdict | low | mitigate | Bounded queue and swallowed write errors, as today. (05-06) | closed |
| T-05-16 | Denial of Service | a very long or odd range text | low | mitigate | The range is at most 256 characters before parsing; a refused one is `unknown`, which never blocks. (05-07) | closed |
| T-05-17 | Elevation of Privilege | a rule file claiming a stronger class or a false approval | high | mitigate | Class keys are ignored and reported; approval needs status, current human entry and matching hash; the pull request stays the safeguard (D-26). (05-08) | closed |
| T-05-18 | Denial of Service | alias bombs or huge files | medium | mitigate | The YAML library's alias limit, a byte cap before parsing, errors as values. Front matter is limited to 16 KiB in `parseConcept`, for every caller (80ac3e9). (05-08) | closed |
| T-05-19 | Elevation of Privilege | repository configuration running with the person's rights | high | mitigate | Only in a check of a diff, at commit, in CI or when an agent asks for one, never in an edit hook (D-47, D-50); for an agent only with the ESLint config files of the last commit (D-51, plan 05-31); separate process; scrubbed environment of the Command Runner; a user setting turns it off (plan 05-28); documented. (05-09) | closed |
| T-05-20 | Tampering | a forged reply from the worker | medium | mitigate | zod check, only requested rule ids and paths are kept, size cap; a forged reply can only hide or add findings for its own repository. (05-09) | closed |
| T-05-21 | Information Disclosure | source text in logs or errors | medium | mitigate | Error output is dropped; the protocol has no field for text. (05-09) | closed |
| T-05-22 | Denial of Service | a configuration that never ends | medium | mitigate | Explicit time limit; the run becomes `linter_timeout`. (05-09) | closed |
| T-05-23 | Tampering | instruction-like text in a note reaching the agent | medium | mitigate | Only versions, stability numbers, keys and one cleaned line of at most 200 characters are kept; control characters and markup are removed. (05-10) | closed |
| T-05-24 | Tampering | a repository writing into another repository's rules | medium | mitigate | Rows carry a scope built from the store id by the Host; no method takes a scope from repository text. (05-11) | closed |
| T-05-25 | Denial of Service | a corrupt catalog file | low | mitigate | It is a cache: opening fails as a value, rules become `unchecked`, a refresh rebuilds it. (05-11) | closed |
| T-05-26 | Denial of Service | pathological input to the grammar | medium | mitigate | Byte cap, the engine's parse limit and match limit; over any of them the answer is a reason. The analysis has a bound on its work besides the size and parse limits (9b03ee5). (05-12) | closed |
| T-05-27 | Tampering | code shaped to hide a use from the analysis | low | accept | Unproven forms are silent by design (RULE-05); the documentation lists them, and the linter lane and review cover more. (05-12) | closed |
| T-05-28 | Information Disclosure | a package pointing the reader at files outside it | medium | mitigate | Every path is resolved and must stay below the package's real directory; only `.d.ts` and `package.json` are read; nothing is executed. (05-13) | closed |
| T-05-29 | Denial of Service | huge or many declaration files | low | mitigate | File count and size caps, a turn of the event loop between files. Each file is asked for once (9b03ee5). (05-13) | closed |
| T-05-30 | Elevation of Privilege | an agent wearing a rule down by repeating | high | mitigate | Counts on disk without the agent id; escalation stays a block for every further attempt. (05-14) | closed |
| T-05-31 | Denial of Service | a verdict of unbounded size | low | mitigate | At most 50 breaks and five advice lines, with the number left out. (05-14) | closed |
| T-05-32 | Denial of Service | a patch built for slow matching | medium | mitigate | Size cap, linear line reader, search only forward from the last match. (05-15) | closed |
| T-05-33 | Tampering | a patch that Atlas and Codex read differently, so the judged file is not the written one | medium | mitigate | The matching order mirrors Codex; no match proceeds unjudged and the diff check after the call judges what was really written. (05-15) | closed |
| T-05-34 | Information Disclosure | a link in the shared folder leading to other files | medium | mitigate | Links are never listed or followed; real-path check on every read. (05-16) | closed |
| T-05-35 | Tampering | a shell edit that turns a rule off | high | mitigate | `inForce` falls back to the committed approved version and reports the pending change. (05-16) | closed |
| T-05-36 | Denial of Service | a folder with very many files | low | mitigate | Entry, depth and size limits; `truncated` is reported. (05-16) | closed |
| T-05-37 | Tampering | a guard that looks right and protects nothing | medium | mitigate | The tested expression must resolve to the same binding as the use, the use must lie in the guarded span, and a version range must be fully covered; near-miss cases per form. (05-17) | closed |
| T-05-38 | Spoofing | another host answering for nodejs.org | medium | mitigate | HTTPS with normal certificate checks, a fixed host, no redirect followed. (05-18) | closed |
| T-05-39 | Information Disclosure | project data in a request | high | mitigate | Two fixed path shapes with a release version only, two headers only, asserted by test. (05-18) | closed |
| T-05-40 | Denial of Service | an endless or huge answer | medium | mitigate | Byte cap counted while reading, time limit, size check against the line's earlier rows. (05-18) | closed |
| T-05-41 | Information Disclosure | a payload path outside the worktree | medium | mitigate | `fromRoot` and the confined reader; such a path is neither read nor judged. (05-19) | closed |
| T-05-42 | Tampering | text from facts that reads like an instruction | medium | mitigate | One cleaned line per note, fixed Atlas sentences around it, source link beside it. (05-19) | closed |
| T-05-43 | Tampering | incomplete version data turning into a false block | medium | mitigate | Availability needs every line of the range; unknown is pass; regression cases for odd version lists. (05-20) | closed |
| T-05-44 | Tampering | an approved way that leads to another break | medium | mitigate | Each replacement is judged by the same families before it is shown. (05-20) | closed |
| T-05-45 | Denial of Service | many events each starting a download | medium | mitigate | One build at a time, failures wait for the next recheck, agents refused `rules_refresh`. (05-21) | closed |
| T-05-46 | Information Disclosure | network use a person did not want | medium | mitigate | `providers.disabled` with `nodejs-api-data` stops every path; tests count requests. (05-21) | closed |
| T-05-47 | Denial of Service | a download that keeps a host running | low | mitigate | Timers do not hold the process; close aborts the build. (05-21) | closed |
| T-05-100 | Denial of Service | a slow or hanging load at the host's start that holds an edit | medium | mitigate | One shared load, a wait of at most `WARM_WAIT_MS`, then the edit goes ahead with the rules unchecked; tested with a load that never ends. (05-21) | closed |
| T-05-48 | Elevation of Privilege | a repository exception or lowering that opens a business rule | high | mitigate | Scope is checked in one pure function; tests cover every pair of scopes. (05-22) | closed |
| T-05-49 | Elevation of Privilege | an exception written by an agent | high | mitigate | Only a current human approval counts; drafts change nothing; CI lists new approvals (plan 05-33). (05-22) | closed |
| T-05-50 | Tampering | a type package that marks APIs falsely | low | accept | A type package that marks APIs falsely can make its own repository stricter, or, where it also marks the replacement, turn a block into advice. APIs that Node documents are not affected, and the package is already code that the project chose to install. (05-23) | closed |
| T-05-51 | Elevation of Privilege | an agent approving its own draft | high | mitigate | Origin check first, preview hash, typed id; the CI check lists every new approval for the reviewer. (05-24) | closed |
| T-05-52 | Tampering | a write through a link to a file outside the repository | high | mitigate | The confined writer resolves each directory; `remove` uses the same check. (05-24) | closed |
| T-05-53 | Repudiation | a typed id that is not the typist's | medium | accept | Atlas does not claim to prove it (D-26); the pull request's reviewer is the safeguard and the documentation says so. (05-24) | closed |
| T-05-54 | Elevation of Privilege | repository configuration that removes or replaces business rules | high | mitigate | The folder is read from the user settings only; hostile-repository test; scope `shared` is written by the host alone. (05-25) | closed |
| T-05-55 | Tampering | a repository registering its own source of exact facts | high | mitigate | Refused with `source_not_allowed` and reported. (05-25) | closed |
| T-05-56 | Information Disclosure | shared rules of a business shown in another repository | low | accept | The person's folder applies to all their repositories by decision; nothing is written into a repository. (05-25) | closed |
| T-05-57 | Elevation of Privilege | an agent running `rules allow` in its shell | high | mitigate | A terminal, a shown preview and a typed id are needed; what remains (an agent that drives a terminal) is listed by the CI check for the reviewer and documented as a limit. (05-26) | closed |
| T-05-58 | Tampering | control sequences in rule texts | medium | mitigate | Repository text is escaped by the CLI's own function before printing. `--json` escapes C1 and format characters too (cfa8534). (05-26) | closed |
| T-05-59 | Elevation of Privilege | going around the edit hook through a shell | high | mitigate | Diff check after commands, a hold at Stop for what it found, immediate escalation for a redirected change; what falls outside a recorded command is named and left to commit and CI. (05-27) | closed |
| T-05-60 | Denial of Service | hashing a very large tree in a hook | medium | mitigate | Deadline; over it the changes are left to commit and CI and nothing is held against the session. (05-27) | closed |
| T-05-61 | Denial of Service | a session that can never end | high | mitigate | One hold, then an escalation that lets it end; asserted for repeated stops and after a reopen. (05-27) | closed |
| T-05-62 | Elevation of Privilege | repository code run by Atlas | high | mitigate | Only in the check of a diff: at commit and in CI, where the project's own hooks and scripts run anyway, and when an agent asks for a check, which the team decided (D-50), there only with the ESLint config files of the last commit (D-51; what that stops and what it does not is T-05-98 in plan 05-31); exact command shape; separate process with a small environment; off switch; documented (D-47). Unreadable user settings keep the linter off (30c6f53). (05-28) | closed |
| T-05-63 | Elevation of Privilege | an edit hook that starts the worker | high | mitigate | The hook path has no linter port in its type; a test with a recording runner asserts no start. (05-28) | closed |
| T-05-64 | Elevation of Privilege | an agent rewriting a rule, an exception or the profile | high | mitigate | Path and type check on old and new text in the hook, the same after commands, the approved version stays in force, and the CI check of plan 05-33 behind it. (05-29) | closed |
| T-05-65 | Spoofing | a draft that claims a person's approval | high | mitigate | `readDraft` refuses it; approval is written only by the person's command. (05-29) | closed |
| T-05-66 | Information Disclosure | command text reaching the host's ledger or logs | medium | mitigate | The adapter drops the command text; only the tool-use id and the working directory go on. (05-30) | closed |
| T-05-67 | Denial of Service | hooks that slow or stop a session | medium | mitigate | Short timeouts, fail-open entries, one hold per Stop sequence. (05-30) | closed |
| T-05-68 | Tampering | removal that deletes a stranger's hook | medium | mitigate | Recognition by loopback URL with the Atlas path only; a test with a stranger's entry. (05-30) | closed |
| T-05-69 | Tampering | a commit text that reads as a git option | high | mitigate | Commits go through `resolveCommit` and only full ids reach other git calls. (05-31) | closed |
| T-05-70 | Information Disclosure | an agent naming any folder as rules folder | medium | mitigate | `rules_dir` only with origin `cli`. (05-31) | closed |
| T-05-71 | Denial of Service | a diff with very many files | low | mitigate | Blob ids are compared first, batches, a file limit that is reported. (05-31) | closed |
| T-05-98 | Elevation of Privilege | an agent that may edit files but not run commands writes code that an `ask check` then runs through ESLint | medium | mitigate | Stopped: an `ask check` starts no linter while an ESLint config file on the way from a checked file to the root is changed, added or removed against `HEAD`, or cannot be compared (D-51, Task 2). Not stopped, and taken as residual risk by the team in D-51: a changed local file or package that the committed config loads; the installed ESLint and its plugins in `node_modules` are of that kind. Also left: a config that changes in the moment between the comparison and the start, kept short by comparing directly before the start. What bounds the rest: the person's setting turns the linter off for every caller, the worker has an exact command shape, its own process, a small environment and a time limit (plans 05-09 and 05-28), and the documentation names the limit. Only an ESLint below a node_modules folder inside the repository is loaded (56e52e1). (05-31) | closed |
| T-05-99 | Denial of Service | an agent that asks for many checks, each with a linter run | medium | mitigate | One linter run at a time per repository, the worker's time limit, and no repeated download. (05-31) | closed |
| T-05-72 | Tampering | log lines that a CI system reads as commands | medium | mitigate | Repository text is escaped, line breaks included, and never starts a line. (05-32) | closed |
| T-05-73 | Repudiation | a check that passes without having checked | high | mitigate | Exit 5 when rules apply and none could be checked, a sentence of its own when no rule applies, a count of unchecked rules in every report, and a first line when nothing is enforced. In the commit hook the same case is exit 0 with a visible warning (D-14), and the CI check behind it still exits 5. A `--rules-dir` that does not exist fails the check (850c906). (05-32) | closed |
| T-05-74 | Elevation of Privilege | a pull request that loosens a rule and uses that at once | high | mitigate | Missing approvals fail; the approved version of the base judges the code meanwhile; every approval is listed first. (05-33) | closed |
| T-05-75 | Spoofing | a typed id in an approval that belongs to somebody else | medium | accept | Not provable by decision (D-26); it is listed for the reviewer and the documentation says so. (05-33) | closed |
| T-05-76 | Denial of Service | a hook command that hangs | medium | mitigate | One bound over reading and asking; exit 0 afterwards. (05-34) | closed |
| T-05-77 | Tampering | a patch hidden in a shell command | medium | mitigate | A heredoc patch is read as a patch; any other form is judged after the command. (05-34) | closed |
| T-05-101 | Tampering | instructions hidden in the text of an unapproved rule | medium | mitigate | A rule without a current approval is listed as advice and marked so; texts from files are fenced like other repository text in an answer. The words of an unapproved rule no longer reach a hook message (f0ece7d). (05-35) | closed |
| T-05-102 | Tampering | a base or a path from an agent that reads as an option or leaves the repository | medium | mitigate | The base goes through `resolveCommit` as in plan 05-31; paths are compared with the listed files and never given to git or opened by themselves. (05-35) | closed |
| T-05-79 | Tampering | replacing somebody's hook | high | mitigate | Exclusive create, detection of managers and configured paths, no change when anything is found. (05-36) | closed |
| T-05-80 | Elevation of Privilege | a path with shell characters in the script | high | mitigate | Both paths are single-quoted with quotes escaped; nothing from the repository is in the script. (05-36) | closed |
| T-05-81 | Denial of Service | a broken or updated Atlas that stops all commits | high | mitigate | A host that cannot start and a lane that cannot run let the commit through with a warning (D-14); the script checks that Node and the entry exist and tells an Atlas that cannot start from one that refuses the words; a crash of the check is a warning (plan 05-32); the line printed for a shared hook file does the same on a machine without Atlas; the words are a kept contract, tested with the literal script and line. What still stops a commit besides a break is a refused command line, and its message names the way out. (05-36) | closed |
| T-05-103 | Repudiation | a hook that checks nothing and says nothing | medium | mitigate | A refused command line is not let through; every commit that was let through unchecked has a warning line. (05-36) | closed |
| T-05-82 | Tampering | damage to other entries in the file | medium | mitigate | Parse, change only Atlas's entries, replace the file safely; unreadable files are left alone. (05-37) | closed |
| T-05-83 | Elevation of Privilege | trusting a hook on the person's behalf | high | mitigate | Atlas never writes a trust record; it prints the step. (05-37) | closed |
| T-05-84 | Information Disclosure | a rule name, path or symbol in Metrics | high | mitigate | Closed lists checked before queueing; a test searches the raw file. (05-38) | closed |
| T-05-85 | Denial of Service | recording that slows a hook | medium | mitigate | Queued after the reply; a failure turns recording off, not the answer. (05-38) | closed |
| T-05-86 | Repudiation | a proposal that reads like a decision | medium | mitigate | `(Proposed)` at the end of every new heading, no word in the added lines that calls the proposal decided, status lines untouched; the verify commands check all three on the diff. (05-39) | closed |
| T-05-87 | Elevation of Privilege | a pull request that runs code with write access | high | mitigate | `pull_request` event, read-only token, no stored credentials, no secrets; the test and lint jobs run the same code already. (05-40) | closed |
| T-05-88 | Tampering | a branch or commit text read as shell | high | mitigate | The base commit goes through an environment variable and is quoted. (05-40) | closed |
| T-05-89 | Repudiation | a page that promises more than the code does | medium | mitigate | Guards, reasons and examples are compared with the code by the verify commands; limits are listed. (05-41) | closed |
| T-05-90 | Information Disclosure | vendor text copied into an example | medium | mitigate | Invented API names only; plan 05-02's content test runs in the full suite. (05-41) | closed |
| T-05-91 | Elevation of Privilege | a path that is softer than the others | high | mitigate | Parity over seven surfaces and ten cases; the one softer case, `ask check` with a changed ESLint config (D-51), is asserted by name and says what it left out. (05-42) | closed |
| T-05-92 | Denial of Service | a test that stops a person's running host | medium | mitigate | Scratch home and state folders, own hook port, and only the host the test started is stopped, by its process id. (05-42) | closed |
| T-05-93 | Elevation of Privilege | an example that gives a pull request write access or runs its text as shell | high | mitigate | Read-only permission, no stored credentials, base commit through an environment variable, pinned actions. The example is held by a test since 391b0a9. (05-43) | closed |
| T-05-94 | Elevation of Privilege | code of the clone running on the machine | medium | mitigate | No install step in the clone, so no lifecycle script runs and no ESLint of the clone is present; the scratch home holds no credentials; its own hooks are not enabled by a clone. (05-44) | closed |
| T-05-95 | Tampering | the flow writing into one of the person's projects | high | mitigate | Only a new temporary folder is used; a local address outside the temporary folder is refused; tested. (05-44) | closed |
| T-05-96 | Elevation of Privilege | an agent approving for a person | high | mitigate | The verify command fails when the task wrote a profile or an exception outside the drafts folder. (05-44) | closed |
| T-05-97 | Denial of Service | a damaged catalog file stopping edits or the host | medium | mitigate | A failed open becomes `catalog_unavailable`, the edit goes ahead, and the next call tries again; tested with a file that is not a database. (05-45) | closed |
| T-05-104 | Denial of Service | a judgement that never ends holding every later call for the same event | medium | mitigate | A shared judgement is kept and waited for at most `SHARED_JUDGEMENT_MS`; tested with an engine that throws and one that never answers. (05-45) | closed |
| T-05-78 | Tampering | instructions hidden in the name or text of an unapproved rule | medium | mitigate | The session context holds counts and fixed sentences only; rule texts are given on `ask` and marked as advice until approved (plan 05-35); names are escaped in the printed status. Fixed words for unapproved rules (f0ece7d). (05-46) | closed |
| T-05-SC | Tampering | npm packages, in 46 plans | low | accept | The plans install no package. | closed |
| T-05-105 | Denial of Service | walk below members in src/sdk/node/parse.ts | medium | mitigate | Every step below a member raises `depth`, and the walk stops at MAX_DEPTH (32) as it does for sections; the cases with 40 and with 5,000 nested members hold it. A key is at most 256 characters long since aaa3702, so nested names cannot fill the memory. (05-47) | closed |
| T-05-106 | Tampering | a heading that places a key in another module | medium | mitigate | A member below a property or a method can only get a key below its holder's key, or, through the fixed table `PARTS`, of that holder's own part module. A heading that does not hold the holder's name gives no row. A class inside a class below a property is kept below its holder since e62c41d. (05-47) | closed |
| T-05-107 | Elevation of Privilege | a hand-written ban avoided by taking a part through its module | high | mitigate | `ApiUse.loaded` keeps the loaded module, and `matched` asks for both (Task 2). Since c44e576 this also holds for a part taken through a name that an earlier statement bound. (05-47) | closed |
| T-05-108 | Denial of Service | copied rows in src/sdk/node/parse.ts | low | mitigate | Each key is copied at most to the fixed names of `MIRRORS` and `GLOBAL_OBJECTS`, one pass each and never from a copy of the same table. The existing bounds on document size, name length and depth hold before it. (05-48) | closed |
| T-05-109 | Tampering | a wrong key that blocks correct code | high | mitigate | Another name comes only from a fixed table keyed by page and heading; a row of the document always wins over a copy; the strict names and `Session` have cases of their own; the comparison over the real documents shows no new false break (Verification). (05-48) | closed |
| T-05-110 | Information Disclosure | text of Node's documentation in the repository | medium | mitigate | The tables hold names only, the tests hold invented members, and `scripts/sdk-content.test.ts` runs in the verify commands. (05-48) | closed |
| T-05-111 | Elevation of Privilege | a file that hides its Node import to turn a block into advice | low | accept | By D-54 only what the file loads counts, and the use is still told as advice. Only globals that browsers have too are affected; Node's modules, Node's own globals and every hand-written rule block as before. (05-49) | closed |
| T-05-112 | Tampering | hand-written rules weakened by the exception for browser globals | high | mitigate | `shared` is set only by the three Node families in `src/rulebook/families/node.ts`; `authored.test.ts` holds a case for a banned global in a file without an import. (05-49) | closed |
| T-05-113 | Repudiation | a use that only advised is later told as a new break | medium | mitigate | Shared uses are counted before and after like all others, in the judge and in the diff check (Tasks 1 and 2). (05-49) | closed |
| T-05-114 | Tampering | a note that sends an agent to an arbitrary name | medium | mitigate | Only a name with a row in the same document, one of the closed table of three built-ins, or the one alias becomes a replacement. The text of the note itself is cited as a fact and never as the approved way. (05-50) | closed |
| T-05-115 | Tampering | an approved way that the project's oldest Node lacks | medium | mitigate | `usable` compares the built-in's first version with the whole range (Task 2). The lines of the range itself decide this since 4db9fcc. (05-50) | closed |
| T-05-116 | Information Disclosure | text of Node's documentation or a person's name in a public page | medium | mitigate | The pages describe Atlas's own behaviour in Atlas's words, decisions are credited to the Open GSD team, and `scripts/sdk-content.test.ts` runs in Task 2. (05-51) | closed |
| T-05-117 | Repudiation | a page that promises a block the code does not give | low | mitigate | Each statement is checked against the source files under `read_first`; alpha-limitations.md names the case that only advises. (05-51) | closed |
| T-05-118 | Denial of Service | names in a question | low | accept | At most MAX_SYMBOLS names are read, each gives at most two keys and one pass over the modules, as before. (05-51) | closed |
| T-05-119 | Tampering | lines that another repository brought into the shared catalog | medium | mitigate | `factsFrom` reads no line below the range and takes levels from its own lines alone; the case `what else the catalog holds changes nothing of what is said on a range` compares the answers (Task 2). (05-52) | closed |
| T-05-120 | Denial of Service | a range that names a very old line | low | accept | At most one document for each released line, one after the other, each under the size and time limits of `src/sdk/node/fetch.ts`. An open range from the same line asks for as many today. (05-52) | closed |
| T-05-121 | Tampering | a level dropped as lifted although it is the page's own | low | mitigate | The level and its words must both be those of one `miscs` entry of the same page. No page of Node 18 to 26 that code can import loses a level of its own (Task 3, step 3). (05-52) | closed |
| T-05-122 | Information Disclosure | the releases that are asked for show the lowest line of the range | low | accept | As the amendment of 2026-12-23 to ADR 3 says of the lines today; no request carries anything else of a project. (05-52) | closed |
| T-05-123 | Elevation of Privilege | a refused API written by a shell command instead | high | mitigate | Task 1: the look after a command and Stop count every finding whose facts were there; the case in guide.test.ts goes through the host. Since ba43c22 the question is asked for each rule and not for its bundle, so a rule file that is damaged and repaired hides no other rule. (05-53) | closed |
| T-05-124 | Tampering | an agent that breaks a rule file to end its open breaks | medium | mitigate | Task 2: a break of a bundle that cannot be read stays as unread and is never called resolved. A mended break of a rule that did load ends since ba43c22, also beside a rule file that cannot be read. (05-53) | closed |
| T-05-125 | Denial of Service | old uses that hold a session after a source of facts comes back | medium | mitigate | Both looks are filtered by the reasons of both, and a bundle that was unread before adds nothing new. (05-53) | closed |
| T-05-126 | Denial of Service | a crafted heading or text that makes a pattern run long | medium | mitigate | Heading and text are cut to `MAX_NAME_LENGTH` and `MAX_TEXT_LENGTH` before a pattern runs, and the case `hostile input gives a result and never throws` covers the page. Both bounds have tests since 54f5ef9. The versions and names of an entry are bounded since 103ef7b. (05-54) | closed |
| T-05-127 | Tampering | a name that is wrongly called removed and then blocks | high | mitigate | Only an End-of-Life entry with a version makes the row, a name with a row of its own keeps it, and every such key is tried on the running Node. (05-54) | closed |
| T-05-128 | Information Disclosure | text of Node's documentation in the public repository | medium | mitigate | The tables hold names and Atlas's reasons, the tests invented texts, and `scripts/sdk-content.test.ts` runs in both tasks. (05-54) | closed |
| T-05-129 | Elevation of Privilege | a refused API reached through a member below it | medium | mitigate | Task 3 judges the nearest known API; the cases cover an expression, a pattern and a guard. (05-55) | closed |
| T-05-130 | Denial of Service | a very long member chain | medium | mitigate | At most six members above a use are kept, and the bound of work for one file stays. Its two cases run in Task 3. The members of a pattern on a global count against the bound of work since bab8416. (05-55) | closed |
| T-05-131 | Denial of Service | correct front-end code refused for `import.meta` | medium | mitigate | D-54: outside a file that loads a Node module a built-in rule only advises. The three members that block everywhere are in no browser (D-56). (05-55) | closed |
| T-05-132 | Denial of Service | a wrong block of an API that Node still has | high | mitigate | Only a row of kind `removed` blocks, a line that documents the API again takes it back, and the comparison of Task 2 tries every such name on the running Node. (05-56) | closed |
| T-05-133 | Denial of Service | a failed download of line 20 that leaves the rules unchecked | medium | mitigate | `covers`, `ready` and `needed` do not know of it; it is built last. The case of Task 1 lets it fail. Since 85fced4 a caller waits only for the lines of its range. (05-56) | closed |
| T-05-134 | Information Disclosure | one more request to nodejs.org | low | accept | It carries no name, path or setting of the project, like the others, and `nodejs-api-data` turns it off. (05-56) | closed |
| T-05-135 | Spoofing | a replacement that the range lacks | medium | mitigate | The replacement passes `usable` over the project's range, whichever line named it. (05-56) | closed |
| T-05-136 | Elevation of Privilege | a route that loses a kind of break again | high | mitigate | Task 1 drives every kind through every route with the real bins and compares it with the edit hook. (05-57) | closed |
| T-05-137 | Information Disclosure | text of Node's documentation or a person's name in a public page | medium | mitigate | The pages describe Atlas's own behaviour in its own words, and `scripts/sdk-content.test.ts` runs in Task 2. (05-57) | closed |
| T-05-138 | Repudiation | a page that promises a block the code does not give | low | mitigate | Each statement is checked against the source files under `read_first`; the limits that stay are listed. (05-57) | closed |
| T-05-139 | Denial of Service | an approved way that is denied when it is followed, so that the third try goes to a person | medium | mitigate | The way is chosen by whether the module is in the range, a case writes the printed way back, and an experimental module is named at the first try. (05-58, c77d81a) | closed |
| T-05-140 | Elevation of Privilege | a type assertion that hides a use | low | mitigate | A value in angle brackets is read like one under `as`. (05-58) | closed |
| T-05-141 | Denial of Service | a second refusal for a reason that was known at the first, which uses up the tries before a person is asked | medium | mitigate | The module that the way loads is named at the first refusal. Every way printed for a documented API was written back over ten ranges, and none met a reason that was not told. (05-59) | closed |
| T-05-142 | Denial of Service | a stable API that is refused because of its module | medium | mitigate | The added finding stands only beside one about availability; the comparison with the base shows no other. (05-59) | closed |
| T-05-143 | Elevation of Privilege | a name that only newer documents describe, or none, and that passes every route | high | mitigate | The name has the level of its module on the range. A check that reads Node's documents by itself lists what stays silent, by cause. (05-60, 655d40f) | closed |
| T-05-144 | Denial of Service | a stable API that is refused by its module | medium | mitigate | A member that a line of the range describes keeps its own level. Every newly refused name is in a module whose whole import was refused before. (05-60, 655d40f) | closed |
| T-05-145 | Elevation of Privilege | an experimental module whose members carry the stable level of another one | medium | mitigate | Members that `node:inspector/promises` shares with `node:inspector` have the level and the date of the section that describes it. (05-61) | closed |
| T-05-146 | Denial of Service | correct TypeScript that is refused because of a type's name | high | mitigate | A name without an entry blocks only where the file uses it as a value. (05-61) | closed |
| T-05-147 | Elevation of Privilege | a value that is written so that it reads as a type | low | accept | The import stays advice, the whole-module form is refused, and names with an entry do not depend on this. (05-61) | closed |
| T-05-148 | Denial of Service | correct code that is refused at every route | high | mitigate | A file that tests for the API, or compares the running version with a high enough number, gets advice (D-59, D-61); the tables of the judge hold the ways it is written. (05-62, 05-63, 05-65) | closed |
| T-05-149 | Elevation of Privilege | a test that says something about the API and protects nothing | low | accept | Such a use is told as advice, as D-03 and D-59 decide. A file without a test blocks. (05-62) | closed |
| T-05-150 | Elevation of Privilege | an experimental member behind a whole import | medium | mitigate | The import passes only when every use is in sight and stable. (05-62) | closed |
| T-05-151 | Denial of Service | more work for each test in a large file | medium | mitigate | The search for what a test reaches is gone, and the large files of the reviews are measured against the state before. (05-62, 05-63) | closed |
| T-05-152 | Elevation of Privilege | a test that protects nothing and lowers a break to advice | medium | accept | Decided as D-59: the use is still told, it covers one API of one file, and experimental and deprecated APIs are not concerned. (05-63) | closed |
| T-05-153 | Elevation of Privilege | a file that is not read because of its many tests | medium | mitigate | A test holds that ordinary large files are read and their missing API blocks. (05-63) | closed |
| T-05-154 | Tampering | a finding that the split of the families loses | medium | mitigate | Whole findings before and after were compared over the tests, the probes, every documented name and the tracked files. (05-64) | closed |
| T-05-155 | Elevation of Privilege | a string and a computed test that together lower a break to advice | low | accept | As D-59: the use is still told, and it covers one API of one file. (05-64) | closed |
| T-05-156 | Elevation of Privilege | a comparison of the version that protects nothing and lowers breaks to advice | medium | accept | Decided as D-61: the use is still told, and only APIs that the compared version has are covered. (05-65) | closed |
| T-05-157 | Elevation of Privilege | a string that equals the name of a member and hides a break | medium | mitigate | A string counts only with the module, or as the one argument of a plain function. (05-65) | closed |
| T-05-158 | Tampering | a decision that changes for one SDK or one surface and not for the others | medium | mitigate | One table runs every branch of the policy over two SDKs, and the Guide, the status and an allow ask the policy. (05-64, 05-65) | closed |
| T-05-159 | Denial of Service | correct code that is refused with a false date | high | mitigate | Every section and every key with two headings was compared over eight releases; only `fs.constants` took a date of another module, and it is put right. (05-66) | closed |
| T-05-160 | Elevation of Privilege | a comparison of something else with a number that could be a version | medium | accept | As D-61: only in files that read the running version or name it, only for APIs that this version has, and the use is still told. (05-66) | closed |
| T-05-161 | Elevation of Privilege | an API that is loaded in a form that Atlas does not read | medium | mitigate | `createRequire`, a promise of `import()`, `.then` and the lists of `Promise` are read; the page names what is left. (05-67) | closed |
| T-05-162 | Elevation of Privilege | an experimental API that passes as advice because a newer line calls it stable | low | accept | As D-62: the use is told with the line since which it is stable, and an API that the newest line calls experimental is never an approved way. (05-67) | closed |
| T-05-163 | Denial of Service | correct code that is refused because more loads are read | medium | mitigate | Two repositories were compared before and after, and a reviewer tried about 380 shapes; types, caught loads and promises that are handed on are held by tests. (05-67) | closed |
| T-05-164 | Elevation of Privilege | a check that many uncommitted files turn off | high | mitigate | A look before a command keeps what it could read, and an unchanged text is judged once; tested with 384 uncommitted files | closed |
| T-05-165 | Repudiation | an old answer that is kept after the rules or the facts changed | medium | mitigate | Each kept answer is tied to the text, the path, the rules, the facts, the range and the day; the review found no stale one | closed |
| T-05-166 | Information Disclosure | text of files in the memory of the host | low | mitigate | Ids, keys and counts are kept, and no text | closed |
| T-05-167 | Denial of Service | git processes that outlive the look | high | mitigate | The look's signal ends them; the review found none alive in any way a look can end | closed |
| T-05-168 | Elevation of Privilege | a change that hides behind a kept hash | high | mitigate | Size, both times, inode and device are compared, a file changed just now is not kept, and neither is one whose change time is a copy, as on FAT; a file that is still open in a memory map is a documented limit | closed |
| T-05-169 | Denial of Service | kept hashes that grow without limit | low | mitigate | 250,000 files at most, and a worktree without commands for an hour is forgotten | closed |

*Status: open · closed · open — below high threshold (non-blocking)*
*Severity: critical > high > medium > low — only open threats at or above workflow.security_block_on count toward threats_open*
*Disposition: mitigate (implementation required) · accept (documented risk) · transfer (third-party)*

---

## Accepted Risks Log

| Risk ID | Threat Ref | Rationale | Accepted By | Date |
|---------|------------|-----------|-------------|------|
| R-05-01 | T-05-13 | The file is the user's own, mode 0700 folder, never sent anywhere; snapshots and the files a session left hold hashes, not content. | the Open GSD team, in the phase plans | 2026-12-23 |
| R-05-02 | T-05-27 | Unproven forms are silent by design (RULE-05); the documentation lists them, and the linter lane and review cover more. | the Open GSD team, in the phase plans | 2026-12-23 |
| R-05-03 | T-05-50 | A type package that marks APIs falsely can make its own repository stricter, or, where it also marks the replacement, turn a block into advice. APIs that Node documents are not affected, and the package is already code that the project chose to install. | the Open GSD team, in the phase plans | 2026-12-23 |
| R-05-04 | T-05-53 | Atlas does not claim to prove it (D-26); the pull request's reviewer is the safeguard and the documentation says so. | the Open GSD team, in the phase plans | 2026-12-23 |
| R-05-05 | T-05-56 | The person's folder applies to all their repositories by decision; nothing is written into a repository. | the Open GSD team, in the phase plans | 2026-12-23 |
| R-05-06 | T-05-75 | Not provable by decision (D-26); it is listed for the reviewer and the documentation says so. | the Open GSD team, in the phase plans | 2026-12-23 |
| R-05-07 | T-05-SC | The plans install no package, so the dependencies are those of the phase before. | the Open GSD team, in the phase plans | 2026-12-23 |
| R-05-08 | T-05-111 | By decision D-54 only what a file loads counts; the use is still told as advice, and hand-written rules block as before. | the Open GSD team, in the phase plans | 2026-12-24 |
| R-05-09 | T-05-118 | A question names at most a fixed number of symbols, and each gives one pass over the modules. | the Open GSD team, in the phase plans | 2026-12-24 |
| R-05-10 | T-05-120 | One document for each released line, one after the other, each under the size and time limits of the download. | the Open GSD team, in the phase plans | 2026-12-24 |
| R-05-11 | T-05-122 | A request shows the lowest Node line of the range and nothing else of a project. | the Open GSD team, in the phase plans | 2026-12-24 |
| R-05-12 | T-05-134 | The request for line 20 carries no name, path or setting of a project, like the others, and `nodejs-api-data` turns it off. | the Open GSD team, in the phase plans | 2026-12-24 |
| R-05-13 | T-05-147 | The import is still told as advice, and only names that Node does not document are concerned. | the Open GSD team, in the phase plans | 2026-12-24 |
| R-05-14 | T-05-149, T-05-152 | A use in a file that tests for the same API is told and not refused, so a forgotten one can pass. | the Open GSD team, as D-59 | 2026-12-24 |
| R-05-15 | T-05-155 | The file must hold the exact name and a computed test, and the use is still told. | the Open GSD team, as D-59 | 2026-12-24 |
| R-05-16 | T-05-156 | A use in a file that compares the version with a high enough number is told and not refused. | the Open GSD team, as D-61 | 2026-12-24 |
| R-05-17 | T-05-160 | Such a use is told and not refused, and numbers above the newest line of Node count for nothing. | the Open GSD team, as D-61 | 2026-12-25 |
| R-05-18 | T-05-162 | Such an API works on the lines of the project and is stable later; the use is told. | the Open GSD team, as D-62 | 2026-12-25 |

*Accepted risks do not resurface in future audit runs.*

---

## Remaining limits

Below the blocking threshold, and known:

- A code file with tens of thousands of nested object patterns keeps a grammar worker busy until its 7 second limit ends it. The file is then reported as not checked, and the host goes on answering.
- The load of rule files has no time limit of its own (T-05-100). The hook's timeout lets the edit go on.
- An ESLint configuration file is compared before the worker starts, so a change between the two is not seen (T-05-19).
- A Codex patch that Atlas could not work out is left to the commit check and CI, since Codex sends no event after it (T-05-33).
- A program that runs as the person can write an approval in the person's name. That is decision D-26 and is documented.

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-23 | 105 | 102 | 3 (T-05-18, T-05-26, T-05-50; below the threshold) | two gsd-security-auditor runs, at 787ee8f |
| 2026-12-23 | 105 | 105 | 0 | orchestrator, after the fixes |
| 2026-12-24 | 123 | 121 | 2 (T-05-106, T-05-107) | gsd-security-auditor over the gap plans, at 1a313a1 |
| 2026-12-24 | 123 | 123 | 0 | orchestrator, after the fixes, at 8ef7be1; T-05-116 to T-05-118 read by the orchestrator |
| 2026-12-24 | 139 | 136 | 3 (T-05-123, T-05-130, T-05-134) | gsd-security-auditor over plans 05-53 to 05-56, at c49403f |
| 2026-12-24 | 139 | 139 | 0 | orchestrator, after the fixes, at c3b17ae; the bypass scripts of the audit run again; T-05-136 to T-05-138 read by the orchestrator |
| 2026-12-24 | 141 | 141 | 0 | orchestrator, at 4f766ee; T-05-139 and T-05-140 read by the orchestrator and tried on real documents |
| 2026-12-24 | 143 | 143 | 0 | orchestrator, at 6edd1c6; T-05-141 and T-05-142 read by the orchestrator, with the counts of the check over the real documents |
| 2026-12-24 | 145 | 145 | 0 | orchestrator, at 0b8837a; T-05-143 and T-05-144 read by the orchestrator and tried on real documents |
| 2026-12-24 | 148 | 148 | 0 | orchestrator, at 013f472; T-05-145 to T-05-147 read by the orchestrator and tried on real documents |
| 2026-12-24 | 159 | 159 | 0 | orchestrator, at df16ecde; T-05-148 to T-05-158 looked at in the three independent reviews of plans 05-62 to 05-65 and after their fixes |
| 2026-12-25 | 161 | 161 | 0 | orchestrator, at a82cd0ef; T-05-159 and T-05-160 by the summary of plan 05-66 and the full suite; the ninth verification tries them on real documents |
| 2026-12-25 | 164 | 164 | 0 | orchestrator, at da85ae93; T-05-161 to T-05-163 by the summary of plan 05-67, an independent review with a second look, and the full suite |
| 2026-12-25 | 170 | 170 | 0 | orchestrator, at 5ced9bbc; T-05-164 to T-05-169 by the summaries of plans 05-68 and 05-69, two independent reviews, and the full suite |

The first audit counted T-05-101 as closed. The code review then showed a way around it, which f0ece7d closes. After the fixes only the open items and the weak points of the audit were looked at again, not the whole register.

The audit of 2026-12-24 also found that nothing bounded the length of a key: a crafted document of 2.5 MB took 882 MB of memory. It is fixed in aaa3702 and noted at T-05-105. Two consequences of decisions stay: while a newer Node line is missing, the availability rule is unchecked for a closed range, and a browser global that is written before the file loads a Node module is blocked by the check against the base commit and not by the edit hook.

The second audit of 2026-12-24 found three more things that no threat named. The versions of a removal had no bound, so a crafted document of 3.1 MB gave a catalog of 1,018 MB: fixed in 103ef7b. A download of line 20 that hangs held `atlas check`: fixed in 85fced4. An import of `default` under a name gave no use: fixed in 7359499. These limits stay after a shell command and at Stop:

- While the whole shared folder is away, its rules judge nothing. A use written then is not told later. The verdict lists the rules as not checked.
- A rule that a command removes and commits, and a shared rule file that is deleted, end the breaks of that rule without a word.
- A use of a rule that was not loaded before the command is not told when the command writes it into a file that was already changed.

---

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in Accepted Risks Log
- [x] `threats_open: 0` confirmed
- [x] `status: verified` set in frontmatter

**Approval:** verified 2026-12-24
