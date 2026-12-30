// The text search of the alpha back-end: whole words in the files of one snapshot, what it says of files that are another
// one now, and where it stops. The tree is made up, so a test can change a file between two calls; line ends are checked
// with git itself.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { allowAll, createRealRunner } from '../../command-runner/index.ts';
import type { Reader } from '../../fact-store/index.ts';
import { createSourceTree } from '../../source-tree/index.ts';
import type { SourceTree } from '../../source-tree/index.ts';
import { createTempGitRepo } from '../../test-kit/index.ts';
import { createAlphaBackEnd } from '../index.ts';
import type { MapSnapshot, SearchOptions, TextHits } from '../index.ts';

const hashOf = (text: string): string => createHash('sha1').update(text).digest('hex');

/** A Source Tree over a map of texts; `onRead` runs after a text was handed out. */
function madeTree(files: Readonly<Record<string, string>>) {
  const disk = new Map(Object.entries(files));
  const calls: string[] = [];
  const hooks: { onRead?: (file: string) => void } = {};
  const tree: Pick<SourceTree, 'readText' | 'hashPaths'> = {
    readText: (_worktree, file, options) => {
      calls.push(`read ${file}`);
      const text = disk.get(file);
      if (text === undefined) return Promise.resolve({ kind: 'missing' });
      if (Buffer.byteLength(text) > (options?.maxBytes ?? Infinity)) return Promise.resolve({ kind: 'too_large' });
      hooks.onRead?.(file);
      return Promise.resolve({ kind: 'ok', text });
    },
    hashPaths: (_worktree, paths) => {
      calls.push('hash');
      const found = paths.flatMap((file) => {
        const text = disk.get(file);
        return text === undefined ? [] : [[file, hashOf(text)] as const];
      });
      return Promise.resolve({ files: new Map(found), diagnostics: [] });
    },
  };
  /** The files as they are now. */
  const snapshot = (stalePaths: readonly string[] = [], seq = 3): MapSnapshot => ({
    watermark: { seq, stalePaths: [...stalePaths] },
    files: new Map([...disk].map(([file, text]) => [file, hashOf(text)])),
  });
  return { tree, disk, calls, hooks, snapshot };
}

const NO_READER = (): Reader => {
  throw new Error('this test reads no index');
};

const CAPS = { files: 100, bytes: 1_000_000 };

function search(tree: Pick<SourceTree, 'readText' | 'hashPaths'>, words: readonly string[], options: SearchOptions, worktree = '/repo'): Promise<TextHits> {
  const backEnd = createAlphaBackEnd({ reader: NO_READER, tree });
  assert.ok(backEnd.searchText, 'the alpha back-end searches text');
  return backEnd.searchText(worktree, words, options);
}

const found = (answer: TextHits) => answer.hits.map((hit) => [hit.path, hit.word, hit.lines]);

test('the snapshot is every file of the index with its hash, at the watermark of that read', async () => {
  const files = new Map([['a.ts', 'h1']]);
  const reader = { files: () => Promise.resolve({ data: files, watermark: { seq: 7, stalePaths: ['b.ts'] } }) } as unknown as Reader;
  const backEnd = createAlphaBackEnd({ reader: () => reader, tree: madeTree({}).tree });
  assert.ok(backEnd.snapshot, 'the alpha back-end gives a snapshot');
  assert.deepEqual(await backEnd.snapshot('/repo'), { watermark: { seq: 7, stalePaths: ['b.ts'] }, files });
});

test('the hits carry the watermark of the snapshot', async () => {
  const made = madeTree({ 'b.ts': 'x\nload();\n', 'a.ts': 'load(load);\r\n\r\nload;\n', 'c.ts': 'other\n' });
  const answer = await search(made.tree, ['load'], { snapshot: made.snapshot([], 41), ...CAPS });
  assert.deepEqual(answer.watermark, { seq: 41, stalePaths: [] });
  assert.deepEqual(found(answer), [
    ['a.ts', 'load', [1, 3]],
    ['b.ts', 'load', [2]],
  ]);
  assert.deepEqual(answer.changed, []);
  assert.equal(answer.cut, false);
});

test('every file that changed since the snapshot is listed', async () => {
  const made = madeTree({ 'a.ts': 'LIMIT\n', 'b.ts': 'LIMIT\n', 'c.ts': 'none\n', 'd.ts': 'LIMIT\n', 'e.ts': 'LIMIT\n' });
  const snapshot = made.snapshot();
  made.disk.set('b.ts', 'LIMIT // edited\n');
  made.disk.set('c.ts', 'still none\n');
  made.disk.delete('e.ts');
  // Two files are read, so `c.ts` holds no word and `e.ts` lies after the cut.
  const answer = await search(made.tree, ['LIMIT'], { snapshot, files: 2, bytes: 1_000_000 });
  assert.deepEqual(answer.changed, ['b.ts', 'c.ts', 'e.ts']);
  assert.deepEqual(found(answer), [['a.ts', 'LIMIT', [1]]]);
  assert.equal(answer.cut, true);
});

test('a file that changes during the search is named and gives no hit', async () => {
  const made = madeTree({ 'a.ts': 'LIMIT\n', 'b.ts': 'LIMIT\n' });
  const snapshot = made.snapshot();
  // `a.ts` was read as it stood in the snapshot and is written again before the hashes are asked.
  made.hooks.onRead = (file) => {
    if (file === 'b.ts') made.disk.set('a.ts', 'LIMIT // written during the search\n');
  };
  const answer = await search(made.tree, ['LIMIT'], { snapshot, ...CAPS });
  assert.deepEqual(answer.changed, ['a.ts']);
  assert.deepEqual(found(answer), [['b.ts', 'LIMIT', [1]]]);
  assert.equal(made.calls.filter((call) => call === 'hash').length, 1, 'the hashes are asked once');
  assert.equal(made.calls.at(-1), 'hash', 'and after the last read');
});

test('a stale path of the snapshot is changed, and a file made after it is not looked at', async () => {
  const made = madeTree({ 'a.ts': 'LIMIT\n', 'b.ts': 'LIMIT\n' });
  const snapshot = made.snapshot(['b.ts', 'gone.ts']);
  made.disk.set('new.ts', 'LIMIT\n');
  const answer = await search(made.tree, ['LIMIT'], { snapshot, ...CAPS });
  assert.deepEqual(answer.changed, ['b.ts']);
  assert.deepEqual(found(answer), [['a.ts', 'LIMIT', [1]]]);
  assert.equal(made.calls.includes('read new.ts'), false);
});

test('a word is found whole, by the letters of a JavaScript name in one normal form', async () => {
  const made = madeTree({
    'no.ts': 'LIMITS $LIMIT LIMIT$ _LIMIT LIMIT2 éLIMIT LIMITé LIMIT\u200cx 𝑥LIMIT LIMIT\u0302\n',
    'yes.ts': 'x.LIMIT\n(LIMIT)\nconst a = "LIMIT";\n',
    'two.ts': 'const cafe\u0301 = 1;\n',
    'plain.ts': 'const cafe = 1;\n',
  });
  const answer = await search(made.tree, ['LIMIT', 'caf\u00e9'], { snapshot: made.snapshot(), ...CAPS });
  assert.deepEqual(found(answer), [
    ['two.ts', 'caf\u00e9', [1]],
    ['yes.ts', 'LIMIT', [1, 2, 3]],
  ]);
  const asWritten = await search(made.tree, ['cafe'], { snapshot: made.snapshot(), ...CAPS });
  assert.deepEqual(found(asWritten), [['plain.ts', 'cafe', [1]]]);
});

test('a word is compared as plain text, and an empty one finds nothing', async () => {
  const made = madeTree({ 'a.ts': "spawn('src/a.b+c(1).ts');\nsrc/aXb\n" });
  const answer = await search(made.tree, ['a.b+c(1)', ''], { snapshot: made.snapshot(), ...CAPS });
  assert.deepEqual(found(answer), [['a.ts', 'a.b+c(1)', [1]]]);
});

test('only the files that the caller picks are searched', async () => {
  const made = madeTree({ 'a.ts': 'LIMIT\n', 'b.ts': 'LIMIT\n' });
  const snapshot = made.snapshot();
  made.disk.set('a.ts', 'changed, and not picked\n');
  const answer = await search(made.tree, ['LIMIT'], { snapshot, ...CAPS, paths: ['b.ts', 'not-in-the-snapshot.ts'] });
  assert.deepEqual(found(answer), [['b.ts', 'LIMIT', [1]]]);
  assert.deepEqual(answer.changed, []);
  assert.deepEqual(made.calls, ['read b.ts', 'hash']);
});

test('the caps on files and bytes and an aborted signal give a cut answer', async () => {
  const made = madeTree({ 'c.ts': 'LIMIT\n', 'a.ts': 'LIMIT\n', 'b.ts': 'LIMIT\n' });
  const snapshot = made.snapshot();

  const fewFiles = await search(made.tree, ['LIMIT'], { snapshot, files: 2, bytes: 1_000_000 });
  assert.equal(fewFiles.cut, true);
  assert.deepEqual(
    fewFiles.hits.map((hit) => hit.path),
    ['a.ts', 'b.ts'],
  );

  const fewBytes = await search(made.tree, ['LIMIT'], { snapshot, files: 100, bytes: 13 });
  assert.equal(fewBytes.cut, true);
  assert.deepEqual(
    fewBytes.hits.map((hit) => hit.path),
    ['a.ts', 'b.ts'],
  );

  const late = await search(made.tree, ['LIMIT'], { snapshot, ...CAPS, signal: AbortSignal.abort() });
  assert.equal(late.cut, true);
  assert.deepEqual(late.hits, []);

  const all = await search(made.tree, ['LIMIT'], { snapshot, files: 3, bytes: 18 });
  assert.equal(all.cut, false);
  assert.equal(all.hits.length, 3);
});

test('a file that git stores with other line ends than the disk has is not changed', async (t) => {
  const repo = await createTempGitRepo({ runner: createRealRunner({ decide: allowAll }) });
  t.after(() => repo.cleanup());
  await repo.setConfig('core.autocrlf', 'true');
  repo.write('a.ts', 'const LIMIT = 1;\n');
  await repo.commitAll('one file');
  const stored = (await repo.git(['rev-parse', 'HEAD:a.ts'])).trim();
  fs.writeFileSync(path.join(repo.dir, 'a.ts'), 'const LIMIT = 1;\r\n');

  const tree = createSourceTree({ runner: createRealRunner(), repoDir: repo.dir, envOverlay: repo.envOverlay });
  const snapshot = { watermark: { seq: 1, stalePaths: [] }, files: new Map([['a.ts', stored]]) };
  const answer = await search(tree, ['LIMIT'], { snapshot, ...CAPS }, repo.dir);
  assert.deepEqual(answer.changed, []);
  assert.deepEqual(found(answer), [['a.ts', 'LIMIT', [1]]]);
});
