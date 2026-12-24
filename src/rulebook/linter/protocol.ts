/**
 * What goes to the linter worker on standard input and what comes back (RULE-08). One request, one reply.
 *
 * The reply comes from a process that ran the repository's own code, so the host checks it against this schema before it
 * reads anything (T-05-20). The reply has no field for text: only rule ids, paths and line numbers leave the worker.
 */
import { z } from 'zod';

/** The file types the linter is asked about. */
export const LINTABLE_FILE = /\.(?:js|mjs|cjs|jsx|ts|tsx|mts|cts)$/;

const ruleSchema = z.object({
  /** The linter's own rule id. */
  id: z.string().min(1),
  /** The rule's options, used only where the repository's configuration does not turn the rule on. */
  options: z.array(z.unknown()).optional(),
});

const fileSchema = z.object({
  /** Relative to the repository directory, with `/`. */
  path: z.string().min(1),
  content: z.string(),
});

export const linterRequestSchema = z.object({
  repoDir: z.string().min(1),
  rules: z.array(ruleSchema),
  files: z.array(fileSchema),
});

const fileResultSchema = z.object({
  path: z.string(),
  findings: z.array(z.object({ rule: z.string(), line: z.number().int().nonnegative() })),
  parse_error: z.boolean(),
  /** Present when the configuration ignores the file, so no rule was run on it. */
  ignored: z.literal(true).optional(),
});

export const linterReplySchema = z.discriminatedUnion('state', [
  /** One entry for each file of the request, in the order of the request. */
  z.object({ state: z.literal('ok'), files: z.array(fileResultSchema) }),
  z.object({ state: z.literal('not_installed') }),
  z.object({ state: z.literal('config_error') }),
]);

export type LinterRule = z.infer<typeof ruleSchema>;
export type LinterFile = z.infer<typeof fileSchema>;
export type LinterRequest = z.infer<typeof linterRequestSchema>;
export type LinterFileResult = z.infer<typeof fileResultSchema>;
export type LinterReply = z.infer<typeof linterReplySchema>;
