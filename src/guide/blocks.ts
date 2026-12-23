/** Redirect and escalate, built from the breaks of one change. Not implemented yet. */
import type { Judged, JudgedBreak } from './guide.ts';
import type { ProfileStatus, Verdict } from './verdict.ts';

export const ESCALATE_AFTER = 2;
export const VERDICT_MAX_BREAKS = 50;
export const ESCALATION_INSTRUCTION = '';

export interface BlockInput {
  readonly breaks: readonly JudgedBreak[];
  readonly repeatsOf: (broken: JudgedBreak) => number;
  readonly profile: ProfileStatus;
  readonly unchecked: Judged['unchecked'];
  readonly advice: Judged['advice'];
  readonly checked: Judged['checked'];
}

export function blockVerdict(_input: BlockInput): Extract<Verdict, { kind: 'redirect' | 'escalate' }> | undefined {
  return undefined;
}
