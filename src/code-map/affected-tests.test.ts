// The tests that a change may break: which paths are tests, what the walk finds of them, what a search of their text
// adds, and what the section says it may miss. The walk is made up; the text search is that of the alpha back-end.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import type { Reader } from '../fact-store/index.ts';
import type { SourceTree } from '../source-tree/index.ts';
import { createAlphaBackEnd, createCodeMap } from './index.ts';
import type { BackEnd, MapUse, Target, TargetRef } from './types.ts';

const MAY_BE_MISSING = 'A test can be missing from this list.';
const NOT_SEARCHED = 'Atlas did not examine all test files.';

const span = (line: number) => ({ startLine: line, startColumn: 0, endLine: line, endColumn: 1 });

const defined = (file: string, name = 'load'): Target => ({
  identity: { repo: 'r', path: file, qualifiedName: name, kind: 'function' },
  name,
  kind: 'function',
  path: file,
  span: span(0),
  confidence: 'EXTRACTED',
  handle: file,
});

const imports = (file: string, hop = 1): MapUse => ({
  identity: null,
  name: file,
  kind: 'file',
  path: file,
  span: span(0),
  hop,
  via: 'import',
  tier: 'grammar',
  confidence: 'EXTRACTED',
  handle: file,
});

const hashOf = (text: string): string => createHash('sha1').update(text).digest('hex');

interface World {
  /** The files of the index, as the disk has them. */
  readonly files?: Readonly<Record<string, string>>;
  /** Files whose text on disk is another one than in the index. */
  readonly edited?: readonly string[];
  readonly targets?: readonly Target[];
  readonly uses?: readonly MapUse[];
}

/** A Code Map over one made-up walk, with the text search of the alpha back-end over the files of the world. */
function world({ files = {}, edited = [], targets = [defined('src/load.ts')], uses = [] }: World) {
  const read: string[] = [];
  const tree: Pick<SourceTree, 'readText' | 'hashPaths'> = {
    readText: (_worktree, file) => {
      read.push(file);
      const text = files[file];
      return Promise.resolve(text === undefined ? { kind: 'missing' } : { kind: 'ok', text });
    },
    hashPaths: (_worktree, paths) =>
      Promise.resolve({
        files: new Map(paths.map((file) => [file, hashOf(edited.includes(file) ? 'edited' : (files[file] ?? ''))])),
        diagnostics: [],
      }),
  };
  const indexed = new Map(Object.entries(files).map(([file, text]) => [file, hashOf(text)]));
  const reader = {
    files: () => Promise.resolve({ data: indexed, watermark: { seq: 2, stalePaths: [] } }),
    // The files of these worlds have no imports to read.
    fileFacts: () => Promise.resolve({ data: null, watermark: { seq: 1, stalePaths: [] } }),
  } as unknown as Reader;
  const seen = { watermark: { seq: 1, stalePaths: [] }, degraded: [], capped: false };
  const backEnd: BackEnd = {
    ...createAlphaBackEnd({ reader: () => reader, tree }),
    resolve: () => Promise.resolve({ ...seen, targets }),
    dependents: () => Promise.resolve({ ...seen, uses }),
  };
  const touch = (refs: readonly TargetRef[] = [{ symbol: 'load' }]) =>
    createCodeMap({ backEnds: { alpha: backEnd } }).touch(refs, { worktree: '/repo' });
  // A back-end that can not compare a list of users with a text search (./complete.ts), so the only files that are read
  // are those that the search of the tests reads.
  const touchTests = () =>
    createCodeMap({ backEnds: { alpha: { ...backEnd, sourceOf: undefined } } }).touch([{ symbol: 'load' }], { worktree: '/repo' });
  return { touch, touchTests, read, backEnd };
}

const paths = (files: ReadonlyArray<{ readonly path: string }>): string[] => files.map((file) => file.path);

test('a file is a test by its name or by a folder of its path', async () => {
  const tests = ['a.spec.js', 'a.test.ts', 'test/x.js', 'tests/x.js', 'x/__tests__/x.js'];
  const answer = await world({ uses: tests.map((file) => imports(file)) }).touch();
  assert.deepEqual(paths(answer.tests?.items ?? []), tests);
  assert.deepEqual(answer.users.items, []);
});

test('test-kit is no test', async () => {
  const others = ['contest/x.ts', 'src/test-kit/x.ts', 'src/test.ts', 'src/testing/x.ts'];
  const answer = await world({ uses: others.map((file) => imports(file)) }).touch();
  assert.deepEqual(paths(answer.users.items), others);
  assert.deepEqual(answer.tests?.items, []);
});

test('a test that imports the target is a test and no direct user', async () => {
  const answer = await world({ uses: [imports('src/run.ts'), imports('src/load.test.ts')] }).touch();
  assert.deepEqual(paths(answer.users.items), ['src/run.ts']);
  assert.deepEqual(paths(answer.tests?.items ?? []), ['src/load.test.ts']);
  assert.equal(answer.tests?.total, 1);
});

test('a test that uses the target through a file is listed after the ones that use it directly', async () => {
  const answer = await world({ uses: [imports('test/a.ts', 2), imports('test/z.ts', 1), imports('src/run.ts')] }).touch();
  assert.deepEqual(
    answer.tests?.items.map((file) => [file.path, file.hop]),
    [
      ['test/z.ts', 1],
      ['test/a.ts', 2],
    ],
  );
});

test('a test that names the file only in text is found', async () => {
  const answer = await world({
    files: {
      'src/load.ts': 'export function load() {}\n',
      'test/start.ts': "spawn('node', ['src/load.ts']);\n\nspawn('node', ['src/load.ts']);\n",
      'test/loads.ts': 'loads();\n',
      'test/walked.ts': 'load();\n',
      'src/notes.ts': '// load\n',
    },
    uses: [imports('test/walked.ts')],
  }).touch();
  assert.deepEqual(
    answer.tests?.items.map((file) => [file.path, file.namedInText ?? false, file.lines, file.of.map((target) => target.name)]),
    [
      ['test/walked.ts', false, undefined, ['load']],
      ['test/start.ts', true, [1, 3], ['load']],
    ],
  );
  assert.equal(answer.tests?.note, MAY_BE_MISSING);
});

test('the search looks for the file name without its ending, in the test files of the index only', async () => {
  const made = world({
    targets: [defined('src/store.ts', 'open'), defined('src/two/reader.ts', 'read')],
    files: { 'src/store.ts': 'store\n', 'src/other.ts': 'reader\n', 'test/a.ts': "run('reader');\n" },
  });
  const answer = await made.touchTests();
  assert.deepEqual(made.read, ['test/a.ts']);
  assert.deepEqual(
    answer.tests?.items.map((file) => [file.path, file.of.map((target) => target.name)]),
    [['test/a.ts', ['read']]],
  );
});

test('the section always says that a test may be missing', async () => {
  assert.equal((await world({}).touch()).tests?.note, MAY_BE_MISSING);
  assert.equal((await world({ targets: [] }).touch()).tests?.note, MAY_BE_MISSING);
  assert.equal((await world({}).touch([])).tests?.note, MAY_BE_MISSING);
});

test('a test file that changed since it was indexed is not searched, and the section says so', async () => {
  const answer = await world({ files: { 'test/a.ts': "'load'\n" }, edited: ['test/a.ts'] }).touch();
  assert.deepEqual(answer.tests?.items, []);
  assert.equal(answer.tests?.note, `${MAY_BE_MISSING} ${NOT_SEARCHED}`);
});

test('a search that fails leaves the tests of the walk, with a gap', async () => {
  const made = world({ uses: [imports('test/walked.ts')] });
  const failing: BackEnd = { ...made.backEnd, searchText: () => Promise.reject(new Error('the search failed')) };
  const answer = await createCodeMap({ backEnds: { alpha: failing } }).touch([{ symbol: 'load' }], { worktree: '/repo' });
  assert.deepEqual(paths(answer.tests?.items ?? []), ['test/walked.ts']);
  assert.equal(answer.tests?.note, `${MAY_BE_MISSING} ${NOT_SEARCHED}`);
  assert.deepEqual(answer.gaps, [{ code: 'back_end_failed', about: 'alpha' }]);
});

test('a target that is a test has no tests of its own, and nothing fails', async () => {
  const made = world({
    targets: [defined('test/load.ts')],
    files: { 'test/load.ts': 'load\n', 'test/other.ts': "'load'\n" },
    uses: [{ ...imports('test/load.ts'), via: 'call' }],
  });
  const answer = await made.touchTests();
  assert.deepEqual(answer.tests?.items, []);
  assert.deepEqual(answer.users.items, []);
  assert.deepEqual(answer.gaps, []);
  assert.deepEqual(made.read, [], 'the name of a test is not searched');
});

/** The tests that are listed by their text for the one target `target`, among the files of the world. */
async function byText(target: string, files: Readonly<Record<string, string>>): Promise<string[]> {
  const answer = await world({ targets: [defined(target)], files }).touch();
  return paths(answer.tests?.items ?? []);
}

const TWO_INDEXES = {
  'a/index.ts': '',
  'b/index.ts': '',
  'test/a.ts': "spawn('node', ['../a/index.ts']);\n",
  'test/word.ts': 'const index = 0;\n',
};

test('a name that two files have is searched for with its folder', async () => {
  assert.deepEqual(await byText('a/index.ts', TWO_INDEXES), ['test/a.ts']);
  assert.deepEqual(await byText('b/index.ts', TWO_INDEXES), []);
});

test('a name that one file has is searched for bare', async () => {
  assert.deepEqual(await byText('a/store.ts', { 'a/store.ts': '', 'test/word.ts': 'store\n' }), ['test/word.ts']);
});

test('folders are added until one file has the name', async () => {
  const files = {
    'x/lib/index.ts': '',
    'y/lib/index.ts': '',
    'z/lib/index.ts': '',
    'test/folder.ts': "'lib/index'\n",
    'test/x.ts': "'../x/lib/index'\n",
    'test/y.ts': "'../y/lib/index'\n",
  };
  assert.deepEqual(await byText('x/lib/index.ts', files), ['test/x.ts']);
});

test('a file in the root whose name others have is searched for with its ending', async () => {
  const files = { 'index.ts': '', 'a/index.ts': '', 'test/root.ts': "run('index.ts');\n", 'test/word.ts': 'index\n' };
  assert.deepEqual(await byText('index.ts', files), ['test/root.ts']);
});

test('a path is found with either separator, and a hyphen is part of a name in it', async () => {
  const files = {
    'map/index.ts': '',
    'b/index.ts': '',
    'test/doubled.ts': "'map\\\\index.ts'\n",
    'test/other.ts': "'code-map/index'\n",
    'test/raw.ts': 'String.raw`..\\map\\index`\n',
    'test/suffixed.ts': "'map/index-old'\n",
  };
  assert.deepEqual(await byText('map/index.ts', files), ['test/doubled.ts', 'test/raw.ts']);
});

test('each file is listed with the targets that its text names, and their lines', async () => {
  const answer = await world({
    targets: [defined('a/index.ts', 'first'), defined('b/index.ts', 'second')],
    files: { ...TWO_INDEXES, 'test/both.ts': "'b/index'\n\n'a/index'\n" },
  }).touch();
  assert.deepEqual(
    answer.tests?.items.map((file) => [file.path, file.lines, file.of.map((target) => target.name)]),
    [
      ['test/a.ts', [1], ['first']],
      ['test/both.ts', [1, 3], ['first', 'second']],
    ],
  );
});
