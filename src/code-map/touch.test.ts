// `touch` over a made-up back-end: what it says of a question with no target, of a name with more definitions than one,
// how it groups what it found by file, in which order it lists the files and where it stops.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCodeMap } from './index.ts';
import type { TouchOptions } from './index.ts';
import type { BackEnd, DependentsOptions, MapUse, Target, TargetRef } from './types.ts';

const span = (line: number) => ({ startLine: line, startColumn: 0, endLine: line, endColumn: 1 });

const defined = (file: string, line: number, qualifiedName = 'load'): Target => ({
  identity: { repo: 'r', path: file, qualifiedName, kind: 'function' },
  name: qualifiedName,
  kind: 'function',
  path: file,
  span: span(line),
  confidence: 'EXTRACTED',
  handle: `${file}:${String(line)}`,
});

const fileTarget = (file: string): Target => ({ identity: null, name: file, kind: 'file', path: file, confidence: 'EXTRACTED' });

/** A file that imports the target. */
const usedBy = (file: string, line: number, hop: number): MapUse => ({
  identity: null,
  name: file,
  kind: 'file',
  path: file,
  span: span(line),
  hop,
  via: 'import',
  tier: 'grammar',
  confidence: 'EXTRACTED',
  handle: file,
});

/** A function that calls the target. */
const calledBy = (file: string, name: string, line: number, hop: number): MapUse => ({
  ...usedBy(file, line, hop),
  identity: { repo: 'r', path: file, qualifiedName: name, kind: 'function' },
  name,
  kind: 'function',
  via: 'call',
});

type Uses = readonly MapUse[] | ((target: Target, options: DependentsOptions) => Promise<readonly MapUse[]> | readonly MapUse[]);

/** A back-end that gives `targets` for every symbol and `uses` for each target, and counts what it was asked. */
function fake(targets: readonly Target[], uses: Uses = []) {
  const read = { watermark: { seq: 1, stalePaths: [] }, degraded: [], capped: false };
  const asked: TargetRef[] = [];
  const walks: DependentsOptions[] = [];
  const backEnd: BackEnd = {
    id: 'alpha',
    status: () => Promise.resolve({ id: 'alpha', state: 'ready' }),
    resolve: (_worktree, ref) => {
      asked.push(ref);
      return Promise.resolve({ ...read, targets });
    },
    dependents: async (of, options) => {
      walks.push(options);
      const found: MapUse[] = [];
      for (const target of of) found.push(...(typeof uses === 'function' ? await uses(target, options) : uses));
      return { ...read, uses: found };
    },
  };
  return { backEnd, asked, walks };
}

const touched = (backEnd: BackEnd, refs: readonly TargetRef[], options: Omit<TouchOptions, 'worktree'> = {}) =>
  createCodeMap({ backEnds: { alpha: backEnd } }).touch(refs, { worktree: '/repo', ...options });

const LOAD = [{ symbol: 'load' }];

test('a question with no target says that one is needed, and asks no back-end', async () => {
  const { backEnd, asked } = fake([defined('a.ts', 0)]);
  const answer = await touched(backEnd, []);
  assert.deepEqual(answer.targets, []);
  assert.deepEqual(answer.users, { items: [], back_end: null, tier: 'grammar', total: 0 });
  assert.deepEqual(answer.distant, { items: [], back_end: null, tier: 'grammar', total: 0 });
  assert.deepEqual(answer.gaps, [{ code: 'no_target', about: '' }]);
  assert.deepEqual(asked, []);
});

test('two definitions of one name are both targets, listed by path and line', async () => {
  const { backEnd } = fake([defined('b.ts', 0), defined('a.ts', 8, 'Box.load'), defined('a.ts', 2)]);
  const answer = await touched(backEnd, LOAD);
  assert.deepEqual(
    answer.targets.map((target) => [target.path, target.span?.startLine]),
    [
      ['a.ts', 2],
      ['a.ts', 8],
      ['b.ts', 0],
    ],
  );
  assert.deepEqual(answer.gaps, [{ code: 'ambiguous', about: 'load' }]);
});

test('a target that two refs name is listed once, and files that use it through others stand apart', async () => {
  const uses = [usedBy('d.ts', 0, 2), usedBy('c.ts', 0, 1), usedBy('b.ts', 4, 1)];
  const { backEnd } = fake([defined('a.ts', 0)], uses);
  const answer = await touched(backEnd, [{ symbol: 'load' }, { path: 'a.ts', line: 1 }]);
  assert.equal(answer.targets.length, 1);
  assert.deepEqual(
    answer.users.items.map((file) => [file.hop, file.path]),
    [
      [1, 'b.ts'],
      [1, 'c.ts'],
    ],
  );
  assert.deepEqual(
    answer.distant.items.map((file) => [file.hop, file.path]),
    [[2, 'd.ts']],
  );
  assert.equal(answer.users.total, 2);
  assert.equal(answer.distant.total, 1);
});

/** `count` functions of `file` that call the target, at `hop`. */
const callers = (file: string, count: number, hop = 1): MapUse[] => Array.from({ length: count }, (_, at) => calledBy(file, `f${String(at)}`, at, hop));

test('files with more uses come first, and each file is listed once', async () => {
  const { backEnd } = fake([defined('a.ts', 0)], [...callers('z.ts', 2), ...callers('m.ts', 5), ...callers('c.ts', 2)]);
  const answer = await touched(backEnd, LOAD);
  assert.deepEqual(
    answer.users.items.map((file) => [file.path, file.uses]),
    [
      ['m.ts', 5],
      ['c.ts', 2],
      ['z.ts', 2],
    ],
  );
  assert.deepEqual(
    answer.users.items[0]?.places.map((place) => place.name),
    ['f0', 'f1', 'f2', 'f3', 'f4'],
  );
});

test('equal files are ordered by path', async () => {
  const uses = [usedBy('b/a.ts', 0, 1), usedBy('a.ts', 0, 1), usedBy('B.ts', 0, 1)];
  const first = await touched(fake([defined('t.ts', 0)], uses).backEnd, LOAD);
  const second = await touched(fake([defined('t.ts', 0)], uses.toReversed()).backEnd, LOAD);
  assert.deepEqual(
    first.users.items.map((file) => file.path),
    ['B.ts', 'a.ts', 'b/a.ts'],
  );
  assert.deepEqual(second.users, first.users);
});

test('a file at hop 1 and at hop 2 is listed once at hop 1 with the uses of hop 1', async () => {
  const { backEnd } = fake([defined('a.ts', 0)], [calledBy('b.ts', 'far', 9, 2), calledBy('b.ts', 'near', 3, 1), calledBy('b.ts', 'farther', 12, 2)]);
  const answer = await touched(backEnd, LOAD);
  assert.deepEqual(
    answer.users.items.map((file) => [file.path, file.hop, file.uses, file.places.map((place) => place.name)]),
    [['b.ts', 1, 1, ['near']]],
  );
  assert.deepEqual(answer.distant.items, []);
});

test('a file that uses two targets is listed once with both named', async () => {
  const targets = [defined('a.ts', 0), defined('z.ts', 0, 'save')];
  const { backEnd } = fake(targets, (target) =>
    target.name === 'load' ? [calledBy('b.ts', 'run', 3, 1)] : [calledBy('b.ts', 'run', 3, 1), calledBy('b.ts', 'store', 8, 1)],
  );
  const answer = await touched(backEnd, LOAD);
  assert.deepEqual(
    answer.users.items.map((file) => [file.path, file.uses, file.of.map((target) => target.name)]),
    [['b.ts', 2, ['load', 'save']]],
  );
});

test('depth 0 gives the targets only and says so', async () => {
  const { backEnd, walks } = fake([defined('a.ts', 0)], [usedBy('b.ts', 0, 1)]);
  const answer = await touched(backEnd, LOAD, { depth: 0 });
  assert.equal(answer.targets.length, 1);
  assert.deepEqual(answer.users.items, []);
  assert.deepEqual(answer.distant.items, []);
  assert.deepEqual(answer.gaps, [{ code: 'depth_zero', about: '' }]);
  assert.deepEqual(walks, []);
});

test('a depth above the maximum is lowered with a gap, and 2 hops are the default', async () => {
  const high = fake([defined('a.ts', 0)]);
  const answer = await touched(high.backEnd, LOAD, { depth: 9 });
  assert.equal(high.walks[0]?.depth, 5);
  assert.deepEqual(answer.gaps, [{ code: 'depth_reduced', about: '' }]);

  const plain = fake([defined('a.ts', 0)]);
  assert.deepEqual((await touched(plain.backEnd, LOAD)).gaps, []);
  assert.equal(plain.walks[0]?.depth, 2);
});

test('the file of the target is listed only for another symbol in it, as inside the file', async () => {
  const load = defined('a.ts', 0);
  const uses = [calledBy('a.ts', 'load', 0, 1), usedBy('a.ts', 0, 1), calledBy('a.ts', 'twice', 5, 1), calledBy('b.ts', 'run', 1, 1)];
  const answer = await touched(fake([load], uses).backEnd, LOAD);
  assert.deepEqual(
    answer.users.items.map((file) => [file.path, file.places.map((place) => [place.name, place.inside ?? false])]),
    [
      ['a.ts', [['twice', true]]],
      ['b.ts', [['run', false]]],
    ],
  );

  const onlyItself = await touched(fake([load], [calledBy('a.ts', 'load', 0, 1)]).backEnd, LOAD);
  assert.deepEqual(onlyItself.users.items, []);
  const ofFile = await touched(fake([fileTarget('a.ts')], [usedBy('a.ts', 0, 1)]).backEnd, [{ path: 'a.ts' }]);
  assert.deepEqual(ofFile.users.items, []);
});

test('500 users with a limit of 50 give 50 files, the total and the gap capped', async () => {
  const uses = Array.from({ length: 500 }, (_, at) => usedBy(`u/${String(at).padStart(3, '0')}.ts`, 0, 1));
  const answer = await touched(fake([defined('a.ts', 0)], uses).backEnd, LOAD, { files: 50 });
  assert.equal(answer.users.items.length, 50);
  assert.equal(answer.users.items[49]?.path, 'u/049.ts');
  assert.equal(answer.users.total, 500);
  assert.deepEqual(answer.gaps, [{ code: 'capped', about: 'users' }]);
});

test('a question that passes its time stops and says so', async () => {
  const targets = [defined('a.ts', 0), defined('z.ts', 0, 'save')];
  const { backEnd, walks } = fake(targets, async (_target, options) => {
    await new Promise<void>((resolve) => {
      const late = setTimeout(resolve, 2000);
      options.signal?.addEventListener('abort', () => {
        clearTimeout(late);
        resolve();
      });
    });
    return [usedBy('b.ts', 0, 1)];
  });
  const answer = await touched(backEnd, LOAD, { waitMs: 10 });
  assert.equal(walks.length, 1);
  assert.deepEqual(
    answer.users.items.map((file) => file.path),
    ['b.ts'],
  );
  assert.deepEqual(
    answer.gaps.filter((gap) => gap.code === 'capped'),
    [{ code: 'capped', about: 'time' }],
  );
});

test('direct users come first, then tests, then distant files', async () => {
  const uses = [usedBy('far.ts', 0, 2), ...callers('far.ts', 4, 2), usedBy('a.test.ts', 0, 2), usedBy('near.ts', 0, 1)];
  const answer = await touched(fake([defined('a.ts', 0)], uses).backEnd, LOAD);
  assert.deepEqual(
    [answer.users, answer.tests, answer.distant].map((section) => section?.items.map((file) => file.path)),
    [['near.ts'], ['a.test.ts'], ['far.ts']],
  );
});
