/**
 * The fixed words of each gap of an answer. Agents read them, so scripts/ste100.test.ts measures them. None holds text of
 * a repository: what a gap is about stands beside the words.
 */
import type { GapCode } from './types.ts';

export const GAPS: Readonly<Record<GapCode, string>> = {
  not_found: 'Atlas found no definition and no file with this name.',
  ambiguous: 'More than one definition has this name. The answer shows all of them.',
  capped: 'The answer does not show all results. Ask about a smaller number of symbols or files.',
  no_target: 'Give a symbol in `symbols` or a file in `paths`.',
  not_routed: 'No part of Atlas can answer this question at this time.',
  back_end_failed: 'A part of Atlas could not answer this question. The answer can be incomplete.',
  back_end_unavailable: 'A part of Atlas that answers this question is not available.',
};
