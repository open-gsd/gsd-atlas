/**
 * `touch`, the default question of the Code Map (ADR 34 decision 1, proposed): what a change to these targets touches.
 * The routing table names the back-ends to ask. The first one that is available and does not fail says what the refs
 * name and who uses that; the answer is put in one order, whichever back-end gave it.
 */
import { symbolKey } from '../facts/index.ts';
import type { DegradedCode, SymbolIdentity, Watermark } from '../facts/index.ts';
import { DEFAULT_QUERY_CONFIG, weakestTier } from '../query/index.ts';
import { languageOf, routeFor } from './routing.ts';
import type { Language, RoutingTable } from './routing.ts';
import { MapClosed, NotInRepo } from './types.ts';
import type { BackEnd, BackEndId, BackEndRead, Gap, MapUse, Target, TargetRef, TouchAnswer } from './types.ts';

export interface TouchDeps {
  readonly backEnds: Readonly<Partial<Record<BackEndId, BackEnd>>>;
  readonly routing: RoutingTable;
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

/** What one back-end said about the refs of one language. */
interface Answered {
  readonly targets: readonly Target[];
  readonly uses: readonly MapUse[];
  readonly gaps: readonly Gap[];
  readonly reads: readonly BackEndRead[];
}

async function askBackEnd(backEnd: BackEnd, refs: readonly TargetRef[], options: TouchOptions): Promise<Answered> {
  const targets = new Map<string, Target>();
  const gaps: Gap[] = [];
  const reads: BackEndRead[] = [];
  for (const ref of refs) {
    const found = await backEnd.resolve(options.worktree, ref);
    reads.push(found);
    if (found.targets.length === 0) gaps.push({ code: 'not_found', about: labelOf(ref) });
    if ('symbol' in ref && found.targets.length > 1) gaps.push({ code: 'ambiguous', about: ref.symbol });
    if (found.capped) gaps.push({ code: 'capped', about: labelOf(ref) });
    for (const target of found.targets) targets.set(keyOf(target), target);
  }
  if (targets.size === 0) return { targets: [], uses: [], gaps, reads };
  const found = await backEnd.dependents([...targets.values()], {
    worktree: options.worktree,
    depth: options.depth ?? 1,
    cap: options.cap ?? DEFAULT_QUERY_CONFIG.impactRowCapPerHop,
    signal: options.signal,
  });
  reads.push(found);
  if (found.capped) gaps.push({ code: 'capped', about: 'users' });
  return { targets: [...targets.values()], uses: found.uses, gaps, reads };
}

/**
 * Ask the back-ends of the route in order. One that is not there or not ready, and one that fails, becomes a gap, and
 * the next one is asked. Only `NotInRepo` and `MapClosed` are thrown.
 */
async function askRoute(
  deps: TouchDeps,
  language: Language,
  refs: readonly TargetRef[],
  options: TouchOptions,
  gaps: Gap[],
): Promise<{ readonly id: BackEndId; readonly answered: Answered } | undefined> {
  const route = routeFor('impact', language, deps.routing);
  if (route === 'not_routed') {
    gaps.push({ code: 'not_routed', about: 'impact' });
    return undefined;
  }
  for (const id of route.backEnds) {
    const backEnd = deps.backEnds[id];
    try {
      const state = backEnd === undefined ? undefined : (await backEnd.status(options.worktree)).state;
      if (backEnd === undefined || (state !== 'ready' && state !== 'behind')) {
        gaps.push({ code: 'back_end_unavailable', about: id });
        continue;
      }
      return { id, answered: await askBackEnd(backEnd, refs, options) };
    } catch (error) {
      if (error instanceof NotInRepo || error instanceof MapClosed) throw error;
      gaps.push({ code: 'back_end_failed', about: id });
    }
  }
  return undefined;
}

export async function touch(deps: TouchDeps, refs: readonly TargetRef[], options: TouchOptions): Promise<TouchAnswer> {
  const targets = new Map<string, Target>();
  const uses = new Map<string, MapUse>();
  const gaps: Gap[] = [];
  const degraded = new Set<DegradedCode>();
  let watermark: Watermark | undefined;
  let answeredBy: BackEndId | null = null;

  if (refs.length === 0) gaps.push({ code: 'no_target', about: '' });
  const byLanguage = new Map<Language, TargetRef[]>();
  for (const ref of refs) byLanguage.set(languageOf(ref), [...(byLanguage.get(languageOf(ref)) ?? []), ref]);

  for (const [language, ofLanguage] of byLanguage) {
    const result = await askRoute(deps, language, ofLanguage, options, gaps);
    if (result === undefined) continue;
    const { id, answered } = result;
    answeredBy ??= id;
    gaps.push(...answered.gaps);
    for (const read of answered.reads) {
      if (watermark === undefined || read.watermark.seq > watermark.seq) watermark = read.watermark;
      for (const code of read.degraded) degraded.add(code);
    }
    for (const target of answered.targets) targets.set(keyOf(target), target);
    for (const use of answered.uses) {
      const known = uses.get(keyOf(use));
      if (known === undefined || use.hop < known.hop) uses.set(keyOf(use), use);
    }
  }

  const users = [...uses.values()].sort((a, b) => a.hop - b.hop || byPlace(a, b));
  return {
    targets: [...targets.values()].sort(byPlace),
    users: { items: users, back_end: answeredBy, tier: weakestTier(users.map((use) => use.tier)), total: users.length },
    gaps,
    degraded: [...degraded],
    ...(watermark === undefined ? {} : { watermark }),
  };
}
