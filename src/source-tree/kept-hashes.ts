/** The hashes a look at a working tree keeps for the next one. This version keeps none. */

/** The kept hashes of one worktree. */
export interface WorktreeHashes {
  /** The hash of `rel`, when the file and its attributes are stamped as they were when it was worked out. */
  get(rel: string, stamp: string, attributes: string): string | undefined;
  set(rel: string, stamp: string, attributes: string, hash: string): void;
  delete(rel: string): void;
  /** When nothing more can be kept: forgets every path that is not among `paths`. */
  prune(paths: readonly string[]): void;
}

export interface KeptHashes {
  /** The time, in milliseconds, that the age of a file is told by. */
  now(): number;
  /** The hashes of `worktree` that hold under `basis`; another basis drops what was kept before. */
  of(worktree: string, basis: string): WorktreeHashes;
  /** How many hashes are kept, of every worktree. */
  readonly size: number;
}

export interface KeptHashesOptions {
  readonly now?: () => number;
  readonly maxEntries?: number;
  readonly maxWorktrees?: number;
  readonly idleMs?: number;
}

export function createKeptHashes(options: KeptHashesOptions = {}): KeptHashes {
  const none: WorktreeHashes = { get: () => undefined, set: () => undefined, delete: () => undefined, prune: () => undefined };
  return { now: options.now ?? Date.now, of: () => none, size: 0 };
}
