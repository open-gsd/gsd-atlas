/**
 * The fixed words of each gap of an answer, and of what a section may miss. Agents read them, so scripts/ste100.test.ts measures them. None holds text of
 * a repository: what a gap is about stands beside the words.
 */
import type { GapCode, IncompleteReason } from './types.ts';

export const GAPS: Readonly<Record<GapCode, string>> = {
  not_found: 'Atlas found no definition and no file with this name.',
  ambiguous: 'More than one definition has this name. The answer shows all of them.',
  capped: 'The answer does not show all results. Ask about a smaller number of symbols or files. If the question has `budget_tokens`, you can give a larger one.',
  depth_zero: 'Atlas did not examine which files use the targets, because the depth is 0.',
  depth_reduced: 'Atlas used a smaller depth than the question gives.',
  no_target: 'Give a symbol in `symbols` or a file in `paths`.',
  not_routed: 'No part of Atlas can give an answer to this question at this time.',
  back_end_failed: 'A part of Atlas could not give an answer to this question. Results can be missing. An empty list does not show that there are no results.',
  back_end_unavailable: 'A part of Atlas that is necessary for this question is not available. An empty list does not show that there are no results.',
  sdk_facts_missing: 'Atlas does not have SDK facts for some of the symbols in `sdk`.',
  stale: 'Atlas has not read all changes to the files. Results can be incorrect or missing. If `about` is a number, Atlas did not read that number of files.',
  needs_symbol: 'Give a symbol. This question is not about a file.',
  precise_tier_missing: 'This list has no compiler facts. Some results can be missing.',
  bad_cursor: 'Atlas did not use `cursor`. Ask the question again without it.',
  list_changed: 'The list changed after the previous page. A result can be missing. Ask the question again without `cursor`.',
  local_calls_missing: 'This list does not show calls to local names of the function. Read the function.',
  pending_answered_by_alpha:
    'Atlas did not ask `codegraph`, because `codegraph` cannot read content that is not written. A different part of Atlas gave the answer.',
  pending_not_read: 'Atlas did not use what `pending` gives for this file. If the file is on disk, the answer uses that file.',
};

/** The line at the top of an answer whose lists of users may miss files (D-15). */
export const INCOMPLETE_LINE = {
  files: 'Files can be missing from `users`, `tests` or `distant`. Examine the text of the files in `check`.',
  no_files: 'Files can be missing from `users`, `tests` or `distant`.',
} as const;

/** Why the line is there, one sentence or two for each reason. */
export const INCOMPLETE_WHY: Readonly<Record<IncompleteReason, string>> = {
  name_found_in_text: 'Some files contain a name of a target, but the lists do not show that they use it.',
  computed_path:
    'A file loads a module from a path that the program calculates. `computed_total` counts the files, not in `check_total`, that have such a path with an unknown end.',
  name_too_short: 'Atlas did not look for a name of one or two letters.',
  names_not_searched: 'Atlas did not look for all the names.',
  more_names: 'A file exports more than 10 names. Atlas looked for 10 of them.',
  list_capped: 'A list does not show all its files.',
  search_cut: 'Atlas did not examine all files for the names.',
  files_changed: 'Files changed after Atlas read the index. Ask the question again.',
  snapshot_moved: 'The index changed while Atlas made the lists. Ask the question again.',
};

export const TEST_NOTES = {
  may_be_missing: 'A test can be missing from this list.',
  not_searched: 'Atlas did not examine all test files.',
} as const;
