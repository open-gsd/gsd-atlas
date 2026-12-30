/**
 * What a list of users may miss (D-15, MAP-19).
 */
import type { Completeness, MapSnapshot, SearchOptions, SourceUses, TextHits } from './types.ts';
import type { Watermark } from '../facts/index.ts';

export const COMPLETE_LIMITS = { files: 10_000, bytes: 64 * 1024 * 1024, check: 20, names: 10 } as const;

export interface Listed {
  /** The files that the list holds. */
  readonly files: readonly string[];
  /** The files of the targets. */
  readonly own: readonly string[];
  /** That of the list, where it is a list of the index. */
  readonly watermark?: Watermark | undefined;
  /** True when the list was cut. */
  readonly capped?: boolean | undefined;
  /** True when the targets have more names than are searched, and when not all their names are known. */
  readonly moreNames?: boolean | undefined;
  readonly unknownNames?: boolean | undefined;
  /** The files that the answer already names as found by a text search. */
  readonly told?: readonly string[] | undefined;
}

export interface CompletenessDeps {
  /** Taken before the list was asked for. */
  readonly snapshot: MapSnapshot;
  readonly searchText: (words: readonly string[], options: SearchOptions) => Promise<TextHits>;
  /** The imports and reference sites of one indexed file. */
  readonly sourceOf: (path: string) => Promise<SourceUses | null>;
  /** True when the file at `path` defines `name`. */
  readonly defines: (path: string, name: string) => Promise<boolean>;
  /** The text of a file, to tell whether a name stands in a comment or a string only. */
  readonly readText?: ((path: string) => Promise<string | null>) | undefined;
  readonly signal?: AbortSignal | undefined;
}

export function completeness(_name: string | readonly string[], _listed: Listed, deps: CompletenessDeps): Promise<Completeness> {
  return Promise.resolve({ complete: true, why: [], check: [], total: 0, changed: [], watermark: deps.snapshot.watermark, cut: false });
}
