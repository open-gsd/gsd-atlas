/**
 * What a verdict says about a judgement (ADR 31 decisions 3, 4 and 6, Proposed). One verdict holds every break. A break
 * that was redirected `ESCALATE_AFTER` times before makes it an escalation: still a block, now for a person or the
 * planner. Advice and the rules that could not be checked are listed, never enforced. Nothing here reads or writes: the
 * caller says how often each break was redirected.
 */
import { fill } from './context.ts';
import type { Judged, JudgedBreak } from './guide.ts';
import type { ProfileStatus, Verdict, VerdictBreak } from './verdict.ts';

/** How many redirects of one rule on one file a session gets before the next one is an escalation. */
export const ESCALATE_AFTER = 2;
/** The most breaks one verdict holds; `omitted` counts the others. */
export const VERDICT_MAX_BREAKS = 50;
/** The most items of advice one verdict holds; the context counts the others. */
export const ADVICE_MAX = 5;
/** The most characters of one value of a judgement in a context line. */
const VALUE_MAX_CHARS = 300;
/** Atlas's own words of a verdict. Each `{name}` is a place for a value. */
export const VERDICT_WORDS = {
  escalation:
    'Stop this change. Continue with other work if you can. Give the person or the planner the rule, what you tried and the full command for an exception.',
  advised: 'Atlas only recommends: {rule}{what}{where}: {way}',
  what: ' for {key}',
  where: ' in {path}',
  moreAdvised: 'Atlas only recommends: {count} more, not shown here.',
  unchecked: 'Not checked: {rule} ({reason}).',
  checkedLater: 'Not checked by the edit hook: {rule}. `ask check`, the commit check and CI check this rule.',
} as const;
export const ESCALATION_INSTRUCTION: string = VERDICT_WORDS.escalation;

export interface BlockInput {
  /** In the judge's order. */
  readonly breaks: readonly JudgedBreak[];
  /** How often the session was already redirected for the break's rule on its file. */
  readonly repeatsOf: (broken: JudgedBreak) => number;
  /** How many redirects make a break an escalation, and why it then is one. Default: `ESCALATE_AFTER`, `repeated`. */
  readonly escalation?: { readonly after: number; readonly because: 'repeated' | 'another_way' | 'still_open_at_stop' };
  /** The change is already in the file. */
  readonly alreadyWritten?: true;
  readonly profile: ProfileStatus;
  readonly unchecked: Judged['unchecked'];
  readonly advice: Judged['advice'];
  readonly checked: Judged['checked'];
}

export function verdictBreak({ rule, approved_way, facts, target, key }: JudgedBreak): VerdictBreak {
  return {
    rule,
    approved_way,
    facts: [...facts],
    ...(target === undefined ? {} : { path: target }),
    ...(key === undefined ? {} : { key }),
  };
}

/** What a verdict of every kind says besides its breaks. Only the number of the decided rules is told. */
export function report({ advice, unchecked, checked }: Pick<Judged, 'advice' | 'unchecked' | 'checked'>) {
  return {
    ...(advice.length === 0 ? {} : { advice: advice.slice(0, ADVICE_MAX).map(verdictBreak) }),
    ...(unchecked.length === 0 ? {} : { unchecked: [...unchecked] }),
    checked: checked.length,
  };
}

/** A file's name or a rule's text may hold a line break, so no value can pose as a line of Atlas's own. */
export const oneLine = (value: string): string =>
  [...value.replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' ')].slice(0, VALUE_MAX_CHARS).join('');

function advised({ rule, approved_way, target, key }: JudgedBreak): string {
  const what = key === undefined ? '' : fill(VERDICT_WORDS.what, { key: oneLine(key) });
  const where = target === undefined ? '' : fill(VERDICT_WORDS.where, { path: oneLine(target) });
  return fill(VERDICT_WORDS.advised, { rule: oneLine(rule.id), what, where, way: oneLine(approved_way.text) });
}

function notChecked({ rule_id, reason }: Judged['unchecked'][number]): string {
  if (reason !== 'full_lane_only') return fill(VERDICT_WORDS.unchecked, { rule: oneLine(rule_id), reason });
  return fill(VERDICT_WORDS.checkedLater, { rule: oneLine(rule_id) });
}

/**
 * What a change that goes ahead is told: one line for each item of advice and for each rule that could not be checked.
 * The judge lists a rule as unchecked only for a change it could have applied to. Undefined: there is nothing to say.
 */
export function judgementContext({ advice, unchecked }: Pick<Judged, 'advice' | 'unchecked'>): string | undefined {
  const left = advice.length - ADVICE_MAX;
  const lines = [
    ...advice.slice(0, ADVICE_MAX).map(advised),
    ...(left > 0 ? [fill(VERDICT_WORDS.moreAdvised, { count: left })] : []),
    ...unchecked.map(notChecked),
  ];
  return lines.length === 0 ? undefined : lines.join('\n');
}

/** The verdict for the breaks of one change, the repeated ones first. Undefined: there is no break. */
export function blockVerdict(input: BlockInput): Extract<Verdict, { kind: 'redirect' | 'escalate' }> | undefined {
  const { after, because } = input.escalation ?? { after: ESCALATE_AFTER, because: 'repeated' as const };
  const counted = input.breaks.map((broken) => ({ broken, tried: input.repeatsOf(broken) }));
  const repeated = counted.filter(({ tried }) => tried >= after);
  const ordered = [...repeated, ...counted.filter(({ tried }) => tried < after)];
  const [first, ...more] = ordered.slice(0, VERDICT_MAX_BREAKS).map(({ broken }) => broken);
  if (first === undefined) return undefined;
  const block = {
    ...verdictBreak(first),
    ...(more.length === 0 ? {} : { more_breaks: more.map(verdictBreak) }),
    ...(ordered.length > VERDICT_MAX_BREAKS ? { omitted: ordered.length - VERDICT_MAX_BREAKS } : {}),
    ...(first.draft === undefined ? {} : { draft_path: first.draft }),
    ...(input.alreadyWritten === undefined ? {} : { already_written: true }),
    ...report(input),
    profile: input.profile,
  };
  const worst = repeated[0];
  if (worst === undefined) return { kind: 'redirect', ...block };
  const escalation = {
    because,
    instruction: ESCALATION_INSTRUCTION,
    ...(first.allow === undefined ? {} : { allow_command: first.allow }),
    tried: worst.tried,
  };
  return { kind: 'escalate', ...block, escalation };
}
