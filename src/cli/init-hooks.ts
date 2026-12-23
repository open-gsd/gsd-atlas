/** Atlas's hook entries in Claude Code's user settings. Not built yet. */
import type { UserFile } from './init-files.ts';
import type { RenderResult } from './init-targets.ts';

export const ATLAS_HOOK_EVENTS: readonly { readonly event: string }[] = [];

export type TokenDelivery = 'literal' | 'env';

export function renderClaudeHooks(existing: UserFile | null, _options: unknown): RenderResult {
  return { kind: 'ok', text: existing?.text ?? '{}\n', changed: false };
}
