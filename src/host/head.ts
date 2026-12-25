/**
 * What is read from the commit HEAD names, kept until HEAD moves. git's own files say whether it did, so that judging an
 * edit starts no process. The rules and the profile are both read this way (D-35, T-05-64).
 */
import fs from 'node:fs';
import path from 'node:path';

import type { SourceTree } from '../source-tree/index.ts';
import type { Resolved } from './route.ts';

/** A worktree. Without `identity` git's files do not say what HEAD is, and git is asked each time. */
export type HeadOf = Pick<Resolved, 'tree' | 'worktree'> & Partial<Pick<Resolved, 'identity'>>;

/** What one commit holds, and what tells that HEAD still names it. */
export interface AtHead<T> {
  readonly stamp: string | undefined;
  readonly head: string | null;
  readonly value: T;
  /** Git could not be asked: the value is the last one read, when there was one. */
  readonly failed: boolean;
}

/** What changes when a file is written, replaced or removed. */
export function stampOf(file: string): string {
  try {
    const stat = fs.lstatSync(file, { bigint: true });
    return `${String(stat.size)}:${String(stat.mtimeNs)}:${String(stat.ctimeNs)}:${String(stat.mode)}`;
  } catch {
    return 'gone';
  }
}

const textOf = (file: string): string => {
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
};

const NO_GIT = 'no git';

/**
 * What HEAD of the worktree names, as far as git's own files say it, so that git is asked again only when it moved.
 * `undefined` when they do not say, and git has to be asked each time.
 */
function headStamp(repo: HeadOf): string | undefined {
  const dotGit = path.join(repo.worktree, '.git');
  const common = repo.identity?.commonDir;
  if (common === undefined) return undefined;
  try {
    let gitDir = dotGit;
    if (!fs.lstatSync(dotGit).isDirectory()) {
      const named = /^gitdir: (.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'))?.[1];
      if (named === undefined) return undefined;
      gitDir = path.resolve(repo.worktree, named.trim());
    }
    const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    const ref = head.startsWith('ref: ') ? head.slice('ref: '.length) : undefined;
    if (ref !== undefined && (!ref.startsWith('refs/') || ref.includes('..'))) return undefined;
    return JSON.stringify([
      head,
      ref === undefined ? '' : textOf(path.join(common, ...ref.split('/'))),
      stampOf(path.join(common, 'packed-refs')),
      stampOf(path.join(common, 'reftable', 'tables.list')),
      stampOf(path.join(gitDir, 'reftable', 'tables.list')),
    ]);
  } catch {
    return fs.existsSync(dotGit) ? undefined : NO_GIT;
  }
}

/**
 * `read` of the commit HEAD names, or `kept` while HEAD has not moved. `none` is the value of a repository without
 * commits. It never rejects.
 */
export async function atHead<T>(
  repo: HeadOf,
  kept: AtHead<T> | undefined,
  none: T,
  read: (tree: SourceTree, commit: string) => Promise<T>,
): Promise<AtHead<T>> {
  // Taken before git is asked, so that a commit made meanwhile is seen next time.
  const stamp = headStamp(repo);
  if (stamp === NO_GIT) return { stamp, head: null, value: none, failed: false };
  if (stamp !== undefined && kept?.stamp === stamp && !kept.failed) return kept;
  try {
    const head = (await repo.tree.worktrees()).find((entry) => entry.path === repo.worktree)?.head ?? null;
    if (kept !== undefined && !kept.failed && kept.head === head) return { ...kept, stamp };
    return { stamp, head, value: head === null ? none : await read(repo.tree, head), failed: false };
  } catch {
    return { stamp: undefined, head: kept?.head ?? null, value: kept === undefined ? none : kept.value, failed: true };
  }
}
