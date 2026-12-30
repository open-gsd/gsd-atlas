import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';

import type { WorktreeUse } from '../fact-store/index.ts';
import { FakeClock, makeTempDir, realPath } from '../test-kit/index.ts';
import type { WorktreeInfo } from '../source-tree/index.ts';
import { DEFAULT_TENANT_TUNING } from './defaults.ts';
import { createWorkingSet } from './working-set.ts';
import type { Usable, WorkingSet, WorktreeState } from './working-set.ts';

const info = (root: string, locked = false): WorktreeInfo => ({ path: root, bare: false, locked, prunable: false }) as WorktreeInfo;

const DAY = 24 * 60 * 60 * 1000;

interface World {
  readonly set: WorkingSet;
  /** `wake <root>`, `sleep <root>` and `forget <root>`, in order. */
  readonly calls: string[];
  /** The roots whose folder is gone, and the roots git lists as locked. */
  readonly gone: Set<string>;
  readonly locked: Set<string>;
  /** What the store recorded about use, and how often it was written. */
  readonly uses: Map<string, WorktreeUse>;
  writes: number;
  /** Make every forgetting of `root` fail. */
  readonly stuck: Set<string>;
  /** Make the next forgetting of `root` wait; call the result to end it. */
  holdForget(root: string): (error?: Error) => void;
  /** Make the next questions whether the folder of `root` is gone wait; `looked` has the roots asked about. */
  holdLook(root: string): (error?: Error) => void;
  readonly looked: string[];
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
  readonly clock: FakeClock;
  /** Make the next sleeps of `root` wait; call the result to end them. */
  holdSleep(root: string): (error?: Error) => void;
  /** What the set is told about a process that is still starting. */
  startingWaitMs: number | undefined;
  /** Whether somebody built the repository. A first index is `index <root>` in `calls`; `hold` and `break` cover it too. */
  built: boolean;
}

/** A Working Set over a store, a git and a disk that the test sets. */
const world = (...roots: string[]): World => worldOver(false, roots);

/** The same over the real disk: a folder is gone when it is not there. */
const diskWorld = (...roots: string[]): World => worldOver(true, roots);

function worldOver(disk: boolean, roots: string[]): World {
  const held = new Map<string, Promise<void>>();
  const heldForgets = new Map<string, Promise<void>>();
  const heldSleeps = new Map<string, Promise<void>>();
  const heldLooks = new Map<string, Promise<void>>();
  const broken = new Set<string>();
  const gateIn = (into: Map<string, Promise<void>>, root: string): ((error?: Error) => void) => {
    let end: (error?: Error) => void = () => {};
    const gate = new Promise<void>((resolve, reject) => {
      end = (error) => (error === undefined ? resolve() : reject(error));
    });
    gate.catch(() => {});
    into.set(root, gate);
    return end;
  };
  const state: World = {
    calls: [],
    gone: new Set(),
    locked: new Set(),
    uses: new Map(),
    writes: 0,
    stuck: new Set(),
    holdForget: (root) => gateIn(heldForgets, root),
    holdLook: (root) => gateIn(heldLooks, root),
    looked: [],
    known: roots,
    listed: undefined,
    leader: true,
    asked: 0,
    hold: (root) => gateIn(held, root),
    holdSleep: (root) => gateIn(heldSleeps, root),
    clock: new FakeClock(1_000_000),
    startingWaitMs: undefined,
    built: false,
    break(root) {
      broken.add(root);
      return { heal: () => void broken.delete(root) };
    },
    set: undefined as unknown as WorkingSet,
  };
  Object.assign(state, {
    set: createWorkingSet({
      clock: state.clock,
      limits: DEFAULT_TENANT_TUNING,
      goneGraceMs: DAY,
      ...(disk
        ? {}
        : {
            folderGone: async (root: string) => {
              state.looked.push(root);
              await heldLooks.get(root);
              return state.gone.has(root);
            },
          }),
      worktreeUse: () => Promise.resolve([...state.uses.values()]),
      recordUse: (entries) => {
        state.writes += 1;
        for (const { worktree, at, goneSince } of entries) {
          const before = state.uses.get(worktree);
          state.uses.set(worktree, {
            worktree,
            lastUsedAt: Math.max(at, before?.lastUsedAt ?? at),
            goneSince: goneSince === undefined ? (before?.goneSince ?? null) : goneSince,
          });
        }
        return Promise.resolve();
      },
      forget: async (root) => {
        state.calls.push(`forget ${root}`);
        await heldForgets.get(root);
        if (state.stuck.has(root)) throw new Error(`secret text about ${root}`);
        state.known = state.known.filter((each) => each !== root);
        state.uses.delete(root);
      },
      startingWaitMs: () => state.startingWaitMs,
      wake: async (root) => {
        state.calls.push(`wake ${root}`);
        await held.get(root);
        if (broken.has(root)) throw new Error(`secret text about ${root}`);
      },
      built: () => Promise.resolve(state.built),
      index: async (root) => {
        state.calls.push(`index ${root}`);
        await held.get(root);
        if (broken.has(root)) throw new Error(`secret text about ${root}`);
        state.known = [...state.known, root];
      },
      sleep: async (root) => {
        state.calls.push(`sleep ${root}`);
        await heldSleeps.get(root);
      },
      known: () => {
        state.asked += 1;
        return Promise.resolve(state.known);
      },
      listed: () => {
        state.asked += 1;
        const listed = state.listed === undefined ? state.known : state.listed;
        return Promise.resolve(listed === null ? null : listed.map((root) => info(root, state.locked.has(root))));
      },
      leader: () => Promise.resolve(state.leader),
    }),
  });
  return state;
}

const asleep = (worktree: string): WorktreeState => ({ worktree, state: 'asleep', reason: 'not_used_yet' });
const awake = (worktree: string): WorktreeState => ({ worktree, state: 'awake', reason: 'requested' });
const USABLE = { usable: true, settled: true } as const;

/**
 * Waits for `done`, and fails with `what` when it does not come. The set asks the file system for the real path of a root
 * it has not read yet, so no number of turns of the event loop says that it has got so far.
 */
async function until(done: () => boolean, what: string): Promise<void> {
  const end = Date.now() + 10_000;
  while (!done()) {
    if (Date.now() > end) assert.fail(what);
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/**
 * Lets every pending microtask run. Only for a place where the set has no file system work left, as when it has read the
 * real paths of all roots that the test names.
 */
const microtasks = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Holds the first look-up of the real path of `root`: `begun` says that it was asked for, `end` lets it go on. */
function holdName(t: TestContext, root: string): { begun(): boolean; end(): void } {
  const real = fs.promises.realpath;
  let asked = false;
  let end = (): void => {};
  const gate = new Promise<void>((resolve) => {
    end = resolve;
  });
  t.mock.method(fs.promises, 'realpath', async (file: string) => {
    if (file === root && !asked) {
      asked = true;
      await gate;
    }
    return real(file);
  });
  return { begun: () => asked, end: () => end() };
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
    assert.deepEqual(await request(set, '/w/b'), USABLE);
    assert.deepEqual(calls, ['wake /w/b']);
    assert.deepEqual(set.status(), [asleep('/w/a'), awake('/w/b'), asleep('/w/c')]);
    assert.deepEqual(await request(set, '/w/b'), USABLE);
    assert.deepEqual(calls, ['wake /w/b'], 'an awake worktree is not woken again');
  });

  it('two requests for one worktree share one wake', async () => {
    const { set, calls, hold } = world('/w/a');
    await set.tidy();
    const release = hold('/w/a');
    const first = set.use('/w/a');
    const second = set.use('/w/a');
    await until(() => set.status()[0]?.state === 'waking', 'the wake begins');
    assert.deepEqual(set.status(), [{ worktree: '/w/a', state: 'waking', reason: 'requested' }]);
    const third = set.use('/w/a');
    release();
    assert.deepEqual((await Promise.all([first, second, third])).map(answerOf), [USABLE, USABLE, USABLE]);
    assert.deepEqual(calls, ['wake /w/a']);
    assert.deepEqual(set.status(), [awake('/w/a')]);
  });

  it('a failed wake stops no other worktree', async () => {
    const w = world('/w/a', '/w/b');
    const broken = w.break('/w/a');
    assert.deepEqual(await request(w.set, '/w/a'), { usable: false, reason: 'wake_failed', settled: true });
    assert.deepEqual(await request(w.set, '/w/b'), USABLE);
    assert.deepEqual(w.set.status(), [{ worktree: '/w/a', state: 'asleep', reason: 'wake_failed' }, awake('/w/b')]);
    assert.equal(JSON.stringify(w.set.status()).includes('secret'), false, 'no error text in a reason');
    broken.heal();
    assert.deepEqual(await request(w.set, '/w/a'), USABLE, 'the next request tries again');
    assert.deepEqual(w.calls, ['wake /w/a', 'wake /w/b', 'wake /w/a']);
  });

  it('an empty store gives an empty list, and a worktree the store does not know is not woken', async () => {
    const { set, calls } = world();
    await set.tidy();
    assert.deepEqual(set.status(), []);
    assert.deepEqual(await request(set, '/w/new'), { usable: false, reason: 'not_used_yet', settled: true });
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
    assert.deepEqual(await request(w.set, '/w/a'), { usable: false, reason: 'follower', settled: true });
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
    await until(() => w.calls.includes('wake /w/b'), 'the second wake runs');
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

const SLEEP_AFTER = 30 * 60 * 1000;
const WAKE_WAIT = 2000;

/** The result without its release function. */
const answerOf = (used: Usable): Record<string, unknown> => Object.fromEntries(Object.entries(used).filter(([key]) => key !== 'release'));

/** One request that is answered and done. */
async function request(set: WorkingSet, root: string): Promise<Record<string, unknown>> {
  const used = await set.use(root);
  used.release();
  return answerOf(used);
}

/** Whether `work` has settled yet. */
function watch<T>(work: Promise<T>): { done: boolean } {
  const seen = { done: false };
  const mark = (): void => {
    seen.done = true;
  };
  work.then(mark, mark);
  return seen;
}

const idle = (worktree: string): WorktreeState => ({ worktree, state: 'asleep', reason: 'idle' });
const sleepsOf = (calls: readonly string[]): string[] => calls.filter((call) => call.startsWith('sleep '));

describe('Working Set: sleep, wake and the bounded wait', () => {
  it('falls asleep after 30 minutes without a request (D-03), and not at the limit', async () => {
    const w = world('/w/a', '/w/b');
    await request(w.set, '/w/a');
    await w.clock.advance(SLEEP_AFTER);
    await w.set.tidy();
    assert.deepEqual(sleepsOf(w.calls), [], 'at the limit to the millisecond it stays awake');
    assert.deepEqual(w.set.status(), [awake('/w/a'), asleep('/w/b')]);
    await w.clock.advance(1);
    await w.set.tidy();
    assert.deepEqual(sleepsOf(w.calls), ['sleep /w/a'], 'one millisecond later it sleeps');
    assert.deepEqual(w.set.status(), [idle('/w/a'), asleep('/w/b')]);
    await w.set.tidy();
    assert.deepEqual(sleepsOf(w.calls), ['sleep /w/a'], 'and is not put to sleep again');
    assert.equal(DEFAULT_TENANT_TUNING.worktreeSleepAfterMs, SLEEP_AFTER);
  });

  it('a request in flight keeps its worktree awake, and the time counts from its end', async () => {
    const w = world('/w/a');
    const used = await w.set.use('/w/a');
    await w.clock.advance(31 * 60 * 1000);
    await w.set.tidy();
    assert.deepEqual(sleepsOf(w.calls), [], 'a request is in flight');
    used.release();
    used.release();
    await w.clock.advance(SLEEP_AFTER);
    await w.set.tidy();
    assert.deepEqual(sleepsOf(w.calls), [], 'the time counts from the end of the request');
    await w.clock.advance(1);
    await w.set.tidy();
    assert.deepEqual(sleepsOf(w.calls), ['sleep /w/a']);
  });

  it('work that holds a worktree keeps it awake without waking it', async () => {
    const w = world('/w/a', '/w/b');
    await request(w.set, '/w/a');
    const first = await w.set.hold('/w/a');
    const second = await w.set.hold('/w/a');
    await w.set.hold('/w/b');
    await w.clock.advance(SLEEP_AFTER + 1);
    await w.set.tidy();
    first();
    first();
    await w.set.tidy();
    assert.deepEqual(w.calls, ['wake /w/a'], 'one hold is left, and a hold wakes nothing');
    second();
    await w.clock.advance(SLEEP_AFTER + 1);
    await w.set.tidy();
    assert.deepEqual(w.calls, ['wake /w/a', 'sleep /w/a']);
  });

  it('an answer waits at most 2,000 ms for a wake (D-05); a second request waits only the rest', async () => {
    const w = world('/w/a');
    await w.set.tidy();
    const release = w.hold('/w/a');
    const first = w.set.use('/w/a');
    const firstSeen = watch(first);
    await until(() => w.clock.pending() === 1, 'the first request waits with a deadline');
    await w.clock.advance(1500);
    const second = w.set.use('/w/a');
    const secondSeen = watch(second);
    // The tidy read the path of the one root, so only microtasks are left until the second request waits too.
    await microtasks();
    await w.clock.advance(499);
    // The deadline runs on the test's clock, and only microtasks follow it.
    await microtasks();
    assert.equal(firstSeen.done, false);
    await w.clock.advance(1);
    await until(() => firstSeen.done && secondSeen.done, 'both stop waiting at 2,000 ms');
    assert.deepEqual(answerOf(await first), { usable: true, settled: false });
    assert.deepEqual(answerOf(await second), { usable: true, settled: false });
    assert.deepEqual(w.set.status(), [{ worktree: '/w/a', state: 'waking', reason: 'requested' }], 'the wake goes on');
    assert.deepEqual(answerOf(await w.set.use('/w/a')), { usable: true, settled: false }, 'no new wait');
    await w.clock.advance(3000);
    release();
    await until(() => w.set.status()[0]?.state === 'awake', 'the wake ends');
    assert.deepEqual(await request(w.set, '/w/a'), { usable: true, settled: true });
    assert.deepEqual(w.calls, ['wake /w/a'], 'one wake');
    assert.equal(w.clock.pending(), 0);
    assert.equal(DEFAULT_TENANT_TUNING.wakeWaitMs, WAKE_WAIT);
  });

  it('a process that is still starting waits the shorter time', async () => {
    const w = world('/w/a');
    await w.set.tidy();
    w.startingWaitMs = 1500;
    w.hold('/w/a');
    const seen = watch(w.set.use('/w/a'));
    await until(() => w.clock.pending() === 1, 'the request waits with a deadline');
    await w.clock.advance(1500);
    await until(() => seen.done, 'it stops waiting at 1,500 ms');
  });

  it('a request during a sleep wakes the worktree again, after the sleep has ended', async () => {
    const w = world('/w/a');
    await request(w.set, '/w/a');
    const release = w.holdSleep('/w/a');
    await w.clock.advance(SLEEP_AFTER + 1);
    const tidied = w.set.tidy();
    await until(() => w.calls.includes('sleep /w/a'), 'the sleep begins');
    assert.deepEqual(w.calls, ['wake /w/a', 'sleep /w/a']);
    const used = w.set.use('/w/a');
    // A wake is noted as `waking` in the step that would call it, so by now a wake that did not wait is in the calls.
    await until(() => w.set.status()[0]?.state !== 'asleep', 'the request reaches the wake');
    assert.deepEqual(w.calls, ['wake /w/a', 'sleep /w/a'], 'no wake while the sleep runs');
    release();
    await tidied;
    assert.deepEqual(answerOf(await used), { usable: true, settled: true });
    assert.deepEqual(w.calls, ['wake /w/a', 'sleep /w/a', 'wake /w/a']);
    assert.deepEqual(w.set.status(), [awake('/w/a')]);
  });

  it('work that begins during a sleep goes on only when the sleep has ended', async () => {
    const w = world('/w/a');
    await request(w.set, '/w/a');
    const release = w.holdSleep('/w/a');
    await w.clock.advance(SLEEP_AFTER + 1);
    const tidied = w.set.tidy();
    await until(() => w.calls.includes('sleep /w/a'), 'the sleep begins');
    const holding = w.set.hold('/w/a');
    const seen = watch(holding);
    // A hold of a known root asks no file system: only microtasks could end it.
    await microtasks();
    assert.equal(seen.done, false);
    release();
    await tidied;
    (await holding)();
    assert.deepEqual(w.calls, ['wake /w/a', 'sleep /w/a'], 'a hold wakes nothing');
  });

  it('two tidies at once put each worktree to sleep once', async () => {
    const w = world('/w/a', '/w/b');
    await request(w.set, '/w/a');
    await request(w.set, '/w/b');
    await w.clock.advance(SLEEP_AFTER + 1);
    await Promise.all([w.set.tidy(), w.set.tidy()]);
    assert.deepEqual(sleepsOf(w.calls).sort(), ['sleep /w/a', 'sleep /w/b']);
  });

  it('a failed sleep is named, and the next worktree is still put to sleep', async () => {
    const w = world('/w/a', '/w/b');
    await request(w.set, '/w/a');
    await request(w.set, '/w/b');
    w.holdSleep('/w/a')(new Error('secret text about /w/a'));
    await w.clock.advance(SLEEP_AFTER + 1);
    await w.set.tidy();
    assert.deepEqual(w.set.status(), [{ worktree: '/w/a', state: 'asleep', reason: 'sleep_failed' }, idle('/w/b')]);
    assert.deepEqual(await request(w.set, '/w/a'), { usable: true, settled: true }, 'the next request wakes it');
  });

  it('close cancels every pending wait', async () => {
    const w = world('/w/a', '/w/b');
    await w.set.tidy();
    w.hold('/w/a');
    w.hold('/w/b');
    const waiting = [w.set.use('/w/a'), w.set.use('/w/b')];
    const seen = waiting.map(watch);
    await until(() => w.clock.pending() === 2, 'each request waits with a deadline');
    await w.set.close();
    assert.equal(w.clock.pending(), 0);
    await until(() => seen.every((each) => each.done), 'both requests are answered');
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
    assert.deepEqual(
      all.map(answerOf),
      others.map(() => USABLE),
    );
    assert.deepEqual(calls, [`wake ${root}`], 'one wake, under the spelling the store knows');
    assert.deepEqual(set.status(), [awake(root)]);
  });

  it('a store that knows a worktree by another spelling still wakes it once', async (t) => {
    const { root, link } = folder(t);
    const { set, calls } = world(link);
    assert.deepEqual(await request(set, root), USABLE);
    assert.deepEqual(calls, [`wake ${link}`]);
    assert.deepEqual(set.status(), [awake(link)]);
  });
});

describe('Working Set: the first index of a worktree (D-02)', () => {
  const builtWorld = (...known: string[]): World => {
    const w = world(...known);
    w.built = true;
    w.listed = ['/w/main', '/w/new'];
    return w;
  };
  const indexing = (worktree: string): WorktreeState => ({ worktree, state: 'waking', reason: 'first_index' });

  it('a listed worktree the store does not know is indexed at its first request when the repository was built', async () => {
    const w = builtWorld('/w/main');
    assert.deepEqual(await request(w.set, '/w/new'), USABLE);
    assert.deepEqual(w.calls, ['index /w/new']);
    assert.deepEqual(w.set.status(), [asleep('/w/main'), awake('/w/new')]);
    assert.deepEqual(await request(w.set, '/w/new'), USABLE);
    assert.deepEqual(w.calls, ['index /w/new'], 'asking twice indexes once');
  });

  it('two first requests share one index, its state is waking with first_index, and each waits no longer than a wake', async () => {
    const w = builtWorld();
    const release = w.hold('/w/new');
    const both = [w.set.use('/w/new'), w.set.use('/w/new')];
    await until(() => w.set.status()[0]?.state === 'waking', 'the first index begins');
    assert.deepEqual(w.set.status(), [indexing('/w/new')]);
    await w.clock.advance(WAKE_WAIT);
    const first = { usable: true, settled: false, first: true };
    assert.deepEqual((await Promise.all(both)).map(answerOf), [first, first]);
    release();
    await until(() => w.set.status()[0]?.state === 'awake', 'the first index ends');
    assert.deepEqual(await request(w.set, '/w/new'), USABLE);
    assert.deepEqual(w.calls, ['index /w/new'], 'one index');
  });

  it('a failed first index says wake_failed, and the next request indexes again', async () => {
    const w = builtWorld();
    const broken = w.break('/w/new');
    assert.deepEqual(await request(w.set, '/w/new'), { usable: false, reason: 'wake_failed', settled: true, first: true });
    assert.deepEqual(w.set.status(), [{ worktree: '/w/new', state: 'asleep', reason: 'wake_failed' }]);
    await w.set.tidy();
    broken.heal();
    assert.deepEqual(await request(w.set, '/w/new'), USABLE);
    assert.deepEqual(w.calls, ['index /w/new', 'index /w/new']);
  });

  it('nothing is indexed in a repository nobody built, for a folder git does not list, or by a follower', async () => {
    const unbuilt = builtWorld('/w/main');
    unbuilt.built = false;
    assert.deepEqual(await request(unbuilt.set, '/w/new'), { usable: false, reason: 'not_used_yet', settled: true });

    const foreign = builtWorld();
    assert.deepEqual(await request(foreign.set, '/w/elsewhere'), { usable: false, reason: 'not_used_yet', settled: true });
    foreign.listed = null;
    assert.deepEqual(await request(foreign.set, '/w/new'), { usable: false, reason: 'not_used_yet', settled: true });

    const follower = builtWorld();
    follower.leader = false;
    assert.deepEqual(await request(follower.set, '/w/new'), { usable: false, reason: 'follower', settled: true });

    assert.deepEqual([unbuilt.calls, foreign.calls, follower.calls], [[], [], []]);
    assert.deepEqual(foreign.set.status(), []);
  });
});

const FORGET_AFTER = 14 * DAY;

const forgetsOf = (calls: readonly string[]): string[] => calls.filter((call) => call.startsWith('forget '));
const goneState = (worktree: string, reason: 'folder_gone' | 'folder_gone_locked' = 'folder_gone'): WorktreeState => ({
  worktree,
  state: 'asleep',
  reason,
});

/** A record as an earlier process left it, `age` before the world's clock. */
const used = (w: World, root: string, age: number): void => {
  w.uses.set(root, { worktree: root, lastUsedAt: w.clock.now() - age, goneSince: null });
};

describe('Working Set: forgetting (ADR 65 section 2)', () => {
  it('a worktree git no longer lists is forgotten at once, also an awake one, but not under a request', async () => {
    const w = world('/w/a', '/w/b', '/w/c');
    await request(w.set, '/w/b');
    const busy = await w.set.use('/w/c');
    w.listed = ['/w/a'];
    await w.set.tidy();
    assert.deepEqual(w.calls, ['wake /w/b', 'wake /w/c', 'sleep /w/b', 'forget /w/b']);
    assert.deepEqual(w.known, ['/w/a', '/w/c']);
    assert.deepEqual(w.set.status(), [asleep('/w/a')]);
    busy.release();
    await w.set.tidy();
    assert.deepEqual(w.known, ['/w/a']);
  });

  it('a worktree whose folder is gone is asleep, and forgotten one millisecond after the grace period', async () => {
    const w = world('/w/a', '/w/b');
    w.gone.add('/w/b');
    const start = w.clock.now();
    await w.set.tidy();
    assert.deepEqual(w.set.status(), [asleep('/w/a'), goneState('/w/b')]);
    assert.equal(w.uses.get('/w/b')?.goneSince, start);
    await w.clock.advance(DAY);
    await w.set.tidy();
    assert.deepEqual(forgetsOf(w.calls), [], 'at the grace period to the millisecond it is kept');
    await w.clock.advance(1);
    await w.set.tidy();
    assert.deepEqual(forgetsOf(w.calls), ['forget /w/b']);
    assert.deepEqual(w.set.status(), [asleep('/w/a')]);
  });

  it('an awake worktree whose folder is gone is put to sleep and kept', async () => {
    const w = world('/w/a');
    await request(w.set, '/w/a');
    w.gone.add('/w/a');
    await w.set.tidy();
    assert.deepEqual(w.calls, ['wake /w/a', 'sleep /w/a']);
    assert.deepEqual(w.set.status(), [goneState('/w/a')]);
  });

  it('a folder that comes back clears since when it was gone', async () => {
    const w = world('/w/a');
    w.gone.add('/w/a');
    await w.set.tidy();
    await w.clock.advance(DAY);
    w.gone.delete('/w/a');
    await w.set.tidy();
    assert.equal(w.uses.get('/w/a')?.goneSince, null);
    assert.deepEqual(w.set.status(), [asleep('/w/a')]);
    w.gone.add('/w/a');
    await w.clock.advance(1);
    await w.set.tidy();
    assert.deepEqual(forgetsOf(w.calls), [], 'the grace period counts again from the start');
  });

  it('a locked worktree whose folder is gone is kept', async () => {
    const w = world('/w/a');
    w.gone.add('/w/a');
    w.locked.add('/w/a');
    await w.set.tidy();
    await w.clock.advance(30 * DAY);
    await w.set.tidy();
    assert.deepEqual(forgetsOf(w.calls), []);
    assert.deepEqual(w.set.status(), [goneState('/w/a', 'folder_gone_locked')]);
  });

  it('an unused worktree is forgotten after 14 days', async () => {
    const w = world('/w/a');
    w.built = true;
    await w.set.tidy();
    await w.clock.advance(FORGET_AFTER);
    await w.set.tidy();
    assert.deepEqual(forgetsOf(w.calls), [], 'at 14 days to the millisecond it is kept');
    await w.clock.advance(1);
    w.listed = ['/w/a'];
    await w.set.tidy();
    assert.deepEqual(forgetsOf(w.calls), ['forget /w/a']);
    assert.deepEqual(w.set.status(), []);
    assert.deepEqual(await request(w.set, '/w/a'), USABLE);
    assert.equal(w.calls.at(-1), 'index /w/a', 'asked again, it is indexed as a new worktree (D-02)');
  });

  it('the days count from the last request, also one recorded by an earlier process', async () => {
    const w = world('/w/fresh', '/w/old', '/w/unrecorded');
    used(w, '/w/fresh', FORGET_AFTER - 1);
    used(w, '/w/old', FORGET_AFTER + 1);
    await w.set.tidy();
    assert.deepEqual(forgetsOf(w.calls), ['forget /w/old']);
    assert.equal(w.uses.get('/w/unrecorded')?.lastUsedAt, w.clock.now(), 'one without a record is recorded, not forgotten');
    await request(w.set, '/w/fresh');
    await w.clock.advance(FORGET_AFTER);
    await w.set.tidy();
    await w.set.tidy();
    assert.deepEqual(forgetsOf(w.calls), ['forget /w/old']);
  });

  it('an awake worktree is never forgotten for lack of use', async () => {
    const w = world('/w/a');
    await request(w.set, '/w/a');
    await w.clock.advance(FORGET_AFTER + 1);
    await w.set.tidy();
    assert.deepEqual(w.calls, ['wake /w/a', 'sleep /w/a']);
  });

  it('nothing is forgotten when git cannot be asked', async () => {
    const w = world('/w/a', '/w/b');
    used(w, '/w/a', 30 * DAY);
    w.gone.add('/w/b');
    for (const listed of [null, []]) {
      w.listed = listed;
      await w.set.tidy();
      await w.clock.advance(30 * DAY);
      await w.set.tidy();
    }
    assert.deepEqual(w.calls, []);
    assert.equal(w.writes, 0);
    assert.deepEqual(w.set.status(), [asleep('/w/a'), asleep('/w/b')]);
  });

  it('a store without worktrees is left alone', async () => {
    const w = world();
    w.listed = ['/w/main'];
    await w.set.tidy();
    assert.deepEqual(w.calls, []);
    assert.equal(w.writes, 0);
    assert.deepEqual(w.set.status(), []);
  });

  it('a second tidy changes nothing', async () => {
    const w = world('/w/a', '/w/b', '/w/c', '/w/d');
    w.gone.add('/w/b');
    w.gone.add('/w/c');
    w.locked.add('/w/c');
    used(w, '/w/d', FORGET_AFTER + 1);
    const seen = (): unknown => ({ calls: [...w.calls], uses: [...w.uses.values()], writes: w.writes, status: w.set.status() });
    await w.set.tidy();
    const first = seen();
    await w.set.tidy();
    assert.deepEqual(seen(), first);
  });

  it('worktrees are looked at in the order of their paths, and one that cannot be forgotten does not stop the next', async () => {
    const w = world('/w/c', '/w/a', '/w/b');
    for (const root of w.known) used(w, root, FORGET_AFTER + 1);
    w.stuck.add('/w/a');
    await w.set.tidy();
    assert.deepEqual(forgetsOf(w.calls), ['forget /w/a', 'forget /w/b', 'forget /w/c']);
    assert.deepEqual(w.set.status(), [{ worktree: '/w/a', state: 'asleep', reason: 'unused_too_long' }]);
    w.stuck.delete('/w/a');
    await w.set.tidy();
    assert.deepEqual(w.set.status(), []);
  });

  it('a follower forgets nothing, and what it was asked about counts as used when it takes over', async () => {
    const w = world('/w/a', '/w/b');
    used(w, '/w/a', FORGET_AFTER + 1);
    used(w, '/w/b', FORGET_AFTER + 1);
    w.gone.add('/w/b');
    w.listed = ['/w/b'];
    w.leader = false;
    await request(w.set, '/w/a');
    await w.set.tidy();
    await w.set.close();
    assert.deepEqual(w.calls, []);
    assert.equal(w.writes, 0);

    const next = world('/w/a');
    used(next, '/w/a', FORGET_AFTER + 1);
    next.leader = false;
    await request(next.set, '/w/a');
    next.leader = true;
    await next.set.tidy();
    assert.deepEqual(next.calls, []);
  });

  it('a question costs no write: the time of use is written at most once a minute, at sleep and at close', async () => {
    const w = world('/w/a');
    await w.set.tidy();
    assert.equal(w.writes, 1, 'the first sight of it');
    await w.clock.advance(59_999);
    await request(w.set, '/w/a');
    await w.set.tidy();
    assert.equal(w.writes, 1);
    await w.clock.advance(1);
    await request(w.set, '/w/a');
    assert.equal(w.writes, 1, 'not on the way of the request');
    await w.set.tidy();
    assert.equal(w.writes, 2);
    assert.equal(w.uses.get('/w/a')?.lastUsedAt, w.clock.now());

    await w.clock.advance(1);
    await request(w.set, '/w/a');
    const asked = w.clock.now();
    await w.clock.advance(SLEEP_AFTER + 1);
    await w.set.tidy();
    assert.equal(w.uses.get('/w/a')?.lastUsedAt, asked, 'written when it falls asleep');

    await w.clock.advance(1);
    await request(w.set, '/w/a');
    await w.set.close();
    assert.equal(w.uses.get('/w/a')?.lastUsedAt, w.clock.now(), 'written at close');
  });

  it('a request for a worktree that is being forgotten waits, and then indexes it again', async () => {
    const w = world('/w/a');
    w.built = true;
    w.listed = ['/w/a'];
    used(w, '/w/a', FORGET_AFTER + 1);
    const release = w.holdForget('/w/a');
    const tidying = w.set.tidy();
    await until(() => w.calls.includes('forget /w/a'), 'the forgetting begins');
    const asked = w.set.use('/w/a');
    const seen = watch(asked);
    // The tidy read the path of the one root, so only microtasks could answer the request.
    await microtasks();
    assert.equal(seen.done, false);
    release();
    await tidying;
    assert.deepEqual(answerOf(await asked), USABLE);
    assert.deepEqual(w.calls, ['sleep /w/a', 'forget /w/a', 'index /w/a']);
  });

  it('a worktree forgotten while a request resolves its name is indexed anew', async (t) => {
    const w = world('/w/a');
    w.built = true;
    w.listed = ['/w/a'];
    used(w, '/w/a', FORGET_AFTER + 1);
    const name = holdName(t, '/w/a');
    const asked = w.set.use('/w/a');
    await until(() => name.begun(), 'the request resolves the name');
    await w.set.tidy();
    name.end();
    assert.deepEqual(answerOf(await asked), USABLE);
    assert.deepEqual(w.calls, ['sleep /w/a', 'forget /w/a', 'index /w/a']);
    assert.deepEqual(w.set.status(), [awake('/w/a')]);
  });

  it('a request that reads the store before a newer look does not drop what that look found', async (t) => {
    const w = world('/w/a');
    w.listed = ['/w/a', '/w/b'];
    const name = holdName(t, '/w/a');
    const asked = w.set.use('/w/a');
    await until(() => name.begun(), 'the request resolves the name');
    w.known = ['/w/a', '/w/b'];
    await w.set.tidy();
    name.end();
    (await asked).release();
    assert.deepEqual(w.set.status(), [awake('/w/a'), asleep('/w/b')]);
  });

  it('a lease lost while a request resolves a name starts no work', async (t) => {
    const w = world('/w/a');
    w.built = true;
    w.listed = ['/w/a', '/w/new'];
    await w.set.tidy();
    const name = holdName(t, '/w/new');
    const asked = w.set.use('/w/new');
    await until(() => name.begun(), 'the request resolves the name');
    w.leader = false;
    await w.set.tidy();
    name.end();
    assert.deepEqual(answerOf(await asked), { usable: false, reason: 'follower', settled: true });
    assert.deepEqual(w.calls, []);
    assert.deepEqual(w.set.status(), [{ worktree: '/w/a', state: 'asleep', reason: 'follower' }], 'the new one is not noted');
  });

  for (const [name, stop] of [
    ['the set is closed', (w: World) => w.set.close()],
    // A request for another worktree: one for `/w/a` would count as a use of it.
    ['the lease is lost', (w: World) => ((w.leader = false), request(w.set, '/w/b'))],
  ] as const) {
    it(`nothing is forgotten when ${name} while the look asks for a folder`, async () => {
      const w = world('/w/a', '/w/b');
      used(w, '/w/a', FORGET_AFTER + 1);
      const release = w.holdLook('/w/a');
      const tidying = w.set.tidy();
      await until(() => w.looked.includes('/w/a'), 'the look asks for the folder');
      const stopped = stop(w);
      // Neither a close nor a follower's request waits for the folder to be asked for before it has its effect.
      await microtasks();
      release();
      await Promise.all([stopped, tidying]);
      assert.deepEqual(forgetsOf(w.calls), []);
    });
  }

  it('on the real disk, a folder that was removed is gone, and one known under a link is still listed', async (t) => {
    const tmp = makeTempDir();
    t.after(() => tmp.cleanup());
    const root = path.join(realPath(tmp.path), 'tree');
    const link = path.join(realPath(tmp.path), 'link');
    fs.mkdirSync(root);
    fs.symlinkSync(root, link, 'junction');
    const w = diskWorld(link);
    w.listed = [root];
    await w.set.tidy();
    assert.deepEqual(w.set.status(), [asleep(link)]);
    fs.rmSync(root, { recursive: true });
    w.listed = [link];
    await w.set.tidy();
    assert.deepEqual(w.set.status(), [goneState(link)]);
  });
});
