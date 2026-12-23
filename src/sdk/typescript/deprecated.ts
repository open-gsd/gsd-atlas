/** One parser for declaration files (SDK-02; ADR 33, Proposed). Not implemented yet. */
export interface Declared {
  readonly what: string;
}

export function declarationsIn(_text: string, _fileName: string): readonly Declared[] {
  return [];
}
