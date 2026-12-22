/**
 * The verdict: what the Guide answers when it is told something happened (ADR 31 decisions 1, 3 and 10, Proposed).
 *
 * This is an interface other projects read (GUIDE-16). Its published copy is schemas/gsd-atlas-verdict.schema.json,
 * generated from the schemas here by `npm run schema:build`. It carries its own id and version, so a reader never has to
 * pin a package.
 *
 * Changes are additive: a field or a degraded code may be added, but not renamed or removed. So the objects are open
 * (`z.object`, not `z.strictObject`) and `degraded` is published as a list of strings, not as the closed set: a reader
 * holding an older copy of the schema still accepts a newer verdict.
 *
 * Constraints use built-in Zod checks only, because refinement callbacks do not reach the generated JSON Schema.
 */
import { z } from 'zod';

import type { DegradedCode } from '../facts/index.ts';

export const VERDICT_SCHEMA_ID = 'https://open-gsd.dev/gsd-atlas/verdict.schema.json';
export const VERDICT_SCHEMA_VERSION = 1;

const text = z.string().min(1);

/** Where the environment profile stands. While `advising_only` is true, nothing is enforced. */
export const profileStatusSchema = z.object({
  status: z.enum(['unconfirmed', 'confirmed', 'changed']),
  advising_only: z.boolean(),
});

/** The rule a change breaks, and where that rule is written. */
export const ruleRefSchema = z.object({ id: text, title: text, source: text });

/** What to do instead. */
export const approvedWaySchema = z.object({ text, example: z.string().optional() });

/** One fact behind a block, with the place a person can check it. */
export const citedFactSchema = z.object({
  statement: text,
  citation: z.object({
    source: text,
    read_at_version: z.string().optional(),
    verified_by: z.string().optional(),
  }),
});

/** A `DegradedCode` to TypeScript, any string in the published file: a reader treats an unknown code as "reason unknown". */
const degradedCode = text as unknown as z.ZodType<DegradedCode, DegradedCode>;

const proceedSchema = z.object({
  kind: z.literal('proceed'),
  context: z.string().optional(),
  degraded: z.array(degradedCode).optional(),
  profile: profileStatusSchema,
});

/** A block cannot be built without its rule, the approved way and at least one cited fact (ADR 31 decision 3). */
const blockFields = {
  rule: ruleRefSchema,
  approved_way: approvedWaySchema,
  facts: z.array(citedFactSchema).min(1),
  profile: profileStatusSchema,
};

const redirectSchema = z.object({ kind: z.literal('redirect'), ...blockFields });
const escalateSchema = z.object({ kind: z.literal('escalate'), ...blockFields });

export const verdictSchema = z.discriminatedUnion('kind', [proceedSchema, redirectSchema, escalateSchema]);

export type ProfileStatus = z.infer<typeof profileStatusSchema>;
export type RuleRef = z.infer<typeof ruleRefSchema>;
export type ApprovedWay = z.infer<typeof approvedWaySchema>;
export type CitedFact = z.infer<typeof citedFactSchema>;
export type Verdict = z.infer<typeof verdictSchema>;

/**
 * The published JSON Schema (draft 2020-12). `io: 'input'` leaves objects open to additive fields.
 * `scripts/schema-build.ts` serialises this object; never hand-edit the generated file.
 */
export function verdictJsonSchema(): Record<string, unknown> {
  const { $schema, ...rest } = z.toJSONSchema(verdictSchema, { target: 'draft-2020-12', io: 'input' });
  return {
    $schema,
    $id: VERDICT_SCHEMA_ID,
    title: 'Guide verdict',
    $comment: `schema version ${String(VERDICT_SCHEMA_VERSION)}`,
    ...rest,
  };
}
