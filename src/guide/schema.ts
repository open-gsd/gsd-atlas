/**
 * The Guide's two inputs, defined once: a question (`ask`) and an event (`tell`) (ADR 31 decisions 1, 2, 11 and 13,
 * Proposed). The MCP tool names and CLI subcommands are generated from these lists, and the published copy is
 * schemas/gsd-atlas-guide.schema.json, written by `npm run schema:build`.
 *
 * Both inputs come from agent hosts and are untrusted, so the objects are strict: an unknown key is refused.
 * Constraints use built-in Zod checks only, because refinement callbacks do not reach the generated JSON Schema.
 */
import { z } from 'zod';

import { PENDING_LIMITS } from '../facts/index.ts';

export const INTENTS = ['how', 'impact', 'history', 'check', 'plan', 'review'] as const;
export type Intent = (typeof INTENTS)[number];

/** One MCP tool per intent; the prefix lets a tool search for "atlas" find them. */
export const INTENT_TOOL_NAMES = INTENTS.map((intent) => `atlas_${intent}` as const);
export const TELL_TOOL_NAME = 'atlas_tell';

/**
 * The intents a back-end answers; every other one answers `not_built`. The session context is written from this list, and
 * the Host's back-ends are typed by it, so neither can change without the other.
 */
export const BUILT_INTENTS = ['how', 'impact', 'history', 'check'] as const satisfies readonly Intent[];
export type BuiltIntent = (typeof BUILT_INTENTS)[number];

/** What an agent does before or after which the Guide is told. */
export const ACTIONS = ['edit', 'write', 'search', 'command', 'commit', 'push', 'pull_request'] as const;
export type Action = (typeof ACTIONS)[number];

export const EVENT_KINDS = [
  'session_start',
  'session_end',
  'before_compaction',
  'stop',
  'before_action',
  'after_action',
  'grilling_answer',
  'decision',
  'external_event',
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export const GUIDE_SCHEMA_ID = 'https://open-gsd.dev/gsd-atlas/guide.schema.json';
export const GUIDE_SCHEMA_VERSION = 1;

const text = z.string().min(1);

/** A commit name or a session id is far shorter. */
const SINCE_MAX_CHARS = 512;
/** An id of a concept has at most 512 characters, and `shared/` comes before it. */
const RULE_MAX_CHARS = 520;

/**
 * A file that a question brings along before it is written: its content, or null for a file that is taken away. The
 * content is bounded here in characters, which are never more than its bytes; the bytes of all files are counted where
 * the content is read.
 */
const pendingFileSchema = z.strictObject({ path: text, content: z.string().max(PENDING_LIMITS.bytes).nullable() });

/** Who is calling, from where (ADR 31 decision 1). */
const sessionSchema = z.strictObject({
  surface: text,
  session_id: text,
  agent_id: text.optional(),
  caller: z.enum(['agent', 'person']),
  worktree: text,
});

export const askRequestSchema = z.strictObject({
  intent: z.enum(INTENTS),
  question: z.string().optional(),
  paths: z.array(text).optional(),
  symbols: z.array(text).optional(),
  budget_tokens: z.int().positive().optional(),
  cursor: text.optional(),
  worktree: text.optional(),
  /** Names the session that gets the "consulted" mark (ADR 31 decision 2). */
  session: sessionSchema.optional(),
  /** The commit a `check` compares with. Caller text: whoever reads it must not let git take it for an option. */
  base: text.optional(),
  /** A `check` also lists the breaks that are older than the change. */
  include_older: z.boolean().optional(),
  /** Only `impact` reads it (plan 06-34). The content is untrusted text: nothing writes it down. */
  pending: z
    .array(pendingFileSchema)
    .max(PENDING_LIMITS.files)
    .optional()
    .describe(
      'Only `atlas_impact` reads this: files before you write them. For each one, give its `path` and its new `content`. Give `null` as the `content` of a file that you will remove. Atlas uses the content for this question only and does not keep it.',
    ),
  /** Only `history` reads it (plan 06-39). Caller text: whoever reads it must not let git take it for an option. */
  since: text
    .max(SINCE_MAX_CHARS)
    .optional()
    .describe(
      'Only `atlas_history` reads this: the start to compare with. Give a commit, or `session`, or `session:` and the id of a session. `session` alone is the start of your session, and it needs the `session` argument. The answer gives the changed files, definitions and new commits, also for changes that are not committed. With `paths`, you get only their files and definitions, but `paths` does not narrow the commits. Do not give `symbols` or `cursor` with `since`.',
    ),
  /** Only `history` reads it (plan 06-40). Caller text: whoever reads it must not make a path of it. */
  rule: text
    .max(RULE_MAX_CHARS)
    .optional()
    .describe(
      'Only `atlas_history` reads this: a rule, to get the commits that changed it. Give its id as a verdict gives it, such as `repo/` and the name, or `environment-profile`. The answer names the keys that changed. It does not give their values. Do not give `paths`, `symbols` or `since` with it.',
    ),
});

/** One replacement of text that is in the file. An empty `new_text` deletes it. */
const textEditSchema = z.strictObject({ old_text: text, new_text: z.string(), replace_all: z.boolean().optional() });

/** One part of a patch, as lines. `before` is empty where lines are only added. */
const hunkSchema = z.strictObject({
  /** A line that says where the part is, when the lines themselves occur more than once. */
  context: z.string().optional(),
  before: z.array(z.string()),
  after: z.array(z.string()),
  /** The part sits at the end of the file. */
  at_end: z.boolean().optional(),
});

/**
 * What one action does to one file, so the host can judge the whole file instead of a fragment. A `move` names `to`, and
 * only an `edit` or a `move` carries `edits` or `hunks`. The host checks that: a refinement would not reach the published
 * schema.
 */
export const fileChangeSchema = z.strictObject({
  path: text,
  operation: z.enum(['write', 'edit', 'delete', 'move']),
  to: text.optional(),
  content: z.string().optional(),
  edits: z.array(textEditSchema).optional(),
  hunks: z.array(hunkSchema).optional(),
});

const eventFields = {
  /** Events are idempotent by id (ADR 31 decision 13). */
  id: text,
  paths: z.array(text).optional(),
  proposed_content: z.string().optional(),
  changes: z.array(fileChangeSchema).optional(),
  session: sessionSchema,
  payload: z.record(z.string(), z.unknown()).optional(),
};

const kind = z.enum(EVENT_KINDS);
const actionKinds = ['before_action', 'after_action'] as const;

/** Before and after an action, the action is required; for every other kind it is optional. */
export const tellEventSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...eventFields, kind: kind.extract(actionKinds), action: z.enum(ACTIONS) }),
  z.strictObject({ ...eventFields, kind: kind.exclude(actionKinds), action: z.enum(ACTIONS).optional() }),
]);

/**
 * An event as `atlas_tell` publishes its arguments: one plain object, because model providers refuse a tool whose input
 * schema is a union at the top. It cannot say when an action is required, so its description does, and `tellEventSchema`
 * is what an event is checked with.
 */
export const tellToolInputSchema = z.strictObject({
  ...eventFields,
  kind,
  action: z.enum(ACTIONS).optional().describe('The operation that the agent does. It is necessary when `kind` is `before_action` or `after_action`.'),
});

export type Session = z.infer<typeof sessionSchema>;
export type AskRequest = z.infer<typeof askRequestSchema>;
export type FileChangeInput = z.infer<typeof fileChangeSchema>;
export type TellEvent = z.infer<typeof tellEventSchema>;

/**
 * The published JSON Schema (draft 2020-12): a document is a question or an event, each also reachable under `$defs`.
 * `scripts/schema-build.ts` serialises this object; never hand-edit the generated file.
 */
export function guideJsonSchema(): Record<string, unknown> {
  const definition = (schema: z.ZodType): Record<string, unknown> => {
    const generated: Record<string, unknown> = z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'input' });
    delete generated.$schema;
    return generated;
  };
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: GUIDE_SCHEMA_ID,
    title: 'Guide questions and events',
    $comment: `schema version ${String(GUIDE_SCHEMA_VERSION)}`,
    $defs: { ask_request: definition(askRequestSchema), tell_event: definition(tellEventSchema) },
    anyOf: [{ $ref: '#/$defs/ask_request' }, { $ref: '#/$defs/tell_event' }],
  };
}
