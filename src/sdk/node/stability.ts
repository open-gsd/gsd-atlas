/**
 * The stability of one API over the documents of several Node lines (SDK-01; plan 05-10). A level is the API's own,
 * its class's or its page's, where `class` stands for the nearest class, object or section that has one. A page's level
 * is the weakest of the three: a generator can lift one member's marker to its page, so it counts only when the lowest
 * and the newest line of the range agree on it. Anything else is unknown, and an unknown level never blocks. Where a
 * document shows that a page's level is one of its parts', the parser drops it (parse.ts); that agreement still guards
 * the rest.
 *
 * Stated limit: a line's document gives each level as of the newest release of that line, so an API that became stable
 * later in the same line reads as stable.
 */
import type { SdkSymbolRow } from '../../fact-store/index.ts';

/** What one line's document says about one API. */
export interface LineStability {
  /** The Node version of the document. */
  readonly version: string;
  /** The API's row, if the document documents it. */
  readonly row?: Pick<SdkSymbolRow, 'stability' | 'stabilityFrom'> | undefined;
  /** The row of the API's module, if the document has that page. */
  readonly page?: Pick<SdkSymbolRow, 'stability'> | undefined;
}

export interface Stability {
  readonly stability: string | null;
  readonly from: SdkSymbolRow['stabilityFrom'];
  /** The version of the document the level was read from. */
  readonly version: string | null;
}

const LEVEL = /^([0-3])(?:\.\d+)?$/;
const UNKNOWN: Stability = { stability: null, from: null, version: null };

/** The level without its sub-level: 0 deprecated, 1 experimental, 2 stable, 3 legacy. Null for any other text. */
export function stabilityMajor(value: string | null): number | null {
  const major = value === null ? undefined : LEVEL.exec(value)?.[1];
  return major === undefined ? null : Number(major);
}

/** What a line says its page's level is for this API: a level, null for none, undefined when it has no such page. */
function pageSays({ row, page }: LineStability): string | null | undefined {
  if (row?.stabilityFrom === 'page') return row.stability;
  if (row !== undefined && row.stabilityFrom === null) return null;
  return page === undefined ? undefined : page.stability;
}

/**
 * The stability of one API, from one entry per document. `lowestMajor` is the lowest Node line of the project's range.
 * The newest line that documents the API has the word on its own and its class's level.
 */
export function stabilityAcross(rows: readonly LineStability[], { lowestMajor }: { readonly lowestMajor: number }): Stability {
  const newestFirst = [...rows].sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }));
  const newest = newestFirst[0];
  const documented = newestFirst.find((line) => line.row !== undefined);
  const row = documented?.row;
  if (newest === undefined || documented === undefined || row === undefined || row.stabilityFrom === null) return UNKNOWN;
  if (row.stabilityFrom !== 'page') return { stability: row.stability, from: row.stabilityFrom, version: documented.version };

  const lowest = newestFirst.find((line) => Number(line.version.split('.', 1)[0]) === lowestMajor);
  if (lowest === undefined) return UNKNOWN;
  const low = pageSays(lowest) ?? null;
  const high = pageSays(newest);
  if (low === null) return UNKNOWN;
  if (high === undefined) return { stability: low, from: 'page', version: lowest.version };
  return stabilityMajor(high) === stabilityMajor(low) ? { stability: high, from: 'page', version: newest.version } : UNKNOWN;
}
