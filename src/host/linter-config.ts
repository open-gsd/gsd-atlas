/** Whether the ESLint config files are those of the last commit (D-51; plan 05-31). Not built yet. */
import type { LintPort } from '../rulebook/index.ts';
import type { SourceTree } from '../source-tree/index.ts';

export const ESLINT_CONFIG_FILES: readonly string[] = [];

export interface ConfigQuery {
  readonly sourceTree: SourceTree;
  readonly repoDir: string;
  readonly files: readonly string[];
}

export function eslintConfigState(_query: ConfigQuery): Promise<'none' | 'committed' | 'differs'> {
  return Promise.resolve('committed');
}

export function guardLinterPort(
  port: LintPort,
  _door: { readonly askedThrough: 'ask' | 'command'; readonly sourceTree: SourceTree; readonly repoDir: string },
): LintPort {
  return port;
}
