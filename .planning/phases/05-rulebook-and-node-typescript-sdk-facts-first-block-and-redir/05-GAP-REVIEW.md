---
phase: 05-rulebook-and-node-typescript-sdk-facts-first-block-and-redir
reviewed: 2026-12-24T00:00:00Z
depth: deep
files_reviewed: 23
files_reviewed_list:
  - src/fact-store/catalog/types.ts
  - src/host/diff-check.ts
  - src/host/facts.ts
  - src/host/rulebook.ts
  - src/rulebook/authored.ts
  - src/rulebook/families/index.ts
  - src/rulebook/families/node.ts
  - src/rulebook/families/wording.ts
  - src/rulebook/index.ts
  - src/rulebook/judge.ts
  - src/rulebook/node-range.ts
  - src/rulebook/uses/analyse.ts
  - src/rulebook/uses/key.ts
  - src/sdk/build.ts
  - src/sdk/index.ts
  - src/sdk/node/owners.ts
  - src/sdk/node/parse.ts
  - src/sdk/node/replacement.ts
  - src/sdk/node/stability.ts
  - src/host/facts.test.ts
  - src/host/diff-check.test.ts
  - scripts/verdict-parity.test.ts
  - scripts/first-block-e2e.test.ts
findings:
  critical: 1
  warning: 3
  info: 1
  total: 5
  necessity: 0
status: resolved
---

# Phase 5: gap closure 05-47 to 05-50 and 05-52, code review

**Range:** `96e73e7..1a313a1` over `src`, `scripts`, `eslint.config.js`
**Status:** all findings fixed, see the end

## Summary

Verdicts were run on the real documents for Node 18, 20 to 26, and compared with the parser and families of
`96e73e7`. No availability false block was found for names this Node 26.15.1 really
has with `engines >=26.15.1`, and no crash, prototype-key or edit-hook/`check` disagreement was found. The defects
are about the new one-key folding of module parts, and about what a closed range can no longer see.

Not done: `npm test`, lint and typecheck (not allowed or not needed for a read-only review). The other test diffs
in the range were not read in full.

## Narrative Findings (AI reviewer)

## Critical Issues

### CR-01: A hand-written ban on a module no longer catches a new use of one of its parts through a bound name

**Evidence:** ran (new and old source)
**File:** `src/rulebook/authored.ts:57-62` and `:95-97`; `src/rulebook/uses/key.ts:19-23`; `src/rulebook/uses/analyse.ts:442`

**Issue:** `util.types.x`, `path.posix.x`, `path.win32.x` and `assert.strict.x` now have the keys
`node:util/types#x`, `node:path/posix#x` and so on. `covers('util', 'node:util/types#isDate')` is false. `loaded`
is set only for an inline load (`require('util').types.x`), not for a bound name. So with a `banned_symbol` rule on
`util`, `path` or `assert`, and a file that already has `const path = require('path')` (or the import), adding
`path.posix.join('a')`, `util.types.isDate(1)` or `assert.strict.ok(1)` gives no break. The load statement is
already there, so it is advice (D-02). At `96e73e7` all three were breaks.

The same hole existed before for `fs.promises.x` with a ban on `fs`; this range extends it to four more parts.

**Fix:** Let a whole-module name cover the parts that are reached as its members:

```ts
// covers(): the parts that code reaches through their module
const PART_OF = /^(node:(?:util|path|assert|fs|dns|readline|stream|timers))\/(?:types|posix|win32|strict|promises)(?=#|$)/;
return [plainKey(key), foldKey(key), plainKey(key).replace(PART_OF, '$1')].some(...);
```

Keep the list to real `module.part` properties (not `stream/web`). Add a test with a pre-existing import and an
added part member.

## Warnings

### WR-01: A whole-module import of `node:zlib/iter` or `node:stream/iter` can pass although the module is experimental or absent

**Evidence:** ran
**File:** `src/sdk/node/parse.ts:253-258` and `:512-516`; `src/host/rulebook.ts:265-270`; `src/sdk/node/owners.ts:37-40`

**Issue:** Two related silent passes.

1. `zlib/iter` is made by the new `SECTION_MODULES` entry. Its members are under an experimental section, so
   `nameModule` adds no level (`context.held !== null`), and the derived module row has no level and no `added`.
   `import * as z from 'node:zlib/iter'` and `import 'node:zlib/iter'` give nothing, even with `>=26`, while
   `import { compressGzip } from 'node:zlib/iter'` is denied as experimental. On `22.x`, where the module does not
   exist, the whole-module import also passes.
2. `stream/iter`'s page has a level but no `added`. With `engines: 22.x` or `20.x`, the level now comes from the
   range's own lines only (05-52), and no line of the range has the page. `import * as s from 'node:stream/iter'`
   gives nothing and nothing is unchecked. At `96e73e7` it was denied as experimental. The module does not exist in
   those lines.

**Fix:** At parse time, give a module row with no `added` the earliest `added` of its members, and give a
`SECTION_MODULES` module its section's level. Then availability blocks in (1) and (2). Add a test that imports only
the module.

### WR-02: With a closed range, whether a deprecated API is denied depends on which newer lines the catalog holds

**Evidence:** ran (with line 20 alone and with all lines)
**File:** `src/rulebook/families/node.ts:73`; `src/host/rulebook.ts:235`

**Issue:** `usable()` requires `linesReady(facts)`, and since 05-52 `needed` is every line from the lowest of the
range to the newest. With `engines: 20.x`, `require('crypto').createCipher('a','b')` is a break ("Use
node:crypto#createCipheriv instead") when lines 20 to 26 are held, and only advice when line 20 alone is held. The
deprecated rule is not listed as unchecked (`unchecked: () => null`), so the weaker answer looks decided. This
breaks the aim of 05-52 (same verdict whatever is held), and is a regression for a closed range offline or after a
newer line's download failed: line 20 alone was enough before. A built-in replacement (`Array.isArray`) is not
affected.

**Fix:** Whether the replacement is in every version of the range can be decided from the range's own lines when
each of them documents it. Use that instead of `linesReady` in `usable()` (for example, a separate "reached lines
ready" flag on the port). Or, if it cannot be decided, report the rule as `sdk_facts_missing`. Add the case to the
"machines with other Node lines" test in `src/host/facts.test.ts`.

### WR-03: A person's exception for a module no longer covers the members of its parts

**Evidence:** ran `covers()` for both keys; the end-to-end effect on a built-in rule was read, not run
**File:** `src/rulebook/authored.ts:57-62`; `src/rulebook/precedence.ts:86-90`

**Issue:** An approved exception such as `{rule: atlas/api-availability, api: path}` covered
`node:path#posix.matchesGlob`. The finding's key is now `node:path/posix#matchesGlob`, which `path` does not cover.
The same is true for `util` and `node:util/types#…`, and for `assert` and `node:assert/strict#…`. A use that a
person allowed is denied again after the upgrade. Exceptions that name the member itself still match, since
`foldKey` folds both.

**Fix:** The same change to `covers()` as CR-01.

## Info

### IN-01: A break from the TypeScript marks about a browser global is not marked `shared`

**Evidence:** read only; no real TypeScript mark that triggers it was looked for
**File:** `src/rulebook/families/typescript.ts:113-118`; `src/rulebook/judge.ts:298`

**Issue:** `TYPESCRIPT_FAMILY.decide` returns no `shared` for `global#…` or `lib#…` keys. A marked browser global
with a usable replacement would be denied in a file that loads no Node module, against D-54.

**Fix:** Move `sharedOf` to a shared place, let it take `lib#` names too, and spread it into this decision. Or
record that D-54 is about Node's facts only.

## Note, outside the reviewed scope (read only)

`useOf()` in `src/host/guide.ts:444` asks about a global with the code `name();`, which loads no Node module. Under
D-54 the answer for a browser-shared global is now the advice form. Check this with the work going on in that file.

---

_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Disposition 2026-12-24

| Finding | Disposition | Commit |
|---|---|---|
| CR-01, WR-03 | fixed: a use says which module its part was taken through, for a load and for a bound name | c44e576 |
| WR-01 | fixed: an experimental module is judged by itself | 6a227d9 |
| WR-02 | fixed: a replacement is judged by the lines of the range | 4db9fcc |
| IN-01 | fixed: a mark on a browser global follows D-54 | 00b819d |
| Note on `ask how` | no change: the answer for a browser global says when it only advises | none |

---

# Gap closure 05-53 to 05-56, code review

Reviewed on 2026-12-24 at c49403f, 28 files of `src/`: 1 critical finding, 4 warnings and 6 notes. The findings U1 to U6 are those of the security audit of the same state. Each was shown by a run before it was fixed.

| Finding | What happened | Disposition | Commit |
|---|---|---|---|
| CR-1 | A missing API blocked although the code gives a default for it, takes it below a `?.`, or only writes it | fixed: such a use is advice (D-03) | bd5bd50, bf7858a |
| U1 | A rule file that was damaged and repaired hid a new break of another rule of its bundle | fixed: each rule is asked, not its bundle | ba43c22 |
| WR-1 | A mended break stayed open while any other rule file could not be read | fixed | ba43c22 |
| WR-2, U5 | A caller waited for the older line | fixed: it waits for the lines of its range | 85fced4 |
| WR-3 | Eight faults that no test noticed | fixed: each now fails a test | ba43c22, 103ef7b, 54f5ef9 |
| WR-4, IN-1 | A moved use was told as new when facts arrived, and a new use in a clean file was not told when a rule became readable | fixed | ba43c22 |
| U2 | A pattern of thousands of names on a global took 12.5 s and 867 MB | fixed: it counts against the bound of work | bab8416 |
| U3 | The versions of a removal had no bound | fixed | 103ef7b |
| U4 | Removing a rule ends its open break without a word | left, older than these plans; listed in 05-SECURITY.md | none |
| U6 | `import { default as u }`, a template literal as index and a destructuring assignment gave no use | fixed | 7359499 |
| IN-2 | A file that assigns `Buffer` its own value was judged as using Node's | fixed for Node's own globals; a hand-written rule still sees it | 35ff214, 6841c96 |
| IN-3 | A member many levels below a known API is silent | left: the first eight members are read | none |
| IN-4 | Whether the bare name of an internal module such as `_stream_wrap` is Node's depends on the Node that runs Atlas | left | none |
| IN-5 | `fs.F_OK` and `process.assert` get the general way although the note names a module | left | none |
| IN-6 | A catalog written by an earlier build of this branch lacks the new rows | left: nothing of it was released | none |

---

# Gap closure 05-58, reading of the change

Read on 2026-12-24 by the orchestrator from ab62243 to 4f766ee, 3 files of `src/` without the tests. No separate reviewer ran on this small change. The fourth verification looks at it on its own.

| Finding | What happened | Disposition | Commit |
|---|---|---|---|
| Two steps to one refusal | On `>=20.0.0` a member of `node:sqlite` got only the finding about missing versions. The way it named was then refused as experimental, because a lowest line without the module counted as one that does not agree on the level | fixed: the lowest line that has the page is asked | c77d81a |
| Cited version | The finding about `node:sqlite#DatabaseSync` cites Node 25.9.0 although 26.15.1 is held, whose list of deprecations describes the renamed class | left | none |

# Gap closure 05-59, reading of the change

Read on 2026-12-24 by the orchestrator from 1fc1d5f to 6edd1c6, 3 files of `src/` without the tests. No separate reviewer ran; the fifth verification looks at it.

| Finding | What happened | Disposition | Commit |
|---|---|---|---|
| An exception for one rule | Where a person excepted or lowered `atlas/api-availability` for a missing member of an experimental module, a new use is now refused by `atlas/experimental-api` on the module | left: each rule has its own exception, and nothing of these rules was released | none |
| Nested version tests | Two version tests around a destructured member are read by their order, so one order is refused | left, older than this plan; no printed way asks for nesting | none |
| Date of `node:sea` | Node's page dates the module from the feature, so on `^20.0.0` the example is a static import that fails on 20.0 to 20.11. The refusal as experimental comes with it | left: the date is Node's | none |

# Gap closure 05-60, reading of the change

Read on 2026-12-24 by the orchestrator from f604aa9 to 0b8837a, 3 files of `src/` without the tests. No separate reviewer ran; the sixth verification looks at it.

| Finding | What happened | Disposition | Commit |
|---|---|---|---|
| A name that no document has | `import { Broadcast } from 'node:stream/iter'` said nothing, although the import of the whole module is refused as experimental. The reverse check of the plan showed it | fixed where the module is in the range and experimental there: such a name has the level of its module. On a closed range that lacks the module it still says nothing, which is a documented limit (D-57) | 655d40f |
| `ask how` for such a name | It answers only for names that have facts, so it does not tell this finding | left | none |
| Names without a row in stable modules | `test.only`, `test.skip` and `test.todo` of `node:test` and `constants` of `node:fs/promises` have no entry of their own, so a range from line 18 does not tell that they are missing there | left | none |
| New names with an older date in stable modules | A name that only a newer document describes, with a date from before the range, counts as there. An example is `crypto.Cipheriv` | left: the documents do not show since when the name is there | none |
| Two members of one experimental module | Replacing one missing member by another of the same module counts as a use that was there, because both count under the module | left: the module was in use before | none |

# Gap closure 05-61, reading of the change

Read on 2026-12-24 by the orchestrator from a8225af to 013f472, 5 files of `src/` without the tests. No separate reviewer ran; the seventh verification looks at it.

| Finding | What happened | Disposition | Commit |
|---|---|---|---|
| A type name that was refused | Since 655d40f, `import { AsyncLocalStorage, AsyncResourceOptions } from 'node:async_hooks'` blocked in TypeScript, although the second name is a type | fixed: a name without an entry blocks only as a value | aae5415 |
| A documented class used only as a type | `AsyncHook` of `node:async_hooks`, imported without the word `type`, blocks as an experimental API. Such an import can load the module | fixed by plan 05-62: a name that only types use passes | dd53ced7 |

# Gap closures 05-62 to 05-65, independent reviews

Four readings on 2026-12-24 by reviewers who did not build the change: 05-62, its fixes, 05-63 with 05-64, and 05-65. Each tried its cases on Node's real documents.

| Finding | What happened | Disposition | Commit |
|---|---|---|---|
| CommonJS and a test of anything in the module (05-62) | `if (!fs.existsSync('d'))` counted as a test of every member of `fs` | fixed | a32b511c |
| Time and memory (05-62) | Two files of 70 KB took 10 to 16 s and up to 4 GB | fixed | 83025060, 7df35eb6 |
| Which test reaches which use (fixes of 05-62) | The detailed rules refused ordinary code, let violations through by the spelling of a name, and left ordinary large files unread | replaced by one rule, D-59 | plan 05-63 |
| Correct tests refused (05-63) | A computed name and a version branch that ends in a call blocked | fixed | 4642efe7 |
| Any string in a condition (05-64) | `path.join(root, 'node_modules', 'glob')` hid a missing `fs.glob` | fixed | c2106abd |
| A version check in a function (05-63) | `checkNode()` with an exit in it was refused | fixed by one rule, D-61 | c2106abd |
| The shared table (05-64) | Nine changes of the policy passed it | fixed: a case for each branch | 00fbb488 |
| Decisions made again (05-64) | The Guide and the status decided for themselves what may be named and whether the facts are complete | fixed | 96066a77 |
| Numbers that are no version, and forms of semver, of `process.versions` and of lists of names (05-65) | The first hid breaks, the others were refused | fixed | cc46e099, 38c307fe, 14b44b95 |
| A later line that got an API later | `major >= 22` does not cover an API that Node 23 got only after 23.0 | left: 23.0 lacks it, and the page says so | none |
| Several targets in one project | The facts and the target hold one version each, so availability for several deployment targets needs a wider seam | left for the phase that adds such an SDK | none |

# Gap closure 05-66, reading of the change

Read on 2026-12-25 by the orchestrator, by its summary and the code that it replaced. No separate reviewer ran; the ninth verification looks at it.

| Finding | What happened | Disposition | Commit |
|---|---|---|---|
| `fs.constants` on Node 18 | It had the date of `fsPromises.constants`, which stands on the same page | fixed, and the other pages were compared | 819bf4bd |
| Ways a version travels | A shorthand property, a destructured object, a parameter and an assignment to a list lost the version | fixed: the value is no longer followed | 40ab3d6e |
| Decisions beside the policy | The Guide worked out availability, and the marks worked out what may be named | fixed | ce2fc054 |
| A version from another file | `import { major } from './env.js'` and an imported `isSupported(process.versions.node)` say no version of Node in the file | left: a name such as `nodeMajor`, or a number in the file, is enough | none |

# Gap closure 05-67, independent review

Run on 2026-12-25 on 58043904 with about 280 shapes on both trees, and again on 24c077a0 with about 100 more.

| Finding | What happened | Disposition | Commit |
|---|---|---|---|
| Critical: `import()` in a type | `x as import('m').T` was judged as a load | fixed | b30b66f1 |
| Critical: a caught load with a name | `.catch` was lost once the module was bound to a name | fixed | b30b66f1 |
| Critical: `Promise.allSettled` | Its loads did not count as caught | fixed | b30b66f1 |
| A promise that is handed on | A missing module blocked though the code that gets it may take the failure | fixed: advice | b30b66f1 |
| A spread in a list | Later entries were paired by position | fixed | b30b66f1 |
| Property versions | A property of the same name counted on data from elsewhere | fixed for other names; a name that is given other data later still counts | 7b356c03 |
| `.catch` on a list | It covered calls that load nothing | fixed | 7b356c03 |
| An outdated test | `facts.test.ts` expected a break where D-62 says advice; the full suite found it | fixed | 34ebbe9e |
| A whole experimental module that is handed on | It blocks, also where only a stable member is used in the end | left: that is D-58, the same for every way of loading | none |
| Two sentences | The page and ADR 32 said something else than the code | fixed | da85ae93 |
| A type in the type arguments of a call | `createContext<{ als: import('m').T }>(x)` was judged as a load; the tenth verification found it | fixed: an `import()` of which a member is taken is a type | 9e21b50e |

# Gap closures 05-68 and 05-69, independent reviews

Run on 2026-12-25 on 8fb89afa and c07706ba, each compared with the commit before the plan.

| Finding | What happened | Disposition | Commit |
|---|---|---|---|
| A committed move | A command that commits an uncommitted file under a new name and writes the same use elsewhere was not told | fixed; `git stash push -u` and a file that is edited again after the commit stay limits | ea2cb24c |
| High: FAT32 and exFAT | The change time is a copy of the modification time there, so a changed file could count as unchanged | fixed: nothing is kept for such times | 158b2ae7 |
| Any change of git's configuration | It made every kept hash void, also after `git push -u` | fixed for `branch.*` and `remote.*`, unless a value has a line break | 158b2ae7 |
| A memory map that is still open | Its writes do not move the file's times | documented limit | 158b2ae7 |
| `git var -l` | Atlas may now read git's whole configuration, credentials too | checked: only a digest is kept, and a made-up token reached no message | none |

# Faults that CI of pull request 50 led to

| Finding | What happened | Disposition | Commit |
|---|---|---|---|
| Critical: a half-typed line | `const { a = 1 = b;` in TypeScript sent the reader and the host into an endless loop | fixed: each link leads to a smaller part; 634,000 damaged variants without a hang | 7642829b |
| Nested object patterns | Reading took time that grew with the square of the depth | fixed; arrays, calls and objects of 9,000 levels still take 1 to 3 s | 04780c7d |
| A hook call that nobody waited for | It counted as answered after the host was stopped or blocked | fixed in quick task 261225-096 | 989afb2b |
