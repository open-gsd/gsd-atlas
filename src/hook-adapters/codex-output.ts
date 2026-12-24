/** A model of the part of Codex's hook output JSON that Atlas writes. Not built yet. */
import { z } from 'zod';

export const codexHookOutputSchema = z.strictObject({});

export type CodexHookOutput = z.infer<typeof codexHookOutputSchema>;
