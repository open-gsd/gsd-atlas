import type { CommandRunner } from '../../command-runner/index.ts';
import type { LinterFile, LinterFileResult, LinterRule } from './protocol.ts';

export const LINTER_TIMEOUT_MS = 120_000;

export type LinterFailure = 'linter_not_installed' | 'linter_config_error' | 'linter_timeout';

export type LinterOutcome =
  | { readonly ok: true; readonly files: readonly LinterFileResult[] }
  | { readonly ok: false; readonly reason: LinterFailure };

export interface RunLinterOptions {
  readonly runner: CommandRunner;
  readonly repoDir: string;
  readonly rules: readonly LinterRule[];
  readonly files: readonly LinterFile[];
  readonly timeoutMs?: number;
}

export async function runLinter(_options: RunLinterOptions): Promise<LinterOutcome> {
  throw new Error('not implemented');
}
