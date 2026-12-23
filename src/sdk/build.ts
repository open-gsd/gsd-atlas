import type { Catalog } from '../fact-store/index.ts';
import type { Clock } from '../facts/index.ts';

export interface BuildNodeFactsOptions {
  readonly catalog: Catalog;
  readonly linesFor: (newestMajor: number) => readonly number[];
  readonly fetch?: typeof fetch | undefined;
  readonly clock: Clock;
  readonly signal?: AbortSignal | undefined;
}

export interface BuildReport {
  readonly built: readonly string[];
  readonly kept: readonly string[];
  readonly failed: readonly { readonly source: string; readonly reason: string }[];
}

export async function buildNodeFacts(_options: BuildNodeFactsOptions): Promise<BuildReport> {
  return { built: [], kept: [], failed: [] };
}
