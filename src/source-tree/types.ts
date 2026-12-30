import type { Diagnostic } from '../facts/index.ts';
import type { KeptHashes } from './kept-hashes.ts';

/** Diagnostic codes a snapshot reports for paths it could not hash. */
export const SOURCE_TREE_CODES = {
  /** The path cannot go through the line-oriented batch (newline, carriage return, leading double quote, unsafe segments). */
  unhashablePath: 'unhashable_path',
  /** Listed by git but absent from disk: deleted, or outside a sparse checkout. */
  missingOnDisk: 'missing_on_disk',
  /** A symbolic link; Source Tree never follows links out of the worktree. */
  symlinkSkipped: 'symlink_skipped',
  /** A submodule or nested repository (mode 160000 or a directory entry). */
  gitlinkSkipped: 'gitlink_skipped',
  /** `hash-object` did not return exactly one id per input path. */
  hashOutputMismatch: 'hash_output_mismatch',
  /** Source set (LNG-05): git marks the file `linguist-generated`. */
  generatedSkipped: 'generated_skipped',
  /** Source set (LNG-05): git marks the file `linguist-vendored`. */
  vendoredSkipped: 'vendored_skipped',
  /** Source set (LNG-05): a NUL byte in the first 8 KB. */
  binarySkipped: 'binary_skipped',
  /** Source set (LNG-05): the content is a Git LFS pointer, not the file. */
  lfsPointerSkipped: 'lfs_pointer_skipped',
  /** Source set (LNG-05): no loaded module claims the extension. Info, one aggregated count rather than one per file. */
  extensionNotClaimed: 'extension_not_claimed',
  /** Source set (LNG-05): the file is larger than the byte cap. */
  sourceTooLarge: 'source_too_large',
  /** History (STO-09): the commit, or an object it needs, is not in this repository (an unknown revision, a shallow clone). */
  commitNotFound: 'commit_not_found',
  /** Index exclusions (quick task 261021-re7): files left out by the built-in tooling and build-output defaults. One pathless info note with a count. */
  excludedByDefaults: 'index_excluded_by_defaults',
  /** Index exclusions: files left out by the repository's `.atlasignore`. One pathless info note with a count. */
  excludedByAtlasignore: 'index_excluded_by_atlasignore',
  /** Index exclusions: a `.atlasignore` was not used (too large in total, not valid text, or not a regular file). One pathless warning. */
  atlasignoreUnusable: 'atlasignore_unusable',
  /** A look was to keep file hashes and could not: git does not tell what they depend on. One pathless info note. */
  hashesNotKept: 'hashes_not_kept',
  /** git ran and would not list the worktree: it cannot read the worktree's index (MAP-14). */
  indexUnreadable: 'git_index_unreadable',
  /** git could not be used for the worktree for any other reason, such as a git that does not start (MAP-14). */
  gitUnavailable: 'git_unavailable',
} as const;

/** Thrown for failures that make a result untrustworthy (a failed git command, a hash batch that does not line up). */
export class SourceTreeError extends Error {
  /** A stable machine-readable code: a {@link SOURCE_TREE_CODES} value, `git_failed` or `invalid_argument`. */
  readonly code: string;
  /** Present where the failed command tells that git cannot read the worktree's index. */
  readonly unreadable?: typeof SOURCE_TREE_CODES.indexUnreadable;

  constructor(code: string, message: string, unreadable?: typeof SOURCE_TREE_CODES.indexUnreadable) {
    super(message);
    this.name = 'SourceTreeError';
    this.code = code;
    if (unreadable !== undefined) this.unreadable = unreadable;
  }
}

/**
 * How many files the index exclusions removed from git's own list (quick task 261021-re7). A file both rules would remove
 * counts as removed by the defaults. Counts only: no path is ever kept.
 */
export interface ExclusionCounts {
  /** Files (tracked or untracked) left out by the built-in tooling and build-output defaults. */
  readonly byDefaults: number;
  /** Files left out by the repository's `.atlasignore` and by nothing else. */
  readonly byAtlasignore: number;
}

/** What a look that has a time of its own could not do (plan 06-12). */
export interface LookResult {
  /**
   * The paths git did not finish hashing within their share of the look's time, sorted; they are not in `files`. Absent
   * when there is none, and for a tree that keeps no hashes.
   */
  readonly slowPaths?: readonly string[];
}

/** What a snapshot found. */
export interface SnapshotResult extends LookResult {
  /**
   * Repo-relative POSIX path to git blob id (lowercase hex: 40 characters in a SHA-1 repository, 64 in a
   * SHA-256 one; never assume 40). The id is of the working-tree content after git's own line-ending
   * conversion, so it equals the blob id git would store for that file.
   */
  readonly files: ReadonlyMap<string, string>;
  /**
   * One entry per path that was skipped, with a {@link SOURCE_TREE_CODES} code and the path as subject; then, without a
   * subject, at most the three exclusion notes (`index_excluded_by_defaults`, `index_excluded_by_atlasignore` when their
   * count is above zero, `atlasignore_unusable` when a `.atlasignore` could not be used), in that order. A look that
   * was to keep hashes and could not ends the list with `hashes_not_kept`.
   */
  readonly diagnostics: Diagnostic[];
  /** The files the built-in defaults and `.atlasignore` left out of `files`. */
  readonly excluded: ExclusionCounts;
}

/** What {@link SourceTree.hashPaths} found: the same shape as a snapshot, for only the paths asked for. */
export interface HashPathsResult extends LookResult {
  /** Repo-relative POSIX path to git blob id, for every requested path that could be hashed, sorted by path. */
  readonly files: ReadonlyMap<string, string>;
  /** One entry per requested path that was left out, with a {@link SOURCE_TREE_CODES} code and the path as subject. */
  readonly diagnostics: Diagnostic[];
}

/** One worktree of a repository, as `git worktree list --porcelain -z` reports it. */
export interface WorktreeInfo {
  /** Canonical real path; a directory that no longer exists keeps the path git reports and is `prunable`. */
  readonly path: string;
  /** The checked-out commit, or null for a bare repository or a branch with no commits yet. */
  readonly head: string | null;
  /** The short branch name (`main`, not `refs/heads/main`), or null when detached or bare. */
  readonly branch: string | null;
  readonly detached: boolean;
  readonly bare: boolean;
  readonly locked: boolean;
  readonly prunable: boolean;
}

/** What {@link SourceTree.readText} found. A bad path is an answer, never a throw. */
export type ReadTextResult =
  | { readonly kind: 'ok'; readonly text: string }
  | { readonly kind: 'missing' }
  | { readonly kind: 'escape' }
  | { readonly kind: 'not_file' }
  | { readonly kind: 'too_large' };

/** How a {@link SourceTree.listDirectory} request ended. A bad path is an answer, never a throw. */
export type DirectoryStatus = 'ok' | 'missing' | 'not_directory' | 'escape';

/** What {@link SourceTree.listDirectory} found. */
export interface DirectoryListing {
  readonly status: DirectoryStatus;
  /** The regular files directly inside the directory, sorted by code unit, at most the cap; empty unless `status` is `ok`. */
  readonly names: readonly string[];
  /** The directory's modification time in milliseconds (0 unless `status` is `ok`); it moves when an entry is added, removed or renamed. */
  readonly mtimeMs: number;
  /** True when the directory holds more names than the cap, or more entries than the bounded scan looks at. */
  readonly truncated: boolean;
  /** Set only when the caller's remembered `ifMtimeMs` still equals the directory's: `names` is then empty because nothing changed. */
  readonly unchanged?: true;
}

/** Options of {@link SourceTree.listDirectory}. */
export interface ListDirectoryOptions {
  /** The most names returned (default 5000, the approved `adr.listMaxEntries`). A whole number of at least 1. */
  readonly maxEntries?: number;
  /** The `mtimeMs` of an earlier listing the caller kept: when the directory still has it, the answer is `unchanged` and costs one stat. */
  readonly ifMtimeMs?: number;
}

/** The linguist attributes git reports for one path; `unset`, `unspecified` and `false` all mean off. */
export interface PathAttributes {
  readonly generated: boolean;
  readonly vendored: boolean;
}

/** What {@link SourceTree.sourceSet} keeps and why it drops the rest. */
export interface SourceSetOptions {
  /** Extensions a loaded module claims: lower-case, with the dot (`.ts`). Matched case-insensitively on the last path segment. */
  readonly extensions: readonly string[];
  /** Files larger than this many bytes are dropped with `source_too_large`. */
  readonly maxBytes: number;
  /**
   * An answer of {@link SourceTree.pathAttributes} to use instead of asking git again. It is an optimisation and
   * nothing more: an entry is used as given (even an all-false one), and a path the files include that the map lacks
   * is still asked for, so a partial map changes the number of git runs, never the result.
   */
  readonly attributes?: ReadonlyMap<string, PathAttributes>;
}

export interface SourceSetResult {
  /** The surviving path to blob id entries (ids as given), sorted by path in code-unit order. */
  readonly files: ReadonlyMap<string, string>;
  /**
   * One diagnostic per dropped file (its path as subject, a {@link SOURCE_TREE_CODES} code), plus at most one
   * leading `extension_not_claimed` info with the count of paths no module claims. Sorted by path.
   */
  readonly skipped: readonly Diagnostic[];
}

/** One blob of a commit's tree, as `git ls-tree` reports it. */
export interface TreeEntry {
  /** Repo-relative POSIX path, verbatim. */
  readonly path: string;
  /** The git file mode as printed (`100644`, `100755`); links and submodules are never entries. */
  readonly mode: string;
  /** Always `blob` for an entry; other object types are skipped with a diagnostic. */
  readonly type: string;
  /** The blob id (40 hex characters in a SHA-1 repository, 64 in a SHA-256 one). */
  readonly oid: string;
}

/** What {@link SourceTree.listTree} found. */
export interface ListTreeResult {
  /** Every blob of the commit's tree (executables included), sorted by path in code-unit order. */
  readonly entries: readonly TreeEntry[];
  /** One entry per skipped path: `symlink_skipped` for a link, `gitlink_skipped` for a submodule. */
  readonly diagnostics: Diagnostic[];
}

/** What {@link SourceTree.readMany} and {@link SourceTree.readBlobs} found. */
export interface ReadManyResult {
  /** Every requested path or blob id (once) to its bytes, or null when there is no such blob or it could not be used. */
  readonly blobs: ReadonlyMap<string, Uint8Array | null>;
  /** `source_too_large` for a blob over the cap and `unhashable_path` for a name that cannot ride the batch. */
  readonly diagnostics: Diagnostic[];
}

/** What {@link SourceTree.listStaged} found in the index. */
export interface StagedListing {
  /**
   * Repo-relative POSIX path, verbatim, to the blob id the index holds for it, sorted by path in code-unit order. A file
   * only marked with `git add -N` (intent to add) is listed with the id of the empty blob.
   */
  readonly entries: ReadonlyMap<string, string>;
  /** The paths an unresolved merge left in the index, sorted; they have no one staged content and are not in `entries`. */
  readonly conflicted: readonly string[];
  /** `symlink_skipped` for a link and `gitlink_skipped` for a submodule, sorted by path; neither is in `entries`. */
  readonly diagnostics: Diagnostic[];
}

/** Where git takes a worktree's hooks from. */
export interface HooksPath {
  /** Absolute, with links followed as far as the path exists; the directory itself may not exist. */
  readonly dir: string;
  /** True when it is not `<common dir>/hooks`: a `core.hooksPath` of the repository, the user or the system names it. */
  readonly configured: boolean;
}

/** Which repository this is, stable across clones' checkouts of the same history at the same git directory. */
export interface SourceTreeIdentity {
  /**
   * The smallest object id among the root commits reachable from HEAD (the same set of roots always gives the same
   * id, whatever order git prints them in), or null for a repository with no commits.
   */
  readonly rootCommit: string | null;
  /** 16 hex characters of sha256(rootCommit, newline, real path of the common git directory). */
  readonly storeId: string;
  /** The canonical real path of the repository's common git directory (shared by every linked worktree); the store lives under it. */
  readonly commonDir: string;
}

/** What one look at a working tree brings to the tree it reads through; see {@link SourceTree.during}. */
export interface SourceTreeLook {
  /** Raised when the look is over, at its deadline or at its end. */
  readonly signal: AbortSignal;
  /** The hashes to use again and to add to. Without it every listed file is hashed, as ever. */
  readonly kept?: KeptHashes;
  /**
   * How many milliseconds of the look are left. With it, and `kept`, each batch that is hashed has a share of that time,
   * and a file git does not finish within its share is in `slowPaths` and keeps nobody else from being hashed.
   */
  timeLeft?(): number;
}

/** One commit of a history. It names no person: no author and no committer. */
export interface PastCommit {
  /** The full commit id (40 hex characters in a SHA-1 repository, 64 in a SHA-256 one). */
  readonly id: string;
  /** The committer's date in ISO 8601 form, as git prints it. */
  readonly date: string;
  /**
   * The subject as git gives it (`%s`): the first paragraph of the message with its lines joined by a space, so not always
   * its first line. Empty for a commit without a message. It is text that anybody who committed has written.
   */
  readonly subject: string;
}

/** What {@link SourceTree.timeline} is asked. */
export interface TimelineQuestion {
  /** The full id of the commit whose history is asked for; never the name of a branch or a tag. */
  readonly commit: string;
  /** Repo-relative POSIX path, taken by its letters: no pattern and no pathspec magic. */
  readonly path: string;
  /** With it, the history of these lines of the file as it is in `commit` (1 is the first line, both are included). */
  readonly span?: { readonly start: number; readonly end: number };
  /** The most commits in the answer: 1 to `TIMELINE_LIMITS.commits`. */
  readonly limit: number;
}

/** What {@link SourceTree.timeline} found. It is kept and given again, so nothing may change it. */
export interface Timeline {
  /** The commits that changed the file or the lines, newest first, in git's order. */
  readonly commits: readonly PastCommit[];
  /**
   * True when git's output ended within the limit, false when more commits were left out, or when Atlas could not tell
   * how far back the file goes and left out what is not certain. True does NOT say that nothing
   * came before the oldest commit of the list: git follows a rename by how alike the two files are, so a repository with a
   * very small `diff.renameLimit` can end a history at a rename with edits, and a shallow clone ends where it was cut. An
   * answer in words must not claim more than git gave.
   */
  readonly ended: boolean;
}

/** One file that a commit of the walk changed. A link and a submodule are not files, as in {@link SourceTree.listTree}. */
export interface ChangedFile {
  /** Repo-relative POSIX path, verbatim. */
  readonly path: string;
  /** Added, modified (its content or its mode) or deleted. A rename is a deleted path and an added one. */
  readonly status: 'A' | 'M' | 'D';
  /** The blob id before the commit, or null when the path was no file then. */
  readonly before: string | null;
  /** The blob id after the commit, or null when the path is no file any more. */
  readonly after: string | null;
}

/**
 * One commit of the walk, with what it changed against its parent. A first commit has every file as added, and so does
 * the oldest commit of a shallow clone, whose parents git does not have.
 */
export interface WalkedCommit extends PastCommit {
  /** In git's order, by path. Empty for a commit that changed no file. */
  readonly files: readonly ChangedFile[];
}

/** What {@link SourceTree.walk} is asked. */
export interface WalkQuestion {
  /** The full id of the commit to start at. */
  readonly commit: string;
  /** With it, at most this many commits: 1 to 999,999. */
  readonly limit?: number;
}

/**
 * The Source Tree seam: everything the rest of the system learns from git and the file system.
 *
 * `snapshot` takes the worktree directory to scan; the other methods act on the tenant's repository
 * (the `repoDir` the tree was created for), because one repository and all its linked worktrees share
 * one object database.
 *
 * Arguments that could be read as git options (a hash or commit starting with `-`) or that cannot be a
 * path (NUL) never reach git: `hasObject` answers false for a malformed id and `read` throws a
 * {@link SourceTreeError} with code `invalid_argument`.
 */
export interface SourceTree {
  /**
   * This tree for one look at a working tree (plan 05-69). Every git process that a method of the view starts is ended
   * when the look's signal is raised, none starts after that, and a method that needs git then rejects. The tree itself
   * is not changed.
   */
  during(look: SourceTreeLook): SourceTree;
  /**
   * Hashes the files of `worktree` that git lists (tracked, plus untracked and not ignored), less what the index
   * exclusions remove (quick task 261021-re7): the built-in tooling and build-output defaults (`INDEX_DEFAULT_EXCLUDES`,
   * untracked files always, tracked files only for the entries measured safe) and the repository's `.atlasignore`
   * (evaluated by git apart from `.gitignore` and intersected with it, so it can only shrink the list). The result
   * counts what was removed by each cause (`excluded`) and says so in pathless notes. One batched hash call.
   */
  snapshot(worktree: string): Promise<SnapshotResult>;
  /**
   * Hashes only `paths` (repo-relative POSIX) of `worktree`: duplicates are hashed once, the clean filters and
   * line-ending rules git would apply are applied, and a path that is absent, a link, a directory or cannot ride
   * the line-oriented batch is left out with a coded diagnostic while the rest are still hashed. The real
   * implementation starts git twice however many paths there are (enumerate filter drivers, one batched hash)
   * and not at all when nothing can be hashed. It hashes what it is asked to: it does NOT consult ignore rules,
   * so a caller holding watcher paths must drop ignored ones first (T-02-14).
   */
  hashPaths(worktree: string, paths: readonly string[]): Promise<HashPathsResult>;
  /**
   * The subset of `paths` (repo-relative POSIX), by exact name, that git lists as tracked or as untracked and not
   * ignored, less what the index exclusions remove: the one thing the Indexer needs to know before it hashes a watcher
   * path (T-02-14), with the same verdicts as {@link SourceTree.snapshot}. The real tree runs two concurrent `git
   * ls-files` listings (git's own list with the built-in defaults as constant `--exclude` values, and the tracked paths
   * the tracked defaults remove) and, only when a usable `.atlasignore` is listed, two more that apply it. None has a
   * pathspec or anything on stdin, and the listings are filtered in process by string equality, so no name a repository
   * or a watcher supplied ever reaches git (a name can never be read as an option, a pattern or a magic pathspec). It
   * says nothing about whether the file exists or what kind it is: a gitlink is named by the listing, and so is a
   * nested repository (as `dir/`, which no file is named), so the caller tests that the path is a regular file. No git
   * at all for an empty list. A path that is not repo-relative (absolute, a `..` segment, NUL, empty) rejects with
   * `invalid_argument` before git starts. A failed first-stage listing rejects with `git_failed`; a failed second
   * stage falls back to the first stage's answer.
   */
  unignoredPaths(worktree: string, paths: readonly string[]): Promise<ReadonlySet<string>>;
  /**
   * Every name that {@link SourceTree.unignoredPaths} would accept, from the same listings: the files of `worktree` by
   * name, without a hash and without a look at any of them.
   */
  listPaths(worktree: string): Promise<ReadonlySet<string>>;
  /**
   * The `linguist-generated` and `linguist-vendored` attributes of `paths` from ONE `git check-attr` run, for the
   * paths `hashPaths` would hash: the same vetting by name and by lstat, so a missing path, a directory, a link or a
   * name that cannot ride the batch gets no entry and starts no git (none at all when nothing is left). Every path it
   * asked git about has an entry, an all-false one included. It lets a caller ask while the clean filters are being
   * enumerated and hand the answer to `sourceSet` (`SourceSetOptions.attributes`).
   */
  pathAttributes(worktree: string, paths: readonly string[]): Promise<ReadonlyMap<string, PathAttributes>>;
  /**
   * The files of `files` (a snapshot or hashPaths result, so never an ignored one) that are source (LNG-05): a
   * claimed extension, not `linguist-generated` or `linguist-vendored`, not binary, not a Git LFS pointer and
   * not over `options.maxBytes`. One batched `check-attr` run at most; no git at all when nothing is left to ask.
   */
  sourceSet(worktree: string, files: ReadonlyMap<string, string>, options: SourceSetOptions): Promise<SourceSetResult>;
  /**
   * Every worktree of the repository (the main one first), from one `git worktree list --porcelain -z` run.
   * Needs git 2.36 or newer for `-z`; an older git makes this throw `git_failed` naming that version.
   */
  worktrees(): Promise<readonly WorktreeInfo[]>;
  /**
   * The text of `path` inside `worktree`, only if it stays inside after realpath, is a regular non-link file and
   * is at most `options.maxBytes` (default 2 MiB). A leading BOM and CRLF are kept as they are. Never throws for
   * bad input or bad content: see {@link ReadTextResult}.
   */
  readText(worktree: string, path: string, options?: { readonly maxBytes?: number }): Promise<ReadTextResult>;
  /**
   * The names of the regular files directly inside `dir` (repo-relative, POSIX) of `worktree` (plan 03-28, D-20: the ADR
   * directory). The path is confined like {@link SourceTree.readText}'s: one that is absolute, drive-relative, empty, holds NUL or
   * a `..` segment, or whose real path (links followed) leaves the worktree, is `escape` and nothing is read. A link among the
   * entries is never followed and never listed; a name with a line break or NUL, or that starts with a dash, is left out. Only
   * names come back, never file content. The scan looks at a bounded number of entries and sets `truncated` when it stopped
   * early or the cap cut the sorted list. It starts no git process. Never throws for a bad path or an unreadable directory.
   */
  listDirectory(worktree: string, dir: string, options?: ListDirectoryOptions): Promise<DirectoryListing>;
  /** True when the object database holds the object. False for an unknown or malformed id. */
  hasObject(hash: string): Promise<boolean>;
  /**
   * The ids of `hashes` the object database holds, from one `git cat-file --batch-check` run; no git at all when
   * there is no well-formed id. An unknown or malformed id is left out. A git run that cannot be started or does not
   * finish throws `git_failed`; one that ends with an error gives an empty set, as `hasObject` says false then.
   */
  hasObjects(hashes: readonly string[]): Promise<ReadonlySet<string>>;
  /**
   * The bytes of `path` at `commit`, or null when the commit has no such blob. A blob over `options.maxBytes`
   * (default 2 MiB) throws {@link SourceTreeError} with code `source_too_large`; the real tree stops git one byte
   * past the cap, so an oversize blob is never buffered whole.
   */
  read(commit: string, path: string, options?: { readonly maxBytes?: number }): Promise<Uint8Array | null>;
  identity(): Promise<SourceTreeIdentity>;
  /**
   * The full commit id `rev` names, or null when no commit does. A revision that git could read as an option
   * (leading dash), or that holds NUL or a line break, throws `invalid_argument` before git starts.
   */
  resolveCommit(rev: string): Promise<string | null>;
  /**
   * Every blob of `commit`'s tree from one `git ls-tree -r -z --full-tree` run: git objects only, never the
   * working tree. Links and submodules are left out with a diagnostic. An unknown commit throws
   * {@link SourceTreeError} with code `commit_not_found`.
   */
  listTree(commit: string): Promise<ListTreeResult>;
  /**
   * The bytes of `paths` at `commit`, parsed binary-safely. The real tree first runs `git cat-file --batch-check`
   * (sizes only), then `git cat-file --batch` for the blobs at or under the cap alone, with an output cap that
   * follows their sizes; no git at all for an empty list and only the size check when nothing is selected. A
   * missing path is null; a blob over `options.maxBlobBytes` (default 2 MiB) is null with `source_too_large`
   * and a path that cannot ride the line-oriented batch is null with `unhashable_path`.
   * An unknown commit throws `commit_not_found`.
   */
  readMany(commit: string, paths: readonly string[], options?: { readonly maxBlobBytes?: number }): Promise<ReadManyResult>;
  /**
   * What is staged in `worktree`, from one `git ls-files -s -z --cached` run: the index only, never the working tree.
   * `options.indexFile` names another index to list, as git does for a pre-commit hook in `GIT_INDEX_FILE` (a temporary
   * one for `git commit -a` and `git commit <path>`); a relative one is taken from the worktree. It must be a file in
   * the worktree's own git directory, links followed, and have no `..` segment, or the call throws `invalid_argument`
   * before git starts. `worktree` must then be the root of the worktree. A name that is not valid UTF-8 comes back with
   * U+FFFD, as in a snapshot.
   */
  listStaged(worktree: string, options?: { readonly indexFile?: string }): Promise<StagedListing>;
  /**
   * The commit two full commit ids last had in common, from one `git merge-base` run: where a branch started from, so a
   * comparison with it names only what the branch added. An ancestor of the other is its own answer; unrelated histories
   * (or a shallow clone that cuts before the split) give null. Where histories crossed and there are several, git's first.
   * Anything but 40 or 64 lowercase hex characters throws `invalid_argument` before git starts; a commit that is not
   * in the repository is `git_failed`.
   */
  mergeBase(a: string, b: string): Promise<string | null>;
  /**
   * The hooks directory of `worktree` (its root), from `git rev-parse --git-path hooks`, the one git run that does not
   * switch the hooks path off, and `--git-common-dir`. Neither runs a hook. Null when git cannot say (no repository
   * there, or a configuration it rejects): that is not "there is no hook", so a caller must change nothing then.
   */
  hooksPath(worktree: string): Promise<HooksPath | null>;
  /**
   * The bytes of blobs by id, keyed by the id, read as {@link SourceTree.readMany} reads them: sizes first, then only
   * the blobs at or under `options.maxBlobBytes` (default 2 MiB). An id that names no blob is null; a blob over the cap
   * is null with `source_too_large` and the id as subject. No git at all for an empty list. An id that is not 40 or 64
   * lowercase hex characters throws `invalid_argument` before git starts.
   */
  readBlobs(blobs: readonly string[], options?: { readonly maxBlobBytes?: number }): Promise<ReadManyResult>;
  /**
   * The commits that changed a file, or a line range of it, on the way to `question.commit`, newest first and across
   * renames (HIST-04), from one `git log` run in `worktree`. A file or a line range that no commit touched, and a path
   * that the commit never had, give an empty list. A file that was deleted keeps its history; a line range of a path that
   * `commit` does not have is empty.
   *
   * A commit never changes, so an answer is kept in memory (never on disk) by commit, path, span and limit, and the same
   * question starts no git again; at most `TIMELINE_LIMITS.kept` answers are kept. Equal questions that run at the same
   * time share one git run. A stop of one caller ends that run only when nobody else waits for it, and keeps nothing.
   *
   * Throws {@link SourceTreeError}: `invalid_argument` before git starts, `commit_not_found`, or `git_failed` when git
   * fails, takes longer than `TIMELINE_LIMITS.waitMs`, or prints a record that is not whole.
   */
  timeline(worktree: string, question: TimelineQuestion): Promise<Timeline>;
  /**
   * `question.commit` and the commits before it that are not merges, newest first in git's order, each with the blob ids
   * of every file before and after (HIST-04). The one reading of past commits: there is no other walk. It is read from one
   * `git log` as a stream, one commit after the other, and nothing of it is kept. The caller sets the pace: at most about
   * 1 MiB of git's output waits for it, and git waits beyond that, so memory does not grow with the history. git has no
   * time limit here. Leaving a `for await` ends git before the loop is left; a caller that takes the walk by hand has to
   * call `return()` if it stops early, or git stays.
   *
   * The iteration throws {@link SourceTreeError}: `invalid_argument` before git starts, `commit_not_found`, or
   * `git_failed` when git fails, the look is over or the output is cut; a commit that was not read whole is never given.
   */
  walk(worktree: string, question: WalkQuestion): AsyncIterable<WalkedCommit>;
}

/**
 * A repository as data, from which the fake derives and from which the contract suite realises a real
 * temporary repository. `committed` is the single commit's files, `working` overrides it in the working
 * tree (a string edits or adds a file, `null` deletes a tracked one) and `ignored` lists repo-relative
 * paths (a trailing `/` makes a directory) that untracked-file listing leaves out.
 */
export interface SourceTreeWorld {
  readonly committed: Readonly<Record<string, string>>;
  readonly working: Readonly<Record<string, string | null>>;
  readonly ignored: readonly string[];
  /**
   * `linguist-generated` / `linguist-vendored` per exact repo-relative path: `true` sets it, `false` sets it
   * explicitly off (`-linguist-generated`), absent leaves it unspecified. The real harness writes these to
   * `.git/info/attributes`, so they never appear in a snapshot.
   */
  readonly attributes?: Readonly<Record<string, { readonly generated?: boolean; readonly vendored?: boolean }>>;
  /**
   * What `worktrees()` returns from the fake. Absent: one main worktree on `main` at the fake's HEAD. The real
   * harness does not realise this field (the contract never sets it); linked worktrees are exercised against git
   * directly in the real-only tests.
   */
  readonly worktrees?: readonly WorktreeInfo[];
  /**
   * The history (oldest first): each element is the complete file map of one commit. Absent: one commit made of
   * `committed`. HEAD is the last element; when present, `committed` should equal it. `HEAD~N` addresses earlier ones.
   * The real harness commits them with the messages `initial`, `commit 2`, `commit 3` and so on (a branch's commits
   * with `<name> 0`, `<name> 1`), all with the date `2026-01-01T00:00:00Z`, and the fake says the same of its commits.
   */
  readonly commits?: readonly Readonly<Record<string, string>>[];
  /**
   * File modes of entries in the LAST commit that are not plain files: `symlink` (the content is the link target),
   * `executable` (mode 100755) and `gitlink` (a submodule; the content is ignored). Realised in the real harness
   * through the index, so it needs no file-system privileges.
   */
  readonly modes?: Readonly<Record<string, 'symlink' | 'executable' | 'gitlink'>>;
  /**
   * What is staged on top of the last commit: a string stages that content (a change or an addition), `null` stages a
   * deletion. Absent: the index holds the last commit. Realised in the real harness through the index alone, so it says
   * nothing about the working tree; it is read by `listStaged` and `readBlobs` only.
   */
  readonly staged?: Readonly<Record<string, string | null>>;
  /**
   * Side branches by name. `from` is the index in the history that the branch starts at, or null for a history of its
   * own; `commits` are the complete file maps of the branch's commits, oldest first, with flat file names. The real
   * harness realises them with plumbing alone, so no working tree or index is touched.
   */
  readonly branches?: Readonly<Record<string, { readonly from: number | null; readonly commits: readonly Readonly<Record<string, string>>[] }>>;
}
