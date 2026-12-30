/**
 * What `touch` and the questions by kind share to compare a list of users with a text search (D-15, ./complete.ts): the
 * snapshot before the list, one new try when the index moved on, the names that are searched and a search that does not
 * read one file twice for one question. Only the alpha back-end can read and search, whichever back-end gave the list.
 */
import { basename } from 'node:path';
import type { Watermark } from '../facts/index.ts';
import { COMPLETE_LIMITS, completeness } from './complete.ts';
import type { Listed } from './complete.ts';
import { MapClosed, NotInRepo } from './types.ts';
import type { BackEnd, BackEndRead, Completeness, MapSnapshot, SearchOptions, Target, TextHits } from './types.ts';

export type Searcher = BackEnd & Required<Pick<BackEnd, 'snapshot' | 'searchText' | 'sourceOf'>>;

/** The text of a file of a worktree; null where it can not be read. */
export type ReadText = (worktree: string, path: string) => Promise<string | null>;

/** The back-end, where it can do all that a comparison needs. */
export const searcherOf = (backEnd: BackEnd | undefined): Searcher | undefined =>
  backEnd?.snapshot !== undefined && backEnd.searchText !== undefined && backEnd.sourceOf !== undefined ? (backEnd as Searcher) : undefined;

/** What an answer says of a list that could not be compared with anything. */
export const NOT_COMPARED: Completeness = { complete: false, why: ['names_not_searched'], check: [], total: 0, computed: 0, changed: [], cut: true };

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export interface BeforeList<T> {
  readonly list: T;
  /** Absent where none was asked for or none could be taken. */
  readonly snapshot?: MapSnapshot;
  /** That of the list, where it is one of the index and not that of the snapshot. */
  readonly moved?: Watermark;
}

/**
 * Take the snapshot, then the list. When the list was read from the index at another watermark, both are taken once more.
 * `ofIndex` gives the reads of a list that came from the index; a list of another back-end has no watermark of the store.
 */
export async function withSnapshot<T>(
  searcher: Searcher | undefined,
  worktree: string,
  list: () => Promise<T>,
  ofIndex: (list: T) => readonly BackEndRead[],
  failed: () => void,
): Promise<BeforeList<T>> {
  for (let again = false; ; again = true) {
    let snapshot: MapSnapshot | undefined;
    try {
      snapshot = await searcher?.snapshot(worktree);
    } catch (error) {
      if (error instanceof NotInRepo || error instanceof MapClosed) throw error;
      failed();
    }
    const found = await list();
    if (snapshot === undefined) return { list: found };
    const moved = ofIndex(found).find((read) => read.watermark.seq !== snapshot.watermark.seq)?.watermark;
    if (moved === undefined) return { list: found, snapshot };
    if (again) return { list: found, snapshot, moved };
  }
}

export interface Names {
  readonly names: readonly string[];
  /** True when a file exports more names than are searched. */
  readonly moreNames: boolean;
  /** True when not all names of the targets are known. */
  readonly unknownNames: boolean;
}

/** The names of the targets: that of a symbol, without what it is a member of, and those that a target file exports. */
export async function namesOf(searcher: Searcher, worktree: string, targets: readonly Target[]): Promise<Names> {
  const names = new Set<string>();
  let moreNames = false;
  let unknownNames = false;
  for (const target of targets) {
    if (target.identity !== null) {
      const name = target.identity.qualifiedName.split('.').at(-1) ?? '';
      // A member with a computed name, such as `[Symbol.iterator]`, is not a word of the text.
      if (name.includes('[') || name.includes(']')) unknownNames = true;
      else names.add(name);
      continue;
    }
    const exports = (await searcher.sourceOf(worktree, target.path)).source?.exports;
    if (exports === undefined) {
      unknownNames = true;
      continue;
    }
    const exported = new Set<string>();
    for (const site of exports) {
      // The name under which others take a default export is their own, so its name in the file is searched.
      const name = site.name === 'default' && site.local !== undefined ? site.local : site.name;
      if (name === '*') unknownNames = true;
      else exported.add(name);
    }
    moreNames ||= exported.size > COMPLETE_LIMITS.names;
    for (const name of [...exported].slice(0, COMPLETE_LIMITS.names)) names.add(name);
  }
  return { names: [...names], moreNames, unknownNames };
}

export type Search = (words: readonly string[], options: SearchOptions) => Promise<TextHits>;

/**
 * One question searches the test files first and then every file. A second search for words of the first one reads only
 * the files that the first one did not have. A first search that was cut is not built on.
 */
export function handOn(searcher: Searcher, worktree: string): Search {
  let before: { readonly words: ReadonlySet<string>; readonly paths: ReadonlySet<string>; readonly found: TextHits } | undefined;
  return async (words, options) => {
    const paths = options.paths ?? [...options.snapshot.files.keys()];
    const first = before;
    if (first === undefined || first.found.cut || first.found.watermark.seq !== options.snapshot.watermark.seq || !words.every((word) => first.words.has(word))) {
      const found = await searcher.searchText(worktree, words, options);
      before = { words: new Set(words), paths: new Set(paths), found };
      return found;
    }
    const rest = await searcher.searchText(worktree, words, { ...options, paths: paths.filter((file) => !first.paths.has(file)) });
    const wanted = new Set(words);
    return {
      hits: [...first.found.hits.filter((hit) => wanted.has(hit.word)), ...rest.hits].sort((a, b) => byText(a.path, b.path)),
      changed: [...new Set([...first.found.changed, ...rest.changed])],
      cut: rest.cut,
      watermark: rest.watermark,
    };
  };
}

export interface Comparison {
  readonly searcher: Searcher;
  readonly worktree: string;
  readonly snapshot: MapSnapshot;
  readonly search: Search;
  readonly readText?: ReadText | undefined;
  readonly signal: AbortSignal;
}

/** `completeness` over one worktree. */
export function compare(of: Comparison, names: Names, listed: Omit<Listed, 'moreNames' | 'unknownNames'>): Promise<Completeness> {
  const { searcher, worktree, readText } = of;
  return completeness(
    names.names,
    { ...listed, moreNames: names.moreNames, unknownNames: names.unknownNames },
    {
      snapshot: of.snapshot,
      searchText: of.search,
      sourceOf: async (file) => (await searcher.sourceOf(worktree, file)).source,
      defines: async (file, name) => (await searcher.resolve(worktree, { symbol: name, path: file })).targets.length > 0,
      computed: searcher.computedImports === undefined ? undefined : () => searcher.computedImports!(worktree),
      readText: readText === undefined ? undefined : (file) => readText(worktree, file),
      notIndexed: searcher.notIndexed === undefined ? undefined : () => searcher.notIndexed!(worktree, of.snapshot, of.signal),
      root: basename(worktree),
      signal: of.signal,
    },
  );
}
