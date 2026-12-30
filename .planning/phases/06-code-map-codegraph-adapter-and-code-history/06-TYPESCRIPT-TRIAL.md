# Trial of TypeScript 6.0.3 and 7.1.2 on gsd-core

This report gives the evidence for one choice: which TypeScript Atlas ships for projects that have no usable compiler of their own (D-25). The owner makes that choice in plan 06-27. The report recommends neither.

## What was run

- Repository: https://github.com/open-gsd/gsd-core at commit `a6553810a5df934d7bf37b6e3c09c73bae7c2f76`, a fresh clone in a temporary folder, hooks off.
- Sides: TypeScript 6.0.3 as Atlas ships it, and TypeScript 7.1.2 copied into the clone as **its own** compiler, with the native program of this platform. Both ran through Atlas's resolver and compiler worker, with the product's limits. No run used 7.1.2 as the bundled compiler: Atlas has no such path yet.
- System: Darwin 27.3.0 (arm64), 128 GB memory, Node v26.15.1.
- Dependencies of the clone: installed with `npm ci --ignore-scripts`. No script of the clone ran, so its build outputs (`gsd-core/bin/lib/*.cjs`, compiled from `src/*.cts`) did not exist.
- Script: `scripts/typescript-trial.ts`. Each side ran three times, in turn, each time with a new worker, one compiler at a time.
- Limits of the product on this system: 25,000 ms for a request, 20,000 ms for a start, 32,768 MB for a worker and its native program (25 % of memory), 2,000 sites in a request.

Two questions were asked of the same clone:

| Name here | Files | Sites asked |
|---|---|---|
| **As Atlas does** | the files the repository's `tsconfig.json` includes (`src/**/*.cts`) | 55,132 |
| **Every file** | the same, plus the 1,955 files no config includes, through one config the trial wrote into the clone (`.atlas-trial/every-file.json`, the settings of the first config and `allowJs`) | 869,307 |

The index holds 2,271 code files, 41,773 symbols and 869,307 reference sites. Atlas sends a compiler only the sites of files a config includes, so the second question is **not** what Atlas does in this repository today. It is there to compare the two compilers on much more code, mostly CommonJS JavaScript.

To run it again:

```
node scripts/typescript-trial.ts --out <folder>
node --max-old-space-size=16384 scripts/typescript-trial.ts --every-file --out <folder>
```

## Time

Milliseconds. "First question" starts the worker and builds the program. The edit appends one line to `src/state.cts`; "question after the edit" is one site of that file. The load is that of the machine before the run (1, 5 and 15 minutes).

**The machine was shared with other test runs, and its load moved between 4.8 and 22.** The runs of one side differ by as much as a factor of ten (7.1.2, whole pass, as Atlas does: 3,010 to 31,918 ms). The direction of most comparisons holds in every pair of runs; **how much** faster or slower one compiler is cannot be read from the numbers of this section. The [repeat on a quiet machine](#repeat-on-a-quiet-machine-2026-12-30) gives amounts for the question as Atlas asks it.

As Atlas does:

| Run | Side | Load before | First question | Whole pass | Relations | Question after the edit | Pass after the edit |
|---|---|---|---|---|---|---|---|
| 1 | 6.0.3 | 7.76, 8.09, 10.03 | 688 | 3314 | 189 | 130 | 4404 |
| 1 | 7.1.2 | 11.44, 8.86, 10.28 | 760 | 27746 | 157 | 62 | 5462 |
| 2 | 6.0.3 | 18.92, 11.25, 11.10 | 1038 | 1244 | 45 | 31 | 1026 |
| 2 | 7.1.2 | 17.65, 11.11, 11.06 | 189 | 31918 | 444 | 100 | 7151 |
| 3 | 6.0.3 | 21.32, 12.98, 11.75 | 1010 | 1328 | 44 | 28 | 1059 |
| 3 | 7.1.2 | 21.45, 13.15, 11.81 | 177 | 3010 | 108 | 46 | 29438 |

Every file:

| Run | Side | Load before | First question | Whole pass | Relations | Question after the edit | Pass after the edit |
|---|---|---|---|---|---|---|---|
| 1 | 6.0.3 | 20.75, 14.86, 12.59 | 3149 | 31634 | 308 | 24 | 30017 |
| 1 | 7.1.2 | 22.16, 16.39, 13.38 | 844 | 66230 | 630 | 41 | 45328 |
| 2 | 6.0.3 | 9.84, 14.35, 13.07 | 752 | 15524 | 283 | 23 | 12391 |
| 2 | 7.1.2 | 6.69, 12.88, 12.59 | 180 | 45320 | 587 | 37 | 41278 |
| 3 | 6.0.3 | 4.76, 10.44, 11.67 | 693 | 15397 | 286 | 21 | 12244 |
| 3 | 7.1.2 | 5.44, 9.75, 11.34 | 241 | 46391 | 592 | 41 | 40401 |

An earlier run of the same day, as Atlas does, with an earlier form of the script whose timed steps also held the trial's own bookkeeping (so these are not comparable with the tables above one for one):

| Run | Side | Load before | First question | Whole pass | Relations | Question after the edit | Pass after the edit |
|---|---|---|---|---|---|---|---|
| 1 | 6.0.3 | 6.72, 7.93, 10.79 | 773 | 1658 | 93 | 58 | 2310 |
| 1 | 7.1.2 | 6.50, 7.87, 10.75 | 511 | 6406 | 138 | 74 | 3996 |
| 2 | 6.0.3 | 9.42, 8.48, 10.92 | 757 | 1968 | 98 | 52 | 1711 |
| 2 | 7.1.2 | 9.42, 8.48, 10.92 | 201 | 3544 | 144 | 61 | 3090 |
| 3 | 6.0.3 | 8.73, 8.37, 10.85 | 1041 | 2835 | 127 | 38 | 2486 |
| 3 | 7.1.2 | 9.15, 8.46, 10.87 | 221 | 4684 | 159 | 69 | 3584 |

Over the nine pairs of runs in these three tables:

| Step | 7.1.2 against 6.0.3 |
|---|---|
| Whole pass | slower in 9 of 9 |
| Pass after the edit | slower in 9 of 9 |
| Relations | slower in 8 of 9 |
| Question after the edit (tens of milliseconds) | slower in 8 of 9 |
| First question | faster in 8 of 9 |

## Repeat on a quiet machine (2026-12-30)

The trial was run again with nothing else running, on the same system, repository and commit, for the question **as Atlas does** only, three runs for each side. The every-file question was not repeated.

| Run | Side | Load before | First question | Whole pass | Relations | Question after the edit | Pass after the edit |
|---|---|---|---|---|---|---|---|
| 1 | 6.0.3 | 10.09, 13.23, 11.38 | 695 | 1068 | 40 | 27 | 927 |
| 1 | 7.1.2 | 9.52, 13.06, 11.33 | 471 | 2765 | 90 | 36 | 2529 |
| 2 | 6.0.3 | 8.84, 12.85, 11.27 | 658 | 1003 | 41 | 28 | 950 |
| 2 | 7.1.2 | 8.21, 12.66, 11.21 | 167 | 2773 | 92 | 34 | 2502 |
| 3 | 6.0.3 | 7.63, 12.46, 11.15 | 681 | 1012 | 38 | 27 | 937 |
| 3 | 7.1.2 | 7.74, 12.41, 11.14 | 163 | 2782 | 93 | 37 | 2519 |

Memory, in MB, read as in [Memory](#memory):

| Run | 6.0.3 `info()` | 6.0.3 sampled | 7.1.2 `info()` | 7.1.2 sampled |
|---|---|---|---|---|
| 1 | 678 | 749 | 682 | 682 |
| 2 | 645 | 715 | 709 | 709 |
| 3 | 647 | 718 | 698 | 698 |

- The runs of one side now agree closely for the whole pass and the pass after the edit. The first question of 7.1.2 took 471 ms in its first run and under 170 ms after that.
- 7.1.2 took about 2.6 to 2.8 times as long as 6.0.3 for a whole pass and for the pass after the edit. It answered the first question sooner, and a question after the edit in 34 to 37 ms against 27 to 28 ms.
- The differences in the answers were the same as in [Differences](#differences), and there was no failure.

## Memory

Peak resident memory of the worker and every process below it, in MB. `info()` is what Atlas itself sees (plan 06-25): for 6.0.3 it is read at the end of each request, for 7.1.2 also once a second while a request runs. "Sampled" is the trial's own reading every 200 ms, the same for both. A peak shorter than the interval can be missed by both.

| Question | Run | 6.0.3 `info()` | 6.0.3 sampled | 7.1.2 `info()` | 7.1.2 sampled |
|---|---|---|---|---|---|
| As Atlas does | 1 | 677 | 753 | 677 | 677 |
| As Atlas does | 2 | 668 | 743 | 690 | 690 |
| As Atlas does | 3 | 664 | 742 | 691 | 691 |
| Every file | 1 | 4153 | 4035 | 4205 | 4165 |
| Every file | 2 | 4318 | 4182 | 4190 | 4150 |
| Every file | 3 | 4333 | 4196 | 4210 | 4170 |
| Earlier run | 1 | 671 | 744 | 696 | 696 |
| Earlier run | 2 | 665 | 738 | 727 | 727 |
| Earlier run | 3 | 655 | 733 | 675 | 675 |

- The two need about the same memory on this repository. 7.1.2 showed a memory reading in every run (`measured`).
- As Atlas does, `info()` for 6.0.3 reads 65 to 80 MB under the sampled peak, because it looks only between requests.
- Both sides reached about 4.2 GB with every file. The budget is 25 % of the machine's memory, so on a 16 GB machine it would be 4,096 MB, under those peaks. That is arithmetic, not a run: no smaller machine was tried.

## Differences

A reference site is compared by the declarations the compiler gives for it (path, line, column, name, kind and extent), a relation by its declaring end, kind and target. An edge is what Atlas would keep: the declaration mapped to a symbol of the index.

| Question | What | Equal | Only 6.0.3 | Only 7.1.2 | Different |
|---|---|---|---|---|---|
| As Atlas does | Reference sites | 26,157 | 0 | 0 | 2 |
| As Atlas does | Relations | 45 | 0 | 0 | 0 |
| As Atlas does | Edges | 25,202 | 1 | 1 | 0 |
| Every file | Reference sites | 175,489 | 172 | 78 | 41,030 |
| Every file | Relations | 62 | 0 | 0 | 0 |
| Every file | Edges | 159,297 | 40,635 | 1 | 0 |

- Sites for which neither compiler gave a declaration inside the repository: 28,973 (as Atlas does) and 652,538 (every file).
- Every site was completed by both sides. No side answered differently in a second or third run, and the appended line changed no answer.
- Relations did not differ. The one known difference, the JSDoc tag `@implements` in a JavaScript file (7.1 reads it as a relation, 6.x does not), does not occur in gsd-core; the script's own test shows it on a fixture.
- **Equal answers were not checked by hand.** Both compilers can be wrong in the same way.

The judgments below are from reading the clone at the lines named. They were made for each kind of difference, not for each of the 41,280 places; the two large kinds were also checked by program against the source.

### As Atlas does: the two sites

| Site | 6.0.3 | 7.1.2 | Which is right |
|---|---|---|---|
| `src/cli-exit.cts:25` `exitCodeRegistryModule` | `src/exit-code-registry.d.cts:30`, the `const` | `src/exit-code-registry.d.cts:42`, the `export =` statement | **6.0.3.** 7.1.2 stops at the export statement, which is no symbol of the index, so the edge is lost. |
| `src/command-routing-hub.cts:405` `onEvent` | `src/command-routing-hub.cts:347`, the member of an inline type | `src/observability/logger.cts:110`, `DispatchLogger.onEvent` | **Both.** The variable is a union of the two types and each compiler names one. Only 7.1.2's is a symbol of the index, so it gains an edge. |

### Every file: kinds of difference

| Sites | What differs | Example | Which is right |
|---|---|---|---|
| 40,682 | A name bound from `module.exports = { name }`: 6.0.3 gives the declaration of `name`, 7.1.2 gives the entry in the export object | `eslint-rules/directive-names-issue.cjs:42` `bareDirectives`: 6.0.3 `eslint-rules/lib/comment-ratchet.cjs:49`, the function; 7.1.2 line 104, the entry | **6.0.3.** The entry is one step short of the declaration. |
| 245 | `const x = require('m').y`: 6.0.3 follows to the export of `m`, 7.1.2 gives the local `const x` | `tests/text-contracts.batch10.test.cjs:3802` `thinking`: 7.1.2 line 3801; 6.0.3 `scripts/static-checks/text-contracts/thinking-model-guidance.cjs:152` | **6.0.3 by Atlas's rule** that import aliases are followed. 7.1.2's answer is the declaration of the name as written. |
| 97 | 6.0.3 also lists each `x.prop = ...` assignment as a declaration of `x` (in one case an unrelated file's `root` as well) | `eslint-rules/spawn-timeout-below-backstop.cjs:477` `rule`; `tests/planning-workspace.test.cjs:917` `root` | **7.1.2.** Both include the right declaration. |
| 1 | Same place, other kind of node | `gsd-core/bin/ensure-runtime-build.cjs:147` `onPoll` | Both. |
| 1 | Same name, other extent | `gsd-core/bin/lib/vendor/tap-parser.cjs:5562` `itemAtPath` | Both. |
| 1 | A call on `stderr` or `stdout`, typed with two `write` members | `scripts/run-static-checks.cjs:121` | Neither is complete: each names one of line 89's two. |
| 1 | A method of a union of objects | `tests/milestone-window-single-owner.test.cjs:1358` `render`: 6.0.3 line 1322, 7.1.2 line 1317 | Neither is complete: each names one. |
| 2 | The two sites of the table above | | as above |
| 168 only 6.0.3 | Members assigned onto `module.exports` or a prototype, and methods reached through an inferred type | `tests/gsd-statusline.test.cjs:1689` `renderStatusline` (`hooks/gsd-statusline.js:1648`); `tests/pi-hook-bridge.test.cjs:92` `onToolCall` (`pi/gsd.cjs:609`); `gsd-core/bin/lib/vendor/re2js.cjs:1258` `length` (line 800) | **6.0.3.** 7.1.2 answers nothing. |
| 4 only 6.0.3 | `process` of `require('process')`: 6.0.3 lists dozens of `process.x = ...` lines of unrelated files | `gsd-core/bin/lib/vendor/tap-parser.cjs:1659` | **7.1.2.** It gives no declaration inside the repository, which is true. |
| 60 only 7.1.2 | `const x = require(...)...` from a module that does not resolve (a build output that was not built, or a package without types): 7.1.2 gives the local `const` | `scripts/export-docs-site-page.cjs:67` `remarkParse` (line 13); `tests/clock-seam.test.cjs:1322` `realClock` (line 1280) | **7.1.2.** 6.0.3 follows the alias to nothing. |
| 18 only 7.1.2 | The same, one export further: the name is re-exported by a helper | `tests/codex-config-agents-part-2.test.cjs:82` `resolveNodeRunner` (`tests/helpers/codex-config-agents-harness.cjs:139`) | **7.1.2**, as far as the source goes. |

### What the large difference means

- It is **20 % of the edges** 6.0.3 keeps in the every-file question: 40,635 of 199,932. 40,586 of them are the export-object entry, 48 are members only 6.0.3 finds, and one is `src/cli-exit.cts:25`.
- It comes from the compiler, not from a difference in Atlas's calls: `src/precise-resolver/typescript/worker.ts` (lines 255 to 269) and `worker-7.ts` (256 to 266) ask for the symbol and follow aliases the same way. A two-file project reproduces it: `function greet() {}` with `module.exports = { greet }`, and `const { greet } = require(...)` in the other file.
- It does **not** show in this repository as Atlas reads it, because its config includes TypeScript files only. It does show where a config includes CommonJS JavaScript (`allowJs`).
- It holds **today** for a project whose own compiler is 7.1 or later (D-28), whatever is bundled. With 7.1.2 bundled it would also hold for the projects the bundled compiler serves.
- Whether Atlas can follow the one missing step itself was not tried. This plan changed no product code.

## Failures

None in any run: no request failed, ran out of time or ran out of memory, and each side answered with its own compiler. That covers one repository on one system. The script's tests show that a starved worker and a compiler with no native program are counted as failures with their reason.

## Size

Installed on this system (bytes of the files, MB of 1,000,000 bytes):

| Package | MB |
|---|---|
| `typescript@6.0.3` | 24.3 |
| `typescript@7.1.2` | 4.3 |
| `@typescript/typescript-darwin-arm64@7.1.2` | 30.2 |

So 7.1.2 takes 34.5 MB here. With 6.0.3 kept beside it (see below), both take 58.8 MB.

Published unpacked size of the other platform packages of 7.1.2, from the npm registry. An installation holds `typescript` (4.3 MB) and the one package of its platform:

| Platform package (`@typescript/typescript-...@7.1.2`) | MB |
|---|---|
| `aix-ppc64` | 35.1 |
| `android-arm64` | 32.0 |
| `darwin-arm64` | 30.2 |
| `darwin-x64` | 31.7 |
| `freebsd-arm64` | 29.0 |
| `freebsd-x64` | 30.6 |
| `linux-arm` | 29.5 |
| `linux-arm64` | 29.2 |
| `linux-loong64` | 30.3 |
| `linux-mips64el` | 33.3 |
| `linux-ppc64` | 30.2 |
| `linux-riscv64` | 28.0 |
| `linux-s390x` | 31.6 |
| `linux-x64` | 30.7 |
| `netbsd-arm64` | 29.0 |
| `netbsd-x64` | 30.5 |
| `openbsd-arm64` | 29.0 |
| `openbsd-x64` | 30.6 |
| `sunos-x64` | 30.5 |
| `win32-arm64` | 29.2 |
| `win32-x64` | 31.1 |

## Linting

What each package accepts, according to its own `package.json` as installed:

| Package | Peer dependency | Range | Optional | 6.0.3 | 7.1.2 |
|---|---|---|---|---|---|
| `typescript-eslint@8.77.0` | `typescript` | `>=4.8.4 <6.1.0` | no | accepted | not accepted |
| `@typescript-eslint/parser@8.77.0` | `typescript` | `>=4.8.4 <6.1.0` | no | accepted | not accepted |
| `@typescript-eslint/typescript-estree@8.77.0` | `typescript` | `>=4.8.4 <6.1.0` | no | accepted | not accepted |
| `@typescript-eslint/typescript-estree@8.77.0` | `@typescript/native` | `npm:typescript@>=7.1.0-dev.20261009.1 \|\| >=7.1.0-beta <7.1.0-dev` | yes | | |
| `@typescript-eslint/typescript-estree@8.77.0` | `tsrs` | `>=7.1.0-beta.tsrs2` | yes | | |

- The `typescript` peer of all three stays below 6.1.0. The optional `@typescript/native` peer names 7.1 builds under another package name; the trial did not try it.
- Atlas's ESLint worker (`src/rulebook/linter/worker.ts`) loads the **project's** ESLint and parser. A project that lints with `typescript-eslint` therefore keeps a TypeScript that `typescript-eslint` accepts, whatever Atlas bundles.

## What these numbers do not cover

- **Linux and Windows.** The trial ran on Darwin arm64 only. It has no time, memory or difference numbers for another system. The tests of plans 06-23 to 06-25 run on Linux when the pull request of this block is open. The reading of native memory on Linux was tested only against an injected `/proc`, and on Windows it was not measured.
- One repository. Its TypeScript is `.cts` only, in one config. No project with project references, several configs, `.tsx` or ESM was compared.
- 7.1.2 as the **bundled** compiler: it ran only as the clone's own.
- A quiet machine for the every-file question (see Time). The question as Atlas asks it was repeated on one.

## What each choice changes

The bundled compiler serves a project without a TypeScript of its own, a project on 7.0.x, one on a major other than 6 or 7, and one whose own compiler cannot be loaded or started (D-28). A project on 6.x, or on 7.1 or later, is answered by its own compiler with either choice.

| | Keep 6.0.3 | Bundle 7.1.2 |
|---|---|---|
| Answers in TypeScript files | as now | the same as 6.0.3 at all but 2 of 26,159 answered sites here |
| Answers in CommonJS JavaScript that a config includes | as now | names taken from `module.exports = { ... }` lead to the export entry, and their edges are lost (20 % of edges in the every-file question) |
| `@implements` in JavaScript | not read as a relation | read as a relation |
| Projects on 7.0.x | read by another major than they build with, with the `compiler_fallback` message | read by the same major |
| Time | as now | faster to the first answer, slower over a whole pass; on a quiet machine, 163 to 471 ms against 658 to 695 ms for the first question and 2,765 to 2,782 ms against 1,003 to 1,068 ms for the whole pass |
| Memory | as now | about the same here; a native process whose memory is read once a second, so a short peak can be missed |
| Installation | `typescript` 24.3 MB | 34.5 MB here for 7.1.2 and its native program, a different package for each platform, **and** 6.0.3 still needed (58.8 MB) |
| Why 6.0.3 cannot just be removed | | `src/sdk/typescript/deprecated.ts` (line 104) uses the JavaScript API of `typescript`, which 7.1.2's main export does not have (it exports `version` and `versionMajorMinor`); `typescript-eslint` and Atlas's own lint and type check need it too |
| Work to apply it | an amendment to ADR 5 and the reference page | also the dependency move, both version constants, and a bundled 7.x path through the worker, which this trial did not run |
| Changing later | | needs a release, and stored compiler answers of the other version are no longer read |

## Open question for the owner

Which TypeScript does Atlas ship for projects that have no usable compiler of their own: **6.0.3**, as now, or **7.1.2**?

Three facts bear on it and were not known before this trial:

1. 7.1.2 loses edges in CommonJS JavaScript, and projects with their own 7.1 get that today.
2. Bundling 7.1.2 adds to the installation; it does not replace 6.0.3.
3. The time numbers of the shared machine show a direction, not an amount. The repeat on a quiet machine gives the amounts for the question as Atlas asks it.
