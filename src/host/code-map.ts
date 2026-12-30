/**
 * The Host's end of the Code Map (ADR 34, proposed): the map over the read that a Tenant lends for one question, and the
 * envelope of what it answers. `ask impact` is the caller (D-13).
 */
import { GAPS, MapClosed, NotInRepo, createAlphaBackEnd, createCodeMap } from '../code-map/index.ts';
import type { Gap, MapUse, Subsystem, Target, TargetRef, TestFile, TouchAnswer } from '../code-map/index.ts';
import { StoreClosed } from '../fact-store/index.ts';
import { okEnvelope } from '../facts/index.ts';
import type { DegradedCode, Envelope, Request, Span } from '../facts/index.ts';
import {
  NO_REFERRER_HINT,
  OUTPUT_TOO_LARGE_MESSAGE,
  cleanField,
  createCitations,
  createLineReader,
  cutToBudget,
  errorEnvelope,
  estimateTokens,
  memoLineText,
  newNonce,
  notIndexed,
  weakestTier,
  withDegraded,
} from '../query/index.ts';
import type { ReadView, Tenant, Turn } from '../tenant/index.ts';

export const CODE_MAP_TOUCH_SCHEMA = 'gsd-atlas.code-map-touch/1';

/** The most uses of one file, and lines that name a target, that an answer shows; the row has the number of uses. */
const PLACES_SHOWN = 5;

/** The sections of files, in the order of D-14. */
const SECTIONS = ['users', 'tests', 'distant'] as const;
type SectionName = (typeof SECTIONS)[number];

/** All the sections of an answer, in that order. */
const ALL_SECTIONS = [...SECTIONS, 'subsystems'] as const;

/** One row of the answer that the token budget can cut. */
type Shown =
  | { readonly section: SectionName; readonly file: TestFile }
  | { readonly section: 'subsystems'; readonly subsystem: Subsystem };

/** What `ask impact` asks the Code Map. */
export interface ImpactQuestion {
  readonly worktree: string;
  readonly refs: readonly TargetRef[];
  readonly budgetTokens?: number | undefined;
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
 * The envelope of an answer of `touch`. The budget cuts rows from the end of the order of D-14: the subsystems first,
 * then the distant files, then the tests, so the direct users are kept longest. `total` keeps the number of each section
 * and the gap `capped` says that some are not shown.
 */
export async function renderTouch(answer: TouchAnswer, asked?: Asked): Promise<Envelope> {
  const nonce = newNonce();
  const lines =
    asked === undefined ? undefined : createLineReader(asked.view.text, asked.worktree, new Set(answer.watermark?.stalePaths ?? []));
  const textOf = lines === undefined ? undefined : memoLineText<Cited>(lines);
  const labelOf = labels(answer.targets);
  const all: readonly Shown[] = [
    ...SECTIONS.flatMap((section) => answer[section].items.map((file) => ({ section, file }))),
    ...answer.subsystems.items.map((subsystem) => ({ section: 'subsystems' as const, subsystem })),
  ];

  const render = async (kept: readonly Shown[]): Promise<Envelope> => {
    const cites = createCitations(nonce, asked?.view.config.lineTextMaxChars ?? 0);
    const cite = async (item: Cited): Promise<{ readonly citation?: string }> => {
      if (item.span === undefined || textOf === undefined) return {};
      const line = await textOf(item, item.path, item.span);
      return { citation: cites.add({ path: item.path, span: item.span, confidence: item.confidence, debug: item.handle ?? '', line }) };
    };
    const at = (item: Target | MapUse) => (item.span === undefined ? {} : { line: item.span.startLine + 1, col: item.span.startColumn + 1 });
    const named = (item: Target | MapUse) => ({ name: cleanField(item.name), kind: cleanField(item.kind) });

    const targets: object[] = [];
    for (const target of answer.targets) targets.push({ ...named(target), path: cleanField(target.path), ...at(target), ...(await cite(target)) });
    const rows: Record<(typeof ALL_SECTIONS)[number], object[]> = { users: [], tests: [], distant: [], subsystems: [] };
    for (const shown of kept) {
      if (shown.section === 'subsystems') {
        rows.subsystems.push({ ...shown.subsystem, path: cleanField(shown.subsystem.path) });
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
      });
    }

    const cut = ALL_SECTIONS.filter((section) => rows[section].length < answer[section].items.length);
    const told: readonly Gap[] = [
      ...answer.gaps,
      ...cut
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
      answer.targets.some((target) => target.identity !== null);
    const codes: DegradedCode[] = [...answer.degraded, ...(cites.lacksText() ? (['stale'] as const) : [])];
    // An empty section says nothing of a tier, so it does not lower that of the answer.
    const tier = weakestTier(SECTIONS.filter((section) => answer[section].total > 0).map((section) => answer[section].tier));

    const sectionOf = (name: (typeof ALL_SECTIONS)[number]) => {
      const { back_end, tier: of, total } = answer[name];
      return { items: rows[name], back_end, tier: of, total };
    };
    const tests = { ...sectionOf('tests'), note: answer.tests.note };
    const data = { targets, users: sectionOf('users'), tests, distant: sectionOf('distant'), subsystems: sectionOf('subsystems'), gaps };
    const envelope = okEnvelope(CODE_MAP_TOUCH_SCHEMA, data, [], {
      ...(cites.citations.length === 0 ? {} : { citations: cites.citations }),
      ...(answer.watermark === undefined ? {} : { watermark: answer.watermark }),
      ...(cites.entries.length === 0 ? {} : { untrusted_text: { nonce, entries: cites.entries } }),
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

/** The Code Map of one Tenant: each question is read, marked and recorded as a code request of that Tenant is. */
export function codeMapFor(tenant: Tenant) {
  return {
    touch(request: Request, worktree: string, turn: Turn, question: ImpactQuestion): Promise<Envelope> {
      return tenant.withReader(request, worktree, turn, async (view) => {
        const map = createCodeMap({ backEnds: { alpha: createAlphaBackEnd({ reader: view.at, tree: view.text, config: view.config }) } });
        try {
          const answer = await map.touch(question.refs, { worktree });
          return await renderTouch(answer, { view, worktree, budgetTokens: question.budgetTokens });
        } catch (error) {
          if (error instanceof NotInRepo) return notIndexed();
          // The Tenant answers `store_unavailable` for a store that closed itself, and the Host then drops it.
          if (error instanceof MapClosed && error.cause instanceof StoreClosed) throw error.cause;
          throw error;
        } finally {
          map.close();
        }
      });
    },
  };
}
