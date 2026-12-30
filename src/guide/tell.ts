/**
 * `tell`: something happened, so what now? (ADR 31 decisions 1, 3, 4, 6 and 13, Proposed). An edit or a write that breaks
 * a rule under a confirmed profile is redirected to the approved way, and escalated once it has been redirected too often;
 * every other verdict is `proceed`, with the advice, the rules that could not be checked and `degraded` saying what it
 * does not enforce. Whether a change is blocked depends on the change alone, not on what was asked before.
 *
 * What a command wrote is redirected after it, as already written, and escalated when the same rule and file were
 * redirected before: it was written another way. A break it leaves stays open. At Stop the session is held once for all
 * its open breaks; the next Stop with one still open escalates, so the session can end (D-27 and D-28 in 05-CONTEXT.md).
 */
import type { z } from 'zod';

import { diagnostic, failEnvelope, okEnvelope } from '../facts/index.ts';
import type { DegradedCode, Envelope } from '../facts/index.ts';
import { blockVerdict, judgementContext, oneLine, report } from './blocks.ts';
import type { BlockInput } from './blocks.ts';
import { renderSessionContext } from './context.ts';
import type { GuideDeps, Judged, JudgedBreak } from './guide.ts';
import { eventKey } from './ledger.ts';
import type { EventKey, OpenBreak, Redirected } from './ledger.ts';
import { BUILT_INTENTS, INTENTS, tellEventSchema } from './schema.ts';
import type { EventKind, Intent, TellEvent } from './schema.ts';
import type { Verdict } from './verdict.ts';

const VERDICT_REPLY_SCHEMA = 'gsd-atlas.verdict/1';
const ERROR_SCHEMA = 'gsd-atlas.error/1';

/** In the schema now, but Memory and grilling, which act on them, are built in later phases. */
const NOT_BUILT: ReadonlySet<EventKind> = new Set(['grilling_answer', 'decision', 'external_event']);
/** The events whose verdict carries the session context (GUIDE-14). */
const WITH_CONTEXT: ReadonlySet<EventKind> = new Set(['session_start', 'before_compaction']);

/** How many open breaks a session is told of by name. */
const OPEN_MAX = 20;

/** The breaks the session has not corrected yet. A file's name and a key are cleaned: both are repository text. */
function openFindings(deps: GuideDeps, { repository, sessionId }: EventKey): string[] {
  try {
    const open = deps.ledger.openBreaks(repository, sessionId);
    const named = open.slice(0, OPEN_MAX).map(({ rule, target, key }) => `${oneLine(rule)} in ${oneLine(target)}: ${oneLine(key)}`);
    return open.length > OPEN_MAX ? [...named, `and ${String(open.length - OPEN_MAX)} more`] : named;
  } catch {
    return [];
  }
}

/** The question tools of the intents that are built, or of those that are not. */
function intentTools(built: boolean): string[] {
  const answered: ReadonlySet<Intent> = new Set(BUILT_INTENTS);
  return INTENTS.filter((intent) => answered.has(intent) === built).map((intent) => `atlas_${intent}`);
}

/** The refusal of a malformed input. It names the field and the rule it breaks, if given, never what the caller sent. */
export function badRequest<T>(what: string, error: z.ZodError, rule?: string): Envelope<T> {
  const where = error.issues[0]?.path.join('.') ?? '';
  const message = `not a correct ${what}${where === '' ? '' : `: see ${where}`}${rule === undefined ? '' : ` (${rule})`}`;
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

/** Whether the event is looked at after the change: what it finds is written already. */
const isAfterwards = ({ kind, action }: TellEvent): boolean => kind === 'stop' || (kind === 'after_action' && action === 'command');

/**
 * What the rules say about the event: an edit or a write before it, a command after it, and Stop. Nothing is judged before
 * a command, and a judge that fails blocks nothing.
 */
async function judged(deps: GuideDeps, event: TellEvent): Promise<Judged | undefined> {
  const writes = event.kind === 'before_action' && (event.action === 'edit' || event.action === 'write');
  if (!writes && !isAfterwards(event)) return undefined;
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
  readonly kept?: Kept | undefined;
}

/** What a redirect is counted on. A judge that names no file leaves the files of the event. */
const targetOf = (broken: JudgedBreak, event: TellEvent): string => broken.target ?? (event.paths ?? []).join('\n');

const openBreakOf = (broken: JudgedBreak, event: TellEvent): OpenBreak => ({
  rule: broken.rule.id,
  target: targetOf(broken, event),
  key: broken.key ?? '',
  ...(broken.baseline === undefined || broken.baseline === 0 ? {} : { baseline: broken.baseline }),
});

const identityOf = ({ rule, target, key }: OpenBreak): string => JSON.stringify([rule, target, key]);

/** Each open break once, with the fewest uses any of its records says were there before. */
function merged(breaks: readonly OpenBreak[]): OpenBreak[] {
  const byIdentity = new Map<string, OpenBreak>();
  for (const broken of breaks) {
    const known = byIdentity.get(identityOf(broken));
    if (known === undefined || (broken.baseline ?? 0) < (known.baseline ?? 0)) byIdentity.set(identityOf(broken), broken);
  }
  return [...byIdentity.values()];
}

/** The session's open breaks as they are to be kept, and the hold that goes with them. */
interface Kept {
  readonly open: readonly OpenBreak[];
  /** Absent: the hold stays as it is. */
  readonly held?: boolean;
}

/** What follows from a look after the change: what blocks, how, and what the ledger keeps of it. */
function afterwards(deps: GuideDeps, event: TellEvent, key: EventKey, rules: Judged) {
  const { repository, sessionId } = key;
  const before = deps.ledger.openBreaks(repository, sessionId);
  const still = [...(rules.open ?? []).map((broken) => openBreakOf(broken, event)), ...(rules.unread ?? [])];
  // The look read the ledger before it judged, and another event may have recorded a break since: only what the look
  // proved gone leaves the list.
  const gone = new Set((rules.resolved ?? []).map(identityOf));
  const left = before.filter((each) => !gone.has(identityOf(each)));
  const open = merged([...left, ...still, ...rules.breaks.map((broken) => openBreakOf(broken, event))]);
  if (event.kind === 'stop') {
    const blocking = rules.open ?? [];
    const held = deps.ledger.heldAtStop(repository, sessionId);
    // Held once: the first Stop with open breaks continues the session, and the next one hands over to a person.
    const escalation = { after: held ? 0 : Number.POSITIVE_INFINITY, because: 'still_open_at_stop' as const };
    const kept: Kept = { open, ...(open.length === 0 ? { held: false } : blocking.length === 0 ? {} : { held: true }) };
    return { blocking, escalation, redirects: false, kept };
  }
  // None of what was open is left, so the next Stop is a first one.
  const kept: Kept = { open, ...(left.length > 0 ? {} : { held: false }) };
  return { blocking: rules.breaks, escalation: { after: 1, because: 'another_way' as const }, redirects: true, kept };
}

function keep(deps: GuideDeps, key: EventKey, { open, held }: Kept): void {
  deps.ledger.setOpenBreaks(key.repository, key.sessionId, open);
  if (held === true) deps.ledger.markHeldAtStop(key.repository, key.sessionId);
  else if (held === false) deps.ledger.clearHeldAtStop(key.repository, key.sessionId);
}

interface Block {
  readonly breaks: readonly JudgedBreak[];
  readonly how: Partial<Pick<BlockInput, 'escalation' | 'alreadyWritten'>>;
  /** Whether it counts as a redirect of each of its breaks. */
  readonly redirects: boolean;
}

function decide(deps: GuideDeps, event: TellEvent, key: EventKey, stale: boolean, judgement: Judged | undefined): Decision {
  const { status, advising_only } = deps.profileStatus(event.session.worktree);
  const profile = { status, advising_only };
  const later = isAfterwards(event);
  let rules = judgement;
  let block: Block | undefined;
  let kept: Kept | undefined;
  if (rules !== undefined && !advising_only) {
    if (!later) block = { breaks: rules.breaks, how: {}, redirects: true };
    else {
      try {
        const found = afterwards(deps, event, key, rules);
        kept = found.kept;
        block = { breaks: found.blocking, how: { escalation: found.escalation, alreadyWritten: true }, redirects: found.redirects };
      } catch {
        // A ledger that cannot say what is open, or whether the session was held, holds nobody.
        rules = undefined;
      }
    }
  }
  const elsewhere = rules?.elsewhere === undefined || rules.elsewhere.length === 0 ? {} : { elsewhere: [...rules.elsewhere] };
  if (rules !== undefined && block !== undefined) {
    const { advice, unchecked, checked } = rules;
    const repeatsOf = (broken: JudgedBreak): number =>
      deps.ledger.repeats(key.repository, key.sessionId, broken.rule.id, targetOf(broken, event)).target;
    const verdict = blockVerdict({ breaks: block.breaks, repeatsOf, profile, unchecked, advice, checked, ...block.how });
    if (verdict !== undefined) {
      const redirected = block.redirects ? block.breaks.map((broken) => ({ rule: broken.rule.id, target: targetOf(broken, event) })) : [];
      return { verdict: { ...verdict, ...elsewhere }, redirected, kept };
    }
  }
  const passed = (verdict: Verdict): Decision => ({ verdict, redirected: [], kept });
  // While Atlas is advising only, what would have been a break is advice.
  const found =
    rules !== undefined && advising_only ? { ...rules, advice: [...rules.breaks, ...(rules.open ?? []), ...rules.advice] } : rules;
  const degraded: DegradedCode[] = [];
  // After the change there may be no rule to decide, and still everything was looked at, unless a file could not be read.
  const unlooked = later
    ? !advising_only && (found?.unread?.length ?? 0) > 0 && (found?.open?.length ?? 0) === 0
    : found !== undefined && found.checked.length === 0 && found.unchecked.length === 0;
  if (found === undefined || unlooked) degraded.push('no_rules');
  if (stale) degraded.push('stale');
  if (NOT_BUILT.has(event.kind)) degraded.push('not_built');
  if (status === 'unconfirmed') degraded.push('profile_unconfirmed');
  const told = { ...(degraded.length === 0 ? {} : { degraded }), ...(found === undefined ? {} : report(found)), ...elsewhere };
  if (!WITH_CONTEXT.has(event.kind)) {
    const about = found === undefined ? undefined : judgementContext(found);
    return passed({ kind: 'proceed', ...(about === undefined ? {} : { context: about }), ...told, profile });
  }
  // There are no checklists yet.
  const context = renderSessionContext({
    ...deps.ruleNews?.(),
    profile,
    openFindings: openFindings(deps, key),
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
    return badRequest('event', parsed.error, noAction ? '`before_action` and `after_action` must have one' : undefined);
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
  const { verdict, redirected, kept } = decide(deps, event, key, stale, rules);
  deps.ledger.settle(key, verdict, redirected);
  if (kept !== undefined) keep(deps, key, kept);
  return reply(deps.ledger.get(key) ?? verdict);
}
