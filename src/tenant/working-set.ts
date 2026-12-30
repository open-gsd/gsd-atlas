/**
 * The Working Set (ADR 65 sections 1 and 2): how much effort each worktree of one repository gets, the only place that
 * starts work for one, and the only place that forgets one. A worktree the store knows is asleep until a request names
 * it, and falls asleep again when no request has named it for a while. It starts nothing by itself: the Tenant passes the
 * functions that wake, put to sleep and forget, and what the store and git know, and calls `tidy`.
 *
 * `tidy` compares what the store knows with what git lists and what is on disk, so that nothing depends on an event:
 * - git no longer lists a worktree: it is forgotten at once;
 * - git lists it and its folder is gone: it is asleep, and forgotten when the grace period has passed, but never while
 *   git calls it locked;
 * - its folder is there and no request named it for a long time: it is forgotten, and the next request indexes it again;
 * - git cannot be asked, or lists no worktree at all: nothing changes.
 * Forgetting removes only what Atlas keeps. No worktree is deleted, pruned or unlocked, and nothing is written in one.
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
import type { WorktreeUse, WorktreeUseEntry } from '../fact-store/index.ts';
import type { WorktreeInfo } from '../source-tree/index.ts';
import type { TenantTuning } from './types.ts';

/** Why a worktree is in its state. A closed list of words: no file name and no error text ever goes into a reason. */
export const WORKTREE_REASONS = [
  'not_used_yet',
  'requested',
  'first_index',
  'idle',
  'wake_failed',
  'sleep_failed',
  'follower',
  'folder_gone',
  'folder_gone_locked',
  'unused_too_long',
  'git_unreadable',
] as const;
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

/** One worktree as git lists it. */
export interface ListedWorktree extends WorktreeInfo {
  /** False for one that git lists and that may not be watched or indexed (T-02-56). Absent: it may. */
  readonly watchable?: boolean;
}

/** What is known about one worktree of the store at the moment it is judged. */
export interface WorktreeFacts {
  /** Undefined: git does not list it. */
  readonly listed: { readonly locked: boolean } | undefined;
  readonly folderGone: boolean;
  /** Since when its folder was seen to be gone, or null. */
  readonly goneSince: number | null;
  readonly lastUsedAt: number;
  readonly awake: boolean;
  /** A wake, a request or other work is in flight there. */
  readonly busy: boolean;
}

export type Verdict =
  | { readonly verdict: 'keep' }
  | { readonly verdict: 'sleep'; readonly reason: 'folder_gone' | 'folder_gone_locked'; readonly goneSince: number }
  | { readonly verdict: 'forget'; readonly reason: 'unlisted' | 'folder_gone' | 'unused_too_long' };

/** The table of ADR 65 section 2. Both periods are kept to the millisecond: what is exactly that old stays. */
export function verdictFor(
  entry: WorktreeFacts,
  now: number,
  limits: { readonly goneGraceMs: number; readonly forgetAfterMs: number },
): Verdict {
  if (entry.listed === undefined) return entry.busy ? { verdict: 'keep' } : { verdict: 'forget', reason: 'unlisted' };
  if (entry.folderGone) {
    const goneSince = entry.goneSince ?? now;
    if (entry.listed.locked) return { verdict: 'sleep', reason: 'folder_gone_locked', goneSince };
    if (!entry.busy && now - goneSince > limits.goneGraceMs) return { verdict: 'forget', reason: 'folder_gone' };
    return { verdict: 'sleep', reason: 'folder_gone', goneSince };
  }
  if (!entry.busy && !entry.awake && now - entry.lastUsedAt > limits.forgetAfterMs) return { verdict: 'forget', reason: 'unused_too_long' };
  return { verdict: 'keep' };
}

export interface WorkingSetDeps {
  readonly clock: Clock;
  /**
   * How long a worktree stays awake without a request, the longest one request waits for a wake, and how long one is kept
   * without a request before it is forgotten.
   */
  readonly limits: Pick<TenantTuning, 'worktreeSleepAfterMs' | 'wakeWaitMs' | 'worktreeForgetAfterMs'>;
  /** How long one whose folder is gone is kept: the user's `gc.graceMs` (`lifecycle.grace` in ADR 65). */
  readonly goneGraceMs: number;
  /** Whether there is no folder at `root`. Absent: the disk is asked. */
  folderGone?(root: string): Promise<boolean>;
  /** What the store recorded about the use of each worktree, and the write of it. */
  worktreeUse(): Promise<readonly WorktreeUse[]>;
  recordUse(entries: readonly WorktreeUseEntry[]): Promise<void>;
  /** Remove everything the store keeps for one worktree. */
  forget(root: string): Promise<void>;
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
  /** Every worktree git lists, or null when git cannot be asked. */
  listed(): Promise<readonly ListedWorktree[] | null>;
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
  /**
   * Compare with what the store, git and the disk know, forget what is to be forgotten, then put unused worktrees to
   * sleep. Safe to call at any time: looks run one at a time, and calls made while one waits share it.
   */
  tidy(): Promise<void>;
  /** Each known worktree, its state and the reason for it, ordered by root in code units. */
  status(): readonly WorktreeState[];
  /**
   * End every pending wait at once, and settle when no sleep runs any more and the times of use are written. Nothing
   * falls asleep and nothing is forgotten after this.
   */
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

/** Only an answer that says there is no folder counts: a disk that cannot be read says nothing. */
async function noFolder(root: string): Promise<boolean> {
  try {
    return !(await fs.promises.stat(root)).isDirectory();
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    return code === 'ENOENT' || code === 'ENOTDIR';
  }
}

/** A later use is written to the store by the next look when it is this much newer than the written one. */
const RECORD_AFTER_MS = 60_000;

/** What git said about the roots that were known when it was asked. */
interface Look {
  readonly checked: readonly string[];
  readonly found: ReadonlyMap<string, ListedWorktree>;
}

export function createWorkingSet(deps: WorkingSetDeps): WorkingSet {
  const { worktreeSleepAfterMs: sleepAfterMs, wakeWaitMs } = deps.limits;
  const limits = { goneGraceMs: deps.goneGraceMs, forgetAfterMs: deps.limits.worktreeForgetAfterMs };
  const folderGone = (root: string): Promise<boolean> => (deps.folderGone ?? noFolder)(root);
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
  /** The sleep or the forgetting in progress of each root, by the store's spelling. It never rejects. */
  const sleeps = new Map<string, Promise<void>>();
  /** The forgetting in progress of each root: what a request for it waits for. It never rejects. */
  const forgetting = new Map<string, Promise<void>>();
  /** The look that runs or ran last, and the one that waits for its turn. */
  let tail: Promise<void> = Promise.resolve();
  let next: Promise<void> | undefined;
  /** Every wake that has not ended, also one that a lost lease dropped from `wakes`: what `close` ends the wait of. */
  const waiting = new Set<Waking>();
  /** How many requests and other pieces of work are in flight, by real path. */
  const inFlight = new Map<string, number>();
  /** When the last of them began or ended, by real path. */
  const lastUsedAt = new Map<string, number>();
  /** The time of use the store holds for each root, as far as this process read or wrote it. */
  const written = new Map<string, number>();
  let closed = false;
  let following = false;
  /** How often the lease was lost: a wake that ends after a loss records nothing. */
  let losses = 0;
  /** How often the roots were replaced or lost one: a read of the store that began before such a change is stale. */
  let changes = 0;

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

  /** Ask git about the known roots. Null when it cannot be asked: then nothing is changed. */
  async function askGit(): Promise<Look | null> {
    // Taken first: a root noted while git is asked is not judged by a list that may not have it.
    const checked = [...roots];
    const listed = await deps.listed();
    // Git lists at least the main worktree, so a list without one was not read.
    if (listed === null || listed.length === 0) return null;
    const byPath = new Map(listed.map((each) => [each.path, each]));
    let byReal: Map<string, ListedWorktree> | undefined;
    const found = new Map<string, ListedWorktree>();
    for (const [root, real] of checked) {
      let entry = byPath.get(root);
      if (entry === undefined) {
        // The store may spell it another way than git does.
        byReal ??= new Map(await Promise.all(listed.map(async (each) => [await realOf(each.path), each] as const)));
        entry = byReal.get(real);
      }
      if (entry !== undefined) found.set(root, entry);
    }
    unlisted.clear();
    for (const [root] of checked) if (!found.has(root)) unlisted.add(root);
    // One that went away before its first index is forgotten.
    for (const root of [...firsts.keys()]) if (unlisted.has(root) && !wakes.has(root)) firsts.delete(root);
    return { checked: checked.map(([root]) => root), found };
  }

  /** Read what the store knows. Git is asked when that changed, or when `always` is set. */
  async function refresh(always: boolean): Promise<Look | null> {
    for (;;) {
      const before = changes;
      const known = await deps.known();
      const reals = new Map(await Promise.all(known.map(async (root) => [root, roots.get(root) ?? (await realOf(root))] as const)));
      // A forgetting or a newer read has landed meanwhile: what was read may name a worktree that is gone, or lack one.
      if (before !== changes) continue;
      // Nothing is awaited from here to the change. Those that await their first index are taken as they are now.
      for (const [root, real] of firsts) reals.set(root, real);
      const same = reals.size === roots.size && [...reals.keys()].every((root) => roots.has(root));
      if (!same) {
        changes += 1;
        roots.clear();
        for (const [root, real] of reals) roots.set(root, real);
        for (const root of [...states.keys()]) if (!roots.has(root)) states.delete(root);
        for (const root of [...unlisted]) if (!roots.has(root)) unlisted.delete(root);
      }
      return !same || always ? askGit() : null;
    }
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
    const paths = listed
      .filter((each) => each.watchable !== false)
      .map((each) => each.path)
      .sort(compareCodeUnits);
    const root = paths[(await Promise.all(paths.map(realOf))).indexOf(real)];
    // Another request may have noted it while this one asked. Nothing is awaited from here on. A lease lost meanwhile
    // notes nothing: a follower indexes nothing.
    if (root !== undefined && !following && !roots.has(root)) {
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
    if (following) {
      // Noted and not written: should this process take over, what it was asked about counts as used.
      const known = await rootOf(asked);
      if (known !== undefined) lastUsedAt.set(roots.get(known) ?? known, deps.clock.now());
      return { ...unusable('follower'), settled: true, release: ignore };
    }
    const root = (await rootOf(asked)) ?? (await newRootOf(asked));
    if (root === undefined) return { ...unusable('not_used_yet'), settled: true, release: ignore };
    const going = forgetting.get(root);
    if (going !== undefined) {
      // Once it is forgotten it is a worktree the store does not know, and it is asked about as one.
      await going;
      return use(asked);
    }
    // Counted before anything else is waited for, so that it cannot fall asleep under this request.
    const release = begin(roots.get(root) ?? root);
    try {
      if (unlisted.has(root)) await askGit();
      // The lease may have been lost since it was looked at: then this is asked again, and answered as a follower.
      if (following) {
        release();
        return use(asked);
      }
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

  /** Write what is to be written. A record that cannot be written now is written by a later look. */
  async function record(entries: readonly WorktreeUseEntry[]): Promise<void> {
    if (entries.length === 0) return;
    try {
      await deps.recordUse(entries);
    } catch {
      return;
    }
    for (const { worktree, at } of entries) written.set(worktree, Math.max(at, written.get(worktree) ?? at));
  }

  /** Whether the store does not hold this time of use yet: what has nothing new is not written at sleep or at close. */
  const unwritten = (root: string, at: number): boolean => at > (written.get(root) ?? Number.NEGATIVE_INFINITY);

  /** Remove what Atlas keeps for `root`. Its work ends first; a wake, a hold and a request wait for the end. */
  function forget(root: string, reason: 'unlisted' | 'folder_gone' | 'unused_too_long'): Promise<void> {
    states.set(root, { state: 'asleep', reason: reason === 'unlisted' ? 'idle' : reason });
    const falling = sleeps.get(root);
    const work = (async () => {
      await falling;
      await deps.sleep(root);
      await deps.forget(root);
      lastUsedAt.delete(roots.get(root) ?? root);
      written.delete(root);
      roots.delete(root);
      changes += 1;
      states.delete(root);
      unlisted.delete(root);
      firsts.delete(root);
    })();
    const settled: Promise<void> = work.catch(ignore).finally(() => {
      forgetting.delete(root);
      if (sleeps.get(root) === settled) sleeps.delete(root);
    });
    forgetting.set(root, settled);
    sleeps.set(root, settled);
    return work;
  }

  /** A worktree whose folder is gone: its work ends, and it stays known, asleep, with the reason. */
  async function keepAsleep(root: string, key: string, reason: 'folder_gone' | 'folder_gone_locked'): Promise<void> {
    if (inFlight.has(key) || wakes.has(root)) return;
    if (states.get(root)?.state === 'awake') await fallAsleep(root);
    const now = states.get(root);
    // A request may have come meanwhile, and a sleep that failed says so.
    if (now !== undefined && (now.state !== 'asleep' || now.reason === 'sleep_failed')) return;
    states.set(root, { state: 'asleep', reason });
  }

  /** Judge each worktree of one look, in the order of the paths (ADR 65 section 2). */
  async function compare({ checked, found }: Look): Promise<void> {
    const recorded = new Map((await deps.worktreeUse()).map((each) => [each.worktree, each]));
    const entries: WorktreeUseEntry[] = [];
    for (const root of [...checked].sort(compareCodeUnits)) {
      const listed = found.get(root);
      const gone = listed !== undefined && (listed.prunable || (await folderGone(root)));
      // Asked after the wait: a set that was closed or lost the lease meanwhile forgets nothing.
      if (closed || following) break;
      // Nothing is awaited from here to the start of a forgetting, so that no request can come in between.
      const key = roots.get(root);
      if (key === undefined || firsts.has(root) || forgetting.has(root)) continue;
      const before = recorded.get(root);
      if (before !== undefined) written.set(root, before.lastUsedAt);
      const now = deps.clock.now();
      // One that nobody recorded yet counts from now.
      const used = before === undefined ? (lastUsedAt.get(key) ?? now) : Math.max(before.lastUsedAt, lastUsedAt.get(key) ?? before.lastUsedAt);
      const judged = verdictFor(
        {
          listed,
          folderGone: gone,
          goneSince: before?.goneSince ?? null,
          lastUsedAt: used,
          awake: states.get(root)?.state === 'awake',
          busy: inFlight.has(key) || wakes.has(root),
        },
        now,
        limits,
      );
      if (judged.verdict === 'forget') {
        // The others still get their turn; this one is tried again by the next look.
        await forget(root, judged.reason).catch(ignore);
        continue;
      }
      if (listed === undefined) continue;
      const goneSince = judged.verdict === 'sleep' ? judged.goneSince : null;
      if (before === undefined || before.goneSince !== goneSince || used - before.lastUsedAt >= RECORD_AFTER_MS) {
        entries.push({ worktree: root, at: used, goneSince });
      }
      const reason = states.get(root)?.reason;
      if (judged.verdict === 'sleep') await keepAsleep(root, key, judged.reason);
      else if (reason === 'folder_gone' || reason === 'folder_gone_locked') states.delete(root);
    }
    await record(entries);
  }

  /** Put each awake worktree to sleep that nothing runs in and no request has named for longer than the limit. */
  async function sweep(): Promise<void> {
    for (const root of [...roots.keys()].sort(compareCodeUnits)) {
      if (closed || following) return;
      if (states.get(root)?.state !== 'awake') continue;
      const key = roots.get(root) ?? root;
      const used = lastUsedAt.get(key) ?? 0;
      if (inFlight.has(key) || deps.clock.now() - used <= sleepAfterMs) continue;
      await fallAsleep(root);
      if (unwritten(root, used)) await record([{ worktree: root, at: used }]);
    }
  }

  async function lookOver(): Promise<void> {
    if (closed) return;
    await lookAtLease();
    const seen = await refresh(true);
    // A follower forgets and records nothing. A look that fails does not keep the unused ones awake.
    if (seen !== null && !following) await compare(seen).catch(ignore);
    await sweep();
  }

  /** Write the last time of use of each worktree that was used in this process. */
  async function recordAll(): Promise<void> {
    if (!(await deps.leader())) return;
    const entries: WorktreeUseEntry[] = [];
    for (const root of await deps.known()) {
      const at = lastUsedAt.get(roots.get(root) ?? (await realOf(root)));
      if (at !== undefined && unwritten(root, at)) entries.push({ worktree: root, at });
    }
    await record(entries);
  }

  return {
    use,

    async hold(asked) {
      const key = roots.get(asked) ?? (await realOf(asked));
      const release = begin(key);
      await Promise.all([...sleeps].flatMap(([root, falling]) => (roots.get(root) === key ? [falling] : [])));
      return release;
    },

    tidy() {
      if (next !== undefined) return next;
      const run = tail.then(() => {
        next = undefined;
        return lookOver();
      });
      next = run;
      tail = run.catch(ignore);
      return run;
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
      // A look in flight ends after the worktree it is on.
      await tail;
      await Promise.all(sleeps.values());
      // Best effort: a store that cannot say or take it keeps the older times, which only forgets sooner.
      await recordAll().catch(ignore);
    },
  };
}
