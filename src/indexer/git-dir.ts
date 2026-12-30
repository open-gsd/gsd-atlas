/**
 * Which git directory belongs to a worktree, read with `fs` only (no git process), and where it may be.
 *
 * A linked worktree's `.git` is a file holding `gitdir: <path>`. That text comes from the repository, so it is
 * evidence, not an instruction (T-02-56): the directory it names is used only to find the worktree's NAME, and
 * only when its real path is `<common git directory>/worktrees/<name>`. A `.git` file that names anything else
 * (a hostile repository can write any path) gives `null`, and the Indexer neither watches nor maps that worktree.
 * The directory that is actually watched is always the common git directory reported by Source Tree.
 */
import fs from 'node:fs';
import path from 'node:path';
import { isInside as isPathInside } from '../facts/index.ts';

/** The `.git`, `gitdir` and `HEAD` files git writes are one short line each; anything much longer is not read. */
const MAX_DOT_GIT_BYTES = 4096;

const realOf = (p: string): string | undefined => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return undefined;
  }
};

/**
 * True when the real path of `child` is the real path of `parent` or lies under it. A path that does not exist
 * is not inside anything. The comparison is the shared separator-aware `isInside`, so `/a/bc` is not inside `/a/b`.
 */
export function isInside(parent: string, child: string): boolean {
  const realParent = realOf(parent);
  const realChild = realOf(child);
  if (realParent === undefined || realChild === undefined) return false;
  return isPathInside(realParent, realChild);
}

/**
 * At most the first {@link MAX_DOT_GIT_BYTES} bytes of a regular file, or undefined for anything else. `flags` are
 * added to the read-only open. The open does not wait for a writer, so a FIFO cannot block it, and the type is asked
 * of the file that was opened, not of the name before. (A platform without a flag has no constant for it: it adds 0.)
 */
export function readShortFile(file: string, flags = 0): string | undefined {
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | flags);
    if (!fs.fstatSync(fd).isFile()) return undefined;
    const buffer = Buffer.alloc(MAX_DOT_GIT_BYTES);
    const read = fs.readSync(fd, buffer, 0, MAX_DOT_GIT_BYTES, 0);
    return buffer.subarray(0, read).toString('utf8');
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** A file of a git directory as last read: what `lstat` said of it then, and what it held. */
export interface SeenFile {
  readonly mtimeNs: bigint;
  readonly size: bigint;
  readonly ino: bigint;
  readonly text: string;
}

/**
 * `file` as it is now: `seen` while its `lstat` time, size and inode are the same, so that a look at many worktrees
 * costs one `lstat` for each file that did not change, and otherwise what `read` gives. Undefined when the file is not
 * there, or `read` gives `''`: there is nothing to keep, and the next look reads again.
 */
export function readIfChanged(file: string, seen: SeenFile | undefined, read: (file: string) => string): SeenFile | undefined {
  let stat: fs.BigIntStats;
  try {
    // Taken before the read: a change in between shows at the next look.
    stat = fs.lstatSync(file, { bigint: true });
  } catch {
    return undefined;
  }
  const { mtimeNs, size, ino } = stat;
  if (seen !== undefined && seen.mtimeNs === mtimeNs && seen.size === size && seen.ino === ino) return seen;
  const text = read(file);
  return text === '' ? undefined : { mtimeNs, size, ino, text };
}

/** The first `gitdir:` value of a `.git` file, or undefined. */
function readGitDirLine(dotGit: string): string | undefined {
  for (const line of (readShortFile(dotGit) ?? '').split(/\r?\n/)) {
    if (line.startsWith('gitdir:')) {
      const value = line.slice('gitdir:'.length).trim();
      return value === '' || value.includes('\0') ? undefined : value;
    }
  }
  return undefined;
}

/**
 * The name git gives `worktreeRoot` inside the common git directory: `''` for the main worktree, the directory
 * name under `<commonDir>/worktrees/` for a linked one, and `null` when the worktree's `.git` does not lead into
 * `commonDir` (missing, unreadable, or naming a directory outside it).
 */
export function gitDirNameOf(worktreeRoot: string, commonDir: string): string | null {
  const realCommon = realOf(commonDir);
  if (realCommon === undefined) return null;
  const dotGit = path.join(worktreeRoot, '.git');
  let stat: fs.Stats;
  try {
    stat = fs.statSync(dotGit);
  } catch {
    return null;
  }
  if (stat.isDirectory()) return realOf(dotGit) === realCommon ? '' : null;
  if (!stat.isFile()) return null;

  const named = readGitDirLine(dotGit);
  if (named === undefined) return null;
  const target = realOf(path.resolve(worktreeRoot, named));
  if (target === undefined || !isInside(realCommon, target)) return null;
  if (target === realCommon) return '';
  return path.dirname(target) === path.join(realCommon, 'worktrees') ? path.basename(target) : null;
}
