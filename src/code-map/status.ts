/**
 * The state of the Code Map as `status` shows it (plan 06-35): each back-end and the routing table. A back-end answers
 * its `status` from what it holds in memory, so nothing is started, woken, parsed or compiled for this.
 */
import type { CodeMapState } from '../query/index.ts';
import { ROUTING } from './routing.ts';
import type { RoutingTable } from './routing.ts';
import { MapClosed, NotInRepo, QUESTION_KINDS } from './types.ts';
import type { BackEnd, BackEndId } from './types.ts';

export interface MapStatusDeps {
  readonly backEnds: Partial<Record<BackEndId, Pick<BackEnd, 'id' | 'status'>>>;
  readonly routing?: RoutingTable;
}

type BackEndShown = CodeMapState['back_ends'][number];
type RouteShown = CodeMapState['routing'][number];

/** The order `status` shows the back-ends in. */
const IDS: readonly BackEndId[] = ['alpha', 'codegraph'];

/** A failure is named from this closed list only: its own text can hold paths and text of a repository. */
function reasonOf(error: unknown): NonNullable<BackEndShown['reason']> {
  if (error instanceof NotInRepo) return 'no_index';
  return error instanceof MapClosed ? 'closed' : 'internal_error';
}

async function shownOf(id: BackEndId, backEnd: Pick<BackEnd, 'status'> | undefined, worktree: string): Promise<BackEndShown> {
  const nothing = { id, version: null, tiers: [], synced: 'none', watermark: null } as const;
  if (backEnd === undefined) return { ...nothing, state: 'off' };
  try {
    const status = await backEnd.status(worktree);
    return {
      id,
      state: status.state,
      version: status.version ?? null,
      tiers: [...(status.tiers ?? [])],
      synced: status.synced ?? 'none',
      watermark: status.watermark ?? null,
      ...(status.asOf === undefined ? {} : { as_of: status.asOf }),
    };
  } catch (error) {
    return { ...nothing, state: 'failed', reason: reasonOf(error) };
  }
}

/** One row for each kind, or one for each language where the languages of a kind have different routes. */
function routesOf(table: RoutingTable): RouteShown[] {
  return QUESTION_KINDS.flatMap((kind) => {
    const rows = new Map<string, RouteShown & { readonly languages: string[] }>();
    for (const entry of table.filter((each) => each.kind === kind)) {
      const route = entry.route === 'not_routed' ? { backEnds: [] } : entry.route;
      const key = JSON.stringify([route.backEnds, route.shadow]);
      const row = rows.get(key);
      if (row !== undefined) {
        row.languages.push(entry.language);
        continue;
      }
      const shadow = route.shadow === undefined ? {} : { shadow: route.shadow };
      rows.set(key, { kind, languages: [entry.language], back_ends: [...route.backEnds], ...shadow });
    }
    return [...rows.values()];
  });
}

/** The back-ends that are there or that the table names, and the table. */
export async function mapStatus(deps: MapStatusDeps, worktree: string): Promise<CodeMapState> {
  const routing = routesOf(deps.routing ?? ROUTING);
  const named = new Set<string>(routing.flatMap((row) => [...row.back_ends, ...(row.shadow === undefined ? [] : [row.shadow])]));
  const ids = IDS.filter((id) => deps.backEnds[id] !== undefined || named.has(id));
  return { back_ends: await Promise.all(ids.map((id) => shownOf(id, deps.backEnds[id], worktree))), routing };
}
