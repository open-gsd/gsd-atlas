import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import { UnknownWorktree } from '../fact-store/index.ts';
import type { SourceTree } from '../source-tree/index.ts';
import { makeTempDir, realPath } from '../test-kit/index.ts';
import { DEFAULT_INDEXER_CONFIG, createManualEventSource, createParcelEventSource, gitDirNameOf, isInside } from './index.ts';
import type { GitSourceEvent } from './index.ts';
import {
  SpyClock,
  THREE_FILES,
  countingEngine,
  eventually,
  makeWorld,
  shippedModules,
  writeFiles,
} from './harness.test.ts';
import type { EngineLog, World } from './harness.test.ts';

const { debounceMs, idleReconcileIntervalMs } = DEFAULT_INDEXER_CONFIG;

/** Wait until no Reconcile is running; a HEAD or worktrees event starts its run synchronously. */
const idle = (world: World): Promise<void> =>
  eventually(async () => !world.indexer.status().reconciling, 'the Reconcile to finish');

const commonDirOf = async (world: World): Promise<string> => (await world.tree.identity()).commonDir;

/**
 * Replace the `.git` file of a linked worktree. On Windows git marks `.git` hidden, and Windows refuses to open a hidden
 * file for writing (EPERM, found by plan 02-26 on Windows CI), so the file is removed first.
 */
function writeGitFile(worktree: string, text: string): void {
  const file = path.join(worktree, '.git');
  fs.rmSync(file, { force: true });
  fs.writeFileSync(file, text);
}

/** A reader of a worktree the store may not know yet: the symbol names found, or null while the overlay is unknown. */
async function namesIn(world: World, worktree: string, name: string): Promise<number | null> {
  try {
    return (await world.store.at(worktree).find(name)).data.length;
  } catch (error) {
    if (error instanceof UnknownWorktree) return null;
    throw error;
  }
}

describe('start passes over a worktree that is gone', () => {
  it('deleted before the listing: the others are covered and reconciled', async (t) => {
    const world = await makeWorld(t, { files: THREE_FILES });
    const gone = await world.addWorktree('gone');
    fs.rmSync(gone, { recursive: true, force: true });
    await world.indexer.start({ worktrees: [gone, world.dir] });
    assert.equal(await namesIn(world, world.dir, 'helper'), 1);
    assert.deepEqual(world.indexer.status().unwatched, [{ worktree: gone, code: 'gone' }]);

    // A build attaches it, and from then on it is watched.
    await world.repo.git(['worktree', 'prune']);
    await world.repo.git(['worktree', 'add', '--detach', gone, 'HEAD']);
    await world.indexer.build(gone);
    await world.indexer.attach(gone);
    assert.deepEqual(world.indexer.status().unwatched, []);
  });

  it('deleted between the listing and its turn: the others are covered and reconciled', async (t) => {
    let gone = '';
    const manual = createManualEventSource();
    // The git directory is subscribed after the listing and before any worktree is.
    const world = await makeWorld(t, {
      files: THREE_FILES,
      source: {
        ...manual.source,
        subscribeGit: (dir, handler) => {
          fs.rmSync(gone, { recursive: true, force: true });
          return manual.source.subscribeGit(dir, handler);
        },
      },
    });
    gone = await world.addWorktree('gone');
    await world.indexer.start({ worktrees: [gone, world.dir] });
    assert.equal(await namesIn(world, world.dir, 'helper'), 1);
    assert.deepEqual(world.indexer.status().unwatched, [{ worktree: gone, code: 'gone' }]);
    assert.equal(manual.subscriptions(), 1, 'the subscription of the one that is gone is closed');
  });

  it('pruned later, it is reported as unlisted like any removed worktree, and its overlay is not dropped here', async (t) => {
    const manual = createManualEventSource();
    const unlisted: string[] = [];
    const world = await makeWorld(t, { files: THREE_FILES, onUnlisted: (root) => void unlisted.push(root) });
    const gone = await world.addWorktree('gone');
    await world.indexer.build(gone);
    await world.indexer.stop();
    fs.rmSync(gone, { recursive: true, force: true });

    const next = world.another({ source: manual.source });
    await next.start({ worktrees: [gone, world.dir] });
    assert.equal(await namesIn(world, gone, 'helper'), 1, 'kept while git lists it');
    await world.repo.git(['worktree', 'prune']);
    manual.emitWorktrees();
    await eventually(async () => unlisted.includes(gone), 'it to be reported');
    await eventually(async () => next.status().unwatched.length === 0, 'and no longer to be passed over');
    assert.equal(await namesIn(world, gone, 'helper'), 1, 'forgetting is not the Indexer\'s');
  });

  /** Holds the next snapshot of `worktree` once it is taken, so that what is written afterwards is not in it. */
  function heldSnapshot(worktree: () => string) {
    let armed = false;
    let entered = (): void => {};
    let release = (): void => {};
    const taken = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return {
      taken,
      release: () => release(),
      arm: () => {
        armed = true;
      },
      wrapTree: (tree: SourceTree): SourceTree => ({
        ...tree,
        snapshot: async (root) => {
          const snapshot = await tree.snapshot(root);
          if (armed && root === worktree()) {
            armed = false;
            entered();
            await gate;
          }
          return snapshot;
        },
      }),
    };
  }

  it('a returned worktree is reconciled anew, not by a run that began before its watch', async (t) => {
    let gone = '';
    const manual = createManualEventSource();
    const held = heldSnapshot(() => gone);
    const world = await makeWorld(t, { files: THREE_FILES, source: manual.source, wrapTree: held.wrapTree });
    gone = await world.addWorktree('gone');
    fs.renameSync(gone, `${gone}.moved`);
    await world.indexer.start({ worktrees: [gone, world.dir] });
    fs.renameSync(`${gone}.moved`, gone);

    held.arm();
    const earlier = world.indexer.reconcile(gone);
    await held.taken;
    writeFiles(gone, { 'new.toy': 'fn arrived {\n}\n' });
    manual.emitWorktrees();
    await eventually(async () => manual.subscriptions() === 2, 'the watch of the returned worktree');
    held.release();
    await earlier;
    await eventually(async () => world.indexer.status().unwatched.length === 0, 'it to be covered');
    assert.equal(await namesIn(world, gone, 'arrived'), 1);
  });

  it('an attached worktree is reconciled anew, not by a run that began before its watch', async (t) => {
    let other = '';
    const held = heldSnapshot(() => other);
    const manual = createManualEventSource();
    const world = await makeWorld(t, { files: THREE_FILES, source: manual.source, wrapTree: held.wrapTree });
    other = await world.addWorktree('other');

    held.arm();
    const earlier = world.indexer.reconcile(other);
    await held.taken;
    writeFiles(other, { 'new.toy': 'fn arrived {\n}\n' });
    const attached = world.indexer.attach(other);
    await eventually(async () => manual.subscriptions() === 1, 'the watch');
    held.release();
    await Promise.all([earlier, attached]);
    assert.equal(await namesIn(world, other, 'arrived'), 1);
  });

  it('a build attaching while a retry fails leaves the worktree covered, with no subscription left behind', async (t) => {
    let gone = '';
    let holding = false;
    let open = (): void => {};
    const opened = new Promise<void>((resolve) => {
      open = resolve;
    });
    let failed = (): void => {};
    const retryFailed = new Promise<void>((resolve) => {
      failed = resolve;
    });
    let opening = (): void => {};
    const attachOpening = new Promise<void>((resolve) => {
      opening = resolve;
    });
    const manual = createManualEventSource();
    const world = await makeWorld(t, {
      files: THREE_FILES,
      source: {
        ...manual.source,
        subscribe: async (root, handler) => {
          if (holding && root === gone) {
            opening();
            await opened;
          }
          return manual.source.subscribe(root, handler);
        },
      },
      // Only a retry can reconcile the worktree while its attach is still opening the watch.
      wrapTree: (tree) => ({
        ...tree,
        snapshot: (root) => {
          if (!holding || root !== gone) return tree.snapshot(root);
          failed();
          return Promise.reject(new Error('the snapshot failed'));
        },
      }),
    });
    gone = await world.addWorktree('gone');
    fs.renameSync(gone, `${gone}.moved`);
    await world.indexer.start({ worktrees: [gone, world.dir] });
    fs.renameSync(`${gone}.moved`, gone);

    holding = true;
    const attached = world.indexer.attach(gone);
    await attachOpening;
    manual.emitWorktrees();
    // A retry that waits for the attach does not fail here: it is given a moment to show that it does not wait.
    await Promise.race([retryFailed, new Promise((resolve) => setTimeout(resolve, 3000))]);
    await new Promise((resolve) => setImmediate(resolve));
    holding = false;
    open();
    await attached;
    await idle(world);

    assert.deepEqual(world.indexer.status().unwatched, []);
    writeFiles(gone, { 'new.toy': 'fn arrived {\n}\n' });
    manual.emitHead(gone);
    await eventually(async () => (await namesIn(world, gone, 'arrived')) === 1, 'the covered worktree to hear of its HEAD');
    await world.indexer.stop();
    assert.equal(manual.subscriptions(), 0);
  });

  it('a subscription that fails while git cannot be asked leaves the start to Reconcile alone', async (t) => {
    const manual = createManualEventSource();
    let broken = false;
    const world = await makeWorld(t, {
      files: THREE_FILES,
      wrapTree: (tree) => ({
        ...tree,
        worktrees: () => {
          if (!broken) return tree.worktrees();
          broken = false;
          return Promise.reject(new Error('git cannot be asked'));
        },
      }),
      source: {
        ...manual.source,
        subscribe: () => {
          broken = true;
          return Promise.reject(new Error('no watch'));
        },
      },
    });
    await world.indexer.start({ worktrees: [world.dir] });
    assert.equal(world.indexer.status().watchMode, 'reconcile-only');
    assert.equal(await namesIn(world, world.dir, 'helper'), 1);
  });

  it('a Reconcile that fails while git cannot be asked is named with its own error', async (t) => {
    let broken = false;
    const world = await makeWorld(t, {
      files: THREE_FILES,
      wrapTree: (tree) => ({
        ...tree,
        worktrees: () => (broken ? Promise.reject(new Error('git cannot be asked')) : tree.worktrees()),
        snapshot: () => {
          broken = true;
          return Promise.reject(new Error('the snapshot failed'));
        },
      }),
    });
    await world.indexer.start({ worktrees: [world.dir] });
    // A plain error has no code of its own; that git cannot be asked does not turn it into `gone`.
    assert.deepEqual(world.indexer.status().unwatched, [{ worktree: world.dir, code: 'internal_error' }]);
  });
});

/** Overwrite the git index of a linked worktree, so that git cannot read it; the returned call puts it back. */
async function damageIndex(world: World, worktree: string): Promise<() => void> {
  const common = await commonDirOf(world);
  const file = path.join(common, 'worktrees', gitDirNameOf(worktree, common) as string, 'index');
  const kept = fs.readFileSync(file);
  fs.writeFileSync(file, 'not an index\n');
  return () => fs.writeFileSync(file, kept);
}

describe('start gives each worktree its own first Reconcile', () => {
  /** Three linked worktrees, built, each with a file added while no Indexer watched. */
  async function threeBuilt(t: TestContext) {
    const manual = createManualEventSource();
    const world = await makeWorld(t, { files: THREE_FILES });
    const roots = [await world.addWorktree('one'), await world.addWorktree('two'), await world.addWorktree('three')];
    for (const root of roots) await world.indexer.build(root);
    await world.indexer.stop();
    for (const root of roots) writeFiles(root, { 'new.toy': 'fn arrived {\n}\n' });
    return { world, manual, roots, next: world.another({ source: manual.source }) };
  }

  for (const [position, at] of [['first', 0], ['middle', 1], ['last', 2]] as const) {
    it(`a damaged git index in the ${position} one keeps no other from its turn`, async (t) => {
      const { world, manual, roots, next } = await threeBuilt(t);
      const bad = roots[at] as string;
      await damageIndex(world, bad);

      await next.start({ worktrees: roots });

      for (const root of roots) if (root !== bad) assert.equal(await namesIn(world, root, 'arrived'), 1, root);
      assert.deepEqual(next.status().unwatched, [{ worktree: bad, code: 'git_failed' }]);
      assert.equal(manual.subscriptions(), 2, 'the healthy ones are watched');
    });
  }

  it('resolves when every worktree failed, and names them all to be tried again', async (t) => {
    const { world, manual, roots, next } = await threeBuilt(t);
    for (const root of roots) await damageIndex(world, root);

    await next.start({ worktrees: roots });

    assert.deepEqual(
      next.status().unwatched,
      [...roots].sort().map((worktree) => ({ worktree, code: 'git_failed' })),
    );
    assert.equal(manual.subscriptions(), 0);
  });

  it('a retry that fails keeps the root named, with the reason it has then', async (t) => {
    const { world, manual, roots, next } = await threeBuilt(t);
    const bad = roots[0] as string;
    const repair = await damageIndex(world, bad);
    await next.start({ worktrees: roots });

    // Attached by hand, it is watched though its Reconcile fails; the retry takes the watch away again.
    await assert.rejects(next.attach(bad), { code: 'git_failed' });
    assert.equal(manual.subscriptions(), 3);
    manual.emitWorktrees();
    await eventually(async () => manual.subscriptions() === 2, 'the retry to fail');
    assert.deepEqual(next.status().unwatched, [{ worktree: bad, code: 'git_failed' }]);

    fs.renameSync(bad, `${bad}.moved`);
    manual.emitWorktrees();
    await eventually(async () => next.status().unwatched[0]?.code === 'gone', 'the reason to follow');
    fs.renameSync(`${bad}.moved`, bad);
    repair();
    manual.emitWorktrees();
    await eventually(async () => next.status().unwatched.length === 0, 'it to be covered');
    assert.equal(await namesIn(world, bad, 'arrived'), 1);
    assert.equal(manual.subscriptions(), 3);
  });

  it('a new worktree that cannot be reconciled keeps no other new one from its turn', async (t) => {
    const manual = createManualEventSource();
    let bad = '';
    const world = await makeWorld(t, {
      files: THREE_FILES,
      source: manual.source,
      wrapTree: (tree) => ({
        ...tree,
        snapshot: (root) => (root === bad ? Promise.reject(new Error('the snapshot failed')) : tree.snapshot(root)),
      }),
    });
    await world.indexer.start();

    bad = await world.addWorktree('a-bad');
    const good = await world.addWorktree('b-good');
    manual.emitWorktrees();
    await eventually(async () => (await namesIn(world, good, 'helper')) === 1, 'the one after it to be indexed');
    await idle(world);
    assert.deepEqual(world.indexer.status().unwatched, [{ worktree: bad, code: 'internal_error' }]);
    assert.equal(manual.subscriptions(), 2);
  });

  /**
   * A `start` of two built worktrees, `one` and `two`, held in the turn of `one` while a change of the worktree set is
   * reported: the sync for it runs before the turn of `two`. `finish` lets both go on and waits for the start.
   */
  async function heldBetweenTurns(t: TestContext, unsubscribing: (two: string) => void = () => {}) {
    let one = '';
    let two = '';
    let holding = false;
    let entered = (): void => {};
    let release = (): void => {};
    const inside = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const manual = createManualEventSource();
    const world = await makeWorld(t, {
      files: THREE_FILES,
      wrapTree: (tree) => ({
        ...tree,
        snapshot: async (root) => {
          if (holding && root === one) {
            holding = false;
            entered();
            await gate;
          }
          return tree.snapshot(root);
        },
      }),
    });
    one = await world.addWorktree('one');
    two = await world.addWorktree('two');
    for (const root of [one, two]) await world.indexer.build(root);
    await world.indexer.stop();
    const next = world.another({
      source: {
        ...manual.source,
        subscribe: async (root, handler) => {
          const unsubscribe = await manual.source.subscribe(root, handler);
          return async () => {
            if (root === two) unsubscribing(two);
            await unsubscribe();
          };
        },
      },
    });

    holding = true;
    const started = next.start({ worktrees: [one, two] });
    await inside;
    const finish = async (): Promise<void> => {
      release();
      await started;
    };
    return { world, manual, next, one, two, finish };
  }

  it('a root the sync found gone before its turn, and that is back, keeps its overlay and is watched by the next look', async (t) => {
    const { world, manual, next, two, finish } = await heldBetweenTurns(t, (root) => fs.renameSync(`${root}.moved`, root));
    // Away when the sync looks, and back before its turn comes.
    fs.renameSync(two, `${two}.moved`);
    manual.emitWorktrees();
    await finish();

    assert.equal(await namesIn(world, two, 'helper'), 1, 'git listed it all along');
    assert.deepEqual(next.status().unwatched, [{ worktree: two, code: 'gone' }]);
    assert.equal(manual.subscriptions(), 1);

    manual.emitWorktrees();
    await eventually(async () => next.status().unwatched.length === 0, 'it to be watched again');
    assert.equal(manual.subscriptions(), 2);
  });

  it('a root the sync found removed before its turn is not named, and is not covered again by itself', async (t) => {
    const { world, manual, next, one, two, finish } = await heldBetweenTurns(t);
    await world.repo.git(['worktree', 'remove', '--force', two]);
    manual.emitWorktrees();
    await finish();
    assert.deepEqual(next.status().unwatched, []);

    await world.repo.git(['worktree', 'add', '--detach', two, 'HEAD']);
    manual.emitWorktrees();
    // An attach takes its turn after the sync, so the sync is over when it resolves.
    await next.attach(one);
    assert.equal(manual.subscriptions(), 1, 'it waits for a request');
  });

  it('a writer lease held elsewhere still rejects the start, and names no worktree', async (t) => {
    const { world, roots, next } = await threeBuilt(t);
    const other = world.store.writer();
    t.after(() => other.release());

    await assert.rejects(next.start({ worktrees: roots }), { code: 'lease_held' });
    assert.deepEqual(next.status().unwatched, []);

    // The turns that follow are not held up by the one that rejected.
    other.release();
    await next.attach(roots[0] as string);
    assert.equal(await namesIn(world, roots[0] as string, 'arrived'), 1);
  });

  it('a build attaching while the turn of start fails leaves the worktree watched', async (t) => {
    let failing = false;
    let attaching = false;
    let entered = (): void => {};
    let release = (): void => {};
    let listed = (): void => {};
    const inside = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const attachListed = new Promise<void>((resolve) => {
      listed = resolve;
    });
    const manual = createManualEventSource();
    const world = await makeWorld(t, {
      files: THREE_FILES,
      source: manual.source,
      wrapTree: (tree) => ({
        ...tree,
        worktrees: async () => {
          const found = await tree.worktrees();
          if (attaching) listed();
          return found;
        },
        // Only the first Reconcile of `start` fails.
        snapshot: async (root) => {
          if (!failing) return tree.snapshot(root);
          failing = false;
          entered();
          await gate;
          throw new Error('the snapshot failed');
        },
      }),
    });
    const other = await world.addWorktree('other');

    failing = true;
    const started = world.indexer.start({ worktrees: [other] });
    await inside;
    attaching = true;
    const attached = world.indexer.attach(other);
    await attachListed;
    // Past its listing, the attach asks for no more I/O before it has asked for its Reconcile.
    await new Promise((resolve) => setImmediate(resolve));
    release();
    await Promise.all([started, attached]);

    assert.deepEqual(world.indexer.status().unwatched, []);
    assert.equal(manual.subscriptions(), 1, 'it is watched');
    writeFiles(other, { 'new.toy': 'fn arrived {\n}\n' });
    manual.emit(other, 'new.toy');
    await world.clock.advance(debounceMs);
    await eventually(async () => (await namesIn(world, other, 'arrived')) === 1, 'the change to be indexed');
  });

  it('an Indexer stopped during the first Reconcile, as on a lost lease, names no worktree', async (t) => {
    let holding = false;
    let entered = (): void => {};
    let release = (): void => {};
    const inside = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const world = await makeWorld(t, {
      files: THREE_FILES,
      wrapTree: (tree) => ({
        ...tree,
        snapshot: async (root) => {
          if (holding) {
            entered();
            await gate;
          }
          return tree.snapshot(root);
        },
      }),
    });
    holding = true;
    const started = world.indexer.start({ worktrees: [world.dir] });
    await inside;
    const stopped = world.indexer.stop();
    release();
    await Promise.all([started, stopped]);
    assert.deepEqual(world.indexer.status().unwatched, []);
  });
});

describe('git directory names: the .git of a worktree leads into the common git directory or nowhere', () => {
  it('names the main worktree with the empty name and a linked worktree with its directory under worktrees', async (t) => {
    const world = await makeWorld(t, { files: THREE_FILES });
    const common = await commonDirOf(world);
    const linked = await world.addWorktree('named');
    assert.equal(gitDirNameOf(world.dir, common), '');
    const name = gitDirNameOf(linked, common);
    assert.ok(name !== null && name !== '', 'a linked worktree has a name');
    assert.equal(fs.existsSync(path.join(common, 'worktrees', name)), true);
  });

  it('refuses a .git file that names a directory outside the common git directory', async (t) => {
    const world = await makeWorld(t, { files: THREE_FILES });
    const common = await commonDirOf(world);
    const linked = await world.addWorktree('escape');
    const outside = makeTempDir();
    t.after(() => outside.cleanup());

    writeGitFile(linked, `gitdir: ${outside.path}\n`);
    assert.equal(gitDirNameOf(linked, common), null, 'a directory outside the common git directory');

    fs.mkdirSync(path.join(outside.path, 'worktrees', 'fake'), { recursive: true });
    writeGitFile(linked, `gitdir: ${path.join(outside.path, 'worktrees', 'fake')}\n`);
    assert.equal(gitDirNameOf(linked, common), null, 'a look-alike worktrees directory somewhere else');

    writeGitFile(linked, `gitdir: ${path.join(common, 'objects')}\n`);
    assert.equal(gitDirNameOf(linked, common), null, 'inside the common git directory but not a worktree entry');

    writeGitFile(linked, 'not a git file\n');
    assert.equal(gitDirNameOf(linked, common), null, 'no gitdir line');
    fs.rmSync(path.join(linked, '.git'), { force: true });
    assert.equal(gitDirNameOf(linked, common), null, 'no .git at all');
  });

  it('follows a relative gitdir and reads at most a short file', async (t) => {
    const world = await makeWorld(t, { files: THREE_FILES });
    const common = await commonDirOf(world);
    const linked = await world.addWorktree('relative');
    const name = gitDirNameOf(linked, common) as string;
    writeGitFile(linked, `gitdir: ${path.relative(linked, path.join(common, 'worktrees', name))}\n`);
    assert.equal(gitDirNameOf(linked, common), name);
    writeGitFile(linked, `${'#'.repeat(10000)}\ngitdir: ${path.join(common, 'worktrees', name)}\n`);
    assert.equal(gitDirNameOf(linked, common), null, 'the gitdir line lies beyond the bytes that are read');
  });

  it('isInside compares real paths with a trailing separator, so a sibling with the same prefix is not inside', () => {
    const tmp = makeTempDir();
    try {
      const base = realPath(tmp.path);
      fs.mkdirSync(path.join(base, 'b', 'deep'), { recursive: true });
      fs.mkdirSync(path.join(base, 'bc'));
      assert.equal(isInside(path.join(base, 'b'), path.join(base, 'b', 'deep')), true);
      assert.equal(isInside(path.join(base, 'b'), path.join(base, 'b')), true);
      assert.equal(isInside(path.join(base, 'b'), path.join(base, 'bc')), false);
      assert.equal(isInside(path.join(base, 'b'), path.join(base, 'missing')), false);
      if (process.platform !== 'win32') {
        fs.symlinkSync(path.join(base, 'bc'), path.join(base, 'b', 'link'));
        assert.equal(isInside(path.join(base, 'b'), path.join(base, 'b', 'link')), false, 'a link out of the parent resolves outside');
      }
    } finally {
      tmp.cleanup();
    }
  });
});

describe('Indexer worktrees: every worktree is covered by one leader over one shared store', () => {
  it('start subscribes both worktree roots and the common git directory once, and the store holds each content once', async (t) => {
    const manual = createManualEventSource();
    const engine: EngineLog = { sources: [] };
    const world = await makeWorld(t, { files: THREE_FILES, source: manual.source, engine: countingEngine(engine) });
    const other = await world.addWorktree('second');

    await world.indexer.start();

    assert.equal(manual.subscriptions(), 2);
    assert.deepEqual(manual.gitSubscriptions(), [await commonDirOf(world)]);
    assert.equal(engine.sources.length, 3, 'three distinct contents are parsed once; the second worktree links to them');
    assert.equal((await world.store.at(world.dir).find('helper')).data.length, 1);
    assert.equal((await world.store.at(other).find('helper')).data.length, 1);
    assert.deepEqual(
      (await world.store.at(other).find('helper')).data.map((r) => r.source_path),
      ['b.toy'],
    );
  });

  it('the leader indexes every worktree: an event in each root updates its own overlay and not the other', async (t) => {
    const manual = createManualEventSource();
    const clock = new SpyClock(1000);
    const world = await makeWorld(t, { files: THREE_FILES, source: manual.source, clock });
    const other = await world.addWorktree('second');
    await world.indexer.start();

    writeFiles(world.dir, { 'a.toy': 'fn main {\n}\nfn only_in_main {\n}\n' });
    writeFiles(other, { 'b.toy': 'fn helper {\n}\nfn only_in_second {\n}\n' });
    manual.emit(world.dir, 'a.toy');
    manual.emit(other, 'b.toy');
    await clock.advance(debounceMs);
    await eventually(
      async () => (await namesIn(world, world.dir, 'only_in_main')) === 1 && (await namesIn(world, other, 'only_in_second')) === 1,
      'both overlays to update',
    );
    assert.equal(await namesIn(world, world.dir, 'only_in_second'), 0);
    assert.equal(await namesIn(world, other, 'only_in_main'), 0);
  });

  it('a HEAD event of a linked worktree reconciles that worktree and no other', async (t) => {
    const manual = createManualEventSource();
    const world = await makeWorld(t, { files: THREE_FILES, source: manual.source });
    const other = await world.addWorktree('second');
    await world.indexer.start();

    writeFiles(world.dir, { 'a.toy': 'fn main {\n}\nfn missed_in_main {\n}\n' });
    writeFiles(other, { 'a.toy': 'fn main {\n}\nfn missed_in_second {\n}\n' });
    manual.emitHead(other);
    await eventually(async () => (await namesIn(world, other, 'missed_in_second')) === 1, 'the linked worktree to reconcile');
    await idle(world);
    assert.equal(await namesIn(world, world.dir, 'missed_in_main'), 0, 'the main worktree was not asked');
  });

  it('a worktree added after start is subscribed and indexed, and a removed one is unsubscribed and reported', async (t) => {
    const manual = createManualEventSource();
    const unlisted: string[] = [];
    const world = await makeWorld(t, { files: THREE_FILES, source: manual.source, onUnlisted: (root) => void unlisted.push(root) });
    await world.indexer.start();
    assert.equal(manual.subscriptions(), 1);

    const added = await world.addWorktree('late');
    manual.emitWorktrees();
    await eventually(async () => (await namesIn(world, added, 'helper')) === 1, 'the new worktree to be indexed');
    assert.equal(manual.subscriptions(), 2);

    await world.repo.git(['worktree', 'remove', '--force', added]);
    manual.emitWorktrees();
    await eventually(async () => manual.subscriptions() === 1, 'the removed worktree to be unsubscribed');
    await idle(world);
    assert.deepEqual(unlisted, [added]);
    assert.equal(await namesIn(world, added, 'helper'), 1, 'its overlay is left to who forgets it');
    assert.equal((await world.reader.find('helper')).data.length, 1, 'the other overlay and the shared facts remain');
  });

  it('start with named worktrees covers only those: a worktree added later is not indexed until attach', async (t) => {
    const manual = createManualEventSource();
    const world = await makeWorld(t, { files: THREE_FILES, source: manual.source });
    const other = await world.addWorktree('second');
    await world.indexer.start({ worktrees: [world.dir] });
    assert.equal(manual.subscriptions(), 1);
    assert.equal(await namesIn(world, other, 'helper'), null, 'nothing is indexed without an explicit request');

    manual.emitWorktrees();
    await idle(world);
    assert.equal(await namesIn(world, other, 'helper'), null, 'a new worktree is not covered by a named start');

    await world.indexer.attach(other);
    assert.equal(manual.subscriptions(), 2);
    assert.equal(await namesIn(world, other, 'helper'), 1);
    assert.equal(manual.gitSubscriptions().length, 1, 'the git directory is subscribed once');
  });

  it('a worktree whose .git file names a directory outside the common git directory is not watched or indexed', async (t) => {
    const manual = createManualEventSource();
    const world = await makeWorld(t, { files: THREE_FILES, source: manual.source });
    const hostile = await world.addWorktree('hostile');
    const outside = makeTempDir();
    t.after(() => outside.cleanup());
    writeGitFile(hostile, `gitdir: ${outside.path}\n`);

    await world.indexer.start();

    assert.equal(manual.subscriptions(), 1, 'only the main worktree root is watched');
    assert.equal(await namesIn(world, hostile, 'helper'), null);
    // Named, it is passed over as well.
    await world.indexer.start({ worktrees: [hostile] });
    assert.equal(manual.subscriptions(), 1);
    assert.equal(await namesIn(world, hostile, 'helper'), null);
  });

  it('a problem of the git watch reconciles every covered worktree and is counted', async (t) => {
    const manual = createManualEventSource();
    const world = await makeWorld(t, { files: THREE_FILES, source: manual.source });
    await world.indexer.start();
    writeFiles(world.dir, { 'c.toy': 'type Widget {\n}\nfn after_git_problem {\n}\n' });

    manual.emitGitProblem('overflow');
    await eventually(async () => (await namesIn(world, world.dir, 'after_git_problem')) === 1, 'the Reconcile to repair the edit');
    assert.deepEqual(world.indexer.status().watchProblems, [
      { worktree: await commonDirOf(world), kind: 'overflow', count: 1 },
    ]);
  });
});

describe('Indexer branch switches: only the changed files are parsed and each branch resolves its own targets', () => {
  const nn = (n: number): string => String(n).padStart(2, '0');
  const thirty = Object.fromEntries(Array.from({ length: 30 }, (_, n) => [`f${nn(n)}.toy`, `fn sym_${nn(n)} {\n}\n`]));

  it('branch switch: parses exactly the 3 changed files, links the rest, and switching back parses 0', async (t) => {
    const manual = createManualEventSource();
    const engine: EngineLog = { sources: [] };
    const world = await makeWorld(t, { files: thirty, source: manual.source, engine: countingEngine(engine) });
    await world.indexer.start();
    assert.equal(engine.sources.length, 30);

    // Build the feature branch (2 files changed, 1 added) without telling the Indexer, then go back to main.
    await world.repo.git(['checkout', '--quiet', '-b', 'feature']);
    writeFiles(world.dir, {
      'f01.toy': 'fn sym_01 {\n}\nfn feature_01 {\n}\n',
      'f02.toy': 'fn sym_02 {\n}\nfn feature_02 {\n}\n',
      'f30.toy': 'fn feature_30 {\n}\n',
    });
    await world.repo.commitAll('feature work');
    await world.repo.git(['checkout', '--quiet', 'main']);
    assert.equal((await world.reader.find('feature_30')).data.length, 0, 'nothing was reported, so the store still shows main');

    engine.sources.length = 0;
    await world.repo.git(['checkout', '--quiet', 'feature']);
    manual.emitHead(world.dir);
    await eventually(async () => (await world.reader.find('feature_30')).data.length === 1, 'the branch switch to be reconciled');
    await idle(world);
    assert.equal(engine.sources.length, 3, 'exactly the 2 changed files and the 1 added file are parsed');
    assert.equal(world.indexer.status().lastReconcile?.changed, 3);
    assert.equal((await world.reader.find('sym_20')).data.length, 1, 'a symbol of an unchanged file is still found');
    assert.equal((await world.reader.find('feature_01')).data.length, 1);
    assert.equal(world.indexer.status().failed.length, 0);

    await world.repo.git(['checkout', '--quiet', 'main']);
    manual.emitHead(world.dir);
    await eventually(async () => (await world.reader.find('feature_30')).data.length === 0, 'the switch back to be reconciled');
    await idle(world);
    assert.equal(engine.sources.length, 3, 'switching back parses 0 files: every hash is known');
    assert.equal(world.indexer.status().lastReconcile?.changed, 3);
    assert.equal((await world.reader.find('sym_01')).data.length, 1);
    assert.equal((await world.reader.find('feature_01')).data.length, 0);
    assert.equal((await world.reader.find('sym_20')).data.length, 1);
  });

  it('two-branch targets: an unchanged importer resolves to src/b.ts on one branch and src/b/index.ts on the other', async (t) => {
    const manual = createManualEventSource();
    const engine: EngineLog = { sources: [] };
    const bTs = 'export function run(): number {\n  return 1;\n}\n';
    const bIndex = `// the module moved into a directory\n${bTs}`;
    const mainTs = "import { run } from './b';\n\nexport function go(): number {\n  return run();\n}\n";
    const world = await makeWorld(t, {
      files: { 'src/b.ts': bTs, 'src/main.ts': mainTs },
      source: manual.source,
      engine: countingEngine(engine),
      builtinDir: shippedModules,
    });
    await world.indexer.start();

    const sitesOf = async (identity: { repo: string; path: string; qualifiedName: string; kind: string }): Promise<string[]> =>
      (await world.reader.refs(identity)).data.map((r) => r.source_path);
    const runDefinition = async (): Promise<{ repo: string; path: string; qualifiedName: string; kind: string }> => {
      const found = (await world.reader.find('run')).data;
      assert.equal(found.length, 1);
      const [only] = found;
      assert.ok(only !== undefined);
      return only.identity;
    };

    const onMain = await runDefinition();
    assert.equal(onMain.path, 'src/b.ts');
    assert.deepEqual(await sitesOf(onMain), ['src/main.ts'], 'main: the call site in src/main.ts belongs to src/b.ts');
    assert.deepEqual(await sitesOf({ ...onMain, path: 'src/b/index.ts' }), [], 'main: the other target is not in the overlay');

    await world.repo.git(['checkout', '--quiet', '-b', 'feature']);
    await world.repo.git(['rm', '--quiet', 'src/b.ts']);
    writeFiles(world.dir, { 'src/b/index.ts': bIndex });
    await world.repo.commitAll('move b into a directory');
    await world.repo.git(['checkout', '--quiet', 'main']);

    await world.repo.git(['checkout', '--quiet', 'feature']);
    manual.emitHead(world.dir);
    await eventually(async () => (await world.reader.find('run')).data[0]?.source_path === 'src/b/index.ts', 'feature to be reconciled');
    await idle(world);
    const onFeature = await runDefinition();
    assert.equal(onFeature.path, 'src/b/index.ts');
    assert.deepEqual(await sitesOf(onFeature), ['src/main.ts'], 'feature: the same unchanged call site belongs to src/b/index.ts');
    assert.deepEqual(await sitesOf({ ...onFeature, path: 'src/b.ts' }), [], 'feature: the other target is not in the overlay');

    await world.repo.git(['checkout', '--quiet', 'main']);
    manual.emitHead(world.dir);
    await eventually(async () => (await world.reader.find('run')).data[0]?.source_path === 'src/b.ts', 'main to be reconciled');
    await idle(world);
    assert.deepEqual(await sitesOf(await runDefinition()), ['src/main.ts']);

    const importerParses = engine.sources.filter((source) => source.includes("from './b'")).length;
    assert.equal(importerParses, 1, 'src/main.ts is parsed once in total, across both switches');
    assert.equal(engine.sources.length, 3, 'src/main.ts, src/b.ts, and src/b/index.ts once each');
  });
});

describe('a start that covers no worktree, and one worktree at a time', () => {
  /** Two linked worktrees, built, and a second Indexer told to cover none of them. */
  async function twoAsleep(t: TestContext, onUnlisted?: (root: string) => void) {
    const manual = createManualEventSource();
    const world = await makeWorld(t, { files: THREE_FILES, ...(onUnlisted === undefined ? {} : { onUnlisted }) });
    const roots = [await world.addWorktree('one'), await world.addWorktree('two')] as const;
    for (const root of roots) await world.indexer.build(root);
    await world.indexer.stop();
    const next = world.another({ source: manual.source });
    await next.start({ worktrees: [] });
    return { world, manual, roots, next };
  }

  it('attach covers one, and detach ends that and keeps its overlay', async (t) => {
    const { world, manual, roots, next } = await twoAsleep(t);
    const [one, two] = roots;
    assert.equal(manual.subscriptions(), 0, 'no worktree is watched');

    await next.attach(one);
    assert.equal(manual.subscriptions(), 1);

    await next.detach(one);
    assert.equal(manual.subscriptions(), 0);
    assert.equal(await namesIn(world, one, 'helper'), 1, 'the overlay stays');
    await next.detach(two);
    assert.deepEqual(next.status().unwatched, [], 'a root that was never covered is left alone');
  });

  it('an attach whose Reconcile fails rejects and passes that worktree over', async (t) => {
    const { world, manual, roots, next } = await twoAsleep(t);
    const [bad, good] = roots;
    await damageIndex(world, bad);

    await assert.rejects(next.attach(bad), { code: 'git_failed' });
    assert.deepEqual(next.status().unwatched, [{ worktree: bad, code: 'git_failed' }]);
    await next.attach(good);
    assert.equal(manual.subscriptions(), 1, 'the other one is covered');
  });

  it('a worktree removed while nothing covers it is reported when git says the worktrees changed', async (t) => {
    const unlisted: string[] = [];
    const { world, manual, roots } = await twoAsleep(t, (root) => void unlisted.push(root));
    const [one, two] = roots;

    await world.repo.git(['worktree', 'remove', '--force', one]);
    manual.emitWorktrees();

    await eventually(async () => unlisted.includes(one), 'it to be reported');
    assert.equal(unlisted.includes(two), false, 'the other one is listed');
    assert.equal(await namesIn(world, one, 'helper'), 1, 'its overlay is left to who forgets it');
    assert.equal(manual.subscriptions(), 0, 'and nothing was covered for it');
  });
});

/** A linked worktree below the main checkout, where agent tools put them; returns its canonical root. */
async function addNested(world: World, name: string): Promise<string> {
  const where = path.join(world.dir, '.claude', 'worktrees', name);
  await world.repo.git(['worktree', 'add', '-b', name, where]);
  return realPath(where);
}

describe('events below a nested worktree are dropped by their path (MAP-17)', () => {
  /** What the Indexer did with one event of the main checkout: queued it, or dropped it. */
  function verdictOf(world: World, emit: () => void): 'queued' | 'dropped' {
    const before = world.indexer.status();
    emit();
    const after = world.indexer.status();
    if (after.nestedDropped === before.nestedDropped + 1 && after.queued === before.queued) return 'dropped';
    return 'queued';
  }

  async function started(t: TestContext, names: readonly string[], wrapTree?: (tree: SourceTree) => SourceTree) {
    const manual = createManualEventSource();
    const world = await makeWorld(t, { files: THREE_FILES, source: manual.source, ...(wrapTree === undefined ? {} : { wrapTree }) });
    const nested: string[] = [];
    for (const name of names) nested.push(await addNested(world, name));
    await world.indexer.start({ worktrees: [world.dir] });
    const of = (rel: string) => verdictOf(world, () => manual.emit(world.dir, rel));
    return { world, manual, nested, of };
  }

  it('a path is below a nested worktree by whole segments', async (t) => {
    const { of } = await started(t, ['a']);
    assert.equal(of('.claude/worktrees/a/x.toy'), 'dropped');
    assert.equal(of('.claude/worktrees/a/deep/er/x.toy'), 'dropped');
    assert.equal(of('.claude/worktrees/a'), 'dropped', 'the folder of the worktree itself');
    assert.equal(of('.claude/worktrees/ab/x.toy'), 'queued');
    assert.equal(of('.claude/worktrees/x.toy'), 'queued');
    assert.equal(of('a.toy'), 'queued');
  });

  it('another spelling of the folder counts where the file system takes it for the same folder', async (t) => {
    const composed = 'caf\u00e9';
    const { world, of } = await started(t, [composed]);
    for (const spelling of [composed.normalize('NFD'), composed.toUpperCase()]) {
      const same = fs.existsSync(path.join(world.dir, '.claude', 'worktrees', spelling));
      assert.equal(of(`.claude/worktrees/${spelling}/x.toy`), same ? 'dropped' : 'queued', JSON.stringify(spelling));
    }
  });

  it('a folder that git does not list is an ordinary folder', async (t) => {
    const { world, of } = await started(t, ['a']);
    writeFiles(world.dir, { '.claude/worktrees/look-alike/x.toy': 'fn ordinary {\n}\n' });
    assert.equal(of('.claude/worktrees/look-alike/x.toy'), 'queued');
    await world.clock.advance(debounceMs);
    await eventually(async () => (await namesIn(world, world.dir, 'ordinary')) === 1, 'the main checkout to index it');
  });

  it('after git worktree remove, a write at the same path counts for the main checkout again', async (t) => {
    const { world, manual, of } = await started(t, ['a']);
    assert.equal(of('.claude/worktrees/a/x.toy'), 'dropped');

    await world.repo.git(['worktree', 'remove', '--force', '.claude/worktrees/a']);
    manual.emitWorktrees();
    // An attach takes its turn after the sync, so the list is new when it resolves.
    await world.indexer.attach(world.dir);

    writeFiles(world.dir, { '.claude/worktrees/a/x.toy': 'fn back_again {\n}\n' });
    assert.equal(of('.claude/worktrees/a/x.toy'), 'queued');
    await world.clock.advance(debounceMs);
    await eventually(async () => (await namesIn(world, world.dir, 'back_again')) === 1, 'the main checkout to index it');
  });

  it('paths dropped while the list was read are looked at again', async (t) => {
    let holding = false;
    let entered = (): void => {};
    let release = (): void => {};
    const inside = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { world, manual, of } = await started(t, ['a'], (tree) => ({
      ...tree,
      worktrees: async () => {
        if (holding) {
          holding = false;
          entered();
          await gate;
        }
        return tree.worktrees();
      },
    }));

    holding = true;
    manual.emitWorktrees();
    await inside;
    // Released even when an assertion fails: a `stop()` would otherwise wait for this read for ever.
    try {
      await world.repo.git(['worktree', 'remove', '--force', '.claude/worktrees/a']);
      writeFiles(world.dir, { '.claude/worktrees/a/x.toy': 'fn in_between {\n}\n' });
      assert.equal(of('.claude/worktrees/a/x.toy'), 'dropped', 'judged by the list that was current before');
    } finally {
      release();
    }
    await eventually(async () => world.indexer.status().queued === 1, 'the path to be looked at again');
    await world.clock.advance(debounceMs);
    await eventually(async () => (await namesIn(world, world.dir, 'in_between')) === 1, 'the main checkout to index it');
  });
});

describe('the regular check keeps the worktrees right without an event (MAP-08)', () => {
  it('a worktree added without an event is found by the regular check', async (t) => {
    const manual = createManualEventSource();
    const world = await makeWorld(t, { files: THREE_FILES, source: manual.source });
    await world.indexer.start();
    const added = await world.addWorktree('unheard');

    await world.clock.advance(idleReconcileIntervalMs);

    await eventually(async () => (await namesIn(world, added, 'helper')) === 1, 'the new worktree to be indexed');
    assert.equal(manual.subscriptions(), 2);
  });

  it('one removed without an event is reported, and one added is not woken, when only named ones are covered', async (t) => {
    const manual = createManualEventSource();
    const unlisted: string[] = [];
    const world = await makeWorld(t, { files: THREE_FILES, source: manual.source, onUnlisted: (root) => void unlisted.push(root) });
    const asleep = await world.addWorktree('asleep');
    await world.indexer.build(asleep);
    await world.indexer.start({ worktrees: [world.dir] });
    await world.repo.git(['worktree', 'remove', '--force', asleep]);
    const added = await addNested(world, 'late');

    await world.clock.advance(idleReconcileIntervalMs);

    await eventually(async () => unlisted.includes(asleep), 'the removed one to be reported');
    assert.equal(await namesIn(world, asleep, 'helper'), 1, 'its overlay is left to who forgets it');
    // An attach takes its turn after the check.
    await world.indexer.attach(world.dir);
    manual.emit(world.dir, '.claude/worktrees/late/x.toy');
    assert.equal(world.indexer.status().nestedDropped, 1, 'the new one is known');
    assert.equal(await namesIn(world, added, 'helper'), null, 'and it was not woken');
    assert.equal(manual.subscriptions(), 1);
  });

  it('a covered worktree that git calls prunable loses its watch and keeps its overlay', async (t) => {
    const manual = createManualEventSource();
    const unlisted: string[] = [];
    const world = await makeWorld(t, { files: THREE_FILES, source: manual.source, onUnlisted: (root) => void unlisted.push(root) });
    const gone = await world.addWorktree('gone');
    await world.indexer.start();
    assert.equal(manual.subscriptions(), 2);
    fs.rmSync(gone, { recursive: true, force: true });

    await world.clock.advance(idleReconcileIntervalMs);

    await eventually(async () => manual.subscriptions() === 1, 'its watch to be closed');
    await idle(world);
    assert.deepEqual(world.indexer.status().unwatched, [{ worktree: gone, code: 'gone' }]);
    assert.equal(await namesIn(world, gone, 'helper'), 1, 'kept until its grace period is over');
    assert.deepEqual(unlisted, [], 'git lists it still');
  });

  it('a list without a single worktree is not believed', async (t) => {
    const manual = createManualEventSource();
    const unlisted: string[] = [];
    let empty = false;
    let asked = 0;
    const world = await makeWorld(t, {
      files: THREE_FILES,
      source: manual.source,
      onUnlisted: (root) => void unlisted.push(root),
      wrapTree: (tree) => ({
        ...tree,
        worktrees: () => {
          if (!empty) return tree.worktrees();
          asked += 1;
          return Promise.resolve([]);
        },
      }),
    });
    await world.indexer.start();

    empty = true;
    await world.clock.advance(idleReconcileIntervalMs);
    await eventually(async () => asked > 0, 'the list to be asked for');
    await idle(world);
    empty = false;

    assert.equal(manual.subscriptions(), 1);
    assert.deepEqual(unlisted, []);
  });

  it('a HEAD that changed without an event is reconciled by the regular check', async (t) => {
    const manual = createManualEventSource();
    const world = await makeWorld(t, { files: THREE_FILES, source: manual.source });
    const awake = await world.addWorktree('awake');
    await world.indexer.start({ worktrees: [awake] });
    await world.repo.git(['-C', awake, 'checkout', '--quiet', '-b', 'other']);
    writeFiles(awake, { 'a.toy': 'fn main {\n}\nfn on_other {\n}\n' });
    await world.repo.git(['-C', awake, 'commit', '--quiet', '-am', 'other']);

    await world.clock.advance(idleReconcileIntervalMs);

    await eventually(async () => (await namesIn(world, awake, 'on_other')) === 1, 'the awake worktree to be reconciled');
  });

  it('a check that cannot list the worktrees leaves the list as it was', async (t) => {
    const manual = createManualEventSource();
    let broken = false;
    let refused = 0;
    const world = await makeWorld(t, {
      files: THREE_FILES,
      source: manual.source,
      wrapTree: (tree) => ({
        ...tree,
        worktrees: () => {
          if (!broken) return tree.worktrees();
          refused += 1;
          return Promise.reject(new Error('git cannot be asked'));
        },
      }),
    });
    await addNested(world, 'a');
    await world.indexer.start({ worktrees: [world.dir] });

    broken = true;
    await world.clock.advance(idleReconcileIntervalMs);
    await eventually(async () => refused > 0, 'the list to be asked for');
    await idle(world);
    broken = false;

    manual.emit(world.dir, '.claude/worktrees/a/x.toy');
    assert.equal(world.indexer.status().nestedDropped, 1);
  });
});

describe('a look at the git directory reads only what changed', () => {
  /** A git directory with `count` linked worktrees, as files only: the look reads nothing else. */
  function gitDirWith(t: TestContext, count: number): string {
    const tmp = makeTempDir();
    t.after(() => tmp.cleanup());
    const common = realPath(tmp.path);
    fs.writeFileSync(path.join(common, 'HEAD'), 'ref: refs/heads/main\n');
    for (let n = 0; n < count; n += 1) {
      const dir = path.join(common, 'worktrees', `w${String(n)}`);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'HEAD'), `ref: refs/heads/w${String(n)}\n`);
      fs.writeFileSync(path.join(dir, 'gitdir'), `/nowhere/w${String(n)}/.git\n`);
    }
    return common;
  }

  it('with 300 linked worktrees it opens only the file that changed, and reports that HEAD', async (t) => {
    const common = gitDirWith(t, 300);
    let batch = (): void => {};
    const source = createParcelEventSource({
      platform: 'darwin',
      watcher: () =>
        Promise.resolve({
          subscribe: (_dir, fn) => {
            batch = () => void fn(null, []);
            return Promise.resolve({ unsubscribe: () => Promise.resolve() });
          },
          writeSnapshot: (_dir, snapshot) => Promise.resolve(snapshot),
          getEventsSince: () => Promise.resolve([]),
        }),
    });
    const seen: GitSourceEvent[] = [];
    const unsubscribe = await source.subscribeGit(common, (event) => void seen.push(event));
    t.after(unsubscribe);

    const opened = t.mock.method(fs, 'openSync');
    const openedHere = (): string[] =>
      opened.mock.calls.map((call) => String(call.arguments[0])).filter((file) => file.startsWith(common));
    batch();
    assert.deepEqual(openedHere(), [], 'nothing changed, so nothing is opened');
    assert.deepEqual(seen, []);

    // As git writes it: a new file renamed over the old one.
    const head = path.join(common, 'worktrees', 'w150', 'HEAD');
    fs.writeFileSync(`${head}.lock`, 'ref: refs/heads/another\n');
    fs.renameSync(`${head}.lock`, head);
    opened.mock.resetCalls();
    batch();
    assert.deepEqual(openedHere(), [head]);
    assert.deepEqual(seen, [{ kind: 'head', gitDirName: 'w150' }]);
  });
});
