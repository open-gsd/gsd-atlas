/**
 * Path rules for names that arrive from outside the Indexer (watcher events, `fresh` arguments from agents).
 * A path is repo-relative, POSIX, free of NUL, and never climbs out of the worktree.
 */
import fs from 'node:fs';
import path from 'node:path';
import { isInside } from '../facts/index.ts';

/** True for a non-empty string that is not absolute, holds no NUL and has no `..` segment (either separator). */
export function isRepoRelative(rel: unknown): rel is string {
  if (typeof rel !== 'string' || rel === '' || rel.includes('\0')) return false;
  if (rel.startsWith('/') || rel.startsWith('\\') || /^[A-Za-z]:/.test(rel)) return false;
  return !rel.split(/[\\/]/).includes('..');
}

/** The real path of a worktree root, or undefined when it cannot be resolved. Compare paths through this, never raw strings. */
export async function realRoot(worktree: string): Promise<string | undefined> {
  try {
    return await fs.promises.realpath(worktree);
  } catch {
    return undefined;
  }
}

/**
 * True when `rel` (already checked with {@link isRepoRelative}) stays inside the worktree after symlinks are
 * resolved: the real path of the file if it exists, otherwise of its nearest existing parent directory. A file that
 * does not exist yet (a new file an agent just wrote and a watcher has not reported) is therefore fine, and a link
 * that points out of the worktree is not.
 */
export async function staysInside(rootReal: string, rel: string): Promise<boolean> {
  let probe = path.join(rootReal, rel);
  for (;;) {
    try {
      return isInside(rootReal, await fs.promises.realpath(probe));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') return false;
      const parent = path.dirname(probe);
      if (parent === probe || parent.length < rootReal.length) return false;
      probe = parent;
    }
  }
}

/** The form under which two spellings of one folder meet: NFC, without case. Only a first test, never the answer. */
const fold = (p: string): string => p.normalize('NFC').toLowerCase();

/** Worktree roots, ready for {@link belongsToAnother}: by folded path, each spelling git listed. */
export type WorktreeRoots = ReadonlyMap<string, readonly string[]>;

export function indexRoots(roots: Iterable<string>): WorktreeRoots {
  const index = new Map<string, string[]>();
  for (const root of roots) {
    const key = fold(root);
    const spellings = index.get(key);
    if (spellings === undefined) index.set(key, [root]);
    else spellings.push(root);
  }
  return index;
}

/** Whether the file system takes the two paths for one entry; a path it cannot tell about is not. */
function isSameEntry(a: string, b: string): boolean {
  try {
    const first = fs.lstatSync(a, { bigint: true });
    const second = fs.lstatSync(b, { bigint: true });
    return first.dev === second.dev && first.ino === second.ino;
  } catch {
    return false;
  }
}

/**
 * True when `relativePath` of the worktree at `root` is, or lies below, another of `roots` (MAP-17). The path is
 * compared segment by segment, so it costs one look-up for each of its folders. A spelling that differs only in case or
 * in Unicode form counts where the file system takes both for one folder, which it is asked: a folder that merely looks
 * like a listed worktree never counts (T-06-12).
 */
export function belongsToAnother(root: string, relativePath: string, roots: WorktreeRoots): boolean {
  let prefix = root;
  for (const segment of relativePath.split('/')) {
    if (segment === '' || segment === '.') continue;
    prefix = path.join(prefix, segment);
    const listed = roots.get(fold(prefix));
    if (listed?.some((each) => each === prefix || isSameEntry(each, prefix)) === true) return true;
  }
  return false;
}
