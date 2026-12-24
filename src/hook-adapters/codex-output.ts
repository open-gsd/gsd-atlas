/**
 * A model of the part of Codex's hook output JSON that Atlas writes. The tests check every output against it. It is
 * strict, as Codex refuses a field it does not know: the one permission decision it accepts from Atlas is a deny before a
 * tool, and the one top-level `decision` a block at Stop.
 */
import { z } from 'zod';

const nonEmpty = z.string().min(1);

export const codexHookOutputSchema = z.union([
  z.strictObject({
    hookSpecificOutput: z.discriminatedUnion('hookEventName', [
      z.strictObject({
        hookEventName: z.literal('PreToolUse'),
        additionalContext: nonEmpty.optional(),
        permissionDecision: z.literal('deny').optional(),
        permissionDecisionReason: nonEmpty.optional(),
      }),
      z.strictObject({ hookEventName: z.literal('PostToolUse'), additionalContext: nonEmpty }),
      z.strictObject({ hookEventName: z.literal('SessionStart'), additionalContext: nonEmpty }),
    ]),
  }),
  /** At Stop the reason becomes the next prompt of the session. */
  z.strictObject({ decision: z.literal('block'), reason: nonEmpty }),
  /** Shown to the person. It is all that Codex takes before a compaction. */
  z.strictObject({ systemMessage: nonEmpty }),
]);

export type CodexHookOutput = z.infer<typeof codexHookOutputSchema>;
