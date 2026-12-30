/**
 * The resolved-edge cache (STO-04): keys, reads and writes of the compiler's edges, of the asked markers (sites the
 * resolver was asked about, with or without an edge) and of relations. A cached edge or marker is valid for one overlay
 * snapshot (the exact set of path and content-hash pairs) and one resolution context, so nothing is ever invalidated: a
 * content change or another context is a different key and simply misses.
 *
 * The rows are in answer sets (MAP-18, `answer-sets.ts`): one set for each file's answers, stored once for each content
 * (`answerSetHash`) and pointed at by every snapshot that got those answers. A read looks at the snapshot's sets first and
 * then at `resolved_edges`, `resolved_asked`, `resolved_relations` and `relations_asked`, the tables of earlier builds,
 * which hold the rows again for each snapshot. A write goes to the sets only; the earlier tables just lose the rows of
 * snapshots that are gone. Internal; not exported from index.ts.
 */
import { createHash } from 'node:crypto';
import type { RefSiteKey, RelationKind, ResolutionContext, ResolvedEdge, ResolvedRelation, SymbolIdentity } from '../facts/index.ts';
import { DbError } from '../sqlite/index.ts';
import type { Db } from '../sqlite/index.ts';
import {
  SET_ASKED_AT,
  SET_EDGES_AT,
  SET_RELATIONS_ASKED,
  SET_RELATIONS_FROM,
  SET_RELATIONS_TO,
  hasAnswerSets,
  mergeIntoSet,
} from './answer-sets.ts';
import type { AnswerRows, SetEdge, SetRelation } from './answer-sets.ts';

const SEPARATOR = '\u0000';

/**
 * The id of an overlay's contents: the sha256, in hex, of its sorted `path NUL hash NUL` pairs. Two overlays
 * with identical contents have the same id and share cache rows; any path or hash change gives a new id.
 */
export function overlaySnapshotId(pathToHash: ReadonlyMap<string, string>): string {
  const hash = createHash('sha256');
  for (const path of [...pathToHash.keys()].sort()) {
    hash.update(path);
    hash.update(SEPARATOR);
    hash.update(pathToHash.get(path) ?? '');
    hash.update(SEPARATOR);
  }
  return hash.digest('hex');
}

/** The stored form of a resolution context: its id and its config hashes in sorted order, as JSON. */
export function contextKey(context: ResolutionContext): string {
  return JSON.stringify({ id: context.id, configHashes: [...context.configHashes].sort() });
}

/** A string usable as a map key for a reference site: path, the four span numbers and the name. */
export function siteId(site: RefSiteKey): string {
  const { startLine, startColumn, endLine, endColumn } = site.span;
  return [site.path, startLine, startColumn, endLine, endColumn, site.name].join(SEPARATOR);
}

/** One edge as the cache holds it: the repo is the store's own, so it is not stored. */
export interface CachedEdge {
  readonly site: RefSiteKey;
  readonly target: SymbolIdentity;
  /** The id of the resolver that produced the edge, without the `precise:` prefix. */
  readonly resolver: string;
}

/** The row id of a stored resolution context, or undefined when no edge was ever cached under it. */
export function findContextId(db: Db, key: string): number | undefined {
  const row = db.prepare('SELECT id FROM resolution_contexts WHERE ctx = ?').get(key);
  return row === undefined ? undefined : Number(row.id);
}

/** The row id of a resolution context, creating it when new. Writer connection only. */
export function ensureContextId(db: Db, key: string): number {
  db.prepare('INSERT OR IGNORE INTO resolution_contexts (ctx) VALUES (?)').run(key);
  const id = findContextId(db, key);
  if (id === undefined) throw new Error('a resolution context that was just stored is missing');
  return id;
}

const READ_EDGES_SQL = `SELECT target_path, target_qualified_name, target_kind, target_discriminator, resolver
  FROM resolved_edges
  WHERE snapshot = ? AND context_id = ? AND site_path = ? AND start_line = ? AND start_column = ?
    AND end_line = ? AND end_column = ? AND name = ?
  ORDER BY target_path, target_qualified_name, target_kind, target_discriminator`;

/**
 * The cached edges of each requested site under one snapshot and context, keyed by `siteId`. A site with no
 * cached edge is absent from the result.
 */
export function readEdges(
  db: Db,
  snapshot: string,
  contextId: number,
  sites: readonly RefSiteKey[],
  repo: string,
): Map<string, CachedEdge[]> {
  const older = db.prepare(READ_EDGES_SQL);
  const sets = hasAnswerSets(db) ? db.prepare(SET_EDGES_AT) : undefined;
  const found = new Map<string, CachedEdge[]>();
  for (const site of sites) {
    const { startLine, startColumn, endLine, endColumn } = site.span;
    const at = [snapshot, contextId, site.path, startLine, startColumn, endLine, endColumn, site.name] as const;
    const held = sets?.all(...at) ?? [];
    const rows = held.length > 0 ? held : older.all(...at);
    if (rows.length === 0) continue;
    found.set(
      siteId(site),
      rows.map((row) => {
        const discriminator = String(row.target_discriminator);
        const target: SymbolIdentity = {
          repo,
          path: String(row.target_path),
          qualifiedName: String(row.target_qualified_name),
          kind: String(row.target_kind),
          ...(discriminator === '' ? {} : { discriminator }),
        };
        return { site, target, resolver: String(row.resolver) };
      }),
    );
  }
  return found;
}

/**
 * Put answers of one snapshot and context into the sets of their files: an edge and an asked site into that of the site's
 * file, a relation into that of the file that declares its `from`, and the marker of a file into that file's. Each file's
 * set is merged once, and an answer that is stored already changes nothing (two calls that both missed the cache). Writer
 * connection, inside the caller's transaction.
 */
export function writeAnswers(db: Db, snapshot: string, contextId: number, answers: AnswerRows): void {
  const files = new Map<string, { edges: SetEdge[]; asked: RefSiteKey[]; relations: SetRelation[]; relationFiles: string[] }>();
  const of = (path: string) => {
    let own = files.get(path);
    if (own === undefined) {
      own = { edges: [], asked: [], relations: [], relationFiles: [] };
      files.set(path, own);
    }
    return own;
  };
  for (const edge of answers.edges ?? []) of(edge.site.path).edges.push(edge);
  for (const site of answers.asked ?? []) of(site.path).asked.push(site);
  for (const item of answers.relations ?? []) of(item.from.path).relations.push(item);
  for (const file of answers.relationFiles ?? []) of(file).relationFiles.push(file);
  for (const [path, rows] of files) mergeIntoSet(db, { snapshot, contextId, path }, rows);
}

/** Store edges under one snapshot and context. */
export function writeEdges(db: Db, snapshot: string, contextId: number, edges: readonly ResolvedEdge[]): void {
  writeAnswers(db, snapshot, contextId, { edges });
}

/** The snapshot ids of every live overlay, read from the stored overlay rows. */
export function liveSnapshotIds(db: Db): Set<string> {
  const ids = new Set<string>();
  const files = db.prepare('SELECT path, hash FROM overlay_files WHERE worktree = ?');
  for (const overlay of db.prepare('SELECT worktree FROM overlays WHERE dropped = 0').all()) {
    const pairs = new Map<string, string>();
    for (const row of files.all(String(overlay.worktree))) pairs.set(String(row.path), String(row.hash));
    ids.add(overlaySnapshotId(pairs));
  }
  return ids;
}

const READ_ASKED_SQL = `SELECT 1 AS found
  FROM resolved_asked
  WHERE snapshot = ? AND context_id = ? AND site_path = ? AND start_line = ? AND start_column = ?
    AND end_line = ? AND end_column = ? AND name = ?`;

/**
 * The sites, among `sites`, that were asked of the resolver under one snapshot and context, as a set of
 * `siteId`s. An asked site is settled: the resolver said what it had (an edge, or nothing) and is not asked
 * again. A table that can not be read (a store from a build that predates it, opened without write access)
 * counts as no markers: the worst outcome is asking again, never a failed read.
 */
export function readAsked(db: Db, snapshot: string, contextId: number, sites: readonly RefSiteKey[]): Set<string> {
  const found = new Set<string>();
  try {
    const older = db.prepare(READ_ASKED_SQL);
    const sets = hasAnswerSets(db) ? db.prepare(SET_ASKED_AT) : undefined;
    for (const site of sites) {
      const { startLine, startColumn, endLine, endColumn } = site.span;
      const at = [snapshot, contextId, site.path, startLine, startColumn, endLine, endColumn, site.name] as const;
      if (sets?.get(...at) !== undefined || older.get(...at) !== undefined) found.add(siteId(site));
    }
  } catch (error) {
    if (!(error instanceof DbError)) throw error;
    found.clear();
  }
  return found;
}

/** Mark sites as asked under one snapshot and context. */
export function writeAsked(db: Db, snapshot: string, contextId: number, sites: readonly RefSiteKey[]): void {
  writeAnswers(db, snapshot, contextId, { asked: sites });
}

/**
 * Delete the rows of the earlier tables, and the pointers at answer sets, of every snapshot that no live overlay has any
 * more. All rows of one snapshot go together, so a marker never outlives the answers it describes. With `spent`, the call
 * stops after a snapshot when it says so and returns false; a later call goes on. A set that no snapshot points at any
 * more stays here: the upkeep removes it (`collectAnswerSets`), and until then an answer with the same content points at
 * it again. Call it inside a transaction, with `live` read in the same one.
 */
export function pruneEdges(db: Db, live: ReadonlySet<string>, spent: () => boolean = () => false): boolean {
  const tables = ['resolved_edges', 'resolved_asked', 'resolved_relations', 'relations_asked', 'snapshot_answer_sets'];
  const gone = new Set<string>();
  for (const table of tables) {
    for (const row of db.prepare(`SELECT DISTINCT snapshot FROM ${table}`).all()) {
      const snapshot = String(row.snapshot);
      if (!live.has(snapshot)) gone.add(snapshot);
    }
  }
  const removes = tables.map((table) => db.prepare(`DELETE FROM ${table} WHERE snapshot = ?`));
  let left = gone.size;
  for (const snapshot of gone) {
    for (const remove of removes) remove.run(snapshot);
    left -= 1;
    if (left > 0 && spent()) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------------------------------------
// Relations (plan 03-25): extends, implements and overrides, cached like edges and settled per file.
// ---------------------------------------------------------------------------------------------------------

/** One relation as the cache holds it: the repo is the store's own, so it is not stored. */
export interface CachedRelation {
  readonly from: SymbolIdentity;
  readonly to: SymbolIdentity;
  readonly relation: RelationKind;
  /** The id of the resolver that produced the relation, without the `precise:` prefix. */
  readonly resolver: string;
}

const RELATION_COLUMNS = `from_path, from_qualified_name, from_kind, from_discriminator,
  to_path, to_qualified_name, to_kind, to_discriminator, relation, resolver`;

function endpointOf(repo: string, row: Record<string, unknown>, side: 'from' | 'to'): SymbolIdentity {
  const discriminator = String(row[`${side}_discriminator`]);
  return {
    repo,
    path: String(row[`${side}_path`]),
    qualifiedName: String(row[`${side}_qualified_name`]),
    kind: String(row[`${side}_kind`]),
    ...(discriminator === '' ? {} : { discriminator }),
  };
}

function relationOf(repo: string, row: Record<string, unknown>): CachedRelation {
  return {
    from: endpointOf(repo, row, 'from'),
    to: endpointOf(repo, row, 'to'),
    relation: String(row.relation) as RelationKind,
    resolver: String(row.resolver),
  };
}

const relationId = ({ from, to, relation }: CachedRelation): string =>
  [from.path, from.qualifiedName, from.kind, from.discriminator ?? '', to.path, to.qualifiedName, to.kind, to.discriminator ?? '', relation].join(SEPARATOR);

/** What the sets hold, then what only the earlier table holds: one relation once. */
function joined(fromSets: CachedRelation[], older: CachedRelation[]): CachedRelation[] {
  if (fromSets.length === 0) return older;
  const known = new Set(fromSets.map(relationId));
  return [...fromSets, ...older.filter((item) => !known.has(relationId(item)))];
}

/** The cached relations whose `to` is `target`, under one snapshot and context. A store that cannot read the tables has none. */
export function readRelationsTo(db: Db, snapshot: string, contextId: number, target: SymbolIdentity, repo: string): CachedRelation[] {
  try {
    const to = [target.path, target.qualifiedName, target.kind, target.discriminator ?? ''] as const;
    const older = db
      .prepare(
        `SELECT ${RELATION_COLUMNS} FROM resolved_relations
         WHERE snapshot = ? AND context_id = ? AND to_path = ? AND to_qualified_name = ? AND to_kind = ? AND to_discriminator = ?`,
      )
      .all(snapshot, contextId, ...to);
    const sets = hasAnswerSets(db) ? db.prepare(SET_RELATIONS_TO).all(...to, snapshot, contextId) : [];
    return joined(sets.map((row) => relationOf(repo, row)), older.map((row) => relationOf(repo, row)));
  } catch (error) {
    if (!(error instanceof DbError)) throw error;
    return [];
  }
}

/** The cached relations whose `from` is declared in `filePath`, under one snapshot and context. */
export function readRelationsFrom(db: Db, snapshot: string, contextId: number, filePath: string, repo: string): CachedRelation[] {
  try {
    const older = db
      .prepare(`SELECT ${RELATION_COLUMNS} FROM resolved_relations WHERE snapshot = ? AND context_id = ? AND from_path = ?`)
      .all(snapshot, contextId, filePath);
    const sets = hasAnswerSets(db) ? db.prepare(SET_RELATIONS_FROM).all(snapshot, contextId, filePath) : [];
    return joined(sets.map((row) => relationOf(repo, row)), older.map((row) => relationOf(repo, row)));
  } catch (error) {
    if (!(error instanceof DbError)) throw error;
    return [];
  }
}

/**
 * The files, among `files`, whose relations were asked of the resolver under one snapshot and context. A table that can not
 * be read counts as no markers: the worst outcome is asking again, never a failed read.
 */
export function readRelationsAsked(db: Db, snapshot: string, contextId: number, files: readonly string[]): Set<string> {
  const found = new Set<string>();
  try {
    const older = db.prepare('SELECT 1 AS found FROM relations_asked WHERE snapshot = ? AND context_id = ? AND file_path = ?');
    const sets = hasAnswerSets(db) ? db.prepare(SET_RELATIONS_ASKED) : undefined;
    for (const file of files) {
      if (sets?.get(snapshot, contextId, file) !== undefined || older.get(snapshot, contextId, file) !== undefined) found.add(file);
    }
  } catch (error) {
    if (!(error instanceof DbError)) throw error;
    found.clear();
  }
  return found;
}

/** Store relations under one snapshot and context. */
export function writeRelations(db: Db, snapshot: string, contextId: number, relations: readonly ResolvedRelation[]): void {
  writeAnswers(db, snapshot, contextId, { relations });
}

/** Mark files as asked under one snapshot and context. */
export function writeRelationsAsked(db: Db, snapshot: string, contextId: number, files: readonly string[]): void {
  writeAnswers(db, snapshot, contextId, { relationFiles: files });
}
