/**
 * The rows that are the same for one state of a worktree, kept between reads so that a question that asks about many
 * files and symbols reads them once.
 *
 * A state is named by the read connection and its `PRAGMA data_version`, asked inside the read transaction that uses the
 * rows. SQLite changes that number for every commit by another connection: the writer and the upkeep of this process
 * (the read connection never writes) and every other process. The sequence number of a worktree does not say enough: a
 * commit for one worktree can rewrite the facts of a file that another one holds too, and leaves the other number. A
 * store that replaces its database (recovery) replaces the connection, and a follower that takes the lease over lets
 * everything go. A commit that touches none of these rows, such as one of the resolved-edge cache, ends the reuse too.
 *
 * At most `KEPT_WORKTREES` worktrees are held, the ones that were read last.
 */
import type { EmitLookup } from '../facts/index.ts';
import type { Db } from '../sqlite/index.ts';
import type { ResolvedViews, SharedViews } from './snapshot.ts';

/** How many worktrees a store holds rows of. */
export const KEPT_WORKTREES = 2;
/** How many emit lookups one state holds resolved specifiers for: none, and that of the project context. */
const KEPT_LOOKUPS = 2;

interface Kept {
  readonly db: Db;
  readonly version: number;
  readonly shared: SharedViews;
  readonly resolved: Map<EmitLookup | undefined, ResolvedViews>;
}

export interface KeptRows {
  /** What is held for `worktree` at this state; empty views when the state is new. */
  at(worktree: string, db: Db, version: number, emit: EmitLookup | undefined): { shared: SharedViews; resolved: ResolvedViews };
  drop(worktree: string): void;
  clear(): void;
}

export function createKeptRows(): KeptRows {
  // The least recently read worktree stands first.
  const held = new Map<string, Kept>();
  return {
    at(worktree, db, version, emit) {
      let kept = held.get(worktree);
      if (kept === undefined || kept.db !== db || kept.version !== version) {
        kept = { db, version, shared: { exports: new Map() }, resolved: new Map() };
      }
      held.delete(worktree);
      held.set(worktree, kept);
      for (const oldest of held.keys()) {
        if (held.size <= KEPT_WORKTREES) break;
        held.delete(oldest);
      }
      let resolved = kept.resolved.get(emit);
      if (resolved === undefined) {
        if (kept.resolved.size >= KEPT_LOOKUPS) kept.resolved.clear();
        resolved = { resolved: new Map() };
        kept.resolved.set(emit, resolved);
      }
      return { shared: kept.shared, resolved };
    },
    drop: (worktree) => void held.delete(worktree),
    clear: () => held.clear(),
  };
}
