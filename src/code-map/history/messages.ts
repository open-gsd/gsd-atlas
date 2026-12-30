/**
 * The fixed words of the history of a file or a symbol. Agents read them, so scripts/ste100.test.ts measures them. None
 * holds text of a repository: what a gap is about stands beside the words.
 *
 * No sentence says that a commit made a file: the history of git can end before the file did.
 */
export const HISTORY_GAPS = {
  no_target: 'Give a symbol in `symbols` or a file in `paths`.',
  outside_repository: 'This path is not in the repository.',
  folder: 'This path is a folder. Give a file.',
  line_not_used: 'Atlas did not use the line number. The list shows the commits of the full file.',
  no_commit: 'This branch has no commit.',
  not_committed: 'The last commit does not have this file, and Atlas found no commit for it. If the file has a new name, ask about the old path.',
  no_history: 'Atlas found no commit for this path.',
  removed_by_commit: 'The last commit does not have this file. The list shows the commits of this path.',
  uncommitted_changes: 'This file has changes that are not committed. The list does not show these changes.',
  not_in_working_tree: 'The working tree does not have this file. The list shows only committed changes.',
  history_cut: 'Atlas does not read all commits of this history. The list does not go to its end, and `total` is `null`.',
  shallow_clone: 'This clone is shallow. Older commits can be missing from the list.',
  history_unavailable: 'git did not give the history of this file. Ask the question again.',
  commit_missing: 'git does not have all commits that this question needs.',
  capped: 'The answer does not show all files or definitions. Ask about a smaller number of them.',
  symbol_not_found: 'Atlas found no definition with this name.',
  symbol_not_committed: 'The last commit does not have this definition, thus the list is empty. The definition is new, or it has a new name that is not committed.',
  symbol_place_unsure: 'The number of definitions with this name changed after the last commit. The list can be for a different one of them.',
  symbol_unread: 'Atlas could not read the definitions of this file in the last commit. Thus the list is the history of the file.',
  symbol_history_unavailable: 'git did not give the history of the lines of this symbol. Thus the list is the history of the file.',
  name_new: 'This name is new in the oldest commit of the list. For older changes of the same lines, ask about the file in `paths`.',
} as const satisfies Readonly<Record<string, string>>;

export type HistoryGapCode = keyof typeof HISTORY_GAPS;

/** Why a `cursor` is refused. Nothing of the cursor is repeated. */
export const CURSOR_REFUSED = 'Atlas cannot use this `cursor` for this question. Ask the question again without it.';
