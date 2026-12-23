import type { ActiveRule } from './authored.ts';
import type { ExceptionConcept, LoweringConcept } from './bundle/concepts.ts';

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
