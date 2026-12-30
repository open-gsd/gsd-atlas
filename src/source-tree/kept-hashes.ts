/**
 * The hashes a look at a working tree keeps for the next one (plan 05-69), so that a file that has not changed is not
 * read again. They live in the memory of one process. A hash is held under three things that all have to be the same
 * for it to count: the basis of its worktree (git's configuration and the attribute files outside the worktree), the
 * stamp of the file as the file system told it, and the stamps of the `.gitattributes` above it. A git older than 2.42
 * does not say where the outside files are, and what git says it converts the path by stands in their place. Source Tree
 * works those out; this module only holds what they name. It holds no text of any file, and no more than its limits say.
 */

/** This many hashes may always be kept, of every worktree together. */
const KEPT_FLOOR = 250_000;
/**
 * How many hashes may be kept while a worktree lists `listed` files: never fewer than it lists, so that a look finds what
 * the last one worked out however large the repository is (plan 06-12).
 */
export const KEPT_HASHES_MAX = (listed: number, floor: number = KEPT_FLOOR): number => Math.max(floor, listed);
const MAX_WORKTREES = 32;
/** A worktree that no look has asked about for this long is forgotten. */
const IDLE_MS = 3_600_000;

/** The kept hashes of one worktree. */
export interface WorktreeHashes {
  /** The hash of `rel`, when the file and its attributes are stamped as they were when it was worked out. */
  get(rel: string, stamp: string, attributes: string): string | undefined;
  set(rel: string, stamp: string, attributes: string, hash: string): void;
  delete(rel: string): void;
  /** Says which files the worktree lists, and when nothing more can be kept, forgets every path that is not among them. */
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
  /** The floor of {@link KEPT_HASHES_MAX}. */
  readonly maxEntries?: number;
  readonly maxWorktrees?: number;
  readonly idleMs?: number;
}

interface Entry {
  readonly stamp: string;
  readonly attributes: string;
  readonly hash: string;
}

interface Slot {
  readonly basis: string;
  readonly files: Map<string, Entry>;
  used: number;
  /** How many files the worktree listed last. */
  listed: number;
  /** False once it was dropped: a look that still holds it adds nothing more. */
  live: boolean;
}

export function createKeptHashes(options: KeptHashesOptions = {}): KeptHashes {
  const now = options.now ?? Date.now;
  const maxWorktrees = options.maxWorktrees ?? MAX_WORKTREES;
  const idleMs = options.idleMs ?? IDLE_MS;
  /** By worktree, the one used longest ago first. */
  const slots = new Map<string, Slot>();
  let size = 0;

  const most = (slot: Slot): number => KEPT_HASHES_MAX(slot.listed, options.maxEntries);

  function drop(worktree: string, slot: Slot): void {
    slot.live = false;
    size -= slot.files.size;
    slot.files.clear();
    slots.delete(worktree);
  }

  /** Room for one more hash of `slot`, made by giving up other worktrees. False when it fills the memory itself. */
  function room(slot: Slot): boolean {
    for (const [worktree, other] of slots) {
      if (size < most(slot)) break;
      if (other !== slot) drop(worktree, other);
    }
    return size < most(slot);
  }

  const hashesOf = (slot: Slot): WorktreeHashes => ({
    get(rel, stamp, attributes) {
      const entry = slot.files.get(rel);
      return entry !== undefined && entry.stamp === stamp && entry.attributes === attributes ? entry.hash : undefined;
    },
    set(rel, stamp, attributes, hash) {
      if (!slot.live) return;
      if (!slot.files.has(rel)) {
        if (!room(slot)) return;
        size += 1;
      }
      slot.files.set(rel, { stamp, attributes, hash });
    },
    delete(rel) {
      if (slot.files.delete(rel)) size -= 1;
    },
    prune(paths) {
      slot.listed = paths.length;
      if (size < most(slot)) return;
      const wanted = new Set(paths);
      for (const rel of slot.files.keys()) {
        if (!wanted.has(rel) && slot.files.delete(rel)) size -= 1;
      }
    },
  });

  return {
    now,
    of(worktree, basis) {
      const at = now();
      for (const [other, slot] of slots) if (at - slot.used > idleMs) drop(other, slot);
      const before = slots.get(worktree);
      if (before !== undefined && before.basis !== basis) drop(worktree, before);
      const slot = slots.get(worktree) ?? { basis, files: new Map<string, Entry>(), used: at, listed: 0, live: true };
      slot.used = at;
      slots.delete(worktree);
      slots.set(worktree, slot);
      for (const [other, oldest] of slots) {
        if (slots.size <= maxWorktrees) break;
        drop(other, oldest);
      }
      return hashesOf(slot);
    },
    get size() {
      return size;
    },
  };
}
