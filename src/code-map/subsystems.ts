/** The subsystems that a change reaches (D-14). */
import type { AffectedFile, Subsystem } from './types.ts';

export function subsystemsOf(files: readonly AffectedFile[], packages: ReadonlySet<string>): Subsystem[] {
  void files;
  void packages;
  return [];
}
