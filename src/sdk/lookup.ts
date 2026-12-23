/** Not yet written: the RED state of plan 05-11. */
import type { Catalog } from '../fact-store/index.ts';

export interface SdkIdParts {
  readonly platform: string;
  readonly version: string;
  readonly build?: string | null;
  readonly variant?: string | null;
}

export interface SdkAvailability {
  readonly platform: string;
  readonly introduced: readonly string[];
  readonly deprecated: readonly string[];
  readonly obsoleted: readonly string[];
  readonly renamed: string | null;
  readonly replacement: string | null;
}

export interface SymbolFacts {
  readonly declaration: string | null;
  readonly availability: readonly SdkAvailability[];
  readonly privacy_reason: string | null;
  readonly source: string;
  readonly read_at: string;
}

export type LookupResult = SymbolFacts | { readonly missing: 'sdk' | 'symbol' };

export const sdkId = (_parts: SdkIdParts): string => '';

export const parseSdkId = (_text: string): Required<SdkIdParts> | undefined => undefined;

export const lookup = (_catalog: Catalog, _symbol: string, _id: string): LookupResult => ({ missing: 'sdk' });
