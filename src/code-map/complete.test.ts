// What a list of users may miss (D-15, MAP-19): the files that a text search finds and the list does not hold, the files
// that load a module from a computed path, and every reason why the search itself may not be whole. Most cases run over a
// real repository with the real index and the real search; where a case is about a cap, a made-up tree stands in.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { TestContext } from 'node:test';

import { allowAll, createRealRunner } from '../command-runner/index.ts';
import { openFactStore } from '../fact-store/index.ts';
import type { Reader, Resolver } from '../fact-store/index.ts';
import { createGovernor } from '../governor/index.ts';
import { createGrammarEngine } from '../grammar-engine/index.ts';
import { createIndexer } from '../indexer/index.ts';
import { createSourceTree } from '../source-tree/index.ts';
import type { SourceTree } from '../source-tree/index.ts';
import { FakeClock, createTempGitRepo, makeTempDir } from '../test-kit/index.ts';
import { completeness } from './complete.ts';
import type { CompletenessDeps, Listed } from './complete.ts';
import { createAlphaBackEnd, createCodeMap } from './index.ts';
import type { MapAnswer, MapQuestion, TouchOptions } from './index.ts';
import type { BackEnd, Completeness, TargetRef, TouchAnswer } from './types.ts';

const MODULES_DIR = path.resolve(import.meta.dirname, '..', '..', 'modules');

/** A store without a precise resolver: the compiler tier is not there. */
const noResolver: Resolver = async function* () {
  // resolves nothing
};

/** A real repository and its index, built by the real Indexer with the shipped language modules. */
async function indexed(t: TestContext, files: Readonly<Record<string, string>>) {
  const repo = await createTempGitRepo({ runner: createRealRunner({ decide: allowAll }), world: { committed: files } });
  const tmp = makeTempDir();
  const clock = new FakeClock(1000);
  const store = await openFactStore(
    path.join(tmp.path, 'store'),
    { resolver: noResolver, clock, gitHas: () => Promise.resolve(true) },
    { repo: 'toy', version: 'test' },
  );
  const tree = createSourceTree({ runner: createRealRunner(), repoDir: repo.dir, envOverlay: repo.envOverlay });
  const engine = createGrammarEngine();
  const indexer = createIndexer({
    tenant: 'test',
    tree,
    store,
    engine,
    roots: { repoRoot: repo.dir, userDir: path.join(tmp.path, 'user'), builtinDir: MODULES_DIR, npmRoots: [] },
    governor: createGovernor({ clock }),
    clock,
  });
  t.after(async () => {
    await indexer.stop();
    await engine.dispose();
    await store.close();
    tmp.cleanup();
    repo.cleanup();
  });
  await indexer.build(repo.dir);
  const reader = store.at(repo.dir);
  return { repo, tree, reader, rebuild: () => indexer.build(repo.dir) };
}

/** The deps of `completeness` over one back-end, with a snapshot taken now. */
async function depsOf(backEnd: BackEnd, tree: SourceTree, worktree: string): Promise<CompletenessDeps> {
  return {
    snapshot: await backEnd.snapshot!(worktree),
    searchText: (words, options) => backEnd.searchText!(worktree, words, options),
    sourceOf: async (file) => (await backEnd.sourceOf!(worktree, file)).source,
    defines: async (file, name) => (await backEnd.resolve(worktree, { symbol: name, path: file })).targets.length > 0,
    readText: async (file) => {
      const read = await tree.readText(worktree, file);
      return read.kind === 'ok' ? read.text : null;
    },
  };
}

interface Asked {
  readonly name: string | readonly string[];
  readonly listed?: readonly string[];
  readonly own?: readonly string[];
  readonly deps?: Partial<CompletenessDeps>;
  readonly more?: Partial<Listed>;
}

async function checker(t: TestContext, files: Readonly<Record<string, string>>) {
  const made = await indexed(t, files);
  const backEnd = createAlphaBackEnd({ reader: (): Reader => made.reader, tree: made.tree });
  return async ({ name, listed = [], own = ['limits.ts'], deps, more }: Asked): Promise<Completeness> =>
    completeness(name, { files: listed, own, ...more }, { ...(await depsOf(backEnd, made.tree, made.repo.dir)), ...deps });
}

const LIMITS_FILE = 'export const LIMIT = 10;\n';
const USE = (from: string): string => `import { LIMIT } from '${from}';\nexport const doubled = LIMIT * 2;\n`;

const FOUR: Readonly<Record<string, string>> = {
  'limits.ts': LIMITS_FILE,
  'b.ts': USE('./limits'),
  'c.ts': USE('./limits'),
  'd.ts': "const limits = require('./limits');\nexports.value = limits.LIMIT;\n",
  'e.ts': "const { LIMIT } = require('./limits');\nexports.value = LIMIT;\n",
};
const LISTED = ['b.ts', 'c.ts', 'd.ts', 'e.ts'];

const checked = (answer: Completeness) => answer.check.map((place) => [place.path, place.lines, place.inTextOnly === true]);

test('a complete list has no line', async (t) => {
  const check = await checker(t, FOUR);
  const answer = await check({ name: 'LIMIT', listed: LISTED });
  assert.equal(answer.complete, true);
  assert.deepEqual(answer.why, []);
  assert.deepEqual(answer.check, []);
  assert.equal(answer.total, 0);
  assert.equal(answer.cut, false);
});

test('a member read from an object that may hold the module is told with its lines', async (t) => {
  const check = await checker(t, { ...FOUR, 'f.ts': 'export function read(registry: any): number {\n  return registry.limits.LIMIT;\n}\n' });
  const answer = await check({ name: 'LIMIT', listed: LISTED });
  assert.equal(answer.complete, false);
  assert.deepEqual(answer.why, ['name_found_in_text']);
  assert.deepEqual(checked(answer), [['f.ts', [2], false]]);
});

test('a computed require is told', async (t) => {
  const check = await checker(t, { ...FOUR, 'g.js': 'module.exports = function load(name) {\n  return require(name);\n};\n' });
  const answer = await check({ name: 'LIMIT', listed: LISTED });
  assert.equal(answer.complete, false);
  assert.deepEqual(answer.why, ['computed_path']);
  // It could load anything, so it is counted and not named.
  assert.deepEqual([checked(answer), answer.total, answer.computed, answer.cut], [[], 0, 1, false]);
});

test('a name in a comment or a string only is told with the mark', async (t) => {
  const check = await checker(t, {
    ...FOUR,
    'h.ts': '// The LIMIT of the queue.\nexport const size = 1;\n',
    'i.ts': "export const key = 'LIMIT';\n",
    'j.ts': "export const read = (bag: any) => bag['LIMIT'];\n",
    'k.ts': '/* LIMIT */ export const text = `${1}`;\nexport const pattern = /\'/.test(text);\n',
  });
  const answer = await check({ name: 'LIMIT', listed: LISTED });
  assert.deepEqual(answer.why, ['name_found_in_text']);
  assert.deepEqual(checked(answer), [
    ['h.ts', [1], true],
    ['i.ts', [1], true],
    ['j.ts', [1], true],
    ['k.ts', [1], true],
  ]);
});

test('a longer name is no match', async (t) => {
  const check = await checker(t, { ...FOUR, 'f.ts': 'export const LIMITS = 1;\nexport const $LIMIT = 2;\nexport const LIMIT_2 = 3;\n' });
  const answer = await check({ name: 'LIMIT', listed: LISTED });
  assert.equal(answer.complete, true);
});

test('a name with a letter outside ASCII is found, also where a file writes the letter in two parts', async (t) => {
  const inOnePart = 'gr\u00f6\u00dfe';
  const inTwoParts = 'gro\u0308\u00dfe';
  const check = await checker(t, {
    'limits.ts': `export const ${inOnePart} = 1;\n`,
    'a.ts': `export const read = (bag: any) => bag.${inTwoParts};\n`,
    'b.ts': `export const ${inOnePart}r = 2;\nexport const \u00fc${inOnePart} = 3;\n`,
  });
  const answer = await check({ name: inOnePart });
  assert.deepEqual(checked(answer), [['a.ts', [1], false]]);
});

test('a list without users and no text match is complete, and one text match is not', async (t) => {
  const none = await checker(t, { 'limits.ts': LIMITS_FILE, 'a.ts': 'export const a = 1;\n' });
  const nobody = await none({ name: 'LIMIT' });
  assert.equal(nobody.complete, true);
  assert.equal(nobody.total, 0);

  const one = await checker(t, { 'limits.ts': LIMITS_FILE, 'a.ts': '// LIMIT\nexport const a = 1;\n' });
  const somebody = await one({ name: 'LIMIT' });
  assert.equal(somebody.complete, false);
  assert.equal(somebody.total, 1);
});

test('the files come in the order of their paths, twice the same', async (t) => {
  const reads = 'export const read = (bag: any) => bag.all.LIMIT;\n';
  const check = await checker(t, { ...FOUR, 'z.ts': reads, 'Y.ts': reads, 'm/a.ts': reads, 'a.ts': reads });
  const first = await check({ name: 'LIMIT', listed: LISTED });
  assert.deepEqual(
    first.check.map((place) => place.path),
    ['Y.ts', 'a.ts', 'm/a.ts', 'z.ts'],
  );
  assert.deepEqual(await check({ name: 'LIMIT', listed: LISTED }), first);
});

test('the lines of a name and of a computed require of one file stand together', async (t) => {
  const check = await checker(t, { ...FOUR, 'g.js': 'const LIMIT = 1;\nmodule.exports = (name) => require(name);\n' });
  const answer = await check({ name: 'LIMIT', listed: LISTED });
  assert.deepEqual(answer.why, ['name_found_in_text', 'computed_path']);
  assert.deepEqual(checked(answer), [['g.js', [1, 2], false]]);
});

test('a module taken with a fixed text in import() or in a template is told when the file uses the name', async (t) => {
  const check = await checker(t, {
    ...FOUR,
    'f.ts': "export async function read(): Promise<number> {\n  return (await import('./limits')).LIMIT;\n}\n",
    'g.js': 'const taken = require(`./limits`);\nexports.value = taken.LIMIT;\n',
  });
  const answer = await check({ name: 'LIMIT', listed: LISTED });
  assert.equal(answer.complete, false);
  assert.deepEqual(
    answer.check.map((place) => [place.path, place.lines]),
    [
      ['f.ts', [2]],
      ['g.js', [2]],
    ],
  );
});

describe('two files that define the same name', () => {
  const TWO: Readonly<Record<string, string>> = {
    ...FOUR,
    'other.ts': 'export const LIMIT = 99;\n',
    'x.ts': USE('./other'),
    'y.ts': "import * as other from './other';\nexport const value = other.LIMIT;\n",
  };

  test('files that import the other definition by a known path are taken away', async (t) => {
    const check = await checker(t, TWO);
    const answer = await check({ name: 'LIMIT', listed: LISTED });
    // The file that defines the other one holds the name, and no import takes it away.
    assert.deepEqual(
      answer.check.map((place) => place.path),
      ['other.ts'],
    );
  });

  test('a file that takes the other one and also holds the name in another place stays', async (t) => {
    const check = await checker(t, {
      ...TWO,
      'x.ts': "import { LIMIT } from './other';\nexport const read = (registry: any) => [LIMIT, registry.limits.LIMIT];\n",
      'z.ts': "import { LIMIT } from './other';\n\nexport const read = (registry: any) =>\n  registry.limits.LIMIT;\n",
    });
    const answer = await check({ name: 'LIMIT', listed: LISTED });
    assert.deepEqual(
      answer.check.map((place) => place.path),
      ['other.ts', 'x.ts', 'z.ts'],
    );
  });

  test('a file that imports the name through a path that is not known stays', async (t) => {
    const check = await checker(t, { ...TWO, 'w.ts': USE('some-package'), 'v.ts': USE('./barrel'), 'barrel.ts': "export * from './other';\n" });
    const answer = await check({ name: 'LIMIT', listed: LISTED });
    assert.deepEqual(
      answer.check.map((place) => place.path),
      ['other.ts', 'v.ts', 'w.ts'],
    );
  });
});

/** Deps over a made-up tree with no facts: for the caps, which need more files than an index is worth building for. */
function madeDeps(files: Readonly<Record<string, string>>, caps: { readonly bytes?: number } = {}) {
  const hashOf = (text: string): string => createHash('sha1').update(text).digest('hex');
  const searched: string[][] = [];
  const tree: Pick<SourceTree, 'readText' | 'hashPaths'> = {
    readText: (_worktree, file, options) => {
      const text = files[file];
      if (text === undefined) return Promise.resolve({ kind: 'missing' });
      if (Buffer.byteLength(text) > (options?.maxBytes ?? Infinity)) return Promise.resolve({ kind: 'too_large' });
      return Promise.resolve({ kind: 'ok', text });
    },
    hashPaths: (_worktree, paths) =>
      Promise.resolve({ files: new Map(paths.map((file) => [file, hashOf(files[file] ?? '')] as const)), diagnostics: [] }),
  };
  const backEnd = createAlphaBackEnd({
    reader: () => {
      throw new Error('this test reads no index');
    },
    tree,
  });
  const deps: CompletenessDeps = {
    snapshot: {
      watermark: { seq: 3, stalePaths: [] },
      files: new Map(Object.entries(files).map(([file, text]) => [file, hashOf(text)])),
    },
    searchText: (words, options) => {
      searched.push([...words]);
      return backEnd.searchText!('/repo', words, caps.bytes === undefined ? options : { ...options, bytes: caps.bytes });
    },
    sourceOf: () => Promise.resolve(null),
    defines: () => Promise.resolve(false),
  };
  return { deps, searched };
}

const MANY = Object.fromEntries(Array.from({ length: 400 }, (_, at) => [`f${String(at).padStart(3, '0')}.ts`, 'LIMIT;\n']));

test('a name in 400 files names 20 of them and gives the number', async () => {
  const { deps } = madeDeps(MANY);
  const answer = await completeness('LIMIT', { files: [], own: [] }, deps);
  assert.equal(answer.check.length, 20);
  assert.equal(answer.check[0]?.path, 'f000.ts');
  assert.equal(answer.check[19]?.path, 'f019.ts');
  assert.equal(answer.total, 400);
  assert.equal(answer.cut, true);
});

test('a search that hits its cap on bytes is never complete', async () => {
  const { deps } = madeDeps({ 'a.ts': 'none\n', 'b.ts': 'none\n' }, { bytes: 3 });
  const answer = await completeness('LIMIT', { files: [], own: [] }, deps);
  assert.equal(answer.complete, false);
  assert.deepEqual(answer.why, ['search_cut']);
  assert.equal(answer.cut, true);
});

test('a question whose time is over says that the search was cut', async () => {
  const { deps } = madeDeps({ 'a.ts': 'LIMIT\n' });
  const late = new AbortController();
  late.abort();
  const answer = await completeness('LIMIT', { files: [], own: [] }, { ...deps, signal: late.signal });
  assert.equal(answer.complete, false);
  assert.deepEqual(answer.why, ['search_cut']);
});

test('a name of one or two letters is not searched', async () => {
  const { deps, searched } = madeDeps({ 'a.ts': 'id;\n' });
  const answer = await completeness('id', { files: [], own: [] }, deps);
  assert.equal(answer.complete, false);
  assert.deepEqual(answer.why, ['name_too_short']);
  assert.deepEqual(searched, []);
});

test('a list that was cut, names that are not searched and another watermark are each a reason', async () => {
  const { deps } = madeDeps({ 'a.ts': 'none\n' });
  const answer = await completeness(
    'LIMIT',
    { files: [], own: [], capped: true, moreNames: true, unknownNames: true, watermark: { seq: 4, stalePaths: [] } },
    deps,
  );
  assert.equal(answer.complete, false);
  assert.deepEqual(answer.why, ['names_not_searched', 'more_names', 'list_capped', 'snapshot_moved']);
  assert.equal(answer.watermark?.seq, 3);
});

test('a default export with no name of its own is not searched as a word', async () => {
  const { deps, searched } = madeDeps({ 'a.ts': 'default\n' });
  const answer = await completeness('default', { files: [], own: [] }, deps);
  assert.deepEqual(answer.why, ['names_not_searched']);
  assert.deepEqual(searched, []);
});

/** A `sourceOf` that says of each of `files` that its first line loads a module from a computed path. */
const computedIn =
  (files: Readonly<Record<string, string>>, fixedEnd: string): CompletenessDeps['sourceOf'] =>
  (file) => {
    const span = { startLine: 0, startColumn: 0, endLine: 0, endColumn: 0, startByte: 0, endByte: 0 };
    return Promise.resolve(file in files ? { path: file, imports: [{ path: '', span, computed: true, fixedEnd }], refSites: [] } : null);
  };

test('a file that holds the name is chosen before files that only load from a computed path', async () => {
  const loads = Object.fromEntries(Array.from({ length: 25 }, (_, at) => [`a${String(at + 10)}.ts`, 'computed\n']));
  const { deps } = madeDeps({ ...loads, 'z.ts': 'LIMIT\n' });
  const answer = await completeness('LIMIT', { files: [], own: ['limits.ts'] }, { ...deps, sourceOf: computedIn(loads, 'limits') });
  const paths = answer.check.map((place) => place.path);
  assert.deepEqual([paths.length, answer.total, paths.at(-1)], [20, 26, 'z.ts']);
  assert.deepEqual(paths, [...paths].sort());
});

test('the computed loads of all files are taken from one read, where the index has one', async () => {
  const { deps } = madeDeps({ 'a.ts': 'x\n', 'b.ts': 'x\n' });
  const asked: string[] = [];
  const answer = await completeness(
    'LIMIT',
    { files: [], own: ['limits.ts'] },
    {
      ...deps,
      computed: () => Promise.resolve(new Map([['b.ts', [{ line: 4, fixedEnd: 'limits' }]]])),
      sourceOf: (file) => {
        asked.push(file);
        return Promise.resolve(null);
      },
    },
  );
  assert.deepEqual([answer.check, asked], [[{ path: 'b.ts', lines: [5] }], []]);
});

// Which computed loads count: those that could load a file of the targets.

test('a computed load that names another file is not of account, one that names a target is told', async (t) => {
  const PATH = "const path = require('path');\n";
  const check = await checker(t, {
    ...FOUR,
    'f.js': `${PATH}module.exports = require(path.join(__dirname, 'limits'));\n`,
    'g.js': "const dir = process.argv[2];\nmodule.exports = require(dir + '/limits.js');\n",
    'h.js': `${PATH}const P = path.join(__dirname, 'other.cjs');\nmodule.exports = require(P);\n`,
    'i.js': 'module.exports = (name) => require(name);\n',
  });
  const answer = await check({ name: 'LIMIT', listed: LISTED });
  assert.deepEqual(checked(answer), [
    ['f.js', [2], false],
    ['g.js', [2], false],
  ]);
  assert.deepEqual([answer.why, answer.total, answer.computed, answer.complete], [['computed_path'], 2, 1, false]);
});

test('computed loads that all name other files leave the list complete', async (t) => {
  const check = await checker(t, { ...FOUR, 'h.js': "module.exports = require(__dirname + '/other.cjs');\n" });
  const answer = await check({ name: 'LIMIT', listed: LISTED });
  assert.deepEqual([answer.complete, answer.why, answer.check, answer.computed], [true, [], [], 0]);
});

test('a file that holds the name is named and not counted, and a load of another file gives it no line', async (t) => {
  const check = await checker(t, {
    ...FOUR,
    'g.js': "const LIMIT = 1;\nrequire(name);\nrequire(__dirname + '/other.cjs');\n",
  });
  const answer = await check({ name: 'LIMIT', listed: LISTED });
  assert.deepEqual([checked(answer), answer.computed], [[['g.js', [1, 2], false]], 0]);
});

/** True when a load whose path ends in `fixedEnd` counts for the target `own`. */
async function fits(own: string, fixedEnd: string, more: Readonly<Record<string, string>> = {}, root = 'repo'): Promise<boolean> {
  const files = { 'z.js': 'none\n', [own]: 'none\n', ...more };
  const { deps } = madeDeps(files);
  const answer = await completeness(
    'LIMIT',
    { files: [], own: [own] },
    {
      ...deps,
      root,
      computed: () => Promise.resolve(new Map([['z.js', [{ line: 0, fixedEnd }]]])),
      readText: (file) => Promise.resolve(files[file] ?? null),
    },
  );
  assert.deepEqual([answer.computed, answer.why.length > 0], [0, answer.check.length > 0], 'a load with a fixed end is named or dropped');
  return answer.check.some((place) => place.path === 'z.js');
}

test('a fixed end fits a target as a path written with it could load the target', async () => {
  const PACKAGE = { 'pkg/package.json': '{ "main": "dist/main.js" }' };
  const cases: readonly (readonly [string, string, boolean, Readonly<Record<string, string>>?])[] = [
    ['lib/x.cjs', 'x.cjs', true],
    ['lib/x.cjs', 'x', true],
    ['lib/x.cjs', 'X.CJS', true],
    ['lib/Gr\u00f6\u00dfe.ts', 'gro\u0308\u00dfe', true],
    ['lib/x.ts', 'x.js', true],
    ['lib/x.cts', 'x.cjs', true],
    ['lib/x.mts', 'x.mjs', true],
    ['lib/x.ts', 'x', true],
    ['x.ts', 'x', true],
    ['lib/x.cjs', 'y.cjs', false],
    ['lib/x.cjs', 'xx', false],
    ['lib/x.cjs', 'x.cjs.bak', false],
    // A folder: its index file, or what its package.json names.
    ['lib/index.js', 'lib', true],
    ['lib/x/index.cjs', 'x', true],
    ['lib/index.js', 'index.js', true],
    ['lib/y.js', 'lib', false],
    ['pkg/dist/main.js', 'pkg', true, PACKAGE],
    // A source that the main file may be built from, so each file of a package folder.
    ['pkg/src/main.ts', 'pkg', true, PACKAGE],
    ['pkg/src/main.ts', 'other', false, PACKAGE],
    ['shared/entry.js', 'loader', true, { 'loader/package.json': '{ "main": "../shared/entry" }', 'loader/a.js': 'none\n' }],
    ['shared/entry.js', 'loader', false, { 'loader/package.json': '{ "main": "a.js" }', 'loader/a.js': 'none\n' }],
  ];
  const found = [];
  for (const [own, fixedEnd, , more] of cases) found.push([own, fixedEnd, await fits(own, fixedEnd, more), more]);
  assert.deepEqual(
    found,
    cases.map(([own, fixedEnd, expected, more]) => [own, fixedEnd, expected, more]),
  );
});

test('the folder of the repository is a folder too', async () => {
  assert.equal(await fits('index.js', 'repo'), true);
  assert.equal(await fits('src/main.js', 'repo', { 'package.json': '{ "main": "src/main.js" }' }), true);
  assert.equal(await fits('index.js', 'elsewhere'), false);
});

test('without the files of the targets, each computed load counts', async () => {
  const { deps } = madeDeps({ 'z.js': 'none\n' });
  const answer = await completeness(
    'LIMIT',
    { files: [], own: [] },
    { ...deps, computed: () => Promise.resolve(new Map([['z.js', [{ line: 0, fixedEnd: 'x' }]]])) },
  );
  assert.deepEqual([answer.computed, answer.why], [1, ['computed_path']]);
});

// The line in the answers of the Code Map.

interface Mapped {
  /** Puts another back-end in the place of the real one, to make something happen at a known time. */
  readonly wrap?: (real: BackEnd, repo: Awaited<ReturnType<typeof indexed>>['repo']) => BackEnd;
  readonly tree?: (real: SourceTree) => Pick<SourceTree, 'readText' | 'hashPaths'>;
}

async function mapped(t: TestContext, files: Readonly<Record<string, string>>, made: Mapped = {}) {
  const world = await indexed(t, files);
  const real = createAlphaBackEnd({ reader: () => world.reader, tree: made.tree?.(world.tree) ?? world.tree });
  const map = createCodeMap({
    backEnds: { alpha: made.wrap?.(real, world.repo) ?? real },
    readText: async (worktree, file) => {
      const read = await world.tree.readText(worktree, file);
      return read.kind === 'ok' ? read.text : null;
    },
  });
  const at = { worktree: world.repo.dir, waitMs: 60_000 };
  return {
    ...world,
    real,
    map,
    touch: (refs: readonly TargetRef[], options: Omit<TouchOptions, 'worktree'> = {}) => map.touch(refs, { ...at, ...options }),
    ask: (question: MapQuestion) => map.ask(question, at),
  };
}

const LIMIT_REF: readonly TargetRef[] = [{ symbol: 'LIMIT', path: 'limits.ts' }];
const MEMBER = 'export const read = (bag: any): number => bag.limits.LIMIT;\n';

const usersOf = (answer: TouchAnswer): string[] =>
  [...answer.users.items, ...answer.tests.items.filter((file) => file.places.length > 0), ...answer.distant.items].map((file) => file.path);
const toCheck = (answer: TouchAnswer | MapAnswer): string[] => (answer.complete?.check ?? []).map((place) => place.path);

describe('the line in touch', () => {
  test('it is the first field, before the targets', async (t) => {
    const world = await mapped(t, { ...FOUR, 'f.ts': MEMBER });
    const answer = await world.touch(LIMIT_REF);
    assert.deepEqual(Object.keys(answer).slice(0, 2), ['complete', 'targets']);
    assert.equal(answer.complete?.complete, false);
    assert.deepEqual(toCheck(answer), ['f.ts']);
  });

  test('a list with every file that names the symbol is complete', async (t) => {
    const world = await mapped(t, FOUR);
    const answer = await world.touch(LIMIT_REF);
    assert.deepEqual(usersOf(answer).sort(), LISTED);
    assert.equal(answer.complete?.complete, true);
  });

  test('a list without users and no text match says that nobody uses the name', async (t) => {
    const world = await mapped(t, { 'limits.ts': LIMITS_FILE, 'a.ts': 'export const a = 1;\n' });
    const answer = await world.touch(LIMIT_REF);
    assert.deepEqual([usersOf(answer), answer.complete?.complete], [[], true]);
  });

  test('depth 0 asks for no users, so there is nothing to compare', async (t) => {
    const world = await mapped(t, { ...FOUR, 'f.ts': MEMBER });
    assert.equal((await world.touch(LIMIT_REF, { depth: 0 })).complete, undefined);
  });

  test('a search that is not done in the time of the question is told as cut', async (t) => {
    const late = new AbortController();
    const world = await mapped(t, { ...FOUR, 'f.ts': MEMBER }, {
      wrap: (real) => ({
        ...real,
        searchText: (worktree, words, options) => {
          late.abort();
          return real.searchText!(worktree, words, options);
        },
      }),
    });
    const answer = await world.touch(LIMIT_REF, { signal: late.signal });
    assert.equal(answer.complete?.complete, false);
    assert.ok(answer.complete.why.includes('search_cut'), answer.complete.why.join());
  });

  test('a change during the search does not mix two snapshots', async (t) => {
    let change: (() => void) | undefined;
    const world = await mapped(t, { ...FOUR, 'f.ts': 'export const f = 1;\n' }, {
      wrap: (real, repo) => {
        change = () => repo.write('f.ts', MEMBER);
        return {
          ...real,
          searchText: (worktree, words, options) => {
            change?.();
            change = undefined;
            return real.searchText!(worktree, words, options);
          },
        };
      },
    });
    const before = (await world.real.snapshot!(world.repo.dir)).watermark;
    const answer = await world.touch(LIMIT_REF);
    assert.equal(answer.complete?.watermark?.seq, before.seq);
    assert.deepEqual(answer.complete.changed, ['f.ts']);
    assert.ok(answer.complete.why.includes('files_changed'), answer.complete.why.join());
    assert.deepEqual(toCheck(answer), []);

    await world.rebuild();
    const next = await world.touch(LIMIT_REF);
    assert.deepEqual([next.complete?.changed, toCheck(next)], [[], ['f.ts']]);
  });

  test('every file that changed is listed', async (t) => {
    let changed = false;
    const world = await mapped(t, { ...FOUR, 'f.ts': MEMBER, 'g.ts': MEMBER, 'h.ts': 'export const h = 1;\n' }, {
      wrap: (real, repo) => ({
        ...real,
        searchText: (worktree, words, options) => {
          if (!changed) for (const file of ['h.ts', 'g.ts', 'f.ts']) repo.write(file, `${file === 'h.ts' ? 'export const h = 2;\n' : MEMBER}// new\n`);
          changed = true;
          return real.searchText!(worktree, words, options);
        },
      }),
    });
    const answer = await world.touch(LIMIT_REF);
    assert.deepEqual(answer.complete?.changed, ['f.ts', 'g.ts', 'h.ts']);
    assert.deepEqual(toCheck(answer), []);
    assert.equal(answer.complete.complete, false);
  });

  /** A back-end whose walk reads an index that is one step further, `times` times. */
  const moving = (times: number, counted: { snapshots: number }) => (real: BackEnd): BackEnd => {
    let left = times;
    return {
      ...real,
      snapshot: (worktree) => {
        counted.snapshots += 1;
        return real.snapshot!(worktree);
      },
      dependents: async (targets, options) => {
        const found = await real.dependents(targets, options);
        if (left === 0) return found;
        left -= 1;
        return { ...found, watermark: { ...found.watermark, seq: found.watermark.seq + 1 } };
      },
    };
  };

  test('an index that moves on once between the snapshot and the list is asked again', async (t) => {
    const counted = { snapshots: 0 };
    const world = await mapped(t, FOUR, { wrap: moving(1, counted) });
    const answer = await world.touch(LIMIT_REF);
    assert.deepEqual([counted.snapshots, answer.complete?.complete], [2, true]);
    assert.deepEqual(usersOf(answer).sort(), LISTED);
  });

  test('an index that moves on again is asked no third time, and the list is not complete', async (t) => {
    const counted = { snapshots: 0 };
    const world = await mapped(t, FOUR, { wrap: moving(Number.POSITIVE_INFINITY, counted) });
    const answer = await world.touch(LIMIT_REF);
    assert.equal(counted.snapshots, 2);
    assert.deepEqual(answer.complete?.why, ['snapshot_moved']);
  });

  test('a list that the walk cut is not complete', async (t) => {
    const world = await mapped(t, FOUR, {
      wrap: (real) => ({ ...real, dependents: async (targets, options) => ({ ...(await real.dependents(targets, options)), capped: true }) }),
    });
    assert.deepEqual((await world.touch(LIMIT_REF)).complete?.why, ['list_capped']);
  });

  test('a file that a section does not show is named by the line', async (t) => {
    const world = await mapped(t, { 'limits.ts': LIMITS_FILE, 'b.ts': USE('./limits'), 'c.ts': USE('./limits') });
    const answer = await world.touch(LIMIT_REF, { files: 1 });
    assert.deepEqual(usersOf(answer), ['b.ts']);
    assert.deepEqual([answer.complete?.why, toCheck(answer)], [['name_found_in_text', 'list_capped'], ['c.ts']]);
  });

  test('a test that names the file of the target keeps one mark', async (t) => {
    const world = await mapped(t, {
      ...FOUR,
      'c2.ts': '// LIMIT\nexport const two = 2;\n',
      'tests/run.test.ts': "// LIMIT\nexport const script = 'limits';\n",
    });
    const answer = await world.touch(LIMIT_REF);
    assert.deepEqual(
      answer.tests.items.map((file) => [file.path, file.namedInText, file.lines]),
      [['tests/run.test.ts', true, [2]]],
    );
    assert.deepEqual(
      answer.complete?.check.map((place) => [place.path, place.lines, place.inTextOnly === true]),
      [
        ['c2.ts', [1], true],
        ['tests/run.test.ts', [1], false],
      ],
    );
  });

  test('the index of the Code Map gives the computed loads without a read of each file', async (t) => {
    const read: string[] = [];
    const world = await mapped(
      t,
      { ...FOUR, 'f.ts': 'export const load = (name: string) => require(name);\n', 'z.ts': 'export const z = 1;\n' },
      {
        wrap: (real) => ({
          ...real,
          sourceOf: (worktree, file) => {
            read.push(file);
            return real.sourceOf!(worktree, file);
          },
        }),
      },
    );
    const answer = await world.touch(LIMIT_REF);
    assert.deepEqual([answer.complete?.computed, read.includes('z.ts')], [1, false]);
  });

  test('one question reads each file once for its text searches', async (t) => {
    const reads = new Map<string, number>();
    const world = await mapped(t, { ...FOUR, 'f.ts': MEMBER, 'tests/run.test.ts': "export const script = 'limits';\n" }, {
      tree: (real) => ({
        hashPaths: (worktree, paths) => real.hashPaths(worktree, paths),
        readText: (worktree, file, options) => {
          reads.set(file, (reads.get(file) ?? 0) + 1);
          return real.readText(worktree, file, options);
        },
      }),
    });
    await world.touch(LIMIT_REF);
    assert.deepEqual([...reads.values()].filter((count) => count > 1), []);
    assert.ok(reads.has('f.ts') && reads.has('tests/run.test.ts'), [...reads.keys()].join());
  });

  test('a list of another back-end is compared with the snapshot taken before it', async (t) => {
    const world = await indexed(t, { ...FOUR, 'f.ts': MEMBER });
    const real = createAlphaBackEnd({ reader: () => world.reader, tree: world.tree });
    const other: BackEnd = {
      id: 'codegraph',
      status: () => Promise.resolve({ id: 'codegraph', state: 'ready' }),
      resolve: async (worktree, ref) => ({ ...(await real.resolve(worktree, ref)), watermark: { seq: 999, stalePaths: [] } }),
      dependents: async (targets, options) => ({ ...(await real.dependents(targets, options)), watermark: { seq: 999, stalePaths: [] } }),
    };
    const map = createCodeMap({
      backEnds: { alpha: real, codegraph: other },
      routing: [{ kind: 'impact', language: 'typescript', route: { backEnds: ['codegraph'] } }],
    });
    const answer = await map.touch(LIMIT_REF, { worktree: world.repo.dir, waitMs: 60_000 });
    assert.equal(answer.users.back_end, 'codegraph');
    assert.deepEqual([answer.complete?.why, toCheck(answer)], [['name_found_in_text'], ['f.ts']]);
  });
});

describe('a target that is a file', () => {
  const names = Array.from({ length: 12 }, (_, at) => `limit${String(at + 1).padStart(2, '0')}`);
  const WIDE = names.map((name) => `export const ${name} = 1;\n`).join('');

  test('its exported names are searched, at most ten, and the line says when there are more', async (t) => {
    const world = await mapped(t, {
      'wide.ts': WIDE,
      'a.ts': 'export const read = (bag: any) => bag.limit11;\n',
      'b.ts': 'export const read = (bag: any) => bag.limit02;\n',
    });
    const answer = await world.touch([{ path: 'wide.ts' }]);
    assert.deepEqual(toCheck(answer), ['b.ts']);
    assert.deepEqual(answer.complete?.why, ['name_found_in_text', 'more_names']);
  });

  test('the names of a CommonJS export are searched', async (t) => {
    const world = await mapped(t, {
      'made.js': 'function makeThing() {}\nfunction dropThing() {}\nmodule.exports = { makeThing, dropThing };\n',
      'f.js': 'exports.value = (bag) => bag.dropThing();\n',
    });
    const answer = await world.touch([{ path: 'made.js' }]);
    assert.deepEqual(toCheck(answer), ['f.js']);
  });
});

describe('the line in the questions by kind', () => {
  const FILES: Readonly<Record<string, string>> = {
    'limits.ts': 'export function limitOf(): number {\n  return 1;\n}\n',
    'b.ts': "import { limitOf } from './limits';\nlimitOf();\n",
    'c.ts': "import { limitOf } from './limits';\nlimitOf();\n",
    'd.ts': "import { limitOf } from './limits';\nexport const table = [limitOf];\n",
    'e.ts': 'export const read = (bag: any) => bag.all.limitOf();\n',
  };
  const target = { symbol: 'limitOf', path: 'limits.ts' };

  test('references and callers give it first, with the files that their list does not hold', async (t) => {
    const world = await mapped(t, FILES);
    const references = await world.ask({ kind: 'references', target });
    assert.equal(Object.keys(references)[0], 'complete');
    assert.deepEqual(toCheck(references), ['e.ts']);
    const callers = await world.ask({ kind: 'callers', target });
    assert.equal(Object.keys(callers)[0], 'complete');
    // `d.ts` passes the function on. It is no caller, and it is a place to examine.
    assert.deepEqual(toCheck(callers), ['d.ts', 'e.ts']);
    assert.deepEqual(toCheck(await world.ask({ kind: 'impact', target })), ['e.ts']);
  });

  test('each page gives the same line, and no file of another page is in it', async (t) => {
    const world = await mapped(t, FILES);
    const first = await world.ask({ kind: 'references', target, limit: 1 });
    assert.ok(first.more !== undefined);
    const second = await world.ask({ kind: 'references', target, limit: 1, cursor: first.more });
    assert.deepEqual([toCheck(first), toCheck(second)], [['e.ts'], ['e.ts']]);
  });

  test('a question about no users has no line', async (t) => {
    const world = await mapped(t, FILES);
    for (const kind of ['definitions', 'callees', 'hierarchy', 'imports'] as const) {
      assert.equal((await world.ask({ kind, target })).complete, undefined, kind);
    }
  });
});

interface PublishedCase {
  readonly id: string;
  readonly name: string;
  readonly definedIn: string;
  readonly users: readonly string[];
  readonly files: Readonly<Record<string, string>>;
}

const PUBLISHED = (
  JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '__fixtures__', 'complete', 'published-cases.json'), 'utf8')) as {
    readonly cases: readonly PublishedCase[];
  }
).cases;

test('the fixtures hold the eight published cases', () => {
  assert.deepEqual(
    PUBLISHED.map((each) => each.id),
    ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8'],
  );
});

for (const each of PUBLISHED) {
  test(`published case ${each.id}: each file that uses the name is in the list or in the line`, async (t) => {
    const world = await mapped(t, each.files);
    const answer = await world.touch([{ symbol: each.name, path: each.definedIn }]);
    assert.equal(answer.targets.length, 1, 'the name is found');
    const told = new Set([...usersOf(answer), ...toCheck(answer)]);
    assert.deepEqual(
      each.users.filter((file) => !told.has(file)),
      [],
    );
    if (each.users.some((file) => !usersOf(answer).includes(file))) assert.equal(answer.complete?.complete, false);
  });
}
