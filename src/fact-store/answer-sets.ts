/**
 * Answer sets (MAP-18): the compiler's answers of one file, stored once for each content.
 *
 * A set is the canonical form of one file's edges, asked marks and relations (a relation belongs to the file that declares
 * its `from` symbol). The hash of that form is what finds it: two snapshots that got equal answers for a file, of one
 * worktree or of two, point at one `answer_sets` row. A set is never changed after it is written; merging more rows gives
 * another set and moves the pointer of the snapshot that asked. Only the storage is shared. A snapshot points only at a
 * set that holds what was asked for its own file, contents and context, and no question is answered from another's set.
 * The store's upkeep removes the sets no pointer names any more (`collectAnswerSets`).
 *
 * The rows of a set do not repeat its path: the pointer names the file, and the path is part of the hash, so two files
 * never share a set. Internal; not exported from index.ts.
 */
import { createHash } from 'node:crypto';
import type { Clock, RefSiteKey, RelationKind, SymbolIdentity } from '../facts/index.ts';
import type { Db } from '../sqlite/index.ts';

/** What one pointer is kept for: the overlay contents, the resolution context and the file. */
export interface SetKey {
  readonly snapshot: string;
  readonly contextId: number;
  readonly path: string;
}

/** A symbol as a set holds it: the repo is the store's own, so it is not stored. */
export type SetSymbol = Omit<SymbolIdentity, 'repo'>;

export interface SetEdge {
  readonly site: RefSiteKey;
  readonly target: SetSymbol;
  /** The id of the resolver that produced the edge, without the `precise:` prefix. */
  readonly resolver: string;
}

export interface SetRelation {
  readonly from: SetSymbol;
  readonly to: SetSymbol;
  readonly relation: RelationKind;
  readonly resolver: string;
}

/** Rows to merge into a set, of the set's own file only. */
export interface AnswerRows {
  readonly edges?: readonly SetEdge[];
  /** The sites the resolver was asked about, with or without an edge. */
  readonly asked?: readonly RefSiteKey[];
  readonly relations?: readonly SetRelation[];
  /** The files whose relations the resolver was asked for: the set's own file, or none. */
  readonly relationFiles?: readonly string[];
}

export type SetRows = Required<AnswerRows>;

const siteParts = ({ path, span, name }: RefSiteKey): ReadonlyArray<string | number> => [
  path,
  span.startLine,
  span.startColumn,
  span.endLine,
  span.endColumn,
  name,
];

const symbolParts = (symbol: SetSymbol): readonly string[] => [symbol.path, symbol.qualifiedName, symbol.kind, symbol.discriminator ?? ''];

// The key of a row, as JSON: the columns of the primary key of its table. JSON leaves no doubt where a field ends, whatever
// a name holds, and keeps names of different normal form apart, as the columns do.
const edgeKey = (edge: SetEdge): string => JSON.stringify(['edge', ...siteParts(edge.site), ...symbolParts(edge.target)]);
const askedKey = (site: RefSiteKey): string => JSON.stringify(['asked', ...siteParts(site)]);
const relationKey = (item: SetRelation): string => JSON.stringify(['relation', ...symbolParts(item.from), ...symbolParts(item.to), item.relation]);
const fileKey = (file: string): string => JSON.stringify(['relations_asked', file]);

/** The rows by key; of two with one key the first is kept, as `INSERT OR IGNORE` keeps it. */
function byKey<T>(rows: readonly T[], key: (row: T) => string): Map<string, T> {
  const out = new Map<string, T>();
  for (const row of rows) {
    const id = key(row);
    if (!out.has(id)) out.set(id, row);
  }
  return out;
}

/** The canonical form of rows: each key once. */
function canonical(rows: AnswerRows): SetRows {
  return {
    edges: [...byKey(rows.edges ?? [], edgeKey).values()],
    asked: [...byKey(rows.asked ?? [], askedKey).values()],
    relations: [...byKey(rows.relations ?? [], relationKey).values()],
    relationFiles: [...byKey(rows.relationFiles ?? [], fileKey).values()],
  };
}

/**
 * The identity of a set: the sha256, in hex, of its rows in sorted order, each as UTF-8 bytes followed by a NUL, which no
 * path holds and which JSON never leaves unescaped. The order of the rows does not matter.
 */
export function answerSetHash(rows: AnswerRows): string {
  const set = canonical(rows);
  const lines = [
    ...set.edges.map((edge) => `${edgeKey(edge)}${JSON.stringify(edge.resolver)}`),
    ...set.asked.map(askedKey),
    ...set.relations.map((item) => `${relationKey(item)}${JSON.stringify(item.resolver)}`),
    ...set.relationFiles.map(fileKey),
  ].sort();
  const hash = createHash('sha256');
  for (const line of lines) {
    hash.update(line);
    hash.update('\u0000');
  }
  return hash.digest('hex');
}

const isEmpty = (set: SetRows): boolean =>
  set.edges.length === 0 && set.asked.length === 0 && set.relations.length === 0 && set.relationFiles.length === 0;

/** A set is kept for one file: a row of another one would be read back under the wrong path (T-06-23). */
function checkOwn(path: string, rows: AnswerRows): void {
  const paths = [
    ...(rows.edges ?? []).map((edge) => edge.site.path),
    ...(rows.asked ?? []).map((site) => site.path),
    ...(rows.relations ?? []).map((item) => item.from.path),
    ...(rows.relationFiles ?? []),
  ];
  if (paths.some((other) => other !== path)) throw new Error('a row of another file can not go into the answer set of a file');
}

/** The set the key points at, or undefined. */
function pointedSet(db: Db, key: SetKey): number | undefined {
  const row = db
    .prepare('SELECT set_id FROM snapshot_answer_sets WHERE snapshot = ? AND context_id = ? AND file_path = ?')
    .get(key.snapshot, key.contextId, key.path);
  return row === undefined ? undefined : Number(row.set_id);
}

const symbolOf = (path: string, qualifiedName: unknown, kind: unknown, discriminator: unknown): SetSymbol => ({
  path,
  qualifiedName: String(qualifiedName),
  kind: String(kind),
  ...(String(discriminator) === '' ? {} : { discriminator: String(discriminator) }),
});

const siteOf = (path: string, row: Record<string, unknown>): RefSiteKey => ({
  path,
  span: {
    startLine: Number(row.start_line),
    startColumn: Number(row.start_column),
    endLine: Number(row.end_line),
    endColumn: Number(row.end_column),
  },
  name: String(row.name),
});

/** The rows of one set, of the file at `path`, in the order of their tables. */
function rowsOfSet(db: Db, setId: number, path: string): SetRows {
  const edges = db
    .prepare(
      `SELECT start_line, start_column, end_line, end_column, name, target_path, target_qualified_name, target_kind,
              target_discriminator, resolver
       FROM answer_set_edges WHERE set_id = ?
       ORDER BY start_line, start_column, end_line, end_column, name, target_path, target_qualified_name, target_kind,
                target_discriminator`,
    )
    .all(setId)
    .map((row) => ({
      site: siteOf(path, row),
      target: symbolOf(String(row.target_path), row.target_qualified_name, row.target_kind, row.target_discriminator),
      resolver: String(row.resolver),
    }));
  const asked = db
    .prepare(
      `SELECT start_line, start_column, end_line, end_column, name FROM answer_set_asked WHERE set_id = ?
       ORDER BY start_line, start_column, end_line, end_column, name`,
    )
    .all(setId)
    .map((row) => siteOf(path, row));
  const relations = db
    .prepare(
      `SELECT from_qualified_name, from_kind, from_discriminator, to_path, to_qualified_name, to_kind, to_discriminator,
              relation, resolver
       FROM answer_set_relations WHERE set_id = ?
       ORDER BY from_qualified_name, from_kind, from_discriminator, to_path, to_qualified_name, to_kind, to_discriminator,
                relation`,
    )
    .all(setId)
    .map((row) => ({
      from: symbolOf(path, row.from_qualified_name, row.from_kind, row.from_discriminator),
      to: symbolOf(String(row.to_path), row.to_qualified_name, row.to_kind, row.to_discriminator),
      relation: String(row.relation) as RelationKind,
      resolver: String(row.resolver),
    }));
  const marked = db.prepare('SELECT relations_asked FROM answer_sets WHERE id = ?').get(setId);
  return { edges, asked, relations, relationFiles: Number(marked?.relations_asked) === 1 ? [path] : [] };
}

/** The rows the key points at; no pointer is no rows. */
export function readSet(db: Db, key: SetKey): SetRows {
  const setId = pointedSet(db, key);
  return setId === undefined ? canonical({}) : rowsOfSet(db, setId, key.path);
}

const findByHash = (db: Db, hash: string): number | undefined => {
  const row = db.prepare('SELECT id FROM answer_sets WHERE hash = ?').get(hash);
  return row === undefined ? undefined : Number(row.id);
};

/** The id of the set with these rows: the stored one, or a new one written now. */
function storeSet(db: Db, set: SetRows): number {
  const hash = answerSetHash(set);
  const found = findByHash(db, hash);
  if (found !== undefined) return found;
  db.prepare('INSERT INTO answer_sets (hash, relations_asked) VALUES (?, ?)').run(hash, set.relationFiles.length > 0 ? 1 : 0);
  const setId = findByHash(db, hash);
  if (setId === undefined) throw new Error('an answer set that was just stored is missing');

  const edge = db.prepare(
    `INSERT INTO answer_set_edges
       (set_id, start_line, start_column, end_line, end_column, name, target_path, target_qualified_name, target_kind,
        target_discriminator, resolver)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const { site, target, resolver } of set.edges) {
    const { startLine, startColumn, endLine, endColumn } = site.span;
    edge.run(
      setId,
      startLine,
      startColumn,
      endLine,
      endColumn,
      site.name,
      target.path,
      target.qualifiedName,
      target.kind,
      target.discriminator ?? '',
      resolver,
    );
  }
  const asked = db.prepare(
    'INSERT INTO answer_set_asked (set_id, start_line, start_column, end_line, end_column, name) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const { span, name } of set.asked) asked.run(setId, span.startLine, span.startColumn, span.endLine, span.endColumn, name);
  const relation = db.prepare(
    `INSERT INTO answer_set_relations
       (set_id, from_qualified_name, from_kind, from_discriminator, to_path, to_qualified_name, to_kind, to_discriminator,
        relation, resolver)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const { from, to, relation: kind, resolver } of set.relations) {
    relation.run(
      setId,
      from.qualifiedName,
      from.kind,
      from.discriminator ?? '',
      to.path,
      to.qualifiedName,
      to.kind,
      to.discriminator ?? '',
      kind,
      resolver,
    );
  }
  return setId;
}

/**
 * Delete, of these sets, those no pointer names, with their rows, and return how many went. Each statement repeats the
 * look, and the caller's transaction or savepoint holds them together, so a set goes whole or not at all.
 */
function deleteUnused(db: Db, setIds: readonly number[]): number {
  const unused = 'NOT EXISTS (SELECT 1 FROM snapshot_answer_sets WHERE set_id = ?)';
  const removeRows = ['answer_set_edges', 'answer_set_asked', 'answer_set_relations'].map((table) =>
    db.prepare(`DELETE FROM ${table} WHERE set_id = ? AND ${unused}`),
  );
  const removeSet = db.prepare(`DELETE FROM answer_sets WHERE id = ? AND ${unused}`);
  let removed = 0;
  for (const setId of setIds) {
    for (const remove of removeRows) remove.run(setId, setId);
    removed += Number(removeSet.run(setId, setId).changes);
  }
  return removed;
}

/**
 * Add rows to the set of one file: read the set the key points at, merge (what it holds wins over an equal key), find or
 * write the set with that content and point the key at it. The set left behind goes when no other pointer names it, so
 * merging one question after another leaves no trail. All or nothing: in the caller's transaction, or in one of its own.
 * Writer connection only.
 */
export function mergeIntoSet(db: Db, key: SetKey, rows: AnswerRows): void {
  checkOwn(key.path, rows);
  db.savepoint('answer_set', () => {
    const previous = pointedSet(db, key);
    const before = previous === undefined ? canonical({}) : rowsOfSet(db, previous, key.path);
    const merged = canonical({
      edges: [...before.edges, ...(rows.edges ?? [])],
      asked: [...before.asked, ...(rows.asked ?? [])],
      relations: [...before.relations, ...(rows.relations ?? [])],
      relationFiles: [...before.relationFiles, ...(rows.relationFiles ?? [])],
    });
    if (isEmpty(merged)) return;
    const next = storeSet(db, merged);
    if (next === previous) return;
    db.prepare('INSERT OR REPLACE INTO snapshot_answer_sets (snapshot, context_id, file_path, set_id) VALUES (?, ?, ?, ?)').run(
      key.snapshot,
      key.contextId,
      key.path,
      next,
    );
    if (previous !== undefined) deleteUnused(db, [previous]);
  });
}

/** What collection needs of an open store; `StoreParts` has it. */
export interface CollectParts {
  readonly writeDb: Db;
  readonly deps: { readonly clock: Pick<Clock, 'now'> };
  readonly settings: { readonly chunkSize: number };
}

/**
 * Delete the sets no pointer of any snapshot and context names, a chunk of `chunkSize` sets in each transaction. After a
 * chunk the call stops when the budget is spent, so a call always does at least one chunk, and the next one goes on: what
 * is deleted is not found again. A set that a question points at after it was picked stays, because every delete repeats
 * the look (T-06-25). Writer connection only.
 */
export function collectAnswerSets(parts: CollectParts, budgetMs: number): { readonly removed: number; readonly complete: boolean } {
  const db = parts.writeDb;
  const { clock } = parts.deps;
  const { chunkSize } = parts.settings;
  const started = clock.now();
  const pick = db.prepare(
    `SELECT id FROM answer_sets WHERE id > ? AND NOT EXISTS (SELECT 1 FROM snapshot_answer_sets WHERE set_id = answer_sets.id)
     ORDER BY id LIMIT ?`,
  );
  let removed = 0;
  let after = 0;
  for (;;) {
    const picked = pick.all(after, chunkSize).map((row) => Number(row.id));
    const last = picked.at(-1);
    if (last === undefined) return { removed, complete: true };
    removed += db.transaction(() => deleteUnused(db, picked));
    after = last;
    if (picked.length < chunkSize) return { removed, complete: true };
    if (clock.now() - started >= budgetMs) return { removed, complete: false };
  }
}

/** The columns of a relation of a set, under the names `resolved_relations` has. */
const RELATION_OF_SET = `p.file_path AS from_path, r.from_qualified_name AS from_qualified_name, r.from_kind AS from_kind,
  r.from_discriminator AS from_discriminator, r.to_path AS to_path, r.to_qualified_name AS to_qualified_name,
  r.to_kind AS to_kind, r.to_discriminator AS to_discriminator, r.relation AS relation, r.resolver AS resolver`;

/**
 * The relations of one snapshot and context that end at a symbol. Parameters: to path, qualified name, kind,
 * discriminator, snapshot, context. The join order is fixed, so the search starts at the index on the target.
 */
export const SET_RELATIONS_TO = `SELECT ${RELATION_OF_SET}
  FROM answer_set_relations r CROSS JOIN snapshot_answer_sets p ON p.set_id = r.set_id
  WHERE r.to_path = ? AND r.to_qualified_name = ? AND r.to_kind = ? AND r.to_discriminator = ? AND p.snapshot = ? AND p.context_id = ?`;

// The reads below start at the one pointer of a file. Parameters: snapshot, context, file path, then what each names.
const AT_FILE = 'p.snapshot = ? AND p.context_id = ? AND p.file_path = ?';
const AT_SITE = (row: string): string =>
  `${row}.start_line = ? AND ${row}.start_column = ? AND ${row}.end_line = ? AND ${row}.end_column = ? AND ${row}.name = ?`;

/** The relations whose `from` is declared in a file, in the order of the key of `resolved_relations`. */
export const SET_RELATIONS_FROM = `SELECT ${RELATION_OF_SET}
  FROM snapshot_answer_sets p CROSS JOIN answer_set_relations r ON r.set_id = p.set_id
  WHERE ${AT_FILE}
  ORDER BY r.from_qualified_name, r.from_kind, r.from_discriminator, r.to_path, r.to_qualified_name, r.to_kind,
           r.to_discriminator, r.relation`;

/** The edges of one site (start line and column, end line and column, name), in target order. */
export const SET_EDGES_AT = `SELECT e.target_path, e.target_qualified_name, e.target_kind, e.target_discriminator, e.resolver
  FROM snapshot_answer_sets p CROSS JOIN answer_set_edges e ON e.set_id = p.set_id
  WHERE ${AT_FILE} AND ${AT_SITE('e')}
  ORDER BY e.target_path, e.target_qualified_name, e.target_kind, e.target_discriminator`;

/** A row when one site is marked as asked. */
export const SET_ASKED_AT = `SELECT 1 AS found
  FROM snapshot_answer_sets p CROSS JOIN answer_set_asked a ON a.set_id = p.set_id
  WHERE ${AT_FILE} AND ${AT_SITE('a')}`;

/** A row when the relations of a file were asked. */
export const SET_RELATIONS_ASKED = `SELECT 1 AS found
  FROM snapshot_answer_sets p CROSS JOIN answer_sets s ON s.id = p.set_id
  WHERE ${AT_FILE} AND s.relations_asked = 1`;

/**
 * False on a store that an earlier build made and no writer of this one has opened: a follower reads such a store from the
 * four earlier tables alone.
 */
export function hasAnswerSets(db: Db): boolean {
  return db.prepare("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'snapshot_answer_sets'").get() !== undefined;
}

/**
 * Every stored answer row of every snapshot, whether it is in a set or in a table of an earlier build, under the columns
 * of that table. Each is a subquery for a `FROM` clause, for what looks at the store from beside the cache: the tests and
 * `scripts/relations-check.ts`.
 */
export const STORED_ROWS = {
  resolved_edges: `(SELECT p.snapshot, p.context_id, p.file_path AS site_path, e.start_line, e.start_column, e.end_line,
      e.end_column, e.name, e.target_path, e.target_qualified_name, e.target_kind, e.target_discriminator, e.resolver
    FROM snapshot_answer_sets p JOIN answer_set_edges e ON e.set_id = p.set_id
    UNION SELECT * FROM resolved_edges)`,
  resolved_asked: `(SELECT p.snapshot, p.context_id, p.file_path AS site_path, a.start_line, a.start_column, a.end_line,
      a.end_column, a.name
    FROM snapshot_answer_sets p JOIN answer_set_asked a ON a.set_id = p.set_id
    UNION SELECT * FROM resolved_asked)`,
  resolved_relations: `(SELECT p.snapshot, p.context_id, ${RELATION_OF_SET}
    FROM snapshot_answer_sets p JOIN answer_set_relations r ON r.set_id = p.set_id
    UNION SELECT * FROM resolved_relations)`,
  relations_asked: `(SELECT p.snapshot, p.context_id, p.file_path
    FROM snapshot_answer_sets p JOIN answer_sets s ON s.id = p.set_id WHERE s.relations_asked = 1
    UNION SELECT * FROM relations_asked)`,
} as const;
