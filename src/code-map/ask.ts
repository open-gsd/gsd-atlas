/**
 * The questions of MAP-02 by kind (ADR 34 decision 1, proposed): definitions, references, callers, callees, hierarchy,
 * imports and impact, and the three that wait for a back-end. The routing table names the back-ends to ask. A back-end
 * gives every item it found; this file orders them and gives them in pages, so that each back-end pages the same way.
 *
 * The server holds nothing between two pages. A cursor is the keyset cursor of the code tools, with a hash of the list it
 * was cut from: the next page asks again and, when the list is another one, says so.
 */
import { createHash } from 'node:crypto';
import type { DegradedCode, Watermark } from '../facts/index.ts';
import { DEFAULT_QUERY_CONFIG, compareRanked, decodeCursor, encodeCursor, pageAfter, queryHash, refKeyOf, weakestTier } from '../query/index.ts';
import type { CursorPayload, CursorProblem, Keyed, SortKey } from '../query/index.ts';
import { NOT_COMPARED, compare, handOn, namesOf, searcherOf, withSnapshot } from './checked.ts';
import { languageOf } from './routing.ts';
import { askBackEnd, askRoute, labelOf, noteNotIndexed, orderFiles, timed } from './touch.ts';
import type { Reached, TouchDeps } from './touch.ts';
import { MapClosed, NotInRepo } from './types.ts';
import type {
  BackEnd,
  BackEndId,
  BackEndList,
  BackEndRead,
  Completeness,
  FileUse,
  Gap,
  GapCode,
  MapItem,
  MapTier,
  QuestionKind,
  Section,
  Target,
  TargetRef,
} from './types.ts';

export interface MapQuestion {
  readonly kind: QuestionKind;
  readonly target: TargetRef;
  /** `impact` only: hops of users, 2 by default and at most 5; 0 gives the targets only. */
  readonly depth?: number | undefined;
  /** The most items of one page: 50 by default, at most 200. */
  readonly limit?: number | undefined;
  /** The `more` of the page before. */
  readonly cursor?: string | undefined;
}

export interface AskOptions {
  readonly worktree: string;
  /** The time the question may take; what is not read by then is left out, with the gap `capped`. */
  readonly waitMs?: number | undefined;
  readonly signal?: AbortSignal | undefined;
}

/**
 * One page of an answer. A list that is absent was not asked for or not answered; the gaps say why. An empty list says
 * that there is nothing. Its names and paths are text of the repository, as they are.
 */
export interface MapAnswer {
  /** `references`, `callers` and `impact`: what the list, over all its pages, may miss. */
  readonly complete?: Completeness;
  readonly kind: QuestionKind;
  readonly targets: readonly Target[];
  /** The items of this page, for each kind but `impact`. For `imports`: what the file imports. */
  readonly results?: Section<MapItem>;
  /** `imports`: who imports the file. */
  readonly importers?: Section<MapItem>;
  /** `impact`: the files of this page that use the targets, by hop, then more uses, then path. */
  readonly files?: Section<FileUse>;
  /** The cursor of the next page; absent where no page follows. */
  readonly more?: string;
  /** This page ends the list and nothing was left out of the list. */
  readonly last?: true;
  readonly gaps: readonly Gap[];
  readonly degraded: readonly DegradedCode[];
  readonly watermark?: Watermark;
}

/** The lists of an answer. The pages go through them in this order. */
type ListName = 'results' | 'importers' | 'files';

/** An item with the key that orders it and that a cursor resumes after. */
interface Entry extends Keyed {
  readonly list: ListName;
  readonly item: MapItem | FileUse;
  readonly tier: MapTier;
}

/** The hex characters of the list's hash that stand in front of a cursor. */
const LIST_HASH_CHARS = 16;
const LIST_HASH = new RegExp(`^[0-9a-f]{${String(LIST_HASH_CHARS)}}$`);

const RELATION_RANK = { extends: 0, implements: 1, overrides: 2 } as const;

/** The key of one item of a back-end. The order of each kind is that of the Code Map, whichever back-end answered. */
function keyOf(kind: QuestionKind, item: MapItem): SortKey {
  const { startLine: line, startColumn: col } = item.span;
  // Not the handle: it holds the hash of the file's content, so an edit that changes no item would read as another list.
  const tie = item.name === item.path ? '' : item.name;
  switch (kind) {
    case 'references':
    case 'callers':
      // The order of `code_refs`: the compiler's before a name match, then by what the place does, then the place.
      return refKeyOf({ tier: item.tier, confidence: item.confidence, kind: item.use, distance: 0, path: item.path, line, col, handle: tie });
    case 'callees': {
      // In the order of the places where the asked function calls them.
      const at = item.at ?? item;
      return [0, 0, 0, 0, 0, at.path, at.span.startLine, at.span.startColumn, `${item.name}\u0000${item.path}`];
    }
    case 'hierarchy': {
      const relation = item.relation === undefined ? 3 : RELATION_RANK[item.relation];
      return [item.direction === 'subtype' ? 1 : 0, relation, 0, 0, 0, item.path, line, col, tie];
    }
    default:
      return [0, item.confidence === 'EXTRACTED' ? 0 : 1, 0, 0, 0, item.path, line, col, tie];
  }
}

/** Entries in their total order. Two items with one key would lose one over a page border, so each key is made its own. */
function ordered(entries: readonly Entry[]): Entry[] {
  const sorted = [...entries].sort((a, b) => compareRanked(a.key, b.key));
  let same = 0;
  return sorted.map((entry, at) => {
    const before = sorted[at - 1];
    same = before !== undefined && compareRanked(before.key, entry.key) === 0 ? same + 1 : 0;
    if (same === 0) return entry;
    const [a, b, c, d, e, file, line, col, tie] = entry.key;
    return { ...entry, key: [a, b, c, d, e, file, line, col, `${tie}\u0000${String(same).padStart(6, '0')}`] };
  });
}

/** The first element of the key keeps the two lists of `imports` apart; no other kind has two. */
function entryOf(kind: QuestionKind, list: ListName, item: MapItem): Entry {
  const [first, ...rest] = keyOf(kind, item);
  return { list, item, tier: item.tier, key: [list === 'importers' ? 1 : first, ...rest] };
}

const listHash = (entries: readonly Entry[]): string =>
  createHash('sha256')
    .update(JSON.stringify(entries.map((entry) => entry.key)))
    .digest('hex')
    .slice(0, LIST_HASH_CHARS);

interface Cursor {
  readonly list: string;
  readonly payload: CursorPayload;
}

/** A cursor from a caller is untrusted input: its size first, then its two parts. */
function readCursor(text: string, query: string): Cursor | CursorProblem {
  const { cursorMaxChars } = DEFAULT_QUERY_CONFIG;
  if (text.length > cursorMaxChars + LIST_HASH_CHARS + 1) return 'oversized';
  const list = text.slice(0, LIST_HASH_CHARS);
  if (!LIST_HASH.test(list) || text[LIST_HASH_CHARS] !== '.') return 'malformed';
  const decoded = decodeCursor(text.slice(LIST_HASH_CHARS + 1), query, cursorMaxChars);
  return decoded.ok ? { list, payload: decoded.payload } : decoded.problem;
}

/** What one back-end found for a question, before it is cut into a page. */
interface Found {
  readonly targets: readonly Target[];
  readonly entries: readonly Entry[];
  /** The lists that the answer has, also when one is empty. */
  readonly lists: readonly ListName[];
  readonly gaps: readonly Gap[];
  readonly reads: readonly BackEndRead[];
}

/** The kinds that ask about one symbol. */
const ABOUT_A_SYMBOL: ReadonlySet<QuestionKind> = new Set(['references', 'callers', 'callees', 'hierarchy']);

/** The list of a back-end, with what it lacks as gaps. */
function listed(question: MapQuestion, list: BackEndList): Found {
  const about = labelOf(question.target);
  const { targets } = list;
  // A file where a symbol is needed gives no empty list: the question was not answered.
  if (ABOUT_A_SYMBOL.has(question.kind) && targets.length > 0 && targets.every((target) => target.identity === null)) {
    return { targets, entries: [], lists: [], gaps: [{ code: 'needs_symbol', about }], reads: [list] };
  }
  const importers = list.importers ?? [];
  // What was not found has no list: an empty one would say that nothing uses it.
  if (targets.length === 0 && list.items.length === 0 && importers.length === 0) {
    return { targets, entries: [], lists: [], gaps: [{ code: 'not_found', about }], reads: [list] };
  }
  const gaps: Gap[] = [];
  if ('symbol' in question.target && targets.length > 1) gaps.push({ code: 'ambiguous', about });
  if (list.capped) gaps.push({ code: 'capped', about: question.kind });
  if (list.preciseMissing === true) gaps.push({ code: 'precise_tier_missing', about });
  return {
    targets,
    entries: [
      ...list.items.map((item) => entryOf(question.kind, 'results', item)),
      ...importers.map((item) => entryOf(question.kind, 'importers', item)),
    ],
    lists: question.kind === 'imports' ? ['results', 'importers'] : ['results'],
    gaps,
    reads: [list],
  };
}

/**
 * The files that use the targets, each once at its smallest hop, in the one order of `compareFiles`. A test file is a file
 * like the others here: a page says where the change goes, and `touch` says which tests to run.
 */
function filesOf(reached: readonly Reached[]): Entry[] {
  const { users, tests, distant } = orderFiles(reached);
  return [...users, ...tests, ...distant].map((file) => ({
    list: 'files',
    item: file,
    tier: weakestTier(file.places.map((place) => place.tier)),
    key: [file.hop, -file.uses, 0, 0, 0, file.path, 0, 0, ''],
  }));
}

/** Ask the route of the question. `impact` is the walk of `touch`; each other kind is one read of a back-end. */
function find(
  deps: TouchDeps,
  question: MapQuestion,
  options: AskOptions,
  depth: number,
  signal: AbortSignal,
  gaps: Gap[],
): Promise<{ readonly id: BackEndId; readonly answered: Found } | undefined> {
  const { kind, target } = question;
  const { worktree } = options;
  const ask = (backEnd: BackEnd): Promise<Found> | undefined => {
    if (kind !== 'impact') return backEnd.answer?.({ worktree, kind, target, signal }).then((list) => listed(question, list));
    return askBackEnd(backEnd, [target], { worktree, depth, signal }).then((answered) => ({
      targets: answered.targets,
      entries: filesOf(answered.reached),
      // With no target, or no depth, no users were asked for, so there is no list of them.
      lists: depth === 0 || answered.targets.length === 0 ? [] : ['files'],
      gaps: answered.gaps,
      reads: answered.reads,
    }));
  };
  return askRoute(deps, kind, languageOf(target), worktree, ask, gaps);
}

/** The kinds whose list is one of users, which is compared with a text search (./complete.ts). */
const GIVES_USERS: ReadonlySet<QuestionKind> = new Set(['references', 'callers', 'impact']);

/** What the route said, with the gaps of that one try. */
interface Asked {
  readonly result: Awaited<ReturnType<typeof find>>;
  readonly gaps: readonly Gap[];
}

export async function askMap(deps: TouchDeps, question: MapQuestion, options: AskOptions): Promise<MapAnswer> {
  const { kind, target } = question;
  const { impactDefaultDepth, impactMaxDepth, defaultLimit, maxLimit, cursorMaxChars } = DEFAULT_QUERY_CONFIG;
  const wanted = question.depth ?? impactDefaultDepth;
  // Only the depth of `impact` changes which items exist, so only that depth binds a cursor.
  const depth = kind === 'impact' ? Math.max(0, Math.min(Math.floor(wanted), impactMaxDepth)) : 0;
  const limit = Math.max(1, Math.min(Math.floor(question.limit ?? defaultLimit), maxLimit));
  const query = queryHash('code_map', {
    worktree: options.worktree,
    kind,
    name: 'symbol' in target ? target.symbol : String(target.line ?? ''),
    mode: `${'symbol' in target ? 'symbol' : 'path'}:${String(depth)}`,
    path: target.path,
  });

  let cursor: Cursor | undefined;
  if (question.cursor !== undefined) {
    const read = readCursor(question.cursor, query);
    if (typeof read === 'string') return { kind, targets: [], gaps: [{ code: 'bad_cursor', about: read }], degraded: [] };
    cursor = read;
  }

  const gaps: Gap[] = [];
  const asksUsers = GIVES_USERS.has(kind) && (kind !== 'impact' || depth > 0);
  const searcher = asksUsers ? searcherOf(deps.backEnds.alpha) : undefined;
  const failed = (): void => void gaps.push({ code: 'back_end_failed', about: 'alpha' });
  const time = timed(options);
  let result: Awaited<ReturnType<typeof find>>;
  let complete: Completeness | undefined;
  try {
    const { list, snapshot, moved } = await withSnapshot<Asked>(
      searcher,
      options.worktree,
      async () => {
        const found: Gap[] = [];
        return { result: await find(deps, question, options, depth, time.signal, found), gaps: found };
      },
      (asked) => (asked.result?.id === 'alpha' ? asked.result.answered.reads : []),
      failed,
    );
    result = list.result;
    gaps.push(...list.gaps);

    const answered = result?.answered;
    if (asksUsers && answered !== undefined && answered.targets.length > 0 && answered.lists.length > 0) {
      complete = NOT_COMPARED;
      if (searcher !== undefined && snapshot !== undefined) {
        try {
          const names = await namesOf(searcher, options.worktree, answered.targets);
          const search = handOn(searcher, options.worktree);
          const comparison = { searcher, worktree: options.worktree, snapshot, search, readText: deps.readText, signal: time.signal };
          // Each page is a part of one list, so the comparison is with all of it.
          complete = await compare(comparison, names, {
            files: answered.entries.map((entry) => entry.item.path),
            own: answered.targets.map((target) => target.path),
            watermark: moved ?? snapshot.watermark,
            capped: time.signal.aborted || [...gaps, ...answered.gaps].some((gap) => gap.code === 'capped'),
          });
        } catch (error) {
          if (error instanceof NotInRepo || error instanceof MapClosed) throw error;
          failed();
        }
      }
    }
    if (answered?.gaps.some((gap) => gap.code === 'not_found') === true) {
      await noteNotIndexed(deps.backEnds.alpha, { worktree: options.worktree, snapshot, signal: time.signal }, gaps);
    }
    if (time.signal.aborted) gaps.push({ code: 'capped', about: 'time' });
  } finally {
    time.stop();
  }
  if (result === undefined) return { kind, targets: [], gaps, degraded: [] };

  const { id, answered } = result;
  gaps.push(...answered.gaps);
  // The alpha list comes from the names that a function takes from elsewhere, never from those that it declares.
  if (kind === 'callees' && id === 'alpha' && answered.lists.length > 0) gaps.push({ code: 'local_calls_missing', about: labelOf(target) });
  // A class that extends an expression, such as a mixin, has no heritage name, and only the compiler knows what it is.
  const isType = (of: Target): boolean => of.kind === 'class' || of.kind === 'interface';
  const items = answered.entries.map((entry) => entry.item as MapItem);
  if (kind === 'hierarchy' && answered.targets.some(isType) && !items.some((item) => item.tier === 'precise')) {
    gaps.push({ code: 'precise_tier_missing', about: labelOf(target) });
  }
  if (kind === 'impact' && answered.targets.length > 0) {
    if (depth === 0) gaps.push({ code: 'depth_zero', about: '' });
    if (wanted > impactMaxDepth) gaps.push({ code: 'depth_reduced', about: '' });
  }

  let watermark: Watermark | undefined;
  const degraded = new Set<DegradedCode>();
  for (const read of answered.reads) {
    if (watermark === undefined || read.watermark.seq > watermark.seq) watermark = read.watermark;
    for (const code of read.degraded) degraded.add(code);
  }
  const seq = watermark?.seq ?? 0;

  const entries = ordered(answered.entries);
  const list = listHash(entries);
  if (cursor !== undefined) {
    if (cursor.payload.seq !== seq) degraded.add('watermark_moved');
    // The index, or the tier of an item, changed. An item can now stand before the cursor, so the pages can lose it.
    if (cursor.list !== list) gaps.push({ code: 'list_changed', about: '' });
  }
  const page = pageAfter(entries, cursor?.payload.key, limit);

  let more: string | undefined;
  const end = page.kept[page.kept.length - 1];
  if (page.more && end !== undefined) {
    const next = encodeCursor({ key: end.key, query, seq }, cursorMaxChars);
    if (next === null) gaps.push({ code: 'capped', about: 'cursor' });
    else more = `${list}.${next}`;
  }

  // The tier and the total are of the whole list, so each page says the same of them.
  const section = <T extends MapItem | FileUse>(name: ListName): Section<T> => {
    const all = entries.filter((entry) => entry.list === name);
    return {
      items: page.kept.filter((entry) => entry.list === name).map((entry) => entry.item as T),
      back_end: id,
      tier: weakestTier(all.map((entry) => entry.tier)),
      total: all.length,
    };
  };

  const lacks: ReadonlySet<GapCode> = new Set(['capped', 'precise_tier_missing', 'local_calls_missing']);
  const whole = !gaps.some((gap) => lacks.has(gap.code));
  return {
    // First, so that it is read before the list that it speaks of.
    ...(complete === undefined ? {} : { complete }),
    kind,
    targets: answered.targets,
    ...(answered.lists.includes('results') ? { results: section<MapItem>('results') } : {}),
    ...(answered.lists.includes('importers') ? { importers: section<MapItem>('importers') } : {}),
    ...(answered.lists.includes('files') ? { files: section<FileUse>('files') } : {}),
    ...(more === undefined ? {} : { more }),
    ...(!page.more && whole && answered.lists.length > 0 ? { last: true as const } : {}),
    gaps: [...new Map(gaps.map((gap) => [`${gap.code}\u0000${gap.about}`, gap])).values()],
    degraded: [...degraded],
    ...(watermark === undefined ? {} : { watermark }),
  };
}
