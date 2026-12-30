/** When a rule or the environment profile changed, and what of it (HIST-03). */
import type { SourceTree } from '../../source-tree/index.ts';
import type { HistoryGap } from './timeline.ts';

export type RuleTree = Pick<
  SourceTree,
  'identity' | 'worktrees' | 'resolveCommit' | 'walk' | 'listTree' | 'readMany' | 'readBlobs' | 'listStaged' | 'hashPaths' | 'unignoredPaths' | 'during'
>;

export interface RuleDeps {
  /** What a cursor is bound to beside its question: the id of the repository's store. */
  readonly repository: string;
  readonly tree: RuleTree;
  /** The version of Atlas that runs. */
  readonly version: string;
  /** The shared folder of the person's settings, and what opens a Source Tree on it. Absent: none is named. */
  readonly shared?: { readonly dir: string; readonly home: string; readonly open: (dir: string) => RuleTree } | undefined;
}

export interface RuleQuestion {
  /** The root of the worktree. */
  readonly worktree: string;
  /** The rule as a verdict names it, or `environment-profile`. */
  readonly rule: string;
  readonly cursor?: string | undefined;
}

/** The parts of a concept that a commit can change. They are Atlas's own names: no value of a key is in an answer. */
export type RuleKey =
  | 'status'
  | 'approval'
  | 'lifecycle'
  | 'check'
  | 'approved_way'
  | 'platforms'
  | 'sources'
  | 'generated'
  | 'profile'
  | 'confirmation'
  | 'other_keys';

export interface RuleChange {
  readonly commit: string;
  readonly date: string;
  readonly subject: string;
  /** Null where Atlas could not compare. */
  readonly keys: readonly RuleKey[] | null;
  /** True when the title or the text changed; null where Atlas could not compare. */
  readonly words: boolean | null;
  readonly file?: 'added' | 'removed' | 'moved';
  /** The version of the commit does not read as a concept. */
  readonly unreadable?: true;
}

export interface RuleHistory {
  readonly refused?: undefined;
  readonly path?: string;
  /** The version that applies now; null where Atlas does not know. */
  readonly holds: 'current' | 'committed' | 'none' | null;
  readonly uncommitted: boolean | null;
  /** The page, newest first; null where Atlas has no history to read, which is not the same as no change. */
  readonly changes: readonly RuleChange[] | null;
  readonly total: number | null;
  readonly gaps: readonly HistoryGap[];
  /** The cursor for what follows the first `shown` changes of the page; undefined where nothing follows. */
  after(shown: number): string | undefined;
}

export type RuleAnswer = { readonly refused: 'bad_cursor' } | RuleHistory;

export async function ruleHistory(_deps: RuleDeps, _question: RuleQuestion): Promise<RuleAnswer> {
  return { holds: null, uncommitted: null, changes: null, total: null, gaps: [], after: () => undefined };
}
