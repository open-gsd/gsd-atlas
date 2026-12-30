/**
 * When a file changed (HIST-01): the commits of `SourceTree.timeline` at the commit that the worktree has checked out,
 * ten at a time, and what the working tree holds that no commit does.
 *
 * A page is named by a cursor. It holds the commit of the first page, so a commit made in between moves no page, and it
 * is bound to the repository, the worktree and the question. A caller can write any cursor, so it is checked as input,
 * and no path and no commit of the list is read from it: it only picks one of the lists of the question.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';

import { SourceTreeError, TIMELINE_LIMITS } from '../../source-tree/index.ts';
import type { PastCommit, SourceTree, StagedListing } from '../../source-tree/index.ts';
import type { TargetRef } from '../types.ts';
import type { HistoryGapCode } from './messages.ts';

/** The commits one page of a list has. */
export const PAGE_COMMITS = 10;
/** The most lists one answer has. */
export const MAX_LISTS = 5;
/** Longer than any cursor that Atlas makes. */
const CURSOR_MAX_CHARS = 512;

export interface ChangeQuestion {
  /** The root of the worktree. */
  readonly worktree: string;
  /** What is asked about: symbols and repo-relative paths. */
  readonly refs: readonly TargetRef[];
  readonly cursor?: string | undefined;
}

export type TimelineTree = Pick<SourceTree, 'worktrees' | 'resolveCommit' | 'timeline' | 'listTree' | 'listStaged' | 'hashPaths'>;

export interface HistoryDeps {
  /** What a cursor is bound to beside its question: the id of the repository's store. */
  readonly repository: string;
  readonly tree: TimelineTree;
  /** True when the clone was cut, so git does not have every commit. */
  readonly shallow: () => boolean;
}

export interface HistoryGap {
  readonly code: HistoryGapCode;
  /** The path or symbol the gap is about, as the repository or the caller wrote it; empty for the whole answer. */
  readonly about: string;
}

export interface ChangeList {
  readonly path: string;
  readonly symbol?: string;
  /** The page: at most {@link PAGE_COMMITS} commits, newest first. */
  readonly commits: readonly PastCommit[];
  /** The number of commits of the list, or null where git did not give all of them. */
  readonly total: number | null;
  /** True when git's output ended. It does not say that nothing came before the oldest commit. */
  readonly ended: boolean;
  /** True when the working tree or git's index differs from the last commit for this file. */
  readonly uncommitted: boolean;
  readonly gaps: readonly HistoryGapCode[];
  /** The cursor for what follows the first `shown` commits of the page; undefined where nothing follows. */
  after(shown: number): string | undefined;
}

export type WhenChanged =
  | { readonly refused: 'bad_cursor' }
  | { readonly refused?: undefined; readonly lists: readonly ChangeList[]; readonly gaps: readonly HistoryGap[] };

const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

const cursorSchema = z.strictObject({
  v: z.literal(1),
  /** The question. */
  q: z.string(),
  /** The list of the question. */
  l: z.string(),
  /** The commit of the first page. */
  c: z.string().regex(OBJECT_ID),
  /** How many commits stand before the page. */
  n: z.int().min(1).max(TIMELINE_LIMITS.commits),
});
type Cursor = z.infer<typeof cursorSchema>;

const hashOf = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

const encodeCursor = (cursor: Cursor): string => Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');

/** The cursor that `text` holds, or undefined for any other text. */
function decodeCursor(text: string): Cursor | undefined {
  if (text.length > CURSOR_MAX_CHARS || !BASE64URL.test(text)) return undefined;
  const bytes = Buffer.from(text, 'base64url');
  if (bytes.toString('base64url') !== text) return undefined;
  try {
    return cursorSchema.safeParse(JSON.parse(bytes.toString('utf8'))).data;
  } catch {
    return undefined;
  }
}

/** The files of one commit: the blob of each, and the names that are there and are no plain file. */
interface Held {
  readonly files: ReadonlyMap<string, string>;
  readonly other: ReadonlySet<string>;
}

const isFolder = (held: Held, path: string): boolean => path === '' || [...held.files.keys()].some((file) => file.startsWith(`${path}/`));

const leavesRepository = (path: string): boolean => path.startsWith('/') || /^[A-Za-z]:/.test(path) || path.split('/').includes('..') || path.includes('\0');

/** What one question reads once, however many lists it has. */
interface Reading {
  readonly deps: HistoryDeps;
  readonly worktree: string;
  /** The commit the worktree has checked out; null for a branch without commits. */
  readonly head: string | null;
  /** The commit the lists are of. */
  readonly commit: string | null;
  held(commit: string): Promise<Held>;
  staged(): Promise<StagedListing>;
}

function once<T>(read: () => Promise<T>): () => Promise<T> {
  let found: Promise<T> | undefined;
  return () => (found ??= read());
}

function readingOf(deps: HistoryDeps, worktree: string, head: string | null, commit: string | null): Reading {
  const trees = new Map<string, Promise<Held>>();
  return {
    deps,
    worktree,
    head,
    commit,
    held(of) {
      let found = trees.get(of);
      if (found === undefined) {
        found = deps.tree.listTree(of).then(({ entries, diagnostics }) => ({
          files: new Map(entries.map((entry) => [entry.path, entry.oid])),
          other: new Set(diagnostics.flatMap((note) => note.subject ?? [])),
        }));
        trees.set(of, found);
      }
      return found;
    },
    staged: once(() => deps.tree.listStaged(worktree)),
  };
}

/** How the working tree and the index stand to the last commit for one file, and what the answer says of it. */
async function workingState(reading: Reading, path: string, commits: number): Promise<{ readonly uncommitted: boolean; readonly gaps: HistoryGapCode[] }> {
  const { deps, worktree, head } = reading;
  const held = head === null ? undefined : await reading.held(head);
  const committed = held?.files.get(path);
  // A link or a submodule of the commit has no content to compare.
  if (committed === undefined && held?.other.has(path) === true) return { uncommitted: false, gaps: [] };
  const [hashed, index] = await Promise.all([deps.tree.hashPaths(worktree, [path]), reading.staged()]);
  const disk = hashed.files.get(path);
  const staged = index.entries.get(path);
  const conflicted = index.conflicted.includes(path);
  if (committed !== undefined) {
    if (hashed.diagnostics.some((note) => note.code === 'missing_on_disk')) return { uncommitted: true, gaps: ['not_in_working_tree'] };
    const changed = conflicted || staged !== committed || (disk !== undefined && disk !== committed);
    return { uncommitted: changed, gaps: changed ? ['uncommitted_changes'] : [] };
  }
  const present = disk !== undefined || staged !== undefined || conflicted;
  if (commits > 0) return { uncommitted: present, gaps: present ? ['removed_by_commit', 'uncommitted_changes'] : ['removed_by_commit'] };
  return { uncommitted: present, gaps: [present ? 'not_committed' : 'no_history'] };
}

interface History {
  readonly commits: readonly PastCommit[];
  readonly ended: boolean;
  /** Set where git gave no history. */
  readonly failed?: 'history_unavailable' | 'commit_missing';
}

async function historyOf(reading: Reading, path: string): Promise<History> {
  const { deps, worktree, commit } = reading;
  if (commit === null) return { commits: [], ended: true };
  try {
    return await deps.tree.timeline(worktree, { commit, path, limit: TIMELINE_LIMITS.commits });
  } catch (error) {
    if (!(error instanceof SourceTreeError)) throw error;
    if (error.code === 'commit_not_found') return { commits: [], ended: false, failed: 'commit_missing' };
    if (error.code === 'git_failed') return { commits: [], ended: false, failed: 'history_unavailable' };
    throw error;
  }
}

/** One list that a question asks for, before anything of it is read. */
interface Wanted {
  /** Which list of the question it is. */
  readonly key: string;
  readonly path: string;
  readonly symbol?: string;
  read(): Promise<Found>;
}

/** A list in full. */
interface Found {
  readonly commits: readonly PastCommit[];
  readonly ended: boolean;
  readonly uncommitted: boolean;
  readonly gaps: readonly HistoryGapCode[];
}

const nothing = (gap: HistoryGapCode): Found => ({ commits: [], ended: true, uncommitted: false, gaps: [gap] });

async function fileList(reading: Reading, path: string, line: boolean): Promise<Found> {
  if (leavesRepository(path)) return nothing('outside_repository');
  if (reading.commit !== null) {
    const held = await reading.held(reading.commit);
    if (!held.files.has(path) && isFolder(held, path)) return nothing('folder');
  }
  const history = await historyOf(reading, path);
  const state = await workingState(reading, path, history.commits.length);
  const gaps: HistoryGapCode[] = [];
  if (line) gaps.push('line_not_used');
  if (reading.commit === null) gaps.push('no_commit');
  // Where git gave nothing, the working tree alone does not tell whether a commit has the file.
  if (history.failed !== undefined) gaps.push(history.failed);
  else if (reading.commit !== null) gaps.push(...state.gaps);
  return { commits: history.commits, ended: history.ended, uncommitted: state.uncommitted, gaps };
}

const fileWanted = (reading: Reading, path: string, line: boolean): Wanted => ({
  key: hashOf([path]),
  path,
  read: () => fileList(reading, path, line),
});

/** The lists that the refs ask for, each one once. */
function wantedBy(reading: Reading, refs: readonly TargetRef[]): Wanted[] {
  const wanted = new Map<string, Wanted>();
  for (const ref of refs) {
    if ('symbol' in ref) continue;
    const made = fileWanted(reading, ref.path, ref.line !== undefined);
    if (!wanted.has(made.key)) wanted.set(made.key, made);
  }
  return [...wanted.values()];
}

export async function whenChanged(deps: HistoryDeps, question: ChangeQuestion): Promise<WhenChanged> {
  const { worktree, refs } = question;
  const asked = hashOf([deps.repository, worktree, refs]);
  let cursor: Cursor | undefined;
  if (question.cursor !== undefined) {
    cursor = decodeCursor(question.cursor);
    // A commit of another repository, or one that is gone, is no page of this one.
    if (cursor === undefined || cursor.q !== asked || (await deps.tree.resolveCommit(cursor.c)) !== cursor.c) return { refused: 'bad_cursor' };
  }
  if (refs.length === 0) return { lists: [], gaps: [{ code: 'no_target', about: '' }] };

  const head = (await deps.tree.worktrees()).find((each) => each.path === worktree)?.head ?? null;
  const commit = cursor?.c ?? head;
  const all = wantedBy(readingOf(deps, worktree, head, commit), refs);
  const picked = cursor === undefined ? all.slice(0, MAX_LISTS) : all.filter((each) => each.key === cursor.l);
  if (cursor !== undefined && picked.length === 0) return { refused: 'bad_cursor' };
  const offset = cursor?.n ?? 0;
  const shallow = deps.shallow();

  const lists: ChangeList[] = [];
  for (const wanted of picked) {
    const found = await wanted.read();
    if (cursor !== undefined && offset >= found.commits.length) return { refused: 'bad_cursor' };
    const gaps: HistoryGapCode[] = [...found.gaps];
    if (!found.ended && found.commits.length > 0) gaps.push('history_cut');
    if (shallow) gaps.push('shallow_clone');
    lists.push({
      path: wanted.path,
      ...(wanted.symbol === undefined ? {} : { symbol: wanted.symbol }),
      commits: found.commits.slice(offset, offset + PAGE_COMMITS),
      total: found.ended ? found.commits.length : null,
      ended: found.ended,
      uncommitted: found.uncommitted,
      gaps,
      after(shown) {
        const next = offset + shown;
        return commit === null || next >= found.commits.length ? undefined : encodeCursor({ v: 1, q: asked, l: wanted.key, c: commit, n: next });
      },
    });
  }
  const more = cursor === undefined && all.length > MAX_LISTS;
  return { lists, gaps: more ? [{ code: 'capped', about: '' }] : [] };
}
