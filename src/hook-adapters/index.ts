/** Agent-host hooks, translated to `tell` and back (ADR 31 decision 8, Proposed). Only Claude Code is built. */
export { CLAUDE_CODE_SURFACE, createClaudeCodeHookHandler, preCompactOutput, sessionStartOutput, toPreToolUseResponse, toTellEvent } from './claude-code.ts';
export type { ClaudeCodeEventName, ClaudeCodeHookHandler, SessionOutputInput } from './claude-code.ts';
export { claudeHookOutputSchema, claudeStopOutputSchema } from './claude-code-output.ts';
export type { ClaudeHookOutput, ClaudeStopOutput } from './claude-code-output.ts';
