/**
 * The verdict: what the Guide answers when it is told something happened (ADR 31 decisions 1, 3 and 10, Proposed).
 *
 * This is an interface other projects read (GUIDE-16). Its published copy is schemas/gsd-atlas-verdict.schema.json,
 * generated from the schemas here by `npm run schema:build`. It carries its own id and version, so a reader never has to
 * pin a package.
 *
 * Changes are additive: a field or a degraded code may be added, but not renamed or removed. So the objects are open
 * (`z.object`, not `z.strictObject`) and `degraded` and the reason of an unchecked rule are published as strings, not as
 * closed sets: a reader holding an older copy of the schema still accepts a newer verdict. For the same reason every field
 * added after the first publication is optional.
 *
 * A verdict holds every new break of a change: the first in `rule`, `approved_way` and `facts`, the others in
 * `more_breaks`. A reader that knows only the first three sees one true break of several.
 *
 * Constraints use built-in Zod checks only, because refinement callbacks do not reach the generated JSON Schema.
 */
import { z } from 'zod';

import type { DegradedCode } from '../facts/index.ts';

export const VERDICT_SCHEMA_ID = 'https://open-gsd.dev/gsd-atlas/verdict.schema.json';
export const VERDICT_SCHEMA_VERSION = 1;

const text = z.string().min(1);
const count = z.int().nonnegative();

/**
 * A date as `YYYY-MM-DD`. Published as a pattern rather than a `format`: a strict validator refuses to compile a schema
 * with a format it does not know.
 */
const day = z.string().regex(z.regexes.date);

/** Why a rule could not be decided for a change. A rule that could not be checked is never a break. */
export const UNCHECKED_REASONS = [
  'sdk_facts_missing',
  'typescript_facts_missing',
  'engines_range_missing',
  'catalog_unavailable',
  'language_not_supported',
  'parse_failed',
  'file_too_large',
  'full_lane_only',
  'linter_disabled',
  'linter_not_installed',
  'linter_config_error',
  'linter_config_not_committed',
  'linter_timeout',
  'linter_parse_error',
  'shared_rules_unreadable',
  'user_config_ignored',
  'rule_unreadable',
  'look_unfinished',
] as const;
export type UncheckedReason = (typeof UNCHECKED_REASONS)[number];

/** Where the environment profile stands. While `advising_only` is true, nothing is enforced. */
export const profileStatusSchema = z.object({
  status: z.enum(['unconfirmed', 'confirmed', 'changed']),
  advising_only: z.boolean(),
});

/**
 * The rule a change breaks, and where that rule is written. A field nobody knows, such as the verifier of a draft, is left
 * out; it is never an empty text.
 */
export const ruleRefSchema = z.object({
  id: text,
  title: text,
  source: text,
  status: z.enum(['draft', 'stable', 'deprecated', 'superseded']).optional(),
  /** What the block rests on: a fact read from the SDK, a model's reading of prose, or a person's own rule. */
  enforced_as: z.enum(['exact_fact', 'prose_interpreted', 'authored']).optional(),
  /** The platforms and environments the rule applies to. */
  applies_to: z.array(text).optional(),
  verified_by: text.optional(),
  /** The shared bundle the rule came from. */
  bundle: text.optional(),
});

/** What to do instead. */
export const approvedWaySchema = z.object({ text, example: z.string().optional() });

/** One fact behind a block, with the place a person can check it. */
export const citedFactSchema = z.object({
  statement: text,
  citation: z.object({
    source: text,
    read_at_version: z.string().optional(),
    verified_by: z.string().optional(),
    /** The day the source was read. */
    read_at: day.optional(),
    url: text.optional(),
  }),
});

/** A `DegradedCode` to TypeScript, any string in the published file: a reader treats an unknown code as "reason unknown". */
const degradedCode = text as unknown as z.ZodType<DegradedCode, DegradedCode>;

/** The reason is an `UncheckedReason` to TypeScript and any string in the published file, like a degraded code. */
const uncheckedSchema = z.object({
  rule_id: text,
  reason: text as unknown as z.ZodType<UncheckedReason, UncheckedReason>,
});

/** A block cannot be built without its rule, the approved way and at least one cited fact (ADR 31 decision 3). */
const breakFields = {
  rule: ruleRefSchema,
  approved_way: approvedWaySchema,
  facts: z.array(citedFactSchema).min(1),
  /** The file that breaks the rule, and the key of what breaks it there. */
  path: text.optional(),
  key: text.optional(),
};

/** One break of a rule, in the same shape as the first break of a block. */
export const verdictBreakSchema = z.object(breakFields);

/** What a verdict of every kind can say besides its breaks. */
const reportFields = {
  /** Breaks of rules that advise and do not block. */
  advice: z.array(verdictBreakSchema).optional(),
  /** Rules that could not be decided. They are not breaks. */
  unchecked: z.array(uncheckedSchema).optional(),
  /** How many rules were decided. */
  checked: count.optional(),
  /** Changes in the worktree that are not from this session. */
  elsewhere: z.array(z.object({ path: text })).optional(),
};

const proceedSchema = z.object({
  kind: z.literal('proceed'),
  context: z.string().optional(),
  degraded: z.array(degradedCode).optional(),
  ...reportFields,
  profile: profileStatusSchema,
});

const blockFields = {
  ...breakFields,
  more_breaks: z.array(verdictBreakSchema).optional(),
  /** How many further breaks were left out of the message. */
  omitted: count.optional(),
  /** The change is already in the file, so the block asks to take it back. */
  already_written: z.boolean().optional(),
  /** Where a draft exception for this break goes. */
  draft_path: text.optional(),
  ...reportFields,
  profile: profileStatusSchema,
};

/** Why a redirect became an escalation, and what to do about it. */
const escalationSchema = z.object({
  because: z.enum(['repeated', 'another_way', 'still_open_at_stop']),
  instruction: text,
  /** The exact command a person would run to allow the change. */
  allow_command: text.optional(),
  tried: count.optional(),
});

const redirectSchema = z.object({ kind: z.literal('redirect'), ...blockFields });
const escalateSchema = z.object({ kind: z.literal('escalate'), ...blockFields, escalation: escalationSchema.optional() });

export const verdictSchema = z.discriminatedUnion('kind', [proceedSchema, redirectSchema, escalateSchema]);

export type ProfileStatus = z.infer<typeof profileStatusSchema>;
export type RuleRef = z.infer<typeof ruleRefSchema>;
export type ApprovedWay = z.infer<typeof approvedWaySchema>;
export type CitedFact = z.infer<typeof citedFactSchema>;
export type VerdictBreak = z.infer<typeof verdictBreakSchema>;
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
