/**
 * `ask`: knowledge out (ADR 31 decisions 1, 2, 10 and 12, Proposed). The answer is read in order: the applicable rules,
 * the approved way, the facts, the exceptions, what is only advice, what could not be checked, then what the back-end
 * found. It writes nothing durable: its one write is the session's "consulted" mark, which the ledger keeps in memory.
 *
 * Repository text stays in `untrusted_text` under that answer's own nonce: what the back-end put there, and the words of
 * a rule that no person approved.
 */
import { z } from 'zod';

import { PENDING_LIMITS, failEnvelope, okEnvelope } from '../facts/index.ts';
import type { DegradedCode, Envelope, UntrustedText } from '../facts/index.ts';
import type { GuideDeps } from './guide.ts';
import { askRequestSchema } from './schema.ts';
import type { AskRequest } from './schema.ts';
import { badRequest } from './tell.ts';
import type { ApprovedWay, CitedFact, ProfileStatus, RuleRef, UncheckedReason, Verdict, VerdictBreak } from './verdict.ts';

const ANSWER_REPLY_SCHEMA = 'gsd-atlas.answer/1';

/** The budget a back-end is given when the request names none (ADR 31 decision 12). */
export const DEFAULT_BUDGET_TOKENS = 2000;

/** Said when nothing is enforced, whatever the rules are. */
export const NOTHING_ENFORCED = 'No person confirmed the environment profile. Thus each rule only recommends.';

/** A rule that will be enforced, with its approved way. */
export interface Requirement extends RuleRef {
  readonly approved_way: ApprovedWay;
  readonly note?: string;
}

/** A rule that only advises. */
export interface Advice {
  readonly id: string;
  readonly title?: string;
  readonly source?: string;
  readonly approved_way?: ApprovedWay;
  readonly note?: string;
  /** Where the words of a rule that no person approved are, in `untrusted_text`. */
  readonly text_ref?: string;
}

/** A use that a person allows. */
export interface RuleException {
  readonly id: string;
  readonly rule: string;
  readonly api: string;
  /** The folder it holds in. Null: the whole repository. */
  readonly folder: string | null;
  /** Its last day. Null: it has none. */
  readonly until: string | null;
}

/** What is known of one API that the question names. */
export interface ApiAnswer {
  readonly api: string;
  /** The versions of the confirmed range that do not have it. */
  readonly lacking?: readonly string[];
  readonly approved_way: ApprovedWay | null;
  readonly facts: readonly CitedFact[];
}

export interface UncheckedRule {
  readonly rule_id: string;
  readonly reason: UncheckedReason;
}

/** What the rules say of the paths and symbols of a question. */
export interface RulesAnswer {
  readonly requirements: readonly Requirement[];
  readonly apis: readonly ApiAnswer[];
  readonly exceptions: readonly RuleException[];
  readonly optional: readonly Advice[];
  readonly unchecked: readonly UncheckedRule[];
  /** The sources of rules that could not be read. */
  readonly failures?: readonly { readonly source: string; readonly reason: string }[];
  /** The fenced entries of these `text_ref`s, under `nonce` when the answer has one already. */
  fenced?(refs: ReadonlySet<string>, nonce: string | undefined): UntrustedText | undefined;
}

export type RulesPort = (asked: { readonly paths: readonly string[]; readonly symbols: readonly string[] }) => Promise<RulesAnswer>;

/**
 * The result of a check of a diff, as far as `ask` reads it: `result` carries all of it. The breaks of a verdict that
 * blocks are the new ones.
 */
export interface CheckedChange {
  readonly verdict: Verdict;
  readonly older: { readonly count: number; readonly breaks?: readonly VerdictBreak[] };
  readonly unchecked: readonly UncheckedRule[];
}

/** Said when the linter did not run because of its config files (D-51). */
export const CONFIG_NOT_COMMITTED =
  'The linter did not run. The ESLint config is not the one of the last commit, or Atlas could not compare them. The commit hook and CI check the rules that use the linter.';
const OLDER_HINT = '`result.older` gives the number of breaks that were there before this change. To see them, ask with `include_older`.';

/** The data of an `ask` reply. The order of the keys is the order a reader meets them. */
export interface Answer {
  readonly rules: readonly (RuleRef & { readonly approved_way?: ApprovedWay; readonly note?: string })[];
  readonly approved_way: ApprovedWay | null;
  readonly facts: readonly CitedFact[];
  readonly exceptions?: readonly RuleException[];
  readonly optional?: readonly Advice[];
  readonly unchecked?: readonly UncheckedRule[];
  readonly failures?: readonly { readonly source: string; readonly reason: string }[];
  readonly enforcement?: string;
  /** How many entries did not fit the budget: rules of `how`, breaks of `check`. */
  readonly omitted?: number;
  readonly result: unknown;
  readonly profile: ProfileStatus;
}

/** With no worktree named there is no profile that could have been confirmed. */
function profileOf(deps: GuideDeps, request: AskRequest): ProfileStatus {
  const worktree = request.worktree ?? request.session?.worktree;
  return worktree === undefined ? { status: 'unconfirmed', advising_only: true } : deps.profileStatus(worktree);
}

/** No rule was read for this answer, so none is named. */
function answerOf(result: unknown, profile: ProfileStatus): Answer {
  return { rules: [], approved_way: null, facts: [], result, profile };
}

/** An API that the range lacks is not offered: the answer says so, and an example that would use it is left out. */
function offered(answer: ApiAnswer): ApiAnswer {
  const { api, lacking = [], approved_way: way } = answer;
  if (lacking.length === 0) return answer;
  const text = `Do not use ${api}: the confirmed range has versions without it (${lacking.join(', ')}). ${way?.text ?? ''}`.trim();
  return { ...answer, approved_way: { text } };
}

/** What of the rules goes into the answer: the parts of `Answer` it fills, and what they take of the budget. */
interface Ruled {
  readonly parts: Omit<Answer, 'result' | 'profile'>;
  readonly used: number;
  readonly fenced: (nonce: string | undefined) => UntrustedText | undefined;
}

/** The estimate of the query budget: the serialized length divided by four (D-09). */
const tokens = (value: unknown): number => Math.ceil(JSON.stringify(value).length / 4);

/**
 * The entries that fit, in the order a reader meets them: requirements, the APIs asked about, exceptions, advice. They
 * are cut whole from the end. The first requirement is given even when it alone is over the budget.
 */
function within(answer: RulesAnswer, profile: ProfileStatus, budget: number): Ruled {
  const enforced = !profile.advising_only;
  const requirements = enforced ? answer.requirements : [];
  const advice: readonly Advice[] = enforced ? answer.optional : [...answer.requirements, ...answer.optional];
  const apis = answer.apis.map(offered);
  const textOf = (entry: object): UntrustedText | undefined =>
    'text_ref' in entry && typeof entry.text_ref === 'string' ? answer.fenced?.(new Set([entry.text_ref]), undefined) : undefined;

  const all: readonly object[] = [...requirements, ...apis, ...answer.exceptions, ...advice];
  let used = 0;
  let count = 0;
  for (const entry of all) {
    const size = tokens(entry) + tokens(textOf(entry)?.entries ?? []);
    if (used + size > budget && !(count === 0 && requirements.length > 0)) break;
    used += size;
    count += 1;
  }

  let left = count;
  const take = <T>(entries: readonly T[]): readonly T[] => {
    const kept = entries.slice(0, left);
    left -= kept.length;
    return kept;
  };
  const rules = take(requirements);
  const asked = take(apis);
  const exceptions = take(answer.exceptions);
  const optional = take(advice);
  const refs = new Set(optional.flatMap(({ text_ref }) => text_ref ?? []));
  return {
    parts: {
      rules,
      approved_way: asked.find(({ approved_way }) => approved_way !== null)?.approved_way ?? null,
      facts: asked.flatMap(({ facts }) => facts),
      ...(exceptions.length === 0 ? {} : { exceptions }),
      ...(optional.length === 0 ? {} : { optional }),
      // What was not judged is never cut: an answer must not look complete when it is not.
      ...(answer.unchecked.length === 0 ? {} : { unchecked: answer.unchecked }),
      ...((answer.failures ?? []).length === 0 ? {} : { failures: answer.failures }),
      ...(enforced ? {} : { enforcement: NOTHING_ENFORCED }),
      ...(count === all.length ? {} : { omitted: all.length - count }),
    },
    used,
    fenced: (nonce) => (refs.size === 0 ? undefined : answer.fenced?.(refs, nonce)),
  };
}

/** The back-end's envelope with the rules in it. */
function withRules(envelope: Omit<Envelope<unknown>, 'data'>, result: unknown, ruled: Ruled, profile: ProfileStatus): Envelope<Answer> {
  const { degraded, untrusted_text: found, ...rest } = envelope;
  // "No rule applies" is not true of an answer that names one.
  const codes = ruled.parts.rules.length === 0 ? degraded : degraded?.filter((code) => code !== 'no_rules');
  const own = ruled.fenced(found?.nonce);
  const untrusted = own === undefined ? found : { nonce: own.nonce, entries: [...(found?.entries ?? []), ...own.entries] };
  return {
    ...rest,
    data: { ...ruled.parts, result, profile },
    ...(codes === undefined || codes.length === 0 ? {} : { degraded: codes }),
    ...(untrusted === undefined ? {} : { untrusted_text: untrusted }),
  };
}

/** The first of each, by what `keyOf` says of it. */
function distinct<T>(entries: readonly T[], keyOf: (entry: T) => string): T[] {
  const found = new Map<string, T>();
  for (const entry of entries) if (!found.has(keyOf(entry))) found.set(keyOf(entry), entry);
  return [...found.values()];
}

/** The new breaks of a verdict: those it blocks for. Where nothing blocks, they are its advice. */
function newBreaks(verdict: Verdict): readonly VerdictBreak[] {
  if (verdict.kind === 'proceed') return [];
  const { rule, approved_way, facts, path, key, more_breaks = [] } = verdict;
  return [{ rule, approved_way, facts, ...(path === undefined ? {} : { path }), ...(key === undefined ? {} : { key }) }, ...more_breaks];
}

/**
 * The answer of a check, inside the budget. Whole breaks are cut from the end: the older ones first, then the advice,
 * then the new breaks. The first new break always stays, as a block can not be told without it.
 */
function checkedAnswer(reply: Omit<Envelope<unknown>, 'data'>, result: CheckedChange, includeOlder: boolean, budget: number): Envelope<Answer> {
  const { verdict, older, unchecked } = result;
  const [first, ...more] = newBreaks(verdict);
  const advice = verdict.advice ?? [];
  const listed = older.breaks ?? [];

  const data = (kept: { readonly more: number; readonly advice: number; readonly older: number }, omitted: number): Answer => {
    const shown = first === undefined ? [] : [first, ...more.slice(0, kept.more)];
    const { advice: _advice, ...rest } = verdict;
    const { more_breaks: _more, ...told } = rest as Extract<Verdict, { kind: 'redirect' }>;
    return {
      rules: distinct(shown, ({ rule }) => rule.id).map(({ rule, approved_way }) => ({ ...rule, approved_way })),
      approved_way: first?.approved_way ?? null,
      facts: distinct(shown.flatMap(({ facts }) => facts), (fact) => JSON.stringify(fact)),
      ...(unchecked.length === 0 ? {} : { unchecked }),
      ...(verdict.profile.advising_only ? { enforcement: NOTHING_ENFORCED } : {}),
      ...(omitted === 0 ? {} : { omitted }),
      result: {
        ...result,
        verdict: {
          ...told,
          ...(kept.more === 0 || more.length === 0 ? {} : { more_breaks: more.slice(0, kept.more) }),
          ...(kept.advice === 0 || advice.length === 0 ? {} : { advice: advice.slice(0, kept.advice) }),
        },
        older: { count: older.count, ...(kept.older === 0 || listed.length === 0 ? {} : { breaks: listed.slice(0, kept.older) }) },
      },
      profile: verdict.profile,
    };
  };

  // A new break is in the answer twice: in the verdict, and in its rule, approved way and facts.
  const sizes = [
    ...more.map((each) => tokens(each) + tokens([each.rule, each.approved_way, each.facts])),
    ...[...advice, ...listed].map(tokens),
  ];
  let used = tokens(data({ more: 0, advice: 0, older: 0 }, 0));
  let count = 0;
  for (const size of sizes) {
    if (used + size > budget) break;
    used += size;
    count += 1;
  }
  const omitted = sizes.length - count;
  const kept = {
    more: Math.min(count, more.length),
    advice: Math.max(0, Math.min(count - more.length, advice.length)),
    older: Math.max(0, count - more.length - advice.length),
  };

  const hints = [
    ...(reply.hints ?? []),
    ...(unchecked.some(({ reason }) => reason === 'linter_config_not_committed') ? [CONFIG_NOT_COMMITTED] : []),
    ...(older.count > 0 && !includeOlder ? [OLDER_HINT] : []),
    ...(omitted === 0 ? [] : [`\`budget_tokens\` removed breaks: ${String(omitted)}. Ask again with a larger value, or about a smaller number of paths.`]),
  ];
  const degraded = verdict.kind === 'proceed' ? (verdict.degraded ?? []) : [];
  return {
    ...reply,
    data: data(kept, omitted),
    ...(hints.length === 0 ? {} : { hints }),
    ...(degraded.length === 0 ? {} : { degraded }),
  } as Envelope<Answer>;
}

/** An answer with nothing from a back-end, and why. */
function empty(profile: ProfileStatus, code: DegradedCode): Envelope<Answer> {
  return { ...okEnvelope(ANSWER_REPLY_SCHEMA, answerOf(null, profile), [], { tier: 'none' }), degraded: [code] };
}

/** The refusal of `pending` content, with the rule it breaks in words. */
const PENDING_RULES = {
  limits: `at most ${String(PENDING_LIMITS.files)} files and ${String(PENDING_LIMITS.bytes)} bytes`,
  intent: 'only `atlas_impact` reads it',
} as const;
const SINCE_RULE = 'only `atlas_history` reads it';
/** The history of a rule is one question, with nothing else to ask about. */
const RULE_RULES = {
  intent: 'only `atlas_history` reads it',
  alone: 'give it without `paths`, `symbols` and `since`',
} as const;

export async function ask(deps: GuideDeps, input: AskRequest): Promise<Envelope<Answer>> {
  const parsed = askRequestSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const tooBig = first?.path[0] === 'pending' && first.code === 'too_big';
    return badRequest('question', parsed.error, tooBig ? PENDING_RULES.limits : undefined);
  }
  const request = parsed.data;
  // Refused rather than left out: an answer about the files on disk could be read as one about this content.
  if (request.pending !== undefined && request.intent !== 'impact') {
    const unread = new z.ZodError([{ code: 'custom', path: ['pending'], message: 'not read by this intent', input: undefined }]);
    return badRequest('question', unread, PENDING_RULES.intent);
  }
  if (request.since !== undefined && request.intent !== 'history') {
    const unread = new z.ZodError([{ code: 'custom', path: ['since'], message: 'not read by this intent', input: undefined }]);
    return badRequest('question', unread, SINCE_RULE);
  }
  if (request.rule !== undefined) {
    const alone = !request.paths?.length && !request.symbols?.length && request.since === undefined;
    if (request.intent !== 'history' || !alone) {
      const unread = new z.ZodError([{ code: 'custom', path: ['rule'], message: 'not read with this question', input: undefined }]);
      return badRequest('question', unread, request.intent === 'history' ? RULE_RULES.alone : RULE_RULES.intent);
    }
  }
  if (request.session !== undefined) deps.ledger.markConsulted(request.session.session_id, request.intent);

  const profile = profileOf(deps, request);
  const backend = deps.backends[request.intent];
  if (backend === undefined) return empty(profile, 'not_built');

  const budget = request.budget_tokens ?? DEFAULT_BUDGET_TOKENS;
  const rulesFor = request.intent === 'how' ? deps.rulesFor : undefined;
  let found: Envelope<unknown>;
  let ruled: Ruled | undefined;
  try {
    // The rules come first, so the back-end gets what they leave of the budget.
    if (rulesFor !== undefined) ruled = within(await rulesFor({ paths: request.paths ?? [], symbols: request.symbols ?? [] }), profile, budget);
    found = await backend({ ...request, budget_tokens: Math.max(1, budget - (ruled?.used ?? 0)) });
  } catch {
    // The error's text may quote the repository, so none of it is repeated.
    return empty(profile, 'resolver_failed');
  }
  // A refusal (a stale cursor, a busy store) is passed on unchanged, so a caller reads it as it would from the back-end.
  if (!found.ok) return { ...found, data: null };
  const { data, tier, ...envelope } = found;
  const reply = { ...envelope, schema: ANSWER_REPLY_SCHEMA, tier: tier ?? 'grammar' };
  // The check's back-end answers with the result of the diff check, so the rules of this answer are those it broke.
  if (request.intent === 'check') return checkedAnswer(reply, data as CheckedChange, request.include_older === true, budget);
  return ruled === undefined ? { ...reply, data: answerOf(data, profile) } : withRules(reply, data, ruled, profile);
}
