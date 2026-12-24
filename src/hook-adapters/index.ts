/** Agent-host hooks, translated to `tell` and back (ADR 31 decision 8, Proposed). Only Claude Code is built. */
export { CLAUDE_CODE_SURFACE, createClaudeCodeHookHandler, preCompactOutput, sessionStartOutput, toPreToolUseResponse, toTellEvent } from './claude-code.ts';
export type { ClaudeCodeEventName, ClaudeCodeHookHandler, SessionOutputInput } from './claude-code.ts';
export { claudeHookOutputSchema, claudeStopOutputSchema } from './claude-code-output.ts';
export type { ClaudeHookOutput, ClaudeStopOutput } from './claude-code-output.ts';
export { CODEX_BLOCK_MAX_CHARS, CODEX_SURFACE, codexOutput, toCodexEvent } from './codex.ts';
export type { CodexEventName } from './codex.ts';
export { codexHookOutputSchema } from './codex-output.ts';
export type { CodexHookOutput } from './codex-output.ts';
