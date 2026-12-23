/** Agent-host hooks, translated to `tell` and back (ADR 31 decision 8, Proposed). Only Claude Code is built. */
export { CLAUDE_CODE_SURFACE, createClaudeCodeHookHandler, toPreToolUseResponse, toTellEvent } from './claude-code.ts';
export type { ClaudeCodeHookHandler } from './claude-code.ts';
export { claudeHookOutputSchema } from './claude-code-output.ts';
export type { ClaudeHookOutput } from './claude-code-output.ts';
