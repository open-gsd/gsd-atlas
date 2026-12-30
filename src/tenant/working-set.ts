/**
 * The Working Set (ADR 65 section 1): how much effort each worktree of one repository gets, and the only place that
 * starts work for one. A worktree the store knows is asleep until a request names it, and falls asleep again when no
 * request has named it for a while. It starts nothing by itself: the Tenant passes the functions that wake and put to
 * sleep, and what the store and git know, and calls `tidy` when unused worktrees are to be put to sleep.
 *
 * In a repository that somebody built, a worktree that git lists and the store does not know is indexed by the first
 * request that names it (D-02). It is kept under the path git reports.
 *
 * A request waits a bounded time for a wake. The wake goes on after that, and the answer says that it was not waited for.
 *
 * One folder has one name. A worktree may be named through a link, in another letter case or with an accented letter in
 * two parts; all of them are compared by the real path the file system gives, and the root is kept as the store spells it.
 */
import fs from 'node:fs';

import type { Clock } from '../facts/index.ts';
import type { WorktreeInfo } from '../source-tree/index.ts';
import type { TenantTuning } from './types.ts';

/** Why a worktree is in its state. A closed list of words: no file name and no error text ever goes into a reason. */
export const WORKTREE_REASONS = ['not_used_yet', 'requested', 'first_index', 'idle', 'wake_failed', 'sleep_failed', 'follower'] as const;
export type WorktreeReason = (typeof WORKTREE_REASONS)[number];

export interface WorktreeState {
  /** The root, spelled as the store knows it. */
  readonly worktree: string;
  readonly state: 'asleep' | 'waking' | 'awake';
  readonly reason: WorktreeReason;
}

/** Whether a worktree can be answered from, or why it cannot. */
type Outcome = { readonly usable: true } | { readonly usable: false; readonly reason: WorktreeReason };

/** What `use` settles with. */
export type Usable = Outcome & {
  /** False when the wait ran out: the wake goes on, and an answer given now may lag the working tree. */
  readonly settled: boolean;
  /** Set when the worktree has had no whole index yet: its first one still runs (`usable`) or has failed. */
  readonly first?: true;
  /** The request is done. The time to sleep counts from here. Safe to call twice. */
  release(): void;
};

export interface WorkingSetDeps {
  readonly clock: Clock;
  /** How long a worktree stays awake without a request, and the longest one request waits for a wake. */
  readonly limits: Pick<TenantTuning, 'worktreeSleepAfterMs' | 'wakeWaitMs'>;
  /** A shorter wait while the process itself is still starting; undefined once it has started. */
  startingWaitMs?(): number | undefined;
  /** Start work for the root: watch it and Reconcile it. */
  wake(root: string): Promise<void>;
  /** Index a root the store does not know, then watch it. */
  index(root: string): Promise<void>;
  /** Whether somebody built this repository: only then is a worktree the store does not know indexed. */
  built(): Promise<boolean>;
  /** End the work for the root. */
  sleep(root: string): Promise<void>;
  /** The worktree roots the store knows. */
  known(): Promise<readonly string[]>;
  /** What git lists and may be watched, or null when git cannot be asked. */
  listed(): Promise<readonly WorktreeInfo[] | null>;
  /** Whether this process may start work: false for a follower, which does not hold the writer lease. */
  leader(): Promise<boolean>;
}

export interface WorkingSet {
  /**
   * Somebody works in this worktree. Settles when it can be answered from, says why it cannot, or gives up waiting. The
   * worktree stays awake until the result is released.
   */
  use(root: string): Promise<Usable>;
  /**
   * Keep the worktree from falling asleep while work runs there, without waking it. A sleep that already runs ends first.
   * Call the result to end.
   */
  hold(root: string): Promise<() => void>;
  /** Compare with what the store and git know, then put unused worktrees to sleep. Safe to call at any time. */
  tidy(): Promise<void>;
  /** Each known worktree, its state and the reason for it, ordered by root in code units. */
  status(): readonly WorktreeState[];
  /** End every pending wait at once, and settle when no sleep runs any more. Nothing falls asleep after this. */
  close(): Promise<void>;
}

/** One wake, and the one deadline that all requests waiting for it share. */
interface Waking {
  readonly work: Promise<Outcome>;
  /** Settles when the deadline has passed. */
  readonly late: Promise<void>;
  /** End the wait now. */
  pass(): void;
}

const USABLE: Outcome = { usable: true };
const unusable = (reason: WorktreeReason): Outcome => ({ usable: false, reason });
const ignore = (): void => {};
const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The path as the file system spells it, or `root` itself when there is no such folder. */
const realOf = (root: string): Promise<string> => fs.promises.realpath(root).catch(() => root);

export function createWorkingSet(deps: WorkingSetDeps): WorkingSet {
  const { worktreeSleepAfterMs: sleepAfterMs, wakeWaitMs } = deps.limits;
  /** The real path of each root the store knows, by the store's spelling. */
  const roots = new Map<string, string>();
  /** The known roots that git did not list when it was last asked. */
  const unlisted = new Set<string>();
  /** The real path of each root that a request named for its first index, until one succeeded. Also in `roots`. */
  const firsts = new Map<string, string>();
  /** A root without an entry is asleep and was not used yet. */
  const states = new Map<string, Omit<WorktreeState, 'worktree'>>();
  /** The wake in progress of each root, by the store's spelling. */
  const wakes = new Map<string, Waking>();
  /** The sleep in progress of each root, by the store's spelling. It never rejects. */
  const sleeps = new Map<string, Promise<void>>();
  /** Every wake that has not ended, also one that a lost lease dropped from `wakes`: what `close` ends the wait of. */
  const waiting = new Set<Waking>();
  /** How many requests and other pieces of work are in flight, by real path. */
  const inFlight = new Map<string, number>();
  /** When the last of them began or ended, by real path. */
  const lastUsedAt = new Map<string, number>();
  let closed = false;
  let following = false;
  /** How often the lease was lost: a wake that ends after a loss records nothing. */
  let losses = 0;

  async function lookAtLease(): Promise<void> {
    const follows = !(await deps.leader());
    if (follows && !following) {
      // All work ended with the lease.
      losses += 1;
      states.clear();
      wakes.clear();
      firsts.clear();
    }
    following = follows;
  }

  async function askGit(): Promise<void> {
    const listed = await deps.listed();
    if (listed === null) return;
    const there = new Set(listed.map((each) => each.path));
    unlisted.clear();
    for (const root of roots.keys()) if (!there.has(root)) unlisted.add(root);
    // One that went away before its first index is forgotten.
    for (const root of [...firsts.keys()]) if (!there.has(root) && !wakes.has(root)) firsts.delete(root);
  }

  /** Read what the store knows. Git is asked when that changed, or when `always` is set. */
  async function refresh(always: boolean): Promise<void> {
    const known = new Set(await deps.known());
    for (const root of firsts.keys()) known.add(root);
    const same = known.size === roots.size && [...known].every((root) => roots.has(root));
    if (!same) {
      const reals = await Promise.all([...known].map(async (root) => [root, roots.get(root) ?? (await realOf(root))] as const));
      roots.clear();
      for (const [root, real] of reals) roots.set(root, real);
      // One that was named for its first index while the paths were read stays.
      for (const [root, real] of firsts) roots.set(root, real);
      for (const root of [...states.keys()]) if (!roots.has(root)) states.delete(root);
      for (const root of [...unlisted]) if (!roots.has(root)) unlisted.delete(root);
    }
    if (!same || always) await askGit();
  }

  /** The known root that names the same folder as `asked`. */
  async function rootOf(asked: string): Promise<string | undefined> {
    if (roots.has(asked)) return asked;
    const real = await realOf(asked);
    return [...roots.keys()].sort(compareCodeUnits).find((root) => roots.get(root) === real);
  }

  /**
   * The root git lists for the folder `asked`, noted for its first index, or undefined: nobody built the repository, or
   * git does not list the folder among the worktrees that may be watched, or git cannot be asked.
   */
  async function newRootOf(asked: string): Promise<string | undefined> {
    if (!(await deps.built())) return undefined;
    const listed = await deps.listed();
    if (listed === null) return undefined;
    const real = await realOf(asked);
    const paths = listed.map((each) => each.path).sort(compareCodeUnits);
    const root = paths[(await Promise.all(paths.map(realOf))).indexOf(real)];
    // Another request may have noted it while this one asked. Nothing is awaited from here on.
    if (root !== undefined && !roots.has(root)) {
      roots.set(root, real);
      firsts.set(root, real);
    }
    return root;
  }

  /** One piece of work in the folder `key` begins; the result ends it. */
  function begin(key: string): () => void {
    inFlight.set(key, (inFlight.get(key) ?? 0) + 1);
    lastUsedAt.set(key, deps.clock.now());
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      const left = (inFlight.get(key) ?? 1) - 1;
      if (left > 0) inFlight.set(key, left);
      else inFlight.delete(key);
      lastUsedAt.set(key, deps.clock.now());
    };
  }

  async function wake(root: string): Promise<Outcome> {
    const before = losses;
    const first = firsts.has(root);
    states.set(root, { state: 'waking', reason: first ? 'first_index' : 'requested' });
    try {
      // A sleep that runs ends first, so that nobody is answered by a half-stopped Indexer.
      const falling = sleeps.get(root);
      if (falling !== undefined) await falling;
      if (before !== losses) return unusable('follower');
      await (first ? deps.index(root) : deps.wake(root));
    } catch {
      // The error's text may quote the repository: only the fixed word is kept.
      if (before !== losses) return unusable('follower');
      states.set(root, { state: 'asleep', reason: 'wake_failed' });
      return unusable('wake_failed');
    }
    if (before !== losses) return unusable('follower');
    firsts.delete(root);
    states.set(root, { state: 'awake', reason: 'requested' });
    return USABLE;
  }

  function startWaking(root: string): Waking {
    let resolve = ignore;
    const late = new Promise<void>((done) => {
      resolve = done;
    });
    let cancel: (() => void) | undefined;
    const disarm = (): void => {
      cancel?.();
      cancel = undefined;
    };
    const pass = (): void => {
      disarm();
      resolve();
    };
    if (closed) resolve();
    else cancel = deps.clock.after(Math.min(wakeWaitMs, deps.startingWaitMs?.() ?? wakeWaitMs), pass);
    const waking: Waking = {
      late,
      pass,
      work: wake(root).finally(() => {
        disarm();
        waiting.delete(waking);
        if (wakes.get(root) === waking) wakes.delete(root);
      }),
    };
    waiting.add(waking);
    wakes.set(root, waking);
    return waking;
  }

  async function use(asked: string): Promise<Usable> {
    await lookAtLease();
    await refresh(false);
    if (following) return { ...unusable('follower'), settled: true, release: ignore };
    const root = (await rootOf(asked)) ?? (await newRootOf(asked));
    if (root === undefined) return { ...unusable('not_used_yet'), settled: true, release: ignore };
    // Counted before anything else is waited for, so that it cannot fall asleep under this request.
    const release = begin(roots.get(root) ?? root);
    try {
      if (unlisted.has(root)) await askGit();
      if (states.get(root)?.state === 'awake') return { ...USABLE, settled: true, release };
      const waking = wakes.get(root) ?? startWaking(root);
      const outcome = await Promise.race([waking.work, waking.late.then(() => undefined)]);
      const first = firsts.has(root) ? ({ first: true } as const) : {};
      return outcome === undefined ? { ...USABLE, ...first, settled: false, release } : { ...outcome, ...first, settled: true, release };
    } catch (error) {
      release();
      throw error;
    }
  }

  function fallAsleep(root: string): Promise<void> {
    const fallen = { state: 'asleep', reason: 'idle' } as const;
    states.set(root, fallen);
    const work: Promise<void> = (async () => deps.sleep(root))()
      .catch(() => {
        // The fixed word only, as for a wake. A request that has arrived since says `waking`, which stays.
        if (states.get(root) === fallen) states.set(root, { state: 'asleep', reason: 'sleep_failed' });
      })
      .finally(() => {
        if (sleeps.get(root) === work) sleeps.delete(root);
      });
    sleeps.set(root, work);
    return work;
  }

  /** Put each awake worktree to sleep that nothing runs in and no request has named for longer than the limit. */
  async function sweep(): Promise<void> {
    for (const root of [...roots.keys()].sort(compareCodeUnits)) {
      if (closed || following) return;
      if (states.get(root)?.state !== 'awake') continue;
      const key = roots.get(root) ?? root;
      if (inFlight.has(key) || deps.clock.now() - (lastUsedAt.get(key) ?? 0) <= sleepAfterMs) continue;
      await fallAsleep(root);
    }
  }

  return {
    use,

    async hold(asked) {
      const key = roots.get(asked) ?? (await realOf(asked));
      const release = begin(key);
      await Promise.all([...sleeps].flatMap(([root, falling]) => (roots.get(root) === key ? [falling] : [])));
      return release;
    },

    async tidy() {
      await lookAtLease();
      await refresh(true);
      await sweep();
    },

    status() {
      return [...roots.keys()]
        .filter((root) => !unlisted.has(root))
        .sort(compareCodeUnits)
        .map((worktree) =>
          following
            ? { worktree, state: 'asleep', reason: 'follower' }
            : { worktree, ...(states.get(worktree) ?? { state: 'asleep', reason: 'not_used_yet' }) },
        );
    },

    async close() {
      closed = true;
      for (const each of waiting) each.pass();
      await Promise.all(sleeps.values());
    },
  };
}
