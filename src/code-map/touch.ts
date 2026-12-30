/**
 * `touch`, the default question of the Code Map (ADR 34 decision 1, proposed): what a change to these targets touches.
 * The routing table names the back-ends to ask. The first one that is available and does not fail says what the refs
 * name and who uses that. The answer lists files, in the one order of `orderFiles`, whichever back-end gave them.
 */
import { symbolKey } from '../facts/index.ts';
import type { DegradedCode, SymbolIdentity, Watermark } from '../facts/index.ts';
import { DEFAULT_QUERY_CONFIG, breathe, weakestTier } from '../query/index.ts';
import { affectedTests, isTestPath } from './affected-tests.ts';
import type { AffectedTests, TestSearch } from './affected-tests.ts';
import { NOT_COMPARED, compare, handOn, namesOf, searcherOf, withSnapshot } from './checked.ts';
import type { Names, ReadText, Search, Searcher } from './checked.ts';
import { COMPLETE_LIMITS, unlessLate } from './complete.ts';
import { TEST_NOTES } from './messages.ts';
import { languageOf, routeFor } from './routing.ts';
import type { Language, RoutingTable } from './routing.ts';
import { sdkUses } from './sdk-uses.ts';
import { foldersAbove, subsystemsOf } from './subsystems.ts';
import { MapClosed, NotInRepo } from './types.ts';
import type {
  BackEnd,
  BackEndId,
  BackEndRead,
  BackEndStatus,
  Completeness,
  FileUse,
  Gap,
  MapSnapshot,
  MapTier,
  MapUse,
  PendingPaths,
  QuestionKind,
  SdkDeps,
  SdkUse,
  Section,
  SourceUses,
  Target,
  TargetRef,
  Subsystem,
  TestFile,
  TouchAnswer,
  UsePlace,
} from './types.ts';

export interface TouchDeps {
  readonly backEnds: Readonly<Partial<Record<BackEndId, BackEnd>>>;
  readonly routing: RoutingTable;
  /** The SDKs that uses are reported from; without it, the uses are listed with no facts. */
  readonly sdk?: SdkDeps | undefined;
  /** The text of a file, for the comparison of a list of users with a text search (./complete.ts). */
  readonly readText?: ReadText | undefined;
}

/** The time a question may take where its caller names none. */
export const DEFAULT_WAIT_MS = 5000;

/** The most test files, and bytes of their text, that one question searches. */
const TEST_SEARCH = { files: 2000, bytes: 16 * 1024 * 1024 } as const;

export interface TouchOptions {
  readonly worktree: string;
  /** Hops of users: 2 by default, at most 5; 0 gives the targets only. */
  readonly depth?: number;
  /** The most files of one section of the answer. */
  readonly files?: number;
  /** The time the question may take; what is not read by then is left out, with the gap `capped`. */
  readonly waitMs?: number;
  readonly signal?: AbortSignal;
  /**
   * The files that the question gives as they will be. The back-end that the caller hands in reads them; here they are
   * marked, and codegraph, which cannot read them, is not asked.
   */
  readonly pending?: PendingPaths;
}

/** What each back-end is asked with. */
export interface Asking {
  readonly worktree: string;
  readonly depth: number;
  readonly signal: AbortSignal;
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

interface Placed {
  readonly path: string;
  readonly span?: { readonly startLine: number; readonly startColumn: number };
}

const byPlace = (a: Placed, b: Placed): number =>
  byText(a.path, b.path) || (a.span?.startLine ?? 0) - (b.span?.startLine ?? 0) || (a.span?.startColumn ?? 0) - (b.span?.startColumn ?? 0);

/** One key for a symbol, whatever its place, or for a file. */
const keyOf = (item: { readonly identity: SymbolIdentity | null; readonly path: string }): string =>
  item.identity === null ? `f:${item.path}` : `s:${symbolKey(item.identity)}`;

export const labelOf = (ref: TargetRef): string => {
  if ('symbol' in ref) return ref.symbol;
  return ref.line === undefined ? ref.path : `${ref.path}:${String(ref.line)}`;
};

/** A use and the target that it was found from. */
export interface Reached {
  readonly use: MapUse;
  readonly target: Target;
}

/** What orders a file among the files of its section. */
export interface Ranked {
  /** Absent where no walk reaches the file; such a file comes last. */
  readonly hop?: number;
  readonly uses: number;
  readonly path: string;
}

/** The order inside one section: the smaller hop, then more uses, then the path. */
export const compareFiles = (a: Ranked, b: Ranked): number =>
  (a.hop ?? Number.MAX_SAFE_INTEGER) - (b.hop ?? Number.MAX_SAFE_INTEGER) || b.uses - a.uses || byText(a.path, b.path);

export interface OrderedFiles {
  readonly users: readonly FileUse[];
  readonly tests: readonly FileUse[];
  readonly distant: readonly FileUse[];
}

/** A target is no use of itself, a file neither imports nor uses itself, and a test is no affected test of itself. */
function isItself({ use, target }: Reached): boolean {
  if (use.path !== target.path) return false;
  if (target.identity === null || isTestPath(target.path)) return true;
  return use.identity === null ? use.via === 'import' : symbolKey(use.identity) === symbolKey(target.identity);
}

/**
 * The one ranking rule of a `touch` answer (D-14): the files that use a target directly, then the tests that a change
 * may break, then the files that are further away, by hop. Inside a section, files with more uses come first, and then
 * the order of their paths. A file stands once, at its smallest hop, with the uses of that hop.
 */
export function orderFiles(reached: readonly Reached[]): OrderedFiles {
  const found = new Map<string, { hop: number; readonly places: Map<string, UsePlace>; readonly of: Map<string, Target> }>();
  for (const each of reached) {
    const { use, target } = each;
    if (isItself(each)) continue;
    let file = found.get(use.path);
    if (file === undefined || use.hop < file.hop) {
      file = { hop: use.hop, places: new Map(), of: new Map() };
      found.set(use.path, file);
    }
    if (use.hop > file.hop) continue;
    file.of.set(keyOf(target), target);
    const known = file.places.get(keyOf(use));
    const inside = known?.inside === true || use.path === target.path;
    const kept = known === undefined || byPlace(use, known) < 0 ? use : known;
    file.places.set(keyOf(use), inside ? { ...kept, inside: true } : kept);
  }
  const files: FileUse[] = [...found].map(([path, file]) => ({
    path,
    hop: file.hop,
    uses: file.places.size,
    of: [...file.of.values()].sort(byPlace),
    places: [...file.places.values()].sort((a, b) => byPlace(a, b) || byText(a.name, b.name)),
  }));
  files.sort(compareFiles);
  const others = files.filter((file) => !isTestPath(file.path));
  return {
    users: others.filter((file) => file.hop === 1),
    tests: files.filter((file) => isTestPath(file.path)),
    distant: others.filter((file) => file.hop > 1),
  };
}

/** What one back-end said about the refs of one language. */
export interface Answered {
  readonly targets: readonly Target[];
  readonly reached: readonly Reached[];
  readonly gaps: readonly Gap[];
  readonly reads: readonly BackEndRead[];
}

/** One walk for each target, so that each use says which target it reaches. */
export async function askBackEnd(backEnd: BackEnd, refs: readonly TargetRef[], asking: Asking): Promise<Answered> {
  const targets = new Map<string, Target>();
  const reached: Reached[] = [];
  const gaps: Gap[] = [];
  const reads: BackEndRead[] = [];
  for (const ref of refs) {
    const found = await backEnd.resolve(asking.worktree, ref);
    reads.push(found);
    if (found.targets.length === 0) gaps.push({ code: 'not_found', about: labelOf(ref) });
    if ('symbol' in ref && found.targets.length > 1) gaps.push({ code: 'ambiguous', about: ref.symbol });
    if (found.capped) gaps.push({ code: 'capped', about: labelOf(ref) });
    for (const target of found.targets) targets.set(keyOf(target), target);
  }
  for (const target of asking.depth === 0 ? [] : targets.values()) {
    await breathe();
    if (asking.signal.aborted) break;
    const found = await backEnd.dependents([target], {
      worktree: asking.worktree,
      depth: asking.depth,
      cap: DEFAULT_QUERY_CONFIG.impactRowCapPerHop,
      signal: asking.signal,
    });
    reads.push(found);
    if (found.capped) gaps.push({ code: 'capped', about: 'users' });
    for (const use of found.uses) reached.push({ use, target });
  }
  return { targets: [...targets.values()], reached, gaps, reads };
}

/**
 * The gap `stale` of a back-end that is behind, with the number of files it has not read where that number is known.
 * A file whose content `pending` gives was read, so it is not one of them.
 */
function lagOf({ unread = [], unsure }: BackEndStatus, pending: readonly string[] | undefined): Gap[] {
  const given = new Set(pending);
  const left = unread.filter((path) => !given.has(path)).length;
  // All that was not read came with the question.
  if (unsure !== true && unread.length > 0 && left === 0) return [];
  return [{ code: 'stale', about: unsure === true || left === 0 ? '' : String(left) }];
}

/**
 * After a target was not found: it can be in a file that the index does not hold. The look of the text search, run for
 * this too, says how many there are, and the gap `stale` of `gaps` gives the number. Those of `pending` were read.
 */
export async function noteNotIndexed(
  alpha: BackEnd | undefined,
  asked: {
    readonly worktree: string;
    readonly snapshot: MapSnapshot | undefined;
    readonly signal: AbortSignal;
    readonly pending?: readonly string[] | undefined;
  },
  gaps: Gap[],
): Promise<void> {
  const { worktree, snapshot, signal } = asked;
  if (alpha?.snapshot === undefined || alpha.notIndexed === undefined) return;
  const look = async (): Promise<readonly string[]> => alpha.notIndexed!(worktree, snapshot ?? (await alpha.snapshot!(worktree)), signal);
  // A look that fails or does not end adds nothing: the answer already says that the target was not found.
  const found = await unlessLate(
    look().catch(() => undefined),
    signal,
  );
  const given = new Set(asked.pending);
  const count = found?.filter((path) => !given.has(path)).length ?? 0;
  if (count === 0) return;
  const at = gaps.findIndex((gap) => gap.code === 'stale');
  if (at === -1) gaps.push({ code: 'stale', about: String(count) });
  // No number says that it is not known how much was not read.
  else if (gaps[at]!.about !== '') gaps[at] = { code: 'stale', about: String(Math.max(Number(gaps[at]!.about), count)) };
}

/**
 * Ask the back-ends of the route of one kind and language, in order. One that is not there or not ready, one that does
 * not answer this kind (`ask` gives undefined) and one that fails becomes a gap, and the next one is asked. Only
 * `NotInRepo` and `MapClosed` are thrown.
 *
 * With `pending`, the question is about content that is not written. codegraph reads the files on disk, so it is not
 * asked: the alpha is, in its place, and a gap says so when it gives the answer.
 */
export async function askRoute<T>(
  deps: TouchDeps,
  kind: QuestionKind,
  language: Language,
  worktree: string,
  ask: (backEnd: BackEnd) => Promise<T> | undefined,
  gaps: Gap[],
  pending?: readonly string[],
): Promise<{ readonly id: BackEndId; readonly answered: T } | undefined> {
  const route = routeFor(kind, language, deps.routing);
  if (route === 'not_routed') {
    gaps.push({ code: 'not_routed', about: kind });
    return undefined;
  }
  let { backEnds } = route;
  const inPlace = pending !== undefined && backEnds.includes('codegraph');
  if (inPlace) {
    backEnds = [...new Set(backEnds.map((id) => (id === 'codegraph' ? 'alpha' : id)))];
  }
  for (const id of backEnds) {
    const backEnd = deps.backEnds[id];
    try {
      const status = backEnd === undefined ? undefined : await backEnd.status(worktree);
      const state = status?.state;
      const asked = backEnd === undefined || (state !== 'ready' && state !== 'behind') ? undefined : ask(backEnd);
      if (asked === undefined) {
        gaps.push({ code: 'back_end_unavailable', about: id });
        continue;
      }
      const answered = await asked;
      // Only an answer that came can say what it was made from.
      if (inPlace && id === 'alpha') gaps.push({ code: 'pending_answered_by_alpha', about: 'codegraph' });
      if (status !== undefined && state === 'behind') gaps.push(...lagOf(status, pending));
      return { id, answered };
    } catch (error) {
      if (error instanceof NotInRepo || error instanceof MapClosed) throw error;
      gaps.push({ code: 'back_end_failed', about: id });
    }
  }
  return undefined;
}

/** The signal of a question: its caller's, and one that fires when its time is over. */
export function timed(options: Pick<TouchOptions, 'waitMs' | 'signal'>): { readonly signal: AbortSignal; stop(): void } {
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(), options.waitMs ?? DEFAULT_WAIT_MS);
  return {
    signal: options.signal === undefined ? late.signal : AbortSignal.any([options.signal, late.signal]),
    stop: () => clearTimeout(timer),
  };
}

/** Each gap once, in the order in which it was first found. */
const once = (gaps: readonly Gap[]): Gap[] => [...new Map(gaps.map((gap) => [`${gap.code}\u0000${gap.about}`, gap])).values()];

/** What the search of the test files takes from the comparison of the lists with a text search. */
interface Shared {
  /** The snapshot taken before the list; without it, the search takes its own. */
  readonly snapshot: MapSnapshot | undefined;
  readonly search: Search | undefined;
  /** The names that the comparison searches, so that this search reads the test files for both. */
  readonly names: readonly string[];
}

/**
 * The search of the test files, by the alpha back-end, whichever back-end gave the list: over a snapshot taken for this
 * question. `seen` gets the watermark of that snapshot.
 */
function testSearch(deps: TouchDeps, asking: Asking, shared: Shared, seen: (read: Watermark) => void): TestSearch | undefined {
  const alpha = deps.backEnds.alpha;
  if (alpha?.snapshot === undefined || alpha.searchText === undefined) return undefined;
  return async (wordsFor) => {
    const snapshot = shared.snapshot ?? (await alpha.snapshot!(asking.worktree));
    seen(snapshot.watermark);
    const files = [...snapshot.files.keys()];
    const words = wordsFor(files);
    if (shared.search === undefined) {
      const paths = files.filter(isTestPath);
      return alpha.searchText!(asking.worktree, words, { ...TEST_SEARCH, snapshot, paths, signal: asking.signal });
    }
    // The comparison reads every file for the names. One pass finds the words of both, so no file is read twice.
    const { files: most, bytes } = COMPLETE_LIMITS;
    const found = await shared.search([...new Set([...words, ...shared.names])], { files: most, bytes, snapshot, signal: asking.signal });
    return {
      ...found,
      hits: found.hits.filter((hit) => words.includes(hit.word) && isTestPath(hit.path)),
      changed: found.changed.filter(isTestPath),
    };
  };
}

/** The package folders among those above the files, by the alpha back-end, whichever back-end gave the list. */
async function packagesOf(deps: TouchDeps, worktree: string, files: readonly TestFile[]): Promise<ReadonlySet<string>> {
  const alpha = deps.backEnds.alpha;
  const folders = foldersAbove(files);
  if (alpha?.packageFolders === undefined || folders.length === 0) return new Set();
  return new Set(await alpha.packageFolders(worktree, folders));
}

/** The imports of `paths`, in that order, by the alpha back-end. What is left when the time is over is not read. */
async function sourcesOf(
  deps: TouchDeps,
  asking: Asking,
  paths: readonly string[],
  seen: (read: BackEndRead) => void,
): Promise<SourceUses[]> {
  const alpha = deps.backEnds.alpha;
  const sources: SourceUses[] = [];
  if (alpha?.sourceOf === undefined) return sources;
  for (const path of paths) {
    await breathe();
    if (asking.signal.aborted) break;
    const read = await alpha.sourceOf(asking.worktree, path);
    seen(read);
    if (read.source !== null) sources.push(read.source);
  }
  return sources;
}

const tiersOf = (files: readonly TestFile[]): MapTier[] => files.flatMap((file) => file.places.map((place) => place.tier));

/** The walks of all languages of one question. */
interface Walked {
  readonly targets: ReadonlyMap<string, Target>;
  readonly reached: readonly Reached[];
  readonly gaps: readonly Gap[];
  readonly reads: readonly BackEndRead[];
  /** Those of `reads` that the alpha back-end read from the index. */
  readonly ofIndex: readonly BackEndRead[];
  readonly answeredBy: BackEndId | null;
}

async function walkOf(
  deps: TouchDeps,
  byLanguage: ReadonlyMap<Language, readonly TargetRef[]>,
  asking: Asking,
  pending: readonly string[] | undefined,
): Promise<Walked> {
  const targets = new Map<string, Target>();
  const reached: Reached[] = [];
  const gaps: Gap[] = [];
  const reads: BackEndRead[] = [];
  const ofIndex: BackEndRead[] = [];
  let answeredBy: BackEndId | null = null;
  for (const [language, ofLanguage] of byLanguage) {
    const ask = (backEnd: BackEnd) => askBackEnd(backEnd, ofLanguage, asking);
    const result = await askRoute(deps, 'impact', language, asking.worktree, ask, gaps, pending);
    if (result === undefined) continue;
    const { id, answered } = result;
    answeredBy ??= id;
    gaps.push(...answered.gaps);
    reached.push(...answered.reached);
    reads.push(...answered.reads);
    if (id === 'alpha') ofIndex.push(...answered.reads);
    for (const target of answered.targets) targets.set(keyOf(target), target);
  }
  return { targets, reached, gaps, reads, ofIndex, answeredBy };
}

export async function touch(deps: TouchDeps, refs: readonly TargetRef[], options: TouchOptions): Promise<TouchAnswer> {
  const gaps: Gap[] = [];
  const degraded = new Set<DegradedCode>();
  let watermark: Watermark | undefined;

  const { impactDefaultDepth, impactMaxDepth, defaultLimit } = DEFAULT_QUERY_CONFIG;
  const wanted = options.depth ?? impactDefaultDepth;
  const depth = Math.max(0, Math.min(Math.floor(wanted), impactMaxDepth));
  const limit = options.files ?? defaultLimit;

  if (refs.length === 0) gaps.push({ code: 'no_target', about: '' });
  const { pending } = options;
  for (const path of pending?.notRead ?? []) gaps.push({ code: 'pending_not_read', about: path });
  const handed = new Set(pending?.read);
  /** `item` with the mark of content that is not written, when its file was read from such content. */
  const marked = <T extends { readonly path: string }>(item: T): T => (handed.has(item.path) ? { ...item, pending: true } : item);
  const byLanguage = new Map<Language, TargetRef[]>();
  for (const ref of refs) byLanguage.set(languageOf(ref), [...(byLanguage.get(languageOf(ref)) ?? []), ref]);

  const later = (read: Watermark): void => {
    if (watermark === undefined || read.seq > watermark.seq) watermark = read;
  };
  const seen = (read: BackEndRead): void => {
    later(read.watermark);
    for (const code of read.degraded) degraded.add(code);
  };

  const time = timed(options);
  const asking: Asking = { worktree: options.worktree, depth, signal: time.signal };
  let files: OrderedFiles;
  let tests: AffectedTests;
  /** Every file that the change reaches, those that a section does not show too. */
  let affected: readonly TestFile[];
  let packages: ReadonlySet<string> = new Set();
  let sources: readonly SourceUses[] = [];
  /** True when more files use the targets directly than are read for their SDK uses. */
  let unread = false;
  let targets: ReadonlyMap<string, Target>;
  let answeredBy: BackEndId | null;
  /** What the lists of users may miss; absent where no users were asked for. */
  let complete: Completeness | undefined;
  const failed = (): void => void gaps.push({ code: 'back_end_failed', about: 'alpha' });
  const caught = (error: unknown): void => {
    if (error instanceof NotInRepo || error instanceof MapClosed) throw error;
    failed();
  };
  try {
    const searcher: Searcher | undefined = depth === 0 || refs.length === 0 ? undefined : searcherOf(deps.backEnds.alpha);
    const { list: walked, snapshot, moved } = await withSnapshot(
      searcher,
      asking.worktree,
      () => walkOf(deps, byLanguage, asking, pending?.read),
      (walk) => walk.ofIndex,
      failed,
    );
    targets = walked.targets;
    answeredBy = walked.answeredBy;
    gaps.push(...walked.gaps);
    if (walked.gaps.some((gap) => gap.code === 'not_found')) {
      await noteNotIndexed(deps.backEnds.alpha, { worktree: asking.worktree, snapshot, signal: time.signal, pending: pending?.read }, gaps);
    }
    for (const read of walked.reads) seen(read);
    files = orderFiles(walked.reached.map(({ use, target }) => ({ use: marked(use), target })));
    const sought = depth === 0 ? [] : [...targets.values()].sort(byPlace);

    let names: Names | undefined;
    if (searcher !== undefined && snapshot !== undefined && sought.length > 0) {
      try {
        names = await namesOf(searcher, asking.worktree, sought);
      } catch (error) {
        caught(error);
      }
    }
    const search = searcher === undefined ? undefined : handOn(searcher, asking.worktree);
    const compared = names !== undefined && names.names.length > 0;
    const shared: Shared = { snapshot, search: compared ? search : undefined, names: names?.names ?? [] };
    try {
      tests = await affectedTests(files.tests, testSearch(deps, asking, shared, later), sought);
    } catch (error) {
      caught(error);
      tests = await affectedTests(files.tests, undefined, sought);
    }
    affected = [...files.users, ...tests.items, ...files.distant];

    if (sought.length > 0) {
      complete = NOT_COMPARED;
      if (searcher !== undefined && snapshot !== undefined && search !== undefined && names !== undefined) {
        // Only what a section shows is in a list. What it does not show is named by the line.
        const shown = tests.items.slice(0, limit);
        const listed = [...files.users.slice(0, limit), ...shown.filter((file) => file.places.length > 0), ...files.distant.slice(0, limit)];
        const comparison = { searcher, worktree: asking.worktree, snapshot, search, readText: deps.readText, signal: time.signal };
        try {
          complete = await compare(comparison, names, {
            files: listed.map((file) => file.path),
            own: sought.map((target) => target.path),
            watermark: moved ?? snapshot.watermark,
            capped:
              time.signal.aborted ||
              tests.cut ||
              gaps.some((gap) => gap.code === 'capped') ||
              [files.users, tests.items, files.distant].some((all) => all.length > limit),
            // The tests section already says of these files that their text names a target.
            told: shown.filter((file) => file.namedInText === true).map((file) => file.path),
          });
        } catch (error) {
          caught(error);
        }
      }
    }

    try {
      packages = await packagesOf(deps, options.worktree, affected);
      // The imports of the targets' own files come first, then those of their direct users.
      const paths = [...new Set([...[...targets.values()].sort(byPlace), ...files.users].map((each) => each.path))];
      unread = deps.backEnds.alpha?.sourceOf !== undefined && paths.length > limit;
      sources = await sourcesOf(deps, asking, paths.slice(0, limit), seen);
    } catch (error) {
      if (error instanceof NotInRepo || error instanceof MapClosed) throw error;
      gaps.push({ code: 'back_end_failed', about: 'alpha' });
    }
    if (tests.cut) gaps.push({ code: 'capped', about: 'tests' });
    if (time.signal.aborted) gaps.push({ code: 'capped', about: 'time' });
  } finally {
    time.stop();
  }

  if (targets.size > 0 && depth === 0) gaps.push({ code: 'depth_zero', about: '' });
  if (targets.size > 0 && wanted > impactMaxDepth) gaps.push({ code: 'depth_reduced', about: '' });

  const section = <T>(name: 'users' | 'tests' | 'distant' | 'subsystems' | 'sdk', all: readonly T[], tiers: readonly MapTier[]): Section<T> => {
    if (all.length > limit) gaps.push({ code: 'capped', about: name });
    return { items: all.slice(0, limit), back_end: answeredBy, tier: weakestTier(tiers), total: all.length };
  };
  const users = section('users', files.users.map(marked), tiersOf(files.users));
  const note = tests.unsearched ? `${TEST_NOTES.may_be_missing} ${TEST_NOTES.not_searched}` : TEST_NOTES.may_be_missing;
  const testSection = { ...section('tests', tests.items.map(marked), tiersOf(tests.items)), note };
  const distant = section('distant', files.distant.map(marked), tiersOf(files.distant));
  const subsystems = section<Subsystem>('subsystems', subsystemsOf(affected, packages), tiersOf(affected));
  const used = sdkUses(sources, deps.sdk);
  // An import is read from the syntax of its file, so the section has the lowest tier.
  const sdk = section<SdkUse>('sdk', used.uses, []);
  if (unread || used.cut) gaps.push({ code: 'capped', about: 'sdk' });
  if (used.missing) gaps.push({ code: 'sdk_facts_missing', about: '' });
  return {
    // First, so that it is read before a list that it speaks of.
    ...(complete === undefined ? {} : { complete }),
    targets: [...targets.values()].sort(byPlace),
    users,
    tests: testSection,
    distant,
    subsystems,
    sdk,
    gaps: once(gaps),
    degraded: [...degraded],
    ...(watermark === undefined ? {} : { watermark }),
    ...(pending === undefined ? {} : { pending: [...pending.read] }),
  };
}
