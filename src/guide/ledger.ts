/**
 * The session ledger (ADR 31 decision 9, Proposed): the verdict given for each event, kept on disk so a replayed event
 * is answered the same way after a restart, and the "consulted" marks of `ask`, kept in memory only (decision 2).
 *
 * One file serves every repository of a user and an MCP or CLI caller picks its own event ids, so an id counts only
 * within its repository, session, agent and event kind (`EventKey`).
 *
 * Phase 5 reads the file again, so the table may gain columns but its key may not change without a migration.
 */
import fs from 'node:fs';
import path from 'node:path';

import type { Clock } from '../facts/index.ts';
import { openDatabase } from '../sqlite/index.ts';
import type { Db } from '../sqlite/index.ts';
import type { EventKind, Intent, TellEvent } from './schema.ts';
import type { Verdict } from './verdict.ts';

const SCHEMA_VERSION = 2;

/** The approved sqlite.busyTimeoutMs: how long a write waits while another process holds the file. */
const BUSY_TIMEOUT_MS = 5000;

/**
 * What makes two events the same one. The surface is not part of it: an event of one session gets one verdict whichever
 * surface brings it (ADR 31 decision 7).
 */
export interface EventKey {
  /** The root of the repository's worktree, resolved, so every way to name a directory in it counts as the same. */
  readonly repository: string;
  readonly sessionId: string;
  readonly agentId?: string | undefined;
  readonly kind: EventKind;
  readonly id: string;
}

export function eventKey({ id, kind, session }: TellEvent, repository: string): EventKey {
  return { repository, sessionId: session.session_id, agentId: session.agent_id, kind, id };
}

export interface Ledger {
  get(key: EventKey): Verdict | undefined;
  /** The first verdict stored for an event stays: a later put of the same event changes nothing. */
  put(key: EventKey, verdict: Verdict): void;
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
  const version = (): number => Number(db.pragma('user_version') ?? 0);
  const found = version();
  if (found > SCHEMA_VERSION) {
    throw new Error(`the session ledger has schema version ${String(found)}, newer than this Atlas reads (${String(SCHEMA_VERSION)})`);
  }
  if (found === SCHEMA_VERSION) return;
  db.transaction(() => {
    // Another process may have made the table while this one waited for the write lock.
    if (version() >= SCHEMA_VERSION) return;
    // Version 1 was never released. It kept verdicts by the caller's id alone, so nothing says whose they are.
    db.exec('DROP TABLE IF EXISTS verdicts');
    // `agent_id` is empty for the session's own agent: the event schema refuses an empty one, so the two stay apart.
    db.exec(
      `CREATE TABLE verdicts (repository TEXT NOT NULL, session_id TEXT NOT NULL, agent_id TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
        verdict TEXT NOT NULL, recorded_seq INTEGER NOT NULL, PRIMARY KEY (repository, session_id, agent_id, kind, id))`,
    );
    // Keeps the next number from costing a scan of every verdict so far.
    db.exec('CREATE INDEX verdicts_recorded_seq ON verdicts (recorded_seq)');
    db.pragma('user_version', SCHEMA_VERSION);
  });
}

const columnsOf = ({ repository, sessionId, agentId, kind, id }: EventKey): readonly [string, string, string, string, string] => [
  repository,
  sessionId,
  agentId ?? '',
  kind,
  id,
];

export async function openLedger(options: LedgerOptions): Promise<Ledger> {
  fs.mkdirSync(path.dirname(options.file), { recursive: true, mode: 0o700 });
  const db = await openDatabase(options.file, { timeoutMs: BUSY_TIMEOUT_MS });
  try {
    createSchema(db);
  } catch (error) {
    db.close();
    throw error;
  }

  const read = db.prepare('SELECT verdict FROM verdicts WHERE repository = ? AND session_id = ? AND agent_id = ? AND kind = ? AND id = ?');
  const write = db.prepare(
    `INSERT INTO verdicts (repository, session_id, agent_id, kind, id, verdict, recorded_seq)
      VALUES (?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(recorded_seq), 0) + 1 FROM verdicts)) ON CONFLICT DO NOTHING`,
  );
  const marks = new Map<string, Set<Intent>>();

  return {
    get(key) {
      const stored = read.get(...columnsOf(key))?.verdict;
      return typeof stored === 'string' ? (JSON.parse(stored) as Verdict) : undefined;
    },
    put(key, verdict) {
      write.run(...columnsOf(key), JSON.stringify(verdict));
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
