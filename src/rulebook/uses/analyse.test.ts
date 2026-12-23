/**
 * The uses the code itself proves (RULE-05, RULE-06, D-06, D-49; plan 05-12). Every module, package and name here is
 * invented. The real built-in grammars parse the text, and nothing else runs.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';

import { createGrammarEngine } from '../../grammar-engine/index.ts';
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
const NODE_MODULES = new Set(['widgets', 'widgets/promises', 'process']);
const isNodeModule = (specifier: string): boolean => NODE_MODULES.has(specifier.replace(/^node:/, ''));

const TYPESCRIPT = ['.ts', '.mts', '.cts'];
const EVERY = [...TYPESCRIPT, '.js', '.mjs', '.cjs', '.jsx'];

const read = (content: string, file = 'src/x.ts'): Promise<Analysis> => analyser.analyse({ path: file, content, isNodeModule });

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
      ["require.resolve('node:widgets');", []],
      ["import('node:widgets');", []],
    ],
    EVERY,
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
      [`${NS}ns.default.spin();`, [IMPORTED, member('spin')]],
      ["const w = await import('node:widgets');\nw.spin();", [['node:widgets', 'dynamic_import'], member('spin')]],
      ["const d = (await import('widgets')).default;\nd.spin();", [['node:widgets', 'dynamic_import'], member('spin')]],
      ["const Gear = require('widgets').Gear;\nGear.make();", [['node:widgets#Gear', 'require'], member('Gear.make')]],
      ["const { Gear } = require('widgets');\nGear.make();", [['node:widgets#Gear', 'require'], member('Gear.make')]],
      ["import * as gears from 'acme-gears';\ngears.turn();", [['acme-gears', 'module_import'], ['acme-gears#turn', 'member']]],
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
      [`${NS}ns[\`spin\`]();`, [IMPORTED]],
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

test('a use in a large file of many scopes is still found', async () => {
  const many = Array.from({ length: 4000 }, (_, at) => `function f${String(at)}(ns) { if (ns) { const a = ns.spin(); } }`).join('\n');
  const uses = await usesOf(`${NS}${many}\nns.turn();`);
  assert.deepEqual(
    uses.map((use) => use.key),
    ['node:widgets', 'node:widgets#turn'],
  );
});
