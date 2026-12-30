/**
 * Plan 02-46: how many git processes one save costs. Save-to-find latency on a hosted Windows runner is the
 * debounce plus a number of SEQUENTIAL git spawns times the spawn cost, so the spawn COUNT per save is the
 * deterministic thing to hold: a counting runner over a real temporary repository and the real Indexer.
 *
 * An edit of a file the filter already knows starts 3 git processes (the clean-filter enumeration, the hash and the
 * attribute query); a new file starts 5 (two ignore listings first); a deleted file starts none.
 *
 * A write below another worktree of the repository starts none for the worktree around it (MAP-17).
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import { createRecordingRunner } from '../command-runner/index.ts';
import type { RecordingRunner } from '../command-runner/index.ts';
import { realPath } from '../test-kit/index.ts';
import { THREE_FILES, eventually, makeWorld, writeFiles } from './harness.test.ts';
import type { World } from './harness.test.ts';
import { DEFAULT_INDEXER_CONFIG, createManualEventSource } from './index.ts';

/** The git subcommand of a recorded spec: the first argument after any leading -C <dir> and -c <kv> pairs. */
const subcommandOf = (spec: { readonly args: readonly string[] }): string | undefined => {
  const a = spec.args;
  let i = 0;
  while (a[i] === '-C' || a[i] === '-c') i += 2;
  return a[i];
};

async function countedWorld(t: TestContext): Promise<{ readonly world: World; readonly runner: RecordingRunner }> {
  let runner: RecordingRunner | undefined;
  const world = await makeWorld(t, {
    files: THREE_FILES,
    wrapRunner: (real) => {
      runner = createRecordingRunner({ delegate: real });
      return runner;
    },
  });
  assert.ok(runner !== undefined, 'the runner was wrapped');
  await world.indexer.build(world.dir);
  runner.reset();
  return { world, runner };
}

const sequence = (runner: RecordingRunner): string[] => runner.starts.map((s) => subcommandOf(s) ?? '?');

describe('git spawns per save (plan 02-46)', () => {
  it('edit: 3 spawns', async (t) => {
    const { world, runner } = await countedWorld(t);
    world.repo.write('a.toy', 'fn main {\n}\nfn edited_one {\n}\n');
    const result = await world.indexer.ensureFresh(world.dir, ['a.toy']);
    assert.deepEqual(result, { complete: true, stalePaths: [], invalid: [] });
    // config and check-attr start together (their order is not fixed); hash-object needs the filter list, so it is last.
    assert.deepEqual(sequence(runner).slice(0, 2).sort(), ['check-attr', 'config']);
    assert.deepEqual(sequence(runner).slice(2), ['hash-object']);
    assert.equal(runner.starts.length, 3);
    assert.equal(runner.denials.length, 0);
    assert.equal((await world.reader.find('edited_one')).data.length, 1, 'the facts were committed');
  });

  it('new file: 5 spawns', async (t) => {
    const { world, runner } = await countedWorld(t);
    world.repo.write('d.toy', 'fn brand_new {\n}\n');
    const result = await world.indexer.ensureFresh(world.dir, ['d.toy']);
    assert.deepEqual(result, { complete: true, stalePaths: [], invalid: [] });
    // Changed on purpose by quick task 261021-re7: the ignore verdict is two listings (the tree's own list without the
    // built-in defaults, and the tracked paths the tracked defaults remove), so a new file starts 5 processes.
    assert.equal(runner.starts.length, 5, sequence(runner).join(','));
    assert.deepEqual(sequence(runner).slice(0, 2), ['ls-files', 'ls-files'], 'the ignore listings come first');
    assert.deepEqual(sequence(runner).slice(2, 4).sort(), ['check-attr', 'config']);
    assert.equal(sequence(runner)[4], 'hash-object');
    assert.equal(runner.denials.length, 0);
    assert.equal((await world.reader.find('brand_new')).data.length, 1, 'the facts were committed');
  });

  it('delete: 0 spawns', async (t) => {
    const { world, runner } = await countedWorld(t);
    assert.equal((await world.reader.find('helper')).data.length, 1, 'b.toy was indexed by the build');
    world.repo.remove('b.toy');
    const result = await world.indexer.ensureFresh(world.dir, ['b.toy']);
    assert.deepEqual(result, { complete: true, stalePaths: [], invalid: [] });
    assert.deepEqual(sequence(runner), []);
    assert.equal((await world.reader.find('helper')).data.length, 0, 'the facts left the overlay');
  });
});

/** A main checkout with a linked worktree below it, as agent tools make them, and a runner that counts. */
async function nestedWorld(t: TestContext) {
  const manual = createManualEventSource();
  let runner: RecordingRunner | undefined;
  const world = await makeWorld(t, {
    files: THREE_FILES,
    source: manual.source,
    wrapRunner: (real) => {
      runner = createRecordingRunner({ delegate: real });
      return runner;
    },
  });
  assert.ok(runner !== undefined, 'the runner was wrapped');
  const addNested = async (): Promise<string> => {
    const where = path.join(world.dir, '.claude', 'worktrees', 'a');
    await world.repo.git(['worktree', 'add', '-b', 'a', where]);
    return realPath(where);
  };
  return { world, runner, manual, addNested };
}

/** The git subcommands started for one worktree: the ones run with `-C <root>`. */
const startedIn = (runner: RecordingRunner, root: string): string[] =>
  runner.starts.filter((spec) => spec.args[0] === '-C' && spec.args[1] === root).map((spec) => subcommandOf(spec) ?? '?');

const drained = (world: World): Promise<void> =>
  eventually(async () => {
    const status = world.indexer.status();
    return status.queued === 0 && status.running === 0;
  }, 'the queue to drain');

const FIFTY = Array.from({ length: 50 }, (_, n) => n);

describe('git spawns for writes in a nested worktree (MAP-17)', () => {
  it('writes in a nested worktree start no git process for the main checkout', async (t) => {
    const { world, runner, manual, addNested } = await nestedWorld(t);
    const nested = await addNested();
    await world.indexer.start({ worktrees: [world.dir] });
    await world.indexer.attach(nested);
    runner.reset();

    // As the two watches report it: the main checkout's sees the write below itself, the nested one sees its own.
    for (const n of FIFTY) {
      writeFiles(nested, { [`f${String(n)}.toy`]: `fn nested_${String(n)} {\n}\n` });
      manual.emit(world.dir, `.claude/worktrees/a/f${String(n)}.toy`);
      manual.emit(nested, `f${String(n)}.toy`);
    }
    await world.clock.advance(DEFAULT_INDEXER_CONFIG.debounceMs);
    await eventually(async () => (await world.store.at(nested).find('nested_49')).data.length === 1, 'the nested worktree to index');
    await drained(world);

    assert.deepEqual(startedIn(runner, world.dir), []);
    assert.ok(startedIn(runner, nested).length > 0, 'the nested worktree indexed them itself');
    assert.equal(world.indexer.status().nestedDropped, 50);
  });

  it('writes queued before the worktree was listed start no git process either', async (t) => {
    const { world, runner, manual, addNested } = await nestedWorld(t);
    await world.indexer.start({ worktrees: [world.dir] });
    const nested = await addNested();
    writeFiles(nested, { 'f.toy': 'fn early {\n}\n' });
    manual.emit(world.dir, '.claude/worktrees/a/f.toy');
    assert.equal(world.indexer.status().queued, 1, 'git does not list it yet as far as the Indexer knows');

    manual.emitWorktrees();
    // An attach takes its turn after the sync, so the list is new when it resolves. The clock has not moved.
    await world.indexer.attach(world.dir);
    runner.reset();
    await world.clock.advance(DEFAULT_INDEXER_CONFIG.debounceMs);
    await drained(world);

    assert.deepEqual(sequence(runner), []);
    assert.equal(world.indexer.status().nestedDropped, 1);
  });
});

describe('git spawns of the regular check', () => {
  it('with no worktree awake, one round starts one git process, however many worktrees there are', async (t) => {
    const { world, runner } = await nestedWorld(t);
    for (const branch of ['one', 'two', 'three']) await world.addWorktree(branch);
    await world.indexer.start({ worktrees: [] });
    runner.reset();

    await world.clock.advance(DEFAULT_INDEXER_CONFIG.idleReconcileIntervalMs);
    // A detach takes its turn after the check.
    await world.indexer.detach(world.dir);

    assert.deepEqual(sequence(runner), ['worktree']);
  });
});
