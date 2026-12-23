/** The facts of the installed `@types` packages (SDK-02, D-08; ADR 33, Proposed). Not implemented yet. */
import type { SdkRecord, SdkSymbolRow } from '../../fact-store/index.ts';
import type { InstalledPackages } from './installed.ts';

export interface TypesFacts {
  readonly sdk: SdkRecord;
  readonly symbols: readonly SdkSymbolRow[];
  readonly unread: number;
}

export function readTypesPackages(_input: { readonly installed: InstalledPackages }): Promise<readonly TypesFacts[]> {
  return Promise.resolve([]);
}
