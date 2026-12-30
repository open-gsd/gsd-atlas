/**
 * When a file or a symbol changed (HIST-01): the commits of `SourceTree.timeline` at the commit that the worktree has
 * checked out, ten at a time, and what the working tree holds that no commit does.
 *
 * The lines of a symbol are the ones it has in that commit, not in the working tree, which may have moved it. The index
 * names the symbol; the file of the commit is read and parsed to find its lines.
 *
 * A page is named by a cursor. It holds the commit of the first page, so a commit made in between moves no page, and it
 * is bound to the repository, the worktree and the question. A caller can write any cursor, so it is checked as input,
 * and no path and no commit of the list is read from it: it only picks one of the lists of the question.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';

import type { Reader } from '../../fact-store/index.ts';
import type { LocalSymbol } from '../../facts/index.ts';
import { findTargets } from '../../query/index.ts';
import type { QueryConfig } from '../../query/index.ts';
import { SourceTreeError, TIMELINE_LIMITS } from '../../source-tree/index.ts';
import type { PastCommit, SourceTree, StagedListing, TimelineQuestion } from '../../source-tree/index.ts';
import type { TargetRef } from '../types.ts';
import type { HistoryGapCode } from './messages.ts';

/** The commits one page of a list has. */
export const PAGE_COMMITS = 10;
/** The most lists one answer has. */
export const MAX_LISTS = 5;
/** Longer than any cursor that Atlas makes. */
const CURSOR_MAX_CHARS = 512;
/** How many parsed files of commits are kept, so that a next page parses nothing again. */
const PARSED_KEPT = 200;
/** A file with a zero byte in this much of its start is not text. */
const BINARY_PEEK_BYTES = 8000;

export interface ChangeQuestion {
  /** The root of the worktree. */
  readonly worktree: string;
  /** What is asked about: symbols and repo-relative paths. */
  readonly refs: readonly TargetRef[];
  readonly cursor?: string | undefined;
}

export type TimelineTree = Pick<SourceTree, 'worktrees' | 'resolveCommit' | 'timeline' | 'listTree' | 'listStaged' | 'hashPaths' | 'readMany'>;

/** One definition of the working tree, as the index holds it. */
export interface Defined {
  readonly path: string;
  readonly qualifiedName: string;
  readonly kind: string;
  /** Its place among the definitions of its file with this name and kind, from 0. */
  readonly place: number;
  /** How many definitions of its file have this name and kind. */
  readonly of: number;
}

export interface HistoryDeps {
  /** What a cursor is bound to beside its question: the id of the repository's store. */
  readonly repository: string;
  readonly tree: TimelineTree;
  /** True when the clone was cut, so git does not have every commit. */
  readonly shallow: () => boolean;
  /** The definitions of the working tree that have this name; with `path`, those of that file. */
  readonly definitions: (name: string, path: string | undefined) => Promise<readonly Defined[]>;
  /** What a content of a file defines; undefined where it cannot be read. */
  readonly parse: (path: string, text: string, blob: string) => Promise<readonly LocalSymbol[] | undefined>;
}

const namedAs = (symbol: LocalSymbol): string => symbol.qualifiedName ?? symbol.name;

/** The definitions of one worktree from its index, with their places among those of one name, as the store counts them. */
export function definitionsIn(reader: Reader, worktree: string, config: QueryConfig): HistoryDeps['definitions'] {
  return async (name, path) => {
    const { targets } = await findTargets(reader, { worktree, config }, { name, path }, MAX_LISTS + 1);
    const found: Defined[] = [];
    for (const { record } of targets) {
      const { qualifiedName, kind, discriminator } = record.identity;
      const symbols = (await reader.fileFacts(record.source_path)).data?.symbols ?? [];
      const of = symbols.filter((symbol) => namedAs(symbol) === qualifiedName && symbol.kind === kind).length;
      found.push({ path: record.source_path, qualifiedName, kind, place: Number(discriminator ?? 0), of: Math.max(of, 1) });
    }
    return found;
  };
}

export interface HistoryGap {
  readonly code: HistoryGapCode;
  /** The path or symbol the gap is about, as the repository or the caller wrote it; empty for the whole answer. */
  readonly about: string;
  /** What the gap says, where that is not the fixed words of its code. Atlas's own words only. */
  readonly text?: string;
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

export const hashOf = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

export const encodeCursor = (cursor: Cursor): string => Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');

/** The cursor that `text` holds, or undefined for any other text. */
export function decodeCursor(text: string): Cursor | undefined {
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

export const leavesRepository = (path: string): boolean => path.startsWith('/') || /^[A-Za-z]:/.test(path) || path.split('/').includes('..') || path.includes('\0');

/** What a file of a commit holds; `symbols` is undefined where its definitions cannot be read. */
type Content = 'absent' | { readonly symbols: readonly LocalSymbol[] | undefined };

/** The definitions of contents that were parsed, by repository, path and blob id: the one used longest ago goes first. */
const parsed = new Map<string, readonly LocalSymbol[] | undefined>();

async function contentOf(deps: HistoryDeps, commit: string, path: string): Promise<Content> {
  const { blobs, diagnostics } = await deps.tree.readMany(commit, [path]);
  const bytes = blobs.get(path);
  // A file that is too large is there and is not read; with no note, the commit does not have the path.
  if (bytes === undefined || bytes === null) return diagnostics.length > 0 ? { symbols: undefined } : 'absent';
  if (bytes.subarray(0, BINARY_PEEK_BYTES).includes(0)) return { symbols: undefined };
  const blob = createHash('sha1').update(`blob ${String(bytes.length)}\0`).update(bytes).digest('hex');
  const key = [deps.repository, path, blob].join('\0');
  const known = parsed.has(key);
  const symbols = known ? parsed.get(key) : await deps.parse(path, new TextDecoder().decode(bytes), blob);
  // A reading that failed is tried again by the next question.
  if (symbols !== undefined) {
    parsed.delete(key);
    parsed.set(key, symbols);
    if (parsed.size > PARSED_KEPT) parsed.delete(parsed.keys().next().value as string);
  }
  return { symbols };
}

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
  content(commit: string, path: string): Promise<Content>;
}

function once<T>(read: () => Promise<T>): () => Promise<T> {
  let found: Promise<T> | undefined;
  return () => (found ??= read());
}

function readingOf(deps: HistoryDeps, worktree: string, head: string | null, commit: string | null): Reading {
  const trees = new Map<string, Promise<Held>>();
  const contents = new Map<string, Promise<Content>>();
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
    content(of, path) {
      const key = [of, path].join('\0');
      let found = contents.get(key);
      if (found === undefined) {
        found = contentOf(deps, of, path);
        contents.set(key, found);
      }
      return found;
    },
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

async function historyOf(reading: Reading, path: string, span?: TimelineQuestion['span']): Promise<History> {
  const { deps, worktree, commit } = reading;
  if (commit === null) return { commits: [], ended: true };
  try {
    return await deps.tree.timeline(worktree, { commit, path, ...(span === undefined ? {} : { span }), limit: TIMELINE_LIMITS.commits });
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

/**
 * Where the name of a symbol is new in the list: the number of commits, from the newest, whose file has the name, when
 * the one before them has the file and not the name. git follows the lines of a symbol through a change of its name, so
 * the older commits are those of another name. Undefined where nothing shows that.
 */
async function commitsWithName(reading: Reading, path: string, name: string, commits: readonly PastCommit[]): Promise<number | undefined> {
  const has = async (at: number): Promise<boolean | undefined> => {
    const content = await reading.content((commits[at] as PastCommit).id, path);
    return content === 'absent' ? undefined : content.symbols?.some((symbol) => namedAs(symbol) === name);
  };
  let without = commits.length - 1;
  if (without < 1 || (await has(without)) !== false || (await has(0)) !== true) return undefined;
  let withIt = 0;
  while (without - withIt > 1) {
    const middle = Math.floor((withIt + without) / 2);
    const found = await has(middle);
    if (found === undefined) return undefined;
    if (found) withIt = middle;
    else without = middle;
  }
  return without;
}

const linesOf = ({ span }: LocalSymbol): { start: number; end: number } => ({
  start: span.startLine + 1,
  // A definition that ends at the start of a line does not have that line.
  end: span.endColumn === 0 && span.endLine > span.startLine ? span.endLine : span.endLine + 1,
});

/** The gaps of the working tree that hold for a symbol of a file too. */
const OF_THE_FILE: ReadonlySet<HistoryGapCode> = new Set(['uncommitted_changes', 'not_in_working_tree']);

/** A symbol to give the list of. `of` is undefined where the index does not hold it. */
type Sought = Omit<Defined, 'of'> & { readonly of?: number };

async function symbolList(reading: Reading, sought: Sought): Promise<Found> {
  const { path, qualifiedName, kind, place, of } = sought;
  const { commit } = reading;
  if (commit === null) return nothing('no_commit');
  const state = await workingState(reading, path, 0);
  const gaps: HistoryGapCode[] = state.gaps.filter((gap) => OF_THE_FILE.has(gap));
  const found = (history: History, ...more: HistoryGapCode[]): Found => ({
    commits: history.commits,
    ended: history.ended,
    uncommitted: state.uncommitted,
    gaps: [...more, ...(history.failed === undefined ? [] : [history.failed]), ...gaps],
  });
  const none: History = { commits: [], ended: true };
  /** The history of the file in place of the symbol's. Where git gives that neither, no list is there for `why` to name. */
  const ofTheFile = async (why: HistoryGapCode): Promise<Found> => {
    const whole = await historyOf(reading, path);
    return whole.failed === undefined ? found(whole, why) : found(whole);
  };

  const content = await reading.content(commit, path);
  if (content === 'absent') return found(none, 'symbol_not_committed');
  if (content.symbols === undefined) return ofTheFile('symbol_unread');
  const same = content.symbols.filter((symbol) => namedAs(symbol) === qualifiedName && symbol.kind === kind);
  // With another number of them in the commit, the one at this place may be a different one.
  const unsure: HistoryGapCode[] = of !== undefined && same.length > 0 && same.length !== of && Math.max(same.length, of) > 1 ? ['symbol_place_unsure'] : [];
  const symbol = same[place];
  if (symbol === undefined) return found(none, 'symbol_not_committed');

  const history = await historyOf(reading, path, linesOf(symbol));
  if (history.failed === 'history_unavailable') return ofTheFile('symbol_history_unavailable');
  const kept = await commitsWithName(reading, path, qualifiedName, history.commits);
  // An empty list is not one of a different definition.
  if (kept === undefined) return found(history, ...(history.commits.length === 0 ? [] : unsure));
  return found({ commits: history.commits.slice(0, kept), ended: true }, ...unsure, 'name_new');
}

const symbolWanted = (reading: Reading, sought: Sought): Wanted => ({
  key: hashOf([sought.path, sought.qualifiedName, sought.kind, sought.place]),
  path: sought.path,
  symbol: sought.qualifiedName,
  read: () => symbolList(reading, sought),
});

/**
 * The definitions of a name: those of the index, and, where the question names a file and the index has none in it,
 * those of the file in the commit, for one that the working tree no longer has.
 */
async function sought(reading: Reading, name: string, path: string | undefined): Promise<readonly Sought[]> {
  const indexed = await reading.deps.definitions(name, path);
  if (indexed.length > 0 || path === undefined || reading.commit === null) return indexed;
  const content = await reading.content(reading.commit, path);
  const symbols = content === 'absent' ? [] : (content.symbols ?? []);
  return symbols
    .filter((symbol) => symbol.name === name || namedAs(symbol) === name)
    .map((symbol) => {
      const same = symbols.filter((each) => namedAs(each) === namedAs(symbol) && each.kind === symbol.kind);
      return { path, qualifiedName: namedAs(symbol), kind: symbol.kind, place: same.indexOf(symbol) };
    });
}

/** The lists that the refs ask for, each one once, and what of them nothing was found for. */
async function wantedBy(reading: Reading, refs: readonly TargetRef[]): Promise<{ readonly lists: Wanted[]; readonly gaps: HistoryGap[] }> {
  const lists = new Map<string, Wanted>();
  const gaps: HistoryGap[] = [];
  const add = (made: Wanted): void => {
    if (!lists.has(made.key)) lists.set(made.key, made);
  };
  for (const ref of refs) {
    if (!('symbol' in ref)) add(fileWanted(reading, ref.path, ref.line !== undefined));
    else if (ref.path !== undefined && leavesRepository(ref.path)) gaps.push({ code: 'outside_repository', about: ref.path });
    else {
      const found = await sought(reading, ref.symbol, ref.path);
      if (found.length === 0) gaps.push({ code: 'symbol_not_found', about: ref.symbol });
      for (const each of found) add(symbolWanted(reading, each));
    }
  }
  return { lists: [...lists.values()], gaps };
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
  const { lists: all, gaps: unfound } = await wantedBy(readingOf(deps, worktree, head, commit), refs);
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
  return { lists, gaps: more ? [...unfound, { code: 'capped', about: '' }] : unfound };
}
