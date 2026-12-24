/** Not written yet: `git-hook install`. */
import type { Envelope } from '../facts/index.ts';

export const COMMIT_HOOK_ARGS: readonly string[] = [];
export type HookFound = 'pre_commit' | 'hooks_path' | 'husky' | 'lefthook' | 'pre_commit_config';
export interface GitHookData {
  readonly installed: boolean;
  readonly path?: string;
  readonly found?: HookFound;
  readonly line: string;
}
export function hookScript(_paths: { readonly node: string; readonly entry: string }): string {
  return '';
}
export function hookEntryFor(_found: HookFound, _paths: { readonly node: string; readonly entry: string }): string {
  return '';
}
export type GitHookReply = Envelope;
