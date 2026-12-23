/**
 * The session ledger (ADR 31 decision 9, Proposed): the verdict given for each event, kept on disk so a replayed event
 * is answered the same way after a restart; what a session was already redirected for; and the "consulted" marks of
 * `ask`, kept in memory only (decision 2).
 *
 * One file serves every repository of a user and an MCP or CLI caller picks its own event ids, so an id counts only
 * within its repository, session, agent and event kind (`EventKey`). Counts leave the agent out, so work handed to a
 * subagent is not a fresh start.
 *
 * The file is on people's machines. A later schema adds a step to `STEPS` that keeps every row, and no table's key may
 * change without such a step. An older Atlas refuses a file a newer one has upgraded.
 */
import fs from 'node:fs';
import path from 'node:path';

import type { Clock } from '../facts/index.ts';
import { openDatabase } from '../sqlite/index.ts';
import type { Db } from '../sqlite/index.ts';
import type { EventKind, Intent, TellEvent } from './schema.ts';
import type { Verdict } from './verdict.ts';

const SCHEMA_VERSION = 3;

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

/** What one redirect was for. The target is the file, as its path from the worktree root. */
export interface Redirected {
  readonly rule: string;
  readonly target: string;
}

/** How often a session was redirected for one rule: on one target, and on any target. */
export interface Repeats {
  readonly target: number;
  readonly rule: number;
}

export interface Ledger {
  get(key: EventKey): Verdict | undefined;
  /** `settle` for a verdict that redirects nothing. */
  put(key: EventKey, verdict: Verdict): void;
  /**
   * Stores the event's verdict and counts what it redirected, both or neither. The first verdict stored for an event
   * stays: settling the same event again changes and counts nothing. One event counts a rule and target once.
   */
  settle(key: EventKey, verdict: Verdict, redirected: readonly Redirected[]): void;
  repeats(repository: string, sessionId: string, rule: string, target: string): Repeats;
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

/** Version 1 was never released. It kept verdicts by the caller's id alone, so nothing says whose they are. */
function createVerdicts(db: Db): void {
  db.exec('DROP TABLE IF EXISTS verdicts');
  // `agent_id` is empty for the session's own agent: the event schema refuses an empty one, so the two stay apart.
  db.exec(
    `CREATE TABLE verdicts (repository TEXT NOT NULL, session_id TEXT NOT NULL, agent_id TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
      verdict TEXT NOT NULL, recorded_seq INTEGER NOT NULL, PRIMARY KEY (repository, session_id, agent_id, kind, id))`,
  );
  // Keeps the next number from costing a scan of every verdict so far.
  db.exec('CREATE INDEX verdicts_recorded_seq ON verdicts (recorded_seq)');
}

/** Only creates tables: the verdicts of a version 2 file must still answer their replayed events. */
function addSessionRecords(db: Db): void {
  db.exec(
    `CREATE TABLE redirects (repository TEXT NOT NULL, session_id TEXT NOT NULL, rule TEXT NOT NULL, target TEXT NOT NULL,
      times INTEGER NOT NULL, PRIMARY KEY (repository, session_id, rule, target))`,
  );
  db.exec(
    `CREATE TABLE snapshots (repository TEXT NOT NULL, session_id TEXT NOT NULL, command_id TEXT NOT NULL, snapshot TEXT NOT NULL,
      stored_seq INTEGER NOT NULL, PRIMARY KEY (repository, session_id, command_id))`,
  );
  db.exec(
    'CREATE TABLE open_breaks (repository TEXT NOT NULL, session_id TEXT NOT NULL, breaks TEXT NOT NULL, PRIMARY KEY (repository, session_id))',
  );
  db.exec('CREATE TABLE stop_holds (repository TEXT NOT NULL, session_id TEXT NOT NULL, PRIMARY KEY (repository, session_id))');
  // A null hash is a file the session deleted, or was told is gone.
  db.exec(
    `CREATE TABLE session_files (repository TEXT NOT NULL, session_id TEXT NOT NULL, path TEXT NOT NULL, hash TEXT,
      PRIMARY KEY (repository, session_id, path))`,
  );
  db.exec('CREATE TABLE notices (repository TEXT NOT NULL, notice TEXT NOT NULL, PRIMARY KEY (repository, notice))');
  db.exec('CREATE TABLE surfaces (surface TEXT PRIMARY KEY, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL)');
}

/** Each step takes the file to the version beside it. */
const STEPS: ReadonlyArray<readonly [number, (db: Db) => void]> = [
  [2, createVerdicts],
  [3, addSessionRecords],
];

function createSchema(db: Db): void {
  const version = (): number => Number(db.pragma('user_version') ?? 0);
  const found = version();
  if (found > SCHEMA_VERSION) {
    throw new Error(`the session ledger has schema version ${String(found)}, newer than this Atlas reads (${String(SCHEMA_VERSION)})`);
  }
  for (const [to, step] of STEPS) {
    if (version() >= to) continue;
    db.transaction(() => {
      // Another process may have run the step while this one waited for the write lock.
      if (version() >= to) return;
      step(db);
      db.pragma('user_version', to);
    });
  }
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
  const count = db.prepare(
    `INSERT INTO redirects (repository, session_id, rule, target, times) VALUES (?, ?, ?, ?, 1)
      ON CONFLICT (repository, session_id, rule, target) DO UPDATE SET times = times + 1`,
  );
  const tally = db.prepare(
    `SELECT COALESCE(SUM(CASE WHEN target = ? THEN times END), 0) AS target, COALESCE(SUM(times), 0) AS rule
      FROM redirects WHERE repository = ? AND session_id = ? AND rule = ?`,
  );
  const marks = new Map<string, Set<Intent>>();

  const settle = (key: EventKey, verdict: Verdict, redirected: readonly Redirected[]): void => {
    db.transaction(() => {
      if (Number(write.run(...columnsOf(key), JSON.stringify(verdict)).changes) === 0) return;
      const once = new Map(redirected.map(({ rule, target }) => [JSON.stringify([rule, target]), { rule, target }]));
      for (const { rule, target } of once.values()) count.run(key.repository, key.sessionId, rule, target);
    });
  };

  return {
    get(key) {
      const stored = read.get(...columnsOf(key))?.verdict;
      return typeof stored === 'string' ? (JSON.parse(stored) as Verdict) : undefined;
    },
    put(key, verdict) {
      settle(key, verdict, []);
    },
    settle,
    repeats(repository, sessionId, rule, target) {
      const row = tally.get(target, repository, sessionId, rule);
      return { target: Number(row?.target ?? 0), rule: Number(row?.rule ?? 0) };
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
