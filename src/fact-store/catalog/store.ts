/**
 * The SDK Catalog's database (SDK-01; ADR 33, Proposed): one file per user, apart from every repository's store, since
 * rules must work in a repository nobody has built. Reading it never waits for a writer (WAL), and opening a file that
 * already has its tables writes nothing to them.
 */
import fs from 'node:fs';
import path from 'node:path';

import { openDatabase } from '../../sqlite/index.ts';
import type { Db, OpenOptions, Row } from '../../sqlite/index.ts';
import { SchemaTooNew } from '../errors.ts';
import type { Catalog, SdkRecord, SdkSymbolRow } from './types.ts';

const SCHEMA_VERSION = 1;

/** The approved sqlite.busyTimeoutMs: how long a write waits while another process holds the file. */
const BUSY_TIMEOUT_MS = 5000;

const CHANGES = ['added', 'deprecated', 'removed'] as const;

export const catalogFile = (cacheRoot: string): string => path.join(cacheRoot, 'catalog', 'catalog.db');

function createSchema(db: Db): void {
  const version = (): number => Number(db.pragma('user_version') ?? 0);
  if (version() > SCHEMA_VERSION) throw new SchemaTooNew('that wrote the SDK catalog');
  if (version() === SCHEMA_VERSION) return;
  db.transaction(() => {
    // Another process may have made the tables while this one waited for the write lock.
    if (version() >= SCHEMA_VERSION) return;
    db.exec(
      `CREATE TABLE sdks (id TEXT PRIMARY KEY, platform TEXT NOT NULL, version TEXT NOT NULL, build TEXT, variant TEXT,
         source_url TEXT NOT NULL, read_at TEXT NOT NULL, etag TEXT, content_sha256 TEXT NOT NULL);
       CREATE TABLE sdk_symbols (sdk TEXT NOT NULL, key TEXT NOT NULL, kind TEXT NOT NULL, declaration TEXT, stability TEXT,
         stability_from TEXT, note TEXT, replacement TEXT, source_url TEXT NOT NULL, privacy_reason TEXT,
         PRIMARY KEY (sdk, key)) WITHOUT ROWID;
       CREATE TABLE sdk_availability (sdk TEXT NOT NULL, key TEXT NOT NULL, change TEXT NOT NULL, position INTEGER NOT NULL,
         version TEXT NOT NULL, PRIMARY KEY (sdk, key, change, position)) WITHOUT ROWID;`,
    );
    db.pragma('user_version', SCHEMA_VERSION);
  });
}

const optional = (value: Row[string] | undefined): string | null => (typeof value === 'string' ? value : null);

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

function catalogOver(db: Db): Catalog {
  const sdkRows = db.prepare('SELECT * FROM sdks WHERE platform = ? ORDER BY id');
  const symbolRow = db.prepare('SELECT * FROM sdk_symbols WHERE sdk = ? AND key = ?');
  const availability = db.prepare('SELECT change, version FROM sdk_availability WHERE sdk = ? AND key = ? ORDER BY change, position');
  const moduleKeys = db.prepare(
    `SELECT DISTINCT s.key AS key FROM sdk_symbols s JOIN sdks d ON d.id = s.sdk
      WHERE d.platform = ? AND s.kind = 'module' ORDER BY s.key`,
  );
  const removeSdk = db.prepare('DELETE FROM sdks WHERE id = ?');
  const removeSymbols = db.prepare('DELETE FROM sdk_symbols WHERE sdk = ?');
  const removeAvailability = db.prepare('DELETE FROM sdk_availability WHERE sdk = ?');
  const putSdk = db.prepare(
    `INSERT INTO sdks (id, platform, version, build, variant, source_url, read_at, etag, content_sha256)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const putSymbol = db.prepare(
    `INSERT INTO sdk_symbols (sdk, key, kind, declaration, stability, stability_from, note, replacement, source_url, privacy_reason)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const putAvailability = db.prepare('INSERT INTO sdk_availability (sdk, key, change, position, version) VALUES (?, ?, ?, ?, ?)');

  return {
    replaceSdk(sdk, rows) {
      db.transaction(() => {
        removeAvailability.run(sdk.id);
        removeSymbols.run(sdk.id);
        removeSdk.run(sdk.id);
        putSdk.run(sdk.id, sdk.platform, sdk.version, sdk.build, sdk.variant, sdk.sourceUrl, sdk.readAt, sdk.etag, sdk.contentSha256);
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

    sdks: (platform) => sdkRows.all(platform).map(sdkOf),

    symbol(sdkId, key) {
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
    },

    modules: (platform) => moduleKeys.all(platform).map((row) => String(row.key).replace(/^node:/, '')),

    // Not yet written: the RED state of plan 05-11.
    removeSdk() {},
    symbolAcross: () => [],
    replaceRules() {},
    rules: () => [],
    markStale() {},
    putFamilies() {},
    families: () => [],
    putMemoryLinks() {},
    memoryLinks: () => [],
    source: () => undefined,
    putSource() {},

    close() {
      db.close();
    },
  };
}
