/**
 * `tell`: something happened, so what now? (ADR 31 decisions 1, 3, 4, 6 and 13, Proposed). An edit or a write that breaks
 * a rule under a confirmed profile is redirected to the approved way, and escalated once it has been redirected too often;
 * every other verdict is `proceed`, with the advice, the rules that could not be checked and `degraded` saying what it
 * does not enforce. Whether a change is blocked depends on the change alone, not on what was asked before.
 */
import type { z } from 'zod';

import { diagnostic, failEnvelope, okEnvelope } from '../facts/index.ts';
import type { DegradedCode, Envelope } from '../facts/index.ts';
import { blockVerdict, judgementContext, report } from './blocks.ts';
import { renderSessionContext } from './context.ts';
import type { GuideDeps, Judged, JudgedBreak } from './guide.ts';
import { eventKey } from './ledger.ts';
import type { EventKey, Redirected } from './ledger.ts';
import { BUILT_INTENTS, INTENTS, tellEventSchema } from './schema.ts';
import type { EventKind, Intent, TellEvent } from './schema.ts';
import type { Verdict } from './verdict.ts';

const VERDICT_REPLY_SCHEMA = 'gsd-atlas.verdict/1';
const ERROR_SCHEMA = 'gsd-atlas.error/1';

/** In the schema now, but Memory and grilling, which act on them, are built in later phases. */
const NOT_BUILT: ReadonlySet<EventKind> = new Set(['grilling_answer', 'decision', 'external_event']);
/** The events whose verdict carries the session context (GUIDE-14). */
const WITH_CONTEXT: ReadonlySet<EventKind> = new Set(['session_start', 'before_compaction']);

/** The question tools of the intents that are built, or of those that are not. */
function intentTools(built: boolean): string[] {
  const answered: ReadonlySet<Intent> = new Set(BUILT_INTENTS);
  return INTENTS.filter((intent) => answered.has(intent) === built).map((intent) => `atlas_${intent}`);
}

/** The refusal of a malformed input. It names the field and the rule it breaks, if given, never what the caller sent. */
export function badRequest<T>(what: string, error: z.ZodError, rule?: string): Envelope<T> {
  const where = error.issues[0]?.path.join('.') ?? '';
  const message = `not a valid ${what}${where === '' ? '' : `: see ${where}`}${rule === undefined ? '' : ` (${rule})`}`;
  return failEnvelope(ERROR_SCHEMA, [diagnostic('bad_request', 'error', message)]);
}

function reply(verdict: Verdict): Envelope<Verdict> {
  const envelope = okEnvelope(VERDICT_REPLY_SCHEMA, verdict);
  return verdict.kind === 'proceed' && verdict.degraded !== undefined ? { ...envelope, degraded: verdict.degraded } : envelope;
}

/** Whether the facts about the event's paths are behind. A check that fails cannot say they are current. */
async function isStale(deps: GuideDeps, event: TellEvent): Promise<boolean> {
  if (deps.staleness === undefined || event.paths === undefined || event.paths.length === 0) return false;
  try {
    return (await deps.staleness(event.paths, event.session.worktree)) === 'stale';
  } catch {
    return true;
  }
}

/** What the rules say about the event. Only an edit or a write is judged, and a judge that fails blocks nothing. */
async function judged(deps: GuideDeps, event: TellEvent): Promise<Judged | undefined> {
  if (event.kind !== 'before_action' || (event.action !== 'edit' && event.action !== 'write')) return undefined;
  try {
    return await deps.judge?.(event);
  } catch {
    return undefined;
  }
}

/** A verdict, and what it redirected. */
interface Decision {
  readonly verdict: Verdict;
  readonly redirected: readonly Redirected[];
}

/** What a redirect is counted on. A judge that names no file leaves the files of the event. */
const targetOf = (broken: JudgedBreak, event: TellEvent): string => broken.target ?? (event.paths ?? []).join('\n');

function decide(deps: GuideDeps, event: TellEvent, key: EventKey, stale: boolean, rules: Judged | undefined): Decision {
  const { status, advising_only } = deps.profileStatus(event.session.worktree);
  const profile = { status, advising_only };
  if (rules !== undefined && !advising_only) {
    const { breaks, advice, unchecked, checked } = rules;
    const repeatsOf = (broken: JudgedBreak): number =>
      deps.ledger.repeats(key.repository, key.sessionId, broken.rule.id, targetOf(broken, event)).target;
    const block = blockVerdict({ breaks, repeatsOf, profile, unchecked, advice, checked });
    if (block !== undefined) {
      return { verdict: block, redirected: breaks.map((broken) => ({ rule: broken.rule.id, target: targetOf(broken, event) })) };
    }
  }
  const passed = (verdict: Verdict): Decision => ({ verdict, redirected: [] });
  // While Atlas is advising only, what would have been a break is advice.
  const found = rules !== undefined && advising_only ? { ...rules, advice: [...rules.breaks, ...rules.advice] } : rules;
  const degraded: DegradedCode[] = [];
  if (found === undefined || (found.checked.length === 0 && found.unchecked.length === 0)) degraded.push('no_rules');
  if (stale) degraded.push('stale');
  if (NOT_BUILT.has(event.kind)) degraded.push('not_built');
  if (status === 'unconfirmed') degraded.push('profile_unconfirmed');
  const told = { ...(degraded.length === 0 ? {} : { degraded }), ...(found === undefined ? {} : report(found)) };
  if (!WITH_CONTEXT.has(event.kind)) {
    const about = found === undefined ? undefined : judgementContext(found);
    return passed({ kind: 'proceed', ...(about === undefined ? {} : { context: about }), ...told, profile });
  }
  // There are no findings or checklists yet.
  const context = renderSessionContext({
    profile,
    openFindings: [],
    openChecklist: [],
    intents: intentTools(true),
    notBuilt: intentTools(false),
    outage: deps.outageNote?.(),
  });
  return passed({ kind: 'proceed', context, ...told, profile });
}

export async function tell(deps: GuideDeps, input: TellEvent): Promise<Envelope<Verdict>> {
  const parsed = tellEventSchema.safeParse(input);
  if (!parsed.success) {
    // The published tool schema cannot say this, so the refusal does.
    const noAction = parsed.error.issues[0]?.path[0] === 'action' && input.action === undefined;
    return badRequest('event', parsed.error, noAction ? 'before_action and after_action need one' : undefined);
  }
  const event = parsed.data;

  const { worktree } = event.session;
  const key = eventKey(event, deps.repositoryOf?.(worktree) ?? worktree);
  const known = deps.ledger.get(key);
  if (known !== undefined) return reply(known);
  const [stale, rules] = await Promise.all([isStale(deps, event), judged(deps, event)]);
  // The same event may have been decided during that wait. Nothing from here to `settle` waits, so one event is decided,
  // its outage note read and its redirects counted once, and no other event comes between a count read and written.
  const meanwhile = deps.ledger.get(key);
  if (meanwhile !== undefined) return reply(meanwhile);
  const { verdict, redirected } = decide(deps, event, key, stale, rules);
  deps.ledger.settle(key, verdict, redirected);
  return reply(deps.ledger.get(key) ?? verdict);
}
