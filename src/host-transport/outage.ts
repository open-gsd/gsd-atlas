/**
 * The outage log (GUIDE-12; ADR 31 decision 8, Proposed): one JSON line in the host directory for each time Atlas could
 * not be reached, written by whichever process saw it. It stays until a host has told a session of it. What is told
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
/** How often a write starts again because another process put a new log in the place of the one it had open. */
const REPLACED_TRIES = 5;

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

const openToRead = (file: string): number => fs.openSync(file, fs.constants.O_RDONLY | NO_FOLLOW);

/** The last lines between two sizes an open file has had. A read cut at the front loses its first, partial line. */
function linesBetween(fd: number, from: number, to: number): string[] {
  const start = Math.max(from, to - MAX_READ_BYTES);
  const bytes = Buffer.alloc(to - start);
  const read = fs.readSync(fd, bytes, 0, bytes.length, start);
  const lines = bytes.toString('utf8', 0, read).split('\n');
  if (start > from) lines.shift();
  return lines.filter((line) => line !== '');
}

/** One outage as a file holds it. */
const lineOf = ({ at, surface, reason, since }: Outage): string => `${JSON.stringify({ at, surface, reason, ...(since === undefined ? {} : { since }) })}\n`;

const beside = (file: string): string => path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}.tmp`);

/** Whether an open log is no longer the one at its path: another process has put a new one there, or removed it. */
const isReplaced = (fd: number): boolean => fs.fstatSync(fd).nlink === 0;

/** Append `text`, whole lines. What went to a log that was just replaced is written again: rather twice than lost. */
function append(file: string, text: string): void {
  for (let attempt = 0; attempt < REPLACED_TRIES; attempt += 1) {
    const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | NO_FOLLOW, 0o600);
    try {
      fs.writeSync(fd, text);
      if (!isReplaced(fd)) return;
    } finally {
      fs.closeSync(fd);
    }
  }
}

/**
 * Put the lines `keep` returns in the place of the log's own; undefined leaves the log as it is. A line appended
 * meanwhile is carried over, and a process that ends halfway leaves either the old log or the new one.
 */
function rewrite(file: string, keep: (lines: readonly string[], size: number) => readonly string[] | undefined): void {
  for (let attempt = 0; attempt < REPLACED_TRIES; attempt += 1) {
    const temp = beside(file);
    const fd = openToRead(file);
    try {
      const { size } = fs.fstatSync(fd);
      const kept = keep(linesBetween(fd, 0, size), size);
      if (kept === undefined) return;
      if (kept.length > 0) fs.writeFileSync(temp, `${kept.join('\n')}\n`, { mode: 0o600, flag: 'wx' });
      if (isReplaced(fd)) continue;
      // With nothing to keep the log goes, which a full disk does not prevent.
      if (kept.length > 0) fs.renameSync(temp, file);
      else fs.rmSync(file);
      const late = linesBetween(fd, size, fs.fstatSync(fd).size);
      if (late.length > 0) append(file, `${late.join('\n')}\n`);
      return;
    } finally {
      fs.closeSync(fd);
      discard(temp);
    }
  }
}

/** Drop the oldest lines of a log that has grown past the cap. */
const trim = (file: string): void =>
  rewrite(file, (lines, size) => (lines.length <= MAX_LINES && size <= MAX_READ_BYTES ? undefined : lines.slice(-MAX_LINES)));

/** Record one outage. `at` is now unless it is given. */
export function appendOutage(paths: OutageLog, outage: Omit<Outage, 'at'> & { readonly at?: string }): void {
  try {
    ensurePrivateDir(paths.dir);
    append(paths.outageLog, lineOf({ ...outage, at: outage.at ?? new Date().toISOString() }));
    trim(paths.outageLog);
  } catch {
    // Nowhere to record it. The caller has already failed open.
  }
}

/** What `file` holds that can be told: the outages among its last lines, oldest first. It throws when it can not be read. */
function outagesIn(file: string): Outage[] {
  const fd = openToRead(file);
  try {
    return linesBetween(fd, 0, fs.fstatSync(fd).size)
      .slice(-MAX_LINES)
      .flatMap((line) => parseLine(line) ?? []);
  } finally {
    fs.closeSync(fd);
  }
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

/** `outages` without `others`, one for one: two outages with the same line are still two. */
export function outagesWithout(outages: readonly Outage[], others: readonly Outage[]): Outage[] {
  const gone = others.map(lineOf);
  return outages.filter((each) => {
    const index = gone.indexOf(lineOf(each));
    if (index !== -1) gone.splice(index, 1);
    return index === -1;
  });
}

/**
 * Take `told` out of the log, with whatever there can not be told: a line that is no outage, or something other than a
 * file where the log belongs. Every other line stays. Only the host does this.
 */
export function dropOutages(paths: OutageLog, told: readonly Outage[]): void {
  if (!isOwnDirectory(paths.dir)) return;
  try {
    const found = fs.lstatSync(paths.outageLog, { throwIfNoEntry: false });
    if (found === undefined) return;
    if (!found.isFile()) return discard(paths.outageLog);
    rewrite(paths.outageLog, (lines) => {
      const outages = lines.slice(-MAX_LINES).flatMap((line) => parseLine(line) ?? []);
      const left = outagesWithout(outages, told);
      return left.length === lines.length ? undefined : left.map((each) => lineOf(each).trimEnd());
    });
  } catch {
    // Still in the log: a session is told again.
  }
}

/** Remove `file`, a directory someone put in its place included. It never throws. */
function discard(file: string): void {
  try {
    fs.rmSync(file, { recursive: true, force: true });
  } catch {
    // Left behind under a name nothing reads.
  }
}
