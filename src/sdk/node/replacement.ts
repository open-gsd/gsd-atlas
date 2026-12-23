/** The replacement a note names. Not implemented yet. */
export interface ReplacementAlias {
  readonly phrase: string;
  readonly key: string;
  readonly reason: string;
}

export const REPLACEMENT_ALIASES: readonly ReplacementAlias[] = [];

export function replacementIn(_note: string, _isKnown: (name: string) => string | undefined): string | null {
  return null;
}
