import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MapSnapshot } from '../types.ts';
import { searchSnapshot } from './search.ts';

test('a search whose reads are done at once stops when its signal fires', async () => {
  const paths = Array.from({ length: 40 }, (_, index) => `f${String(index)}.ts`);
  const snapshot = {
    watermark: { seq: 1, stalePaths: [] },
    files: new Map(paths.map((path) => [path, 'h'])),
  } as unknown as MapSnapshot;
  const controller = new AbortController();
  let reads = 0;
  const tree = {
    readText: () => {
      reads += 1;
      // A read that takes time and leaves no turn to the event loop.
      const end = performance.now() + 10;
      while (performance.now() < end);
      return Promise.resolve({ kind: 'ok', text: 'word' });
    },
    hashPaths: () => Promise.resolve({ files: new Map(paths.map((path) => [path, 'h'])) }),
  } as unknown as Parameters<typeof searchSnapshot>[0]['tree'];

  setImmediate(() => controller.abort());
  const found = await searchSnapshot({ tree, worktree: '/w' }, ['word'], { snapshot, files: 100, bytes: 1024, signal: controller.signal });

  assert.equal(found.cut, true);
  assert.ok(reads < 10, `${String(reads)} files were read`);
});
