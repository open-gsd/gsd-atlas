// The subsystems of a `touch` answer: which folder a file belongs to, in which order they come, and which files of an
// answer count.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCodeMap } from './index.ts';
import type { TouchOptions } from './index.ts';
import { subsystemsOf } from './subsystems.ts';
import type { BackEnd, MapUse, Target } from './types.ts';

test('the nearest package names the subsystem', () => {
  const files = [
    { path: 'packages/a/src/x.ts', hop: 1 },
    { path: 'packages/a/test/x.test.ts', hop: 2 },
    { path: 'packages/a/plugins/p/y.ts', hop: 2 },
  ];
  assert.deepEqual(subsystemsOf(files, new Set(['packages/a', 'packages/a/plugins/p'])), [
    { path: 'packages/a', files: 2, hop: 1, by: 'package' },
    { path: 'packages/a/plugins/p', files: 1, hop: 2, by: 'package' },
  ]);
});

test('without a package, the first two folders of the path name the subsystem', () => {
  const files = [
    { path: 'src/query/deep/x.ts', hop: 1 },
    { path: 'src/x.ts', hop: 1 },
    { path: 'root.ts', hop: 1 },
  ];
  assert.deepEqual(
    subsystemsOf(files, new Set()).map((subsystem) => [subsystem.path, subsystem.by]),
    [
      ['.', 'path'],
      ['src', 'path'],
      ['src/query', 'path'],
    ],
  );
});

test('subsystems come by hop, then by the number of files, then by name; one that no walk reaches comes last', () => {
  const files = [
    { path: 'far/a.ts', hop: 2 },
    { path: 'far/b.ts', hop: 2 },
    { path: 'far/c.ts', hop: 2 },
    { path: 'near/a.ts', hop: 1 },
    { path: 'two/a.ts', hop: 1 },
    { path: 'two/b.ts', hop: 2 },
    { path: 'named/a.test.ts' },
    { path: 'also/a.ts', hop: 1 },
  ];
  assert.deepEqual(
    subsystemsOf(files, new Set()).map((subsystem) => [subsystem.path, subsystem.files, subsystem.hop]),
    [
      ['two', 2, 1],
      ['also', 1, 1],
      ['near', 1, 1],
      ['far', 3, 2],
      ['named', 1, undefined],
    ],
  );
});

const target: Target = {
  identity: null,
  name: 'packages/core/load.ts',
  kind: 'file',
  path: 'packages/core/load.ts',
  confidence: 'EXTRACTED',
};

const importedBy = (file: string, hop: number): MapUse => ({
  identity: null,
  name: file,
  kind: 'file',
  path: file,
  span: { startLine: 0, startColumn: 0, endLine: 0, endColumn: 1 },
  hop,
  via: 'import',
  tier: 'grammar',
  confidence: 'EXTRACTED',
  handle: file,
});

/** A back-end that gives one target with `uses`, and says which of the folders it is asked about are packages. */
function fake(uses: readonly MapUse[], packages: readonly string[]) {
  const read = { watermark: { seq: 1, stalePaths: [] }, degraded: [], capped: false };
  const asked: (readonly string[])[] = [];
  const backEnd: BackEnd = {
    id: 'alpha',
    status: () => Promise.resolve({ id: 'alpha', state: 'ready' }),
    resolve: () => Promise.resolve({ ...read, targets: [target] }),
    dependents: () => Promise.resolve({ ...read, uses }),
    packageFolders: (_worktree, folders) => {
      asked.push(folders);
      return Promise.resolve(folders.filter((folder) => packages.includes(folder)));
    },
  };
  return { backEnd, asked };
}

const touched = (backEnd: BackEnd, options: Omit<TouchOptions, 'worktree'> = {}) =>
  createCodeMap({ backEnds: { alpha: backEnd } }).touch([{ path: target.path }], { worktree: '/repo', ...options });

test('touch names the subsystems of users, tests and distant files, not of the targets', async () => {
  const uses = [importedBy('packages/app/src/start.ts', 1), importedBy('packages/app/test/start.ts', 1), importedBy('tools/scripts/run.ts', 2)];
  const { backEnd, asked } = fake(uses, ['packages/app', 'packages/core']);
  const answer = await touched(backEnd);
  assert.deepEqual(answer.subsystems, {
    items: [
      { path: 'packages/app', files: 2, hop: 1, by: 'package' },
      { path: 'tools/scripts', files: 1, hop: 2, by: 'path' },
    ],
    back_end: 'alpha',
    tier: 'grammar',
    total: 2,
  });
  assert.deepEqual([...asked[0]!].sort(), ['packages', 'packages/app', 'packages/app/src', 'packages/app/test', 'tools', 'tools/scripts']);
});

test('a change that reaches no other file names no subsystem, without a gap', async () => {
  const { backEnd } = fake([], []);
  const answer = await touched(backEnd);
  assert.deepEqual(answer.subsystems, { items: [], back_end: 'alpha', tier: 'grammar', total: 0 });
  assert.deepEqual(answer.gaps, []);
});

test('more subsystems than a section holds are cut, and the answer says so', async () => {
  const { backEnd } = fake([importedBy('one/a.ts', 1), importedBy('two/a.ts', 1)], []);
  const answer = await touched(backEnd, { files: 1 });
  assert.deepEqual(
    [answer.subsystems.items.map((subsystem) => subsystem.path), answer.subsystems.total],
    [['one'], 2],
  );
  assert.ok(answer.gaps.some((gap) => gap.code === 'capped' && gap.about === 'subsystems'));
});

test('a package search that fails leaves the folder rule, and the answer says that the back-end failed', async () => {
  const { backEnd } = fake([importedBy('packages/app/src/start.ts', 1)], []);
  const answer = await touched({ ...backEnd, packageFolders: () => Promise.reject(new Error('no git')) });
  assert.deepEqual(
    answer.subsystems.items.map((subsystem) => [subsystem.path, subsystem.by]),
    [['packages/app', 'path']],
  );
  assert.deepEqual(answer.gaps, [{ code: 'back_end_failed', about: 'alpha' }]);
});
