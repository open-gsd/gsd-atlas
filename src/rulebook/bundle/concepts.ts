/**
 * Rules, exceptions and lowered rules as OKF concepts (ADR 23 and ADR 32, both Proposed; D-15, D-20, D-23). The text
 * comes from a repository or a shared folder, so a file that cannot be read is an answer that names the problem and the
 * key, never a throw and never the file's text. Nothing here reads or writes a file.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { isCurrentHumanVerification, parseConcept, timeOf } from '../okf/frontmatter.ts';
import { canonical } from '../profile/concept.ts';
import { canBeUsed } from '../uses/key.ts';

/** The `type` of each concept Atlas keeps in a bundle. */
export const CONCEPT_TYPES = {
  rule: 'Governed Rule',
  exception: 'Rule Exception',
  lowering: 'Rule Lowering',
  checklist: 'Checklist',
} as const;

/** The largest concept that is read, in UTF-8 bytes. */
export const CONCEPT_MAX_BYTES = 262_144;

export type ConceptProblem =
  | 'no_frontmatter'
  | 'invalid_yaml'
  | 'not_a_mapping'
  | 'wrong_type'
  | 'unknown_check'
  | 'missing_field'
  | 'invalid_value'
  | 'too_large';

export interface ConceptRefusal {
  readonly ok: false;
  readonly problem: ConceptProblem;
  /** A key Atlas owns. Never text from the file. */
  readonly field?: string;
}

export type ConceptResult<T> = { readonly ok: true; readonly value: T } | ConceptRefusal;

const STATUSES = ['draft', 'stable', 'deprecated'] as const;
export type ConceptStatus = (typeof STATUSES)[number];

export interface ConceptBase {
  readonly id: string;
  /** `stable` when the file has no `status` (OKF v0.3). It does not say that anyone approved the concept. */
  readonly status: ConceptStatus;
  readonly frontmatter: Readonly<Record<string, unknown>>;
  /** As written, line endings included. */
  readonly body: string;
  /** `x-atlas-*` keys that have no effect on this type, such as a claim to a derivation class. */
  readonly ignored_keys: readonly string[];
}

export type RuleCheck =
  | { readonly kind: 'banned_import'; readonly specifier: string; readonly folders: readonly string[] | null }
  | { readonly kind: 'banned_symbol'; readonly symbol: string }
  | {
      readonly kind: 'required_lint_rule';
      readonly linter_rule: string;
      readonly options: readonly unknown[] | null;
      readonly folders: readonly string[] | null;
    };

export interface ApprovedWay {
  readonly text: string;
  readonly example?: string | undefined;
}

export interface RuleConcept extends ConceptBase {
  readonly title: string;
  readonly sources: readonly (string | Readonly<Record<string, unknown>>)[];
  /** Null is a rule that is served as guidance. */
  readonly check: RuleCheck | null;
  /** Null is a rule that can only advise (ADR 32 decision 4). */
  readonly approved_way: ApprovedWay | null;
  /** Empty when the rule names none. */
  readonly platforms: readonly string[];
}

export interface ExceptionConcept extends ConceptBase {
  readonly rule: string;
  readonly api: string;
  /** A repo-relative folder or file. Null is the whole repository. */
  readonly in: string | null;
  /** The last day the exception holds, `YYYY-MM-DD` in UTC. */
  readonly until: string | null;
  /** The first instant after `until`, in milliseconds since the epoch. */
  readonly expires_at: number | null;
  readonly fact_sha256: string | null;
  readonly reason: string;
}

export interface LoweringConcept extends ConceptBase {
  readonly rule: string;
  readonly reason: string;
}

const refuse = (problem: ConceptProblem, field?: string): ConceptRefusal =>
  field === undefined ? { ok: false, problem } : { ok: false, problem, field };

const SLASHED_ID = /^[a-z0-9.-]+(?:\/[a-z0-9.-]+)*$/;
/** Whether `id` can be the id of a concept: names with `/`, none of which leads anywhere. */
export const isId = (id: string): boolean => id.length <= 512 && SLASHED_ID.test(id) && id.split('/').every((part) => part !== '.' && part !== '..');

/**
 * A symbol key: `<module>` or `<module>#<Member.path>`, where `<module>` is `node:<name>`, `global`, `lib` or a specifier.
 * The key of an instance member or an event holds a second `#`.
 */
const SYMBOL_KEY = /^(?!node:(?:#|$))#?[^\s#()'"`\\\p{Cc}]+(?:#[^\s#.()'"`\\\p{Cc}]+(?:\.[^\s#.()'"`\\\p{Cc}]+)*){0,2}$/u;
/** An import specifier. A trailing `/*` stands for every path below it, and `*` means nothing anywhere else. */
const SPECIFIER = /^#?[^\s#*\\\p{Cc}]+(?:\/\*)?$/u;
const LINTER_RULE = /^(?:@[\w.-]+\/)?[\w.-]+(?:\/[\w.-]+)*$/;

const text = z.string().refine((value) => value.trim() !== '');
const ruleId = z.string().refine(isId);
const symbolKey = z.string().max(512).regex(SYMBOL_KEY);

/** A repo-relative path with `/`. One trailing slash is dropped. */
const repoPath = z
  .string()
  .max(1024)
  .transform((value) => (value.endsWith('/') ? value.slice(0, -1) : value))
  .refine((value) => !/^[A-Za-z]:|\\/.test(value) && value.split('/').every((part) => part !== '' && part !== '.' && part !== '..'));

const DAY_MS = 86_400_000;
const startOfDay = (date: string): number => Date.parse(`${date}T00:00:00Z`);
const calendarDate = z.string().refine((date) => {
  const start = /^\d{4}-\d{2}-\d{2}$/.test(date) ? startOfDay(date) : Number.NaN;
  // A day past the end of its month parses as a day of the next one.
  return !Number.isNaN(start) && new Date(start).toISOString().startsWith(date);
});

const CHECKS = {
  banned_import: z.strictObject({
    kind: z.literal('banned_import'),
    specifier: z.string().max(512).regex(SPECIFIER),
    folders: z.array(repoPath).min(1).optional(),
  }),
  // A symbol no use is read as would be listed as checked and never match, so the rule is refused.
  banned_symbol: z.strictObject({ kind: z.literal('banned_symbol'), symbol: symbolKey.refine(canBeUsed) }),
  required_lint_rule: z.strictObject({
    kind: z.literal('required_lint_rule'),
    linter_rule: z.string().max(200).regex(LINTER_RULE),
    options: z.array(z.unknown()).optional(),
    folders: z.array(repoPath).min(1).optional(),
  }),
};

const RULE = z.looseObject({
  title: text,
  sources: z.array(z.union([z.string(), z.record(z.string(), z.unknown())])).optional(),
  'x-atlas-platforms': z.array(z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/)).min(1).optional(),
});
const APPROVED_WAY = z.strictObject({ text, example: text.optional() });
const EXCEPTION = z.strictObject({
  rule: ruleId,
  api: symbolKey,
  in: repoPath.optional(),
  until: calendarDate.optional(),
  'fact-sha256': z.string().regex(/^[0-9a-f]{64}$/).optional(),
});
const LOWERING = z.strictObject({ rule: ruleId });

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * `value` as `schema` reads it. A refusal names the key of `schema` that failed, or `container` when the failure is not
 * one key's: a value that is not a mapping, or a key the shape does not have.
 */
function shaped<S extends z.ZodObject>(schema: S, value: unknown, container: string): ConceptResult<z.output<S>> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return { ok: true, value: parsed.data };
  const key = parsed.error.issues[0]?.path[0];
  if (typeof key !== 'string' || !isRecord(value)) return refuse('invalid_value', container);
  const given = value[key];
  const empty = given === undefined || given === null || (typeof given === 'string' && given.trim() === '');
  const required = !(schema.shape as Readonly<Record<string, z.ZodType>>)[key]?.safeParse(undefined).success;
  return refuse(empty && required ? 'missing_field' : 'invalid_value', key);
}

/**
 * Whether the value is what JSON can hold, and does not hold itself. YAML tags and aliases can give sets, dates, bytes
 * and cycles: those have no canonical text, so a change to one would not show in the content hash.
 */
function isPlainData(value: unknown, above: Set<object> = new Set()): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object' || above.has(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) return false;
  above.add(value);
  const plain = Object.values(value).every((item) => isPlainData(item, above));
  above.delete(value);
  return plain;
}

/** What every concept has. `own` names the `x-atlas-*` keys that mean something on this type. */
function open(id: string, source: string, type: string, own: readonly string[]): ConceptResult<ConceptBase> {
  if (Buffer.byteLength(source, 'utf8') > CONCEPT_MAX_BYTES) return refuse('too_large');
  const concept = parseConcept(source);
  if ('error' in concept) return refuse(concept.error);
  const { frontmatter, body } = concept;
  try {
    if (!isPlainData(frontmatter)) return refuse('invalid_yaml');
  } catch {
    // Nested deeper than the stack.
    return refuse('invalid_yaml');
  }
  if (frontmatter['type'] !== type) return refuse('wrong_type');
  if (!isId(id)) return refuse('invalid_value', 'id');
  const given = frontmatter['status'] === undefined ? 'stable' : frontmatter['status'];
  const status = STATUSES.find((name) => name === given);
  if (status === undefined) return refuse('invalid_value', 'status');
  const ignored_keys = Object.keys(frontmatter).filter(
    (key) => key.startsWith('x-atlas-') && !key.startsWith('x-atlas-lifecycle') && key !== 'x-atlas-approval' && !own.includes(key),
  );
  return { ok: true, value: { id, status, frontmatter, body, ignored_keys } };
}

function checkOf(value: unknown): ConceptResult<RuleCheck | null> {
  if (value === undefined) return { ok: true, value: null };
  if (!isRecord(value)) return refuse('invalid_value', 'x-atlas-check');
  const kind = value['kind'];
  if (kind === undefined) return refuse('missing_field', 'kind');
  if (typeof kind !== 'string' || !Object.hasOwn(CHECKS, kind)) return refuse('unknown_check', 'kind');
  const read = shaped(CHECKS[kind as keyof typeof CHECKS], value, 'x-atlas-check');
  if (!read.ok) return read;
  const check = read.value;
  switch (check.kind) {
    case 'banned_import':
      return { ok: true, value: { kind: check.kind, specifier: check.specifier, folders: check.folders ?? null } };
    case 'banned_symbol':
      return { ok: true, value: check };
    case 'required_lint_rule':
      return {
        ok: true,
        value: { kind: check.kind, linter_rule: check.linter_rule, options: check.options ?? null, folders: check.folders ?? null },
      };
  }
}

export function readRuleConcept(id: string, source: string): ConceptResult<RuleConcept> {
  const opened = open(id, source, CONCEPT_TYPES.rule, ['x-atlas-check', 'x-atlas-approved-way', 'x-atlas-platforms']);
  if (!opened.ok) return opened;
  const { frontmatter } = opened.value;
  const rule = shaped(RULE, frontmatter, 'title');
  if (!rule.ok) return rule;
  const check = checkOf(frontmatter['x-atlas-check']);
  if (!check.ok) return check;
  const way = frontmatter['x-atlas-approved-way'];
  const approved = way === undefined ? undefined : shaped(APPROVED_WAY, way, 'x-atlas-approved-way');
  if (approved !== undefined && !approved.ok) return approved;
  return {
    ok: true,
    value: {
      ...opened.value,
      title: rule.value.title,
      sources: rule.value.sources ?? [],
      check: check.value,
      approved_way: approved?.value ?? null,
      platforms: rule.value['x-atlas-platforms'] ?? [],
    },
  };
}

/** The reason is the body: why a person allows the use or lowers the rule. */
const reasonOf = (body: string): string => body.replace(/\r\n/g, '\n').trim();

export function readExceptionConcept(id: string, source: string): ConceptResult<ExceptionConcept> {
  const opened = open(id, source, CONCEPT_TYPES.exception, ['x-atlas-exception']);
  if (!opened.ok) return opened;
  const keys = shaped(EXCEPTION, opened.value.frontmatter['x-atlas-exception'] ?? {}, 'x-atlas-exception');
  if (!keys.ok) return keys;
  const reason = reasonOf(opened.value.body);
  if (reason === '') return refuse('missing_field', 'reason');
  const { rule, api, until } = keys.value;
  return {
    ok: true,
    value: {
      ...opened.value,
      rule,
      api,
      in: keys.value.in ?? null,
      until: until ?? null,
      expires_at: until === undefined ? null : startOfDay(until) + DAY_MS,
      fact_sha256: keys.value['fact-sha256'] ?? null,
      reason,
    },
  };
}

export function readLoweringConcept(id: string, source: string): ConceptResult<LoweringConcept> {
  const opened = open(id, source, CONCEPT_TYPES.lowering, ['x-atlas-lowering']);
  if (!opened.ok) return opened;
  const keys = shaped(LOWERING, opened.value.frontmatter['x-atlas-lowering'] ?? {}, 'x-atlas-lowering');
  if (!keys.ok) return keys;
  const reason = reasonOf(opened.value.body);
  if (reason === '') return refuse('missing_field', 'reason');
  return { ok: true, value: { ...opened.value, rule: keys.value.rule, reason } };
}

/** A checklist has no keys of its own yet: it is read far enough to have an id, a status and an approval. */
export function readChecklistConcept(id: string, source: string): ConceptResult<ConceptBase> {
  return open(id, source, CONCEPT_TYPES.checklist, []);
}

/** `by` and `at` are those of the latest current verification by a person. */
export type Approval = { readonly state: 'approved'; readonly by: string; readonly at: string } | { readonly state: 'none' } | { readonly state: 'outdated' };

/** What may be added to an approved concept without changing what was approved: verifications and Atlas's own keys. */
const isNotContent = (key: string): boolean => key === 'verified' || key === 'x-atlas-approval' || key.startsWith('x-atlas-lifecycle');

/**
 * The hash an approval records: every other key, in the canonical form of the profile concept, and the body as written.
 * It shows a change; it is not a signature, and whoever can write the file can compute it (D-26).
 */
export function conceptHash(frontmatter: Readonly<Record<string, unknown>>, body: string): string {
  const content = Object.fromEntries(Object.entries(frontmatter).filter(([key]) => !isNotContent(key)));
  return createHash('sha256').update(canonical([content, body]), 'utf8').digest('hex');
}

/**
 * Whether a person's approval of this content stands. It does for a `stable` concept with a current verification by a
 * person, when the recorded hash is the content's. An approval written by hand records none (D-25). A recorded hash
 * that differs, or that cannot be read, is `outdated`.
 */
export function approvalOf(concept: Pick<ConceptBase, 'frontmatter' | 'body'>): Approval {
  const { frontmatter } = concept;
  let hash: string;
  try {
    hash = conceptHash(frontmatter, concept.body);
  } catch {
    // Aliases can make a structure that holds itself, which cannot be hashed.
    return { state: 'none' };
  }
  const recorded = frontmatter['x-atlas-approval'];
  if (recorded !== undefined && (!isRecord(recorded) || recorded['content-sha256'] !== hash)) return { state: 'outdated' };
  const status = frontmatter['status'];
  if ((status !== undefined && status !== 'stable') || !isCurrentHumanVerification(frontmatter)) return { state: 'none' };
  const verified = frontmatter['verified'];
  const current = (Array.isArray(verified) ? verified : [verified]).filter(
    (entry): entry is { readonly by: string; readonly at: string } =>
      isRecord(entry) && isCurrentHumanVerification({ generated: frontmatter['generated'], verified: entry }),
  );
  const [latest] = current.sort((a, b) => timeOf(b.at) - timeOf(a.at));
  return latest === undefined ? { state: 'none' } : { state: 'approved', by: latest.by, at: latest.at };
}
