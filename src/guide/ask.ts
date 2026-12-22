/**
 * `ask`: knowledge out (ADR 31 decisions 1, 2, 10 and 12, Proposed). The answer is read in order: the applicable rules,
 * the approved way, the facts, then what the back-end found. It writes nothing durable: its one write is the session's
 * "consulted" mark, which the ledger keeps in memory.
 *
 * Repository text stays where the back-end put it, in `untrusted_text` under that answer's own nonce.
 */
import { failEnvelope, okEnvelope } from '../facts/index.ts';
import type { DegradedCode, Envelope } from '../facts/index.ts';
import type { GuideDeps } from './guide.ts';
import { askRequestSchema } from './schema.ts';
import type { AskRequest } from './schema.ts';
import { badRequest } from './tell.ts';
import type { ApprovedWay, CitedFact, ProfileStatus, RuleRef } from './verdict.ts';

const ANSWER_REPLY_SCHEMA = 'gsd-atlas.answer/1';

/** The budget a back-end is given when the request names none (ADR 31 decision 12). */
export const DEFAULT_BUDGET_TOKENS = 2000;

/** The data of an `ask` reply. The order of the keys is the order a reader meets them. */
export interface Answer {
  readonly rules: readonly RuleRef[];
  readonly approved_way: ApprovedWay | null;
  readonly facts: readonly CitedFact[];
  readonly result: unknown;
  readonly profile: ProfileStatus;
}

/** With no worktree named there is no profile that could have been confirmed. */
function profileOf(deps: GuideDeps, request: AskRequest): ProfileStatus {
  const worktree = request.worktree ?? request.session?.worktree;
  return worktree === undefined ? { status: 'unconfirmed', advising_only: true } : deps.profileStatus(worktree);
}

/** There are no rules yet, so none applies and there is no approved way to name. */
function answerOf(result: unknown, profile: ProfileStatus): Answer {
  return { rules: [], approved_way: null, facts: [], result, profile };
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

  let found: Envelope<unknown>;
  try {
    found = await backend({ ...request, budget_tokens: request.budget_tokens ?? DEFAULT_BUDGET_TOKENS });
  } catch {
    // The error's text may quote the repository, so none of it is repeated.
    return empty(profile, 'resolver_failed');
  }
  // A refusal (a stale cursor, a busy store) is passed on unchanged, so a caller reads it as it would from the back-end.
  if (!found.ok) return { ...found, data: null };
  const { data, tier, ...envelope } = found;
  return { ...envelope, schema: ANSWER_REPLY_SCHEMA, data: answerOf(data, profile), tier: tier ?? 'grammar' };
}
