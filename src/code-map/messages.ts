/**
 * The fixed words of each gap of an answer, and of what a section may miss. Agents read them, so scripts/ste100.test.ts measures them. None holds text of
 * a repository: what a gap is about stands beside the words.
 */
import type { GapCode, IncompleteReason } from './types.ts';

export const GAPS: Readonly<Record<GapCode, string>> = {
  not_found: 'Atlas found no definition and no file with this name.',
  ambiguous: 'More than one definition has this name. The answer shows all of them.',
  capped: 'The answer does not show all results. Ask about a smaller number of symbols or files. Where the question has `budget_tokens`, you can give a larger one.',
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
  local_calls_missing: 'This list does not contain the calls of the local names of the function. Read the function.',
};

/** The line at the top of an answer whose lists of users may miss files (D-15). */
export const INCOMPLETE_LINE = {
  files: 'Files can be missing from this list. Examine the text of the files in `check`.',
  no_files: 'Files can be missing from this list.',
} as const;

/** Why the line is there, one sentence or two for each reason. */
export const INCOMPLETE_WHY: Readonly<Record<IncompleteReason, string>> = {
  name_found_in_text: 'Files that are not in this list contain the name.',
  computed_path: 'A file loads a module from a path that the program calculates. `computed_total` counts such files that are not in `check`.',
  name_too_short: 'Atlas did not look for a name of one or two letters.',
  names_not_searched: 'Atlas did not look for all the names.',
  more_names: 'The file exports more than 10 names. Atlas looked for 10 of them.',
  list_capped: 'The list does not show all its files.',
  search_cut: 'Atlas did not examine all files for the name.',
  files_changed: 'Files changed after Atlas read the index. Ask the question again.',
  snapshot_moved: 'The index changed while Atlas made this list. Ask the question again.',
};

export const TEST_NOTES = {
  may_be_missing: 'A test can be missing from this list.',
  not_searched: 'Atlas did not examine all test files.',
} as const;
