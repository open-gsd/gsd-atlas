/**
 * The availability guards Atlas can prove from the code (PROF-06, RULE-05, D-03; plan 05-17). Every module, member and
 * global here is invented. The real built-in grammars parse the text, and nothing else runs.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';

import { createGrammarEngine } from '../../grammar-engine/index.ts';
import { assertLinearGrowth } from '../../test-kit/index.ts';
import { availabilityOver } from '../node-range.ts';
import type { Availability } from '../node-range.ts';
import { createUseAnalyser } from './analyse.ts';
import type { ApiUse, UseAnalyser } from './analyse.ts';
import { GUARD_FORMS } from './guards.ts';
import { guardedRange } from './node-runtime.ts';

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

/** A compared version as a table writes it: the range's version, without the places that stand for "all of it". */
const written = (range: string | null): string => (range === null ? '?' : range.replace(/^>=|(\.999999)+$/g, ''));

/**
 * The guard's kind, or the whole of a version guard, so that a table says the range too. Without a guard, what the file
 * compares the running version with, which the policy weighs.
 */
const told = (use: ApiUse): string | null => {
  if (use.guard !== null) return use.guard.kind === 'version' ? `version ${use.guard.range}` : use.guard.kind;
  return use.versions === undefined ? null : `compared ${use.versions.map(written).join(' ')}`;
};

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
    ["if (typeof widgets.spin !== 'function') { widgets.spin(); } else {}", [P, U]],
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
    // Neither side asks: the left calls the API, and the right is the value of the chain.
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
    ['const x = widgets.spin ? 1 : widgets.spin();', [P, U]],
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

test('a use outside the guarded part is advice where the file tests for the member, and has no guard where not', async () => {
  await check([
    ['if (widgets.spin) {} else { widgets.spin(); }', [P, U]],
    ['if (widgets.spin) { widgets.spin(); }\nwidgets.spin();', [P, P, U]],
    ['if (widgets.spin) { function later() { widgets.spin(); } }\nlater();', [P, U]],
    ['if (widgets.spin) { function* later() { widgets.spin(); } }', [P, U]],
    ['function run() { later(); if (!widgets.spin) return; function later() { widgets.spin(); } }', [P, U]],
    ['if (widgets.turn) widgets.spin();', [null]],
    ["if ('turn' in widgets) widgets.spin();", [null]],
    ["if (typeof widgets.turn === 'function') widgets.spin();", [null]],
    ['function run() { if (!widgets.turn) return; widgets.spin(); }', [null]],
    // The exit does not stand on its own in the block, so what follows may run without it.
    ['function run() { if (ready) if (!widgets.spin) return; widgets.spin(); }', [P, U]],
    ['function run() { if (ready) {} else if (!widgets.spin) return; widgets.spin(); }', [P, U]],
    ['function run() { { if (!widgets.spin) return; } widgets.spin(); }', [P, U]],
    ['function run() { if (!widgets.spin) log(); widgets.spin(); }', [P, U]],
    ['function run() { if (!widgets.spin) { return; } }\nwidgets.spin();', [P, U]],
    ['function run() { if (!widgets.spin) { retry(() => { return; }); } widgets.spin(); }', [P, U]],
    ['widgets?.spin();', [null]],
  ]);
});

test('|| guards nothing', async () => {
  await check([
    ['if (widgets.spin || force) widgets.spin();', [P, U]],
    // A fallback is a test in a form Atlas does not read.
    ['widgets.spin || widgets.spin();', [U, U]],
    ['const run = widgets.spin ?? fallback;', [U]],
    ['!widgets.spin || widgets.spin();', [P, U]],
    ['if (ready && (widgets.spin || force)) widgets.spin();', [P, U]],
  ]);
});

const SEMVER = `${NS}import semver from 'semver';\n`;

test('a semver test of the running version, or a major comparison, gives the range', async () => {
  await check(
    [
      ["if (semver.gte(process.versions.node, '24.9.0')) widgets.spin();", ['version >=24.9.0']],
      ["if (semver.satisfies(process.versions.node, '>=24.9.0')) widgets.spin();", ['version >=24.9.0']],
      ["if (semver.gte(globalThis.process.versions.node, \"24.9.0\",)) widgets.spin();", ['version >=24.9.0']],
      ["if (Number(process.versions.node.split('.')[0]) >= 25) widgets.spin();", ['version >=25.0.0']],
      ["semver.gte(process.versions.node, '24.9.0') && widgets.spin();", ['version >=24.9.0']],
      ["const done = semver.gte(process.versions.node, '24.9.0') ? widgets.spin() : 0;", ['version >=24.9.0']],
      ["if (!semver.gte(process.versions.node, '24.9.0')) {} else widgets.spin();", ['version >=24.9.0']],
      ["function run() { if (!semver.gte(process.versions.node, '24.9.0')) return; widgets.spin(); }", ['version >=24.9.0']],
      ["if (semver.gte(process.versions.node, '24.9.0')) {} else widgets.spin();", ['compared 24.9.0']],
      ["if (semver.gte(process.versions.node, '24.9.0')) {}\nwidgets.spin();", ['compared 24.9.0']],
      // A test of the member says more than any version does.
      ["if (semver.gte(process.versions.node, '24.9.0')) { if (widgets.spin) widgets.spin(); }", [P, P]],
    ],
    EXTENSIONS,
    SEMVER,
  );
  await check(
    [
      ["const semver = require('semver');\nif (semver.gte(process.versions.node, '24.9.0')) widgets.spin();", ['version >=24.9.0']],
      ["const { gte } = require('semver');\nif (gte(process.versions.node, '24.9.0')) widgets.spin();", ['version >=24.9.0']],
    ],
    ['.ts', '.cjs'],
  );
  await check(
    [
      ["import { satisfies as ok } from 'semver';\nif (ok(process.versions.node, '^24.9.0')) widgets.spin();", ['version >=24.9.0 <25.0.0-0']],
      ["import semver from 'semver';\nimport proc from 'node:process';\nif (semver.gte(proc.versions.node, '24.9.0')) widgets.spin();", ['version >=24.9.0']],
    ],
    EXTENSIONS,
  );
});

/** Whether an API added in `added` is in every version that the repository allows and the guard lets through. */
async function covered(test_: string, added: string, engines: string): Promise<Availability> {
  const uses = await usesOf(`${SEMVER}${test_} widgets.spin();`, 'src/x.ts');
  const guard = uses.find((use) => use.key === SPIN)?.guard;
  assert.ok(guard?.kind === 'version', test_);
  return availabilityOver({ added: [added], removed: [], engines: guardedRange(engines, guard.range) });
}

test('a version guard below the added version is not enough', async () => {
  const engines = '>=24.4.0';
  assert.deepEqual(availabilityOver({ added: ['24.9.0'], removed: [], engines }), { state: 'absent', lacking: ['>=24.4.0 <24.9.0'] });
  assert.deepEqual(await covered("if (semver.gte(process.versions.node, '24.9.0'))", '24.9.0', engines), { state: 'present' });
  assert.deepEqual(await covered("if (semver.gte(process.versions.node, '24.6.0'))", '24.9.0', engines), {
    state: 'absent',
    lacking: ['>=24.6.0 <24.9.0'],
  });
});

test('nested version guards count together, in either order', async () => {
  for (const [outer, inner] of [
    ['24.9.0', '24.1.0'],
    ['24.1.0', '24.9.0'],
  ] as const) {
    const code = `if (semver.gte(process.versions.node, '${outer}')) { if (semver.gte(process.versions.node, '${inner}'))`;
    const uses = await usesOf(`${SEMVER}${code} widgets.spin(); }`, 'src/x.ts');
    const guard = uses.find((use) => use.key === SPIN)?.guard;
    assert.ok(guard?.kind === 'version', code);
    assert.deepEqual(availabilityOver({ added: ['24.9.0'], removed: [], engines: guardedRange('>=24.4.0', guard.range) }), { state: 'present' }, code);
  }
});

test('the range that reaches a guarded use', () => {
  assert.equal(guardedRange('>=24.4.0', '>=25.0.0'), '>=24.4.0 >=25.0.0');
  assert.equal(guardedRange('^22.0.0 || >=24.4.0', '>=24.9.0'), '>=24.4.0 >=24.9.0');
  assert.equal(guardedRange('<20.0.0', '>=25.0.0'), null);
  assert.equal(guardedRange('not a range', '>=25.0.0'), null);
});

const U = 'unread';

test('a version test in no published form is a comparison, with what it names', async () => {
  await check(
    [
      ["if (semver.gte(process.versions.node, '25')) widgets.spin();", ['compared 25']],
      ['if (semver.gte(process.versions.node, MIN)) widgets.spin();', ['compared ?']],
      ["if (semver.satisfies(process.versions.node, 'newest')) widgets.spin();", ['compared ?']],
      ["if (semver.satisfies(process.versions.node, '>=24.9.0', options)) widgets.spin();", ['compared 24.9.0']],
      ["if (semver.gte(process.version, '24.9.0')) widgets.spin();", ['compared 24.9.0']],
      ["if (process.version >= 'v24.9.0') widgets.spin();", ['compared 24.9.0']],
      ["if (process.version.slice(1) >= '24') widgets.spin();", ['compared 24']],
      ["if (semver.lt(process.versions.node, '24.9.0')) {} else widgets.spin();", ['compared 24.9.0']],
      ["if (Number(process.versions.node.split('.')[0]) > 24) widgets.spin();", ['compared 25']],
      ['function run() { if (major(process.versions.node) < 25) return; widgets.spin(); }', ['compared 25']],
      ['const Number = String;\nif (Number(process.versions.node.split(\'.\')[0]) >= 25) widgets.spin();', ['compared 25']],
    ],
    EXTENSIONS,
    SEMVER,
  );
  await check(
    [["import semver from './semver.ts';\nif (semver.gte(process.versions.node, '24.9.0')) widgets.spin();", ['compared 24.9.0']]],
    EXTENSIONS,
  );
});

test('a test stored in a variable, and destructured version numbers, are read', async () => {
  await check([
    ["const has = typeof widgets.spin === 'function';\nif (has) widgets.spin();", [P, U]],
    ['const has = widgets.spin;\nif (!has) {} else widgets.spin();', [U, U]],
    ["const [major] = process.versions.node.split('.').map(Number);\nif (major >= 25) widgets.spin();", ['compared 25']],
    ["const full = process.versions.node;\nconst first = full.split('.')[0];\nif (first >= 25) widgets.spin();", ['compared 25']],
    ['const { node } = process.versions;\nif (node > oldest) widgets.spin();', ['compared ?']],
    ['if (features.spinSupported) widgets.spin();', [null]],
  ]);
});

test('a comparison of the version names the newest version it says, on whichever side it stands', async () => {
  const major = "const major = Number(process.versions.node.split('.')[0]);\n";
  const spin = '\nwidgets.spin();';
  const forms: readonly (readonly [string, string | null])[] = [
    ['major < 22', '22'],
    ['major <= 21', '22'],
    ['major > 21', '22'],
    ['major >= 22', '22'],
    ['major === 22', '22'],
    ['major != 22', '22'],
    ['22 > major', '22'],
    ['21 >= major', '22'],
    ['21 < major', '22'],
    ['22 <= major', '22'],
    ["process.version < 'v22.3'", '22.3'],
    ["process.version > 'v22.3.0'", '22.3.1'],
    ["semver.satisfies(process.version, '>=18 <22')", '22 18.0.0 <22.0.0-0'],
    ["semver.satisfies(process.version, '<=21')", '22 <22.0.0-0'],
    ["semver.satisfies(process.version, '^18.0.0 || ^22.12.0')", '18.0.0 <19.0.0-0||>=22.12.0 <23.0.0-0'],
    ["semver.cmp(process.version, '>=', '22.1.0')", '22.1.0'],
    ["atLeast(process.versions.node, 22)", '22'],
    ["atLeast(process.versions.node, '22.3.0', options)", '22.3.0'],
    // A version that is written as text compares, whichever way the other side came to the call.
    ["atLeast(other.version, '22.0.0')", '22.0.0'],
    ["process.version.startsWith('v22.')", '22'],
    ['[18, 22].includes(major)', '22 18'],
    // Nothing is named, so nothing is compared.
    ['send(process.version)', null],
    ['path.join(dir, process.version)', null],
    ["process.version !== ''", null],
    ["process.version === 'unknown'", null],
    ["typeof process.version === 'string'", null],
    ['process.versions.node !== undefined', null],
    ['process.versions.bun >= 1', null],
    ['process.versions.modules >= 127', null],
    ['send({ node: process.version }, 22)', null],
    // A number that cannot be read.
    ['major < MIN', '?'],
    ['major < pkg.minimum', '?'],
    ['major >= oldest + 1', '?'],
    ['process.version === latest', '?'],
    ['semver.gte(process.version, pkg.engines.node)', '?'],
  ];
  for (const [form, expected] of forms) {
    const code = `${NS}${SEMVER.slice(NS.length)}${major}export const x = ${form};${spin}`;
    assert.deepEqual(await guards(code), [expected === null ? null : `compared ${expected}`], form);
  }
  // Every comparison of the file is kept, and the number through a declared constant is read.
  assert.deepEqual(await guards(`${NS}${major}const MIN = 18;\nif (major < MIN || major === 22) stop();${spin}`), ['compared 22 18']);
  assert.deepEqual(await guards(`${NS}${major}switch (major) { case 18: case 22: break; }${spin}`), ['compared 22 18']);
});

test('a member that is the last side of && in a value that is kept or returned is asked about', async () => {
  await check([
    ['const h = !!(widgets && widgets.spin); if (h) widgets.spin();', [P, U]],
    ['const h = !(ready && also && widgets.spin);\nwidgets.spin();', [P, U]],
    ['const load = process && widgets.spin;\nwidgets.spin();', [U, U]],
    ['const native = opts.native && widgets.spin;\nwidgets.spin();', [U, U]],
    ['let load; load = ready && (also && widgets.spin);\nwidgets.spin();', [U, U]],
    ['function has() { return !!(widgets && widgets.spin); }\nwidgets.spin();', [P, U]],
    ['const has = () => widgets && widgets.spin;\nwidgets.spin();', [U, U]],
    ['const all = { spin: ready && widgets.spin };\nwidgets.spin();', [U, U]],
    ['this.spin = ready && widgets.spin;\nwidgets.spin();', [U, U]],
    // A member that is called there is used there, and a value that is not kept asks nothing.
    ['const out = opts.native && widgets.spin();\nwidgets.spin();', [null, null]],
    ['return opts.native && widgets.spin();', [null]],
    ['run(opts.native && widgets.spin);\nwidgets.spin();', [null, null]],
    ['const t = ready && widgets.turn;\nwidgets.spin();', [null]],
    ['const t = widgets.spin && ready;\nwidgets.spin();', [P, U]],
  ]);
});

test('a helper function cannot be read', async () => {
  await check([
    ["function supported() { return 'spin' in widgets; }\nif (supported()) widgets.spin();", [U]],
    ["const able = () => typeof widgets.spin === 'function';\nif (able()) widgets.spin();", [P, U]],
    ["import { hasSpin } from './detect.ts';\nif (hasSpin()) widgets.spin();", [null]],
    ["import { canUse } from './detect.ts';\nif (canUse('spin')) widgets.spin();", [U]],
    ["import { canUse } from './detect.ts';\nif (canUse('spinner')) widgets.spin();", [null]],
    ["import { canUse } from './detect.ts';\nif (canUse(wanted)) widgets.spin();", [null]],
    ['function run() { if (!supports(widgets)) return; widgets.spin(); }', [null]],
    // Nothing in this condition is about the API.
    ["import { ready } from './detect.ts';\nif (ready()) widgets.spin();", [null]],
  ]);
});

test('a parent of the member, a switch and a loop are unread, and a computed name asks for no member that no string names', async () => {
  await check([
    ['if (widgets[name]) widgets.spin();', [null]],
    ['if (name in widgets) widgets.spin();', [null]],
    ["if (Object.hasOwn(widgets, 'spin')) widgets.spin();", [U]],
    ["switch (typeof widgets.spin) { case 'function': widgets.spin(); }", [P, U]],
    ['while (widgets.spin) { widgets.spin(); }', [U, U]],
    ["for (; 'spin' in widgets; ) widgets.spin();", [U]],
  ]);
  await check(
    [
      ['if (widgets.Gear) widgets.Gear.make();', [U]],
      ["if (typeof widgets.Gear === 'function') widgets.Gear.make();", [U]],
      ['if (widgets.Cog) widgets.Gear.make();', [null]],
    ],
    EXTENSIONS,
    NS,
    'node:widgets#Gear.make',
  );
});

test('a try around a use is unread, where something catches', async () => {
  await check([
    ['try { widgets.spin(); } catch { other(); }', [U]],
    ['try { if (ready) { widgets.spin(); } } catch (error) {} finally {}', [U]],
    ['try { run(() => widgets.spin()); } catch {}', [U]],
    ['try { widgets.spin(); } finally { close(); }', [null]],
    ['try { other(); } catch { widgets.spin(); }', [null]],
    ['try { function later() { widgets.spin(); } } catch {}', [null]],
    ['try {} catch {}\nwidgets.spin();', [null]],
  ]);
  await check([["try { require('node:widgets'); } catch {}", [U]]], ['.ts', '.cjs'], '', 'node:widgets');
  await check([['try { frobGlobal(); } catch {}', [U]]], EXTENSIONS, '', 'global#frobGlobal');
});

test('no condition around the use gives no guard', async () => {
  await check([
    ['widgets.spin();', [null]],
    ['if (ready) widgets.spin();', [null]],
    ['if (other.turn) widgets.spin();', [null]],
    ["if (process.platform === 'linux') widgets.spin();", [null]],
    ['const enabled = settings.turn;\nif (enabled) widgets.spin();', [null]],
    ['ready && widgets.spin();', [null]],
    // Another member of the module, called or kept, is about that member.
    ['if (widgets.turn()) widgets.spin();', [null]],
    ['if (widgets.turn.length > 0) widgets.spin();', [null]],
    ["const turned = widgets['turn']();\nif (turned) widgets.spin();", [null]],
  ]);
});

test('a read made for a test that Atlas does not read is unread, not a use without a guard', async () => {
  await check([
    ['if (widgets.spin !== undefined) widgets.spin();', [P, U]],
    ['if (widgets.spin == null) {} else widgets.spin();', [P, U]],
    ['if (undefined !== widgets.spin) widgets.spin();', [P, U]],
    ['if (isFunction(widgets.spin)) widgets.spin();', [U, U]],
    ['if (check(other, widgets.spin)) widgets.spin();', [U, U]],
    ['const { spin } = widgets;\nif (spin) spin();', [U]],
    ['const { spin: turn } = widgets;\nif (turn) turn();', [U]],
    ["const has = widgets.spin;\nif (typeof has === 'function') has();", [U]],
    ['const has = widgets.spin;\nif (!has) {}', [U]],
  ]);
  await check([["const { spin } = require('node:widgets');\nif (spin) spin();", [U]]], ['.ts', '.cjs'], '');
  // None of these reads is made to test the member.
  await check([
    ['run(widgets.spin);', [null]],
    ['const { spin } = widgets;\nspin();', [null]],
    ['const has = widgets.spin;\nrun(has);', [null]],
    ['const size = widgets.spin;\nif (count > size) done();', [null]],
    ['const made = widgets.spin();\nif (made) done();', [null]],
    ['if (check(widgets.spin())) done();', [null]],
    ['if (widgets.spin(other.turn)) done();', [null]],
  ]);
});

test('a test of the module is no test of its members', async () => {
  await check([
    ['if (widgets) widgets.spin();', [null]],
    ['if (check(widgets)) widgets.spin();', [null]],
    ['if (Object.keys(widgets).length) widgets.spin();', [null]],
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
  // of the depth. Each shape is compared with itself at a quarter of the depth, so that the speed of the machine does not
  // matter and one bad shape cannot hide among the rest.
  const shapes = [
    [(deep: number) => `widgets.spin${' && widgets.spin'.repeat(deep)};`, 'an && chain'],
    [(deep: number) => `${'('.repeat(deep)}x${' ? y : z)'.repeat(deep)}; widgets.spin();`, 'conditionals nested in the test'],
    [(deep: number) => `${'x ? y : '.repeat(deep)}widgets.spin();`, 'conditionals nested in the alternative'],
    [(deep: number) => `${'x ? '.repeat(deep)}widgets.spin()${' : y'.repeat(deep)};`, 'conditionals nested in the consequence'],
    [(deep: number) => `${'if (widgets.spin) { '.repeat(deep)}widgets.spin();${' }'.repeat(deep)}`, 'nested if blocks'],
  ] as const;
  for (const [code, shape] of shapes) {
    await assertLinearGrowth(shape, 4_000, async (deep) => assert.ok((await guards(`${NS}${code(deep)}`)).length > 0, shape));
  }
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
  version_gte: "if (semver.gte(process.versions.node, '25')) widgets.spin();",
  version_satisfies: 'if (semver.satisfies(process.versions.node, wanted)) widgets.spin();',
  version_major: "if (Number(process.versions.node.split('.')[0]) > 24) widgets.spin();",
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
      assert.ok(last === null || last === 'unread' || last?.startsWith('compared'), `${id} near miss: ${JSON.stringify(missed)}`);
    }
  }
});

test('an exit that belongs to a nested statement does not guard what follows the if', async () => {
  await check([
    ['function run(a) { if (!widgets.spin) for (const x of a) { break; } widgets.spin(); }', [P, U]],
    ['function run(a) { if (!widgets.spin) if (a) { return; } widgets.spin(); }', [P, U]],
    ['function run(a) { if (!widgets.spin) while (a) { a--; continue; } widgets.spin(); }', [P, U]],
  ]);
});

test('asking whether a member is there is no use of it', async () => {
  await check([
    ['export const has = !widgets.spin;', [P]],
    ['export const has = !!widgets.spin;', [P]],
    ['export const has = Boolean(widgets.spin);', [P]],
    ['export const has = widgets.spin !== void 0;', [P]],
    ['export const has = null == widgets.spin;', [P]],
    ['export const has = widgets.spin instanceof Function;', [P]],
    ['it.runIf(widgets.spin);', [P]],
    ['assert.ok(widgets.spin);\nwidgets.spin();', [P, U]],
    // A name of the file's own is not the global `Boolean`.
    ['const Boolean = String;\nexport const has = Boolean(widgets.spin);', [null]],
    // A read of a member below it needs it.
    ['export const has = !widgets.spin.length;', []],
  ]);
  await check(
    [
      // Reading a missing global by its bare name throws, however it is asked.
      ['export const has = !frobGlobal;', [null]],
      ['export const has = frobGlobal !== undefined;', [null]],
      ['export const has = Boolean(frobGlobal);', [null]],
      ['export const has = !!globalThis.frobGlobal;', [P]],
    ],
    EXTENSIONS,
    '',
    'global#frobGlobal',
  );
  // A module that is missing fails where it is loaded, so asking for it protects nothing.
  await check([["export const has = !require('node:widgets');", [null]]], ['.ts', '.cjs'], '', 'node:widgets');
});

test('process.exit ends a block as return does', async () => {
  await check([
    ['if (!widgets.spin) process.exit(1);\nwidgets.spin();', [P, P]],
    ['if (!widgets.spin) { log(); process.exit(1); }\nwidgets.spin();', [P, P]],
    ['if (!widgets.spin) { process.exit(1); // old\n }\nwidgets.spin();', [P, P]],
    ["import proc from 'node:process';\nif (!widgets.spin) proc.exit(1);\nwidgets.spin();", [P, P]],
    ['if (!widgets.spin) { process.exit(1); log(); }\nwidgets.spin();', [P, U]],
    // A `process` of the file's own may do anything.
    ['const process = mine;\nif (!widgets.spin) process.exit(1);\nwidgets.spin();', [P, U]],
  ]);
});

test('a test of the member makes what Atlas cannot prove it guards advice', async () => {
  await check([
    ['if (!widgets.spin) fail();\nwidgets.spin();', [P, U]],
    ['if (!widgets.spin) { await fail(); }\nwidgets.spin();', [P, U]],
    ['widgets.spin || fail();\nwidgets.spin();', [U, U]],
    ['!widgets.spin && fail();\nwidgets.spin();', [P, U]],
    ["if (!widgets.spin) console.warn('x');\nwidgets.spin();", [P, U]],
    ['if (widgets.spin) fail();\nwidgets.spin();', [P, U]],
    ['if (widgets.turn) {} else { fail(); }\nwidgets.spin();', [null]],
    ['widgets.spin && fail();\nwidgets.spin();', [P, U]],
    ['if (widgets.spin) {} else { return; }\nwidgets.spin();', [P, U]],
    ['function main() { widgets.spin(); }\nif (!widgets.spin) process.exit(1);\nmain();', [U, P]],
    ['run(() => widgets.spin());\nif (!widgets.spin) process.exit(1);', [U, P]],
    ['const has = !!widgets.spin;\nit.skipIf(!has)(() => widgets.spin());', [P, U]],
    ["it('x', { skip: !widgets.turn }, () => widgets.spin());", [null]],
    ["send({ skip: !widgets.spin }, () => widgets.spin());", [P, U]],
  ]);
});

test('a check of another member of a module does not reach the API, however the module is bound', async () => {
  const table = [
    ["if (!w.has('d')) w.make('d');\nw.spin();", [null]],
    ["if (!w.has('d')) process.exit(1);\nw.spin();", [null]],
    ["function main() { if (!w.has('d')) return; w.spin(); }", [null]],
    ["w.has('d') || w.make('d');\nw.spin();", [null]],
    ["if (w.has('d')) { clean(); } else { w.make('d'); }\nw.spin();", [null]],
    ["assert(w.stat('s').isDirectory());\nw.spin();", [null]],
    ["it('x', { skip: !w.has(p) }, () => { w.spin(); });", [null]],
    ["const { has, make, spin } = w;\nif (!has('d')) make('d');\nspin();", [null]],
    // The module passed on is no test of one member.
    ['if (!check(w)) fail();\nw.spin();', [null]],
  ] as const;
  await check(table, ['.ts', '.cjs'], "const w = require('node:widgets');\n");
  await check(table, ['.mjs'], "const w = await import('node:widgets');\n");
});

test('a function that only returns is no check of the calls of it', async () => {
  await check([
    ['function list() { if (!widgets.spin) { fallback(); return; } }\nlist();\nwidgets.spin();', [P, U]],
    ['const setup = () => { if (!widgets.spin) { track(); return; } };\nsetup();\nwidgets.spin();', [P, U]],
    ['function need() { if (!widgets.spin) { log(); throw new Error(); } }\nneed();\nwidgets.spin();', [P, U]],
    ['function need() { if (!widgets.spin) process.exit(1); }\nneed();\nwidgets.spin();', [P, U]],
  ]);
});

test('a comparison counts whatever its branch does, and a mention of the version does not', async () => {
  await check([
    ["if (process.versions.node >= '22') enable();\nwidgets.spin();", ['compared 22']],
    ["const major = Number(process.versions.node.split('.')[0]);\nif (major >= 22) enable();\nwidgets.spin();", ['compared 22']],
    ["const major = Number(process.versions.node.split('.')[0]);\nif (22 <= major) enable();\nwidgets.spin();", ['compared 22']],
    ['const isBun = !!process.versions.bun;\nif (!isBun) patch();\nwidgets.spin();', [null]],
    ['const headers = { ua: `x/${process.version}` };\nif (!headers.auth) login();\nwidgets.spin();', [null]],
    ['const info = { node: process.version };\nif (verbose(info)) report();\nwidgets.spin();', [null]],
  ]);
});

test('a range that lets versions through is compared as that range, also with a lower end (D-61)', async () => {
  const SEMVER = "import semver from 'semver';\n";
  await check([
    [`${SEMVER}semver.satisfies(process.version, '>=22 <27');\nwidgets.spin();`, ['compared 27 22.0.0 <27.0.0-0']],
    [`${SEMVER}semver.satisfies(process.version, '<27');\nwidgets.spin();`, ['compared 27 <27.0.0-0']],
  ]);
});

test('a property that the file writes the running version into is read as the version (D-61)', async () => {
  const MAJOR = "const major = Number(process.versions.node.split('.')[0]);\n";
  const COMPARED = 'if (info.major < MIN) x();\nwidgets.spin();';
  await check([
    [`const info = { major: Number(process.versions.node.split('.')[0]) };\n${COMPARED}`, ['compared ?']],
    [`${MAJOR}const info = { major };\n${COMPARED}`, ['compared ?']],
    [`${MAJOR}const info = {};\ninfo.major = major;\n${COMPARED}`, ['compared ?']],
    ['class Env { version = process.version; check() { if (this.version < MIN) x(); } }\nwidgets.spin();', ['compared ?']],
    ['class Env { constructor() { this.version = process.version; } check() { if (this.version < MIN) x(); } }\nwidgets.spin();', ['compared ?']],
    [`let info;\ninfo = { node: process.version };\nif (info.node < MIN) x();\nwidgets.spin();`, ['compared ?']],
    [`${MAJOR}const info = ({ major });\n${COMPARED}`, ['compared ?']],
    ['class Env { static version = process.version; }\nif (Env.version < MIN) x();\nwidgets.spin();', ['compared ?']],
    // One name is followed, and no further.
    [`${MAJOR}export const info = { env: { major } };\nif (info.env.major < MIN) x();\nwidgets.spin();`, [null]],
    // A property of the same name that another object of the file holds says nothing of this one.
    ['const meta = { version: process.version };\nconst data = await res.json();\nif (data.version !== mine) x();\nwidgets.spin();', [null]],
    ['const meta = { node: process.version };\nconst cached = JSON.parse(read());\nif (cached.node !== key) x();\nwidgets.spin();', [null]],
    ['const meta = { version: process.version };\nfunction f(doc, rev) { if (doc.version !== rev) x(); }\nwidgets.spin();', [null]],
    ['const meta = { version: process.version };\nfor (const entry of entries) { if (entry.version !== expected) x(); }\nwidgets.spin();', [null]],
    ['const meta = { version: process.version };\nconst row = db.get();\nif (row.version < SCHEMA) x();\nwidgets.spin();', [null]],
    ['const meta = { node: process.version };\nfunction f(meta) { if (meta.node !== other) x(); }\nwidgets.spin();', [null]],
    ['const meta = { version: process.version };\nclass S { check(v) { if (this.version !== v) x(); } }\nwidgets.spin();', [null]],
    ['const version = process.version;\nlog({ version });\nconst api = getApi();\nif (api.version !== API) x();\nwidgets.spin();', [null]],
    ['const meta = { version: process.version };\nif (getApi().version !== API) x();\nwidgets.spin();', [null]],
    ['info.runtime = process.version;\nconst x = y();\nif (x.runtime === want) z();\nwidgets.spin();', [null]],
    ['function make() { const out = {}; out.node = process.version; return out; }\nconst got = make2();\nif (got.node < MIN) x();\nwidgets.spin();', [null]],
    // A name that nothing is written into, an object that holds the version and is not it, and an object that the file got
    // from elsewhere.
    [`${MAJOR}export const info = { env: { major } };\nif (info.env < MIN) x();\nwidgets.spin();`, [null]],
    ['console.log(process.version);\nif (row.major < limit) x();\nwidgets.spin();', [null]],
    [`import other from './other.ts';\n${MAJOR}log({ major });\nif (other.major < MIN) x();\nwidgets.spin();`, [null]],
    [`const pkg = require('./package.json');\n${MAJOR}log({ major });\nif (pkg.engines.major < MIN) x();\nwidgets.spin();`, [null]],
  ]);
});

test('a test by a computed name asks for the members that a string of the file names', async () => {
  const name = "const name = 'spin';\n";
  await check([
    [`${name}if (name in widgets) run();\nwidgets.spin();`, [U]],
    [`${name}if (widgets[name]) widgets.spin();`, [U]],
    [`${name}if (!widgets[name]) warn();\nwidgets.spin();`, [U]],
    [`${name}export const has = !!widgets[name];\nwidgets.spin();`, [U]],
    [`${name}export const has = typeof widgets[name] === 'function';\nwidgets.spin();`, [U]],
    [`${name}export const has = widgets[name] !== undefined;\nwidgets.spin();`, [U]],
    [`${name}export const has = Object.hasOwn(widgets, name);\nwidgets.spin();`, [U]],
    [`${name}widgets[name]?.();\nwidgets.spin();`, [U]],
    [`${name}const found = widgets[name];\nif (found) found();\nwidgets.spin();`, [U]],
    ["export const all = ['spin'].every((n) => n in widgets);\nwidgets.spin();", [U]],
    // No string of the file is the name.
    ["const name = 'spinner';\nif (name in widgets) run();\nwidgets.spin();", [null]],
    ["export const all = [first].every((n) => n in widgets);\nwidgets.spin();", [null]],
    // A string alone, or a computed name that is only used, asks for nothing.
    [`${name}widgets.spin();`, [null]],
    [`${name}widgets[name]();\nwidgets.spin();`, [null]],
    [`${name}run(widgets[name]);\nwidgets.spin();`, [null]],
    // Another holder is another API.
    [`${name}if (cache[name]) run();\nif (name in widgets.Gear) run();\nwidgets.spin();`, [null]],
  ]);
  await check(
    [
      // What holds a member counts for the member.
      ["const name = 'Gear';\nif (widgets[name]) run();\nwidgets.Gear.make();", [U]],
      ["const name = 'make';\nif (widgets.Gear[name]) run();\nwidgets.Gear.make();", [U]],
      ["const name = 'make';\nif (widgets[name]) run();\nwidgets.Gear.make();", [null]],
    ],
    EXTENSIONS,
    NS,
    'node:widgets#Gear.make',
  );
});

test('a call in a condition that is given the exact name is a question about it', async () => {
  await check([
    ["if (canUse('spin')) widgets.spin();", [U]],
    ["if (!canUse('spin')) warn();\nwidgets.spin();", [U]],
    ["const ok = canUse('spin');\nif (ok) widgets.spin();", [U]],
    ["export const x = canUse('spin') ? widgets.spin() : 0;", [U]],
    ["canUse('spin') && run();\nwidgets.spin();", [U]],
    ["assert(canUse('spin'));\nwidgets.spin();", [U]],
    // Not in a condition, not the name, or not the one argument of a plain function.
    ["if (features.supports('spin')) widgets.spin();", [null]],
    ["if (ready && supports(1, 'spin')) widgets.spin();", [null]],
    ["canUse('spin');\nwidgets.spin();", [null]],
    // The module's own `hasOwnProperty` asks what `Object.hasOwn` does.
    ["if (widgets.hasOwnProperty('spin')) widgets.spin();", [U]],
    ["if (cache.hasOwnProperty('spin')) widgets.spin();", [null]],
    ["if (canUse('spin.fast', 'turn')) widgets.spin();", [null]],
    // What a set, a map or a list of the file holds is no question about an API.
    ["const seen = new Set();\nif (seen.has('spin')) run();\nwidgets.spin();", [null]],
    ["const seen = new Map();\nif (seen.has('spin')) run();\nwidgets.spin();", [null]],
    ["const seen = ['a'];\nif (seen.includes('spin')) run();\nwidgets.spin();", [null]],
    ["let seen = null;\nseen = new WeakSet();\nif (seen.has('spin')) run();\nwidgets.spin();", [null]],
    // Nor is a member of another thing that has a literal name.
    ["if (Object.hasOwn(cache, 'spin')) run();\nwidgets.spin();", [null]],
  ]);
});

test('a name that is asked about is known by its declaration, not by its spelling', async () => {
  await check([
    ['const find = widgets.spin;\nfind();\nexport const other = (find) => find === undefined;', [null]],
    ['const find = widgets.spin;\nfind();\nfunction f(find) { if (!find) return 1; }', [null]],
    ["function a() { const items = spin ?? []; return items; }\nfunction b(items) { items.forEach(() => widgets.spin()); }", [null]],
    ['function need() { if (!widgets.spin) throw 1; }\nfunction f(need) { need(); widgets.turn(); }', [P]],
  ]);
});

test('what a test runner is chosen by is a question like any other', async () => {
  await check([
    ["const io = options.widgets || widgets;\nio.walk('.', () => widgets.spin());", [null]],
    ["const run = widgets.spin ? it : it.skip;\nrun.each(rows)('x', () => widgets.spin());", [P, U]],
  ]);
});

test('a long test is read once, however many calls follow it', async () => {
  // Each name has many words, so the test is about thousands of things, and each call is one more place that it touches.
  const word = (i: number): string => Array.from({ length: 8 }, (_, part) => `W${String.fromCharCode(97 + (i % 26), 97 + Math.floor(i / 26), 97 + part)}`).join('');
  // The cost to fear is the test's length times the number of calls, so both grow with the size: 380 names at 16,000
  // calls. Fewer names, and reading them again at each call hides behind the cost of the calls.
  const long = (calls: number): string => Array.from({ length: Math.ceil((calls * 19) / 800) }, (_, i) => word(i)).join(' || ');
  const many = (name: string, calls: number): string => `${name}();\n`.repeat(calls);
  const shapes = [
    [(calls: number) => `const t = (${long(calls)}) ? a : b;\n${many('t', calls)}widgets.spin();`, 'a long test that chooses a name'],
    [(calls: number) => `function c() {\n${`if (${long(calls)}) throw 1;\n`.repeat(8)}}\n${many('c', calls)}widgets.spin();`, 'long tests in a function'],
  ] as const;
  for (const [code, shape] of shapes) {
    await assertLinearGrowth(shape, 4_000, async (calls) => assert.deepEqual(await guards(`${NS}${code(calls)}`), [null], shape));
  }
});

test('an ordinary large file with many tests is read, and its missing API still blocks', async () => {
  const lines = (count: number, line: (at: number) => string): string => Array.from({ length: count }, (_, at) => line(at)).join('');
  const word = (at: number): string => [at % 26, Math.floor(at / 26) % 26, Math.floor(at / 676) % 26].map((n) => String.fromCharCode(97 + n)).join('');
  const Word = (at: number): string => word(at).replace(/^./, (first) => first.toUpperCase());
  const key = (at: number): string => `${word(at)}Retry${Word(at)}Limit`;
  const shapes = [
    // One test on each line, over the keys of one configuration.
    `const config = loadConfig({ ${lines(200, (at) => `${key(at)}: ${String(at)}, `)}});\n${lines(6000, (at) => `if (config.${key(at % 200)} > 0) use(${String(at)});\n`)}`,
    // Functions of the top level, named far down.
    `${lines(5000, (at) => `function f${word(at)}() {}\n`)}${'{'.repeat(5000)}\n${lines(5000, (at) => `f${word(at)};\n`)}${'}'.repeat(5000)}\n`,
    // One long list of names, which a test runner is given many times.
    `const skip = [${lines(190, (at) => `a${Word(at)}B${word(at)}C, `)}];\nit('x', { ${'skip, '.repeat(19_800)}}, f);\n`,
  ];
  // The helper fails for a file that is not read, so the bound on the work is what is checked here, not the clock.
  for (const code of shapes) assert.deepEqual(await guards(`${NS}${code}widgets.spin();`, 'src/x.mjs'), [null]);
});

test('an answer that is kept by assignment is a question about the API', async () => {
  await check([
    ['let has;\nhas = !!widgets.spin;\nif (has) widgets.spin();', [P, U]],
    ['let has = false;\ntry { has = !!widgets.spin; } catch {}\nif (has) widgets.spin();', [P, U]],
    ["let has;\nhas = typeof widgets.spin === 'function';\nif (has) widgets.spin();", [P, U]],
    ["let has;\nhas = 'spin' in widgets;\nif (has) widgets.spin();", [U]],
    ['class A { constructor() { this.has = !!widgets.spin; } run() { if (this.has) return widgets.spin(); } }', [P, U]],
    // Another member's answer says nothing of this one, and a use outside the test of the answer is not reached by it.
    ['let has;\nhas = !!widgets.turn;\nif (has) widgets.spin();', [null]],
    ['let has;\nhas = !!widgets.spin;\nwidgets.spin();', [P, U]],
  ]);
});

test('a question about the API makes the uses elsewhere advice, wherever it stands', async () => {
  const stop = 'if (!widgets.spin) throw new Error();';
  await check([
    ["describe('g', () => { before(function () { if (!widgets.spin) this.skip(); }); it('x', () => { widgets.spin(); }); });", [P, U]],
    ["beforeEach((t) => { if (!widgets.spin) t.skip(); });\ntest('x', () => { widgets.spin(); });", [P, U]],
    [`class A { constructor() { ${stop} }\n run() { widgets.spin(); } }`, [P, U]],
    ['class A { constructor() { if (!widgets.spin) process.exit(1); }\n run() { widgets.spin(); } }', [P, U]],
    [`const env = { check() { ${stop} } };\nenv.check();\nwidgets.spin();`, [P, U]],
    [`class A { static check() { ${stop} } }\nA.check();\nwidgets.spin();`, [P, U]],
    [`function need() { ${stop} return 1; }\nconst v = need();\nwidgets.spin();`, [P, U]],
    [`async function ensure() { ${stop} }\nensure().then(() => widgets.spin());`, [P, U]],
    [`async function ensure() { ${stop} }\nawait ensure();\nwidgets.spin();`, [P, U]],
    ['function need() { assert(widgets.spin); }\nenv.run(need);\nwidgets.spin();', [P, U]],
    // The use stands before the question in the same block.
    [`widgets.spin();\nfunction need() { ${stop} }`, [U, P]],
    [`function f() { widgets.spin(); ${stop} }`, [U, P]],
    // Another member, a file check and the module in general are not this API.
    ['class A { constructor() { if (!widgets.turn) throw 1; }\n run() { widgets.spin(); } }', [null]],
    ["function need() { if (!widgets.has('d')) throw 1; }\nrun(need);\nwidgets.spin();", [null]],
    // Which way the test points does not matter.
    ['function need() { if (widgets.spin) throw 1; }\nrun(need);\nwidgets.spin();', [P, U]],
    // Nor does what the branch does.
    ['function need() { if (!widgets.spin) return; }\nrun(need);\nwidgets.spin();', [P, U]],
  ]);
});
