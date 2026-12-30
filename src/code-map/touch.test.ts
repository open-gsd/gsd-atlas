// `touch` over a made-up back-end: what it says of a question with no target, of a name with more definitions than one,
// and in which order it lists what it found.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCodeMap } from './index.ts';
import type { BackEnd, MapUse, Target, TargetRef } from './types.ts';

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

/** A back-end that gives `targets` for every symbol and `uses` for them, and counts what it was asked. */
function fake(targets: readonly Target[], uses: readonly MapUse[] = []): { readonly backEnd: BackEnd; readonly asked: TargetRef[] } {
  const read = { watermark: { seq: 1, stalePaths: [] }, degraded: [], capped: false };
  const asked: TargetRef[] = [];
  const backEnd: BackEnd = {
    id: 'alpha',
    status: () => Promise.resolve({ id: 'alpha', state: 'ready' }),
    resolve: (_worktree, ref) => {
      asked.push(ref);
      return Promise.resolve({ ...read, targets });
    },
    dependents: () => Promise.resolve({ ...read, uses }),
  };
  return { backEnd, asked };
}

const touched = (backEnd: BackEnd, refs: readonly TargetRef[]) => createCodeMap({ backEnds: { alpha: backEnd } }).touch(refs, { worktree: '/repo' });

test('a question with no target says that one is needed, and asks no back-end', async () => {
  const { backEnd, asked } = fake([defined('a.ts', 0)]);
  const answer = await touched(backEnd, []);
  assert.deepEqual(answer.targets, []);
  assert.deepEqual(answer.users, { items: [], back_end: null, tier: 'grammar', total: 0 });
  assert.deepEqual(answer.gaps, [{ code: 'no_target', about: '' }]);
  assert.deepEqual(asked, []);
});

test('two definitions of one name are both targets, listed by path and line', async () => {
  const { backEnd } = fake([defined('b.ts', 0), defined('a.ts', 8, 'Box.load'), defined('a.ts', 2)]);
  const answer = await touched(backEnd, [{ symbol: 'load' }]);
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

test('a target that two refs name is listed once, and users are listed by hop, then path', async () => {
  const uses = [usedBy('d.ts', 0, 2), usedBy('c.ts', 0, 1), usedBy('b.ts', 4, 1)];
  const { backEnd } = fake([defined('a.ts', 0)], uses);
  const answer = await touched(backEnd, [{ symbol: 'load' }, { path: 'a.ts', line: 1 }]);
  assert.equal(answer.targets.length, 1);
  assert.deepEqual(
    answer.users.items.map((use) => [use.hop, use.path]),
    [
      [1, 'b.ts'],
      [1, 'c.ts'],
      [2, 'd.ts'],
    ],
  );
  assert.equal(answer.users.total, 3);
});
