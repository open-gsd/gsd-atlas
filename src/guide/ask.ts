/**
 * `ask`: knowledge out (ADR 31 decisions 1, 2, 10 and 12, Proposed). The answer is read in order: the applicable rules,
 * the approved way, the facts, the exceptions, what is only advice, what could not be checked, then what the back-end
 * found. It writes nothing durable: its one write is the session's "consulted" mark, which the ledger keeps in memory.
 *
 * Repository text stays in `untrusted_text` under that answer's own nonce: what the back-end put there, and the words of
 * a rule that no person approved.
 */
import { failEnvelope, okEnvelope } from '../facts/index.ts';
import type { DegradedCode, Envelope, UntrustedText } from '../facts/index.ts';
import type { GuideDeps } from './guide.ts';
import { askRequestSchema } from './schema.ts';
import type { AskRequest } from './schema.ts';
import { badRequest } from './tell.ts';
import type { ApprovedWay, CitedFact, ProfileStatus, RuleRef, UncheckedReason } from './verdict.ts';

const ANSWER_REPLY_SCHEMA = 'gsd-atlas.answer/1';

/** The budget a back-end is given when the request names none (ADR 31 decision 12). */
export const DEFAULT_BUDGET_TOKENS = 2000;

/** Said when nothing is enforced, whatever the rules are. */
export const NOTHING_ENFORCED = 'No person has confirmed the environment profile, so Atlas enforces nothing here: every rule is advice.';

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
  /** How many rule entries did not fit the budget. */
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

/** An answer with nothing from a back-end, and why. */
function empty(profile: ProfileStatus, code: DegradedCode): Envelope<Answer> {
  return { ...okEnvelope(ANSWER_REPLY_SCHEMA, answerOf(null, profile), [], { tier: 'none' }), degraded: [code] };
}

export async function ask(deps: GuideDeps, input: AskRequest): Promise<Envelope<Answer>> {
  const parsed = askRequestSchema.safeParse(input);
  if (!parsed.success) return badRequest('question', parsed.error);
  const request = parsed.data;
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
  return ruled === undefined ? { ...reply, data: answerOf(data, profile) } : withRules(reply, data, ruled, profile);
}
