/**
 * The ports `atlas_status` reads (open item of plan 02-19): the Host wires Query's `StatusPort` to the state it
 * already holds, so Query imports neither the Indexer, the Governor nor the module registry. Everything here is a
 * count, a flag or a name; nothing reads repository content.
 */
import type { FactStore } from '../fact-store/index.ts';
import type { Governor } from '../governor/index.ts';
import type { Indexer, IndexerStatus } from '../indexer/index.ts';
import { resolveModules } from '../lang/index.ts';
import type { Roots } from '../lang/index.ts';
import { POLICY_OFF } from '../query/index.ts';
import type { StatusPort } from '../query/index.ts';
import type { WorktreeReason } from './working-set.ts';

export interface StatusPortParts {
  readonly store: Pick<FactStore, 'status'>;
  /** The Indexer, or undefined when this process runs none for the tenant. */
  readonly indexer: () => Indexer | undefined;
  readonly governor: Pick<Governor, 'status'>;
  readonly roots: Roots;
  /** The precise adapter ids the composition root knows (plan 03-23); a module's precise tier is active only for these. */
  readonly knownAdapters?: readonly string[];
  /** The known adapter ids the user turned off (`providers.disabled`). */
  readonly disabledAdapters?: readonly string[];
  /** True when one of the flight recorder's newest answers was an internal error (plan 03-32). Absent: no recorder. */
  readonly recentInternalError?: () => boolean;
  /** The resident host's part of the answer. Absent: the Host is not a resident one. */
  readonly guide?: StatusPort['guide'];
  /** The Code Map of one worktree. Absent: `atlas_status` shows none. */
  readonly codeMap?: StatusPort['codeMap'];
  /** What the Working Set says of each worktree. */
  readonly worktreeStates: StatusPort['worktreeStates'];
}

/** Whether the facts of `worktree` may be old: the Indexer was to cover it and does not, or git cannot read it. */
export function mayBeBehind(status: IndexerStatus | undefined, worktree: string): boolean {
  if (status === undefined) return false;
  return [...status.unwatched, ...status.unreadable].some((each) => each.worktree === worktree);
}

export function createStatusPort(parts: StatusPortParts): StatusPort {
  return {
    store: () => parts.store.status(),
    indexer: () => parts.indexer()?.status() ?? null,
    governor: () => parts.governor.status(),
    tiers: () =>
      resolveModules(parts.roots, {
        ...(parts.knownAdapters === undefined ? {} : { knownAdapters: parts.knownAdapters }),
        ...(parts.disabledAdapters === undefined ? {} : { disabledAdapters: parts.disabledAdapters }),
      }).modules.map((entry) => ({
        module: entry.name,
        tiers: entry.tiers.map((tier) => ({ tier: tier.tier, active: tier.active })),
      })),
    // Why git cannot read a worktree says more than how it came to its state.
    worktreeStates: () => {
      const unreadable = new Set(parts.indexer()?.status().unreadable.map((each) => each.worktree));
      return parts
        .worktreeStates()
        .map((each) => (unreadable.has(each.worktree) ? { ...each, reason: 'git_unreadable' satisfies WorktreeReason } : each));
    },
    policy: () => POLICY_OFF,
    ...(parts.recentInternalError === undefined ? {} : { recentInternalError: parts.recentInternalError }),
    ...(parts.guide === undefined ? {} : { guide: parts.guide }),
    ...(parts.codeMap === undefined ? {} : { codeMap: parts.codeMap }),
  };
}
