/**
 * `touch`, the default question of the Code Map (ADR 34 decision 1, proposed): what a change to these targets touches.
 * It asks a back-end what the refs name and who uses that, and puts the answer in one order.
 */
import { symbolKey } from '../facts/index.ts';
import type { DegradedCode, SymbolIdentity, Watermark } from '../facts/index.ts';
import { DEFAULT_QUERY_CONFIG, weakestTier } from '../query/index.ts';
import type { BackEnd, BackEndId, BackEndRead, Gap, MapUse, Target, TargetRef, TouchAnswer } from './types.ts';

export interface TouchDeps {
  readonly backEnds: Readonly<Partial<Record<BackEndId, BackEnd>>>;
}

export interface TouchOptions {
  readonly worktree: string;
  /** Hops of users; 1, the default, gives the direct users only. */
  readonly depth?: number;
  /** The most users of one hop. */
  readonly cap?: number;
  readonly signal?: AbortSignal;
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

interface Placed {
  readonly path: string;
  readonly span?: { readonly startLine: number; readonly startColumn: number };
}

const byPlace = (a: Placed, b: Placed): number =>
  byText(a.path, b.path) || (a.span?.startLine ?? 0) - (b.span?.startLine ?? 0) || (a.span?.startColumn ?? 0) - (b.span?.startColumn ?? 0);

/** One key for a symbol, whatever its place, or for a file. */
const keyOf = (item: { readonly identity: SymbolIdentity | null; readonly path: string }): string =>
  item.identity === null ? `f:${item.path}` : `s:${symbolKey(item.identity)}`;

const labelOf = (ref: TargetRef): string => {
  if ('symbol' in ref) return ref.symbol;
  return ref.line === undefined ? ref.path : `${ref.path}:${String(ref.line)}`;
};

export async function touch(deps: TouchDeps, refs: readonly TargetRef[], options: TouchOptions): Promise<TouchAnswer> {
  const targets = new Map<string, Target>();
  const gaps: Gap[] = [];
  const degraded = new Set<DegradedCode>();
  let watermark: Watermark | undefined;
  let uses: readonly MapUse[] = [];
  let answered: BackEndId | null = null;

  const read = (from: BackEndRead): void => {
    if (watermark === undefined || from.watermark.seq > watermark.seq) watermark = from.watermark;
    for (const code of from.degraded) degraded.add(code);
  };

  const backEnd = deps.backEnds.alpha;
  if (refs.length === 0) gaps.push({ code: 'no_target', about: '' });
  else if (backEnd !== undefined) {
    for (const ref of refs) {
      const found = await backEnd.resolve(options.worktree, ref);
      read(found);
      if (found.targets.length === 0) gaps.push({ code: 'not_found', about: labelOf(ref) });
      if ('symbol' in ref && found.targets.length > 1) gaps.push({ code: 'ambiguous', about: ref.symbol });
      if (found.capped) gaps.push({ code: 'capped', about: labelOf(ref) });
      for (const target of found.targets) targets.set(keyOf(target), target);
    }
    if (targets.size > 0) {
      const found = await backEnd.dependents([...targets.values()], {
        worktree: options.worktree,
        depth: options.depth ?? 1,
        cap: options.cap ?? DEFAULT_QUERY_CONFIG.impactRowCapPerHop,
        signal: options.signal,
      });
      read(found);
      if (found.capped) gaps.push({ code: 'capped', about: 'users' });
      uses = [...found.uses].sort((a, b) => a.hop - b.hop || byPlace(a, b));
    }
    answered = backEnd.id;
  }

  return {
    targets: [...targets.values()].sort(byPlace),
    users: { items: uses, back_end: answered, tier: weakestTier(uses.map((use) => use.tier)), total: uses.length },
    gaps,
    degraded: [...degraded],
    ...(watermark === undefined ? {} : { watermark }),
  };
}
