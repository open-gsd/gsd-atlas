/** Agent-host hooks, translated to `tell` and back (ADR 31 decision 8, Proposed): Claude Code and Codex. */
export { CLAUDE_CODE_SURFACE, createClaudeCodeHookHandler, preCompactOutput, sessionStartOutput, toPreToolUseResponse, toTellEvent } from './claude-code.ts';
export type { ClaudeCodeEventName, ClaudeCodeHookHandler } from './claude-code.ts';
export type { SessionOutputInput } from './common.ts';
export { claudeHookOutputSchema, claudeStopOutputSchema } from './claude-code-output.ts';
export type { ClaudeHookOutput, ClaudeStopOutput } from './claude-code-output.ts';
export { CODEX_BLOCK_MAX_CHARS, CODEX_SURFACE, codexOutput, toCodexEvent } from './codex.ts';
export type { CodexEventName } from './codex.ts';
export { codexHookOutputSchema } from './codex-output.ts';
export type { CodexHookOutput } from './codex-output.ts';
