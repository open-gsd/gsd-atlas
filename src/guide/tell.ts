/**
 * `tell`: something happened, so what now? (ADR 31 decisions 1, 3, 4 and 13, Proposed). No rules exist yet, so there is
 * nothing to block with and every verdict is `proceed`, with the reason in `degraded`.
 */
import type { z } from 'zod';

import { diagnostic, failEnvelope, okEnvelope } from '../facts/index.ts';
import type { DegradedCode, Envelope } from '../facts/index.ts';
import type { GuideDeps } from './guide.ts';
import { tellEventSchema } from './schema.ts';
import type { TellEvent } from './schema.ts';
import type { Verdict } from './verdict.ts';

const VERDICT_REPLY_SCHEMA = 'gsd-atlas.verdict/1';
const ERROR_SCHEMA = 'gsd-atlas.error/1';

/** The refusal of a malformed input. It names the field, never what the caller sent. */
export function badRequest<T>(what: string, error: z.ZodError): Envelope<T> {
  const where = error.issues[0]?.path.join('.') ?? '';
  const message = `not a valid ${what}${where === '' ? '' : `: see ${where}`}`;
  return failEnvelope(ERROR_SCHEMA, [diagnostic('bad_request', 'error', message)]);
}

function reply(verdict: Verdict): Envelope<Verdict> {
  const envelope = okEnvelope(VERDICT_REPLY_SCHEMA, verdict);
  return verdict.kind === 'proceed' && verdict.degraded !== undefined ? { ...envelope, degraded: verdict.degraded } : envelope;
}

function decide(deps: GuideDeps, event: TellEvent): Verdict {
  const { status, advising_only } = deps.profileStatus(event.session.worktree);
  const degraded: DegradedCode[] = ['no_rules'];
  if (status === 'unconfirmed') degraded.push('profile_unconfirmed');
  return { kind: 'proceed', degraded, profile: { status, advising_only } };
}

export async function tell(deps: GuideDeps, input: TellEvent): Promise<Envelope<Verdict>> {
  const parsed = tellEventSchema.safeParse(input);
  if (!parsed.success) return badRequest('event', parsed.error);
  const event = parsed.data;

  const stored = deps.ledger.get(event.id);
  if (stored !== undefined) return reply(stored);
  const verdict = decide(deps, event);
  deps.ledger.put(event.id, event.kind, verdict);
  return reply(deps.ledger.get(event.id) ?? verdict);
}
