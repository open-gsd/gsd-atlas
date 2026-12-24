/**
 * A model of the part of Claude Code's documented hook output JSON that Atlas writes (hooks reference). The tests check
 * every body against it. It is strict: a field outside it, a top-level `decision` included, is refused, and the only
 * permission decision it accepts from Atlas is a refusal.
 */
import { z } from 'zod';

export const claudeHookOutputSchema = z.strictObject({
  hookSpecificOutput: z.discriminatedUnion('hookEventName', [
    z.strictObject({
      hookEventName: z.literal('PreToolUse'),
      additionalContext: z.string().optional(),
      permissionDecision: z.literal('deny').optional(),
      permissionDecisionReason: z.string().optional(),
    }),
    z.strictObject({ hookEventName: z.literal('SessionStart'), additionalContext: z.string() }),
  ]),
});

export type ClaudeHookOutput = z.infer<typeof claudeHookOutputSchema>;

/** RED stub (plan 05-30): replaced by the shapes of Stop. */
export const claudeStopOutputSchema = z.never();
