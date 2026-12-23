/** The stability of one API over the documents of several Node lines. Not implemented yet. */
import type { SdkSymbolRow } from '../../fact-store/index.ts';

export interface LineStability {
  readonly version: string;
  readonly row?: Pick<SdkSymbolRow, 'stability' | 'stabilityFrom'> | undefined;
  readonly page?: Pick<SdkSymbolRow, 'stability'> | undefined;
}

export interface Stability {
  readonly stability: string | null;
  readonly from: SdkSymbolRow['stabilityFrom'];
  readonly version: string | null;
}

export function stabilityMajor(_value: string | null): number | null {
  return null;
}

export function stabilityAcross(_rows: readonly LineStability[], _options: { readonly lowestMajor: number }): Stability {
  return { stability: null, from: null, version: null };
}
