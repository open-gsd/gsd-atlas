import { DEGRADED_CODES, isAnswerId, isSessionId } from '../facts/index.ts';
import type { DegradedCode } from '../facts/index.ts';
import {
  FINDING_OUTCOMES,
  GRILLING_ANSWERS,
  RATING_FEATURES,
  RATING_SCOPES,
  RATING_VALUES,
  RULE_FAMILIES,
  TOOL_NAMES,
  UNCHECKED_CODES,
  VERDICT_KINDS,
  VERDICT_MOMENTS,
} from './types.ts';
import type {
  AnswerEvent,
  FindingEvent,
  FreshnessEvent,
  GrillingEvent,
  IndexHealthEvent,
  MetricsEvent,
  RatingEvent,
  RatingFeature,
  RatingScope,
  RatingValue,
  ShadowEvent,
  ToolName,
  UncheckedCode,
  VerdictEvent,
} from './types.ts';

/**
 * Runtime check of the closed event vocabulary (MET-01 privacy prohibition). Written without a schema
 * library and with relative imports only, so the module that guards what may be recorded depends on nothing
 * it could be talked out of. It accepts exactly the shapes of `MetricsEvent` with exactly their keys; every
 * string is a member of a closed set, compared exactly (or an answer or session id of exactly the shape this
 * program makes), a list holds only such members, and every other field is a finite non-negative number or a
 * boolean. A rejection names a fixed reason code and never echoes the input.
 */

export type RejectReason =
  | 'not_an_object'
  | 'unknown_kind'
  | 'unexpected_key'
  | 'missing_key'
  | 'bad_tool'
  | 'bad_degraded'
  | 'bad_number'
  | 'bad_boolean'
  | 'bad_rating'
  | 'bad_verdict'
  | 'bad_unchecked'
  | 'bad_finding'
  | 'bad_grilling'
  | 'unreadable';

export type ValidationResult =
  | { readonly ok: true; readonly event: MetricsEvent }
  | { readonly ok: false; readonly reason: RejectReason };

const ANSWER_KEYS = ['kind', 'tool', 'ok', 'latencyMs', 'results', 'estimatedTokens', 'truncated', 'degraded'] as const;
const FRESHNESS_KEYS = ['kind', 'lagMs'] as const;
const HEALTH_KEYS = ['kind', 'files', 'errorFiles', 'staleFiles', 'sizeBytes'] as const;

const VERDICT_KEYS = ['kind', 'moment', 'verdict', 'unchecked'] as const;
const FINDING_KEYS = ['kind', 'family', 'outcome', 'count'] as const;
const SHADOW_KEYS = ['kind', 'agreed'] as const;
const GRILLING_KEYS = ['kind', 'answered_by'] as const;

/** A generous bound on `degraded`; the closed set has far fewer members and duplicates are collapsed. */
const MAX_DEGRADED_INPUT = 64;

/** A generous bound on `unchecked`, which holds one entry for each rule that was not checked. */
const MAX_UNCHECKED_INPUT = 10_000;

const hasOwn = (target: object, key: string): boolean => Object.prototype.hasOwnProperty.call(target, key);

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function keyProblem(target: object, expected: readonly string[]): RejectReason | null {
  if (Object.getOwnPropertySymbols(target).length > 0) return 'unexpected_key';
  for (const key of Object.keys(target)) {
    if (!expected.includes(key)) return 'unexpected_key';
  }
  for (const key of expected) {
    if (!hasOwn(target, key)) return 'missing_key';
  }
  return null;
}

function fail(reason: RejectReason): ValidationResult {
  return { ok: false, reason };
}

function validateAnswer(source: Record<string, unknown>): ValidationResult {
  const { tool, ok, latencyMs, results, estimatedTokens, truncated, degraded } = source;
  if (typeof tool !== 'string' || !(TOOL_NAMES as readonly string[]).includes(tool)) return fail('bad_tool');
  if (typeof ok !== 'boolean' || typeof truncated !== 'boolean') return fail('bad_boolean');
  if (!isCount(latencyMs) || !isCount(results) || !isCount(estimatedTokens)) return fail('bad_number');
  if (!Array.isArray(degraded) || degraded.length > MAX_DEGRADED_INPUT) return fail('bad_degraded');
  const codes: DegradedCode[] = [];
  for (const code of degraded as readonly unknown[]) {
    if (typeof code !== 'string' || !(DEGRADED_CODES as readonly string[]).includes(code)) return fail('bad_degraded');
    if (!codes.includes(code as DegradedCode)) codes.push(code as DegradedCode);
  }
  const event: AnswerEvent = {
    kind: 'answer',
    tool: tool as ToolName,
    ok,
    latencyMs,
    results,
    estimatedTokens,
    truncated,
    degraded: codes,
  };
  return { ok: true, event };
}

function validateFreshness(source: Record<string, unknown>): ValidationResult {
  const { lagMs } = source;
  if (!isCount(lagMs)) return fail('bad_number');
  const event: FreshnessEvent = { kind: 'freshness', lagMs };
  return { ok: true, event };
}

function validateHealth(source: Record<string, unknown>): ValidationResult {
  const { files, errorFiles, staleFiles, sizeBytes } = source;
  if (!isCount(files) || !isCount(errorFiles) || !isCount(staleFiles) || !isCount(sizeBytes)) return fail('bad_number');
  const event: IndexHealthEvent = { kind: 'index_health', files, errorFiles, staleFiles, sizeBytes };
  return { ok: true, event };
}

/** The one key besides `kind`, `scope` and `value` that a rating of each scope carries. */
const RATING_REFERENCE_KEY: Readonly<Record<RatingScope, string>> = {
  answer: 'answerId',
  feature: 'feature',
  session: 'sessionId',
};

/**
 * A rating: a closed scope, a closed value and exactly one reference for that scope, an answer id, a feature from the
 * closed list, or a session id. Any other key (free text, a caller-supplied time, a second reference) is refused by
 * the key check before this runs.
 */
function validateRating(source: Record<string, unknown>): ValidationResult {
  const { scope, value } = source;
  if (!(RATING_VALUES as readonly unknown[]).includes(value)) return fail('bad_rating');
  const checkedValue = value as RatingValue;
  if (scope === 'answer') {
    if (!isAnswerId(source.answerId)) return fail('bad_rating');
    const event: RatingEvent = { kind: 'rating', scope, value: checkedValue, answerId: source.answerId };
    return { ok: true, event };
  }
  if (scope === 'feature') {
    if (typeof source.feature !== 'string' || !(RATING_FEATURES as readonly string[]).includes(source.feature)) return fail('bad_rating');
    const event: RatingEvent = { kind: 'rating', scope, value: checkedValue, feature: source.feature as RatingFeature };
    return { ok: true, event };
  }
  if (!isSessionId(source.sessionId)) return fail('bad_rating');
  const event: RatingEvent = { kind: 'rating', scope: 'session', value: checkedValue, sessionId: source.sessionId };
  return { ok: true, event };
}

/** Exact membership of a closed list: no trimming, no case folding, and nothing inherited counts. */
const isMember = <T extends string>(list: readonly T[], value: unknown): value is T => (list as readonly unknown[]).includes(value);

function validateVerdict(source: Record<string, unknown>): ValidationResult {
  const { moment, verdict, unchecked } = source;
  if (!isMember(VERDICT_MOMENTS, moment) || !isMember(VERDICT_KINDS, verdict)) return fail('bad_verdict');
  if (!Array.isArray(unchecked) || unchecked.length > MAX_UNCHECKED_INPUT) return fail('bad_unchecked');
  const reasons: UncheckedCode[] = [];
  // Every entry is kept, repeats included: one rule each.
  for (const reason of unchecked as readonly unknown[]) {
    if (!isMember(UNCHECKED_CODES, reason)) return fail('bad_unchecked');
    reasons.push(reason);
  }
  const event: VerdictEvent = { kind: 'verdict', moment, verdict, unchecked: reasons };
  return { ok: true, event };
}

function validateFinding(source: Record<string, unknown>): ValidationResult {
  const { family, outcome, count } = source;
  if (!isMember(RULE_FAMILIES, family) || !isMember(FINDING_OUTCOMES, outcome)) return fail('bad_finding');
  if (!isCount(count) || !Number.isSafeInteger(count)) return fail('bad_number');
  const event: FindingEvent = { kind: 'finding', family, outcome, count };
  return { ok: true, event };
}

function validateShadow(source: Record<string, unknown>): ValidationResult {
  const { agreed } = source;
  if (typeof agreed !== 'boolean') return fail('bad_boolean');
  const event: ShadowEvent = { kind: 'shadow', agreed };
  return { ok: true, event };
}

function validateGrilling(source: Record<string, unknown>): ValidationResult {
  const { answered_by } = source;
  if (!isMember(GRILLING_ANSWERS, answered_by)) return fail('bad_grilling');
  const event: GrillingEvent = { kind: 'grilling', answered_by };
  return { ok: true, event };
}

/** The keys a candidate event of `kind` must have, or null when `kind` is not a known kind. */
function expectedKeys(source: Record<string, unknown>): readonly string[] | RejectReason | null {
  const kind = source.kind;
  if (kind === 'answer') return ANSWER_KEYS;
  if (kind === 'freshness') return FRESHNESS_KEYS;
  if (kind === 'index_health') return HEALTH_KEYS;
  if (kind === 'verdict') return VERDICT_KEYS;
  if (kind === 'finding') return FINDING_KEYS;
  if (kind === 'shadow') return SHADOW_KEYS;
  if (kind === 'grilling') return GRILLING_KEYS;
  if (kind !== 'rating') return null;
  const scope = source.scope;
  if (typeof scope !== 'string' || !(RATING_SCOPES as readonly string[]).includes(scope)) return 'bad_rating';
  return ['kind', 'scope', 'value', RATING_REFERENCE_KEY[scope as RatingScope]];
}

/**
 * Check one candidate event. On success the returned event is a fresh copy built only from checked fields,
 * so later changes to the caller's object cannot alter what is queued.
 */
export function validateEvent(value: unknown): ValidationResult {
  try {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return fail('not_an_object');
    const source = value as Record<string, unknown>;
    const kind = source.kind;
    const expected = expectedKeys(source);
    if (expected === null) return fail('unknown_kind');
    if (typeof expected === 'string') return fail(expected);
    const problem = keyProblem(value, expected);
    if (problem !== null) return fail(problem);
    if (kind === 'answer') return validateAnswer(source);
    if (kind === 'freshness') return validateFreshness(source);
    if (kind === 'rating') return validateRating(source);
    if (kind === 'verdict') return validateVerdict(source);
    if (kind === 'finding') return validateFinding(source);
    if (kind === 'shadow') return validateShadow(source);
    if (kind === 'grilling') return validateGrilling(source);
    return validateHealth(source);
  } catch {
    // A getter or a proxy trap threw: the value is not a plain record of the allowed shapes.
    return fail('unreadable');
  }
}
