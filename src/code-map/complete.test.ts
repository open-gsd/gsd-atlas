// What a list of users may miss (D-15, MAP-19): the files that a text search finds and the list does not hold, the files
// that load a module from a computed path, and every reason why the search itself may not be whole. Most cases run over a
// real repository with the real index and the real search; where a case is about a cap, a made-up tree stands in.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
import { createAlphaBackEnd } from './index.ts';
import type { BackEnd, Completeness } from './types.ts';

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
  assert.deepEqual(checked(answer), [['g.js', [2], false]]);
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
