/** The measuring of the text that agents read (FOUND-08). Not written yet: the tests of this library come first. */

export type TextForm = 'markdown' | 'string';

export type SteRule = 'long-instruction' | 'long-sentence' | 'long-paragraph' | 'semicolon' | 'contraction';

export interface Finding {
  readonly where: string;
  readonly rule: SteRule;
  readonly found: string;
}

export interface Sentence {
  readonly where: string;
  readonly words: number;
  readonly instruction: boolean;
}

export function countWords(_text: string): number {
  return 0;
}

export function sentencesOf(_text: string, _options: { readonly form: TextForm }): Sentence[] {
  return [];
}

export function measureText(_text: string, _options: { readonly form: TextForm }): Finding[] {
  return [];
}
