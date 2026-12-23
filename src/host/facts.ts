/**
 * When Node's data is downloaded, rechecked and left alone (SDK-01, RULE-06; D-04 and D-37 in 05-CONTEXT.md; ADR 33
 * and ADR 3, both Proposed).
 */
import type { Clock } from '../facts/index.ts';
import type { BuildReport } from '../sdk/index.ts';

/** How often a resident host rechecks. */
export const FACTS_RECHECK_MS = 86_400_000;
/** The id that turns the download off in `providers.disabled`. */
export const NODE_DATA_PROVIDER = 'nodejs-api-data';

export type FactsState = 'ready' | 'building' | 'missing' | 'off';

export interface FactsKeeperOptions {
  /** The SDK catalog's file. */
  readonly catalog: { readonly file: string };
  readonly clock: Clock;
  /** The user turned the download off. */
  readonly disabled: boolean;
  /** What the data is downloaded through. Absent: nothing is ever requested. */
  readonly fetch?: typeof fetch | undefined;
  /** A process that stays: it rechecks at its start and then once in `FACTS_RECHECK_MS`. */
  readonly background: boolean;
}

export interface FactsKeeper {
  want(range: string): void;
  refresh(): Promise<BuildReport | { readonly off: true }>;
  ready(range: string): Promise<'ready' | 'missing' | 'off'>;
  state(range: string): FactsState;
  lastReport(): BuildReport | undefined;
  warm(): Promise<void>;
  close(): Promise<void>;
}

export function createFactsKeeper(_options: FactsKeeperOptions): FactsKeeper {
  return {
    want: () => {},
    refresh: () => Promise.resolve({ built: [], kept: [], failed: [] }),
    ready: () => Promise.resolve('missing'),
    state: () => 'missing',
    lastReport: () => undefined,
    warm: () => Promise.resolve(),
    close: () => Promise.resolve(),
  };
}
