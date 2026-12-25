/**
 * The frontmatter of an OKF concept (ADR 23, Proposed): read as data, and written back without losing a key Atlas does
 * not own. The text comes from the repository, so what cannot be read is an answer, never a throw.
 */
import { isDeepStrictEqual } from 'node:util';
import { Document, isMap, parseDocument } from 'yaml';

export type ConceptError = 'no_frontmatter' | 'invalid_yaml' | 'not_a_mapping' | 'too_large';

/**
 * The most UTF-8 bytes of front matter that are parsed. The YAML library's time grows with the square of the number of
 * keys: 16 KiB of short keys takes some tens of milliseconds, and ten times that would hold the event loop for seconds.
 */
export const FRONTMATTER_MAX_BYTES = 16_384;

export interface ConceptFailure {
  readonly error: ConceptError;
  /** With `too_large`: the front matter, which was not parsed. */
  readonly source?: string;
}

export interface Concept {
  readonly frontmatter: Record<string, unknown>;
  /** Everything after the closing `---` line, as written. */
  readonly body: string;
  /** The YAML between the two `---` lines, as written. `renderConcept` takes it to keep what did not change. */
  readonly source: string;
}

const OPENING = /^﻿?---[ \t]*\r?\n/;
const CLOSING = /^---[ \t]*(?:\r?\n|$)/m;
const NO_ALIASES = { aliasDuplicateObjects: false } as const;

export function parseConcept(text: string): Concept | ConceptFailure {
  const opening = OPENING.exec(text);
  if (opening === null) return { error: 'no_frontmatter' };
  const rest = text.slice(opening[0].length);
  const closing = CLOSING.exec(rest);
  if (closing === null) return { error: 'no_frontmatter' };
  const source = rest.slice(0, closing.index);
  if (Buffer.byteLength(source, 'utf8') > FRONTMATTER_MAX_BYTES) return { error: 'too_large', source };
  let value: unknown;
  try {
    const document = parseDocument(source);
    if (document.errors.length > 0) return { error: 'invalid_yaml' };
    // Throws when aliases would expand past the library's limit.
    value = document.toJS();
  } catch {
    return { error: 'invalid_yaml' };
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { error: 'not_a_mapping' };
  return { frontmatter: value as Record<string, unknown>, body: rest.slice(closing.index + closing[0].length), source };
}

/** A date, or a date and time that name their zone. A date alone is the same instant everywhere. */
const ZONED_TIME = /^\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:[Zz]|[+-]\d{2}:?\d{2}))?$/;

/**
 * The instant a concept's time names, or `NaN` when it cannot be read. A time without a zone would be read as local time,
 * so that an approval would stand on one machine and not on another: it is unreadable. Atlas writes UTC with a `Z`.
 */
export const timeOf = (value: unknown): number => (typeof value === 'string' && ZONED_TIME.test(value) ? Date.parse(value) : Number.NaN);
const at = (value: unknown): number => timeOf((value as { readonly at?: unknown } | null | undefined)?.at);

/**
 * Whether a person has verified the concept as it was last generated: a `verified` entry `by` a `human:` actor, at or
 * after `generated.at`. An earlier verification was of other content (OKF v0.3). One mapping counts as a list of one.
 */
export function isCurrentHumanVerification(frontmatter: Readonly<Record<string, unknown>>): boolean {
  const generated = at(frontmatter['generated']);
  const verified: unknown = frontmatter['verified'];
  if (Number.isNaN(generated)) return false;
  return (Array.isArray(verified) ? verified : [verified]).some((entry: unknown) => {
    const by = (entry as { readonly by?: unknown } | null | undefined)?.by;
    return typeof by === 'string' && /^human:./.test(by) && at(entry) >= generated;
  });
}

/** `source` with the keys of `frontmatter` that differ replaced, so that the rest keeps its order and its comments. */
function merged(source: string, frontmatter: Readonly<Record<string, unknown>>): Document {
  const document = parseDocument(source);
  const before = document.toJS() as Record<string, unknown>;
  if (isMap(document.contents)) {
    for (const key of Object.keys(before)) if (!Object.hasOwn(frontmatter, key)) document.delete(key);
  }
  for (const [key, value] of Object.entries(frontmatter)) {
    if (!isDeepStrictEqual(before[key], value)) document.set(key, document.createNode(value, NO_ALIASES));
  }
  return document;
}

/**
 * The text of a concept. With the `source` of the concept it replaces, only the keys that changed are rewritten.
 * Throws when a replaced value held an anchor that a kept one still refers to.
 */
export function renderConcept(frontmatter: Readonly<Record<string, unknown>>, body: string, source?: string): string {
  const document = source === undefined ? new Document(frontmatter, NO_ALIASES) : merged(source, frontmatter);
  const yaml = document.toString({ lineWidth: 0 });
  const text = `---\n${yaml}---\n`;
  return `${source?.includes('\r\n') === true ? text.replace(/\n/g, '\r\n') : text}${body}`;
}
