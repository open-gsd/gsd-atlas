/**
 * A stop ends a sync between two pieces (quick task 261225-et7): the files already being read finish, no further
 * one starts, the overlay of the run is not written, and the next start finishes the work. "Finished" is measured
 * against an index built anew over the same files.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import { IndexerError } from './index.ts';
import { countingEngine, makeWorld, newLog, recordingTree } from './harness.test.ts';
import type { EngineLog, World } from './harness.test.ts';

/** The most files of a batch that can be past the stop check when the stop comes. */
const IN_FLIGHT = 8;

const source = (name: string): string => `fn ${name} {\n}\n`;
const named = (prefix: string, from: number, to: number): Record<string, string> =>
  Object.fromEntries(Array.from({ length: to - from }, (_, n) => [`f${String(from + n).padStart(3, '0')}.toy`, source(`${prefix}_${String(from + n)}`)]));

/** The tree before and after a "switch": 0..30 changed, 30..35 deleted, 35..40 kept, 40..45 new. */
const BEFORE = named('old', 0, 40);
const AFTER = { ...named('new', 0, 30), ...named('old', 35, 40), ...named('new', 40, 45) };
const DELETED = Object.keys(named('old', 30, 35));
const CHANGED = 35;

function switchTree(world: World): void {
  for (const [rel, text] of Object.entries(AFTER)) world.repo.write(rel, text);
  for (const rel of DELETED) world.repo.remove(rel);
}

/** Every fact the reader serves for `paths`. */
async function answers(world: World, paths: readonly string[]): Promise<unknown[]> {
  const found: unknown[] = [];
  for (const rel of paths) found.push([rel, (await world.reader.fileFacts(rel)).data]);
  return found;
}

/** The answers of `world` are those of an index built anew over `files`, and nothing is left to repair. */
async function assertLikeNew(t: TestContext, world: World, indexer: World['indexer'], files: Readonly<Record<string, string>>): Promise<void> {
  const fresh = await makeWorld(t, { files });
  await fresh.indexer.build(fresh.dir);
  const paths = [...new Set([...Object.keys(BEFORE), ...Object.keys(files)])].sort();
  assert.deepEqual(await answers(world, paths), await answers(fresh, paths));
  for (const name of ['old_0', 'old_31', 'new_0', 'new_44', 'old_36']) {
    assert.equal((await world.reader.find(name)).data.length, (await fresh.reader.find(name)).data.length, name);
  }
  assert.equal((await indexer.reconcile(world.dir)).changed, 0);
}

const stopped = (error: unknown): boolean => error instanceof IndexerError && error.code === 'stopped';

describe('Indexer.stop ends a sync between two files', () => {
  for (const at of [1, 9, 20, CHANGED]) {
    it(`stop at parse ${String(at)} of a sync: no more than the files in flight follow, and the next start finishes the work`, async (t) => {
      const engine: EngineLog = { sources: [] };
      const world = await makeWorld(t, { files: BEFORE, engine: countingEngine(engine) });
      await world.indexer.start();
      switchTree(world);

      engine.sources.length = 0;
      let stopping: Promise<void> | undefined;
      engine.onRun = () => {
        if (engine.sources.length === at) stopping = world.indexer.stop();
      };
      await assert.rejects(world.indexer.reconcile(world.dir), stopped, 'a stopped sync does not report an outcome');
      await stopping;
      assert.ok(engine.sources.length < at + IN_FLIGHT, `${String(engine.sources.length)} parses after a stop at ${String(at)}`);
      // The overlay of the run was not written: what is deleted from the tree is still mapped.
      assert.notEqual((await world.reader.fileFacts(DELETED[0] as string)).data, null);

      engine.onRun = () => {};
      const next = world.another();
      await next.start();
      await assertLikeNew(t, world, next, AFTER);
    });
  }

  it('stop during the snapshot: no file is read', async (t) => {
    const engine: EngineLog = { sources: [] };
    let onSnapshot = (): void => {};
    const log = newLog();
    const world = await makeWorld(t, {
      files: BEFORE,
      engine: countingEngine(engine),
      wrapTree: (tree) => {
        const recorded = recordingTree(log)(tree);
        return {
          ...recorded,
          snapshot: async (worktree) => {
            const snapshot = await recorded.snapshot(worktree);
            onSnapshot();
            return snapshot;
          },
        };
      },
    });
    await world.indexer.start();
    switchTree(world);
    engine.sources.length = 0;
    log.hashPaths.length = 0;
    let stopping: Promise<void> | undefined;
    onSnapshot = () => {
      stopping = world.indexer.stop();
    };
    await assert.rejects(world.indexer.reconcile(world.dir), stopped);
    await stopping;
    assert.equal(engine.sources.length, 0);
    assert.equal(log.hashPaths.length, 0);
  });

  it('a build of more than one chunk says it was stopped, asks nothing about the next chunk, and the next start completes it', async (t) => {
    const files = named('big', 0, 300);
    const engine: EngineLog = { sources: [] };
    const log = newLog();
    const world = await makeWorld(t, { files, engine: countingEngine(engine), wrapTree: recordingTree(log) });
    let stopping: Promise<void> | undefined;
    engine.onRun = () => {
      stopping ??= world.indexer.stop();
    };
    await assert.rejects(world.indexer.build(world.dir), stopped);
    await stopping;
    assert.equal(log.hashPaths.length, 1, 'only the first chunk was hashed');
    assert.ok(engine.sources.length <= IN_FLIGHT);

    engine.onRun = () => {};
    const next = world.another();
    await next.start();
    assert.equal((await world.store.status()).worktrees[0]?.files, 300);
    assert.equal((await world.store.status()).worktrees[0]?.stalePaths, 0);
    assert.equal((await next.reconcile(world.dir)).changed, 0);
    assert.equal((await world.reader.find('big_299')).data.length, 1);
  });

  it('a start that is stopped settles without an error', async (t) => {
    const engine: EngineLog = { sources: [] };
    const world = await makeWorld(t, { files: BEFORE, engine: countingEngine(engine) });
    await world.indexer.build(world.dir);
    switchTree(world);
    let stopping: Promise<void> | undefined;
    engine.onRun = () => {
      stopping ??= world.indexer.stop();
    };
    await assert.doesNotReject(world.indexer.start());
    await stopping;
  });

  it('ensureFresh that is stopped answers with the paths it did not get to', async (t) => {
    const engine: EngineLog = { sources: [] };
    const world = await makeWorld(t, { files: BEFORE, engine: countingEngine(engine) });
    await world.indexer.build(world.dir);
    switchTree(world);
    let stopping: Promise<void> | undefined;
    engine.onRun = () => {
      stopping ??= world.indexer.stop();
    };
    const result = await world.indexer.ensureFresh(world.dir, Object.keys(named('new', 0, 30)), 60_000);
    await stopping;
    assert.equal(result.complete, false);
    assert.ok(result.stalePaths.length >= 30 - IN_FLIGHT, String(result.stalePaths.length));
  });
});
