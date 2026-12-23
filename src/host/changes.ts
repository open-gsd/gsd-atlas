/**
 * The file a described change would leave behind. Not built yet: it applies nothing.
 */
import type { FileChangeInput } from '../guide/index.ts';

export type AppliedChange =
  | { readonly ok: true; readonly path: string; readonly after: string | null; readonly moved_from?: string }
  | { readonly ok: false; readonly reason: 'no_match' | 'ambiguous' | 'not_applicable' };

export function applyChange(_current: string | null, _change: FileChangeInput): AppliedChange {
  return { ok: false, reason: 'not_applicable' };
}
