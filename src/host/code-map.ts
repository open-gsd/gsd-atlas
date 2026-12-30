/**
 * The Host's end of the Code Map (ADR 34, proposed): the map over the read that a Tenant lends for one question, and the
 * envelope of what it answers. `ask impact` (D-13) and `ask history` (HIST-01) are the callers.
 */
import fs from 'node:fs';

import {
  CURSOR_REFUSED,
  GAPS,
  HISTORY_GAPS,
  INCOMPLETE_LINE,
  INCOMPLETE_WHY,
  MapClosed,
  NotInRepo,
  PAGE_COMMITS,
  changedSince,
  createAlphaBackEnd,
  createAlphaStatus,
  createCodeMap,
  definitionsIn,
  mapStatus,
  ruleHistory,
  whenChanged,
} from '../code-map/index.ts';
import type {
  ChangeList,
  ChangeQuestion,
  CheckPlace,
  Gap,
  HistoryDeps,
  HistoryGap,
  HistoryGapCode,
  IncompleteReason,
  MapUse,
  PendingPaths,
  RuleDeps,
  RuleHistory,
  RuleTree,
  SdkDeps,
  SdkFact,
  SdkUse,
  Since,
  SinceAnswer,
  SinceCommit,
  SinceDeps,
  Subsystem,
  Target,
  TargetRef,
  TestFile,
  TouchAnswer,
} from '../code-map/index.ts';
import { StoreClosed, openCatalog } from '../fact-store/index.ts';
import { okEnvelope } from '../facts/index.ts';
import type { DegradedCode, Envelope, PendingFile, Request, Span, UntrustedEntry } from '../facts/index.ts';
import {
  NO_REFERRER_HINT,
  OUTPUT_TOO_LARGE_MESSAGE,
  cleanField,
  createCitations,
  createLineReader,
  cutToBudget,
  errorEnvelope,
  estimateTokens,
  fenceText,
  memoLineText,
  newNonce,
  notIndexed,
  weakestTier,
  withDegraded,
} from '../query/index.ts';
import type { CodeMapState } from '../query/index.ts';
import type { KeptHashes, SourceTree } from '../source-tree/index.ts';
import { linesIn } from '../rulebook/index.ts';
import { lookup } from '../sdk/index.ts';
import type { SdkAvailability } from '../sdk/index.ts';
import type { MapReading, ReadView, Tenant, Turn } from '../tenant/index.ts';

export const CODE_MAP_TOUCH_SCHEMA = 'gsd-atlas.code-map-touch/1';

/** The most uses of one file, and lines that name a target, that an answer shows; the row has the number of uses. */
const PLACES_SHOWN = 5;

/** The sections of files, in the order of D-14. */
const SECTIONS = ['users', 'tests', 'distant'] as const;
type SectionName = (typeof SECTIONS)[number];

/** All the sections of an answer, in that order. */
const ALL_SECTIONS = [...SECTIONS, 'subsystems', 'sdk'] as const;

/** The most changed files that the token budget keeps before the lists of users; the rest it cuts first. */
const CHANGED_KEPT_FIRST = 20;

/** One row of the answer that the token budget can cut. */
type Shown =
  | { readonly section: 'check'; readonly place: CheckPlace }
  | { readonly section: 'changed'; readonly path: string }
  | { readonly section: SectionName; readonly file: TestFile }
  | { readonly section: 'subsystems'; readonly subsystem: Subsystem }
  | { readonly section: 'sdk'; readonly use: SdkUse };

/** What the catalog says of one symbol in one SDK, without its empty fields. */
const availabilityShown = ({ platform, ...changes }: SdkAvailability): object => ({
  platform: cleanField(platform),
  ...Object.fromEntries(
    Object.entries(changes).flatMap(([field, value]: [string, string | readonly string[] | null]) => {
      if (value === null || value.length === 0) return [];
      return [[field, typeof value === 'string' ? cleanField(value) : value.map(cleanField)]];
    }),
  ),
});

/** What `ask impact` asks the Code Map. */
export interface ImpactQuestion {
  readonly worktree: string;
  readonly refs: readonly TargetRef[];
  readonly budgetTokens?: number | undefined;
  /** Files as they will be; the question is answered as if they were written, and nothing of them is kept. */
  readonly pending?: readonly PendingFile[] | undefined;
}

/** A path, and the line that may stand after it: `src/a.ts:12`. */
const PATH_AND_LINE = /^(.+):([1-9][0-9]{0,8})$/;

/**
 * What the arguments name. With `symbols`, each symbol is a target, and one path keeps to its definitions in that file.
 * Without them, each path is one. `rooted` makes a path of the caller a path from the worktree's root.
 */
export function refsOf(symbols: readonly string[], paths: readonly string[], rooted: (path: string) => string): TargetRef[] {
  const split = paths.map((each) => {
    const [, file, line] = PATH_AND_LINE.exec(each) ?? [];
    return file === undefined ? { path: rooted(each) } : { path: rooted(file), line: Number(line) };
  });
  if (symbols.length === 0) return split;
  const only = split.length === 1 ? split[0] : undefined;
  return symbols.map((symbol) => ({ symbol, ...(only === undefined ? {} : { path: only.path }) }));
}

/** What a rendering reads the cited lines through; without it, nothing is cited. */
export interface Asked {
  readonly view: ReadView;
  readonly worktree: string;
  readonly budgetTokens?: number | undefined;
}

type Cited = { readonly path: string; readonly span?: Span; readonly confidence: MapUse['confidence']; readonly handle?: string };

/** The name of a target in the rows; with its line where two targets have one name. */
function labels(targets: readonly Target[]): (target: Target) => string {
  const names = targets.map((target) => target.name);
  return (target) =>
    cleanField(
      target.span === undefined || names.indexOf(target.name) === names.lastIndexOf(target.name)
        ? target.name
        : `${target.path}:${String(target.span.startLine + 1)}`,
    );
}

/**
 * The line that says that the lists of users may miss files (D-15); absent where nothing is known to be missing. `cut`
 * says that the budget left out rows of a list of users, which makes that list one that misses files too.
 */
function incompleteOf(answer: TouchAnswer, cut: boolean, check: readonly CheckPlace[], changed: readonly string[]): object | undefined {
  const { complete } = answer;
  if (complete === undefined || (complete.complete && !cut)) return undefined;
  const why: readonly IncompleteReason[] = cut && !complete.why.includes('list_capped') ? [...complete.why, 'list_capped'] : complete.why;
  return {
    text: complete.total === 0 ? INCOMPLETE_LINE.no_files : INCOMPLETE_LINE.files,
    why: why.map((code) => ({ code, text: INCOMPLETE_WHY[code] })),
    check: check.map((place) => ({
      path: cleanField(place.path),
      lines: place.lines.slice(0, PLACES_SHOWN),
      ...(place.inTextOnly === true ? { in_text_only: true } : {}),
    })),
    check_total: complete.total,
    computed_total: complete.computed,
    changed: changed.map(cleanField),
    changed_total: complete.changed.length,
    ...(complete.watermark === undefined ? {} : { watermark: { seq: complete.watermark.seq } }),
  };
}

/**
 * The envelope of an answer of `touch`. The line about files that may be missing comes first. The budget cuts rows from the
 * end of the order of D-14: the SDK uses first, then the subsystems, the distant files and the tests, so the direct users
 * are kept longest, and the files to examine longer than them. `total` keeps the number of each section and the gap
 * `capped` says that some are not shown.
 */
export async function renderTouch(answer: TouchAnswer, asked?: Asked): Promise<Envelope> {
  const nonce = newNonce();
  const lines =
    asked === undefined ? undefined : createLineReader(asked.view.text, asked.worktree, new Set(answer.watermark?.stalePaths ?? []));
  const textOf = lines === undefined ? undefined : memoLineText<Cited>(lines);
  const labelOf = labels(answer.targets);
  const changed = (answer.complete?.changed ?? []).map((path) => ({ section: 'changed' as const, path }));
  const all: readonly Shown[] = [
    ...(answer.complete?.check ?? []).map((place) => ({ section: 'check' as const, place })),
    ...changed.slice(0, CHANGED_KEPT_FIRST),
    ...SECTIONS.flatMap((section) => answer[section].items.map((file) => ({ section, file }))),
    ...answer.subsystems.items.map((subsystem) => ({ section: 'subsystems' as const, subsystem })),
    ...answer.sdk.items.map((use) => ({ section: 'sdk' as const, use })),
    ...changed.slice(CHANGED_KEPT_FIRST),
  ];

  const render = async (kept: readonly Shown[]): Promise<Envelope> => {
    const maxChars = asked?.view.config.lineTextMaxChars ?? 0;
    const cites = createCitations(nonce, maxChars);
    /** The declarations of the SDK facts: text of a vendor or of an installed package, so it is fenced. */
    const declared: UntrustedEntry[] = [];
    const factShown = ({ sdk, facts }: SdkFact): object => {
      if (facts === null) return { sdk: cleanField(sdk), listed: false };
      const { declaration, availability, privacy_reason, source, read_at } = facts;
      const ref = declaration === null ? undefined : `d${String(declared.length + 1)}`;
      if (ref !== undefined) declared.push({ ref, text: fenceText(declaration as string, nonce, maxChars) });
      return {
        sdk: cleanField(sdk),
        ...(ref === undefined ? {} : { text_ref: ref }),
        availability: availability.map(availabilityShown),
        ...(privacy_reason === null ? {} : { privacy_reason: cleanField(privacy_reason) }),
        source: cleanField(source),
        read_at: cleanField(read_at),
      };
    };
    const cite = async (item: Cited): Promise<{ readonly citation?: string }> => {
      if (item.span === undefined || textOf === undefined) return {};
      const line = await textOf(item, item.path, item.span);
      return { citation: cites.add({ path: item.path, span: item.span, confidence: item.confidence, debug: item.handle ?? '', line }) };
    };
    const at = (item: { readonly span?: Span }) => (item.span === undefined ? {} : { line: item.span.startLine + 1, col: item.span.startColumn + 1 });
    const named = (item: Target | MapUse) => ({ name: cleanField(item.name), kind: cleanField(item.kind) });

    const targets: object[] = [];
    for (const target of answer.targets) targets.push({ ...named(target), path: cleanField(target.path), ...at(target), ...(await cite(target)) });
    const rows: Record<(typeof ALL_SECTIONS)[number], object[]> = { users: [], tests: [], distant: [], subsystems: [], sdk: [] };
    const check: CheckPlace[] = [];
    const changedKept: string[] = [];
    for (const shown of kept) {
      if (shown.section === 'check') {
        check.push(shown.place);
        continue;
      }
      if (shown.section === 'changed') {
        changedKept.push(shown.path);
        continue;
      }
      if (shown.section === 'subsystems') {
        rows.subsystems.push({ ...shown.subsystem, path: cleanField(shown.subsystem.path) });
        continue;
      }
      if (shown.section === 'sdk') {
        const { symbol, uses, places, facts } = shown.use;
        const cited: object[] = [];
        for (const place of places) cited.push({ path: cleanField(place.path), ...at(place), ...(await cite(place)) });
        rows.sdk.push({ symbol: cleanField(symbol), uses, places: cited, facts: facts === null ? null : facts.map(factShown) });
        continue;
      }
      const { section, file } = shown;
      const places: object[] = [];
      for (const use of file.places.slice(0, PLACES_SHOWN)) {
        const inside = use.inside === true ? { inside: true } : {};
        places.push({ ...named(use), ...at(use), via: use.via, confidence: use.confidence, ...inside, ...(await cite(use)) });
      }
      rows[section].push({
        path: cleanField(file.path),
        ...(file.hop === undefined ? {} : { hop: file.hop }),
        uses: file.uses,
        of: file.of.map(labelOf),
        places,
        ...(file.namedInText === true ? { named_in_text: true, lines: file.lines?.slice(0, PLACES_SHOWN) } : {}),
        ...(file.pending === true ? { pending: true } : {}),
      });
    }

    const cut = ALL_SECTIONS.filter((section) => rows[section].length < answer[section].items.length);
    const lineCut = [
      ...(check.length < (answer.complete?.check.length ?? 0) ? ['check'] : []),
      ...(changedKept.length < changed.length ? ['changed'] : []),
    ];
    const told: readonly Gap[] = [
      ...answer.gaps,
      ...[...lineCut, ...cut]
        .filter((section) => !answer.gaps.some((gap) => gap.code === 'capped' && gap.about === section))
        .map((section) => ({ code: 'capped' as const, about: section })),
    ];
    const gaps = told.map((gap) => ({ code: gap.code, about: cleanField(gap.about), text: GAPS[gap.code] }));
    // A test that only names the file of a target in its text refers to nothing in the index.
    const unused =
      answer.users.total === 0 &&
      answer.distant.total === 0 &&
      answer.tests.items.every((file) => file.places.length === 0) &&
      !answer.gaps.some((gap) => gap.code === 'depth_zero') &&
      // Where files may be missing from the lists, empty lists do not say that the symbol has no user.
      answer.complete?.complete !== false &&
      answer.targets.some((target) => target.identity !== null);
    const lagging = cites.lacksText() || told.some((gap) => gap.code === 'stale');
    const codes: DegradedCode[] = [...new Set<DegradedCode>([...answer.degraded, ...(lagging ? (['stale'] as const) : [])])];
    // An empty section says nothing of a tier, so it does not lower that of the answer.
    const tier = weakestTier(SECTIONS.filter((section) => answer[section].total > 0).map((section) => answer[section].tier));

    const sectionOf = (name: (typeof ALL_SECTIONS)[number]) => {
      const { back_end, tier: of, total } = answer[name];
      return { items: rows[name], back_end, tier: of, total };
    };
    const tests = { ...sectionOf('tests'), note: answer.tests.note };
    const sections = { users: sectionOf('users'), tests, distant: sectionOf('distant'), subsystems: sectionOf('subsystems'), sdk: sectionOf('sdk') };
    const incomplete = incompleteOf(answer, SECTIONS.some((section) => cut.includes(section)), check, changedKept);
    const pending = answer.pending === undefined ? {} : { pending: answer.pending.map(cleanField) };
    const data = { ...(incomplete === undefined ? {} : { incomplete }), ...pending, targets, ...sections, gaps };
    const entries = [...cites.entries, ...declared];
    const envelope = okEnvelope(CODE_MAP_TOUCH_SCHEMA, data, [], {
      ...(cites.citations.length === 0 ? {} : { citations: cites.citations }),
      ...(answer.watermark === undefined ? {} : { watermark: answer.watermark }),
      ...(entries.length === 0 ? {} : { untrusted_text: { nonce, entries } }),
      ...(told.some((gap) => gap.code === 'capped') ? { truncated: true } : {}),
      ...(unused ? { hints: [NO_REFERRER_HINT] } : {}),
      tier,
    });
    return withDegraded(envelope, codes);
  };

  if (asked === undefined) return render(all);
  const { config } = asked.view;
  const fits = await cutToBudget(
    all,
    async (kept) => estimateTokens(await render(kept)),
    { budget: asked.budgetTokens ?? config.defaultBudgetTokens, ceiling: config.hardCeilingTokens },
    false,
  );
  if (fits.tooLarge) return errorEnvelope('output_too_large', OUTPUT_TOO_LARGE_MESSAGE);
  return render(fits.kept);
}

/** The answer to a question that names nothing: nothing is read for it, so it needs no index. */
export async function noTargetAnswer(worktree: string): Promise<Envelope> {
  const map = createCodeMap({ backEnds: {} });
  const reply = await renderTouch(await map.touch([], { worktree }));
  return { ...reply, tier: 'none', degraded: ['no_rules'] };
}

/** The SDKs of one question; `close` lets the catalog go. */
export interface OpenedSdk extends SdkDeps {
  close(): void;
}

const NO_SDK: OpenedSdk = { ids: () => [], lookup: () => ({ missing: 'sdk' }), close: () => {} };

const majorOf = (version: string): number => Number(version.split('.', 1)[0]);

/**
 * The SDKs that `ask impact` reports from: of each Node line that `range` reaches, the newest version that the catalog at
 * `file` holds, and the type packages of the project. It reads what is there: a missing catalog is not made, and nothing
 * is requested.
 */
export async function openSdk(file: string, range: string | null, types: readonly string[]): Promise<OpenedSdk> {
  if (!fs.existsSync(file)) return NO_SDK;
  let catalog: Awaited<ReturnType<typeof openCatalog>> | undefined;
  try {
    catalog = await openCatalog({ file });
    const held = [...catalog.sdks('node')].sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }));
    const lines = [...linesIn(range, Math.max(0, ...held.map((sdk) => majorOf(sdk.version))))].reverse();
    const node = lines.flatMap((line) => held.find((sdk) => majorOf(sdk.version) === line)?.id ?? []);
    const ids = [...node, ...types];
    const opened = catalog;
    return { ids: () => ids, lookup: (sdk, symbol) => lookup(opened, symbol, sdk), close: () => opened.close() };
  } catch {
    // A catalog that can not be read gives no facts; the answer says that they are missing.
    catalog?.close();
    return NO_SDK;
  }
}

/** A reading that could not be made says nothing is known, and keeps no question from its answer. */
const UNREAD: MapReading = { tiers: [], stored: true, unread: [], unsure: true };

/** What the alpha's state is derived from: what the Tenant knows of the worktree, and the version of Atlas. */
const alphaState = (reading: () => Promise<MapReading>, version: string) => async () => ({ ...(await reading()), version });

/** The Code Map of one worktree as `status` and `atlas_status` show it. Nothing is read, started or woken for it. */
export function codeMapState(worktree: string, reading: () => Promise<MapReading>, version: string): Promise<CodeMapState> {
  return mapStatus({ backEnds: { alpha: createAlphaStatus(alphaState(reading, version)) } }, worktree);
}

/** The Code Map of one Tenant: each question is read, marked and recorded as a code request of that Tenant is. */
export function codeMapFor(tenant: Tenant, sdkOf: () => Promise<OpenedSdk>, version: string) {
  return {
    touch(request: Request, worktree: string, turn: Turn, question: ImpactQuestion): Promise<Envelope> {
      const run = async (view: ReadView, pending?: PendingPaths): Promise<Envelope> => {
        const sdk = await sdkOf();
        const state = (of: string) => alphaState(() => tenant.mapReading(of).catch(() => UNREAD), version)();
        const { at: reader, text: tree, config, notIndexed: notHeld, leftOut } = view;
        const backEnds = { alpha: createAlphaBackEnd({ reader, tree, config, state, notIndexed: notHeld, leftOut }) };
        const readText = async (of: string, file: string): Promise<string | null> => {
          const read = await view.text.readText(of, file);
          return read.kind === 'ok' ? read.text : null;
        };
        const map = createCodeMap({ backEnds, sdk, readText });
        try {
          const answer = await map.touch(question.refs, { worktree, ...(pending === undefined ? {} : { pending }) });
          return await renderTouch(answer, { view, worktree, budgetTokens: question.budgetTokens });
        } catch (error) {
          if (error instanceof NotInRepo) return notIndexed();
          // The Tenant answers `store_unavailable` for a store that closed itself, and the Host then drops it.
          if (error instanceof MapClosed && error.cause instanceof StoreClosed) throw error.cause;
          throw error;
        } finally {
          map.close();
          sdk.close();
        }
      };
      const { pending } = question;
      if (pending === undefined || pending.length === 0) return tenant.withReader(request, worktree, turn, run);
      return tenant.withPending(request, worktree, turn, pending, (view) =>
        run(view, { read: view.read, notRead: view.notRead.map((skipped) => skipped.path) }),
      );
    },
  };
}

export const CODE_MAP_WHEN_SCHEMA = 'gsd-atlas.when-changed/1';

/** The most characters of a commit message that an answer shows. */
const MESSAGE_CHARS = 200;

/**
 * What `ask history` asks; with `since`, what changed since then, in the files that `refs` name or in all of them. With
 * `rule`, when that rule or the environment profile changed, and `refs` is empty.
 */
export type WhenQuestion = ChangeQuestion & { readonly budgetTokens?: number | undefined; readonly since?: Since | undefined; readonly rule?: string | undefined };

export const CODE_MAP_SINCE_SCHEMA = 'gsd-atlas.changed-since/1';
/** How long one comparison with a start may take. */
const SINCE_DEADLINE_MS = 30_000;
/** What an answer of `since` shows at most, from the full lists down, until it fits its budget. */
const SINCE_SIZES: ReadonlyArray<readonly [files: number, symbols: number, commits: number]> = [
  [200, 50, 10],
  [100, 50, 10],
  [50, 20, 10],
  [20, 10, 10],
  [10, 5, 10],
  [5, 2, 5],
  [1, 0, 3],
  [0, 0, 0],
];

/**
 * A commit message for an answer: its id and date, and its subject in the fence under that id. A message is text that
 * anybody who committed has written, so it stands in the fence alone.
 */
function fencedCommit({ id, date, subject }: SinceCommit, nonce: string, messages: Map<string, string>) {
  if (cleanField(subject) === '') return { id, date };
  const fenced = fenceText(subject, nonce, MESSAGE_CHARS);
  messages.set(id, fenced);
  const shortened = fenceText(subject, nonce, Number.MAX_SAFE_INTEGER).length > fenced.length;
  return { id, date, text_ref: id, ...(shortened ? { cut: true } : {}) };
}

const gapRows = (gaps: readonly HistoryGap[]) =>
  gaps.map(({ code, about, text }) => ({ code, about: cleanField(about), text: text ?? HISTORY_GAPS[code] }));

/** The answer of `since` at one of its sizes. Paths and names are text of the repository, and are cleaned. */
export function renderSince(found: SinceAnswer, [files, symbols, commits]: readonly [number, number, number]): Envelope {
  const nonce = newNonce();
  const messages = new Map<string, string>();
  const cut = found.files.length > files || found.symbols.length > symbols || found.commits.length > commits;
  const gaps = [...found.gaps];
  // A `capped` gap with words of its own, for names or commits, does not say that the budget cut a list.
  if (cut && !gaps.some((gap) => gap.code === 'capped' && gap.about === '' && gap.text === undefined)) gaps.push({ code: 'capped', about: '' });
  const data = {
    from: found.from,
    files: found.files.slice(0, files).map((file) => ({ ...file, path: cleanField(file.path) })),
    total: found.total,
    symbols: found.symbols.slice(0, symbols).map((file) => ({
      path: cleanField(file.path),
      added: file.added.map((name) => cleanField(name)),
      removed: file.removed.map((name) => cleanField(name)),
      changed: file.changed.map((name) => cleanField(name)),
    })),
    commits: found.commits.slice(0, commits).map((commit) => fencedCommit(commit, nonce, messages)),
    gaps: gapRows(gaps),
  };
  const entries = [...messages].map(([ref, text]) => ({ ref, text }));
  return okEnvelope(CODE_MAP_SINCE_SCHEMA, data, [], {
    ...(entries.length === 0 ? {} : { untrusted_text: { nonce, entries } }),
    ...(gaps.some((gap) => gap.code === 'capped') ? { truncated: true } : {}),
    tier: found.symbols.length > 0 ? 'grammar' : 'none',
  });
}

/** The answer of the lists with at most `size` commits in each. */
export function renderPage(lists: readonly ChangeList[], whole: readonly HistoryGap[], size: number): Envelope {
  const nonce = newNonce();
  const messages = new Map<string, string>();
  const gaps: HistoryGap[] = [...whole];
  let cut = false;
  const shown = lists.map((list) => {
    const page = list.commits.slice(0, size);
    cut ||= page.length < list.commits.length;
    const commits = page.map((commit) => fencedCommit(commit, nonce, messages));
    // With the file, so that two lists of one name are told apart.
    const about = list.symbol === undefined ? list.path : `${list.symbol} (${list.path})`;
    gaps.push(...list.gaps.map((code) => ({ code, about })));
    const cursor = list.after(page.length);
    return {
      path: cleanField(list.path),
      ...(list.symbol === undefined ? {} : { symbol: cleanField(list.symbol) }),
      commits,
      total: list.total,
      uncommitted: list.uncommitted,
      ...(cursor === undefined ? {} : { cursor }),
    };
  });
  const data = { lists: shown, gaps: gapRows(gaps) };
  const entries = [...messages].map(([ref, text]) => ({ ref, text }));
  return okEnvelope(CODE_MAP_WHEN_SCHEMA, data, [], {
    ...(entries.length === 0 ? {} : { untrusted_text: { nonce, entries } }),
    ...(cut || gaps.some((gap) => gap.code === 'capped') ? { truncated: true } : {}),
    tier: lists.some((list) => list.symbol !== undefined) ? 'grammar' : 'none',
  });
}

/** The answer to a history question that names nothing: nothing is read for it, so it needs no index. */
export const noHistoryTarget = (): Envelope => renderPage([], [{ code: 'no_target', about: '' }], PAGE_COMMITS);

export const CODE_MAP_RULE_SCHEMA = 'gsd-atlas.rule-changes/1';

/**
 * The answer of a rule's history with at most `size` changes. The version that applies comes first, as each change below
 * it is of an earlier time or may not be committed. `changes: null` says that the history is not known.
 */
export function renderRule(found: RuleHistory, rule: string, size: number): Envelope {
  const nonce = newNonce();
  const messages = new Map<string, string>();
  const page = found.changes === null ? null : found.changes.slice(0, size);
  const shown = new Set((page ?? []).map((change) => change.commit));
  const cut = page !== null && page.length < (found.changes?.length ?? 0);
  const changes =
    page?.map(({ commit, date, subject, ...what }) => ({ ...fencedCommit({ id: commit, date, subject }, nonce, messages), ...what })) ?? null;
  // A gap about a commit that this page does not show goes with the page that shows it.
  const gaps = found.gaps.filter((gap) => (gap.code !== 'rule_same' && gap.code !== 'rule_unread') || shown.has(gap.about));
  const cursor = page === null ? undefined : found.after(page.length);
  const data = {
    rule: cleanField(rule),
    holds: found.holds,
    ...(found.path === undefined ? {} : { path: cleanField(found.path) }),
    uncommitted: found.uncommitted,
    changes,
    total: found.total,
    ...(cursor === undefined ? {} : { cursor }),
    gaps: gapRows(gaps),
  };
  const entries = [...messages].map(([ref, text]) => ({ ref, text }));
  return okEnvelope(CODE_MAP_RULE_SCHEMA, data, [], {
    ...(entries.length === 0 ? {} : { untrusted_text: { nonce, entries } }),
    ...(cut ? { truncated: true } : {}),
    tier: 'none',
  });
}

/** What `since` needs beside what a history of files needs. */
export interface SinceHostDeps {
  readonly tree: HistoryDeps['tree'] & SinceDeps['tree'] & Pick<SourceTree, 'during'>;
  readonly reads: SinceDeps['reads'];
  /** The hashes of earlier looks, so that a file that did not change is not read again. */
  readonly hashes: KeptHashes;
}

/** The comparison, under a deadline of its own: what it has not said by then, it says it did not finish. */
async function comparedWith(deps: Omit<HistoryDeps, 'definitions' | 'tree'> & SinceHostDeps, question: WhenQuestion, since: Since): Promise<SinceAnswer> {
  const signal = AbortSignal.timeout(SINCE_DEADLINE_MS);
  const started = performance.now();
  const tree = deps.tree.during({ signal, kept: deps.hashes, timeLeft: () => SINCE_DEADLINE_MS - (performance.now() - started) });
  const paths = question.refs.flatMap((ref) => (ref.path === undefined ? [] : [ref.path]));
  try {
    return await changedSince(
      { tree, shallow: deps.shallow, reads: deps.reads, parse: deps.parse, over: () => signal.aborted },
      { worktree: question.worktree, since, paths },
    );
  } catch (error) {
    if (!signal.aborted) throw error;
    return { from: null, files: [], total: 0, symbols: [], commits: [], gaps: [{ code: 'since_unfinished', about: '' }] };
  }
}

/** The answer to a `since` question that names no start Atlas can use: nothing is read for it. */
export const noSinceAnswer = (code: HistoryGapCode): Envelope =>
  renderSince({ from: null, files: [], total: 0, symbols: [], commits: [], gaps: [{ code, about: '' }] }, [0, 0, 0]);

/** What the history of a rule needs beside what a history of files needs. */
export interface RuleHostDeps {
  readonly tree: HistoryDeps['tree'] & RuleTree;
  readonly rules: Pick<RuleDeps, 'version' | 'shared'>;
}

/** `ask history` of one worktree. The Tenant keeps the worktree awake while git runs, and marks the answer. */
export function historyFor(tenant: Tenant, deps: Omit<HistoryDeps, 'definitions' | 'tree'> & SinceHostDeps & RuleHostDeps) {
  return (request: Request, worktree: string, turn: Turn, question: WhenQuestion): Promise<Envelope> =>
    tenant.withReader(request, worktree, turn, async (view) => {
      const { defaultBudgetTokens, hardCeilingTokens } = view.config;
      const budget = Math.min(question.budgetTokens ?? defaultBudgetTokens, hardCeilingTokens);
      const { since, rule } = question;
      if (rule !== undefined) {
        const found = await ruleHistory({ ...deps.rules, repository: deps.repository, tree: deps.tree }, { worktree: question.worktree, rule, cursor: question.cursor });
        if (found.refused !== undefined) return errorEnvelope('bad_cursor', CURSOR_REFUSED);
        // Fewer changes, until the answer fits; the cursor goes on after what it shows.
        for (let size = PAGE_COMMITS; size > 0; size -= 1) {
          const reply = renderRule(found, rule, size);
          if (estimateTokens(reply) <= budget) return reply;
        }
        return errorEnvelope('output_too_large', OUTPUT_TOO_LARGE_MESSAGE);
      }
      if (since !== undefined) {
        const found = await comparedWith(deps, question, since);
        for (const size of SINCE_SIZES) {
          const reply = renderSince(found, size);
          if (estimateTokens(reply) <= budget) return reply;
        }
        return errorEnvelope('output_too_large', OUTPUT_TOO_LARGE_MESSAGE);
      }
      const found = await whenChanged({ ...deps, definitions: definitionsIn(view.at(worktree), worktree, view.config) }, question);
      if (found.refused !== undefined) return errorEnvelope('bad_cursor', CURSOR_REFUSED);
      // Fewer commits in each list, until the answer fits; each list's cursor goes on after what it shows.
      for (let size = PAGE_COMMITS; size > 0; size -= 1) {
        const reply = renderPage(found.lists, found.gaps, size);
        if (estimateTokens(reply) <= budget) return reply;
      }
      return errorEnvelope('output_too_large', OUTPUT_TOO_LARGE_MESSAGE);
    });
}
