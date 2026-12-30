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
  history_cut: 'Atlas does not give the full history. Older commits can be missing, and `total` is `null`.',
  shallow_clone: 'This clone is shallow. Older commits can be missing from the list.',
  history_unavailable: 'git did not give the history of this file. Ask the question again.',
  commit_missing: 'git does not have all commits that this question needs.',
  capped: 'The answer does not show all files, definitions or commits. Ask about a smaller number of files or symbols. A larger `budget_tokens` can show more.',
  symbol_not_found: 'Atlas found no definition with this name.',
  symbol_not_committed: 'The last commit does not have this definition, thus the list is empty. The definition can be new, or its name, type or file can be different.',
  symbol_place_unsure: 'The number of definitions with this name changed after the last commit. The list can be for a different one of them.',
  symbol_unread: 'Atlas could not read the definitions of this file in the last commit. Thus the list is the history of the file.',
  symbol_history_unavailable: 'git did not give the history of the lines of this symbol. Thus the list is the history of the file.',
  name_new: 'This name is new in the oldest commit of the list. For older changes of the same lines, ask about the file in `paths`.',
  // What changed since a commit or since a session began (HIST-02).
  unknown_session: 'Atlas has no recorded start for this session in this worktree. Thus there is no start to compare with. Atlas keeps a start for 30 days. Give a commit in `since`.',
  commit_not_found: 'git does not have this commit. Give a commit of this repository in `since`.',
  session_start_files_unknown:
    'Atlas did not read which files had changes when the session started. Some files in the list can have changes from before the session. A file that went back to its condition at the start commit is not in the list.',
  since_first_seen:
    'Atlas recorded this start at the first event or question of the session for which it had no start. Atlas keeps a start for 30 days. Changes that the session made before the recorded time can be missing from the list.',
  other_line: 'The history of the last commit does not contain the start commit. The list of files shows the differences between the two conditions.',
  merges_not_listed: 'The list of commits does not show merge commits. Some commits of a merged branch can be missing.',
  links_left_out: 'The list does not show links and submodules.',
  excluded_folders: 'Some files of tool and build folders, and files that `.atlasignore` names, can be missing from the list.',
  files_unread: 'Atlas did not read all files in the time for this question. Some changes can be missing from the list.',
  since_unfinished: 'Atlas did not compare all files in the time for this question. An empty list does not show that nothing changed. Ask about a smaller number of files in `paths`.',
  since_no_session: 'Atlas does not know your session. In `since`, give `session:` and the id of the session, or give a commit.',
  since_no_symbols: 'With `since`, Atlas does not read `symbols`. Give files in `paths`.',
  symbols_uncompared: 'Atlas could not compare the definitions of this file.',
  // When a rule or the environment profile changed (HIST-03). With one of these and no list, the history is not known.
  rule_not_found: 'Atlas found no rule with this id. Give the id as a verdict gives it. If a commit removed the rule, ask about its file in `paths`.',
  rule_builtin: 'This rule is a part of Atlas. It changes only with the version of Atlas.',
  rule_not_committed: 'No commit has this rule. Thus Atlas does not know when it changed.',
  rule_ignored: 'git ignores the file of this rule. Thus there is no history of it.',
  rule_shared_not_set: 'Your settings name no shared folder.',
  rule_shared_no_repository: 'Atlas did not read the history of the shared folder. The folder must be the top folder of its own git repository, and not the home folder.',
  rule_shared_unavailable: 'git did not give the history of the shared folder. Examine the folder and its owner.',
  rule_is_draft: 'This rule is a draft. It does not apply.',
  rule_unread: 'Atlas could not read or compare a version of the rule. Thus it does not give the changes of this commit.',
  rule_same: 'This commit did not change a part of the rule.',
} as const satisfies Readonly<Record<string, string>>;

export type HistoryGapCode = keyof typeof HISTORY_GAPS;

/** The words of a gap of `since` where one code has more than one case. `{count}` stands for a number of files. */
export const SINCE_TEXTS = {
  files_counted:
    'When the session started, {count} files had changes, and Atlas did not keep their names. Some files in the list can have changes from before the session. A file that went back to its condition at the start commit is not in the list.',
  nothing_to_compare: 'When the session started, the branch had no commit, and Atlas did not keep the files. Thus there is no start to compare with.',
  start_commit_gone: 'git does not have the commit of the start of this session at this time. Give a commit in `since`.',
  commits_capped: 'The list does not show all commits. It shows a maximum of 10, the newest first.',
  commits_unread: 'git did not give all commits between the two conditions. Ask the question again.',
  symbols_capped: 'The answer gives definitions for only some of the files. Ask about a smaller number of files in `paths`.',
  names_capped: 'The answer does not show all definitions of this file.',
} as const satisfies Readonly<Record<string, string>>;

/** The words of a gap of a rule's history that name a value. `{version}` stands for the version of Atlas that runs. */
export const RULE_TEXTS = {
  no_profile: 'The working tree and the last commit have no environment profile. If a commit removed it, ask about `okf/atlas/environment-profile.md` in `paths`.',
  builtin_version: 'This rule is a part of Atlas. It changes only with the version of Atlas. Atlas {version} runs at this time.',
} as const satisfies Readonly<Record<string, string>>;

/** Why a `cursor` is refused. Nothing of the cursor is repeated. */
export const CURSOR_REFUSED = 'Atlas cannot use this `cursor` for this question. Ask the question again without it.';
