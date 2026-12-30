/**
 * The routing table (ADR 34 decision 5, proposed): for each kind of question and each language, the back-ends that are
 * asked, in order. It is data of Atlas, and no setting of a repository reaches it, so a repository can not choose which
 * code reads it.
 */
import path from 'node:path';
import { QUESTION_KINDS } from './types.ts';
import type { BackEndId, QuestionKind, TargetRef } from './types.ts';

export type Language = 'typescript' | 'javascript';

export type Route =
  | {
      readonly backEnds: readonly BackEndId[];
      /** Asked beside the answer, to count where the two disagree. */
      readonly shadow?: BackEndId;
    }
  | 'not_routed';

export interface RoutingEntry {
  readonly kind: QuestionKind;
  readonly language: Language;
  readonly route: Route;
}

export type RoutingTable = readonly RoutingEntry[];

const ALPHA: Route = { backEnds: ['alpha'] };

/**
 * One table for both languages (D-27). Until the team has read the evaluation the alpha answers what it can (D-09). A
 * `Record`, so that a kind added to `QUESTION_KINDS` does not compile until it has a route.
 */
const TYPESCRIPT_AND_JAVASCRIPT: Readonly<Record<QuestionKind, Route>> = {
  definitions: ALPHA,
  references: ALPHA,
  callers: ALPHA,
  callees: ALPHA,
  hierarchy: ALPHA,
  imports: ALPHA,
  impact: ALPHA,
  routes: 'not_routed',
  cycles: 'not_routed',
  dead_code: 'not_routed',
};

export const ROUTING: RoutingTable = (['typescript', 'javascript'] as const).flatMap((language) =>
  QUESTION_KINDS.map((kind) => ({ kind, language, route: TYPESCRIPT_AND_JAVASCRIPT[kind] })),
);

/** The route of a question; `not_routed` also for a kind and language that the table does not name. */
export function routeFor(kind: QuestionKind, language: Language, table: RoutingTable = ROUTING): Route {
  return table.find((entry) => entry.kind === kind && entry.language === language)?.route ?? 'not_routed';
}

/** A table with two entries for one kind and language has no one answer, so it is refused. */
export function checkRouting(table: RoutingTable): void {
  const seen = new Set<string>();
  for (const { kind, language } of table) {
    const key = `${kind} for ${language}`;
    if (seen.has(key)) throw new Error(`the routing table has two entries for ${key}`);
    seen.add(key);
  }
}

const JAVASCRIPT = new Set(['.js', '.jsx', '.mjs', '.cjs']);

/** The language a question about `ref` is routed as: that of its file, and TypeScript where no file is named. */
export function languageOf(ref: TargetRef): Language {
  return ref.path !== undefined && JAVASCRIPT.has(path.posix.extname(ref.path)) ? 'javascript' : 'typescript';
}
