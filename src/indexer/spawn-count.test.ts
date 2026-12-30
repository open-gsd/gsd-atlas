/**
 * Plan 02-46: how many git processes one save costs. Save-to-find latency on a hosted Windows runner is the
 * debounce plus a number of SEQUENTIAL git spawns times the spawn cost, so the spawn COUNT per save is the
 * deterministic thing to hold: a counting runner over a real temporary repository and the real Indexer.
 *
 * An edit of a file the filter already knows starts 3 git processes (the clean-filter enumeration, the hash and the
 * attribute query); a new file starts 5 (two ignore listings first); a deleted file starts none.
 *
 * A write below another worktree of the repository starts none for the worktree around it (MAP-17).
 *
 * A branch switch is seen twice, by the file watch and by the Reconcile of the new HEAD, and is indexed once (MAP-08).
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import { createRecordingRunner } from '../command-runner/index.ts';
import type { RecordingRunner } from '../command-runner/index.ts';
import type { SourceTree } from '../source-tree/index.ts';
import { realPath } from '../test-kit/index.ts';
import { THREE_FILES, blobId, countingEngine, eventually, makeWorld, writeFiles } from './harness.test.ts';
import type { EngineLog, World, WorldOptions } from './harness.test.ts';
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

describe('git spawns for writes in an ignored folder', () => {
  it('a batch of 50 events costs one ignore verdict, and the same paths again cost none', async (t) => {
    const manual = createManualEventSource();
    let runner: RecordingRunner | undefined;
    const world = await makeWorld(t, {
      files: { ...THREE_FILES, '.gitignore': 'scratch/\n' },
      source: manual.source,
      wrapRunner: (real) => {
        runner = createRecordingRunner({ delegate: real });
        return runner;
      },
    });
    assert.ok(runner !== undefined, 'the runner was wrapped');
    await world.indexer.start({ worktrees: [world.dir] });
    const paths = FIFTY.map((n) => `scratch/f${String(n)}.toy`);
    writeFiles(world.dir, Object.fromEntries(paths.map((rel) => [rel, 'fn built {\n}\n'])));
    runner.reset();

    for (const expected of [['ls-files', 'ls-files'], []]) {
      for (const rel of paths) manual.emit(world.dir, rel);
      await world.clock.advance(DEFAULT_INDEXER_CONFIG.debounceMs);
      await drained(world);
      assert.deepEqual(sequence(runner), expected);
      runner.reset();
    }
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

/** A promise a test holds work at: `reached` when the work arrives, and it goes on after `open`. */
function gate() {
  let open: () => void = () => {};
  let arrived: () => void = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  const reached = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  return {
    reached,
    open: () => {
      open();
    },
    pass: async (): Promise<void> => {
      arrived();
      await opened;
    },
  };
}

/** A tree whose snapshots, also those of a look, are handed on only after `after` resolves. */
const holdingSnapshots = (tree: SourceTree, after: () => Promise<void>): SourceTree => ({
  ...tree,
  during: (look) => holdingSnapshots(tree.during(look), after),
  snapshot: async (worktree) => {
    const taken = await tree.snapshot(worktree);
    await after();
    return taken;
  },
});

const textOn = (branch: string, rel: string): string => `fn ${branch}_${rel.slice(0, -'.toy'.length)} {\n}\n`;
const filesOn = (branch: string, paths: readonly string[]): Record<string, string> =>
  Object.fromEntries(paths.map((rel) => [rel, textOn(branch, rel)]));

/**
 * `paths` on two branches that differ in each of them, the first one checked out, indexed and watched.
 * `switchBranch` checks the other one out and reports each file, as the file watch does; the HEAD change is the test's.
 */
async function switchWorld(
  t: TestContext,
  paths: readonly string[],
  options: Partial<WorldOptions> & { readonly beforeStart?: (world: World) => void } = {},
) {
  const manual = createManualEventSource();
  const log: EngineLog = { sources: [] };
  let runner: RecordingRunner | undefined;
  const world = await makeWorld(t, {
    files: filesOn('one', paths),
    source: manual.source,
    engine: countingEngine(log),
    wrapRunner: (real) => {
      runner = createRecordingRunner({ delegate: real });
      return runner;
    },
    ...options,
  });
  assert.ok(runner !== undefined, 'the runner was wrapped');
  await world.repo.git(['checkout', '--quiet', '-b', 'two']);
  writeFiles(world.dir, filesOn('two', paths));
  await world.repo.git(['commit', '--quiet', '--no-verify', '-a', '-m', 'two']);
  await world.repo.git(['checkout', '--quiet', '-']);
  options.beforeStart?.(world);
  await world.indexer.start({ worktrees: [world.dir] });
  log.sources.length = 0;
  runner.reset();
  const switchBranch = async (): Promise<void> => {
    await world.repo.git(['checkout', '--quiet', 'two']);
    for (const rel of paths) manual.emit(world.dir, rel);
  };
  return { world, runner, manual, log, switchBranch };
}

/** Let the debounce pass and everything it starts end. */
const settle = async (world: World): Promise<void> => {
  await world.clock.advance(DEFAULT_INDEXER_CONFIG.debounceMs);
  await drained(world);
};

/** How often git was asked to hash each path. */
function timesHashed(runner: RecordingRunner): Map<string, number> {
  const times = new Map<string, number>();
  for (const spec of runner.starts) {
    if (subcommandOf(spec) !== 'hash-object') continue;
    for (const rel of String(spec.stdin).split('\n')) if (rel !== '') times.set(rel, (times.get(rel) ?? 0) + 1);
  }
  return times;
}

const parses = (log: EngineLog, text: string): number => log.sources.filter((source) => source === text).length;

const hashAt = async (world: World, rel: string): Promise<string | undefined> => (await world.store.hashesAt(world.dir, [rel])).get(rel);

describe('a branch switch is indexed once (MAP-08)', () => {
  it('a branch switch parses each changed file once', async (t) => {
    const paths = Array.from({ length: 200 }, (_, n) => `f${String(n).padStart(3, '0')}.toy`);
    const { world, runner, manual, log, switchBranch } = await switchWorld(t, paths);

    await switchBranch();
    manual.emitHead(world.dir);
    // Shares the run the HEAD change began.
    const outcome = await world.indexer.reconcile(world.dir);
    assert.equal(outcome.changed, 200);
    await settle(world);

    assert.equal(log.sources.length, 200);
    assert.deepEqual(new Set(paths.map((rel) => parses(log, textOn('two', rel)))), new Set([1]), 'each file was parsed once');
    // The look at the tree hashes a file, and indexing it hashes it again (STO-02); the watch adds no third time.
    const times = timesHashed(runner);
    assert.deepEqual(new Set(paths.map((rel) => times.get(rel))), new Set([2]), 'no file was taken up a second time');
  });

  for (const when of ['after its snapshot', 'while it parses that file'] as const) {
    it(`a file that changes again ${when} is parsed again, and the overlay holds the newer text`, async (t) => {
      const held = gate();
      let armed = false;
      const hold = async (): Promise<void> => {
        if (!armed) return;
        armed = false;
        await held.pass();
      };
      const made = await switchWorld(
        t,
        ['a.toy'],
        when === 'after its snapshot' ? { wrapTree: (tree) => holdingSnapshots(tree, hold) } : {},
      );
      const { world, manual, log, switchBranch } = made;
      if (when === 'while it parses that file') log.onRun = hold;

      await switchBranch();
      armed = true;
      manual.emitHead(world.dir);
      const run = world.indexer.reconcile(world.dir);
      const newer = 'fn newer {\n}\n';
      try {
        await held.reached;
        writeFiles(world.dir, { 'a.toy': newer });
        manual.emit(world.dir, 'a.toy');
      } finally {
        held.open();
      }
      await run;
      await settle(world);

      assert.equal(parses(log, newer), 1);
      assert.equal(await hashAt(world, 'a.toy'), blobId(newer));
      assert.equal((await world.reader.find('newer')).data.length, 1);
    });
  }

  it('the paths a failed reconcile took are back in the queue', async (t) => {
    const paths = ['a.toy', 'b.toy', 'c.toy'];
    let failing = false;
    const { world, log, switchBranch } = await switchWorld(t, paths, {
      beforeStart: ({ store }) => {
        const real = store.writer.bind(store);
        store.writer = () => {
          const writer = real();
          return {
            ...writer,
            setOverlay: async (...args) => {
              if (failing) throw new Error('the overlay cannot be written');
              await writer.setOverlay(...args);
            },
          };
        };
      },
    });

    await switchBranch();
    failing = true;
    await assert.rejects(world.indexer.reconcile(world.dir), /the overlay cannot be written/);
    assert.equal(world.indexer.status().queued, 3, 'the queue holds them again');
    await settle(world);

    for (const rel of paths) {
      assert.equal(parses(log, textOn('two', rel)), 1);
      assert.equal(await hashAt(world, rel), blobId(textOn('two', rel)));
    }
  });

  it('an ensureFresh during the reconcile is answered and causes no second parse', async (t) => {
    const held = gate();
    const { world, manual, log, switchBranch } = await switchWorld(t, ['a.toy']);
    log.onRun = async () => {
      log.onRun = undefined;
      await held.pass();
    };

    await switchBranch();
    manual.emitHead(world.dir);
    const run = world.indexer.reconcile(world.dir);
    let fresh: ReturnType<World['indexer']['ensureFresh']>;
    try {
      await held.reached;
      fresh = world.indexer.ensureFresh(world.dir, ['a.toy']);
      // The second job for the path waits for the first one.
      await eventually(async () => world.indexer.status().running === 2, 'the ensureFresh to reach the path');
    } finally {
      held.open();
    }

    assert.deepEqual(await fresh, { complete: true, stalePaths: [], invalid: [] });
    await run;
    await settle(world);
    assert.equal(parses(log, textOn('two', 'a.toy')), 1);
  });
});
