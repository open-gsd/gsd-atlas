/**
 * The outage log (GUIDE-12; ADR 31 decision 8, Proposed): one JSON line in the host directory for each time Atlas could
 * not be reached, written by whichever process saw it and taken by the next host that answers a session. What is taken
 * reaches an agent's context, so a line is read strictly: a closed set of reasons, ISO times and a short surface name.
 *
 * Beside the log, `last-outage.json` keeps the last outage a session was told of, as one line of the same form, so that
 * it outlives the host that told it.
 *
 * Nothing here throws: an outage that can not be recorded must not become a second failure.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { HostPaths } from './paths.ts';
import { ensurePrivateDir, isOwnDirectory } from './tokens.ts';

/** `host_died` and `host_stopped` are a new host's word about its predecessor; the others are a client's. */
export const OUTAGE_REASONS = ['connect_failed', 'start_failed', 'timeout', 'bad_response', 'host_died', 'host_stopped'] as const;
export type OutageReason = (typeof OUTAGE_REASONS)[number];

export interface Outage {
  readonly at: string;
  /** Who saw it: `cli`, `mcp`, `hook` or `host`. */
  readonly surface: string;
  readonly reason: OutageReason;
  /** The start of the window in which no host was running. */
  readonly since?: string;
}

export type OutageLog = Pick<HostPaths, 'dir' | 'outageLog'>;

/** The file in the host directory with the last outage told. A file of its own: older hosts refuse an unknown record key. */
const LAST_TOLD_FILE = 'last-outage.json';
/** The most lines kept: the oldest go. */
const MAX_LINES = 100;
/** The longest line read. A longer one is not one Atlas wrote. */
const MAX_LINE_BYTES = 512;
/** No more than this is read from the end of a log, however large something has made it. */
const MAX_READ_BYTES = MAX_LINES * MAX_LINE_BYTES;

const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const SURFACE = /^[a-z0-9._-]{1,32}$/;
const KEYS: ReadonlySet<string> = new Set(['at', 'surface', 'reason', 'since']);
/** Where links are not followed. Windows has no such flag. */
const NO_FOLLOW = fs.constants.O_NOFOLLOW ?? 0;

const isTime = (value: unknown): value is string => typeof value === 'string' && TIME.test(value) && !Number.isNaN(Date.parse(value));

function parseLine(line: string): Outage | undefined {
  if (Buffer.byteLength(line) > MAX_LINE_BYTES) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null || !Object.keys(value).every((key) => KEYS.has(key))) return undefined;
  const { at, surface, reason, since } = value as Record<string, unknown>;
  const known = OUTAGE_REASONS.find((each) => each === reason);
  if (!isTime(at) || typeof surface !== 'string' || !SURFACE.test(surface) || known === undefined) return undefined;
  if (since !== undefined && !isTime(since)) return undefined;
  return { at, surface, reason: known, ...(since === undefined ? {} : { since }) };
}

/** The lines at the end of `file`. A file cut at the front loses its first, partial line. */
function tailLines(file: string): string[] {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | NO_FOLLOW);
  try {
    const size = fs.fstatSync(fd).size;
    const bytes = Buffer.alloc(Math.min(size, MAX_READ_BYTES));
    const read = fs.readSync(fd, bytes, 0, bytes.length, size - bytes.length);
    const lines = bytes.toString('utf8', 0, read).split('\n');
    if (size > bytes.length) lines.shift();
    return lines.filter((line) => line !== '');
  } finally {
    fs.closeSync(fd);
  }
}

/** One outage as a file holds it. */
const lineOf = ({ at, surface, reason, since }: Outage): string => `${JSON.stringify({ at, surface, reason, ...(since === undefined ? {} : { since }) })}\n`;

const beside = (file: string): string => path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}.tmp`);

/** Drop the oldest lines of a log that has grown past the cap. A line another process appends meanwhile may be lost. */
function trim(file: string): void {
  const lines = tailLines(file);
  if (lines.length <= MAX_LINES && fs.statSync(file).size <= MAX_READ_BYTES) return;
  const temp = beside(file);
  try {
    fs.writeFileSync(temp, `${lines.slice(-MAX_LINES).join('\n')}\n`, { mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

/** Record one outage. `at` is now unless it is given. */
export function appendOutage(paths: OutageLog, outage: Omit<Outage, 'at'> & { readonly at?: string }): void {
  try {
    ensurePrivateDir(paths.dir);
    const line = lineOf({ ...outage, at: outage.at ?? new Date().toISOString() });
    const fd = fs.openSync(paths.outageLog, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | NO_FOLLOW, 0o600);
    try {
      fs.writeSync(fd, line);
    } finally {
      fs.closeSync(fd);
    }
    trim(paths.outageLog);
  } catch {
    // Nowhere to record it. The caller has already failed open.
  }
}

/** What `file` holds that can be told: the outages among its last lines, oldest first. It throws when it can not be read. */
function outagesIn(file: string): Outage[] {
  return tailLines(file)
    .slice(-MAX_LINES)
    .flatMap((line) => parseLine(line) ?? []);
}

/** The outages no session has been told of yet, oldest first. The log is read where it is, so asking takes nothing. */
export function pendingOutages(paths: OutageLog): Outage[] {
  if (!isOwnDirectory(paths.dir)) return [];
  try {
    return outagesIn(paths.outageLog);
  } catch {
    return [];
  }
}

/** Keep `outage` as the last one a session was told of. A reader sees it whole, or the one before it. */
export function keepLastTold(paths: OutageLog, outage: Outage): void {
  const file = path.join(paths.dir, LAST_TOLD_FILE);
  const temp = beside(file);
  try {
    ensurePrivateDir(paths.dir);
    fs.writeFileSync(temp, lineOf(outage), { mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, file);
  } catch {
    // Not kept: the next host knows of no earlier outage.
  } finally {
    discard(temp);
  }
}

/** The last outage a session was told of, or undefined when none is kept that can be trusted. */
export function lastToldOutage(paths: OutageLog): Outage | undefined {
  if (!isOwnDirectory(paths.dir)) return undefined;
  try {
    return outagesIn(path.join(paths.dir, LAST_TOLD_FILE)).at(-1);
  } catch {
    return undefined;
  }
}

/** Read and clear the log, oldest first. Only the host takes it. */
export function takeOutages(paths: OutageLog): Outage[] {
  if (!isOwnDirectory(paths.dir)) return [];
  const taken = beside(paths.outageLog);
  try {
    // Renamed first: an outage appended from here on starts a new log.
    fs.renameSync(paths.outageLog, taken);
    return outagesIn(taken);
  } catch {
    return [];
  } finally {
    discard(taken);
  }
}

/** Remove what was taken, a directory someone put where the log belongs included. It never throws. */
function discard(file: string): void {
  try {
    fs.rmSync(file, { recursive: true, force: true });
  } catch {
    // Left behind under a name nothing reads.
  }
}
