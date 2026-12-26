# Is Atlas ready to run beside gsd-core development on this workstation?

## Answer

**No-go for `init`** (stages S1 and S2), by the rules below. **The command line alone (S0) can be used**, as the setup sequence describes.

- H5 fails in S1 with one built worktree. When four edit hooks are in flight together, every one of them runs into its 2 s timeout. No setting avoids that. The edits go ahead, but each waits 2 s and is not checked. Several agents editing at once is the normal way of working on gsd-core.
- One worktree folder deleted without git while no host runs stops live indexing for the whole repository, and the answers do not say so. No check was written for this case. It weighs as much as H5 here, because worktrees come and go all day.
- H7 and H8 fail in S2 as well: writes in a nested worktree cost 36 to 40% of a core, and each further worktree costs 16 to 22 MB of store.
- Nothing was harmed: no call denied or held a session without a profile (H3, H4), and the repository stayed clean (H1).
- The use so far is modest. What Atlas names is right (U1), but its lists of callers leave out most calls in gsd-core's own source without a mark.

**S3, a confirmed profile: not yet.** H9 passes, with no wrong block. But S3 needs the hooks of S1, one session was held for a break that another session wrote (one try), and in 400 replayed commits the rules would have changed nothing.

**S4, the commit hook: not yet.** Without a confirmed profile it checks nothing. With the relative `core.hooksPath=.git/hooks`, `git-hook install` reports "Installed" but no linked worktree runs the hook.

What would change the answer: fix the four-edits timeout and the deleted worktree, then repeat H5 and the trial of short-lived worktrees. Finding the missing callers, or at least marking that some are missing, is the next most useful step.

## Verdict rules, fixed before measuring

Copy this section into the FINDINGS before the first measurement and do not change it afterwards. If a rule turns out to be badly chosen, say so in the answer and still report the result by the rule.

The stages, narrowest first:

| Stage | What is turned on |
| --- | --- |
| S0 | The command line only: installed, `build` in one worktree, no `init` |
| S1 | `init`: MCP server and hooks for every project of the user, no confirmed profile |
| S2 | S1 with many built worktrees, among them the main checkout that holds other worktrees below `.claude/worktrees/` |
| S3 | A confirmed profile, so Atlas may block |
| S4 | The commit hook |

Harm checks. A check that could not be measured counts as failed, and the FINDINGS say so.

| Check | It passes when |
| --- | --- |
| H1 repository | After all trials without a profile, `git status --porcelain --untracked-files=all` is empty in every trial worktree, HEAD and the index are unchanged, and `.git` has gained nothing but `gsd-atlas/`. |
| H2 settings | After `init` every foreign hook and key is deep-equal and in its old order. A second `init` changes nothing. After `init --remove` the file is the original byte for byte. An install and an uninstall of gsd-core's own hooks in the same file leaves Atlas's entries alone, and the other way round. |
| H3 fails open | With the host absent, starting, busy, hung, killed or run by another version, no hook call denies or blocks anything, no command hook exits other than 0, and none lasts longer than the `timeout` of its entry. |
| H4 quiet | Without a confirmed profile no call denies or holds a session. The text added for one edit, one shell command and one session start is reported in characters. |
| H5 waiting | At the same load, the median and the worst Atlas call before an edit and around a shell command are below the median and the worst of 20 `node -e 0` started at once. That stands for the command hooks a shell command starts here already, and Claude Code runs matching hooks in parallel. Once the host is warm, no call runs into its timeout. |
| H6 worktrees come and go | At least 30 watched worktrees are removed with `git worktree remove` while the host runs, some of them together. Every removal succeeds, the host never dies, `maintain check` stays `ok` and the remaining worktrees answer. |
| H7 processor | With all trial worktrees built and nothing going on, the host and its children use less than 2% of one core. While files change in a nested, ignored worktree they use less than 25% of one core, and it falls back afterwards. |
| H8 memory and disk | Host, compiler workers and MCP servers together, carried on in a straight line to 37 worktrees and 10 sessions, stay below 8 GB, also right after a restart of the host. The store grows by less than 5 MB for each further worktree and shrinks again after many edits. |
| H9 wrong blocks | No finding of the replay that would block is judged wrong. |

Use checks:

| Check | It passes when |
| --- | --- |
| U1 answers | In the eight questions of Task 3 every definition is right, nothing wrong is marked `EXTRACTED`, and each missed place is either marked in the answer (`more`, `degraded`, `INFERRED`) or belongs to a class that can be named in one sentence. |
| U2 rules | The planted breaks of Task 3 are found, and the FINDINGS say what the rules would have changed in the replayed commits. "Nothing" is an honest answer. |
| U3 before a change | `ask how` tells an agent something about a gsd-core symbol that a plain search does not, in at least two of three tries. |

The answer:

- **Go:** H1 to H8 pass in S0, S1 and S2, and U1 passes.
- **Go with conditions:** each check that failed is avoided by a step of the setup sequence, and exactly that narrower setup was tried here and passed. Each condition names its check.
- **No-go:** a harm check fails in S0 or in S1 with one built worktree and no setup step avoids it, or `init --remove` is no way back, or nothing of use is left in the stages that do no harm.

S3 and S4 get answers of their own beside this one. H9 decides about S3. The lines of 2%, 25%, 5 MB and 8 GB are chosen for this trial, because many other programs share this machine. They are not goals of the product.

The fault with the deleted worktree was found outside these checks. H6 removes worktrees only while the host runs, so it passes.

## The trial

Published `@opengsd/gsd-atlas` 0.1.0-alpha.1 on Node 26.15.1, on a Mac with 18 cores and 128 GB, against a public clone of gsd-core at `f1a446b1f` (2,247 indexed files). Three separate trial homes. A sandbox refused writes to the real home and reads of the real projects. No real agent session ran: hooks were posted as Claude Code would post them. The 1-minute load was mostly 20 to 60; memory pressure was normal throughout. Raw results are below `TRIAL/results`, a temporary folder, so every number the answer rests on stands here.

## Results

| Check | Result | Stage | Basis | Evidence |
| --- | --- | --- | --- | --- |
| H1 repository | pass | S1 | measured, one clone without linked worktrees | Tree, HEAD, index and config identical after build, init, session and removal; `.git` gained only `gsd-atlas/` |
| H2 settings | fail | S1 | measured | Foreign hooks and keys kept, second `init` changes nothing. `init --remove` rewrites unusually formatted files (8,446 to 8,580 bytes) and leaves `{}` where no file was. Files in plain `JSON.stringify` form came back with identical content, mode 600 instead of 644 |
| H3 fails open | pass | S1, S2 | measured; Claude Code's reaction inferred from its documentation | Nothing denied or blocked with the host absent, starting, busy, stopped, killed or of another version. A hung host costs 2 s per edit and 2 + 5 s per shell command |
| H4 quiet | pass | S1 | measured | 67 calls, none denied or held. 242 characters for each code edit, 0 for a shell command, 219 for a session start |
| H5 waiting | fail | S1, S2 | measured | One session: median 46 to 49 ms, worst 144 ms, against 135 and 225 ms. Eight sessions at once: 240 of 320 edit calls timed out. Three files and one worktree are enough: 3 at once answer, 4 at once all time out |
| H6 worktrees come and go | pass | S2 | measured | 38 removals while the host ran, same process throughout, `maintain check` ok |
| H7 processor | fail | S2 | measured | Quiet: 0.1% of a core. Five new files a second in an unbuilt nested worktree: 36.0 and 40.5% (limit 25%), 0% afterwards |
| H8 memory and disk | fail | S2 | measured to 12 worktrees, 37 inferred | Store: 16 to 22 MB for a worktree that differs by one line (limit 5 MB). Memory: about 3 GB at 37 worktrees and 10 sessions (limit 8 GB) |
| H9 wrong blocks | pass | S3 | measured | 400 commits: 0 blocks, 0 advice; 28 of them had a file no rule could read. Whole tree: 2 blocks, 5 advice, all right |
| U1 answers | pass | S1 | measured | Every definition right, nothing wrong marked `EXTRACTED`. The missed calls belong to a class that can be named, but no answer marks them |
| U2 rules | pass | S3 | measured | 3 of 3 planted breaks found, guarded uses silent. In the replayed commits the rules would have changed nothing |
| U3 before a change | pass | S1 | measured, thin | 3 of 3 symbols got the compiled path and the enclosing functions of callers. At most 10 callers; no decision or history |

H5, seen from everyday use: sessions that edited at random pauses of 1 to 5 s met 1 timeout in 232 calls. The trouble comes with edits at the same moment.

U1 passes by the rule, but the rule was too mild: a class that can be named is still missing from the answer an agent reads.

## Findings judged by hand

| Finding | Kind | Judged |
| --- | --- | --- |
| `node:sqlite` in `src/opencode-version.cts` and in one test | block | right (release candidate in Node 24), but both uses have a fallback, so each would need a person's exception |
| `atob`, `btoa`, `process.nextTick` in a generated vendored file | advice | right (legacy) |
| `process.nextTick` in one test, `assert.equal` in another | advice | right (legacy) |
| planted `util.isArray`, `node:sqlite`, `fs.mkdtempDisposableSync` | block | right |

Wrong: none. Cannot tell: none.

## Answers checked

The truth was taken with the TypeScript parser and `git grep` before Atlas was asked.

| Asked | Calls found | Calls missed |
| --- | --- | --- |
| `capCodeUnits` | 19 | 2 |
| `isManagedHookCommand` | 15 | 9 |
| `planLegacyCleanup` | 0 | 23 |
| `withPlanningLock` | 4 | 31, among them all 17 in `src/` |

By the way the calling file gets the name, over seven symbols: ES import 90 of 90, `require("literal")` 59 of 59, `require(path.join(...))` 20 of 87, `const { name } = moduleVariable` 0 of 41. gsd-core's source mostly uses the last form: 1,323 names in 146 files.

Right as well: the ADR 457 citations in code comments (187 of 187), different answers for two worktrees with different edits, and nothing from nested worktrees or ignored folders.

## Setup sequence

S0 only. Stop there until the two faults named in the answer are fixed.

1. Look at what earlier Atlas runs left: `~/.config/gsd-atlas/config.json` (empty) and `~/.cache/gsd-atlas/host-0/`. They can stay.
2. `npm install -g @opengsd/gsd-atlas@alpha`. Go back with `npm uninstall -g @opengsd/gsd-atlas`. The trial used the published package from a folder of its own, not a global install.
3. Run `gsd-atlas build` in **one** worktree that git will remove properly. Avoid the main checkout: with it built, writes in worktrees below it cost up to 40% of a core, while one nested worktree alone cost 0.8% (H7) and the store does not grow (H8). The price: the other worktrees answer `not_indexed`.
4. Ask with `gsd-atlas find`, `refs` and `ask how`. **Confirm every list of callers with a text search.**
5. Before a host starts, remove dead worktree entries with `git worktree prune`. If a name that exists gives 0 results, end the host, prune, and ask again.
6. A command leaves a host running that ends by itself after 30 idle minutes (documented, not waited for). To end it sooner, `kill` the pid in its `host.json`.

Do not run `init`, confirm a profile, install the commit hook, or add `.claude/` to an `.atlasignore` (that raised the cost of nested writes to 76% of a core).

When Atlas itself is developed at the same time: two versions take the host away from each other at every call. Give the development build a home of its own, as this trial did.

Signs to stop: 0 results for a name that exists, a host that keeps using more than a quarter of a core, or a store that keeps growing with only one worktree built.

## Way back

From S0: end the host, delete `~/.cache/gsd-atlas/`, `~/.cache/catalog/`, `~/.config/gsd-atlas/`, `~/.local/state/gsd-atlas/` and `.git/gsd-atlas/` in each built repository (82 MB for gsd-core), then uninstall.

From S1, should it be used later, in this order: `gsd-atlas init --remove`, close the agent sessions (an open one starts the host again), end the host, delete the folders above and the `*.gsd-atlas-backup` files, and uninstall last. Uninstalling first leaves hooks that point at a missing program. The backups are never renewed, so copying one back loses later changes.

## Gaps of Atlas

The last column says whether `.planning/todos/pending` already holds it.

| Gap | Evidence | Listed |
| --- | --- | --- |
| Four edit hooks at once wait for each other. Each holds one of the Governor's 4 slots while the freshness pass it waits for needs one too (cause read from the code) | 4 at once: all time out; with a 30 s limit all answer after 2.02 s | no |
| A built worktree deleted without git while no host runs stops all live indexing; answers carry no `degraded` and `status` says ready. `beginIndexing` keeps worktrees whose folder is gone, and the error reaches no answer (cause read from the code) | repeated in a three-file repository; prune and a new host repair it | no |
| Calls through a name taken from a module variable, or from a `require` with a computed path, are missing without a mark | 0 of 41 and 20 of 87 | no |
| The file list of a worktree removed while no host ran is never dropped | still there after restarts and `maintain all --full` | no |
| Compiler answers are stored again for every distinct tree and stay after removal | 16 to 22 MB for one line | no |
| Events in an ignored nested worktree list the whole tree again and again | 594 `git ls-files` in a minute | yes |
| `.atlasignore` with `.claude/` makes that worse | 76% of a core | no |
| Stale worktrees are watched and reconciled like used ones | seen after a restart | no |
| A Stop can hold a session for a break that another one wrote | one try | no |
| `impact` lists files that import the defining file without using the symbol | 104 of 105 files, 16 pages | no |
| Nine valid gsd-core files do not parse, and `check` does not name them | 28 of 400 commits | in part |
| No command stops the host; an open session starts it again after `init --remove` | seen | no |
| `init` connects every project at once, with no choice of one project or of the MCP server alone, and does not mention open sessions | help text | no |
| `init --remove` rewrites unusual formatting, leaves `{}`, changes the mode, rounds integers above 2^53 and can lose empty hook lists | H2 | no |
| Files stay in several places and in every built repository after `init --remove` | seen | no |
| gsd-core's uninstall deletes Atlas's two skill folders, because they start with `gsd-` | twice each | no |
| `git-hook install` with the relative `core.hooksPath=.git/hooks` says "Installed" although linked worktrees run no hook | twice | no |
| The same 242 characters are added at every code edit without a profile | 20 of 20 edits | no |
| A new worktree is not indexed by itself, and the message calls the repository unindexed | seen | no |
| Two versions take the host from each other; the older one answers 404 to newer hook routes | seen | no |
| `status` keeps thousands of failed paths of removed worktrees; a build whose worktree is removed ends with `internal_error` | seen | no |

## Not measured

- A real Claude Code or Codex session: how late hooks look, and whether open sessions take over new hooks. One throwaway session with a home of its own would show it.
- The MCP server registered by hand, without any hook. It would have no edit hook to wait for, and concurrent searches did not meet the fault, but nobody tried that setup from start to end.
- 37 built worktrees at once; those numbers are carried on from 12.
- Global install and uninstall, the 30-minute idle end, Codex hooks, Linux.
- Hooks around shell commands with a confirmed profile in an indexed worktree.
