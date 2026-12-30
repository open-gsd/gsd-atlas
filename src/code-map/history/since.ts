/**
 * What changed since a commit or since a session began (HIST-02): the files, the definitions in them, and the commits in
 * between. Changes that are not committed are part of it.
 *
 * Two states are compared, each a map of path to blob id: the start and the working tree. The start of a session is its
 * commit with the files that were changed then laid over it. Of what a caller writes, only one revision goes to git,
 * through `resolveCommit`; from there on there are full ids only.
 */
import { createHash } from 'node:crypto';
import { setImmediate as nextTurn } from 'node:timers/promises';

import type { LocalSymbol } from '../../facts/index.ts';
import { SourceTreeError } from '../../source-tree/index.ts';
import type { SourceTree } from '../../source-tree/index.ts';
import { SINCE_TEXTS } from './messages.ts';
import type { HistoryGapCode } from './messages.ts';
import { leavesRepository } from './timeline.ts';
import type { HistoryDeps, HistoryGap } from './timeline.ts';
import { differences, headOf, workingFiles } from './working.ts';
import type { WorkingTree } from './working.ts';

/** The most files one answer lists. */
export const MAX_CHANGED_FILES = 200;
/** The most files whose definitions one answer compares. */
export const MAX_SYMBOL_FILES = 50;
/** The most commits one answer lists. */
export const MAX_BETWEEN = 10;
/** The most names in one list of definitions of one file. */
const MAX_NAMES = 20;

/** Where a session began, as the ledger of the Host keeps it. */
export interface NotedStart {
  /** Null for a branch without commits. */
  readonly commit: string | null;
  /** How many files were changed; null where that was not read. */
  readonly changed: number | null;
  /** The changed files and their blob ids, an empty one for a deleted file; null where they were not kept. */
  readonly files: ReadonlyArray<{ readonly path: string; readonly hash: string }> | null;
  readonly startedAt: number;
}

/** What the comparison is with: a revision as a caller wrote it, or the start of a session, undefined if unseen. */
export type Since = { readonly commit: string } | { readonly start: NotedStart | undefined };

export interface SinceQuestion {
  /** The root of the worktree. */
  readonly worktree: string;
  readonly since: Since;
  /** Files and folders from the root; none means all of them. */
  readonly paths?: readonly string[] | undefined;
}

export interface SinceDeps {
  readonly tree: WorkingTree & Pick<SourceTree, 'resolveCommit' | 'mergeBase' | 'walk' | 'readBlobs' | 'readText'>;
  /** True when the clone was cut, so git does not have every commit. */
  readonly shallow: () => boolean;
  /** Whether a language module reads the definitions of this file. */
  readonly reads: (path: string) => boolean;
  readonly parse: HistoryDeps['parse'];
  /** True once the time of the question is over. */
  readonly over?: (() => boolean) | undefined;
}

export interface ChangedFile {
  readonly path: string;
  readonly status: 'added' | 'changed' | 'deleted';
  /** True when the file is not as the checked-out commit holds it. */
  readonly uncommitted: boolean;
}

export interface FileDefinitions {
  readonly path: string;
  readonly added: readonly string[];
  readonly removed: readonly string[];
  /** The text of the definition differs; one that only moved is not here. */
  readonly changed: readonly string[];
}

export interface SinceCommit {
  readonly id: string;
  readonly date: string;
  readonly subject: string;
}

export interface SinceAnswer {
  /** The start, or null where there is none to compare with. */
  readonly from: { readonly commit: string | null; readonly noted_at?: number } | null;
  /** By path, at most {@link MAX_CHANGED_FILES}. */
  readonly files: readonly ChangedFile[];
  /** How many files differ. */
  readonly total: number;
  readonly symbols: readonly FileDefinitions[];
  readonly commits: readonly SinceCommit[];
  readonly gaps: readonly HistoryGap[];
}

type Say = (code: HistoryGapCode, text?: string, about?: string) => void;

interface Start {
  readonly from: NonNullable<SinceAnswer['from']>;
  readonly commit: string | null;
  readonly overlay: ReadonlyArray<{ readonly path: string; readonly hash: string }>;
  /** False where there is nothing to lay the working tree beside. */
  readonly compare: boolean;
}

/** The full id of the commit that `text` names, or null. A text that git could read as an option names none. */
async function resolved(tree: SinceDeps['tree'], text: string): Promise<string | null> {
  if (text.startsWith('-')) return null;
  try {
    return await tree.resolveCommit(text);
  } catch (error) {
    if (error instanceof SourceTreeError && error.code === 'invalid_argument') return null;
    throw error;
  }
}

async function startOf(tree: SinceDeps['tree'], since: Since, say: Say): Promise<Start | undefined> {
  if ('commit' in since) {
    const commit = await resolved(tree, since.commit);
    if (commit === null) {
      say('commit_not_found');
      return undefined;
    }
    return { from: { commit }, commit, overlay: [], compare: true };
  }
  const noted = since.start;
  if (noted === undefined) {
    say('unknown_session');
    return undefined;
  }
  say('since_first_seen');
  const found = { from: { commit: noted.commit, noted_at: noted.startedAt }, commit: noted.commit, overlay: noted.files ?? [] };
  if (noted.commit !== null && (await resolved(tree, noted.commit)) === null) {
    say('commit_not_found', SINCE_TEXTS.start_commit_gone);
    return { ...found, compare: false };
  }
  if (noted.files !== null) return { ...found, compare: true };
  if (noted.commit === null) {
    say('session_start_files_unknown', SINCE_TEXTS.nothing_to_compare);
    return { ...found, compare: false };
  }
  say('session_start_files_unknown', noted.changed === null ? undefined : SINCE_TEXTS.files_counted.replace('{count}', String(noted.changed)));
  return { ...found, compare: true };
}

/** Whether a path is among those asked about. */
function scopeOf(paths: readonly string[] | undefined, say: Say): (path: string) => boolean {
  if (paths === undefined || paths.length === 0) return () => true;
  const asked: string[] = [];
  for (const path of paths) {
    if (leavesRepository(path)) say('outside_repository', undefined, path);
    else asked.push(path.replace(/\/+$/, ''));
  }
  return (path) => asked.some((each) => each === '' || path === each || path.startsWith(`${each}/`));
}

/**
 * Takes the id of the commit for each file that only the line ends of git's settings set apart from it, so that a file
 * that nobody changed is not listed.
 */
async function unconverted(
  tree: SinceDeps['tree'],
  worktree: string,
  before: ReadonlyMap<string, string>,
  now: Map<string, string>,
  committed: ReadonlyMap<string, string>,
): Promise<void> {
  for (const { path, hash } of differences(before, now)) {
    const oid = committed.get(path);
    if (hash === '' || oid === undefined || oid === hash) continue;
    const read = await tree.readText(worktree, path);
    if (read.kind !== 'ok' || !read.text.includes('\r')) continue;
    const bytes = (await tree.readBlobs([oid])).blobs.get(oid);
    if (bytes !== undefined && bytes !== null && new TextDecoder().decode(bytes) === read.text) now.set(path, oid);
  }
}

const namedAs = (symbol: LocalSymbol): string => symbol.qualifiedName ?? symbol.name;

function textOf(lines: readonly string[], { startLine, startColumn, endLine, endColumn }: LocalSymbol['span']): string {
  if (startLine === endLine) return (lines[startLine] ?? '').slice(startColumn, endColumn);
  return [(lines[startLine] ?? '').slice(startColumn), ...lines.slice(startLine + 1, endLine), (lines[endLine] ?? '').slice(0, endColumn)].join('\n');
}

interface Named {
  readonly name: string;
  readonly texts: string[];
}

/** The definitions of one content by name and kind, each with its texts; undefined where it cannot be read. */
async function definitionsOf(deps: SinceDeps, path: string, content: string): Promise<Map<string, Named> | undefined> {
  if (content.includes('\0')) return undefined;
  const text = content.replaceAll('\r\n', '\n');
  const bytes = Buffer.from(text, 'utf8');
  const blob = createHash('sha1').update(`blob ${String(bytes.length)}\0`).update(bytes).digest('hex');
  const symbols = await deps.parse(path, text, blob);
  if (symbols === undefined) return undefined;
  const lines = text.split('\n');
  const found = new Map<string, Named>();
  for (const symbol of symbols) {
    const key = JSON.stringify([namedAs(symbol), symbol.kind]);
    const named = found.get(key) ?? { name: namedAs(symbol), texts: [] };
    named.texts.push(textOf(lines, symbol.span));
    found.set(key, named);
  }
  for (const named of found.values()) named.texts.sort();
  return found;
}

function compared(path: string, before: ReadonlyMap<string, Named>, now: ReadonlyMap<string, Named>, say: Say): FileDefinitions | undefined {
  const names = (found: Iterable<Named>): string[] => {
    const all = [...new Set([...found].map((each) => each.name))].sort();
    if (all.length > MAX_NAMES) say('capped', SINCE_TEXTS.names_capped, path);
    return all.slice(0, MAX_NAMES);
  };
  const only = (one: ReadonlyMap<string, Named>, other: ReadonlyMap<string, Named>): Named[] => [...one].filter(([key]) => !other.has(key)).map(([, named]) => named);
  const added = names(only(now, before));
  const removed = names(only(before, now));
  const changed = names(
    [...now].filter(([key, named]) => before.has(key) && JSON.stringify(before.get(key)?.texts) !== JSON.stringify(named.texts)).map(([, named]) => named),
  );
  return added.length + removed.length + changed.length === 0 ? undefined : { path, added, removed, changed };
}

/** The definitions that are new, gone or different in the first of these files that a module reads. */
async function definitions(
  deps: SinceDeps,
  worktree: string,
  files: readonly ChangedFile[],
  before: ReadonlyMap<string, string>,
  say: Say,
): Promise<FileDefinitions[]> {
  const readable = files.filter((file) => deps.reads(file.path));
  if (readable.length > MAX_SYMBOL_FILES) say('capped', SINCE_TEXTS.symbols_capped);
  const taken = readable.slice(0, MAX_SYMBOL_FILES);
  const oids = taken.flatMap((file) => (file.status === 'added' ? [] : [before.get(file.path) as string]));
  const { blobs } = await deps.tree.readBlobs(oids);
  const found: FileDefinitions[] = [];
  for (const file of taken) {
    // Parsing holds the event loop, so other requests get a turn between two files.
    await nextTurn();
    if (deps.over?.() === true) {
      say('since_unfinished');
      break;
    }
    const old = file.status === 'added' ? '' : blobs.get(before.get(file.path) as string);
    const read = file.status === 'deleted' ? { kind: 'ok' as const, text: '' } : await deps.tree.readText(worktree, file.path);
    const was = old === undefined || old === null ? undefined : await definitionsOf(deps, file.path, typeof old === 'string' ? old : new TextDecoder().decode(old));
    const is = read.kind === 'ok' ? await definitionsOf(deps, file.path, read.text) : undefined;
    if (was === undefined || is === undefined) {
      say('symbols_uncompared', undefined, file.path);
      continue;
    }
    const entry = compared(file.path, was, is, say);
    if (entry !== undefined) found.push(entry);
  }
  return found;
}

/**
 * The commits of the checked-out line that the start does not have, newest first. It stops at the first commit that the
 * start has, so commits of a branch that was merged later can be left out, as merge commits are.
 */
async function between(deps: SinceDeps, worktree: string, head: string | null, start: string | null, say: Say): Promise<SinceCommit[]> {
  if (head === null) {
    say('no_commit');
    return [];
  }
  if (head === start) return [];
  const found: SinceCommit[] = [];
  try {
    if (start !== null) {
      const base = await deps.tree.mergeBase(start, head);
      if (base !== start) say('other_line');
      // Two histories with nothing in common have no commits in between.
      if (base === null) return [];
    }
    for await (const { id, date, subject } of deps.tree.walk(worktree, { commit: head })) {
      if (start !== null && (id === start || (await deps.tree.mergeBase(id, start)) === id)) break;
      if (found.length === MAX_BETWEEN) {
        say('capped', SINCE_TEXTS.commits_capped);
        break;
      }
      found.push({ id, date, subject });
    }
  } catch (error) {
    if (!(error instanceof SourceTreeError)) throw error;
    say('history_unavailable', SINCE_TEXTS.commits_unread);
  }
  say('merges_not_listed');
  if (deps.shallow()) say('shallow_clone');
  return found;
}

export async function changedSince(deps: SinceDeps, { worktree, since, paths }: SinceQuestion): Promise<SinceAnswer> {
  const gaps: HistoryGap[] = [];
  const say: Say = (code, text, about = '') => {
    gaps.push({ code, about, ...(text === undefined ? {} : { text }) });
  };
  const nothing = (from: SinceAnswer['from']): SinceAnswer => ({ from, files: [], total: 0, symbols: [], commits: [], gaps });
  const start = await startOf(deps.tree, since, say);
  if (start === undefined) return nothing(null);
  if (!start.compare) return nothing(start.from);

  const head = await headOf(deps.tree, worktree);
  const listing = start.commit === null ? undefined : await deps.tree.listTree(start.commit);
  const before = new Map((listing?.entries ?? []).map((entry) => [entry.path, entry.oid]));
  for (const { path, hash } of start.overlay) {
    if (hash === '') before.delete(path);
    else before.set(path, hash);
  }
  const working = await workingFiles(deps.tree, worktree, head, before.keys());
  const now = new Map(working.files);
  if (working.unread.size > 0) say('files_unread');
  for (const path of working.unread) {
    before.delete(path);
    now.delete(path);
  }
  await unconverted(deps.tree, worktree, before, now, working.committed);
  if (working.links || (listing?.diagnostics ?? []).length > 0) say('links_left_out');
  if (working.excluded) say('excluded_folders');

  const wanted = scopeOf(paths, say);
  const all = differences(before, now).filter((each) => wanted(each.path));
  if (all.length > MAX_CHANGED_FILES) say('capped');
  const files = all.slice(0, MAX_CHANGED_FILES).map(
    ({ path }): ChangedFile => ({
      path,
      status: !before.has(path) ? 'added' : !now.has(path) ? 'deleted' : 'changed',
      uncommitted: now.get(path) !== working.committed.get(path),
    }),
  );
  const symbols = await definitions(deps, worktree, files, before, say);
  const commits = await between(deps, worktree, head, start.commit, say);
  return { from: start.from, files, total: all.length, symbols, commits, gaps };
}
