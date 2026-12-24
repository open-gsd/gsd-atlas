/** The project's linter as the port of the full lane (RULE-08, D-47). */
import type { CommandRunner } from '../command-runner/index.ts';
import type { LintPort } from '../rulebook/index.ts';

/** The id that turns the linter off in `providers.disabled`. */
export const LINTER_PROVIDER = 'typescript-eslint';

export interface LinterPortOptions {
  /** Its built-in shapes must hold `eslintWorkerShape`. */
  readonly runner: CommandRunner;
  /** `providers.disabled` of the user's configuration. */
  readonly disabled: readonly string[];
  /** Canonical absolute path of the repository. */
  readonly repoDir: string;
}

export function createLinterPort(_options: LinterPortOptions): LintPort {
  return () => Promise.resolve({ ok: false, reason: 'linter_config_error' });
}
