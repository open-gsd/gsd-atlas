# What gsd-atlas checks

What gsd-atlas checks in a change in this release, when it checks it, and what it does not check. The commands and their exit codes are in [the CLI reference](cli.md#gsd-atlas-check), and the files of a repository's own rules in [Rule files](rule-files.md).

## When a finding blocks

| Condition | Effect |
| --- | --- |
| No person has confirmed the [environment profile](cli.md#gsd-atlas-profile) | Every finding is advice. Nothing blocks. Nothing is looked at around a shell command or at Stop. |
| A confirmed and committed profile is changed and not confirmed again | The committed profile stays in force until a person confirms the change. |
| The change adds a use that a rule forbids | The finding blocks. |
| The use was in a changed file before the change | The finding is advice. Uses are counted for each rule and API over all files of the change. |
| The use is of a global that browsers have too, such as `Worker`, `EventSource`, `localStorage`, `navigator` or `URL.parse`, or of `import.meta.resolve`, in a file that loads no Node module | A built-in rule's finding is advice and says why. See [Globals that browsers have too](#globals-that-browsers-have-too). |
| A person approved an exception that covers the use | The finding does not block. |
| A person lowered a built-in rule in the repository | The rule's findings are advice. |
| A comment in the code asks for the rule to be skipped | Nothing changes. A comment is not an exception. |

Rules judge code files: `.ts`, `.cts`, `.mts`, `.js`, `.cjs`, `.mjs`, `.jsx` and `.tsx`. A `.tsx` file is not read by the built-in rules or by import and symbol bans, and those report it unchecked. A required linter rule does lint it.

In one agent session, an edit that a rule blocks for the third time on the same target asks for a person's decision in place of another attempt. A shell command that leaves a break which was blocked once before asks for one at once. At Stop, the first Stop with open breaks sends the agent back to mend them, and the next one asks for a person.

### Globals that browsers have too

A file loads a Node module when its text after the change has an `import`, an `export … from`, a `require`, also one that `createRequire` gives, or an `import()` of a module of Node with a literal name, with `node:` or, for a module that Node also gives without it, without. A type-only import does not load one, and neither does the global `process`. These globals are Node's own and block in every file: `Buffer`, `__dirname`, `__filename`, `clearImmediate`, `exports`, `global`, `module`, `process`, `require` and `setImmediate`. A `@deprecated` mark of the TypeScript library or a type package on a global that browsers have too follows the same condition. A rule of the repository or of a shared folder about a global blocks whatever the file loads. [About how Atlas decides what to block](../explanation/how-atlas-decides-what-to-block.md#why-does-a-browser-global-only-advise-in-some-files) gives the reason.

A new use of a member of `import.meta` blocks when Node's data calls the member experimental, and [no newer line calls it stable](#experimental-on-your-range-stable-in-a-newer-line), or some version of the range lacks it. `import.meta.resolve`, which browsers have, follows the same condition as a browser global. A finding about `import.meta.main`, `import.meta.dirname` or `import.meta.filename`, which no browser has, blocks in every file, so code that is meant only for Deno or Bun needs an [exception](rule-files.md#exceptions). Node's data calls `main` and `resolve` experimental, and the first releases of line 20 lack `dirname` and `filename`.

- Atlas goes by the name in the import, not by what a bundler or `node_modules` puts in its place. A front-end file that imports a polyfill under the name of a Node module, such as `events`, `buffer`, `path` or `url`, counts as Node code, and a new use of a browser global in it blocks. A file that imports a package under a name of its own does not count.
- Where the newest Node line that the range reaches marks a global as experimental and a later line calls it stable, a use of it is [advice](#experimental-on-your-range-stable-in-a-newer-line). One that some version of the range lacks still blocks, as `WebSocket` does on `^20.0.0`. `webcrypto` and `randomUUID` of `node:crypto` are not marked.

| Newest line the range reaches | Globals that Node's document marks as experimental there, and that a later line calls stable |
| --- | --- |
| 22.x | `Crypto`, `CryptoKey`, `SubtleCrypto`, `crypto` |
| 20.x | The four above; `FormData`, `Headers`, `Request`, `Response`, `fetch`; `ByteLengthQueuingStrategy`, `CompressionStream`, `CountQueuingStrategy`, `CustomEvent`, `DecompressionStream`, `ReadableByteStreamController`, `ReadableStream`, `ReadableStreamBYOBReader`, `ReadableStreamBYOBRequest`, `ReadableStreamDefaultController`, `ReadableStreamDefaultReader`, `TextDecoderStream`, `TextEncoderStream`, `TransformStream`, `TransformStreamDefaultController`, `WebSocket`, `WritableStream`, `WritableStreamDefaultController`, `WritableStreamDefaultWriter` |

## Built-in rules

| Rule | Blocks | Advice only | Where it runs |
| --- | --- | --- | --- |
| `atlas/api-availability` | A use of a Node API that some version in the confirmed `engines` range lacks, also of an API that Node removed before the lowest version of the range or in it. For a removed API the approved way names what Node names instead, when that is a usable replacement in the sense of `atlas/deprecated-api`. | A use that no form under [Guards](#guards) proves, where the file [asks whether the API is there](#one-question-makes-the-other-uses-advice), [compares the Node version](#tests-of-the-node-version) and compares with a number that is high enough for it, catches around it, or [writes it as one that may be missing](#one-question-makes-the-other-uses-advice) | Every moment below |
| `atlas/experimental-api` | A use of an API that Node gives stability level 1, any sub-level, unless [a newer line calls it stable](#experimental-on-your-range-stable-in-a-newer-line). No guard excuses it. A member of a module that [no line of the range describes](#where-the-facts-come-from) has the level of its module, and so does a name of the module that no document has an entry for; the finding names the module. In a TypeScript file such a name may be a type, so its import, or its export from the module, blocks only where the file uses the name as a value, and is advice otherwise. A name that has an entry is judged alike in every file, and so is `import * as`, except for an [import that only types use](#imports-that-only-types-use). The [import of a whole module for its stable members](#a-whole-module-for-its-stable-members) passes. Where `atlas/api-availability` finds something for a member of a module and its approved way loads that module, and Node gives the module this level, the finding on the module comes with it, so both are told at once. | [An API that a newer line calls stable](#experimental-on-your-range-stable-in-a-newer-line), and the finding on the module where the one about availability is advice | Every moment below |
| `atlas/deprecated-api` | A use of an API that Node marks as deprecated (stability 0), or that the installed TypeScript library or type packages mark `@deprecated` where Node's data has no entry for it, when a usable replacement is named. For a mark in Node's data, a usable replacement is a Node API or a JavaScript built-in, such as `Array.isArray`, that every version in the `engines` range has and that Node does not mark as experimental, deprecated or Legacy. | The same when no usable replacement is named; a Legacy API (stability 3) | Every moment below |
| `atlas/required-reason-api` | Nothing | Nothing | The rule is listed for Apple platforms. No Apple facts are built, so it decides nothing. |
| `atlas/protected-files` | An agent's change to the environment profile, to a file under `okf/atlas/rules/`, `exceptions/`, `lowered/` or `checklists/`, to the shared rule folder, or to a Markdown file whose `type` is that of one of these. A valid draft under `okf/atlas/drafts/` passes. No exception or lowering opens this rule. | none | The agent's edit hooks, after a shell command, and at Stop |
| `atlas/unreviewed-approval` | A changed rule, exception, lowering, checklist or profile with no current approval by a person, and the removal of an approved rule, checklist or profile that was not retired first. No exception opens this rule. | none | `gsd-atlas check --staged` and `--base`: at commit, in CI, and `ask check` with a base |

`atlas/deprecated-api` tells a constructor from its class: `new Buffer()` and `Buffer()` are uses of the deprecated constructor, `Buffer.from()` is not.

### Experimental on your range, stable in a newer line

A project on an older line would be refused an API that every newer line calls stable, such as `fetch` on `^20.0.0`. So `atlas/experimental-api` gives advice there, not a block. The finding keeps its key and approved way, and says from which line on the API is stable, with that line's document. It holds for an API and for its module alike, and for every moment of judging.

| What the lines above the range say of the API, the newest first | Effect |
| --- | --- |
| The newest has it, and the last level stated for it is stable. A line that has the API and states no level takes nothing back: Node's documents drop the mark of some APIs that are stable. | Advice |
| The last level stated is experimental, also a release candidate, or deprecated or Legacy | Blocks |
| The newest line does not have the API, or no line above the range states a level | Blocks |
| There is no line above the range, as with `>=20.0.0` | The levels of the range decide, [as below](#where-the-facts-come-from) |

An experimental API is still never named as an approved way.

### A whole module for its stable members

Some experimental modules have members that Node calls stable, such as `AsyncLocalStorage` of `node:async_hooks`. `atlas/experimental-api` passes the import of a whole module, by `import * as`, a default `import`, `import x = require()`, `require` or `import()`, when both hold:

| Condition | Passes | Blocks as before |
| --- | --- | --- |
| Every place that names the module takes literal members from it, names it in a type, or asks it with `in` for a literal name | `ns.Wheel`, `ns['Wheel']`, `const { Wheel } = ns`, `'turn' in ns` | `run(ns)`, `ns[name]`, `name in ns`, `export { ns }`, `export default ns`, `export const ns = require('m')`, `module.exports = { ns }`, `{ ...ns }`, `const { Wheel, ...rest } = ns`, `const other = ns` |
| At least one member is taken, and Node gives each the stability level 2 | `new ns.Wheel()` | A name that nothing uses, a member that is experimental or has no entry, `import 'm'`, `export * from 'm'` |

A member in a type loads nothing, so it counts only where the file takes no member as a value. `atlas/api-availability` judges the import as before. In TypeScript, `new ns!.Wheel()` blocks too: the non-null mark after the name is read as a place that hands the module on.

### Imports that only types use

In a TypeScript file, an import without `type` whose name types use and no value does is advice of `atlas/api-availability`, `atlas/experimental-api` and `atlas/deprecated-api`, also in the finding on its module. So is a module that is imported whole and only named in types. The name blocks as before where the file uses it as a value, also by a later edit, where nothing uses it, and where it is exported again without `type`. `import type` gives no finding.

A repository's own rules and the rules of a shared folder run beside the built-in ones.

## Forms of use

A use is judged when the text of the file alone proves it.

| Proven | Not judged |
| --- | --- |
| A named, default, namespace or bare `import`, `export … from`, and `import x = require()` | A type-only import or export, a type, and a `.d.ts` file |
| `require` of a literal name, in a file that does not declare its own `require` | `require` or `import()` of a computed name |
| A call with a literal name of what `createRequire` of `node:module` gives, under any name: `const require = createRequire(import.meta.url); require('widgets')`, `createRequire(__filename)('widgets')` | A function of the file's own or of another module that is called `createRequire`, and a `require` that is given another value later |
| `await import()` of a literal name, also with `.catch` or `.finally` before the `await` | The members of a promise of `import()` that is handed to other code |
| A promise of `import()` of a literal name that is awaited later through a name, taken by `.then` with a parameter or a pattern, or one of a list that `Promise.all` or `Promise.allSettled` is given and that is taken apart by position | A second `.then`, what a `.then` gives back, a list that is kept under one name, and the entries after a spread in a list |
| Destructuring of a module or of a load, also by assignment, as in `({ spin } = ns)` | A computed member, such as `ns[name]` |
| A member of a name that an import or a load binds, while nothing shadows it, written as `ns.spin`, `ns['spin']` or a template literal that puts nothing in | A method on a value of unknown type, such as an instance member |
| A global that the environment has and the file declares nowhere, also as `globalThis.x` or `global.x` | A module or function handed to other code and used there |
| A member of `process` | An event by its name, such as the one in `process.on('exit', stop)` |
| A member of `import.meta`, also destructured | An argument or an option of an API |
| Making an instance of a class of Node's or of a global: `new X()`, and `X()` where the name starts with a capital letter | A name bound to another name, such as `const m = import.meta` |
| A member below a member, such as `process.mainModule.filename`, judged as the nearest API above it, among its first eight members, that Node's data or an installed mark knows | A member of a name that is declared first and assigned later, as `u.format` after `let u; u = require('util')` |

A type is not read, so an `import()` in one loads nothing, as in `x as import('widgets').Gear` or `importActual<typeof import('widgets')>()`. An `import()` right after `typeof` or `<` is taken for a type, also where the grammar reads type arguments as comparisons. In a TypeScript file, so is one of which a member is taken that a promise does not have, as in `get<{ db: import('widgets').Gear }>()`; a promise has `then`, `catch`, `finally` and what every object has. One with no member and no `typeof` may still be read as a load, as in `get<undefined | import('widgets')<Ctx>>()`.

Where the file hands a promise of `import()` on, as in `export const load = () => import('widgets')` or `import('widgets').then(run)`, the module is loaded and its members are not seen. The code that gets the promise may take its failure, which Atlas cannot follow, so a finding that the module is missing is advice. The level of an experimental module is judged as for `await import()`.

A member that is only given a value, as in `process.exitCode = 1`, is a use of it too. Only its missing API finding is advice. A file that gives `Buffer`, `setImmediate`, `clearImmediate`, `__dirname`, `__filename` or `global` a value by its name, as in `Buffer = require('safer-buffer').Buffer`, may use its own, so the built-in rules judge no use of that name anywhere in the file. A hand-written rule still does. A value given to any other global changes nothing.

A part of a module that is a module itself is one API under both names: `fs.promises.x` is `x` of `node:fs/promises`. The same holds for `util.types`, `path.posix` and `assert.strict`, and for `path.win32`, the Windows path functions that Node has on every system (Windows itself is not supported in the alpha). Code that does not parse is reported unchecked, and what can be read of it is advice at most.

## Guards

A test in the code that protects a use from a Node version without the API excuses `atlas/api-availability`. In the examples `widgets` is an invented module that the file imports whole, `spin` a member that some allowed Node versions lack, and `semver` the `semver` package.

| Guard | Example |
| --- | --- |
| A type test against 'function' | `if (typeof widgets.spin === 'function') widgets.spin();` |
| A type test that it is not 'undefined' | `if (typeof widgets.spin !== 'undefined') widgets.spin();` |
| A presence test with `in` | `if ('spin' in widgets) widgets.spin();` |
| A test of the member itself | `if (widgets.spin) widgets.spin();` |
| An `&&` chain with the test to the left | `widgets.spin && widgets.spin();` |
| A conditional expression | `const done = widgets.spin ? widgets.spin() : undefined;` |
| An optional call | `widgets.spin?.();` |
| An early exit, such as `return` or `process.exit()`, before the use in the same block | `function run() { if (!widgets.spin) return; widgets.spin(); }` |
| `semver.gte` of the running Node version | `if (semver.gte(process.versions.node, '24.9.0')) widgets.spin();` |
| `semver.satisfies` of the running Node version | `if (semver.satisfies(process.versions.node, '>=24.9.0')) widgets.spin();` |
| A comparison of the major version number | `if (Number(process.versions.node.split('.')[0]) >= 25) widgets.spin();` |

| Limit of a guard | Effect |
| --- | --- |
| It excuses a missing API only | An experimental or deprecated use is judged whatever guards it. |
| A static `import` is resolved before any code runs | No test guards it. |
| The test is of the same API through the same binding | A test of a parent member does not prove a member below it. A test of a module itself, or of a bare global by its own name, proves nothing. |
| A version test narrows the `engines` range that the use is judged over | The version is a literal, and `semver` is bound from the `semver` package or the file of the function, such as `semver/functions/gte.js`. |
| A guarded region does not reach into a function declared inside it | The test does not prove the use in that function. |

### Asking is no use

A read that only asks whether a member, or a global through `globalThis`, is there gives no finding for itself, wherever the answer goes: it may be declared, returned, exported or passed on.

| Read | Example |
| --- | --- |
| A negation, or `Boolean()` | `const has = !!widgets.spin;` |
| A comparison with `undefined`, `null` or `void 0`, from either side | `export const has = widgets.spin !== undefined;` |
| `typeof`, against any word | `typeof widgets.spin === 'object'` |
| `instanceof Function` | `widgets.spin instanceof Function` |
| `in`, `Object.hasOwn()`, `Reflect.has()`, which read nothing | `const has = 'spin' in widgets;` |

It does not excuse an experimental or deprecated API, a static `import`, a module that may be missing as a whole, a global asked about by its bare name, or the read of a member below the one that is asked about, as in `!widgets.spin.fast`.

### One question makes the other uses advice

Where a file asks anywhere whether an API is there, a use of that API that no guard above proves is advice, not a finding that blocks. Atlas does not work out which question reaches which use. In a file without such a question, and without a [comparison of the version](#tests-of-the-node-version) that covers it, every use of a missing API blocks, whatever else the file tests.

```js
import * as widgets from 'node:widgets';
export function need() { if (!widgets.spin) throw new Error('this Node is too old'); }
export function run() {
  widgets.spin(); // advice: the file asks for spin
  widgets.turn(); // blocks: nothing asks for turn
}
```

| A question is | Example |
| --- | --- |
| The member as a test, or a side of one: of `if`, a loop, `switch`, `?:`, `&&`, `\|\|` or `??` | `while (widgets.spin) {…}`, `widgets.spin \|\| fallback()` |
| The member as the last side of `&&` in a value that is kept or returned, and not called there | `const spin = ready && widgets.spin;`, `return !!(widgets && widgets.spin);` |
| A read that [only asks](#asking-is-no-use) | `const has = !!widgets.spin;`, `'spin' in widgets` |
| `typeof`, `Object.hasOwn()`, `Reflect.has()`, `Object.prototype.hasOwnProperty.call()` | `Object.hasOwn(widgets, 'spin')` |
| The first argument of `assert`, `invariant` or one of `node:assert`, or of a test runner's `skipIf`, `runIf`, `itIf`, `testIf` or `describeIf` | `assert(widgets.spin);` |
| The member given to a call that is the test | `if (isFunction(widgets.spin)) …` |
| An optional call, `??=` or `\|\|=` | `widgets.spin?.();`, `widgets.spin ??= own;` |
| A name that holds the member and is then asked about in one of these ways | `const { spin } = widgets; if (spin) …` |
| A test by a computed name, for the members of what it tests whose exact name is a string of the file | `const name = 'spin'; if (name in widgets) …` |
| A call that is the test, given what holds the member and the member's name, or the holder's own `hasOwnProperty` | `if (has(widgets, 'spin')) …`, `widgets.hasOwnProperty('spin')` |
| A plain function that is the test, given the member's own name and nothing else | `if (canUse('spin')) …` |
| A function of the file that is the test and returns a call given the member | `const hasSpin = () => isFunction(widgets.spin); if (hasSpin()) …` |
| The list of a module's names, asked with `includes`, `has`, `indexOf`, `some` or lodash's `includes` | `Object.keys(widgets).includes('spin')`, `new Set(Reflect.ownKeys(widgets)).has(name)` |

The answer may be kept in a name that is then tested, as in `const ok = canUse('spin'); if (ok) …`. Apart from a computed name and the last row, the question is matched to the API through the bindings of the file, never by how a name is spelled. A question about `widgets.spin` counts for `widgets.spin` and for members below it, not for `widgets`, for another member, or for the member above a member that is asked about. A list of names is what `Object.keys()`, `Object.getOwnPropertyNames()` or `Reflect.ownKeys()` gives. A test of a variable, of a result such as `res.ok`, of a parameter or of a shadowed name asks nothing. Neither does a test that another file makes, or a call that is given neither the member nor its name, as in `if (hasSpin()) widgets.spin();` where `hasSpin` is imported. A helper that asks its own parameter, as `hasSpin(widgets)` with `typeof w.spin` inside, is not followed. A method asks about what it is called on, so `args.includes('spin')` and `tags.has('spin')` ask nothing, and nor do a string inside another argument, as in `path.join(dir, 'spin')`, or a call with other arguments, as `canUse('spin', 1)`. Loading is no question: `if (require('node:gears'))`, `typeof require('node:gears')` and `if (await import('node:gears'))` load the module, so they are uses of it. Without a question, the use blocks.

Advice too, without a question:

| Code around the use | Example |
| --- | --- |
| The body of a `try` that has a `catch` | `try { widgets.spin(); } catch { fallback(); }` |
| A load whose failure is caught: a `.catch` on the promise of `import()`, or a second function that `.then` is given. It covers what stands before it, also the functions that `.then` is given there, and every use of a name that the load is bound to | `import('widgets').then((w) => w.spin()).catch(fallback)`, `const w = await import('widgets').catch(() => null); w?.spin();` |
| A load in a list that cannot reject for it: every `import()` in the list of `Promise.allSettled`, or of `Promise.any` with more than one entry. A `.catch` on `Promise.all` or `Promise.any` covers the `import()` calls in its list, and nothing else | `const [w] = await Promise.all([import('widgets')]).catch(() => [null]); w?.spin();` |
| The code says that the member may be missing: a `?.` after a member that holds it, a default in a pattern, or an assignment to it | `widgets.spin?.fast`, `const { spin = own } = widgets;`, `widgets.spin = own;` |

A `?.` directly after a module, `import.meta` or a global, as in `widgets?.spin`, says nothing of the member.

### Tests of the Node version

A test of the running version names no API. The three published forms narrow the range. Beyond them, where a file compares the Node version at all, and compares anything with a number that is high enough for an API, a use of it that no guard proves is advice. Atlas does not follow the version to the comparison, and it does not matter where the comparison stands, which way it points or what its branch does. In the example `spin` came in Node 22.0.0 and `turn` in 24.0.0, and the range is `>=20`.

```js
import * as widgets from 'node:widgets';
const info = { major: Number(process.versions.node.split('.')[0]) };
function check({ major }) { if (major < 22) process.exit(1); }
check(info);
widgets.spin(); // advice: 22 has spin
widgets.turn(); // blocks: 22 lacks turn
```

The cost: in a file that reads the version, a comparison of something else with a number such as 22, as in `if (students.length === 0 || age < 22)`, makes the uses that it covers advice too.

| A file compares the Node version where | Example |
| --- | --- |
| It reads the running version, `process.version` or `process.versions.node`, also destructured or imported | `const { node } = process.versions;` |
| Or a comparison in it has a name that says it is Node's version, with `nodeMajor`, `nodeVersion`, `NODE_VERSION` or the like in it | `import { nodeMajor } from './env.js'; if (nodeMajor < 22) fail();` |

| In such a file a comparison is | Example |
| --- | --- |
| `<`, `<=`, `>`, `>=`, `==`, `===`, `!=` or `!==` with a number, or with a version or range written as text, there or in a constant of the file; also a `case` of a `switch` | `if (m < 22) fail();` |
| A list of numbers that is asked with `includes` or `has` | `if (![22, 24].includes(m)) fail();` |
| A call of `semver` that compares | `semver.lt(found, '22.0.0')` |
| A call that is given a version as text, with its result tested or with the running version beside it | `if (!atLeast(info.node, '22.0.0')) fail();` |
| A call whose result is tested and that is given the running version and a number | `assert(atLeast(process.versions.node, 22));` |

A result is tested when the call stands in a condition, is negated or compared, is returned by a function, is exported, or is kept in a name that is then tested. A number that is handed to a call without the running version is not read, so `check(22)` compares nothing by itself. A `length`, and another entry of `process.versions`, such as `modules` or `bun`, is no Node version, and what it is compared with does not count.

A number is high enough when the newest version that the comparison names has the API, and so has every newer version of the range. A comparison of the major alone names its whole line, so `22` covers what came in 22.3. With an open side the bound is what is left: `> 21`, `<= 21` and `< 22` all name 22, and so does `'>=18 <22'`. A range of `semver.satisfies` with `<` or `>` is also weighed as the range that it is, since the file may run where it holds: `'>=22 <27'` covers `spin`, though 27 is no release, and not `turn`, which 22 and 23 lack. `'>=20 <27'` and `'<27'` cover neither. A comparison for being equal, a `case`, and a range of `semver.satisfies` without `<` or `>`, such as `'^22.13.0'`, let only those versions through, so they cover what those versions have.

`major >= 22` does not cover an API that Node 23 got only in a later release, because 23.0 lacks it: for an API that came in 22.12.0 and 23.4.0, it stays a break.

For an API that Node removed, a number above the lowest version of the range and not above the removal covers it too, as `if (major < 22)` before an API that was removed in 23.

A lower number changes nothing: `if (major >= 20)` leaves `spin` a break. A number above the newest line that Node has released, such as the status in `res.status !== 200`, is no Node version and covers nothing.

A number that Atlas cannot read covers every API only where one side is the running version itself: what the file reads it from, a name that is declared from it, or a function of the file that gives it back. So `major < MIN`, where `MIN` is imported, covers every API, and so does `if (!atLeast(process.versions.node, MIN)) fail();`. A property is read as the version only where the name that it is read by holds it: the name that the object literal is given to, the name of a class for its static property, or the name of an assignment, as in `const info = { major: Number(process.versions.node.split('.')[0]) }; if (info.major < MIN) fail();` and `info.major = …`. `this.version` is read where a class of the file holds `version` as a field or writes `this.version`. The name is one that the file declares and did not load from a module.

| Compares nothing | Why |
| --- | --- |
| `data.version` of `await res.json()`, of a parameter, of a loop variable or of a row, where only another object of the file holds `version` | That name does not hold the running version |
| `info.env.major`, and `info().major` where a function gives the object back | Only one name is followed |
| `pkg.engines.node` of a `pkg` that `require` or `import` gave, or a property of a global or of a name that the file does not declare | The object is from elsewhere |
| `const { major } = info`, a parameter `{ major }`, `info['major']` | Only a member that is read by its name counts |
| `info.major` where only another file writes `major` | Atlas reads one file at a time |

### What no question excuses

An experimental or deprecated API and a static `import` of a member by name are judged as in a file without any test. So is a module that is missing as a whole, unless the file [compares the Node version](#tests-of-the-node-version) with a number that is high enough for it and loads it, as in `if (major >= 24) require('node:gears');`.

## When a change is checked

The column "Linter rules" is about `required_lint_rule`. The other rules are judged at every moment.

Until a person has confirmed the environment profile, nothing is looked at before or after a shell command or at Stop, and nothing is said there. An edit is judged all the same and gets advice. The check starts with the first command that begins after the confirmation. A command that began before it and ends under a confirmed profile lists the rules as not checked (`look_unfinished`), and nothing it wrote holds the session. The same happens when one command itself brings a confirmed profile back, as a `git switch` or a `git stash pop` can. Until the first check after the confirmation, no changed file is named as not from this session, whoever changed it. Where the check after a command did not finish and noted nothing of what that command left, and commands then ran without a confirmed profile, nothing is counted for that command: the rules are listed as `look_unfinished`. What was written while nothing was looked at is left to commit and CI.

When no confirmed profile is left, the check ends, and breaks that are still open count again after a new confirmation. Where one command takes the confirmed profile away and a later one brings it back, this check does not see what was written in between, and commit and CI still judge it. A profile that is confirmed and committed stays in force while its file is changed or removed, so there the check goes on. It also goes on while git cannot read the committed profile; after commands ran unwatched, no changed file is named during that time.

| Moment | Claude Code | Codex | What happens with a new break | Linter rules |
| --- | --- | --- | --- | --- |
| Before an edit | `PreToolUse` on `Write`, `Edit`, `MultiEdit` and Xcode's write tools | `PreToolUse` on `apply_patch`, `Edit` and `Write` | The edit is refused, with the approved way, the rule and the facts. | Not run (`full_lane_only`) |
| Before a shell command | `PreToolUse` on `Bash` | `PreToolUse` on `Bash` | Nothing is refused: the state of the files is noted. In Codex, a command that only applies a patch is judged as an edit. | Not run |
| After a shell command | `PostToolUse` and `PostToolUseFailure` on `Bash` | `PostToolUse` on `Bash` | The agent is told. Nothing is undone. | Not run (`full_lane_only`) |
| At Stop | `Stop` | `Stop` | Open breaks hold the session once. At the next Stop the person is told and the session ends. | Not run |
| `ask check` | The `atlas_check` tool or `gsd-atlas ask check` | The same | The breaks are listed. | Run while the [ESLint configuration files](#the-linter) are those of the last commit |
| At commit | The hook of [`gsd-atlas git-hook install`](cli.md#gsd-atlas-git-hook-install), whoever commits | The same | The commit is stopped. | Run |
| In CI | `gsd-atlas check --base <commit>` | The same | The job fails. | Run |

### Gaps

| Where | Not checked |
| --- | --- |
| Every agent hook | A hook that cannot reach the resident host, or gets no answer in time, lets the action go on. The next session is told about the outage. |
| Claude Code and Codex | The hooks were tried in a few live Claude Code and Codex sessions on one Mac. A `Stop` that holds a session was seen in automated tests only. |
| Claude Code, before an edit | A hook payload over 1 MiB is not judged. |
| Claude Code, Xcode's write tools | They were tested with made-up payloads only. |
| Codex, installation | Codex runs no hook before a person trusts it with `/hooks`, and asks again after an entry changes. |
| Codex, speed | Each call starts a process with a bound of 3 seconds. While no host runs, a call can pass unchecked. |
| Codex, tools | Hosted tools and `write_stdin` are not covered. |
| Codex, patches | A patch over 1 MiB, with two sections for one file, or that Atlas cannot otherwise read, is not judged before the edit: its code files are unchecked with `parse_failed`, and a protected file it names is still protected. A path is normalised as text, also where `..` follows a link. |
| Codex, long output | A payload over 8 MiB is not read, so that command is not checked afterwards. |
| Cursor | No hooks are installed. |
| After a shell command and at Stop | A break that one command writes and commits is found at commit or in CI only. A use that a command writes to another file while it puts away an uncommitted file with `git stash push -u` counts as moved there, and is not told as new. Files that git ignores or the index excludes are not looked at. A change in the shared rule folder is not found. A check after a command or at Stop that passes its time limit reports the rules as unchecked (`look_unfinished`). After a command, Stop or the next check finishes it. Where the look after the command had read the files, the files that are still as the command left them are counted. Where it had not, a file is counted if it was last changed before the command ended, or if the session changed it since. Who wrote another file is not known: nobody is held for it, the rules are listed as `look_unfinished`, and a use that it held before the command is not told as new in another file. A change within 20 ms before the end is taken as a later one. A folder that is moved into place keeps the times of its files, so they can count for the command. |
| Before a shell command | Atlas notes every file and then reads the uncommitted ones for as long as its time limit lets it: those the session changed first, then those written last. While the host runs, it keeps what it found in a file, so a file that has not changed is not read through the rules again, and after a few commands every uncommitted file is known. A command that changes an uncommitted file that was not reached has that file's rules unchecked (`look_unfinished`), and no use in another file is then told as new for that command, since it may have come from that file. When the files themselves could not be listed and hashed in time, every rule is unchecked, and what the command wrote is left to commit and CI; see [a large repository](#a-large-repository). |
| At Stop | A file that the session's hooks did not see change is named as not from this session and holds nothing. After commands ran without a confirmed profile, no changed file is named until the first check under a confirmed one, whoever changed it. |
| Every moment | Submodules are not judged. A symlink is judged only where the edit hook sees a write or an edit through it to a file inside the worktree: the file it points at is judged. Through a link that leaves the worktree, the change is unchecked with `parse_failed`. |
| At commit | `git commit --no-verify` skips the hook. A check that cannot be made lets the commit through with a warning. |
| The first edit after a resident host starts | It is judged without the TypeScript marks, which are not read yet. An edit that arrives while the grammars load holds only the protected files; every other rule of its code files is unchecked with `sdk_facts_missing`. |

### A large repository

The check after a shell command compares the files before it with the files after it, and each of these looks has 1.5 seconds. A look lists the files git knows, reads from the file system when each last changed, and has git hash those whose hash it does not have. The running host keeps the hashes in memory, so a file that has not changed is not read again. No git process of a look runs on after the look has ended or its time is over.

- The first looks after the host starts have every file to hash. A look that runs out of time reports `look_unfinished`, keeps what it has hashed, and the next one goes on from there. After a few commands the looks are complete. What a command changed before then is left to commit and CI.
- The same happens after a change to git's configuration or to an attribute file outside the worktree, since either can change every hash. A change to a `branch.*` or `remote.*` setting, as by `git push -u`, keeps them, unless some value in the configuration has a line break. A change to a `.gitattributes` voids the hashes below its folder, and a command that rewrites many files, such as a branch switch, voids theirs.
- A file that changed in the last few seconds before it was read is read again by the next look.
- Listing the files and reading when they changed takes longer the more files there are. Where that alone takes more than the time limit, no look is complete, and what a command writes is checked at commit and in CI only.
- One file that takes longer to read and hash than the time a look has keeps every look unfinished.
- Nothing is kept with git older than 2.42, or where git reads attributes from a commit (`attr.tree` or `GIT_ATTR_SOURCE`). Every look then hashes every file, so in a large repository the check after a shell command does not finish there.
- No hash is kept of a file whose change time is the same as its modification time and a whole multiple of 10 ms. That is every file on FAT32 and exFAT, where the change time is only a copy that `touch -r` or `cp -p` can set back, and also newly written files where the file system counts in coarser steps, as HFS+ does in whole seconds. A large repository there has the same limit.
- A file that a running program writes through a memory map can look unchanged until that program closes it.
- The host keeps the hashes of 250,000 files at most. A worktree that no command has run in for an hour is forgotten, and so is everything when the host stops.

## Unchecked rules

A rule that cannot be decided is reported as unchecked with one of these reasons. It blocks nothing. `gsd-atlas check` exits with its own code when rules apply to a change and none of them could be checked.

| Reason | Meaning | What resolves it |
| --- | --- | --- |
| `sdk_facts_missing` | The SDK catalog lacks Node's data for a [release line that the `engines` range needs](#where-the-facts-come-from). | A network connection that Node's `fetch` can use, the download turned on, and `gsd-atlas rules refresh` |
| `typescript_facts_missing` | No TypeScript library could be read for the deprecation marks. Only the marks of installed declarations are left out: what Node's own data says is still judged, after a shell command and at Stop too. | TypeScript installed in the repository |
| `engines_range_missing` | The confirmed profile names no Node range. | `engines.node` in `package.json`, and a person's `gsd-atlas profile confirm` |
| `catalog_unavailable` | The SDK catalog cannot be opened. | `gsd-atlas rules refresh` replaces a damaged catalog. A catalog that a newer gsd-atlas wrote needs that version. |
| `language_not_supported` | The built-in modules do not read the file's language, such as `.tsx`. | Nothing in this release. A required linter rule can cover the file. |
| `parse_failed` | The file does not parse, holds a merge conflict or cannot be read, reading it would take more work than the bound for one file allows (as with thousands of uses of a name bound to a very long member chain), or what the agent's change would leave of it could not be worked out. | A file that parses, or a smaller one |
| `file_too_large` | The file is over 2 MiB, or the change holds more than 5000 files. | A smaller file or change |
| `full_lane_only` | A required linter rule was met by an edit hook or after a command. | `ask check`, the commit hook or CI |
| `linter_disabled` | `providers.disabled` turns the linter off, or the user configuration file was ignored. | The setting removed, or the file repaired |
| `linter_not_installed` | The repository has no ESLint installed, or lacks `typescript-eslint` where a rule needs it. Only a package below a `node_modules` folder inside the repository counts, by its real path: not one in a folder above it, one linked from outside it, or the repository itself. | Both installed in the repository |
| `linter_config_error` | The repository has no ESLint configuration for a checked file, it does not load, it names an unknown rule, or the installed ESLint is older than 9. A configuration above the repository is not used. A file that the configuration ignores counts too. | An ESLint configuration in the repository that loads and covers the file |
| `linter_config_not_committed` | Asked through `ask`, and an ESLint configuration file differs from the last commit. | The configuration committed, or the rule left to the commit hook and CI |
| `linter_timeout` | The linter ran longer than 120 seconds. | A smaller change |
| `linter_parse_error` | The linter could not parse a file. | A file that the configured parser reads |
| `shared_rules_unreadable` | The shared rule folder is missing or holds a file that cannot be read. | The folder or the file repaired |
| `user_config_ignored` | The person's `config.json` can not be read or is not valid, so a shared rule folder it may name is unknown. | A valid [user configuration](cli.md#environment-and-user-configuration) |
| `rule_unreadable` | A rule file of the repository cannot be read, and `gsd-atlas status` names it. Or the profile of the working tree is not confirmed and git could not read the committed one, so no rule counts as decided. | The file repaired, or the check run again once git answers |
| `look_unfinished` | The check after a shell command or at Stop passed its time limit or failed. Or the check before the command could not list and hash the files in time, or did not reach an uncommitted file that the command then changed. Or the command began without a confirmed profile and ended under one. Or the check after an earlier command did not finish and noted nothing of what that command left, and commands then ran without a confirmed profile. Or the check after an earlier command did not read the files, and a file was changed after that command ended. | A later check, the commit hook or CI. For the last three causes, only the commit hook or CI |

## The linter

`required_lint_rule` asks the repository's own ESLint, version 9 or later with a flat configuration, about the files of a change, in a process of its own.

| Aspect | Behaviour |
| --- | --- |
| Files | `.js`, `.mjs`, `.cjs`, `.jsx`, `.ts`, `.tsx`, `.mts` and `.cts` |
| Rules run | The rules that rule files name, and no other. A rule that the configuration does not turn on is turned on, with the options of the rule file. |
| Comments that turn a rule off | Ignored |
| An unknown rule id | Leaves every required linter rule of that run unchecked |

Atlas loads as ESLint, and as `typescript-eslint`, only a package below a `node_modules` folder inside the repository, by its real path. A hoisted package of a workspace and the links of a package manager such as pnpm count. A package in a folder above the repository, one linked from outside it, and the repository itself do not: the rule is then reported as `linter_not_installed`.

The linter loads the repository's ESLint configuration, which is code, and runs it: in `gsd-atlas check`, at commit, in CI and also when an agent asks for a check. An edit hook never runs the linter.

Through `ask` (the `atlas_check` tool and `gsd-atlas ask check`) the linter runs only while every ESLint configuration file is the same in the working tree, in the index and in `HEAD`. The files are `eslint.config.js`, `eslint.config.mjs`, `eslint.config.cjs`, `eslint.config.ts`, `eslint.config.mts` and `eslint.config.cts`, in every folder from each checked file up to the repository root. `gsd-atlas check`, the commit hook and CI are not held to this, also when an agent runs `gsd-atlas check` in a shell.

The limit of this condition: it compares the configuration files alone. A local file or a package that the configuration loads still runs when it is changed or not committed, the installed ESLint among them. Turning the linter off is what stops that.

## Where the facts come from

| Facts | Source |
| --- | --- |
| Node's APIs, the versions that have them, their stability and replacements | The release list and the API data of each release from `https://nodejs.org`. Stability is as the newest release of a line states it. |
| `@deprecated` marks | The TypeScript library and type packages installed in the repository |
| Linter findings | The repository's own ESLint |
| A repository's own rules | Its `okf/` folder and, where the person names one, the shared rule folder |

For a range, Atlas downloads the newest release of each released Node line from the lowest one the range reaches to the newest: with `^22.0.0`, 22 and every later line. A document names only what its own line has. Only a later one shows that an API came after the range. For a range that starts above Node 20, Atlas also reads the newest release of line 20, after the others. It says what to use instead of an API that newer documents no longer describe, and decides nothing else.

| What is decided | Lines that decide it |
| --- | --- |
| Which versions of the range lack an API | Every line from the lowest one the range reaches to the newest, by the APIs its document describes and by its list of deprecations |
| What to use instead of an API that those lines no longer describe and name nothing for | The newest release of line 20, for a range that starts above it |
| The level, the note and the replacement of an API | Those of the newest line that the range itself reaches. A later line gives none, and says only whether an experimental API [has become stable](#experimental-on-your-range-stable-in-a-newer-line). A level that only the page of a module gives counts when the lowest line of the range that has the page and the newest line of the range agree on it. Where only one line of the range has the page, that line decides. |
| The level of a member of a module that only newer lines describe, as after Node gave an older API a new name | That of its module on the range. It is given when every line of the range is in the catalog. |
| The level of a name of a module that no document has an entry for, such as a method that is documented only for a class's instances or a misspelled name | That of its module on the range, on the same condition. Below a member that has an entry, that member's answer holds. |

| Not in the catalog | Effect |
| --- | --- |
| Only lines newer than the range | `atlas/api-availability` is unchecked. The other rules decide as usual. |
| Some lines of the range itself | `atlas/api-availability` is unchecked, no Node API is named as a replacement, and the other rules decide by the lines that are there. |
| Every line of the range itself | No built-in Node rule decides. |
| Line 20, for a range that starts above it | The same uses block. For an API that newer documents no longer describe, the approved way can be the general one. |

What the range of another project brought into the catalog changes nothing. An API that Node dropped without an entry in its list of deprecations gets no finding.

The Node data is downloaded once a confirmed profile names a Node range, checked again when a resident host starts and then once a day, and kept in one catalog for each user. `gsd-atlas rules refresh` downloads it on demand. The requests carry no name, path, code or setting of the project; which releases are asked for follows from the Node ranges of the profiles. A proxy that Node's `fetch` does not use leaves the data missing. gsd-atlas sends no usage data.

Two entries of `providers.disabled` in [the user configuration](cli.md#environment-and-user-configuration) turn these off.

| Entry | Effect |
| --- | --- |
| `nodejs-api-data` | Nothing is downloaded. Data already in the catalog is still used. |
| `typescript-eslint` | The linter is not run. |

While the user configuration file is there and can not be read or is not valid, both count as turned off.
