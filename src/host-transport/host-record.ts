/**
 * The resident host's record of itself (GUIDE-12; ADR 31 decision 8, Proposed): who serves, since when, and how it
 * ended. An agent's `http` hook fails open without a word when no host listens, so the next host reads what its
 * predecessor left and says in the outage log what the client could not see.
 *
 * Only the process that holds the host lease reads or writes it. A record that is missing or can not be read means no
 * known predecessor. Nothing here throws: a record that can not be kept must not keep the host from serving.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Outage } from './outage.ts';
import type { HostPaths } from './paths.ts';
import { ensurePrivateDir, isOwnDirectory } from './tokens.ts';

/** `drain`: an upgrade handed over, or a person stopped the host. Nothing was missed that anyone did not ask for. */
const EXIT_REASONS = ['idle', 'signal', 'drain'] as const;
export type HostExitReason = (typeof EXIT_REASONS)[number];

export interface HostExit {
  readonly at: string;
  readonly reason: HostExitReason;
  /** The `tell` requests the host answered in its life. */
  readonly tells_served: number;
}

export interface HostRecord {
  readonly pid: number;
  readonly build: string;
  readonly started_at: string;
  /** Absent: the host is serving, or it ended without saying so. */
  readonly exit?: HostExit;
}

export type HostRecordPaths = Pick<HostPaths, 'dir' | 'hostRecord'>;

/** What the next host tells the outage log about its predecessor. */
export type PredecessorOutage = Required<Pick<Outage, 'at' | 'reason' | 'since'>>;

/** The most read: a record Atlas wrote is a fraction of this. */
const MAX_BYTES = 4096;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
/** Where links are not followed. Windows has no such flag. */
const NO_FOLLOW = fs.constants.O_NOFOLLOW ?? 0;

const isTime = (value: unknown): value is string => typeof value === 'string' && TIME.test(value) && !Number.isNaN(Date.parse(value));
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** `value` when it is an object holding no key outside `keys`. */
function shaped(value: unknown, keys: readonly string[]): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  return Object.keys(value).every((key) => keys.includes(key)) ? (value as Record<string, unknown>) : undefined;
}

function exitOf(value: unknown): HostExit | undefined {
  const given = shaped(value, ['at', 'reason', 'tells_served']);
  const reason = EXIT_REASONS.find((each) => each === given?.['reason']);
  const at = given?.['at'];
  const tells = given?.['tells_served'];
  return reason !== undefined && isTime(at) && isCount(tells) ? { at, reason, tells_served: tells } : undefined;
}

function recordOf(value: unknown): HostRecord | undefined {
  const given = shaped(value, ['pid', 'build', 'started_at', 'exit']);
  if (given === undefined) return undefined;
  const { pid, build, started_at } = given;
  if (!isCount(pid) || pid === 0 || typeof build !== 'string' || build.length > 64 || !isTime(started_at)) return undefined;
  if (given['exit'] === undefined) return { pid, build, started_at };
  const exit = exitOf(given['exit']);
  return exit === undefined ? undefined : { pid, build, started_at, exit };
}

/** The record as it is on disk, or undefined when there is none that can be trusted. */
export function readHostRecord(paths: HostRecordPaths): HostRecord | undefined {
  try {
    if (!isOwnDirectory(paths.dir)) return undefined;
    const fd = fs.openSync(paths.hostRecord, fs.constants.O_RDONLY | NO_FOLLOW);
    try {
      const bytes = Buffer.alloc(MAX_BYTES + 1);
      const read = fs.readSync(fd, bytes, 0, bytes.length, 0);
      return read > MAX_BYTES ? undefined : recordOf(JSON.parse(bytes.toString('utf8', 0, read)));
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return undefined;
  }
}

/** By temp file and rename, so a reader sees a whole record or the one before it. */
function write(paths: HostRecordPaths, record: HostRecord): void {
  const temp = path.join(path.dirname(paths.hostRecord), `.${path.basename(paths.hostRecord)}.${randomUUID()}.tmp`);
  try {
    ensurePrivateDir(paths.dir);
    fs.writeFileSync(temp, `${JSON.stringify(record)}\n`, { mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, paths.hostRecord);
  } catch {
    // Not recorded: the next host knows of no predecessor.
  } finally {
    try {
      fs.rmSync(temp, { force: true });
    } catch {
      // Left behind under a name nothing reads.
    }
  }
}

/**
 * What a host that starts at `now` says about the one before it. A record with no exit is a host that died: the http
 * hooks then failed open and no client wrote anything down. A host that stopped by itself (idle, or a signal) after
 * answering a session is reported too, because the hooks send nothing when a session ends, so it can not tell an idle
 * open session from a closed one.
 */
export function predecessorOutage(previous: HostRecord | undefined, now: string): PredecessorOutage | undefined {
  if (previous === undefined) return undefined;
  const { exit } = previous;
  if (exit === undefined) return { reason: 'host_died', since: previous.started_at, at: now };
  if (exit.reason === 'drain' || exit.tells_served === 0) return undefined;
  return { reason: 'host_stopped', since: exit.at, at: now };
}

export interface HostStart {
  /** The host this call recorded. */
  readonly record: HostRecord;
  /** The one before it, when its record could be read. */
  readonly previous: HostRecord | undefined;
  readonly outage: PredecessorOutage | undefined;
}

/**
 * Say how this host ended, on its own record. Nothing is written when the record is gone or is another host's: a host
 * whose files were deleted must not put them back, or overwrite its successor's.
 */
export function recordHostExit(
  paths: HostRecordPaths,
  { pid, reason, now, tellsServed }: { readonly pid: number; readonly reason: HostExitReason; readonly now: string; readonly tellsServed: number },
): void {
  const current = readHostRecord(paths);
  if (current?.pid !== pid) return;
  write(paths, { ...current, exit: { at: now, reason, tells_served: tellsServed } });
}

/** Read the predecessor's record and put this host's in its place. `now` is an ISO time. */
export function recordHostStart(paths: HostRecordPaths, { pid, build, now }: { readonly pid: number; readonly build: string; readonly now: string }): HostStart {
  const previous = readHostRecord(paths);
  const record: HostRecord = { pid, build, started_at: now };
  write(paths, record);
  return { record, previous, outage: predecessorOutage(previous, now) };
}
