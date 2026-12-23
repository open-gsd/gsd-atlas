/**
 * Redirect and escalate, built from the breaks of one change (ADR 31 decisions 3 and 6, Proposed). One verdict holds
 * every break. A break that was redirected `ESCALATE_AFTER` times before makes it an escalation: still a block, now for
 * a person or the planner. Nothing here reads or writes: the caller says how often each break was redirected.
 */
import type { Judged, JudgedBreak } from './guide.ts';
import type { ProfileStatus, Verdict, VerdictBreak } from './verdict.ts';

/** How many redirects of one rule on one file a session gets before the next one is an escalation. */
export const ESCALATE_AFTER = 2;
/** The most breaks one verdict holds; `omitted` counts the others. */
export const VERDICT_MAX_BREAKS = 50;
export const ESCALATION_INSTRUCTION =
  'Stop this change. Carry on with other work if you can. Report to the person or the planner: the rule, what was tried ' +
  'and the exact command that would allow this change.';

export interface BlockInput {
  /** In the judge's order. */
  readonly breaks: readonly JudgedBreak[];
  /** How often the session was already redirected for the break's rule on its file. */
  readonly repeatsOf: (broken: JudgedBreak) => number;
  readonly profile: ProfileStatus;
  readonly unchecked: Judged['unchecked'];
  readonly advice: Judged['advice'];
  readonly checked: Judged['checked'];
}

function verdictBreak({ rule, approved_way, facts, target, key }: JudgedBreak): VerdictBreak {
  return {
    rule,
    approved_way,
    facts: [...facts],
    ...(target === undefined ? {} : { path: target }),
    ...(key === undefined ? {} : { key }),
  };
}

/** What a verdict of every kind says besides its breaks. Only the number of the decided rules is told. */
function report({ advice, unchecked, checked }: Pick<Judged, 'advice' | 'unchecked' | 'checked'>) {
  return {
    ...(advice.length === 0 ? {} : { advice: advice.map(verdictBreak) }),
    ...(unchecked.length === 0 ? {} : { unchecked: [...unchecked] }),
    checked: checked.length,
  };
}

/** The verdict for the breaks of one change, the repeated ones first. Undefined: there is no break. */
export function blockVerdict(input: BlockInput): Extract<Verdict, { kind: 'redirect' | 'escalate' }> | undefined {
  const counted = input.breaks.map((broken) => ({ broken, tried: input.repeatsOf(broken) }));
  const repeated = counted.filter(({ tried }) => tried >= ESCALATE_AFTER);
  const ordered = [...repeated, ...counted.filter(({ tried }) => tried < ESCALATE_AFTER)];
  const [first, ...more] = ordered.slice(0, VERDICT_MAX_BREAKS).map(({ broken }) => broken);
  if (first === undefined) return undefined;
  const block = {
    ...verdictBreak(first),
    ...(more.length === 0 ? {} : { more_breaks: more.map(verdictBreak) }),
    ...(ordered.length > VERDICT_MAX_BREAKS ? { omitted: ordered.length - VERDICT_MAX_BREAKS } : {}),
    ...(first.draft === undefined ? {} : { draft_path: first.draft }),
    ...report(input),
    profile: input.profile,
  };
  const worst = repeated[0];
  if (worst === undefined) return { kind: 'redirect', ...block };
  const escalation = {
    because: 'repeated' as const,
    instruction: ESCALATION_INSTRUCTION,
    ...(first.allow === undefined ? {} : { allow_command: first.allow }),
    tried: worst.tried,
  };
  return { kind: 'escalate', ...block, escalation };
}
