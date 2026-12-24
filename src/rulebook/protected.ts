/**
 * The protected files (RULE-14; D-34, D-35, D-46). Stub for the failing test.
 */
import type { FileChange, Finding } from './judge.ts';

export const PROTECTED_RULE_ID = 'atlas/protected-files';
export const PROTECTED_TYPES: readonly string[] = [];

export interface ProtectedPlaces {
  readonly profilePath: string;
  readonly sharedDir?: string;
}

export function isProtectedPath(_path: string, _places: ProtectedPlaces): boolean {
  return false;
}

export function protectedFindings(
  _changes: readonly (FileChange & { readonly reaches?: string })[],
  _places: ProtectedPlaces,
): { readonly findings: readonly Finding[]; readonly concerned: boolean } {
  return { findings: [], concerned: false };
}
