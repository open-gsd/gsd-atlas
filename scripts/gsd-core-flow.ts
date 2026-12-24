/**
 * The whole flow on a fresh clone of the public gsd-core (D-41, plan 05-44), run by hand. Nothing is built yet.
 */
export const DEFAULT_REPO = 'https://github.com/open-gsd/gsd-core';

export const STEPS = [
  'clone',
  'confirm-profile',
  'facts',
  'pick',
  'experimental-api',
  'api-availability',
  'deprecated-api',
  'codex-patch',
  'shell-write',
  'stop',
  'commit',
  'check-base',
  'judge-clone',
  'unrelated-edit',
  'existing-code',
] as const;

export interface FlowResult {
  readonly exitCode: number;
  /** The one folder everything was made below, or null when nothing was made. It is gone unless `--keep` was given. */
  readonly folder: string | null;
}

export interface FlowIo {
  out(line: string): void;
  err(line: string): void;
}

export function cloneAddress(address: string): string {
  return address;
}

export async function runFlow(argv: readonly string[], io: FlowIo, options: { readonly facts: 'download' | 'synthetic' }): Promise<FlowResult> {
  io.err(`not built: ${String(argv.length)} ${options.facts}`);
  return { exitCode: 1, folder: null };
}
