/** The SDK symbols that files use (D-14). */
import type { ImportSite, RefSite } from '../facts/index.ts';
import type { SdkDeps, SdkUse } from './types.ts';

export interface SourceUses {
  readonly path: string;
  readonly imports: readonly ImportSite[];
  readonly refSites: readonly RefSite[];
}

export function sdkUses(files: readonly SourceUses[], deps: SdkDeps | undefined): { uses: SdkUse[]; missing: boolean; cut: boolean } {
  void files;
  void deps;
  return { uses: [], missing: false, cut: false };
}
