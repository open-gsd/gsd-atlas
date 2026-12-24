/** The Codex adapter. Not built yet: every payload is left unread. */
import type { TellEvent } from '../host-client/index.ts';
import type { SessionOutputInput } from './claude-code.ts';

export const CODEX_SURFACE = 'codex';
export const CODEX_BLOCK_MAX_CHARS = 7000;

export type CodexEventName = 'PreToolUse' | 'PostToolUse' | 'Stop' | 'SessionStart' | 'PreCompact';

export function toCodexEvent(_name: CodexEventName, _payload: unknown): TellEvent | undefined {
  return undefined;
}

export function codexOutput(_name: CodexEventName, _input: SessionOutputInput, _action?: TellEvent['action']): string {
  return '';
}
