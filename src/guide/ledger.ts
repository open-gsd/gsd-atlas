/**
 * The session ledger (ADR 31 decision 9, Proposed): the verdict given for each event, kept on disk so a replayed event
 * is answered the same way after a restart; what a session was redirected for, what it left open and what it was told;
 * the exceptions a person is to review in a worktree; and the "consulted" marks of `ask`, kept in memory only
 * (decision 2). It holds names, hashes and counts, never source.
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

import { z } from 'zod';

import type { Clock } from '../facts/index.ts';
import { openDatabase } from '../sqlite/index.ts';
import type { Db } from '../sqlite/index.ts';
import type { EventKind, Intent, TellEvent } from './schema.ts';
import type { Verdict } from './verdict.ts';

const SCHEMA_VERSION = 5;

/** The approved sqlite.busyTimeoutMs: how long a write waits while another process holds the file. */
const BUSY_TIMEOUT_MS = 5000;

/** A command whose after-event never comes leaves its snapshot behind, so a session keeps only its newest. */
const SNAPSHOTS_PER_SESSION = 32;

/** Where a session had more changed files than this at its start, only their number is kept. */
const START_FILES_MAX = 2000;

/** A session start is kept 30 days (a decision of the Open GSD team). One of that age is not given and is removed. */
const START_KEPT_MS = 30 * 24 * 60 * 60 * 1000;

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

// The schemas name every field that is stored: anything else on a value is left out of the file.
const snapshotSchema = z.record(
  z.string(),
  z.object({
    hash: z.string().nullable(),
    breaks: z.array(z.object({ rule: z.string(), key: z.string(), count: z.number() })).nullable(),
    unchecked: z.array(z.object({ rule_id: z.string(), reason: z.string() })).optional(),
    loaded: z.array(z.string()).optional(),
  }),
);
const openBreaksSchema = z.array(z.object({ rule: z.string(), target: z.string(), key: z.string(), baseline: z.number().optional() }));

const startFilesSchema = z.array(z.object({ path: z.string(), hash: z.string() }));

/** A file that was changed when a session began, with the hash of its content; an empty hash says it was deleted. */
export type StartFile = z.infer<typeof startFilesSchema>[number];

/** Where a session began, as it was looked at. */
export interface StartNote {
  /** The commit that was checked out; null for a branch without commits. */
  readonly commit: string | null;
  /** Every file that differed from that commit; null where Atlas could not tell which did. */
  readonly files: readonly StartFile[] | null;
}

/** Where a session began, as it is kept (HIST-02). */
export interface SessionStart {
  readonly commit: string | null;
  /** How many files were changed; null where Atlas could not tell which were. */
  readonly changed: number | null;
  /** Null where their number is over `START_FILES_MAX`, or not known. */
  readonly files: readonly StartFile[] | null;
  /** When it was noted, in milliseconds. */
  readonly startedAt: number;
}

/**
 * The files as they were just before a command, by path from the worktree root. `hash` is of the content, null for a
 * deleted file. `breaks` is null for a file that matched the last commit, so what it had is read from the commit; a
 * changed file lists what it had, which may be nothing, `unchecked` the rules that could not tell, and where a whole
 * bundle of rules is among those, `loaded` the rules that were there all the same. A key that
 * starts with `/` is no file but a note of the diff check about the record.
 */
export type Snapshot = z.infer<typeof snapshotSchema>;

/**
 * A break a session has not corrected yet: the rule, the file and the API or other thing that breaks it. `baseline` is
 * how many uses of the key the file held before the session added to them, none when left out: the break is open while
 * the file holds more.
 */
export type OpenBreak = z.infer<typeof openBreaksSchema>[number];

/** A file as a session last left it or was last told about it; `hash` is null when the file was gone. */
export interface SessionFile {
  readonly path: string;
  readonly hash: string | null;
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
  /** Replaces the command's snapshot. A session over `SNAPSHOTS_PER_SESSION` loses its oldest. */
  putSnapshot(repository: string, sessionId: string, commandId: string, snapshot: Snapshot): void;
  /**
   * The session's snapshots that hold the key `holding` or are of `commandId`, oldest first. Nothing is removed, and no
   * other snapshot is parsed: one may list every file of a large tree.
   */
  snapshots(
    repository: string,
    sessionId: string,
    holding: string,
    commandId?: string,
  ): ReadonlyArray<{ readonly commandId: string; readonly snapshot: Snapshot }>;
  /** The commands whose snapshot `snapshots` would give for `holding`, without reading one. */
  snapshotIds(repository: string, sessionId: string, holding: string): readonly string[];
  /** The command's snapshot, removed as it is read; undefined when there is none that can be read. */
  takeSnapshot(repository: string, sessionId: string, commandId: string): Snapshot | undefined;
  openBreaks(repository: string, sessionId: string): readonly OpenBreak[];
  /** Replaces the whole list; an empty one removes it. */
  setOpenBreaks(repository: string, sessionId: string, breaks: readonly OpenBreak[]): void;
  /** Whether the session was already held at Stop for its open breaks. */
  heldAtStop(repository: string, sessionId: string): boolean;
  markHeldAtStop(repository: string, sessionId: string): void;
  clearHeldAtStop(repository: string, sessionId: string): void;
  /** Adds or replaces these files; the session's other files stay as they are. */
  noteFiles(repository: string, sessionId: string, files: readonly SessionFile[]): void;
  /** Path to content hash, as last noted. */
  knownFiles(repository: string, sessionId: string): ReadonlyMap<string, string | null>;
  /**
   * Keeps where the session began. The first note of a session stays for 30 days: a later one changes nothing until then.
   * It also removes the starts of that age, of every repository and session.
   */
  noteSessionStart(repository: string, sessionId: string, start: StartNote): void;
  sessionStart(repository: string, sessionId: string): SessionStart | undefined;
  /** The ids of the exceptions a person is to review in the worktree, found under the rules `seen` is the hash of. */
  exceptionReviews(repository: string, worktree: string, seen: string): readonly string[];
  /** Replaces the worktree's whole list, whatever rules that was found under; an empty one removes it. */
  setExceptionReviews(repository: string, worktree: string, seen: string, ids: readonly string[]): void;
  /** Whether a one-time notice was already given in the repository. */
  noticeGiven(repository: string, notice: string): boolean;
  markNotice(repository: string, notice: string): void;
  /** Notes that an event came through a surface, now. */
  markSurface(surface: string): void;
  /** Each surface ever noted, with the last time it was. The file keeps the first time too. */
  surfaces(): ReadonlyMap<string, number>;
  markConsulted(sessionId: string, intent: Intent): void;
  /** The intents a session has asked, in the order it first asked each. */
  consulted(sessionId: string): readonly Intent[];
  close(): void;
}

export interface LedgerOptions {
  readonly file: string;
  /**
   * Times the surfaces and the session starts, so it has to be a wall clock: their times are compared across restarts.
   * Verdicts and snapshots are ordered by a sequence number, not by time.
   */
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

/** Only creates a table. It holds ids and a hash, never the text of an exception. */
function addExceptionReviews(db: Db): void {
  db.exec(
    `CREATE TABLE exception_reviews (repository TEXT NOT NULL, worktree TEXT NOT NULL, seen TEXT NOT NULL, id TEXT NOT NULL,
      PRIMARY KEY (repository, worktree, id))`,
  );
}

/**
 * Only creates a table. It holds where each session began: a commit, and the path and hash of each changed file, never
 * the text of one. It grows by one row for each session in each worktree, and a row that is `START_KEPT_MS` old is
 * removed at the next open of the file or note of a start.
 */
function addSessionStarts(db: Db): void {
  db.exec(
    `CREATE TABLE session_starts (repository TEXT NOT NULL, session_id TEXT NOT NULL, commit_id TEXT, dirty_count INTEGER,
      dirty_files TEXT, started_at INTEGER NOT NULL, PRIMARY KEY (repository, session_id))`,
  );
}

/** Each step takes the file to the version beside it. */
const STEPS: ReadonlyArray<readonly [number, (db: Db) => void]> = [
  [2, createVerdicts],
  [3, addSessionRecords],
  [4, addExceptionReviews],
  [5, addSessionStarts],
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

/** A stored value of another shape, or text that is not JSON, counts as absent: nothing is held on what cannot be read. */
function parseStored<T>(schema: z.ZodType<T>, text: unknown): T | undefined {
  if (typeof text !== 'string') return undefined;
  try {
    return schema.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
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
  const keepSnapshot = db.prepare(
    `INSERT INTO snapshots (repository, session_id, command_id, snapshot, stored_seq)
      VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(stored_seq), 0) + 1 FROM snapshots WHERE repository = ? AND session_id = ?))
      ON CONFLICT (repository, session_id, command_id) DO UPDATE SET snapshot = excluded.snapshot, stored_seq = excluded.stored_seq`,
  );
  const trimSnapshots = db.prepare(
    `DELETE FROM snapshots WHERE repository = ? AND session_id = ? AND command_id NOT IN
      (SELECT command_id FROM snapshots WHERE repository = ? AND session_id = ? ORDER BY stored_seq DESC LIMIT ?)`,
  );
  const readSnapshot = db.prepare('SELECT snapshot FROM snapshots WHERE repository = ? AND session_id = ? AND command_id = ?');
  const listSnapshots = db.prepare(
    `SELECT command_id, snapshot FROM snapshots WHERE repository = ? AND session_id = ? AND (command_id = ? OR instr(snapshot, ?) > 0)
      ORDER BY stored_seq`,
  );
  const listSnapshotIds = db.prepare('SELECT command_id FROM snapshots WHERE repository = ? AND session_id = ? AND instr(snapshot, ?) > 0 ORDER BY stored_seq');
  const dropSnapshot = db.prepare('DELETE FROM snapshots WHERE repository = ? AND session_id = ? AND command_id = ?');
  const readBreaks = db.prepare('SELECT breaks FROM open_breaks WHERE repository = ? AND session_id = ?');
  const writeBreaks = db.prepare(
    `INSERT INTO open_breaks (repository, session_id, breaks) VALUES (?, ?, ?)
      ON CONFLICT (repository, session_id) DO UPDATE SET breaks = excluded.breaks`,
  );
  const dropBreaks = db.prepare('DELETE FROM open_breaks WHERE repository = ? AND session_id = ?');
  const readHold = db.prepare('SELECT 1 AS held FROM stop_holds WHERE repository = ? AND session_id = ?');
  const writeHold = db.prepare('INSERT INTO stop_holds (repository, session_id) VALUES (?, ?) ON CONFLICT DO NOTHING');
  const dropHold = db.prepare('DELETE FROM stop_holds WHERE repository = ? AND session_id = ?');
  const readFiles = db.prepare('SELECT path, hash FROM session_files WHERE repository = ? AND session_id = ?');
  const writeFile = db.prepare(
    `INSERT INTO session_files (repository, session_id, path, hash) VALUES (?, ?, ?, ?)
      ON CONFLICT (repository, session_id, path) DO UPDATE SET hash = excluded.hash`,
  );
  const readReviews = db.prepare('SELECT id FROM exception_reviews WHERE repository = ? AND worktree = ? AND seen = ? ORDER BY id');
  const writeReview = db.prepare('INSERT INTO exception_reviews (repository, worktree, seen, id) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING');
  const dropReviews = db.prepare('DELETE FROM exception_reviews WHERE repository = ? AND worktree = ?');
  const readStart = db.prepare('SELECT commit_id, dirty_count, dirty_files, started_at FROM session_starts WHERE repository = ? AND session_id = ? AND started_at > ?');
  // The key leaves a second note out, so of two that are written at once the first one stays. A row that is too old to
  // be given is replaced, also where it could not be removed.
  const writeStart = db.prepare(
    `INSERT INTO session_starts (repository, session_id, commit_id, dirty_count, dirty_files, started_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (repository, session_id) DO UPDATE SET commit_id = excluded.commit_id, dirty_count = excluded.dirty_count,
        dirty_files = excluded.dirty_files, started_at = excluded.started_at WHERE session_starts.started_at <= ?`,
  );
  const findOldStart = db.prepare('SELECT 1 AS old FROM session_starts WHERE started_at <= ? LIMIT 1');
  const dropOldStarts = db.prepare('DELETE FROM session_starts WHERE started_at <= ?');
  const readNotice = db.prepare('SELECT 1 AS given FROM notices WHERE repository = ? AND notice = ?');
  const writeNotice = db.prepare('INSERT INTO notices (repository, notice) VALUES (?, ?) ON CONFLICT DO NOTHING');
  const readSurfaces = db.prepare('SELECT surface, last_seen FROM surfaces');
  const writeSurface = db.prepare(
    `INSERT INTO surfaces (surface, first_seen, last_seen) VALUES (?, ?, ?)
      ON CONFLICT (surface) DO UPDATE SET last_seen = excluded.last_seen`,
  );
  const marks = new Map<string, Set<Intent>>();

  /** The latest time at which a start is too old to be kept. */
  const tooOld = (): number => options.clock.now() - START_KEPT_MS;

  /** It asks first, so that no write lock is taken where there is nothing to remove. A failure waits for the next time. */
  function removeOldStarts(): void {
    try {
      const until = tooOld();
      if (findOldStart.get(until) !== undefined) dropOldStarts.run(until);
    } catch {
      // Another process holds the file, or the file can not be written. An old row is not given all the same.
    }
  }
  removeOldStarts();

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
    putSnapshot(repository, sessionId, commandId, snapshot) {
      const text = JSON.stringify(snapshotSchema.parse(snapshot));
      db.transaction(() => {
        keepSnapshot.run(repository, sessionId, commandId, text, repository, sessionId);
        trimSnapshots.run(repository, sessionId, repository, sessionId, SNAPSHOTS_PER_SESSION);
      });
    },
    snapshots: (repository, sessionId, holding, commandId) =>
      listSnapshots.all(repository, sessionId, commandId ?? '', `${JSON.stringify(holding)}:`).flatMap((row) => {
        const snapshot = parseStored(snapshotSchema, row.snapshot);
        return snapshot === undefined ? [] : [{ commandId: String(row.command_id), snapshot }];
      }),
    snapshotIds: (repository, sessionId, holding) =>
      listSnapshotIds.all(repository, sessionId, `${JSON.stringify(holding)}:`).map((row) => String(row.command_id)),
    takeSnapshot(repository, sessionId, commandId) {
      return db.transaction(() => {
        const text = readSnapshot.get(repository, sessionId, commandId)?.snapshot;
        dropSnapshot.run(repository, sessionId, commandId);
        return parseStored(snapshotSchema, text);
      });
    },
    openBreaks: (repository, sessionId) => parseStored(openBreaksSchema, readBreaks.get(repository, sessionId)?.breaks) ?? [],
    setOpenBreaks(repository, sessionId, breaks) {
      if (breaks.length === 0) dropBreaks.run(repository, sessionId);
      else writeBreaks.run(repository, sessionId, JSON.stringify(openBreaksSchema.parse(breaks)));
    },
    heldAtStop: (repository, sessionId) => readHold.get(repository, sessionId) !== undefined,
    markHeldAtStop(repository, sessionId) {
      writeHold.run(repository, sessionId);
    },
    clearHeldAtStop(repository, sessionId) {
      dropHold.run(repository, sessionId);
    },
    noteFiles(repository, sessionId, files) {
      db.transaction(() => {
        for (const file of files) writeFile.run(repository, sessionId, file.path, file.hash);
      });
    },
    knownFiles(repository, sessionId) {
      const known = new Map<string, string | null>();
      for (const { path: file, hash } of readFiles.all(repository, sessionId)) {
        if (typeof file === 'string' && (hash === null || typeof hash === 'string')) known.set(file, hash);
      }
      return known;
    },
    noteSessionStart(repository, sessionId, { commit, files }) {
      const kept = files === null || files.length > START_FILES_MAX ? null : JSON.stringify(startFilesSchema.parse(files));
      removeOldStarts();
      writeStart.run(repository, sessionId, commit, files?.length ?? null, kept, options.clock.now(), tooOld());
    },
    sessionStart(repository, sessionId) {
      const row = readStart.get(repository, sessionId, tooOld());
      if (row === undefined) return undefined;
      return {
        commit: typeof row.commit_id === 'string' ? row.commit_id : null,
        changed: typeof row.dirty_count === 'number' ? row.dirty_count : null,
        files: parseStored(startFilesSchema, row.dirty_files) ?? null,
        startedAt: Number(row.started_at),
      };
    },
    exceptionReviews: (repository, worktree, seen) => readReviews.all(repository, worktree, seen).map((row) => String(row.id)),
    setExceptionReviews(repository, worktree, seen, ids) {
      db.transaction(() => {
        dropReviews.run(repository, worktree);
        for (const id of ids) writeReview.run(repository, worktree, seen, id);
      });
    },
    noticeGiven: (repository, notice) => readNotice.get(repository, notice) !== undefined,
    markNotice(repository, notice) {
      writeNotice.run(repository, notice);
    },
    markSurface(surface) {
      const now = options.clock.now();
      writeSurface.run(surface, now, now);
    },
    surfaces: () => new Map(readSurfaces.all().map((row) => [String(row.surface), Number(row.last_seen)])),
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
