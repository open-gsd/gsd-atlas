/**
 * A model of the part of Claude Code's documented hook output JSON that Atlas writes (hooks reference). The tests check
 * every body against it. It is strict: a field outside it is refused. Atlas only ever refuses: the one permission
 * decision it accepts from Atlas is a deny before a tool, and the one top-level `decision` a block at Stop.
 */
import { z } from 'zod';

/** After a tool has run nothing can be refused, so context is all there is to give. */
const afterTool = <Name extends 'PostToolUse' | 'PostToolUseFailure'>(name: Name) =>
  z.strictObject({ hookEventName: z.literal(name), additionalContext: z.string() });

export const claudeHookOutputSchema = z.strictObject({
  hookSpecificOutput: z.discriminatedUnion('hookEventName', [
    z.strictObject({
      hookEventName: z.literal('PreToolUse'),
      additionalContext: z.string().optional(),
      permissionDecision: z.literal('deny').optional(),
      permissionDecisionReason: z.string().optional(),
    }),
    afterTool('PostToolUse'),
    afterTool('PostToolUseFailure'),
    z.strictObject({ hookEventName: z.literal('SessionStart'), additionalContext: z.string() }),
  ]),
});

/** Stop takes no `hookSpecificOutput`: it keeps the session going with a reason, or shows the person a message. */
export const claudeStopOutputSchema = z.union([
  z.strictObject({ decision: z.literal('block'), reason: z.string() }),
  z.strictObject({ systemMessage: z.string() }),
]);

export type ClaudeHookOutput = z.infer<typeof claudeHookOutputSchema>;
export type ClaudeStopOutput = z.infer<typeof claudeStopOutputSchema>;
