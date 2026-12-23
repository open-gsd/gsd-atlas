/** The library facts of the compiler a project installed (SDK-02; ADR 33, Proposed). Not implemented yet. */
import type { SdkRecord, SdkSymbolRow } from '../../fact-store/index.ts';
import type { InstalledPackages } from './installed.ts';

export interface TypescriptLibInput {
  readonly installed: InstalledPackages;
  readonly lib: readonly string[] | null | undefined;
  readonly target: string | null | undefined;
  readonly platform: string;
  readonly arch: string;
}

export type TypescriptLib =
  | { readonly sdk: SdkRecord; readonly symbols: readonly SdkSymbolRow[]; readonly unread: number }
  | { readonly missing: 'typescript_facts_missing' };

export function readTypescriptLib(_input: TypescriptLibInput): Promise<TypescriptLib> {
  return Promise.resolve({ missing: 'typescript_facts_missing' });
}
