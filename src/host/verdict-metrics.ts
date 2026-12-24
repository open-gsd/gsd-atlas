// Stub: the tests come first.
import type { Clock } from '../facts/index.ts';
import type { JudgedBreak, Verdict } from '../guide/index.ts';
import { createNoopMetrics } from '../metrics/index.ts';
import type { MetricsRange, MetricsReport, RuleFamily, VerdictKind, VerdictMoment } from '../metrics/index.ts';

export interface VerdictMetricsOptions {
  readonly stateDir: string | undefined;
  readonly enabled: boolean;
  readonly clock: Clock;
  readonly queueMax?: number;
}

export interface CountedRepository {
  readonly identity: { readonly storeId: string };
}

export interface Before {
  readonly open: readonly string[];
  readonly counted: readonly string[];
}

export interface CheckCounted {
  readonly moment: 'commit' | 'ci' | 'asked';
  readonly verdict: VerdictKind;
  readonly unchecked: readonly { readonly reason: string }[];
  readonly breaks: readonly string[];
  readonly advice: readonly string[];
  readonly content?: string;
}

export interface VerdictCounts {
  readonly recording: boolean;
  readonly reason?: string;
  readonly rules: MetricsReport['rules'];
}

export interface VerdictMetrics {
  told(repo: CountedRepository, moment: VerdictMoment, verdict: Verdict, told: { readonly checked: readonly string[]; readonly before?: Before }): void;
  committed(repo: CountedRepository, result: CheckCounted): void;
  overruled(repo: CountedRepository, operation: 'allow' | 'lower', family: RuleFamily | undefined): void;
  report(repo: CountedRepository, range: MetricsRange): Promise<VerdictCounts>;
  close(): Promise<void>;
}

export const momentOf = (_moment: NonNullable<JudgedBreak['moment']>): VerdictMoment => 'asked';

export const familyOf = (_ruleId: string): RuleFamily | undefined => undefined;

export function createVerdictMetrics(_options: VerdictMetricsOptions): VerdictMetrics {
  return {
    told: () => {},
    committed: () => {},
    overruled: () => {},
    report: async (_repo, range) => ({ recording: true, rules: (await createNoopMetrics('disabled').report(range)).rules }),
    close: async () => {},
  };
}
