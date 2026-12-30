# ADR: One CommandRunner for every child process

- **Status:** Proposed (was Accepted until 2026-12-19; see the amendment at the end)
- **Issue:** [#4](https://github.com/open-gsd/gsd-atlas/issues/4)
- **Ratified:** 2026-10-15
- **DESIGN.md:** A9, A44, A54
- **Refines:** [3-trust-boundaries](3-trust-boundaries.md) decision 2, [5-language-modules](5-language-modules.md) decision 5

> Ratification note: ratified together on 2026-10-18 with every other record in this folder (see docs/adr/README.md).

## Context
The trust rules (who may run a command) were stated in three documents but enforced nowhere in particular. With providers for Apple, Node, C, Java and others plus SCIP indexers, each provider would re-implement the permission check, and a bug in one would let a cloned repo run code. The TypeScript adapter also loads the project's own `typescript` package in-process, which is repo-influenced code (a tsconfig `plugins` entry can load more).

## Decision
1. **One module, the CommandRunner,** is the only code that starts a child process. Nothing else imports `child_process`; a lint rule enforces it.
2. **Providers hand it a `CommandSpec`:** executable, argument template and an optional built-in id. They never see policy.
3. **The runner alone decides:**
   - A spec that exactly matches a first-party built-in runs by default and can be turned off.
   - Any other command runs only if user-level config (`~/.config/gsd-atlas/`) allows that command for that repo.
   - Repo-committed config and repo or npm language modules can never grant permission (A44).
   - Argument arrays only, never a shell.
4. **Two adapters:** the real runner, and a recording fake that tests use to assert what was or wasn't started. The "hostile repo runs nothing" acceptance test uses the fake.
5. **The TypeScript adapter** is a named built-in. It loads the project's `typescript` in a worker with no network, ignores tsconfig `plugins`, and loads only from the repo's installed `node_modules`. It is on by default; turning it off disables precise TypeScript resolution but not the grammar tier. The residual risk (a compromised installed `typescript`) is accepted and documented, since the user has already executed that package's install.
6. **Denials are reported,** not silent: a denied spec yields a diagnostic naming the command and the config key that would allow it.

## Consequences
- The security rule has one place to review and test.
- Providers shrink to "detect, declare commands, parse output".
- The built-in allowlist is an interface: adding a built-in is a reviewed change to the runner's table.
- In-process code loading (the TypeScript adapter) must pass through the same module, which means the runner covers workers as well as processes.

## Alternatives considered
- **Each provider checks permission itself:** duplicated logic, and one forgotten check is a vulnerability.
- **Provider asks the runner, then runs itself:** policy is shared but execution isn't, so a provider can skip the check.
- **Permission the TypeScript adapter like any command:** safest, but turns off the headline TypeScript feature for every new user.

## Amendment 2026-10-15: git runs repo-controlled code

Sources: 01-RESEARCH.md Pitfall 3 and Open Question 5; PITFALLS B6; verified on git 2.54.0.

git is a first-party built-in (decision 3), yet some git commands execute commands named in the repo's own `.git/config`. Verified: `git hash-object --stdin-paths` ran a `filter.<name>.clean` command, `git ls-files -o` ran `core.fsmonitor`, and `git status` ran clean filters even with `core.fsmonitor=false`. The built-in git `CommandSpec` therefore carries these rules, and the runner applies them to every git start:

- It prepends `-c core.fsmonitor=false`, `-c core.hooksPath=<null device>` and `-c core.quotepath=off`, and sets `GIT_OPTIONAL_LOCKS=0` and `GIT_TERMINAL_PROMPT=0`.
- Every `filter` driver found by `git config --name-only --get-regexp '^filter\.'` (a read that executes nothing) is neutralised by name: `clean`, `smudge` and `process` are emptied and `required` is set false. There is no allowlist, not even for a driver named `lfs`, because repo config can give any command that name. LFS pointer files are skipped anyway (language-modules decision 7).
- The built-in git entry allows only `ls-files`, `hash-object`, `cat-file`, `rev-parse`, `rev-list`, `config` (read form) and `check-attr`. `status`, which runs clean filters, is never started.
- Each neutralised filter and each refused git subcommand is reported as a diagnostic, as decision 6 requires.

The hostile-repo test of Phase 1 (plan 01-13) proves it against a poisoned `.git/config`.

## Amendment 2026-10-16: Source Tree git subcommands

Sources: FND-12; 02-CONTEXT.md D-02 and D-03; 02-RESEARCH.md Pattern 3.

Phase 2's Source Tree needs two more git reads than the allowlist in the amendment above. The built-in git allowlist gains `ls-tree` and `worktree`. `worktree` is allowed with the single shape `worktree list --porcelain -z`, which lists the repo's worktrees and runs nothing from repo config. `ls-tree` reads a commit's tree. Both carry the same pinned `-c` overrides and environment as every other git spec, and the runner neutralises filter drivers before them as before. No other `worktree` subcommand (`add`, `remove`, `prune`, `move`) is allowed, and `status` stays refused. The recording-fake decide tests cover both new shapes: each is allowed in its exact form, and `worktree list` without `--porcelain -z` or any other `worktree` verb is denied with a diagnostic.

## Amendment 2026-10-17: Git option allowlist

Sources: FND-12; 02-REVIEW WR-07, WR-11 and IN-05; plans 02-33 and 02-38; the 2026-10-17 addendum of 02-CONSTANTS.md (`runner.defaultTimeoutMs`, approved that day).

The review showed that the git gate denied a list of write options, so a bundled spelling such as `hash-object -wt blob --stdin` passed and wrote an object, and an abbreviated driver option could pass too. This amendment records the gate that replaced the list. The decisions above and the two earlier amendments stand unedited.

1. **An allowlist of exact option tokens per subcommand.** After the subcommand is known, every argument that starts with `-` must be one of the exact tokens allowed for that subcommand; positional arguments pass, and `--` is in no set. A bundled, abbreviated or late-placed option no longer passes, and a subcommand with no entry is denied. `config` and `worktree` keep their fixed-shape checks. The sets are written by value in the gate, which imports nothing from the git spec builder:

   | Subcommand | Allowed option tokens |
   |------------|-----------------------|
   | `ls-files` | `-z`, `-s`, `--others`, `--exclude-standard` |
   | `ls-tree` | `-r`, `-z`, `--full-tree`, `--name-only` |
   | `hash-object` | `--stdin-paths` |
   | `cat-file` | `-e`, `--batch`, `--batch-check` |
   | `rev-parse` | `--verify`, `--quiet`, `--git-common-dir` |
   | `rev-list` | `--max-parents=0` |
   | `check-attr` | `-z`, `--stdin`, `-a` |

   A new option is a reviewed change to this table, as decision 3 already says of the built-in list.
2. **`cat-file --batch-check` is an allowed shape.** The Source Tree asks for object sizes first and reads only the blobs it keeps, so a large blob is never buffered and then discarded. `cat-file --batch` and `-e` stay allowed; the allowed subcommand list of the amendment of 2026-10-15 is otherwise unchanged and `status` stays refused.
3. **A default timeout.** `run()` applies a 60 s limit (the approved `runner.defaultTimeoutMs`, equal to `git.timeoutMs`) to a spec that sets no usable `timeoutMs`; a value that is not a positive finite number counts as none. An explicit `timeoutMs` always wins and `stream()` never gets the default, because a long-lived child has no deadline by design. A real runner built with an invalid default throws `RangeError`. Callers that legitimately run longer set their own limit.
4. **A wider environment denylist.** The inherited environment passed to a child still loses names that look like secrets, and now also the names containing `PASSWD`, `ACCESS_KEY` (which covers the AWS key id) or `PRIVATE_KEY`, names ending in `_AUTH`, and the exact names `SSH_AUTH_SOCK` and `DATABASE_URL`. `GIT_AUTHOR_*`, `GIT_COMMITTER_*`, `GIT_CONFIG_GLOBAL`, `XDG_CONFIG_HOME` and names that only contain `AUTH` (for example `AUTHORITY_NAME`) are kept. The overlay a spec supplies still wins.
5. **Deferred.** Replacing the denylist with an allowlist of inherited names is not done in Phase 2. An allowlist is the right shape once the first non-git provider is added; the deferral is recorded in the header of the runner's environment module, with its home in ROADMAP Phase 4, success criterion 8.

## Amendment 2026-10-17: One pathspec-free ls-files listing for the ignore check

Sources: .planning/debug/windows-freshness.md (option 1); plan 02-46; the plan-check finding that `git ls-files --pathspec-from-file` does not exist (verified on git 2.54.0: `error: unknown option`).

The Indexer decides whether a watcher path is ignored before it hashes it. It used a whole-tree snapshot for that, which started four git processes (two listings, the filter enumeration and a hash of every file), so a new file cost seven sequential git starts and a hosted Windows runner pays tens of milliseconds for each. This amendment records the one gate change that replaces it. The decisions above and the earlier amendments stand unedited, and the table of the amendment of 2026-10-17 above stays as the record of what was allowed then.

1. **`ls-files` gains exactly one exact token, `--cached`.** The ignore check runs `ls-files -z --cached --others --exclude-standard`, built by `gitSpec` with no extra option, no pathspec and nothing on stdin. The set for `ls-files` becomes `-z`, `-s`, `--others`, `--exclude-standard` and `--cached`; no other row of the table changes. The long form is used on purpose: a `-c` after the subcommand would read like the global `-c key=value` override, so the short forms `-c` and `-o` and every bundled spelling (`-co`) stay denied.
2. **Source Tree filters the listing in process.** It splits the output on NUL and keeps the requested names by exact string equality, so no name that a watcher or a repository supplied ever reaches git: a name can never be read as an option, a pattern or a magic pathspec. Which entries the listing names is established against real git, not assumed: a tracked path (including a gitlink, as its own path), an untracked path that is not ignored, and an untracked nested repository as a `dir/` entry; nothing inside a gitlink directory or a nested repository is listed.
3. **Why the pathspec forms were rejected.** `ls-files` has no `--pathspec-from-file`, so the stdin form the first design of this change used cannot run (git exits 129). The only pathspec form left is `ls-files -- <paths>` on the command line. It would put watcher-supplied names on argv, would need `--` and the global `--literal-pathspecs` added to the gate (the exact-token rule would otherwise deny a name such as `-weird.ts`), and would need a cap on the batch because a Windows command line is about 32 KB, and a size-shaped cap needs a human-approved value in 02-CONSTANTS.md that this change does not invent. The pathspec-free listing needs none of that. The gate still denies `--`, `--pathspec-from-file`, `--pathspec-file-nul` and the global `--literal-pathspecs`, `--glob-pathspecs`, `--noglob-pathspecs` and `--icase-pathspecs`, and `gitSpec` is unchanged.
4. **Cost.** The listing is O(tree) once per batch of new files and hashes nothing; it is bounded by the existing `BIG_OUTPUT_BYTES` and `git.timeoutMs`, so no constant is added. About 10 to 20 ms of git time on 3,949 entries on one macOS machine; hosted Windows is not measured, and the opt-in spawn trace of plan 02-46 is how it will be.
5. **The allowlist is now tested against the installed git.** The first design of this change assumed an option git does not have, and the gate's own tests could not see it, because they only check that the gate accepts a spec. The cases in `git-allowlist.test.ts` now run the exact listing spec, and every `ls-files` shape Source Tree sends (`-z -s`, `-z --others --exclude-standard` and the new one), through the production runner against the installed git in a temporary repository, on every operating system of the CI matrix. An allowlist token that git does not know fails there (git answers exit 129) instead of in production.

## Amendment 2026-10-18: Compiler worker built-in and exact-argv approvals

Sources: 03-CONTEXT.md D-13, D-15 and D-21; 03-RESEARCH.md Patterns 1 and 8, Seam Gaps G5 and G10, Pitfall 1; 03-DECISIONS.md OQ2 (the gate line `Gate OQ2 (D-21 deviation): Approved`).

Decision 5 names the TypeScript adapter as a built-in that loads the project's `typescript` in a worker. Phase 3 builds that worker and also lets a user approve one exact command. Neither changes who decides: the runner alone, and never from repository data. The decisions above and the earlier amendments stand unedited.

1. **A second built-in, `typescript-resolver` (refines decision 5).** The compiler worker is a long-lived child, started through the runner like every other process. Unlike the git built-in, which is recognised by the shape of its arguments, it is accepted only through an injected table of exact shapes that the composition root builds. The table is an input of `decide` and of the real and recording runners, never module state, and a runner built without it behaves exactly as before. The table is the reviewed change that decision 3 already requires of any new built-in, and it holds this one entry.
2. **The exact shape.** The spec must claim the built-in id `typescript-resolver`. Its executable must equal, as the exact string the composition root passed, the running Node binary. Its arguments are exactly two: a heap flag `--max-old-space-size=` followed by one to six digits, and then the known worker file path chosen by the composition root. Its environment may contain only the keys the shape lists, with values that match the shape's patterns; a spec that sets `NODE_OPTIONS`, `LD_PRELOAD`, `DYLD_INSERT_LIBRARIES`, `PATH` or any other key is denied. Every deviation is a denial with nothing started and a diagnostic, as decision 6 requires. The location of the project's own `typescript` travels in the first stdin message and never in the argument list, so repository data cannot reach the shape.
3. **The memory watch lives in the worker (OQ2; a deliberate deviation from D-21).** D-21 said "parent RSS watch". The approved design is a sampler thread inside the worker that ends the process when its resident memory passes the budget, with `--max-old-space-size` as the V8 backstop. The user approved this deviation in plan 03-01, recorded in 03-DECISIONS.md. Its consequence for the runner is that no per-operating-system built-in (`ps`, `/proc`, `tasklist`) is added, so the table of point 1 stays at one entry. A watch kept in the parent would be a further amendment.
4. **Stdin as an async stream.** `stream()` accepts an async iterable as stdin, feeds it chunk by chunk with backpressure and closes the child's stdin only when the iterable ends. A duplex line protocol (requests in, responses out) therefore needs no change to the runner, and `kill()` ends the worker. The worker exits when its stdin ends, so a dead host leaves no orphan.
5. **A per-spec stdout cap.** The runner counts every byte a child writes to stdout over the child's whole life against one cap and kills the child past it. That suits a command that finishes and would kill a worker that answers for hours. A spec may therefore set its own stdout cap; a spec that sets none keeps the default, and a stream with no deadline still gets no default timeout (amendment of 2026-10-17).
6. **Exact-argv approvals (D-15).** An allow entry in user-level config may carry a `sha256` over the canonical form of the command: the JSON text of an object with the keys executable, args and cwd, in that order, where args is the exact string array and cwd is the POSIX path relative to the repository root (`.` for the root). When an entry carries a `sha256`, `decide` allows a spec only if the hash it computes for the spec being started equals it, so an approval cannot be replayed after the command, its arguments or its directory changed. Arguments that differ only in how a shell would join them hash differently, and a command whose cwd is outside the repository has no valid hash. An entry without a `sha256` keeps its earlier meaning (the repository, the executable and an optional argument prefix), so old config files keep working; a malformed `sha256` makes the whole config file ignored under the existing one-warning rule rather than half applied. Approval is tied to the repository's canonical path, so a symlinked alias does not match.
7. **Nothing here reads repository data.** The shape table, the hashes and the entries all come from the composition root or from user-level config. Repo-committed config and repo or npm modules still cannot grant permission (decision 3).

## Amendment 2026-10-21: Allowlist additions for index exclusions

Sources: quick task 261021-re7 (D-04); `src/command-runner/decide.ts` and `src/command-runner/git-allowlist.test.ts`; [3-trust-boundaries](3-trust-boundaries.md) and [5-language-modules](5-language-modules.md), amendments of the same date. The owner approved this amendment on 2026-10-21, together with those two.

The index now leaves out built-in tooling and build-output paths and the files a repository's `.atlasignore` names, and git does the evaluating. The gate therefore gains the options git needs for it and nothing else. The decisions above and the earlier amendments stand unedited; the table of the amendment of 2026-10-17 stays as the record of what was allowed then and is read together with this section.

1. **Three tokens are added to `ls-files`, by exact value.** `--exclude`, `--ignored` and `--exclude-per-directory=.atlasignore`. The set for `ls-files` becomes `-z`, `-s`, `--others`, `--exclude-standard`, `--cached`, `--exclude`, `--ignored` and `--exclude-per-directory=.atlasignore`; no other row of the table changes. The neighbouring spellings stay denied: `-x`, `-X`, `-i`, `--exclude=<pattern>` as one token, `--exclude-from`, `--exclude-per-directory` as two tokens, with another value, with a path, with another case or with a trailing space, and every abbreviation.
2. **A value rule for `--exclude`.** The token after `--exclude` must exist, must not be empty and must not start with a dash. Without the rule, `--exclude --others` would pass the exact-token check (both tokens are allowed) while git read the second as the pattern. Source Tree sends only the patterns of its built-in list, repeated as `--exclude <pattern>` pairs (about 800 bytes in all, far below any command-line limit); nothing from a repository or a watcher ever becomes an argument. `--exclude` and the other two tokens are in no other subcommand's set.
3. **Why each is needed.** `--exclude <pattern>` carries the built-in defaults as constants: it prunes untracked directories without walking them (verified on git 2.54.0 with an unreadable directory that produced no warning) and ranks above every ignore file, so a negation in `.gitignore` or `.atlasignore` cannot undo it. `--cached --ignored` with the same patterns is the only way to list the tracked paths a pattern matches, so that they can be dropped, and it starts no walk of the work tree. `--exclude-per-directory=.atlasignore` makes git itself evaluate the repository's `.atlasignore` files for tracked and untracked paths. It replaces `--exclude-standard` rather than adding to it (the later of the two wins, in both orders), so Source Tree runs the listings that apply `.gitignore` and the ones that apply `.atlasignore` apart and intersects them in process. It sends the flag only after every listed `.atlasignore` passed the vetting described in the trust-boundaries amendment of the same date.
4. **The shapes Source Tree sends, all without a pathspec and with nothing on stdin.** A snapshot: `-z -s`; `-z --others --exclude-standard` with all defaults; `-z --cached --ignored` with the tracked defaults; `-z --others --exclude-standard` alone (only to count what the defaults removed). The ignore check: `-z --cached --others --exclude-standard` with all defaults, and the same tracked-defaults listing. With a usable `.atlasignore`, two more listings per call: `-z --others` (or `-z --cached --others`) and `-z --cached --ignored`, each with `--exclude-per-directory=.atlasignore` and the defaults, and without `--exclude-standard`.
5. **Tested against the installed git, as the amendment of 2026-10-17 requires.** `git-allowlist.test.ts` runs every shape above through the production runner in a temporary repository, on every operating system of the CI matrix; an option git does not know fails there with exit 129. The cost is recorded in `261021-re7-MEASUREMENTS.md`: the tracked-defaults listing costs about half a second on a 68,000-path tree and 19 ms on a 4,000-path one, and the time does not depend on how many directory patterns it carries.

## Amendment 2026-12-19: status is Proposed

Atlas is alpha. The Open GSD team said on 2026-12-18 that its ADRs and PRD "are not set yet" and that marking them Accepted "is incorrect and overzealous". This record's status is therefore Proposed: it is an open proposal under review, and its earlier ratification is kept here only as history.

## Amendment 2026-12-21: linters as check runners

The Rulebook's full lane ([32](32-rulebook-and-rule-lifecycle.md)) runs linters (SwiftLint, swift-format, typescript-eslint) as check runners, and the Code Map's Swift refiner starts sourcekit-lsp ([34](34-code-map-routing.md)). Both go through this module, under the same rules: a built-in with a fixed command line runs by default and can be turned off; any other command needs user-level approval per repository and per command.

Nothing else in this record changes. It stays one of the kept modules in [30-atlas-module-map](30-atlas-module-map.md).

Sources: [PRD](../PRD.md); [30-atlas-module-map](30-atlas-module-map.md); the Open GSD team's answers of 2026-12-21.

## Amendment 2026-12-22: the resident host launcher (Proposed)

Status of this amendment: Proposed, as the whole record is. Sources: research Open Question 5 of Phase 4 and the Open GSD team's answer to it (D-03: one narrow launcher for the host now; the general `start(spec)` waits); [16-host-process-model](16-host-process-model.md) decision 1; plan 04-22.

One host per user serves every client, so it must outlive the client that starts it. `run` and `stream` hold pipes to their child and end with their caller. The Open GSD team chose one exact-shape built-in that launches the resident host (`gsd-atlas-host serve`) detached. The decisions above and the earlier amendments stand unedited.

1. **One exact shape, `gsd-atlas-host`.** The executable is the running Node binary and the arguments are exactly two: the absolute path of the host entry file and `serve`. No flag, no further argument and no environment key. `hostLauncherShape` builds it.
2. **One function starts it.** `launchDetached` starts the child in its own process group with no stdio pipes, releases it so the caller can exit, and returns its pid. It applies no timeout and captures no output. It checks the value it is given against its own copy of the shape, built for the running Node binary. Anything else is refused with the runner's usual `command_denied` diagnostic (decision 6) and nothing starts. Nothing but this function starts a detached process.
3. **What the caller still chooses.** The runner requires an absolute entry path but cannot tell the host entry file from another script. The composition root chooses the file, as it chooses the compiler worker's path, and repository data must never reach it.
4. **Environment and directory.** The host inherits the environment as scrubbed for any child, less `NODE_OPTIONS`, `NODE_PATH`, `LD_*` and `DYLD_*`, because one client's loader settings must not reach a process every client shares. It keeps `PATH` and the XDG directories, so the host and its clients agree on where files are. Its working directory is the entry file's directory, so it holds no client's repository open.
5. **Not a general long-lived start.** `start(spec)` for upstream children stays with FOUND-05. The launcher is not part of the `CommandRunner` interface, so the recording fake does not record it; its tests pass a stand-in for `spawn` instead.
6. **Open point.** Decision 3 says a built-in can be turned off. This amendment adds no switch for the launcher.

## Amendment 2026-12-23: the ESLint worker, two git reads and the staged index file (Proposed)

Phase 5 built the first linter check runner and three additions to the git reads. This section says what the code does.

1. **`eslint-worker` is a built-in shape.** It is Atlas's own worker script, run by the running Node with the script's path as its only argument. Its environment is the minimal base set (home, temporary-folder and locale variables) and `GSD_ATLAS_WORKER=1`, with no `PATH` and no `NODE_OPTIONS`. Rules and file texts go on its standard input. A run that takes longer than the runner's limit for it is stopped.
2. **Loading an ESLint configuration runs code of the repository.** The configuration, its plugins and parser, and ESLint itself are the code the repository holds or has installed. The worker is a child process and not a sandbox: that code runs with the user's access to files and the network.
3. **It is on by default.** As a built-in with a fixed command line, it needs no grant (amendment of 2026-12-21). It starts only when a rule that needs a linter applies to a changed code file, and then at commit, in `gsd-atlas check` (in CI or run by a person), and in a check asked for through `ask`, which an agent may do. It never runs in an edit hook, in the check after a shell command or at Stop.
4. **One user setting turns it off for all of these.** With `typescript-eslint` in `providers.disabled` of the user configuration, no process starts and the linter's rules are unchecked (`linter_disabled`). No repository file holds this setting. A user configuration that does not read is ignored as a whole, so it turns nothing off: the linter stays on, and Atlas says that the file was ignored.
5. **What Atlas uses of the repository.** It needs ESLint 9 or later with a flat configuration. Every configuration file is located before any of them is loaded. When one is outside the repository, directly or through a link, none is loaded and the linter's rules are unchecked (`linter_config_error`). A required rule that the configuration leaves off is turned on for Atlas's own run only. `eslint-disable` comments are not obeyed, no file is changed, and ESLint's messages are not passed on.
6. **A check asked through `ask` has one more condition.** Atlas runs the linter for it only while the repository's ESLint configuration files are those of the last commit. It compares `eslint.config.{js,mjs,cjs,ts,mts,cts}` in every folder from each linted file up to the repository root, in the commit, the index and the working tree, byte for byte apart from line endings. When one is changed, added or removed, is a link or is over the size limit, or when the comparison cannot be made (no commit yet, a git error), the linter's rules are unchecked (`linter_config_not_committed`) and the commit hook and CI judge them. `gsd-atlas check` and the commit hook are not held to this condition.
   - What it stops: an agent that may edit files but may not run commands changing the configuration and then asking Atlas to run it.
   - What it does not stop: a changed local file or package that the configuration loads, the installed ESLint among them, is not compared. That is the risk that remains. A user who does not want it turns the linter off (point 4).
7. **Two git reads.** `merge-base` takes two full commit ids and no option, for a check against a base. `rev-parse --git-path hooks` finds the folder of the pre-commit hook. It is the one git command that Atlas builds without its `core.hooksPath` override, since with the override git would answer with it. It carries the `core.fsmonitor` and `core.quotepath` settings and runs no hook. Both are additions to the table of the amendment of 2026-10-17.
8. **`GIT_INDEX_FILE`.** A check of staged files reads the index that git names to a commit hook, with the `ls-files -s -z --cached` listing that was allowed before. Atlas sets `GIT_INDEX_FILE` itself, and only to an existing regular file whose real path is inside this worktree's own git directory, not under `worktrees/` or `modules/`. An inherited `GIT_INDEX_FILE` is dropped with the other variables that redirect git.

Sources: [PRD](../PRD.md); the Open GSD team's phase 5 decisions D-47, D-48, D-50 and D-51 in `05-CONTEXT.md`; `src/command-runner/`, `src/rulebook/linter/`, `src/host/linter.ts`, `src/host/linter-config.ts`, `src/source-tree/real.ts`.

## Amendment 2026-12-23: an unreadable user configuration keeps the linter off (Proposed)

This changes the last sentence of point 4 of the amendment above on the ESLint worker. A user configuration file that is there and can not be read, or is not valid, may have turned the linter off. While it is so, no linter process starts and the linter's rules are unchecked (`linter_disabled`), and Atlas says that the file was ignored. A missing file keeps the default.

Sources: the Open GSD team's ruling at the phase 5 review; `src/host/host.ts`, `src/host/config.ts`.

## Amendment 2026-12-25: `git var -l` (Proposed)

The check around a shell command now keeps file hashes in the host's memory, so that an unchanged file is not read again (plan 05-69). Git turns a file into a hash by its configuration as much as by the file: line endings, attribute files and settings that name them. A kept hash may be used only while all of that is the same.

1. **One more read shape.** `var -l`, in exactly this form, with the same overrides and pinned environment as every other git spec. No other `var` form is allowed.
2. **Why this one.** `config` is allowed with `--name-only` only, so it can not tell a setting that changed its value. Reading the configuration files directly would have to follow `include` and `includeIf` as git does, and would not find the system file of every installation. `var -l` prints the whole configuration as git reads it, and where the attribute files outside the worktree are.
3. **What it runs.** Nothing. It prints and writes nothing to the repository. With its output piped, as the runner always has it, git starts no pager.
4. **What Atlas does with the output.** It is hashed together with the stamps of those attribute files, and dropped. It is not logged, stored or sent. The configuration can hold credentials.

Sources: plan 05-69; `src/command-runner/decide.ts`, `src/source-tree/real.ts`, `src/source-tree/kept-hashes.ts`.

## Amendment 2026-12-29: a process list for the memory of a native program (Proposed)

Status of this amendment: Proposed, as the whole record is. Sources: plan 06-25; [5-language-modules](5-language-modules.md), amendment of the same date.

With TypeScript 7.1 or newer, the compiler worker's program is checked by a native program that the compiler package starts, and nearly all of the memory is there. The worker's own watch (amendment of 2026-10-18, point 3) sees the worker alone. That point says that a watch kept in the parent would be a further amendment. This is that amendment. The decisions above and the earlier amendments stand unedited.

1. **One more built-in shape, `process-list`, on macOS only.** The executable is `/bin/ps` by its absolute path, and the arguments are exactly three: `-A`, `-o` and `pid=,ppid=,rss=`. No environment key is allowed. It is exact because every part of it is a literal: nothing that a repository, a configuration or a message of a worker says can reach it, and another program, column, argument, order or variable is denied with nothing started. The composition root puts it into the table on macOS and on no other system.
2. **What Atlas does with the list.** It names every process of the machine by process id, parent id and resident size, with no name, argument or user. The host takes the compiler worker and every process below it by parent id, keeps two sums (the worker, and what is below it) and drops the rest.
3. **Linux starts nothing.** The host reads the parent id and the resident size from `/proc/<pid>/status`.
4. **Windows is not measured.** No process list is in the table there, and Atlas says that the memory of the native program is not measured. The same holds on any system where the list or `/proc` cannot be read.
5. **The host watches, and only for a worker with a native program.** It reads once a second while a question runs, never two reads at once, and once when the question ends. When the two sums are over the worker's budget, the host ends the worker through the handle the runner gave it, as it does for a protocol violation.
6. **The native program is not started by the runner.** The TypeScript 7 package starts it itself, inside the worker, from the platform package installed beside it. It inherits the worker's minimal environment. Its end follows from the end of the worker: the worker closes the compiler interface when it ends in the normal way, and when the worker is killed, the program's standard input closes.
7. **No process is ended by its number.** A process id from a worker's message or from the list is used to add up sizes and for nothing else. The runner ends what it started, through its own handle.

Sources: [PRD](../PRD.md); plan 06-25; `src/command-runner/builtins.ts`, `src/precise-resolver/typescript/native-memory.ts`, `src/precise-resolver/typescript/client.ts`.

## Amendment 2026-12-29: history questions (Proposed)

Status of this amendment: Proposed, as the whole record is. Sources: HIST-04; plan 06-36; checked on git 2.54.0.

Atlas is to answer from git which commits changed a file or a line range, and to read one walk over past commits. This amendment adds what the gate allows for that, before anything uses it. The decisions above and the earlier amendments stand unedited.

1. **Three exact forms of `log`.** Each starts with the common arguments, in this order: `--no-ext-diff`, `--no-textconv`, `--no-show-signature`, `--encoding=UTF-8`, and `--format=` with one of two texts that the gate holds by value (`LOG_FORMATS`). Neither text names a person. Then:

   | Form | Arguments after the common ones |
   |------|---------------------------------|
   | one file | `-n <count> --root --follow <commit> -- <path>` |
   | a line range | `-n <count> --no-patch -M -L<start>,<end>:<path> <commit>` |
   | the walk | `--no-merges --no-renames --root --raw -z --no-abbrev <commit>`, with `-n <count>` before these or without it |

   Two of the required arguments keep a setting of the repository from changing an answer. `-M` makes a line range follow a rename though `diff.renames=false`. `--root` keeps a first commit in the answer of the walk and of the history of one file though `log.showRoot=false`; a line range shows a first commit without it.

   A commit is a full id of 40 or 64 hexadecimal characters. A count is one to six digits. A line number starts at 1 and has at most nine digits, and the start is not after the end. A path is not empty and holds no NUL byte. Every other argument list is denied: one with an argument missing, doubled, moved or added, with the name of a branch or a tag, or with two paths.
2. **Why a form and not an entry in the table of options.** The table of the amendment of 2026-10-17 lets every argument pass that does not start with a dash, and it requires none. `log` is safe only when all of its flags are there, and the name of a branch would pass the table.
3. **What each flag stops.** A repository names programs in its settings, and `log` can start them.
   - `--no-ext-diff` stops `diff.external` and `diff.<driver>.command`.
   - `--no-textconv` stops `diff.<driver>.textconv`, which `log` uses for a patch without being asked.
   - `--no-show-signature` is a third flag, beside the two that HIST-04 names, because those two do not stop this: with `log.showSignature` set, `log` starts `gpg.program` for a signed commit.

   The other ways are closed by what the gate already required of every git command: the `core.fsmonitor` and `core.hooksPath` settings, and `GIT_NO_LAZY_FETCH` and `GIT_ALLOW_PROTOCOL` against a transport in a partial clone. No form asks for a patch, so the merge driver that `log.diffMerges=remerge` reaches is not started. git starts no pager on a pipe and reads no alias that has the name of one of its own commands.
4. **Paths are taken by their letters.** Every form requires `GIT_LITERAL_PATHSPECS=1`. Without it, git reads a path as a pattern: `src/[id].ts` also matches `src/i.ts`, and a path that starts with `:(` is an instruction.
5. **`diff-tree` stays refused,** as `diff`, `show` and `shortlog` do. The raw entries of the walk, with `ls-tree`, give what this phase needs. So the rule of HIST-04 on `diff-tree` holds: no form of it can leave out a flag.
6. **Limits of the gate.** It checks the shape of an id, not the object behind it: in a SHA-1 repository git reads 64 hexadecimal characters as a name, as it does for `merge-base`. One setting of the repository is known to still change an answer: a very small `diff.renameLimit` can end the history of a file or of a line range at a commit that renamed and edited the file, because git then has more files to compare than the limit lets it. No program runs, and the answer names no commit of another file. The last commit of such an answer is the rename itself, which the line range form names even where that commit did not change the lines. The gate does not let a command set this key, so an answer must not claim to be more complete than what git gave.

Sources: [PRD](../PRD.md); plan 06-36; `src/command-runner/decide.ts`, `src/command-runner/hostile-repo.test.ts`.
