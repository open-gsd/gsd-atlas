/**
 * The uses the code itself proves (RULE-05, RULE-06, D-06, D-49; plan 05-12). Every module, package and name here is
 * invented. The real built-in grammars parse the text, and nothing else runs.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';

import { createGrammarEngine } from '../../grammar-engine/index.ts';
import { assertLinearGrowth } from '../../test-kit/index.ts';
import { createUseAnalyser } from './analyse.ts';
import type { Analysis, ApiUse, UseAnalyser } from './analyse.ts';

const MODULES = path.resolve(import.meta.dirname, '..', '..', '..', 'modules');
const engine = createGrammarEngine();
const analyser: UseAnalyser = createUseAnalyser({ engine, moduleDirs: [path.join(MODULES, 'typescript'), path.join(MODULES, 'javascript')] });
after(async () => {
  await analyser.dispose();
  await engine.dispose();
});

/** What a catalog with the invented module `widgets`, its `promises` part and `process` would accept. */
const NODE_MODULES = new Set(['widgets', 'widgets/promises', 'widgets/parts', 'process', 'module']);
const isNodeModule = (specifier: string): boolean => NODE_MODULES.has(specifier.replace(/^node:/, ''));

const TYPESCRIPT = ['.ts', '.mts', '.cts'];
const EVERY = [...TYPESCRIPT, '.js', '.mjs', '.cjs', '.jsx'];

/** The invented globals an environment has. `process` is one everywhere it runs. */
const GLOBALS = new Set(['frobGlobal', 'FrobSignal', 'import.meta', 'process', 'require']);
const isGlobal = (name: string): boolean => GLOBALS.has(name);

const read = (content: string, file = 'src/x.ts'): Promise<Analysis> => analyser.analyse({ path: file, content, isNodeModule, isGlobal });

async function usesOf(content: string, file = 'src/x.ts'): Promise<readonly ApiUse[]> {
  const analysis = await read(content, file);
  assert.ok(!('unchecked' in analysis), `${file} was read: ${JSON.stringify(analysis)} for ${content}`);
  return analysis.uses;
}

type Expected = readonly (readonly [key: string, form: ApiUse['form']])[];
type Table = readonly (readonly [code: string, expected: Expected])[];

async function check(table: Table, extensions: readonly string[]): Promise<void> {
  for (const extension of extensions) {
    for (const [code, expected] of table) {
      const uses = await usesOf(code, `src/x${extension}`);
      assert.deepEqual(
        uses.map((use) => [use.key, use.form]),
        expected,
        `${extension}: ${code}`,
      );
      assert.ok(
        uses.every((use) => !use.in_error),
        `${extension}: ${code} has no broken use`,
      );
    }
  }
}

const IMPORT_FORMS: Table = [
  ["import { spin } from 'node:widgets';", [['node:widgets#spin', 'named_import']]],
  ["import { spin as whirl, turn } from 'widgets';", [['node:widgets#spin', 'named_import'], ['node:widgets#turn', 'named_import']]],
  ["export { spin, turn as other } from 'node:widgets';", [['node:widgets#spin', 'reexport'], ['node:widgets#turn', 'reexport']]],
  ["export * from 'node:widgets';", [['node:widgets', 'reexport']]],
  ["export * as gears from 'widgets';", [['node:widgets', 'reexport']]],
  ["import * as ns from 'node:widgets';", [['node:widgets', 'module_import']]],
  ["import widgets from 'widgets';", [['node:widgets', 'module_import']]],
  ["import 'node:widgets';", [['node:widgets', 'module_import']]],
  ["import {} from 'node:widgets';", [['node:widgets', 'module_import']]],
  ["import { default as ns } from 'node:widgets';", [['node:widgets', 'module_import']]],
  ["const { spin, turn: other } = require('node:widgets');", [['node:widgets#spin', 'require'], ['node:widgets#turn', 'require']]],
  ["const { Gear: { make } } = require('widgets');", [['node:widgets#Gear.make', 'require']]],
  ["require('widgets').spin();", [['node:widgets#spin', 'require']]],
  ["const ns = require('node:widgets');", [['node:widgets', 'require']]],
  ["require('node:widgets');", [['node:widgets', 'require']]],
  ["const { ...all } = require('node:widgets');", [['node:widgets', 'require']]],
  ["const { spin } = await import('node:widgets');", [['node:widgets#spin', 'dynamic_import']]],
  ["const ns = await import('widgets');", [['node:widgets', 'dynamic_import']]],
  ["(await import('widgets')).spin();", [['node:widgets#spin', 'dynamic_import']]],
  ["import { spin } from 'node:widgets/promises';", [['node:widgets/promises#spin', 'named_import']]],
  ["require('widgets').promises.spin();", [['node:widgets/promises#spin', 'require']]],
  ["const { promises: { spin } } = require('node:widgets');", [['node:widgets/promises#spin', 'require']]],
  // A part that is a module of its own has one key, however it is taken.
  ["require('widgets').parts.spin();", [['node:widgets/parts#spin', 'require']]],
  ["const { parts: { spin } } = require('node:widgets');", [['node:widgets/parts#spin', 'require']]],
  ["import { parts } from 'node:widgets';", [['node:widgets#parts', 'named_import']]],
  ["import { gear } from 'acme-gears/lib';", [['acme-gears/lib#gear', 'named_import']]],
  ["import { cog } from './cogs.ts';", [['./cogs.ts#cog', 'named_import']]],
  ["import * as ns from '../cogs';", [['../cogs', 'module_import']]],
];

test('every import and require form gives the catalog key and its form', async () => {
  await check(IMPORT_FORMS, EVERY);
});

test('a specifier that is not a literal proves nothing', async () => {
  await check(
    [
      ["const name = 'node:widgets'; require(name);", []],
      ['require(`node:widgets`);', []],
      ["const name = 'node:widgets'; await import(name);", []],
      ['await import(`node:widgets`);', []],
      // It loads nothing. What it uses is a member of the loader, a global where the file declares no `require`.
      ["require.resolve('node:widgets');", [['global#require.resolve', 'member']]],
    ],
    EVERY,
  );
});

test('a literal import() whose promise is handed on names the module and no member of it', async () => {
  await check(
    [
      ["import('node:widgets');", [['node:widgets', 'deferred_import']]],
      ["export const load = () => import('widgets');", [['node:widgets', 'deferred_import']]],
      ["import('widgets').then(run);", [['node:widgets', 'deferred_import']]],
      ["import('widgets').then(() => other.spin());", [['node:widgets', 'deferred_import']]],
      ["const p = import('widgets');\nrun(p);", [['node:widgets', 'deferred_import']]],
      ["await Promise.all([import('widgets')]);", [['node:widgets', 'deferred_import']]],
      ["other().then((w) => w.spin());", []],
      ["const name = 'widgets';\nimport(name).then((w) => w.spin());", []],
    ],
    EVERY,
  );
});

test('what an import() that is not awaited, or createRequire, loads is read as any load is (D-63)', async () => {
  const spin: Expected[number] = ['node:widgets#spin', 'member'];
  const loaded: Expected[number] = ['node:widgets', 'dynamic_import'];
  await check(
    [
      ["import('widgets').then((w) => w.spin());", [loaded, spin]],
      ["import('widgets').then(function (w) { w.spin(); });", [loaded, spin]],
      ["import('widgets').then(w => w.spin());", [loaded, spin]],
      ["import('widgets').then(({ spin }) => spin());", [['node:widgets#spin', 'dynamic_import']]],
      ["import('widgets').catch(fail).finally(done).then((w) => w.spin());", [loaded, spin]],
      ["const p = import('widgets');\n(await p).spin();", [['node:widgets#spin', 'dynamic_import']]],
      ["const p = import('widgets');\nconst w = await p;\nw.spin();", [loaded, spin]],
      ["const p = import('widgets').catch(fail);\np.then((w) => w.spin());", [loaded, spin]],
      ["const [a, w] = await Promise.all([other(), import('widgets')]);\nw.spin();", [loaded, spin]],
      ["const [, { spin }] = await Promise.all([other(), import('widgets')]);", [['node:widgets#spin', 'dynamic_import']]],
      ["Promise.all([other(), import('widgets')]).then(([a, w]) => w.spin());", [loaded, spin]],
      ["const [r] = await Promise.allSettled([import('widgets')]);\nr.value.spin();", [['node:widgets#spin', 'dynamic_import']]],
      ["const [{ value: w }] = await Promise.allSettled([import('widgets')]);\nw.spin();", [loaded, spin]],
      ["import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);\nrequire('widgets').spin();", [['node:module#createRequire', 'named_import'], ['global#import.meta.url', 'member'], ['node:widgets#spin', 'require']]],
      ["import { createRequire as make } from 'module';\nmake(x)('widgets').spin();", [['node:module#createRequire', 'named_import'], ['node:widgets#spin', 'require']]],
    ],
    ['.mjs', '.mts'],
  );
});

test('a type-only import is not a use', async () => {
  await check(
    [
      ["import type { spin } from 'node:widgets';", []],
      ["import type * as ns from 'node:widgets';", []],
      ["import type ns from 'node:widgets';", []],
      ["import { type spin } from 'node:widgets';", []],
      ["export type { spin } from 'node:widgets';", []],
      ["export { type spin } from 'node:widgets';", []],
      ["import type ns = require('node:widgets');", []],
      ["let ns: typeof import('node:widgets');", []],
      ["import { type Gear, spin } from 'node:widgets';", [['node:widgets#spin', 'named_import']]],
      ["import x = require('node:widgets');", [['node:widgets', 'require']]],
    ],
    TYPESCRIPT,
  );
});

test('an imported name of a TypeScript file that no value shows may be a type', async () => {
  const may = async (code: string, file: string): Promise<unknown> =>
    (await usesOf(code, file)).filter(({ form }) => form === 'named_import' || form === 'reexport').map((use) => [use.key, use.maybe_type === true]);
  const code = "import { Gear, spin, turn as whirl } from 'node:widgets';\nlet g: Gear;\nspin(whirl);\n";
  const again = "export { spin } from 'node:widgets';\n";
  const key = (name: string): string => `node:widgets#${name}`;
  for (const extension of TYPESCRIPT) {
    assert.deepEqual(await may(code, `src/x${extension}`), [[key('Gear'), true], [key('spin'), false], [key('turn'), false]], extension);
    assert.deepEqual(await may(again, `src/x${extension}`), [[key('spin'), true]], extension);
  }
  for (const file of ['src/x.js', 'src/x.mjs', 'src/x.cjs', 'src/x.jsx']) {
    assert.deepEqual(await may("import { spin } from 'node:widgets';\n", file), [[key('spin'), false]], file);
    assert.deepEqual(await may(again, file), [[key('spin'), false]], file);
  }
  // A name read in a type, or one that an inner scope declares, is no value of the import.
  for (const inner of ['let s: typeof spin;', 'function f(spin) { spin(); }', 'function f() { const spin = 1; return spin; }']) {
    assert.deepEqual(await may(`import { spin } from 'node:widgets';\n${inner}\n`, 'src/x.ts'), [[key('spin'), true]], inner);
  }
});

test('an imported name of a TypeScript file that types use and no value does is told apart', async () => {
  const typeOnly = async (code: string, file = 'src/x.ts') => (await usesOf(code, file)).filter(({ static_import }) => static_import).map((use) => use.type_only === true);
  for (const [code, expected] of [
    ["import { Gear } from 'widgets';\nlet x: Gear;", [true]],
    ["import { Gear, Cog } from 'widgets';\nlet x: Gear = new Cog();", [true, false]],
    ["import { Gear } from 'widgets';\nlet x: typeof Gear;", [true]],
    ["import { Gear } from 'widgets';\nclass A implements Gear {}", [true]],
    ["import { Gear as G } from 'widgets';\nlet x: G[];", [true]],
    ["import * as w from 'widgets';\nlet x: w.Gear;", [true]],
    ["import w from 'widgets';\nlet x: w.Gear;", [true]],
    ["import { Gear } from 'widgets';\nexport type { Gear };", [true]],
    ["import { Gear } from 'widgets';", [false]],
    ["import { Gear } from 'widgets';\nexport { Gear };", [false]],
    ["import { Gear } from 'widgets';\nlet x: Gear;\nexport { Gear };", [false]],
    ["import { Gear } from 'widgets';\nlet x: Gear;\nrun(Gear);", [false]],
    ["export { Gear } from 'widgets';", [false]],
    // A name that an inner scope declares is not taken for the import.
    ["import { Gear } from 'widgets';\n{ const Gear = 1; let x: Gear; }", [false]],
  ] as const) {
    assert.deepEqual(await typeOnly(code), expected, code);
  }
  assert.deepEqual(await typeOnly("import { Gear } from 'widgets';", 'src/x.js'), [false]);
});

test('a whole import says which members it is used for, where all that is done with it is in sight', async () => {
  const taken = async (code: string) => (await usesOf(code)).find((use) => use.key === 'node:fs' && use.members !== undefined)?.members ?? null;
  const load = "import * as fs from 'node:fs';\n";
  for (const [code, expected] of [
    ['fs.a(); fs.b.c(); fs.a;', ['node:fs#a', 'node:fs#b']],
    ["const { a, b: { c } } = fs; fs['d'];", ['node:fs#a', 'node:fs#b', 'node:fs#d']],
    // A type counts only where no value does.
    ['let x: fs.T = fs.a();', ['node:fs#a']],
    ['let x: fs.T; let y: typeof fs.U;', ['node:fs#T', 'node:fs#U']],
    ['', null],
    ['run(fs);', null],
    ['fs.a(); fs[name];', null],
    ['const { a, ...rest } = fs;', null],
    ['fs.a(); export { fs };', null],
    ['fs.a(); return fs;', null],
  ] as const) {
    assert.deepEqual(await taken(load + code), expected, code);
  }
});

test('a use carries how the code writes it, and whether it is resolved before the code runs', async () => {
  // A missing field reads as null, so that a failure's report holds no undefined value.
  const told = async (code: string): Promise<unknown> => (await usesOf(code)).map((use) => [use.expression ?? null, use.static_import ?? null]);
  assert.deepEqual(await told("import { spin as whirl } from 'node:widgets';"), [['whirl', true]]);
  assert.deepEqual(await told("import * as ns from 'node:widgets';"), [['ns', true]]);
  assert.deepEqual(await told("import 'node:widgets';"), [[null, true]]);
  assert.deepEqual(await told("export { spin } from 'node:widgets';"), [[null, true]]);
  assert.deepEqual(await told("const { spin: whirl } = require('node:widgets');"), [['whirl', false]]);
  assert.deepEqual(await told("const ns = await import('node:widgets');"), [['ns', false]]);
  const [use] = await usesOf("import {\n  spin,\n} from 'node:widgets';\n");
  assert.deepEqual(use?.span, { startLine: 1, startColumn: 2, endLine: 1, endColumn: 6 });
});

test('a .tsx file is not supported and says so', async () => {
  assert.deepEqual(await read("import { spin } from 'node:widgets';", 'src/x.tsx'), { unchecked: 'language_not_supported' });
});

test('the path of a file never changes the answer', async () => {
  const code = "import { spin } from 'node:widgets';";
  const source = await usesOf(code, 'src/x.ts');
  assert.equal(source.length, 1);
  for (const file of ['test/x.ts', 'scripts/x.ts', 'x.config.ts']) assert.deepEqual(await usesOf(code, file), source, file);
});

test('a declaration file holds no use', async () => {
  assert.deepEqual(await usesOf("import { spin } from 'node:widgets';", 'src/x.d.ts'), []);
});

test('a use of a part that is taken through the module says which module is loaded', async () => {
  const loaded = async (code: string): Promise<unknown> => (await usesOf(code)).map((use) => [use.key, use.loaded ?? null]);
  for (const code of [
    "require('widgets').parts.spin();",
    "const { parts: { spin } } = require('node:widgets');",
    "(await import('widgets')).parts.spin();",
  ]) {
    assert.deepEqual(await loaded(code), [['node:widgets/parts#spin', 'node:widgets']], code);
  }
  // A key of the loaded module itself says it already.
  assert.deepEqual(await loaded("require('widgets').spin();"), [['node:widgets#spin', null]]);
  assert.deepEqual(await loaded("import { spin } from 'node:widgets/parts';"), [['node:widgets/parts#spin', null]]);
  // A member of a bound name is taken through the module that the name was bound to.
  assert.deepEqual(await loaded("import * as ns from 'node:widgets';\nns.parts.spin();"), [
    ['node:widgets', null],
    ['node:widgets/parts#spin', 'node:widgets'],
  ]);
});

const NS = "import * as ns from 'node:widgets';\n";
const IMPORTED = ['node:widgets', 'module_import'] as const;
const member = (name: string): readonly [string, ApiUse['form']] => [`node:widgets#${name}`, 'member'];

test('a member of an imported name is a use', async () => {
  await check(
    [
      [`${NS}ns.spin();\nns.Gear.make();`, [IMPORTED, member('spin'), member('Gear.make')]],
      ["import widgets from 'widgets';\nwidgets.spin();", [IMPORTED, member('spin')]],
      ["const ns = require('node:widgets');\nns.spin();\nns.Gear.make();", [['node:widgets', 'require'], member('spin'), member('Gear.make')]],
      [`${NS}ns?.spin();\nns?.Gear?.make();`, [IMPORTED, member('spin'), member('Gear.make')]],
      [`${NS}ns['spin']();\nns?.['Gear'].make();`, [IMPORTED, member('spin'), member('Gear.make')]],
      [`${NS}(ns).spin();\n(ns /* all of it */).turn();`, [IMPORTED, member('spin'), member('turn')]],
      [`${NS}ns.spin().then(go);\nns.Gear[which]();`, [IMPORTED, member('spin'), member('Gear')]],
      [`${NS}const mine = { turn: ns.spin };\nns.speed = 2;`, [IMPORTED, member('spin'), member('speed')]],
      [`${NS}const { spin, Gear: { make } } = ns;`, [IMPORTED, member('spin'), member('Gear.make')]],
      ["import { Gear } from 'node:widgets';\nGear.make();", [['node:widgets#Gear', 'named_import'], member('Gear.make')]],
      [
        "import { promises } from 'node:widgets';\npromises.spin();",
        [['node:widgets#promises', 'named_import'], ['node:widgets/promises#spin', 'member']],
      ],
      [`${NS}ns.promises.spin();`, [IMPORTED, ['node:widgets/promises#spin', 'member']]],
      [`${NS}ns.parts.spin();`, [IMPORTED, ['node:widgets/parts#spin', 'member']]],
      // No module is called `widgets/Gear`.
      ["import widgets from 'widgets';\nwidgets.Gear.make();", [IMPORTED, member('Gear.make')]],
      [`${NS}ns.default.spin();`, [IMPORTED, member('spin')]],
      ["const w = await import('node:widgets');\nw.spin();", [['node:widgets', 'dynamic_import'], member('spin')]],
      ["const d = (await import('widgets')).default;\nd.spin();", [['node:widgets', 'dynamic_import'], member('spin')]],
      ["const Gear = require('widgets').Gear;\nGear.make();", [['node:widgets#Gear', 'require'], member('Gear.make')]],
      ["const { Gear } = require('widgets');\nGear.make();", [['node:widgets#Gear', 'require'], member('Gear.make')]],
      ["import * as gears from 'acme-gears';\ngears.turn();", [['acme-gears', 'module_import'], ['acme-gears#turn', 'member']]],
      // A name that is declared first and assigned later is not proven to be the module.
      ["let u;\nu = require('widgets');\nu.spin();", [['node:widgets', 'require']]],
    ],
    EVERY,
  );
  await check(
    [
      [`${NS}(ns as any).spin();\nns!.turn();\n(ns satisfies object).Gear.make();`, [IMPORTED, member('spin'), member('turn'), member('Gear.make')]],
      ["import ns = require('node:widgets');\nns.spin();", [['node:widgets', 'require'], member('spin')]],
      [`${NS}class Big extends ns.Gear {}`, [IMPORTED, member('Gear')]],
    ],
    TYPESCRIPT,
  );
  // A type assertion in angle brackets leaves a value what `as` leaves it: the same uses, with the same guards.
  const asserted: readonly (readonly [angle: string, as: string])[] = [
    ['(<any>ns).spin();\n(<Tools>ns.gear).turn();', '(ns as any).spin();\n(ns.gear as Tools).turn();'],
    ['(<any>ns) /* why */ .spin();\n(<any> /* why */ ns.gear).turn();', '(ns as any) /* why */ .spin();\n(ns.gear /* why */ as any).turn();'],
    ["(<any>require('widgets')).spin();", "(require('widgets') as any).spin();"],
    ["const w = <any>require('widgets');\nw.spin();", "const w = require('widgets') as any;\nw.spin();"],
    ['if (<unknown>ns.spin) ns.spin();', 'if (ns.spin as unknown) ns.spin();'],
    ["typeof (<any>ns).spin === 'function' && ns.spin();", "typeof (ns as any).spin === 'function' && ns.spin();"],
    ['(<any>ns.spin)?.();', '(ns.spin as any)?.();'],
  ];
  for (const extension of TYPESCRIPT) {
    const read = async (code: string) =>
      (await usesOf(`${NS}${code}`, `src/x${extension}`)).map(({ key, form, guard, expression }) => ({ key, form, guard: guard?.kind, expression }));
    for (const [angle, as] of asserted) assert.deepEqual(await read(angle), await read(as), `${extension}: ${angle}`);
    assert.deepEqual(
      (await read(asserted[0]?.[0] ?? '')).map(({ key }) => key),
      ['node:widgets', 'node:widgets#spin', 'node:widgets#gear.turn'],
      extension,
    );
  }
  const [, spun] = await usesOf(`${NS}ns?.['spin']();`);
  assert.equal(spun?.expression, 'ns.spin');
  assert.equal(spun?.static_import, false);
  assert.deepEqual(spun?.span, { startLine: 1, startColumn: 0, endLine: 1, endColumn: 12 });
});

test('a shadowed name is not the import', async () => {
  /** `inside` shadows `ns` around one member use, and `ns.turn()` after it is still the import's. */
  const shadowed = [
    'function f(ns) { ns.spin(); }',
    'function f(a, { ns }) { ns.spin(); }',
    'function f(...ns) { ns.spin(); }',
    'function f(ns = 1) { ns.spin(); }',
    'const f = (ns) => ns.spin();',
    'const f = ns => ns.spin();',
    'const f = ([ns]) => { ns.spin(); };',
    'const o = { run(ns) { ns.spin(); } };',
    'function f() { const ns = other(); ns.spin(); }',
    'function f() { let { a: ns } = other(); ns.spin(); }',
    'function f() { var [ns] = other(); ns.spin(); }',
    'function f() { ns.spin(); if (go) { var ns = 1; } }',
    '{ const ns = other(); ns.spin(); }',
    'function f() { function ns() {} ns.spin(); }',
    'function f() { class ns {} ns.spin(); }',
    'const f = function ns() { ns.spin(); };',
    'const f = class ns { run() { ns.spin(); } };',
    'try { go(); } catch (ns) { ns.spin(); }',
    'for (const ns of list) ns.spin();',
    'for (const ns in list) { ns.spin(); }',
    'for (let ns = first(); ns; ns = next()) { ns.spin(); }',
    'switch (go) { case 1: const ns = other(); ns.spin(); }',
  ];
  await check(
    shadowed.map((inside) => [`${NS}${inside}\nns.turn();`, [IMPORTED, member('turn')]]),
    EVERY,
  );
  await check(
    [
      ['function f(ns?: Thing) { ns.spin(); }\nns.turn();', [member('turn')]],
      ['namespace Mine { export const a = 1; const ns = other(); ns.spin(); }\nns.turn();', [member('turn')]],
      ['function f() { enum ns { a } ns.spin(); }\nns.turn();', [member('turn')]],
      // A parameter of a type shadows nothing outside that type.
      ['let back: (ns: number) => void;\nns.spin();', [member('spin')]],
      ['function over(ns: string): void;\nns.spin();', [member('spin')]],
    ].map(([code, expected]) => [`${NS}${code as string}`, [IMPORTED, ...(expected as Expected)]]),
    TYPESCRIPT,
  );
  await check(
    [
      // A default value is read where the parameter is not yet shadowing anything of that name.
      [`${NS}function f(x = ns.spin()) {}`, [IMPORTED, member('spin')]],
      // A `require` of the file's own is not the loader.
      ["function require(name) { return name; }\nrequire('node:widgets').spin();", []],
      ["function f(require) { const { spin } = require('node:widgets'); }", []],
      // A name that is given another value is no longer proof.
      ["let w = require('node:widgets');\nw = other();\nw.spin();", [['node:widgets', 'require']]],
      ["var w = require('node:widgets');\nvar w = other();\nw.spin();", [['node:widgets', 'require']]],
      ["let w = require('node:widgets');\n[w] = other();\nw.spin();", [['node:widgets', 'require']]],
      ["let w = require('node:widgets');\nfor (w of list) w.spin();", [['node:widgets', 'require']]],
    ],
    EVERY,
  );
});

test('a computed member proves nothing', async () => {
  await check(
    [
      [`${NS}ns[name]();`, [IMPORTED]],
      [`${NS}ns[\`sp\${name}\`]();`, [IMPORTED]],
      [`${NS}const other = ns;\nother.spin();`, [IMPORTED]],
      [`${NS}const { ...rest } = ns;\nrest.spin();`, [IMPORTED]],
      [`${NS}const mine = { ...ns };\nmine.spin();`, [IMPORTED]],
      [`${NS}use(ns);`, [IMPORTED]],
      [`${NS}value.spin();\nmake().spin();\nthis.ns.spin();`, [IMPORTED]],
      ["require('node:widgets')[name]();", [['node:widgets', 'require']]],
      ["import { spin } from 'node:widgets';\nspin();\nspin();", [['node:widgets#spin', 'named_import']]],
    ],
    EVERY,
  );
});

test('a name in a type position is not a use', async () => {
  await check(
    [
      [`${NS}let turn: typeof ns.spin;`, [IMPORTED]],
      [`${NS}type Turn = typeof ns.spin;\nlet g: ns.Gear;`, [IMPORTED]],
      [`${NS}interface Turns { [ns.key]: string }`, [IMPORTED]],
      [`${NS}const x = y as typeof ns.spin;`, [IMPORTED]],
      [`${NS}list<typeof ns.spin>();`, [IMPORTED]],
      [`${NS}class Big implements ns.Gear {}`, [IMPORTED]],
    ],
    TYPESCRIPT,
  );
});

const global = (name: string): readonly [string, ApiUse['form']] => [`global#${name}`, 'global'];
const PROCESS_FROB = ['node:process#frob', 'global'] as const;

test('an undeclared global the environment has is a use', async () => {
  await check(
    [
      ['frobGlobal();', [global('frobGlobal')]],
      ['export default frobGlobal;', [global('frobGlobal')]],
      ['const mine = frobGlobal;\nrun({ frobGlobal });', [global('frobGlobal'), global('frobGlobal')]],
      ['new FrobSignal();', [global('FrobSignal'), ['global#FrobSignal.new', 'construct']]],
      ['frobGlobal.make();', [global('frobGlobal'), ['global#frobGlobal.make', 'member']]],
      ['globalThis.frobGlobal();', [global('frobGlobal')]],
      ["global['frobGlobal']();", [global('frobGlobal')]],
      ['globalThis.frobGlobal.make();', [global('frobGlobal'), ['global#frobGlobal.make', 'member']]],
      ['const { frobGlobal: mine } = globalThis;', [global('frobGlobal')]],
      ['process.frob();', [PROCESS_FROB]],
      ['globalThis.process.frob;', [PROCESS_FROB]],
      ['const { frob } = process;', [PROCESS_FROB]],
      ['other();\nprocess;\nuse(globalThis);\nglobalThis.other();\nunknown.frobGlobal();', []],
    ],
    EVERY,
  );
  await check(
    [
      ['<FrobSignal />;', [global('FrobSignal')]],
      ['<frobGlobal />;\n<div></div>;', []],
      ["import * as ns from 'node:widgets';\n<ns.Gear></ns.Gear>;", [['node:widgets', 'module_import'], ['node:widgets#Gear', 'member']]],
    ],
    ['.jsx'],
  );
  const [use] = await usesOf('globalThis.frobGlobal();');
  assert.equal(use?.expression, 'globalThis.frobGlobal');
});

test('a declared name is not the global', async () => {
  await check(
    [
      ['function frobGlobal() {}\nfrobGlobal();', []],
      ['const frobGlobal = 1;\nrun(() => frobGlobal);', []],
      ['function f(frobGlobal) { frobGlobal(); }', []],
      ['run(() => frobGlobal());\nvar frobGlobal;', []],
      ['try {} catch (frobGlobal) { frobGlobal(); }', []],
      ["import { frobGlobal } from './cogs';\nfrobGlobal();", [['./cogs#frobGlobal', 'named_import']]],
      ['a.frobGlobal();\nthis.frobGlobal;\nconst o = { frobGlobal: 1 };\nclass A { frobGlobal() {} }', []],
      ['frobGlobal: for (;;) { break frobGlobal; }', []],
      ['const { frobGlobal: mine } = other;', []],
      ['const other = 1;\nexport { other as frobGlobal };', []],
      ["export { other as frobGlobal } from './cogs';", [['./cogs#other', 'reexport']]],
      ['function process() {}\nprocess.frob;', []],
      ['function f(globalThis) { globalThis.frobGlobal(); }', []],
      ["function require() {}\nrequire('node:widgets');", []],
      // Giving a global a value, as a stand-in for one that is missing does, is no use of it.
      ['frobGlobal = mine;\nglobalThis.frobGlobal = mine;\nprocess.frob = mine;', [['node:process#frob', 'global']]],
      [
        "import process from 'node:process';\nprocess.frob;",
        [['node:process', 'module_import'], ['node:process#frob', 'member']],
      ],
    ],
    EVERY,
  );
  await check(
    [
      ['declare const frobGlobal: () => void;\nfrobGlobal();', []],
      ['enum frobGlobal { a }\nfrobGlobal.a;', []],
      ['let t: typeof frobGlobal;\nlet u: frobGlobal;', []],
      ['type T = typeof process.frob;', []],
      ['interface A { [frobGlobal]: string }', []],
    ],
    TYPESCRIPT,
  );
});

test('a member of import.meta is a use of a global', async () => {
  const meta = (name: string): readonly [string, ApiUse['form']] => [`global#import.meta.${name}`, 'member'];
  await check(
    [
      ['import.meta.spin;', [meta('spin')]],
      ["import.meta['spin'];", [meta('spin')]],
      ['const { spin, turn: other } = import.meta;', [meta('spin'), meta('turn')]],
      // The object alone, another name for it and what `new.target` holds are no use.
      ['import.meta;', []],
      ['const m = import.meta;\nm.spin;', []],
      ['function f() { new.target; }', []],
      ['function f() { new.target.spin; }', []],
    ],
    EVERY,
  );
  await check([['(import.meta as any).spin;\nimport.meta!.turn;', [meta('spin'), meta('turn')]]], TYPESCRIPT);

  const guards: readonly (readonly [code: string, kinds: readonly string[]])[] = [
    ['if (import.meta.spin) run();', ['presence']],
    ["typeof import.meta.spin === 'function' && import.meta.spin();", ['presence', 'presence']],
    ['import.meta.spin?.();', ['presence']],
    ['import.meta.spin ?? 1;', ['unread']],
  ];
  for (const extension of EVERY) {
    const file = `src/x${extension}`;
    for (const [code, kinds] of guards) {
      assert.deepEqual((await usesOf(code, file)).map((use) => use.guard?.kind), kinds, `${extension}: ${code}`);
    }
    const [use] = await usesOf('import.meta.spin;', file);
    assert.equal(use?.expression, 'import.meta.spin', extension);
    // An environment that does not have it gives no use of it.
    const without = (name: string): boolean => name !== 'import.meta' && isGlobal(name);
    const content = 'import.meta.spin;\nconst { turn } = import.meta;';
    assert.deepEqual(await analyser.analyse({ path: file, content, isNodeModule, isGlobal: without }), { uses: [] }, extension);
  }
});

test('making an instance is a use beside the use of the class', async () => {
  const instance = (name: string): readonly [string, ApiUse['form']] => [`node:widgets#${name}.new`, 'construct'];
  const signal = instance('Gear');
  const made = [global('FrobSignal'), ['global#FrobSignal.new', 'construct']] as const;
  await check(
    [
      [`${NS}new ns.Gear(1);`, [IMPORTED, member('Gear'), signal]],
      [`${NS}ns.Gear(1);`, [IMPORTED, member('Gear'), signal]],
      [`${NS}new (ns.Gear);`, [IMPORTED, member('Gear'), signal]],
      ["import { Gear } from 'node:widgets';\nnew Gear();", [['node:widgets#Gear', 'named_import'], signal]],
      ["import { Gear as Cog } from 'node:widgets';\nCog();", [['node:widgets#Gear', 'named_import'], signal]],
      ["new (require('widgets').Gear)();", [['node:widgets#Gear', 'require'], signal]],
      ['new FrobSignal;', made],
      ['FrobSignal();', made],
      ['new globalThis.FrobSignal();', made],
      // The instance is of the last name alone.
      ['new FrobSignal.Part();', [global('FrobSignal'), ['global#FrobSignal.Part', 'member'], ['global#FrobSignal.Part.new', 'construct']]],
      [`${NS}new ns.Gear.Part();`, [IMPORTED, member('Gear.Part'), instance('Gear.Part')]],
      // None of these makes an instance.
      ['FrobSignal.from(1);', [global('FrobSignal'), ['global#FrobSignal.from', 'member']]],
      ['x instanceof FrobSignal;', [global('FrobSignal')]],
      ['class A extends FrobSignal {}', [global('FrobSignal')]],
      ['frobGlobal();\nnew.target;', [global('frobGlobal')]],
      [`${NS}ns.spin();`, [IMPORTED, member('spin')]],
      ['function FrobSignal() {}\nnew FrobSignal();\nFrobSignal();', []],
      [`${NS}function f(ns) { new ns.Gear(); }`, [IMPORTED]],
      // The module itself and a part of it are no class of the module.
      ["import Widgets from 'widgets';\nnew Widgets();\nWidgets();", [IMPORTED]],
      ["new (require('widgets'))();", [['node:widgets', 'require']]],
      ["import { Gear } from 'acme-gears';\nnew Gear();\nGear();", [['acme-gears#Gear', 'named_import']]],
    ],
    EVERY,
  );
  await check(
    [
      [`${NS}new ns.Gear<number>();`, [IMPORTED, member('Gear'), signal]],
      [`${NS}(ns.Gear as any)();`, [IMPORTED, member('Gear'), signal]],
      [`${NS}let a: ns.Gear;\ntype T = InstanceType<typeof ns.Gear>;\nlet b: FrobSignal;`, [IMPORTED]],
    ],
    TYPESCRIPT,
  );
  const [, , instanced] = await usesOf(`${NS}new ns.Gear(1);`);
  assert.equal(instanced?.expression, 'ns.Gear');
  assert.equal(instanced?.static_import, false);
  assert.deepEqual(instanced?.span, { startLine: 1, startColumn: 4, endLine: 1, endColumn: 11 });
});

test('a use says what its member was taken of', async () => {
  /** Each use that has something above it, as its key and the keys above it. */
  const above = async (code: string, file: string): Promise<unknown> =>
    (await usesOf(code, file)).flatMap((use) => (use.within === undefined ? [] : [[use.key, use.within.map((holding) => holding.key)]]));
  const a = (name: string): string => `node:widgets#${name}`;
  const table: readonly (readonly [code: string, expected: unknown])[] = [
    [`${NS}ns.a.b.c();`, [[a('a.b.c'), [a('a.b'), a('a')]]]],
    [`${NS}const { a: { b, c } } = ns;`, [[a('a.b'), [a('a')]], [a('a.c'), [a('a')]]]],
    ["const { fast } = require('widgets').spin;", [[a('spin.fast'), [a('spin')]]]],
    ['process.frob.deep;', [['node:process#frob.deep', ['node:process#frob']]]],
    ['globalThis.process.frob.deep;', [['node:process#frob.deep', ['node:process#frob']]]],
    ['frobGlobal.make.deep;', [['global#frobGlobal.make.deep', ['global#frobGlobal.make']]]],
    ['import.meta.spin.deep;', [['global#import.meta.spin.deep', ['global#import.meta.spin']]]],
    // A global is a use already, and so is the module that is loaded.
    [`${NS}ns.spin();\nfrobGlobal();\nfrobGlobal.make();\nglobalThis.frobGlobal.make();\nimport.meta.spin;`, []],
    [`${NS}ns.default.spin();`, []],
    // What is above is looked for among the first eight members.
    [`${NS}ns.a.b.c.d.e.f.g.h.i.j;`, [[a('a.b.c.d.e.f.g.h.i.j'), ['a.b.c.d.e.f.g.h', 'a.b.c.d.e.f.g', 'a.b.c.d.e.f', 'a.b.c.d.e', 'a.b.c.d', 'a.b.c', 'a.b', 'a'].map(a)]]],
  ];
  /** The guard of what stands furthest above the last use: `ns.a`. */
  const guards: readonly (readonly [code: string, kind: string | null])[] = [
    ['ns.a.b();', null],
    ['if (ns.a) ns.a.b();', 'presence'],
    ['ns.a?.b();', 'unread'],
    ["ns.a?.['b'];", 'unread'],
    // Where `ns.a` is missing, taking `b` of it fails: only a `?.` directly after `a` says otherwise.
    ['ns.a.b?.c;', null],
    ['const { a: { b } } = ns;', null],
    ['const { a: { b } = {} } = ns;', 'unread'],
    // A test of the member proves that what holds it is there, in no published form of a test of that.
    ['if (ns.a?.b) ns.a.b();', 'unread'],
  ];
  for (const extension of EVERY) {
    const file = `src/x${extension}`;
    for (const [code, expected] of table) assert.deepEqual(await above(code, file), expected, `${extension}: ${code}`);
    for (const [code, kind] of guards) {
      const use = (await usesOf(`${NS}${code}`, file)).filter((each) => each.within !== undefined).at(-1);
      const furthest = use?.within?.at(-1);
      assert.equal(furthest?.guard === null ? null : furthest?.guard.kind, kind, `${extension}: ${code}`);
    }
    // The `?.` is about the member directly before it.
    const [nearest] = (await usesOf(`${NS}ns.a.b?.c;`, file)).at(-1)?.within ?? [];
    assert.deepEqual([nearest?.key, nearest?.guard], [a('a.b'), { kind: 'unread' }], extension);
  }
  // What one expression reads says so, and two expressions are told apart.
  const reads = async (code: string): Promise<number> =>
    new Set((await usesOf(`${NS}${code}`)).flatMap((use) => (use.within ?? []).map((holding) => holding.read))).size;
  assert.equal(await reads('const { a: { b, c } } = ns;'), 1);
  assert.equal(await reads('ns.a.b.c;'), 1);
  assert.equal(await reads('ns.a.b;\nns.a.b;'), 2);
});

test('without the lists of the environment, a name is neither a global nor a module of Node', async () => {
  const code = 'frobGlobal();\nprocess.frob();';
  const keys = async (input: { isNodeModule(specifier: string): boolean }): Promise<unknown> => {
    const analysis = await analyser.analyse({ path: 'x.ts', content: code, ...input });
    return 'uses' in analysis ? analysis.uses?.map((use) => use.key) : analysis;
  };
  assert.deepEqual(await keys({ isNodeModule }), ['node:process#frob']);
  assert.deepEqual(await keys({ isNodeModule: () => false }), []);
});

test('a use inside broken code is marked', async () => {
  const marked = async (code: string, file?: string): Promise<unknown> => {
    const analysis = await read(code, file);
    assert.equal('unchecked' in analysis ? analysis.unchecked : undefined, 'parse_failed', code);
    return 'uses' in analysis ? analysis.uses?.map((use) => [use.key, use.in_error]) : undefined;
  };
  for (const file of ['x.ts', 'x.mjs']) {
    // The call that is never closed stands inside an error node. What stands before it parses.
    assert.deepEqual(
      await marked(`${NS}ns.spin();\nfrob(ns.turn()`, file),
      [
        ['node:widgets', false],
        ['node:widgets#spin', false],
        ['node:widgets#turn', true],
      ],
      file,
    );
    // A node the parser had to make up lies within the use.
    assert.deepEqual(await marked("require('node:widgets';", file), [['node:widgets', true]], file);
  }
});

test('broken code whose links would go in a circle is still answered', async () => {
  // A wrapper whose missing part has no width stands where what it wraps does.
  for (const code of ['const { a = 1 = b;', '({ a = 1 = b);']) {
    const analysis = await read(`${NS}ns.spin();\n${code}`);
    assert.equal('unchecked' in analysis ? analysis.unchecked : undefined, 'parse_failed', code);
    const spin = analysis.uses?.find((use) => use.key === 'node:widgets#spin');
    assert.equal(spin?.in_error, false, code);
  }
});

test('what cannot be read says why', async () => {
  assert.deepEqual(await read(''), { uses: [] });
  assert.deepEqual(await read(' '.repeat(2_097_152)), { uses: [] });
  assert.deepEqual(await read(' '.repeat(2_097_153)), { unchecked: 'file_too_large' });

  const hurried = createGrammarEngine({ parseTimeoutMs: 0.001 });
  const slow = createUseAnalyser({ engine: hurried, moduleDirs: [path.join(MODULES, 'typescript')] });
  try {
    const content = `${NS}${'ns.spin();\n'.repeat(20_000)}`;
    assert.deepEqual(await slow.analyse({ path: 'x.ts', content, isNodeModule }), { unchecked: 'parse_failed' });
  } finally {
    await slow.dispose();
    await hurried.dispose();
  }
});

test('files read at the same time do not affect each other', async () => {
  const texts = Array.from({ length: 100 }, (_, at) =>
    at % 2 === 0 ? `${NS}function f(ns) {}\nns.spin${String(at)}();` : `const ns = require('widgets');\nns.turn${String(at)}();\nfrobGlobal();`,
  );
  const files = (at: number): string => (at % 3 === 0 ? 'x.mjs' : 'x.ts');
  const alone: Analysis[] = [];
  for (const [at, text] of texts.entries()) alone.push(await read(text, files(at)));
  const fresh = createUseAnalyser({ engine, moduleDirs: [path.join(MODULES, 'typescript'), path.join(MODULES, 'javascript')] });
  try {
    const together = await Promise.all(texts.map((content, at) => fresh.analyse({ path: files(at), content, isNodeModule, isGlobal })));
    assert.deepEqual(together, alone);
  } finally {
    await fresh.dispose();
  }
});

test('a long chain and a deep nest are read as fast as any code', async () => {
  // A pattern that stays open all the way down costs the square of the depth. Each shape is compared with itself at a
  // quarter of the depth, so that the speed of the machine does not matter and one bad shape cannot hide among the rest.
  // The larger depth keeps the tree under 65,535 levels, past which the parsing library's own queries slow down.
  const shapes = [
    [(deep: number) => `ns${'.a'.repeat(deep)};`, 'a member chain', 6_000],
    [(deep: number) => `ns${'!.a'.repeat(deep)};`, 'a chain of assertions', 6_000],
    [(deep: number) => `${'('.repeat(deep)}ns${')'.repeat(deep)}.a;`, 'nested parentheses', 12_000],
    [(deep: number) => `function f(${'{a:'.repeat(deep)}b${'}'.repeat(deep)}) {}\nns.a;`, 'a deep pattern', 4_500],
  ] as const;
  for (const [code, shape, size] of shapes) {
    await assertLinearGrowth(shape, size, async (deep) => assert.equal((await usesOf(`${NS}${code(deep)}`)).length, 2, shape));
  }
  const commented = `${NS}(/* why */ ns).spin();\n(ns /* why */).spin();`;
  await check([[commented, [['node:widgets', 'module_import'], member('spin'), member('spin')]]], EVERY);
});

test('a use in a large file of many scopes is still found', async () => {
  const many = Array.from({ length: 4000 }, (_, at) => `function f${String(at)}(ns) { if (ns) { const a = ns.spin(); } }`).join('\n');
  const uses = await usesOf(`${NS}${many}\nns.turn();`);
  assert.deepEqual(
    uses.map((use) => use.key),
    ['node:widgets', 'node:widgets#turn'],
  );
});

test('work that grows with the square of a file is bounded, and the file is then not read', async () => {
  const numbered = (count: number, line: (at: number) => string): string => Array.from({ length: count }, (_, at) => line(at)).join('');
  // Each shape is about twice over the bound, and small enough to be read without it: the answer alone shows the bound.
  // No time is measured, which would say more about the machine than about the code.
  const shapes = [
    // The chain is copied for each use of the name bound to it.
    [`const a = require('widgets')${'.b'.repeat(6_000)};\n${'a.c;\n'.repeat(6_000)}`, 'many uses of a long chain'],
    // The path into a pattern is copied at each level.
    [`const ${'{a:'.repeat(9_000)}b${'}'.repeat(9_000)} = require('widgets');`, 'a deep pattern'],
    // Each scope on the way to the file's own remembers each name.
    [`${'{'.repeat(10_000)}${numbered(3_000, (at) => `n${String(at)}.x;`)}${'}'.repeat(10_000)}`, 'many names far down'],
  ] as const;
  for (const [code, shape] of shapes) assert.deepEqual(await read(code), { unchecked: 'parse_failed' }, shape);
});

test('what an object pattern holds is told to that pattern and to no other', async () => {
  const members = async (pattern: string): Promise<unknown> => (await usesOf(`${NS}const { ${pattern} } = ns;`))[0]?.members;
  const spin = ['node:widgets#spin'];
  // A rest takes more than the names shown, also before a comment.
  for (const open of ['spin, ...rest', 'spin, ...rest /* why */', 'spin, ...rest // why\n', 'spin, [name]: turn']) {
    assert.equal(await members(open), undefined, open);
  }
  // A rest or a computed name further in says nothing of the pattern around it.
  for (const closed of ['spin: { ...rest }', 'spin: { [name]: turn }', 'spin: [...rest]', 'spin = (...rest) => rest', 'spin = ({ ...rest }) => rest']) {
    assert.deepEqual(await members(closed), spin, closed);
  }
});

test('a name that is declared very often is read, since nothing gathers what it is declared from', async () => {
  const often = Array.from({ length: 40_000 }, (_, at) => `var x = y${String(at)};\n`).join('');
  const uses = await usesOf(`${often}require('widgets').spin();`);
  assert.deepEqual(
    uses.map((use) => use.key),
    ['node:widgets#spin'],
  );
});

test('a name declared in many functions of an ordinary file stays within the bound', async () => {
  const functions = Array.from({ length: 800 }, (_, at) => `function f${String(at)}(x) { const value = x.load${String(at)}(); if (value) { value.run(); } }`);
  const uses = await usesOf(`${NS}${functions.join('\n')}\nns.turn();`, 'src/x.js');
  assert.equal(uses.length, 2);
});

test('the work on a long chain of a global is bounded too', async () => {
  const names = Array.from({ length: 2_000 }, (_, at) => `k${at.toString(36)}`).join(',');
  const chain = `.${'a'.repeat(250)}`.repeat(200);
  for (const base of ['frobGlobal', 'import.meta']) {
    assert.deepEqual(await read(`const {${names}} = ${base}${chain};`), { unchecked: 'parse_failed' }, base);
  }
});

test('every way to write one member or one default export is one use', async () => {
  const used = [IMPORTED, member('spin')];
  await check(
    [
      [`${NS}ns[\`spin\`]();`, used],
      ["import { default as ns } from 'node:widgets';\nns.spin();", used],
      ["const { default: ns } = await import('node:widgets');\nns.spin();", [['node:widgets', 'dynamic_import'], member('spin')]],
      ["export { default as ns } from 'node:widgets';", [['node:widgets', 'reexport']]],
      [`${NS}({ spin: mine } = ns);`, used],
      [`${NS}({ spin } = ns);`, used],
    ],
    EVERY,
  );
  await check(
    [
      ['import . meta . spin;', [['global#import.meta.spin', 'member']]],
      ['const { spin } = import . meta;', [['global#import.meta.spin', 'member']]],
      [`${NS}ns[\`\${name}\`]();`, [IMPORTED]],
    ],
    EVERY,
  );
});

/** The key and the guard's kind of every use after the import of the module, which is used by nothing else. */
async function guardedUses(code: string, file: string): Promise<unknown> {
  return (await usesOf(code, file)).filter((use) => use.form !== 'module_import').map((use) => [use.key, use.guard?.kind ?? null]);
}

async function guardTable(table: readonly (readonly [code: string, expected: unknown])[], extensions: readonly string[] = EVERY): Promise<void> {
  for (const extension of extensions) {
    for (const [code, expected] of table) assert.deepEqual(await guardedUses(code, `src/x${extension}`), expected, `${extension}: ${code}`);
  }
}

const spinKey = (name: string): string => `node:widgets#${name}`;

test('a member that the code says may be missing has a guard of its own that is not read', async () => {
  await guardTable([
    // A default in the pattern takes the member's place, or that of what holds it.
    [`${NS}const { spin = other() } = ns;`, [[spinKey('spin'), 'unread']]],
    [`const { spin: turn = null } = require('widgets');`, [[spinKey('spin'), 'unread']]],
    ['const { spin = x() } = import.meta;', [['global#import.meta.spin', 'unread']]],
    [`${NS}const { Gear: { spin } = {} } = ns;`, [[spinKey('Gear.spin'), 'unread']]],
    // A `?.` after a member that stands above the use.
    [`${NS}ns.Gear?.spin(1);`, [[spinKey('Gear.spin'), 'unread']]],
    [`${NS}ns.Gear?.a.spin;`, [[spinKey('Gear.a.spin'), 'unread']]],
    [`${NS}ns.Gear?.['spin'];`, [[spinKey('Gear.spin'), 'unread']]],
    [`const gear = require('widgets').Gear;\ngear?.spin();`, [[spinKey('Gear'), null], [spinKey('Gear.spin'), 'unread']]],
    ['process.frob?.spin();', [['node:process#frob.spin', 'unread']]],
    ['import.meta.frob?.spin;', [['global#import.meta.frob.spin', 'unread']]],
    // Directly after a module, `import.meta` or a global it says nothing of the member.
    [`${NS}ns?.spin();`, [[spinKey('spin'), null]]],
    [`${NS}ns.default?.spin();`, [[spinKey('spin'), null]]],
    [`require('widgets')?.spin();`, [[spinKey('spin'), null]]],
    ['process?.frob();', [['node:process#frob', null]]],
    ['import.meta?.spin;', [['global#import.meta.spin', null]]],
    ['frobGlobal?.make();', [['global#frobGlobal', null], ['global#frobGlobal.make', null]]],
    ['globalThis.frobGlobal?.make();', [['global#frobGlobal', null], ['global#frobGlobal.make', null]]],
    // Whether the use is what the member holds.
    [`${NS}ns.spin?.fast;`, [[spinKey('spin.fast'), 'unread']]],
    // A read that tests what it assigns.
    [`${NS}ns.spin ??= mine;`, [[spinKey('spin'), 'unread']]],
    [`${NS}ns.spin ||= mine;`, [[spinKey('spin'), 'unread']]],
    ['process.frob &&= mine;', [['node:process#frob', 'unread']]],
    // Any other assignment with an operator reads.
    [`${NS}ns.spin += 1;`, [[spinKey('spin'), null]]],
    [`${NS}ns.spin++;`, [[spinKey('spin'), null]]],
  ]);
});

test('a member that is only written is a use whose guard is not read', async () => {
  const written = [[spinKey('spin'), 'unread']];
  await guardTable([
    [`${NS}ns.spin = mine;`, written],
    [`${NS}(ns.spin) = mine;`, written],
    [`${NS}ns['spin'] = mine;`, written],
    ['import.meta.dirname = mine;', [['global#import.meta.dirname', 'unread']]],
    ['process.frob = mine;\nprocess.other = 1;', [['node:process#frob', 'unread'], ['node:process#other', 'unread']]],
    [`${NS}[ns.spin] = list;`, written],
    [`${NS}[...ns.spin] = list;`, written],
    [`${NS}[ns.spin = 1] = list;`, written],
    [`${NS}({ a: ns.spin } = other);`, written],
    [`${NS}({ a: ns.spin = 1 } = other);`, written],
    [`${NS}for (ns.spin of list) {}`, written],
    [`${NS}ns.Gear.spin = mine;`, [[spinKey('Gear.spin'), 'unread']]],
    ['frobGlobal.make.deep = 1;', [['global#frobGlobal', null], ['global#frobGlobal.make.deep', 'unread']]],
    // The value is read.
    [`${NS}mine = ns.spin;`, [[spinKey('spin'), null]]],
    [`${NS}[ns.spin[0]] = list;`, [[spinKey('spin'), null]]],
  ]);
  await check(
    [
      ["require('widgets').spin = mine;", [['node:widgets#spin', 'require']]],
      // A global that is given a value is no use of it.
      ['globalThis.frobGlobal = mine;', []],
    ],
    EVERY,
  );
});

test('a member far below a known one still says what it was taken of', async () => {
  const [use] = (await usesOf(`${NS}ns.spin${'.a'.repeat(20)};`)).slice(1);
  assert.equal(use?.within?.at(-1)?.key, spinKey('spin'));
  assert.equal(use?.within?.length, 8);
});

test('a use of a global that the file assigns by its name says so', async () => {
  const marked = async (code: string, file: string): Promise<unknown> => (await usesOf(code, file)).map((use) => [use.key, use.assigned === true]);
  const make = 'global#frobGlobal.make';
  const table: readonly (readonly [code: string, expected: unknown])[] = [
    ['frobGlobal = mine;\nfrobGlobal.make();', [['global#frobGlobal', true], [make, true]]],
    ['globalThis.frobGlobal = mine;\nglobalThis.frobGlobal.make();', [['global#frobGlobal', true], [make, true]]],
    ["frobGlobal.make();\nglobal['frobGlobal'] = mine;", [['global#frobGlobal', true], [make, true]]],
    ['frobGlobal ??= mine;', [['global#frobGlobal', true]]],
    ['function f() { frobGlobal = 1; }\nfrobGlobal.make();', [['global#frobGlobal', true], [make, true]]],
    ['({ frobGlobal } = mine);\nfrobGlobal.make();', [['global#frobGlobal', true], [make, true]]],
    // Not a name of the file's own, nor a member of the global.
    ['function f() { let frobGlobal; frobGlobal = 1; }\nfrobGlobal();', [['global#frobGlobal', false]]],
    ['frobGlobal.make = mine;', [['global#frobGlobal', false], [make, false]]],
  ];
  for (const extension of EVERY) {
    for (const [code, expected] of table) assert.deepEqual(await marked(code, `src/x${extension}`), expected, `${extension}: ${code}`);
  }
});
