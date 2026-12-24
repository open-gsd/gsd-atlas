/** Atlas's hook entries in a person's Codex settings (INTG-01, D-32). Not written yet. */
import type { UserFile } from './init-files.ts';
import type { RenderResult } from './init-targets.ts';

export const CODEX_HOOK_EVENTS: readonly { readonly event: string; readonly matcher?: string; readonly word: string; readonly timeout: number }[] = [];

export interface CodexLaunch {
  readonly nodePath: string;
  readonly cliEntry: string;
}

export type CodexHooksFile = { readonly file: string } | { readonly given: string; readonly refused: string };

export type CodexRemoval =
  | { readonly kind: 'ok'; readonly text: string; readonly changed: boolean; readonly onlyAtlas: boolean }
  | { readonly kind: 'refused'; readonly reason: string };

export function codexHooksFile(_where: { readonly env: Readonly<Record<string, string | undefined>>; readonly home: string }): CodexHooksFile {
  return { file: '' };
}

export function renderCodexHooks(_existing: UserFile | null, _launch: CodexLaunch): RenderResult {
  return { kind: 'refused', reason: 'not written yet' };
}

export function removeCodexHooks(_existing: UserFile, _original?: string): CodexRemoval {
  return { kind: 'refused', reason: 'not written yet' };
}
