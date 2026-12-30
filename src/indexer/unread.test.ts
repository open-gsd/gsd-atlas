/** What the Indexer knows that the store does not hold yet, from memory alone (plan 06-35). */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { FakeClock } from '../test-kit/index.ts';
import { createManualEventSource } from './index.ts';
import { eventually, makeWorld, THREE_FILES, writeFiles } from './harness.test.ts';

const read = { paths: [], checking: false, watched: true };

describe('Indexer.unread', () => {
  it('names a path it was told of until the store holds it', async (t) => {
    const manual = createManualEventSource();
    const clock = new FakeClock(1000);
    const world = await makeWorld(t, { files: THREE_FILES, clock, source: manual.source });
    await world.indexer.start();
    assert.deepEqual(world.indexer.unread(world.dir), read);

    writeFiles(world.dir, { 'a.toy': 'fn main {\n}\n', 'README.md': '# other\n' });
    manual.emit(world.dir, 'a.toy');
    manual.emit(world.dir, 'README.md');
    assert.deepEqual(world.indexer.unread(world.dir).paths, ['README.md', 'a.toy']);

    await clock.advance(60_000);
    await eventually(() => Promise.resolve(world.indexer.unread(world.dir).paths.length === 0), 'the changes to be read');
  });

  it('forgets the paths that a Reconcile read, and says while one runs', async (t) => {
    const manual = createManualEventSource();
    const world = await makeWorld(t, { files: THREE_FILES, clock: new FakeClock(1000), source: manual.source });
    await world.indexer.start();
    writeFiles(world.dir, { 'a.toy': 'fn main {\n}\n' });
    manual.emit(world.dir, 'a.toy');

    const running = world.indexer.reconcile(world.dir);
    assert.equal(world.indexer.unread(world.dir).checking, true);
    await running;

    assert.deepEqual(world.indexer.unread(world.dir), read);
  });

  it('does not say a worktree is watched when nothing tells it of changes', async (t) => {
    const world = await makeWorld(t, { files: THREE_FILES });
    await world.indexer.start();

    assert.equal(world.indexer.unread(world.dir).watched, false);
    assert.equal(world.indexer.unread('/nowhere').watched, false);
  });
});
