/**
 * The Working Set (ADR 65 section 1): how much effort each worktree of one repository gets. This is the interface
 * alone; it starts and reports nothing yet.
 */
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

export function createWorkingSet(_deps: WorkingSetDeps): WorkingSet {
  return {
    use: () => Promise.resolve({ usable: false, reason: 'not_used_yet' }),
    tidy: () => Promise.resolve(),
    status: () => [],
  };
}
