import type { RuleConcept } from './bundle/concepts.ts';
import type { Finding } from './judge.ts';
import type { ApiUse } from './uses/analyse.ts';

export interface ActiveRule {
  readonly id: string;
  readonly scope: 'repository' | 'shared';
  readonly concept: RuleConcept & { readonly path?: string };
  readonly enforced: boolean;
  readonly bundle?: string;
}

export interface AuthoredDecision {
  readonly id: string;
  readonly mayBlock: boolean;
  readonly byKey: Map<string, { finding: Finding; blocking: number }>;
}

export function authoredFindings(_uses: readonly ApiUse[], _path: string, _rules: readonly ActiveRule[]): AuthoredDecision[] {
  return [];
}
