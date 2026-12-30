/**
 * The Host's end of the Code Map (ADR 34, proposed): the map over the read that a Tenant lends for one question, and the
 * envelope of what it answers. `ask impact` is the caller (D-13).
 */
import { GAPS, MapClosed, NotInRepo, createAlphaBackEnd, createCodeMap } from '../code-map/index.ts';
import type { Gap, MapUse, Target, TargetRef, TouchAnswer } from '../code-map/index.ts';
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
  withDegraded,
} from '../query/index.ts';
import type { ReadView, Tenant, Turn } from '../tenant/index.ts';

export const CODE_MAP_TOUCH_SCHEMA = 'gsd-atlas.code-map-touch/1';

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

/**
 * The envelope of an answer of `touch`. The budget cuts users from the end; `total` keeps their number and the gap
 * `capped` says that some are not shown.
 */
export async function renderTouch(answer: TouchAnswer, asked?: Asked): Promise<Envelope> {
  const nonce = newNonce();
  const lines =
    asked === undefined ? undefined : createLineReader(asked.view.text, asked.worktree, new Set(answer.watermark?.stalePaths ?? []));
  const textOf = lines === undefined ? undefined : memoLineText<Cited>(lines);

  const render = async (users: readonly MapUse[], cut: boolean): Promise<Envelope> => {
    const cites = createCitations(nonce, asked?.view.config.lineTextMaxChars ?? 0);
    const cite = async (item: Cited): Promise<{ readonly citation?: string }> => {
      if (item.span === undefined || textOf === undefined) return {};
      const line = await textOf(item, item.path, item.span);
      return { citation: cites.add({ path: item.path, span: item.span, confidence: item.confidence, debug: item.handle ?? '', line }) };
    };
    const place = (item: Target | MapUse) => ({
      name: cleanField(item.name),
      kind: cleanField(item.kind),
      path: cleanField(item.path),
      ...(item.span === undefined ? {} : { line: item.span.startLine + 1, col: item.span.startColumn + 1 }),
    });

    const targets: object[] = [];
    for (const target of answer.targets) targets.push({ ...place(target), ...(await cite(target)) });
    const items: object[] = [];
    for (const use of users) items.push({ ...place(use), hop: use.hop, via: use.via, confidence: use.confidence, ...(await cite(use)) });

    const told: readonly Gap[] =
      cut && !answer.gaps.some((gap) => gap.code === 'capped' && gap.about === 'users')
        ? [...answer.gaps, { code: 'capped', about: 'users' }]
        : answer.gaps;
    const gaps = told.map((gap) => ({ code: gap.code, about: cleanField(gap.about), text: GAPS[gap.code] }));
    const hints = answer.users.total === 0 && answer.targets.some((target) => target.identity !== null) ? [NO_REFERRER_HINT] : [];
    const codes: DegradedCode[] = [...answer.degraded, ...(cites.lacksText() ? (['stale'] as const) : [])];

    const data = {
      targets,
      users: { items, back_end: answer.users.back_end, tier: answer.users.tier, total: answer.users.total },
      gaps,
    };
    const envelope = okEnvelope(CODE_MAP_TOUCH_SCHEMA, data, [], {
      ...(cites.citations.length === 0 ? {} : { citations: cites.citations }),
      ...(answer.watermark === undefined ? {} : { watermark: answer.watermark }),
      ...(cites.entries.length === 0 ? {} : { untrusted_text: { nonce, entries: cites.entries } }),
      ...(told.some((gap) => gap.code === 'capped') ? { truncated: true } : {}),
      ...(hints.length === 0 ? {} : { hints }),
      tier: answer.users.tier,
    });
    return withDegraded(envelope, codes);
  };

  if (asked === undefined) return render(answer.users.items, false);
  const { config } = asked.view;
  const fits = await cutToBudget(
    answer.users.items,
    async (users, cut) => estimateTokens(await render(users, cut)),
    { budget: asked.budgetTokens ?? config.defaultBudgetTokens, ceiling: config.hardCeilingTokens },
    false,
  );
  if (fits.tooLarge) return errorEnvelope('output_too_large', OUTPUT_TOO_LARGE_MESSAGE);
  return render(fits.kept, fits.truncated);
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
        const map = createCodeMap({ backEnds: { alpha: createAlphaBackEnd({ reader: view.at, config: view.config }) } });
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
