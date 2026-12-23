/** Rules, exceptions and lowered rules as OKF concepts. */
export const CONCEPT_MAX_BYTES = 0;
export const CONCEPT_TYPES: Readonly<Record<string, string>> = {};

export type ConceptResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problem: string; readonly field?: string };

interface Unwritten {
  readonly id: string;
  readonly status: string;
  readonly frontmatter: Readonly<Record<string, unknown>>;
  readonly body: string;
  readonly ignored_keys: readonly string[];
  readonly title: string;
  readonly sources: readonly unknown[];
  readonly platforms: readonly string[];
  readonly check: unknown;
  readonly approved_way: unknown;
  readonly rule: string;
  readonly api: string;
  readonly in: string | null;
  readonly until: string | null;
  readonly expires_at: number | null;
  readonly fact_sha256: string | null;
  readonly reason: string;
}

const unwritten = (_id: string, _text: string): ConceptResult<Unwritten> => ({ ok: false, problem: 'no_frontmatter' });

export const readRuleConcept = unwritten;
export const readExceptionConcept = unwritten;
export const readLoweringConcept = unwritten;
