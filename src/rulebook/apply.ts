/**
 * The one writer of rule files (RULE-11 to RULE-13; D-15, D-20, D-25, D-35; ADR 32 decision 10, Proposed). It has the
 * shape of confirming the profile: a preview with its hash, then a write that makes the preview again, requires the same
 * hash and takes the id a person typed. Only the CLI may call the write. The preview is the file as it will be written,
 * without who approved it and when; writing adds those lines and nothing else.
 */
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { isMap, isScalar, isSeq, parseDocument, stringify } from 'yaml';
import type { Pair, ParsedNode, Scalar } from 'yaml';

import type { Clock } from '../facts/index.ts';
import type { ProjectFs } from '../project-model/index.ts';
import { plainKey, shownId } from './authored.ts';
import { approvalOf, CONCEPT_MAX_BYTES, conceptHash, readExceptionConcept, readLoweringConcept } from './bundle/concepts.ts';
import type { ConceptBase } from './bundle/concepts.ts';
import { inForce } from './bundle/in-force.ts';
import { exceptionFileName, RULE_IDS } from './judge.ts';
import { parseConcept, renderConcept } from './okf/frontmatter.ts';
import type { Concept } from './okf/frontmatter.ts';
import type { RuleSet } from './precedence.ts';
import { HUMAN_ID } from './profile/confirm.ts';
import type { ConfirmOrigin, RepositoryWriter } from './profile/confirm.ts';

export type ApplyRequest =
  | { readonly op: 'allow'; readonly rule: string; readonly api: string; readonly reason: string; readonly in?: string; readonly until?: string }
  | { readonly op: 'lower'; readonly rule: string; readonly reason: string }
  | { readonly op: 'approve'; readonly path: string };

export interface PreviewInput {
  readonly fs: ProjectFs;
  /** The rules, exceptions and lowerings in force: which ids exist, and which version of a file applies. */
  readonly set: RuleSet;
  readonly request: ApplyRequest;
  readonly now: number;
  /** For `allow`: what `factHash` gives for the use, when the facts are known. It comes from Atlas, not from a person. */
  readonly factSha256?: string;
}

export interface ApplyInput extends PreviewInput {
  readonly writer: RepositoryWriter;
  readonly previewSha256: string | undefined;
  /** The id the person typed. */
  readonly humanId: string;
  readonly origin: ConfirmOrigin;
  readonly clock: Pick<Clock, 'now'>;
  readonly version: string;
}

export interface ApplyPreview {
  readonly ok: true;
  readonly path: string;
  /** The file as it will be written, without the approval. */
  readonly text: string;
  /** What the apply call has to repeat. It covers `text` and the files that are there now. */
  readonly sha256: string;
  /** The draft that is removed once its text is written. */
  readonly removes?: string;
  /** A file is there whose content this one takes the place of. */
  readonly replaces: boolean;
}

export type ApplyRefusalReason =
  | 'not_a_person'
  | 'no_preview'
  | 'stale_preview'
  | 'invalid_human_id'
  | 'missing_reason'
  | 'unknown_rule'
  | 'invalid_api'
  | 'invalid_folder'
  | 'invalid_date'
  | 'business_rule'
  | 'not_a_builtin_rule'
  | 'not_a_draft'
  | 'nothing_pending'
  | 'unreadable'
  | 'use_profile_confirm'
  | 'write_refused'
  | 'write_failed';

export interface ApplyRefusal {
  readonly ok: false;
  readonly code: 'not_permitted' | 'bad_request';
  /** A fixed code. Never repository text. */
  readonly reason: ApplyRefusalReason;
}

export type ApplyResult = { readonly ok: true; readonly path: string; readonly already?: true } | ApplyRefusal;

const NOT_PERMITTED: ReadonlySet<ApplyRefusalReason> = new Set(['not_a_person', 'no_preview', 'stale_preview', 'business_rule']);
const refuse = (reason: ApplyRefusalReason): ApplyRefusal => ({ ok: false, code: NOT_PERMITTED.has(reason) ? 'not_permitted' : 'bad_request', reason });

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

// ---------------------------------------------------------------------------------------------
// Adding the approval to a text without changing anything else in it.

const lineAfter = (source: string, from: number): number => {
  const newline = source.indexOf('\n', from);
  return newline === -1 ? source.length : newline + 1;
};

/** Where the pair whose key starts at `key` ends: after its last line that is not blank or a comment. */
function pairEnd(source: string, key: number): number {
  let end = lineAfter(source, key);
  for (let at = end; at < source.length; at = lineAfter(source, at)) {
    const line = source.slice(at, lineAfter(source, at));
    // Anything else at the start of a line is the next key.
    if (!/^(?:[ \t\r\n#]|-(?:[ \t\r\n]|$))/.test(line)) break;
    if (!/^[ \t]*(?:#.*)?\r?\n?$/.test(line)) end = at + line.length;
  }
  return end;
}

const block = (value: unknown, eol: string, indent = ''): string =>
  stringify(value, { lineWidth: 0, aliasDuplicateObjects: false })
    .replace(/\n$/, '')
    .split('\n')
    .map((line) => `${indent}${line}${eol}`)
    .join('');

/** `source` with `key` set to `value`, changing as few lines as the way the file is written allows. */
function rewritten(source: string, pair: Pair<ParsedNode, ParsedNode | null>, key: string, value: unknown): string {
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const start = source.lastIndexOf('\n', (pair.key as Scalar.Parsed).range[0]) + 1;
  const end = pairEnd(source, start);
  const node = pair.value;
  if (isSeq(node) && !node.flow && Array.isArray(value)) {
    const added = value.slice(node.items.length);
    const dash = /^([ \t]*)-/m.exec(source.slice(lineAfter(source, start), end));
    if (dash !== null) return `${source.slice(0, end)}${block(added, eol, dash[1])}${source.slice(end)}`;
  }
  return `${source.slice(0, start)}${block({ [key]: value }, eol)}${source.slice(end)}`;
}

/** `text` with the top-level key `key` set to `value`, or undefined when the result would not say exactly that. */
function withKey(text: string, key: string, value: unknown): string | undefined {
  const concept = parseConcept(text);
  if ('error' in concept) return undefined;
  const { source, frontmatter } = concept;
  const map = parseDocument(source).contents;
  if (!isMap(map) || map.flow === true) return undefined;
  const pair = (map.items as Pair<ParsedNode, ParsedNode | null>[]).find((each) => isScalar(each.key) && each.key.value === key);
  const next =
    pair === undefined ? `${source}${block({ [key]: value }, source.includes('\r\n') ? '\r\n' : '\n')}` : rewritten(source, pair, key, value);
  const start = text.indexOf('\n') + 1;
  const result = `${text.slice(0, start)}${next}${text.slice(start + source.length)}`;
  const read = parseConcept(result);
  return 'error' in read || !isDeepStrictEqual(read.frontmatter, { ...frontmatter, [key]: value }) ? undefined : result;
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The verifications of a concept as a list, which one mapping is. */
function verifications(frontmatter: Readonly<Record<string, unknown>>): readonly unknown[] {
  const verified = frontmatter['verified'];
  if (Array.isArray(verified)) return verified;
  return verified === undefined || verified === null ? [] : [verified];
}

/** When each person verified the concept. */
const verifiedTimes = (frontmatter: Readonly<Record<string, unknown>>): number[] =>
  verifications(frontmatter).flatMap((entry) => {
    const at = isRecord(entry) && typeof entry['by'] === 'string' && entry['by'].startsWith('human:') ? entry['at'] : undefined;
    const time = typeof at === 'string' ? Date.parse(at) : Number.NaN;
    return Number.isNaN(time) ? [] : [time];
  });

interface Signature {
  readonly humanId: string;
  readonly version: string;
  readonly now: number;
  /** Times of earlier approvals that this one has to be later than. */
  readonly after: readonly number[];
}

/**
 * `text` with a person's approval, or undefined when it cannot be added. The time is in UTC and later than every earlier
 * approval, so that the version this one approves is the one in force, also on the same day or on a slower clock.
 */
function signed(text: string, { humanId, version, now, after }: Signature): string | undefined {
  const concept = parseConcept(text);
  if ('error' in concept) return undefined;
  const earlier = [...after, ...verifiedTimes(concept.frontmatter)].map((time) => time + 1);
  const at = new Date(Math.max(now, ...earlier)).toISOString();
  const by = `human:${humanId}`;

  let next = withKey(text, 'generated', { by: `gsd-atlas/${version}`, at });
  next = next === undefined ? undefined : withKey(next, 'verified', [...verifications(concept.frontmatter), { by, at }]);
  const content = next === undefined ? undefined : parseConcept(next);
  if (next === undefined || content === undefined || 'error' in content) return undefined;
  next = withKey(next, 'x-atlas-approval', { 'content-sha256': conceptHash(content.frontmatter, content.body), atlas: version });

  const written = next === undefined ? undefined : parseConcept(next);
  if (next === undefined || written === undefined || 'error' in written) return undefined;
  const approval = approvalOf(written);
  const stands = approval.state === 'approved' && approval.by === by && approval.at === at;
  return stands && Buffer.byteLength(next, 'utf8') <= CONCEPT_MAX_BYTES ? next : undefined;
}

// ---------------------------------------------------------------------------------------------
// What would be written.

interface Plan {
  readonly ok: true;
  readonly preview: ApplyPreview;
  /** The file already says this and is approved: it is not written. */
  readonly already: boolean;
  readonly after: readonly number[];
}

/** A file that may be rewritten: its text, none when it is not there, or why it is left alone. */
async function standingText(fs: ProjectFs, path: string): Promise<{ readonly ok: true; readonly text: string | undefined } | ApplyRefusal> {
  const read = await fs.readText(path);
  if (read.kind === 'missing') return { ok: true, text: undefined };
  if (read.kind === 'ok') return Buffer.byteLength(read.text, 'utf8') > CONCEPT_MAX_BYTES ? refuse('unreadable') : { ok: true, text: read.text };
  return refuse(read.kind === 'too_large' ? 'unreadable' : 'write_refused');
}

type Held = Pick<ConceptBase, 'frontmatter' | 'body'>;

/** Whether the file as it is applies: it is approved, and no approved version of the set is waiting against it. */
const standing = (current: Held, held: Held | undefined): boolean => inForce({ current, committed: held }).version === 'current';

/** Whether `existing` says what `proposed` does, whoever signed it. `generated` counts only where `proposed` has it. */
function sameContent(existing: Held, proposed: Held): boolean {
  const { generated, ...frontmatter } = existing.frontmatter;
  const wanted = proposed.frontmatter['generated'];
  let kept: unknown = undefined;
  if (isRecord(wanted)) {
    const { at: _at, ...undated } = isRecord(generated) ? generated : {};
    kept = wanted['at'] === undefined ? undated : generated;
  }
  return conceptHash(kept === undefined ? frontmatter : { ...frontmatter, generated: kept }, existing.body) === conceptHash(proposed.frontmatter, proposed.body);
}

function plan(preview: Omit<ApplyPreview, 'ok' | 'sha256'>, over: readonly (string | undefined)[], rest: Omit<Plan, 'ok' | 'preview'>): Plan {
  const { path, text, removes } = preview;
  const hash = sha256(JSON.stringify([path, text, removes ?? null, ...over.map((each) => each ?? null)]));
  return { ok: true, preview: { ok: true, ...preview, sha256: hash }, ...rest };
}

/** Why `rule` takes no exception. */
function notAllowable(rule: unknown, set: RuleSet): ApplyRefusalReason | undefined {
  if (typeof rule !== 'string') return 'unknown_rule';
  // Nothing in a repository opens a shared rule (D-18).
  if (rule.startsWith('shared/')) return 'business_rule';
  return (RULE_IDS as readonly string[]).includes(rule) || set.rules.some((each) => shownId(each) === rule) ? undefined : 'unknown_rule';
}

/** Why `rule` cannot be lowered (D-20). */
function notLowerable(rule: unknown): ApplyRefusalReason | undefined {
  if (typeof rule !== 'string') return 'unknown_rule';
  if (rule.startsWith('shared/') || rule.startsWith('repo/')) return 'not_a_builtin_rule';
  return (RULE_IDS as readonly string[]).includes(rule) ? undefined : 'unknown_rule';
}

const dayOf = (now: number): string => new Date(now).toISOString().slice(0, 10);

/** The reason with `\n` line ends. A half of a character pair is replaced, so that what is written is what was shown. */
const reasonOf = (reason: unknown): string =>
  typeof reason === 'string' ? reason.replace(/\p{Surrogate}/gu, '\uFFFD').replace(/\r\n?/g, '\n').trim() : '';

const FIELD_REASONS: Readonly<Record<string, ApplyRefusalReason>> = {
  rule: 'unknown_rule',
  api: 'invalid_api',
  in: 'invalid_folder',
  until: 'invalid_date',
};

interface Proposal {
  readonly path: string;
  readonly frontmatter: Record<string, unknown>;
  readonly body: string;
  readonly read: typeof readExceptionConcept | typeof readLoweringConcept;
  readonly kind: 'exceptions' | 'lowerings';
  readonly id: string;
}

/** The file that allowing or lowering would write, checked by reading it back. */
function proposalOf(input: PreviewInput, request: Extract<ApplyRequest, { op: 'allow' | 'lower' }>): Proposal | ApplyRefusal {
  const reason = reasonOf(request.reason);
  if (reason === '') return refuse('missing_reason');
  const rule = request.op === 'allow' ? notAllowable(request.rule, input.set) : notLowerable(request.rule);
  if (rule !== undefined) return refuse(rule);
  const body = `\n${reason}\n`;

  if (request.op === 'lower') {
    const id = request.rule.slice('atlas/'.length);
    const frontmatter = {
      type: 'Rule Lowering',
      title: `Lower ${request.rule} to advice`,
      status: 'stable',
      'x-atlas-lowering': { rule: request.rule },
    };
    return { path: `okf/atlas/lowered/${id}.md`, frontmatter, body, read: readLoweringConcept, kind: 'lowerings', id };
  }

  const api = typeof request.api === 'string' ? plainKey(request.api) : undefined;
  const frontmatter = {
    type: 'Rule Exception',
    title: `Allow ${api ?? ''} under ${request.rule}`,
    status: 'stable',
    'x-atlas-exception': {
      rule: request.rule,
      ...(api === undefined ? {} : { api }),
      ...(request.in === undefined ? {} : { in: typeof request.in === 'string' ? request.in.replace(/(?<=.)\/$/, '') : request.in }),
      ...(request.until === undefined ? {} : { until: request.until }),
      ...(input.factSha256 === undefined ? {} : { 'fact-sha256': input.factSha256 }),
    },
  };
  const read = readExceptionConcept('proposed', renderConcept(frontmatter, body));
  if (!read.ok) return refuse(FIELD_REASONS[read.field ?? ''] ?? 'unreadable');
  if (read.value.until !== null && read.value.until < dayOf(input.now)) return refuse('invalid_date');
  const id = exceptionFileName(request.rule, read.value.api);
  return { path: `okf/atlas/exceptions/${id}.md`, frontmatter, body, read: readExceptionConcept, kind: 'exceptions', id };
}

async function planFile(input: PreviewInput, request: Extract<ApplyRequest, { op: 'allow' | 'lower' }>): Promise<Plan | ApplyRefusal> {
  const proposal = proposalOf(input, request);
  if ('ok' in proposal) return proposal;
  const { path, frontmatter, body, id } = proposal;
  const found = await standingText(input.fs, path);
  if (!found.ok) return found;
  const before = found.text;

  let text = renderConcept(frontmatter, body);
  let after: number[] = [];
  if (before !== undefined) {
    // A file that does not read as what belongs here is somebody's content: it is never written over.
    const existing = proposal.read(id, before);
    if (!existing.ok) return refuse('unreadable');
    const held = input.set[proposal.kind].find((each) => each.scope === 'repository' && each.id === id)?.concept;
    if (standing(existing.value, held) && sameContent(existing.value, { frontmatter, body })) {
      return plan({ path, text: before, replaces: false }, [before], { already: true, after });
    }
    const history = verifications(existing.value.frontmatter);
    if (history.length > 0) text = renderConcept({ ...frontmatter, verified: history }, body);
    after = [...verifiedTimes(existing.value.frontmatter), ...verifiedTimes(held?.frontmatter ?? {})];
  }
  return plan({ path, text, replaces: before !== undefined }, [before], { already: false, after });
}

async function planFor(input: PreviewInput): Promise<Plan | ApplyRefusal> {
  const { request } = input;
  if (request.op === 'allow' || request.op === 'lower') return planFile(input, request);
  return refuse('not_a_draft');
}

/** What applying the request would write now. Writes nothing. */
export async function previewApply(input: PreviewInput): Promise<ApplyPreview | ApplyRefusal> {
  const planned = await planFor(input);
  return planned.ok ? planned.preview : planned;
}

// ---------------------------------------------------------------------------------------------
// Writing, one change at a time in one repository.

const queues = new Map<string, Promise<unknown>>();

/** Runs `work` after every change of the same repository that was asked for before it. */
function inTurn<T>(repository: string, work: () => Promise<T>): Promise<T> {
  const run = (queues.get(repository) ?? Promise.resolve()).then(work);
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  queues.set(repository, settled);
  void settled.then(() => {
    if (queues.get(repository) === settled) queues.delete(repository);
  });
  return run;
}

async function write(input: ApplyInput): Promise<ApplyResult> {
  const planned = await planFor(input);
  if (!planned.ok) return planned;
  const { preview, already, after } = planned;
  if (preview.sha256 !== input.previewSha256) return refuse('stale_preview');
  const { path } = preview;
  if (already) return { ok: true, path, already: true };

  const text = signed(preview.text, { humanId: input.humanId, version: input.version, now: input.clock.now(), after });
  if (text === undefined) return refuse('unreadable');
  const written = await input.writer.writeText(path, text);
  return written === 'written' ? { ok: true, path } : refuse(`write_${written}`);
}

/**
 * Writes what the person was shown as a preview, with their approval. Only the CLI may call it, with the hash of a
 * preview that the request and the files still give. Every check comes before any write.
 */
export async function applyChangeSet(input: ApplyInput): Promise<ApplyResult> {
  if (input.origin !== 'cli') return refuse('not_a_person');
  if (!input.previewSha256) return refuse('no_preview');
  if (typeof input.humanId !== 'string' || !HUMAN_ID.test(input.humanId)) return refuse('invalid_human_id');
  return inTurn(input.writer.repository, () => write(input));
}
