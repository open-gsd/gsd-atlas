/**
 * The project's linter as the port of the full lane (RULE-08, D-47). A run loads the repository's ESLint configuration,
 * which is code, so this port is for the check of a diff alone: the edit hook's judgement has none (T-05-63).
 */
import type { CommandRunner } from '../command-runner/index.ts';
import { runLinter } from '../rulebook/index.ts';
import type { LintPort } from '../rulebook/index.ts';

/** The id that turns the linter off in `providers.disabled`. */
export const LINTER_PROVIDER = 'typescript-eslint';

export interface LinterPortOptions {
  /** Its built-in shapes must hold `eslintWorkerShape` for the running Node and `resolveLinterWorkerPath()`. */
  readonly runner: CommandRunner;
  /** `providers.disabled` of the user's configuration. */
  readonly disabled: readonly string[];
  /** Canonical absolute path of the repository. */
  readonly repoDir: string;
}

export function createLinterPort({ runner, disabled, repoDir }: LinterPortOptions): LintPort {
  // A linter that is turned off starts no process.
  if (disabled.includes(LINTER_PROVIDER)) return () => Promise.resolve({ ok: false, reason: 'linter_disabled' });
  return ({ rules, files }) => runLinter({ runner, repoDir, rules, files });
}
