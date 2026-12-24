/** The check of a diff (plan 05-31). Not built yet. */
import type { CommandRunner } from '../command-runner/index.ts';
import type { Verdict, VerdictBreak } from '../guide/index.ts';
import type { ProfileReading } from '../rulebook/index.ts';
import type { SourceTree } from '../source-tree/index.ts';
import type { FactsKeeper } from './facts.ts';
import type { Resolved } from './route.ts';
import type { HostRulebook } from './rulebook.ts';
import type { RuleSets, SourceFailure } from './rules.ts';

export type CheckMode =
  | { readonly staged: true; readonly indexFile?: string }
  | { readonly base: string; readonly worktree?: true }
  | { readonly worktree: true };

export interface CheckInput {
  readonly repo: Resolved;
  readonly mode: CheckMode;
  readonly askedThrough: 'ask' | 'command';
  readonly paths?: readonly string[];
  readonly rulesDir?: string;
  readonly includeOlder?: boolean;
}

export interface CheckDeps {
  readonly rulebook: Pick<HostRulebook, 'judgeChanges'>;
  readonly ruleSets: RuleSets;
  readonly facts: FactsKeeper;
  readonly readingOf: (repo: Resolved) => Promise<ProfileReading | null>;
  readonly makeTree: (repoDir: string) => SourceTree;
  readonly runner: () => CommandRunner;
  readonly disabled: readonly string[];
  readonly maxFiles?: number;
}

export interface CheckResult {
  readonly outcome: 'no_rule_applies' | 'nothing_checked' | 'checked';
  readonly verdict: Verdict;
  readonly older: { readonly count: number; readonly breaks?: readonly VerdictBreak[] };
  readonly checked: number;
  readonly unchecked: NonNullable<Verdict['unchecked']>;
  readonly enforcing: boolean;
  readonly compared: { readonly base: string | null; readonly files: number; readonly no_common_commit?: true };
  readonly failures: readonly SourceFailure[];
  readonly not_read?: { readonly count: number; readonly files: readonly { readonly path: string; readonly why: string }[] };
}

export function runCheck(_input: CheckInput, _deps: CheckDeps): Promise<CheckResult> {
  return Promise.resolve({
    outcome: 'no_rule_applies',
    verdict: { kind: 'proceed', profile: { status: 'unconfirmed', advising_only: true } },
    older: { count: 0 },
    checked: 0,
    unchecked: [],
    enforcing: false,
    compared: { base: null, files: 0 },
    failures: [],
  });
}
