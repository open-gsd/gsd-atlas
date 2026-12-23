import type { ActiveRule } from './authored.ts';
import type { ExceptionConcept, LoweringConcept } from './bundle/concepts.ts';
import type { Finding } from './judge.ts';

export interface ActiveException {
  readonly id: string;
  readonly scope: 'repository' | 'shared';
  readonly concept: ExceptionConcept;
}

export interface ActiveLowering {
  readonly id: string;
  readonly scope: 'repository' | 'shared';
  readonly concept: LoweringConcept;
}

export interface RuleSet {
  readonly rules: readonly ActiveRule[];
  readonly exceptions: readonly ActiveException[];
  readonly lowerings: readonly ActiveLowering[];
  readonly unreadable: number;
  readonly shared: 'none' | 'ready' | 'unreadable';
  readonly configIgnored?: boolean;
}

export const emptyRuleSet = (): RuleSet => ({ rules: [], exceptions: [], lowerings: [], unreadable: 0, shared: 'none' });

export interface Precedence {
  readonly breaks: readonly Finding[];
  readonly advice: readonly Finding[];
  readonly allowed: readonly { readonly rule: string; readonly key: string; readonly exception: string }[];
  readonly review: readonly { readonly exception: string; readonly because: 'fact_changed' }[];
  readonly ended: readonly string[];
  readonly refused: readonly string[];
}

export function factHash(_finding: Finding): string {
  return '';
}

export function applyPrecedence(found: Pick<Precedence, 'breaks' | 'advice'>, _set: RuleSet, _today: string | undefined): Precedence {
  return { ...found, allowed: [], review: [], ended: [], refused: [] };
}
