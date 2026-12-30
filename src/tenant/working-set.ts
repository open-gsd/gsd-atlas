/**
 * The Working Set (ADR 65 section 1): how much effort each worktree of one repository gets, and the only place that
 * starts work for one. A worktree the store knows is asleep until a request names it. It starts nothing by itself: the
 * Tenant passes the functions that wake and put to sleep, and what the store and git know.
 *
 * One folder has one name. A worktree may be named through a link, in another letter case or with an accented letter in
 * two parts; all of them are compared by the real path the file system gives, and the root is kept as the store spells it.
 */
import fs from 'node:fs';

import type { Clock } from '../facts/index.ts';
import type { WorktreeInfo } from '../source-tree/index.ts';

/** Why a worktree is in its state. A closed list of words: no file name and no error text ever goes into a reason. */
export const WORKTREE_REASONS = ['not_used_yet', 'requested', 'wake_failed', 'follower'] as const;
export type WorktreeReason = (typeof WORKTREE_REASONS)[number];

export interface WorktreeState {
  /** The root, spelled as the store knows it. */
  readonly worktree: string;
  readonly state: 'asleep' | 'waking' | 'awake';
  readonly reason: WorktreeReason;
}

/** What `use` settles with. */
export type Usable = { readonly usable: true } | { readonly usable: false; readonly reason: WorktreeReason };

export interface WorkingSetDeps {
  readonly clock: Clock;
  /** Start work for the root: watch it and Reconcile it. */
  wake(root: string): Promise<void>;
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
  /** Somebody works in this worktree. Settles when it can be answered from, or says why it cannot. */
  use(root: string): Promise<Usable>;
  /** Compare with what the store and git know. Safe to call at any time. */
  tidy(): Promise<void>;
  /** Each known worktree, its state and the reason for it, ordered by root in code units. */
  status(): readonly WorktreeState[];
}

const USABLE: Usable = { usable: true };
const unusable = (reason: WorktreeReason): Usable => ({ usable: false, reason });
const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The path as the file system spells it, or `root` itself when there is no such folder. */
const realOf = (root: string): Promise<string> => fs.promises.realpath(root).catch(() => root);

export function createWorkingSet(deps: WorkingSetDeps): WorkingSet {
  /** The real path of each root the store knows, by the store's spelling. */
  const roots = new Map<string, string>();
  /** The known roots that git did not list when it was last asked. */
  const unlisted = new Set<string>();
  /** A root without an entry is asleep and was not used yet. */
  const states = new Map<string, Omit<WorktreeState, 'worktree'>>();
  /** The wake in progress of each root, by the store's spelling. */
  const wakes = new Map<string, Promise<Usable>>();
  /** The `use` in progress of each spelling that was asked. */
  const uses = new Map<string, Promise<Usable>>();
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
      uses.clear();
    }
    following = follows;
  }

  async function askGit(): Promise<void> {
    const listed = await deps.listed();
    if (listed === null) return;
    const there = new Set(listed.map((each) => each.path));
    unlisted.clear();
    for (const root of roots.keys()) if (!there.has(root)) unlisted.add(root);
  }

  /** Read what the store knows. Git is asked when that changed, or when `always` is set. */
  async function refresh(always: boolean): Promise<void> {
    const known = await deps.known();
    const same = known.length === roots.size && known.every((root) => roots.has(root));
    if (!same) {
      const reals = await Promise.all(known.map(async (root) => [root, roots.get(root) ?? (await realOf(root))] as const));
      roots.clear();
      for (const [root, real] of reals) roots.set(root, real);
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

  async function wake(root: string): Promise<Usable> {
    const before = losses;
    states.set(root, { state: 'waking', reason: 'requested' });
    try {
      await deps.wake(root);
    } catch {
      // The error's text may quote the repository: only the fixed word is kept.
      if (before !== losses) return unusable('follower');
      states.set(root, { state: 'asleep', reason: 'wake_failed' });
      return unusable('wake_failed');
    }
    if (before !== losses) return unusable('follower');
    states.set(root, { state: 'awake', reason: 'requested' });
    return USABLE;
  }

  async function ask(asked: string): Promise<Usable> {
    await lookAtLease();
    await refresh(false);
    if (following) return unusable('follower');
    const root = await rootOf(asked);
    if (root === undefined) return unusable('not_used_yet');
    if (unlisted.has(root)) await askGit();
    if (states.get(root)?.state === 'awake') return USABLE;
    const running = wakes.get(root);
    if (running !== undefined) return running;
    const work: Promise<Usable> = wake(root).finally(() => {
      if (wakes.get(root) === work) wakes.delete(root);
    });
    wakes.set(root, work);
    return work;
  }

  return {
    use(asked) {
      const running = uses.get(asked);
      if (running !== undefined) return running;
      const work: Promise<Usable> = ask(asked).finally(() => {
        if (uses.get(asked) === work) uses.delete(asked);
      });
      uses.set(asked, work);
      return work;
    },

    async tidy() {
      await lookAtLease();
      await refresh(true);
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
  };
}
