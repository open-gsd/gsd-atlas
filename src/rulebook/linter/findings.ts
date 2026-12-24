/**
 * What the project's linter found before and after a change, as findings of the Atlas rules that require a linter rule
 * (RULE-08, D-12).
 */
import type { ActiveRule } from '../authored.ts';
import type { FileChange, Unchecked } from '../judge.ts';
import type { LinterFile, LinterRule } from './protocol.ts';
import type { LinterOutcome } from './run.ts';

/** `linter_disabled` and `linter_config_not_committed` come from the host, which then starts nothing. */
export type LintPortOutcome =
  | LinterOutcome
  | { readonly ok: false; readonly reason: 'linter_disabled' | 'linter_config_not_committed' };

export interface LintRequest {
  readonly rules: readonly LinterRule[];
  readonly files: readonly LinterFile[];
}

export type LintPort = (request: LintRequest) => Promise<LintPortOutcome>;

export interface LinterFindingsInput {
  readonly rules: readonly ActiveRule[];
  readonly changes: readonly FileChange[];
  /** The answer about the contents before the change, and about those after it. */
  readonly outcomeBefore: LintPortOutcome;
  readonly outcomeAfter: LintPortOutcome;
}

export function linterFindings(_input: LinterFindingsInput): {
  readonly files: readonly unknown[];
  readonly checked: readonly string[];
  readonly unchecked: readonly Unchecked[];
} {
  return { files: [], checked: [], unchecked: [] };
}
