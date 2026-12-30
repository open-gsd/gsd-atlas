/**
 * The fixed words of each gap of an answer, and of what a section may miss. Agents read them, so scripts/ste100.test.ts measures them. None holds text of
 * a repository: what a gap is about stands beside the words.
 */
import type { GapCode } from './types.ts';

export const GAPS: Readonly<Record<GapCode, string>> = {
  not_found: 'Atlas found no definition and no file with this name.',
  ambiguous: 'More than one definition has this name. The answer shows all of them.',
  capped: 'The answer does not show all results. Ask about a smaller number of symbols or files, or give a larger `budget_tokens`. For one symbol, `code_impact` gives the results in parts.',
  depth_zero: 'Atlas did not look for users, because the depth is 0.',
  depth_reduced: 'Atlas used a smaller depth than the question gives.',
  no_target: 'Give a symbol in `symbols` or a file in `paths`.',
  not_routed: 'No part of Atlas can answer this question at this time.',
  back_end_failed: 'A part of Atlas could not answer this question. The answer can be incomplete.',
  back_end_unavailable: 'A part of Atlas that answers this question is not available.',
  sdk_facts_missing: 'Atlas does not have the SDK facts for all these symbols.',
  needs_symbol: 'Give a symbol. This question is not about a file.',
  precise_tier_missing: 'This list has no compiler facts. Some results can be missing.',
  bad_cursor: 'Atlas did not use `cursor`. Ask the question again without it.',
  list_changed: 'The list changed after the first page. A result can be missing. Ask the question again without `cursor`.',
};

export const TEST_NOTES = {
  may_be_missing: 'A test can be missing from this list.',
  not_searched: 'Atlas did not examine all test files.',
} as const;
