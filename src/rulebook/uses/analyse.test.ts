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
