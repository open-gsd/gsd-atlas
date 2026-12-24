/**
 * The catalog's database (SDK-01, FOUND-06; ADR 33 and ADR 7, both Proposed): one file per user, apart from every
 * repository's store, since rules must work in a repository nobody has built. It holds the SDK facts, the rules with
 * their scope, the memory links and the sources they were read from. Reading it never waits for a writer (WAL), and
 * opening a file that already has its tables writes nothing to them.
 */
import fs from 'node:fs';
import path from 'node:path';

import { openDatabase } from '../../sqlite/index.ts';
import type { Db, OpenOptions, Row } from '../../sqlite/index.ts';
import { SchemaTooNew } from '../errors.ts';
import type {
  Catalog,
  MemoryLink,
  RuleApprovedWay,
  RuleCheckData,
  RuleClass,
  RuleFamilyRow,
  RuleRow,
  RuleScope,
  RuleStatus,
  SdkRecord,
  SdkSymbolRow,
} from './types.ts';

/** Raised only by a change that needs a rebuild: a new table is created where it is missing, under the same number. */
const SCHEMA_VERSION = 1;

/** The approved sqlite.busyTimeoutMs: how long a write waits while another process holds the file. */
const BUSY_TIMEOUT_MS = 5000;

const CHANGES = ['added', 'deprecated', 'removed'] as const;
const RULE_CLASSES: readonly string[] = ['exact_fact', 'prose_interpreted', 'authored'] satisfies readonly RuleClass[];
const RULE_STATUSES: readonly string[] = ['draft', 'stable', 'deprecated'] satisfies readonly RuleStatus[];

const TABLES = ['sdks', 'sdk_symbols', 'sdk_availability', 'rule_families', 'rules', 'memory_links', 'sources'];

/** Every statement creates only what is missing, so a file of an earlier build gains the tables it does not have. */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS sdks (id TEXT PRIMARY KEY, platform TEXT NOT NULL, version TEXT NOT NULL, build TEXT, variant TEXT,
  source_url TEXT NOT NULL, read_at TEXT NOT NULL, etag TEXT, content_sha256 TEXT NOT NULL, parser INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sdk_symbols (sdk TEXT NOT NULL, key TEXT NOT NULL, kind TEXT NOT NULL, declaration TEXT, stability TEXT,
  stability_from TEXT, note TEXT, replacement TEXT, source_url TEXT NOT NULL, privacy_reason TEXT,
  PRIMARY KEY (sdk, key)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS sdk_availability (sdk TEXT NOT NULL, key TEXT NOT NULL, change TEXT NOT NULL, position INTEGER NOT NULL,
  version TEXT NOT NULL, PRIMARY KEY (sdk, key, change, position)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS rule_families (id TEXT PRIMARY KEY, title TEXT NOT NULL, platforms TEXT NOT NULL, approved_way TEXT,
  class TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS rules (scope TEXT NOT NULL, id TEXT NOT NULL, class TEXT NOT NULL, status TEXT NOT NULL, rule_check TEXT,
  approved_way TEXT, source TEXT NOT NULL, verified_by TEXT, verified_at TEXT, content_sha256 TEXT NOT NULL,
  stale INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (scope, id)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS memory_links (repo TEXT NOT NULL, record TEXT NOT NULL, target_kind TEXT NOT NULL, target TEXT NOT NULL,
  link TEXT NOT NULL, PRIMARY KEY (repo, record, target_kind, target)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS memory_links_by_target ON memory_links (repo, target);
CREATE TABLE IF NOT EXISTS sources (url TEXT PRIMARY KEY, etag TEXT, read_at TEXT, sha256 TEXT, last_failure TEXT) WITHOUT ROWID;
`;

export const catalogFile = (cacheRoot: string): string => path.join(cacheRoot, 'catalog', 'catalog.db');

/**
 * A column that a file of an earlier build lacks. It has a default, so that such a build can go on writing the file, and
 * what it writes says that no parser version was recorded.
 */
const hasParser = (db: Db): boolean => db.prepare("SELECT 1 FROM pragma_table_info('sdks') WHERE name = 'parser'").get() !== undefined;

function createSchema(db: Db): void {
  const version = (): number => Number(db.pragma('user_version') ?? 0);
  const refuseNewer = (): void => {
    if (version() > SCHEMA_VERSION) throw new SchemaTooNew('that wrote the SDK catalog');
  };
  refuseNewer();
  // A read, so that opening a complete file never takes the write lock.
  const present = db
    .prepare(`SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN (${TABLES.map(() => '?').join(', ')})`)
    .get(...TABLES);
  if (version() === SCHEMA_VERSION && Number(present?.n) === TABLES.length && hasParser(db)) return;
  db.transaction(() => {
    // A newer build may have written the file while this one waited for the write lock.
    refuseNewer();
    db.exec(SCHEMA);
    // Looked at inside the transaction: another process may have added it while this one waited.
    if (!hasParser(db)) db.exec('ALTER TABLE sdks ADD COLUMN parser INTEGER NOT NULL DEFAULT 0');
    db.pragma('user_version', SCHEMA_VERSION);
  });
}

const optional = (value: Row[string] | undefined): string | null => (typeof value === 'string' ? value : null);
const jsonOrNull = (value: unknown): string | null => (value === null ? null : JSON.stringify(value));

/** What a JSON column holds: null for SQL NULL, and undefined when the text is not JSON. */
function fromJson(value: Row[string] | undefined): unknown {
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isStrings = (value: unknown): value is readonly string[] => Array.isArray(value) && value.every((item) => typeof item === 'string');
const isCheck = (value: unknown): value is RuleCheckData | null => value === null || (isRecord(value) && typeof value['kind'] === 'string');
const isApprovedWay = (value: unknown): value is RuleApprovedWay | null =>
  value === null || (isRecord(value) && typeof value['text'] === 'string' && (value['example'] === undefined || typeof value['example'] === 'string'));

const sdkOf = (row: Row): SdkRecord => ({
  id: String(row.id),
  platform: String(row.platform),
  version: String(row.version),
  build: optional(row.build),
  variant: optional(row.variant),
  sourceUrl: String(row.source_url),
  readAt: String(row.read_at),
  etag: optional(row.etag),
  contentSha256: String(row.content_sha256),
  ...(Number(row.parser) > 0 ? { parser: Number(row.parser) } : {}),
});

/** The rule of a row, or undefined when the row does not have the shape of one. */
function ruleOf(scope: RuleScope, row: Row): RuleRow | undefined {
  const check = fromJson(row.rule_check);
  const approvedWay = fromJson(row.approved_way);
  const ruleClass = String(row.class);
  const status = String(row.status);
  if (!isCheck(check) || !isApprovedWay(approvedWay) || !RULE_CLASSES.includes(ruleClass) || !RULE_STATUSES.includes(status)) return undefined;
  return {
    scope,
    id: String(row.id),
    class: ruleClass as RuleClass,
    status: status as RuleStatus,
    check,
    approvedWay,
    source: String(row.source),
    verifiedBy: optional(row.verified_by),
    verifiedAt: optional(row.verified_at),
    contentSha256: String(row.content_sha256),
    stale: row.stale === 1,
  };
}

function familyOf(row: Row): RuleFamilyRow | undefined {
  const platforms = fromJson(row.platforms);
  const approvedWay = fromJson(row.approved_way);
  const ruleClass = String(row.class);
  if (!isStrings(platforms) || !isApprovedWay(approvedWay) || !RULE_CLASSES.includes(ruleClass)) return undefined;
  return { id: String(row.id), title: String(row.title), platforms, approvedWay, class: ruleClass as RuleClass };
}

const linkOf = (row: Row): MemoryLink => ({
  record: String(row.record),
  targetKind: String(row.target_kind),
  target: String(row.target),
  link: String(row.link),
});

export async function openCatalog(options: { readonly file: string; readonly driver?: OpenOptions['driver'] }): Promise<Catalog> {
  fs.mkdirSync(path.dirname(options.file), { recursive: true, mode: 0o700 });
  const db = await openDatabase(options.file, {
    timeoutMs: BUSY_TIMEOUT_MS,
    ...(options.driver === undefined ? {} : { driver: options.driver }),
  });
  try {
    createSchema(db);
    return catalogOver(db);
  } catch (error) {
    db.close();
    throw error;
  }
}

/** Reads of more than one statement see one moment. A savepoint takes no write lock, so no writer is waited for. */
const atOneMoment = <T>(db: Db, read: () => T): T => db.savepoint('catalog_read', read);

function sdkTables(db: Db) {
  const sdkRows = db.prepare('SELECT * FROM sdks WHERE platform = ? ORDER BY id');
  const symbolRow = db.prepare('SELECT * FROM sdk_symbols WHERE sdk = ? AND key = ?');
  const availability = db.prepare('SELECT change, version FROM sdk_availability WHERE sdk = ? AND key = ? ORDER BY change, position');
  const moduleKeys = db.prepare(
    `SELECT DISTINCT s.key AS key FROM sdk_symbols s JOIN sdks d ON d.id = s.sdk
      WHERE d.platform = ? AND s.kind = 'module' ORDER BY s.key`,
  );
  const countSymbols = db.prepare('SELECT count(*) AS n FROM sdk_symbols WHERE sdk = ?');
  const countKind = db.prepare('SELECT count(*) AS n FROM sdk_symbols WHERE sdk = ? AND kind = ?');
  const removeRecord = db.prepare('DELETE FROM sdks WHERE id = ?');
  const removeSymbols = db.prepare('DELETE FROM sdk_symbols WHERE sdk = ?');
  const removeAvailability = db.prepare('DELETE FROM sdk_availability WHERE sdk = ?');
  const putSdk = db.prepare(
    `INSERT INTO sdks (id, platform, version, build, variant, source_url, read_at, etag, content_sha256, parser)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const putSymbol = db.prepare(
    `INSERT INTO sdk_symbols (sdk, key, kind, declaration, stability, stability_from, note, replacement, source_url, privacy_reason)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const putAvailability = db.prepare('INSERT INTO sdk_availability (sdk, key, change, position, version) VALUES (?, ?, ?, ?, ?)');

  const drop = (sdkId: string): void => {
    removeAvailability.run(sdkId);
    removeSymbols.run(sdkId);
    removeRecord.run(sdkId);
  };
  const sdks = (platform: string): SdkRecord[] => sdkRows.all(platform).map(sdkOf);
  const readSymbol = (sdkId: string, key: string): SdkSymbolRow | undefined => {
    const row = symbolRow.get(sdkId, key);
    if (row === undefined) return undefined;
    const changes = availability.all(sdkId, key);
    const versions = (change: (typeof CHANGES)[number]): string[] =>
      changes.filter((entry) => entry.change === change).map((entry) => String(entry.version));
    const from = row.stability_from;
    return {
      key: String(row.key),
      kind: String(row.kind),
      declaration: optional(row.declaration),
      stability: optional(row.stability),
      stabilityFrom: from === 'own' || from === 'class' || from === 'page' ? from : null,
      note: optional(row.note),
      replacement: optional(row.replacement),
      added: versions('added'),
      deprecated: versions('deprecated'),
      removed: versions('removed'),
      sourceUrl: String(row.source_url),
      privacyReason: optional(row.privacy_reason),
    };
  };

  return {
    replaceSdk(sdk, rows) {
      db.transaction(() => {
        drop(sdk.id);
        putSdk.run(sdk.id, sdk.platform, sdk.version, sdk.build, sdk.variant, sdk.sourceUrl, sdk.readAt, sdk.etag, sdk.contentSha256, sdk.parser ?? 0);
        const written = new Set<string>();
        for (const row of rows) {
          if (written.has(row.key)) continue;
          written.add(row.key);
          putSymbol.run(
            sdk.id,
            row.key,
            row.kind,
            row.declaration,
            row.stability,
            row.stabilityFrom,
            row.note,
            row.replacement,
            row.sourceUrl,
            row.privacyReason,
          );
          for (const change of CHANGES) row[change].forEach((version, position) => putAvailability.run(sdk.id, row.key, change, position, version));
        }
      });
    },
    removeSdk: (sdkId) => db.transaction(() => drop(sdkId)),
    sdks,
    symbol: (sdkId, key) => atOneMoment(db, () => readSymbol(sdkId, key)),
    symbolCount: (sdkId, kind) => Number((kind === undefined ? countSymbols.get(sdkId) : countKind.get(sdkId, kind))?.n ?? 0),
    symbolAcross: (platform, key) => atOneMoment(db, () => sdks(platform).map((sdk) => ({ sdk, symbol: readSymbol(sdk.id, key) }))),
    modules: (platform) => moduleKeys.all(platform).map((row) => String(row.key).replace(/^node:/, '')),
  } satisfies Partial<Catalog>;
}

function ruleTables(db: Db) {
  const scopeRows = db.prepare('SELECT * FROM rules WHERE scope = ? ORDER BY id');
  const removeScope = db.prepare('DELETE FROM rules WHERE scope = ?');
  const putRule = db.prepare(
    `INSERT INTO rules (scope, id, class, status, rule_check, approved_way, source, verified_by, verified_at, content_sha256, stale)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const setStale = db.prepare('UPDATE rules SET stale = ? WHERE scope = ?');
  const familyRows = db.prepare('SELECT * FROM rule_families ORDER BY id');
  const putFamily = db.prepare('INSERT OR REPLACE INTO rule_families (id, title, platforms, approved_way, class) VALUES (?, ?, ?, ?, ?)');

  return {
    replaceRules(scope, rows) {
      db.transaction(() => {
        removeScope.run(scope);
        const written = new Set<string>();
        for (const row of rows) {
          // The caller builds the scope; a row cannot carry itself into the rules of another one.
          if (row.scope !== scope) throw new Error('a rule of another scope cannot be written to this one');
          if (written.has(row.id)) continue;
          written.add(row.id);
          putRule.run(
            scope,
            row.id,
            row.class,
            row.status,
            jsonOrNull(row.check),
            jsonOrNull(row.approvedWay),
            row.source,
            row.verifiedBy,
            row.verifiedAt,
            row.contentSha256,
            row.stale ? 1 : 0,
          );
        }
      });
    },
    rules: (scopes) =>
      atOneMoment(db, () => [...new Set(scopes)].flatMap((scope) => scopeRows.all(scope).flatMap((row) => ruleOf(scope, row) ?? []))),
    markStale(scope, stale) {
      setStale.run(stale ? 1 : 0, scope);
    },
    putFamilies(rows) {
      db.transaction(() => {
        for (const row of rows) putFamily.run(row.id, row.title, JSON.stringify(row.platforms), jsonOrNull(row.approvedWay), row.class);
      });
    },
    families: () => familyRows.all().flatMap((row) => familyOf(row) ?? []),
  } satisfies Partial<Catalog>;
}

function linkAndSourceTables(db: Db) {
  const repoLinks = db.prepare('SELECT * FROM memory_links WHERE repo = ? ORDER BY record, target_kind, target');
  const targetLinks = db.prepare('SELECT * FROM memory_links WHERE repo = ? AND target = ? ORDER BY record, target_kind, target');
  const putLink = db.prepare('INSERT OR REPLACE INTO memory_links (repo, record, target_kind, target, link) VALUES (?, ?, ?, ?, ?)');
  const sourceRow = db.prepare('SELECT * FROM sources WHERE url = ?');
  const putSourceRow = db.prepare('INSERT OR REPLACE INTO sources (url, etag, read_at, sha256, last_failure) VALUES (?, ?, ?, ?, ?)');

  return {
    putMemoryLinks(repo, links) {
      db.transaction(() => {
        for (const link of links) putLink.run(repo, link.record, link.targetKind, link.target, link.link);
      });
    },
    memoryLinks: (repo, target) => (target === undefined ? repoLinks.all(repo) : targetLinks.all(repo, target)).map(linkOf),
    source(url) {
      const row = sourceRow.get(url);
      if (row === undefined) return undefined;
      return {
        url: String(row.url),
        etag: optional(row.etag),
        readAt: optional(row.read_at),
        sha256: optional(row.sha256),
        lastFailure: optional(row.last_failure),
      };
    },
    putSource(row) {
      putSourceRow.run(row.url, row.etag, row.readAt, row.sha256, row.lastFailure);
    },
  } satisfies Partial<Catalog>;
}

const catalogOver = (db: Db): Catalog => ({
  ...sdkTables(db),
  ...ruleTables(db),
  ...linkAndSourceTables(db),
  close() {
    db.close();
  },
});
