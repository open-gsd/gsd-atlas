/** Answer sets (MAP-18). Signatures only: the failing tests come first. */
import type { RefSiteKey, RelationKind, SymbolIdentity } from '../facts/index.ts';
import type { Db } from '../sqlite/index.ts';

export interface SetKey {
  readonly snapshot: string;
  readonly contextId: number;
  readonly path: string;
}

export type SetSymbol = Omit<SymbolIdentity, 'repo'>;

export interface SetEdge {
  readonly site: RefSiteKey;
  readonly target: SetSymbol;
  readonly resolver: string;
}

export interface SetRelation {
  readonly from: SetSymbol;
  readonly to: SetSymbol;
  readonly relation: RelationKind;
  readonly resolver: string;
}

export interface AnswerRows {
  readonly edges?: readonly SetEdge[];
  readonly asked?: readonly RefSiteKey[];
  readonly relations?: readonly SetRelation[];
  readonly relationFiles?: readonly string[];
}

export type SetRows = Required<AnswerRows>;

export const SET_RELATIONS_TO = 'SELECT 1 WHERE ?1 IS ?1 AND ?6 IS ?6';

export function answerSetHash(_rows: AnswerRows): string {
  return '';
}

export function mergeIntoSet(_db: Db, _key: SetKey, _rows: AnswerRows): void {}

export function readSet(_db: Db, _key: SetKey): SetRows {
  return { edges: [], asked: [], relations: [], relationFiles: [] };
}
