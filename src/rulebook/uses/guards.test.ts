/**
 * The availability guards Atlas can prove from the code (PROF-06, RULE-05, D-03; plan 05-17). Every module, member and
 * global here is invented. The real built-in grammars parse the text, and nothing else runs.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';

import { createGrammarEngine } from '../../grammar-engine/index.ts';
import { createUseAnalyser } from './analyse.ts';
import type { ApiUse, UseAnalyser } from './analyse.ts';
import { GUARD_FORMS } from './guards.ts';

const MODULES = path.resolve(import.meta.dirname, '..', '..', '..', 'modules');
const engine = createGrammarEngine();
const analyser: UseAnalyser = createUseAnalyser({ engine, moduleDirs: [path.join(MODULES, 'typescript'), path.join(MODULES, 'javascript')] });
after(async () => {
  await analyser.dispose();
  await engine.dispose();
});

const NODE_MODULES = new Set(['widgets', 'process']);
const isNodeModule = (specifier: string): boolean => NODE_MODULES.has(specifier.replace(/^node:/, ''));
const GLOBALS = new Set(['frobGlobal', 'FrobSignal', 'process', 'require', 'Number']);
const isGlobal = (name: string): boolean => GLOBALS.has(name);

const EXTENSIONS = ['.ts', '.mjs'];

async function usesOf(code: string, file: string): Promise<readonly ApiUse[]> {
  const analysis = await analyser.analyse({ path: file, content: code, isNodeModule, isGlobal });
  assert.ok(!('unchecked' in analysis), `${file} was read: ${JSON.stringify(analysis)} for ${code}`);
  return analysis.uses;
}

/** The guard's kind, or the whole of a version guard, so that a table says the range too. */
const told = (use: ApiUse): string | null => (use.guard === null ? null : use.guard.kind === 'version' ? `version ${use.guard.range}` : use.guard.kind);

const SPIN = 'node:widgets#spin';

/** The guards of the uses of `key` in `code`, in file order. */
async function guards(code: string, file = 'src/x.ts', key = SPIN): Promise<(string | null)[]> {
  return (await usesOf(code, file)).filter((use) => use.key === key).map(told);
}

const NS = "import * as widgets from 'node:widgets';\n";

/** Code after the import, and the guards of the uses of `spin` in it. */
type Table = readonly (readonly [code: string, expected: readonly (string | null)[]])[];

async function check(table: Table, extensions: readonly string[] = EXTENSIONS, preamble = NS, key = SPIN): Promise<void> {
  for (const extension of extensions) {
    for (const [code, expected] of table) {
      assert.deepEqual(await guards(`${preamble}${code}`, `src/x${extension}`, key), expected, `${extension}: ${code}`);
    }
  }
}

const P = 'presence';

test('a type test against function, or that it is not undefined, guards the use', async () => {
  await check([
    ["if (typeof widgets.spin === 'function') { widgets.spin(); }", [P, P]],
    ["if (typeof widgets.spin == 'function') widgets.spin();", [P, P]],
    ['if (typeof widgets.spin !== "undefined") widgets.spin();', [P, P]],
    ["if (typeof widgets.spin != 'undefined') { widgets.spin(); widgets.spin(); }", [P, P, P]],
    ["if (typeof widgets['spin'] === 'function') widgets.spin();", [P, P]],
    ["if (typeof (widgets.spin) === 'function') widgets['spin']();", [P, P]],
  ]);
});

test('a negated type test guards the other branch', async () => {
  await check([
    ["if (typeof widgets.spin !== 'function') { other(); } else { widgets.spin(); }", [P, P]],
    ["if (typeof widgets.spin === 'undefined') {} else widgets.spin();", [P, P]],
    ["if (!(typeof widgets.spin === 'function')) {} else widgets.spin();", [P, P]],
    ["if (typeof widgets.spin !== 'function') { widgets.spin(); } else {}", [P, null]],
    ['if (!widgets.spin) {} else widgets.spin();', [P, P]],
    ["if (!('spin' in widgets)) {} else widgets.spin();", [P]],
  ]);
});

test('a presence test with in, or of the member itself, guards the use', async () => {
  await check([
    ["if ('spin' in widgets) widgets.spin();", [P]],
    ['if (widgets.spin) widgets.spin();', [P, P]],
    ['if ((widgets.spin)) { widgets.spin(); }', [P, P]],
    ['if (widgets.spin) { items.forEach((item) => widgets.spin(item)); }', [P, P]],
    ['if (widgets.spin) { run(function () { widgets.spin(); }); }', [P, P]],
  ]);
});

test('an && chain guards what stands to the right of the test', async () => {
  await check([
    ['widgets.spin && widgets.spin();', [P, P]],
    ['ready && widgets.spin && also && widgets.spin();', [P, P]],
    ['(widgets.spin && ready) && widgets.spin();', [P, P]],
    ["typeof widgets.spin === 'function' && widgets.spin();", [P, P]],
    ['if (ready && widgets.spin) widgets.spin();', [P, P]],
    ["if (ready && 'spin' in widgets && also) { widgets.spin(); }", [P]],
    ['widgets.spin() && widgets.spin;', [null, null]],
  ]);
});

test('a conditional expression and an optional call guard the use', async () => {
  await check([
    ['const x = widgets.spin ? widgets.spin() : fallback();', [P, P]],
    ["const x = typeof widgets.spin === 'function' ? widgets.spin() : 0;", [P, P]],
    ['const x = !widgets.spin ? fallback() : widgets.spin();', [P, P]],
    ['widgets.spin?.();', [P]],
    ['widgets.spin?.(1, 2);', [P]],
    ['const x = widgets.spin ? 1 : widgets.spin();', [P, null]],
  ]);
});

test('an early exit guards the rest of its block', async () => {
  await check([
    ['function run() { if (!widgets.spin) return; widgets.spin(); }', [P, P]],
    ["function run() { if (typeof widgets.spin !== 'function') { throw new Error('no'); } other(); widgets.spin(); }", [P, P]],
    ['for (const x of y) { if (!widgets.spin) continue; widgets.spin(x); }', [P, P]],
    ["while (more()) { if (!('spin' in widgets)) { log(); break; // done\n } widgets.spin(); }", [P]],
    ['switch (x) { case 1: if (!widgets.spin) break; widgets.spin(); }', [P, P]],
    ['if (!widgets.spin || !ready) throw new Error();\nwidgets.spin();', [P, P]],
  ]);
});

test('a use outside the guarded part has no guard', async () => {
  await check([
    ['if (widgets.spin) {} else { widgets.spin(); }', [P, null]],
    ['if (widgets.spin) { widgets.spin(); }\nwidgets.spin();', [P, P, null]],
    ['if (widgets.spin) { function later() { widgets.spin(); } }\nlater();', [P, null]],
    ['if (widgets.spin) { function* later() { widgets.spin(); } }', [P, null]],
    ['function run() { later(); if (!widgets.spin) return; function later() { widgets.spin(); } }', [P, null]],
    ['if (widgets.turn) widgets.spin();', [null]],
    ["if ('turn' in widgets) widgets.spin();", [null]],
    ["if (typeof widgets.turn === 'function') widgets.spin();", [null]],
    ['function run() { if (!widgets.turn) return; widgets.spin(); }', [null]],
    // The exit does not stand on its own in the block, so what follows may run without it.
    ['function run() { if (ready) if (!widgets.spin) return; widgets.spin(); }', [P, null]],
    ['function run() { if (ready) {} else if (!widgets.spin) return; widgets.spin(); }', [P, null]],
    ['function run() { { if (!widgets.spin) return; } widgets.spin(); }', [P, null]],
    ['function run() { if (!widgets.spin) log(); widgets.spin(); }', [P, null]],
    ['function run() { if (!widgets.spin) { return; } }\nwidgets.spin();', [P, null]],
    ['function run() { if (!widgets.spin) { retry(() => { return; }); } widgets.spin(); }', [P, null]],
    ['widgets?.spin();', [null]],
  ]);
});

test('|| guards nothing', async () => {
  await check([
    ['if (widgets.spin || force) widgets.spin();', [P, null]],
    ['widgets.spin || widgets.spin();', [null, null]],
    ['if (ready && (widgets.spin || force)) widgets.spin();', [P, null]],
  ]);
});

test('a global is guarded as far as the test itself can run', async () => {
  const key = 'global#frobGlobal';
  await check(
    [
      ["if (typeof frobGlobal === 'function') frobGlobal();", [P, P]],
      ["if (typeof frobGlobal !== 'undefined') { frobGlobal(); }", [P, P]],
      ["function run() { if (typeof frobGlobal === 'undefined') return; frobGlobal(); }", [P, P]],
      ['if (globalThis.frobGlobal) globalThis.frobGlobal();', [P, P]],
      ['globalThis.frobGlobal?.();', [P]],
      ["if ('frobGlobal' in globalThis) frobGlobal();", [P]],
      // Reading a missing global by its bare name throws, so these protect nothing.
      ['if (frobGlobal) frobGlobal();', [null, null]],
      ['frobGlobal && frobGlobal();', [null, null]],
      ['frobGlobal?.();', [null]],
      ['const x = frobGlobal ? frobGlobal() : 0;', [null, null]],
    ],
    EXTENSIONS,
    '',
    key,
  );
});

test('a require destructuring and a load inside a guard are guarded, and the members of a require are followed', async () => {
  await check(
    [
      ["const w = require('node:widgets');\nif (w.spin) w.spin();", [P, P]],
      ["if (flags && 'spin' in require('node:widgets')) { const { spin } = require('node:widgets'); }", [P]],
      ["const w = require('node:widgets');\nif (typeof w.spin === 'function') { const { spin } = w; }", [P, P]],
    ],
    ['.ts', '.cjs'],
    '',
  );
  await check([["const { spin } = require('node:widgets');\nif (spin) spin();", [null]]], ['.cjs'], '');
});

test('a static named import has no guard whatever surrounds its uses', async () => {
  const code = "import { spin } from 'node:widgets';\nif (typeof spin === 'function') { spin(); }\nspin?.();";
  for (const extension of EXTENSIONS) {
    const uses = await usesOf(code, `src/x${extension}`);
    assert.deepEqual(
      uses.map((use) => [use.key, use.static_import, told(use)]),
      [[SPIN, true, null]],
      extension,
    );
  }
});

test('a shadowed name in the test does not guard', async () => {
  for (const code of [
    'function run(w) { if (w.spin) widgets.spin(); }\nimport * as w from "node:widgets";',
    'function run(widgets) { if (widgets.turn) {} }\nif (other) widgets.spin();',
  ]) {
    const uses = await usesOf(`${NS}${code}`, 'src/x.ts');
    assert.deepEqual(
      uses.filter((use) => use.key === SPIN).map((use) => use.guard?.kind === P),
      [false],
      code,
    );
  }
});

test('deeply nested tests are read as fast as any code', async () => {
  // A pattern that waits for a part behind a deep one, and a list that is walked for every node, both cost the square
  // of the depth: many seconds at these sizes, not a moment.
  const deep = 20_000;
  const shapes = [
    [`widgets.spin${' && widgets.spin'.repeat(deep)};`, 'an && chain'],
    [`${'('.repeat(deep)}x${' ? y : z)'.repeat(deep)}; widgets.spin();`, 'conditionals nested in the test'],
    [`${'x ? y : '.repeat(deep)}widgets.spin();`, 'conditionals nested in the alternative'],
    [`${'x ? '.repeat(deep)}widgets.spin()${' : y'.repeat(deep)};`, 'conditionals nested in the consequence'],
    [`${'if (widgets.spin) { '.repeat(deep)}widgets.spin();${' }'.repeat(deep)}`, 'nested if blocks'],
  ] as const;
  const started = performance.now();
  for (const [code, shape] of shapes) assert.ok((await guards(`${NS}${code}`)).length > 0, shape);
  assert.ok(performance.now() - started < 12_000);
});

/** One case that the form does not cover, for each published form. */
const NEAR_MISSES: Readonly<Record<string, string>> = {
  type_function: "if (typeof widgets.spin === 'object') widgets.spin();",
  type_defined: "if (typeof widgets.spin === 'undefined') widgets.spin();",
  in_test: "if ('spin' in other) widgets.spin();",
  member_test: 'if (widgets.turn) widgets.spin();',
  and_chain: 'widgets.spin || widgets.spin();',
  conditional: 'widgets.spin ? fallback() : widgets.spin();',
  optional_call: 'widgets?.spin();',
  early_exit: 'function run() { if (!widgets.spin) log(); widgets.spin(); }',
};

const PREAMBLE = `${NS}import semver from 'semver';\n`;

test('every published form has a case that it guards and a near miss that it does not', async () => {
  assert.ok(GUARD_FORMS.length >= 8, 'the list holds the forms');
  assert.deepEqual(GUARD_FORMS.map((form) => form.id).sort(), Object.keys(NEAR_MISSES).sort());
  for (const { id, title, example } of GUARD_FORMS) {
    assert.ok(title.length > 0, id);
    for (const extension of EXTENSIONS) {
      const covered = await guards(`${PREAMBLE}${example}`, `src/x${extension}`);
      assert.ok(covered.length > 0 && covered.every((guard) => guard !== null && guard !== 'unread'), `${id}: ${JSON.stringify(covered)}`);
      const missed = await guards(`${PREAMBLE}${NEAR_MISSES[id] as string}`, `src/x${extension}`);
      const last = missed.at(-1);
      assert.ok(last === null || last === 'unread', `${id} near miss: ${JSON.stringify(missed)}`);
    }
  }
});
