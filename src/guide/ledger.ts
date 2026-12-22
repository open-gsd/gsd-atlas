/**
 * The session ledger (ADR 31 decision 9, Proposed): the verdict given for each event id, kept on disk so a replayed
 * event is answered the same way after a restart, and the "consulted" marks of `ask`, kept in memory only (decision 2).
 *
 * Phase 5 reads the file again, so the table may gain columns but its key may not change without a migration.
 */
import fs from 'node:fs';
import path from 'node:path';

import type { Clock } from '../facts/index.ts';
import { openDatabase } from '../sqlite/index.ts';
import type { Db } from '../sqlite/index.ts';
import type { EventKind, Intent } from './schema.ts';
import type { Verdict } from './verdict.ts';

const SCHEMA_VERSION = 1;

/** The approved sqlite.busyTimeoutMs: how long a write waits while another process holds the file. */
const BUSY_TIMEOUT_MS = 5000;

export interface Ledger {
  get(id: string): Verdict | undefined;
  /** The first verdict stored for an id stays: a later put of the same id changes nothing. */
  put(id: string, kind: EventKind, verdict: Verdict): void;
  markConsulted(sessionId: string, intent: Intent): void;
  /** The intents a session has asked, in the order it first asked each. */
  consulted(sessionId: string): readonly Intent[];
  close(): void;
}

export interface LedgerOptions {
  readonly file: string;
  /** Not read yet: verdicts are ordered by `recorded_seq`, not by time. */
  readonly clock: Clock;
}

function createSchema(db: Db): void {
  const found = Number(db.pragma('user_version') ?? 0);
  if (found > SCHEMA_VERSION) {
    throw new Error(`the session ledger has schema version ${String(found)}, newer than this Atlas reads (${String(SCHEMA_VERSION)})`);
  }
  if (found === SCHEMA_VERSION) return;
  db.transaction(() => {
    db.exec('CREATE TABLE IF NOT EXISTS verdicts (id TEXT PRIMARY KEY, kind TEXT NOT NULL, verdict TEXT NOT NULL, recorded_seq INTEGER NOT NULL)');
    // Keeps the next number from costing a scan of every verdict so far.
    db.exec('CREATE INDEX IF NOT EXISTS verdicts_recorded_seq ON verdicts (recorded_seq)');
    db.pragma('user_version', SCHEMA_VERSION);
  });
}

export async function openLedger(options: LedgerOptions): Promise<Ledger> {
  fs.mkdirSync(path.dirname(options.file), { recursive: true, mode: 0o700 });
  const db = await openDatabase(options.file, { timeoutMs: BUSY_TIMEOUT_MS });
  try {
    createSchema(db);
  } catch (error) {
    db.close();
    throw error;
  }

  const read = db.prepare('SELECT verdict FROM verdicts WHERE id = ?');
  const write = db.prepare(
    'INSERT INTO verdicts (id, kind, verdict, recorded_seq) VALUES (?, ?, ?, (SELECT COALESCE(MAX(recorded_seq), 0) + 1 FROM verdicts)) ON CONFLICT (id) DO NOTHING',
  );
  const marks = new Map<string, Set<Intent>>();

  return {
    get(id) {
      const stored = read.get(id)?.verdict;
      return typeof stored === 'string' ? (JSON.parse(stored) as Verdict) : undefined;
    },
    put(id, kind, verdict) {
      write.run(id, kind, JSON.stringify(verdict));
    },
    markConsulted(sessionId, intent) {
      const intents = marks.get(sessionId) ?? new Set<Intent>();
      marks.set(sessionId, intents.add(intent));
    },
    consulted: (sessionId) => [...(marks.get(sessionId) ?? [])],
    close() {
      db.close();
    },
  };
}
