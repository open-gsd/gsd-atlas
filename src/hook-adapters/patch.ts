/**
 * The reader of a Codex `apply_patch` text. Not built yet: it reads nothing.
 */
import type { FileChangeInput } from '../host-client/index.ts';

export const PATCH_MAX_BYTES = 1_048_576;

export type ParsedPatch = { readonly ok: true; readonly changes: readonly FileChangeInput[] } | { readonly ok: false };

export function parsePatch(_text: string): ParsedPatch {
  return { ok: false };
}
