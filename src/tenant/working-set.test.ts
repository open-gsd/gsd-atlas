import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';

import { FakeClock, makeTempDir, realPath } from '../test-kit/index.ts';
import type { WorktreeInfo } from '../source-tree/index.ts';
import { createWorkingSet } from './working-set.ts';
import type { WorkingSet, WorktreeState } from './working-set.ts';

const info = (root: string): WorktreeInfo => ({ path: root, bare: false, prunable: false }) as WorktreeInfo;

interface World {
  readonly set: WorkingSet;
  /** `wake <root>` and `sleep <root>`, in order. */
  readonly calls: string[];
  /** The roots the store knows. */
  known: string[];
  /** What git lists; null when git cannot be asked. Undefined: the same as `known`. */
  listed: string[] | null | undefined;
  leader: boolean;
  /** How often the store and git were asked. */
  asked: number;
  /** Make the next wakes of `root` wait; call the result to end them. */
  hold(root: string): (error?: Error) => void;
  /** Make every wake of `root` fail until `heal` is called. */
  break(root: string): { heal(): void };
}

function world(...roots: string[]): World {
  const held = new Map<string, Promise<void>>();
  const broken = new Set<string>();
  const state: World = {
    calls: [],
    known: roots,
    listed: undefined,
    leader: true,
    asked: 0,
    hold(root) {
      let end: (error?: Error) => void = () => {};
      const gate = new Promise<void>((resolve, reject) => {
        end = (error) => (error === undefined ? resolve() : reject(error));
      });
      held.set(root, gate);
      return end;
    },
    break(root) {
      broken.add(root);
      return { heal: () => void broken.delete(root) };
    },
    set: undefined as unknown as WorkingSet,
  };
  Object.assign(state, {
    set: createWorkingSet({
      clock: new FakeClock(1_000_000),
      wake: async (root) => {
        state.calls.push(`wake ${root}`);
        await held.get(root);
        if (broken.has(root)) throw new Error(`secret text about ${root}`);
      },
      sleep: (root) => {
        state.calls.push(`sleep ${root}`);
        return Promise.resolve();
      },
      known: () => {
        state.asked += 1;
        return Promise.resolve(state.known);
      },
      listed: () => {
        state.asked += 1;
        const listed = state.listed === undefined ? state.known : state.listed;
        return Promise.resolve(listed === null ? null : listed.map(info));
      },
      leader: () => Promise.resolve(state.leader),
    }),
  });
  return state;
}

const asleep = (worktree: string): WorktreeState => ({ worktree, state: 'asleep', reason: 'not_used_yet' });
const awake = (worktree: string): WorktreeState => ({ worktree, state: 'awake', reason: 'requested' });
const USABLE = { usable: true } as const;

/** Wait for work that is already in flight. */
async function turns(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}

describe('Working Set', () => {
  it('host start wakes none', async () => {
    const { set, calls, ...rest } = world('/w/a', '/w/b', '/w/c');
    assert.deepEqual(calls, []);
    assert.equal(rest.asked, 0, 'construction asks neither the store nor git');
    await set.tidy();
    assert.deepEqual(calls, [], 'a tidy starts nothing either');
    assert.deepEqual(set.status(), [asleep('/w/a'), asleep('/w/b'), asleep('/w/c')]);
  });

  it('a request wakes its own worktree and no other', async () => {
    const { set, calls } = world('/w/a', '/w/b', '/w/c');
    assert.deepEqual(await set.use('/w/b'), USABLE);
    assert.deepEqual(calls, ['wake /w/b']);
    assert.deepEqual(set.status(), [asleep('/w/a'), awake('/w/b'), asleep('/w/c')]);
    assert.deepEqual(await set.use('/w/b'), USABLE);
    assert.deepEqual(calls, ['wake /w/b'], 'an awake worktree is not woken again');
  });

  it('two requests for one worktree share one wake', async () => {
    const { set, calls, hold } = world('/w/a');
    const release = hold('/w/a');
    const first = set.use('/w/a');
    const second = set.use('/w/a');
    assert.equal(second, first, 'the second request gets the same promise');
    await turns();
    assert.deepEqual(set.status(), [{ worktree: '/w/a', state: 'waking', reason: 'requested' }]);
    const third = set.use('/w/a');
    release();
    assert.deepEqual(await Promise.all([first, second, third]), [USABLE, USABLE, USABLE]);
    assert.deepEqual(calls, ['wake /w/a']);
    assert.deepEqual(set.status(), [awake('/w/a')]);
  });

  it('a failed wake stops no other worktree', async () => {
    const w = world('/w/a', '/w/b');
    const broken = w.break('/w/a');
    assert.deepEqual(await w.set.use('/w/a'), { usable: false, reason: 'wake_failed' });
    assert.deepEqual(await w.set.use('/w/b'), USABLE);
    assert.deepEqual(w.set.status(), [{ worktree: '/w/a', state: 'asleep', reason: 'wake_failed' }, awake('/w/b')]);
    assert.equal(JSON.stringify(w.set.status()).includes('secret'), false, 'no error text in a reason');
    broken.heal();
    assert.deepEqual(await w.set.use('/w/a'), USABLE, 'the next request tries again');
    assert.deepEqual(w.calls, ['wake /w/a', 'wake /w/b', 'wake /w/a']);
  });

  it('an empty store gives an empty list, and a worktree the store does not know is not woken', async () => {
    const { set, calls } = world();
    await set.tidy();
    assert.deepEqual(set.status(), []);
    assert.deepEqual(await set.use('/w/new'), { usable: false, reason: 'not_used_yet' });
    assert.deepEqual(calls, []);
    assert.deepEqual(set.status(), []);
  });

  it('the list is ordered by root in code units', async () => {
    const { set } = world('/w/b', '/w/a', '/w/\u00e9', '/w/Z');
    await set.tidy();
    assert.deepEqual(
      set.status().map((each) => each.worktree),
      ['/w/Z', '/w/a', '/w/b', '/w/\u00e9'],
    );
  });

  it('a worktree git no longer lists leaves the list; a git that cannot be asked changes nothing', async () => {
    const w = world('/w/a', '/w/b');
    w.listed = null;
    await w.set.tidy();
    assert.deepEqual(w.set.status(), [asleep('/w/a'), asleep('/w/b')]);
    w.listed = ['/w/a'];
    await w.set.tidy();
    assert.deepEqual(w.set.status(), [asleep('/w/a')]);
    w.listed = null;
    await w.set.tidy();
    assert.deepEqual(w.set.status(), [asleep('/w/a')]);
  });

  it('a follower wakes nothing and says why', async () => {
    const w = world('/w/a', '/w/b');
    w.leader = false;
    assert.deepEqual(await w.set.use('/w/a'), { usable: false, reason: 'follower' });
    assert.deepEqual(w.calls, []);
    assert.deepEqual(w.set.status(), [
      { worktree: '/w/a', state: 'asleep', reason: 'follower' },
      { worktree: '/w/b', state: 'asleep', reason: 'follower' },
    ]);
  });

  it('a lost lease puts every worktree to sleep, also one whose wake is still running', async () => {
    const w = world('/w/a', '/w/b');
    await w.set.use('/w/a');
    const release = w.hold('/w/b');
    const waking = w.set.use('/w/b');
    await turns();
    w.leader = false;
    await w.set.tidy();
    release();
    await waking;
    w.leader = true;
    await w.set.tidy();
    assert.deepEqual(w.set.status(), [asleep('/w/a'), asleep('/w/b')]);
    await w.set.use('/w/a');
    assert.deepEqual(w.calls, ['wake /w/a', 'wake /w/b', 'wake /w/a']);
  });
});

describe('Working Set: one folder has one name', () => {
  /** A real folder with an accented name, and a link to it. */
  function folder(t: TestContext): { readonly root: string; readonly link: string } {
    const tmp = makeTempDir();
    t.after(() => tmp.cleanup());
    const root = path.join(realPath(tmp.path), 'Caf\u00e9Tree');
    fs.mkdirSync(root);
    const link = path.join(realPath(tmp.path), 'link');
    fs.symlinkSync(root, link, 'junction');
    return { root, link };
  }

  const spellings = (root: string): readonly string[] => {
    const name = path.basename(root);
    return [name.toLowerCase(), name.normalize('NFD')].map((each) => path.join(path.dirname(root), each));
  };

  it('a link, another letter case and an accented letter in two parts name the one worktree', async (t) => {
    const { root, link } = folder(t);
    const { set, calls } = world(root);
    // Only a file system that reads them as the same folder has these spellings.
    const others = [link, ...spellings(root).filter((each) => fs.existsSync(each))];
    if (process.platform === 'darwin') assert.equal(others.length, 3, 'macOS reads all of them as one folder');
    const all = await Promise.all(others.map((each) => set.use(each)));
    assert.deepEqual(all, others.map(() => USABLE));
    assert.deepEqual(calls, [`wake ${root}`], 'one wake, under the spelling the store knows');
    assert.deepEqual(set.status(), [awake(root)]);
  });

  it('a store that knows a worktree by another spelling still wakes it once', async (t) => {
    const { root, link } = folder(t);
    const { set, calls } = world(link);
    assert.deepEqual(await set.use(root), USABLE);
    assert.deepEqual(calls, [`wake ${link}`]);
    assert.deepEqual(set.status(), [awake(link)]);
  });
});
