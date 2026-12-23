import type { Verdict } from '../host-client/index.ts';

/** Stub: the order of the text is not written yet. */
export function renderBlock(_verdict: Exclude<Verdict, { kind: 'proceed' }>, _options: { readonly maxChars: number }): string {
  return '';
}
