/**
 * The files of a working tree as they are now, beside those of the commit it has checked out. A session's start is noted
 * from this, and a comparison with a commit or with that start reads it.
 */
import type { SourceTree } from '../../source-tree/index.ts';

export type WorkingTree = Pick<SourceTree, 'snapshot' | 'worktrees' | 'listTree' | 'hashPaths'>;

export interface Working {
  /** Path to blob id of each file that is there now. */
  readonly files: ReadonlyMap<string, string>;
  /** Path to blob id of each file of the commit that is checked out. */
  readonly committed: ReadonlyMap<string, string>;
  /** Files that git did not read in the time of the look: nothing is known of them. */
  readonly unread: ReadonlySet<string>;
  /** True when the working tree or the commit holds a link or a submodule, which are no files here. */
  readonly links: boolean;
  /** True when the index exclusions left files out of the look. */
  readonly excluded: boolean;
}

const LINKS: ReadonlySet<string> = new Set(['symlink_skipped', 'gitlink_skipped']);

/** The commit that `worktree` has checked out; null for a branch without commits. */
export async function headOf(tree: Pick<SourceTree, 'worktrees'>, worktree: string): Promise<string | null> {
  return (await tree.worktrees()).find((each) => each.path === worktree)?.head ?? null;
}

/**
 * The files of `worktree` now and those of `head`. A file of the commit, or one of `also`, that the look does not list and
 * that is on disk, such as a tracked file of an excluded folder, is hashed too.
 */
export async function workingFiles(tree: WorkingTree, worktree: string, head: string | null, also: Iterable<string> = []): Promise<Working> {
  const [snapshot, commit] = await Promise.all([tree.snapshot(worktree), head === null ? undefined : tree.listTree(head)]);
  const files = new Map(snapshot.files);
  const committed = new Map((commit?.entries ?? []).map((entry) => [entry.path, entry.oid]));
  const unread = new Set(snapshot.slowPaths);
  const unlisted = [...new Set([...committed.keys(), ...also])].filter((path) => !files.has(path) && !unread.has(path));
  if (unlisted.length > 0) {
    const present = await tree.hashPaths(worktree, unlisted);
    for (const [path, blob] of present.files) files.set(path, blob);
    for (const path of present.slowPaths ?? []) unread.add(path);
  }
  return {
    files,
    committed,
    unread,
    links: [...snapshot.diagnostics, ...(commit?.diagnostics ?? [])].some((note) => LINKS.has(note.code)),
    excluded: snapshot.excluded.byDefaults + snapshot.excluded.byAtlasignore > 0,
  };
}

/** The paths whose content differs between two states, in path order, with the hash in `to`; empty where `to` has none. */
export function differences(from: ReadonlyMap<string, string>, to: ReadonlyMap<string, string>): Array<{ path: string; hash: string }> {
  const paths = [...new Set([...from.keys(), ...to.keys()])].filter((path) => from.get(path) !== to.get(path));
  return paths.sort().map((path) => ({ path, hash: to.get(path) ?? '' }));
}
