/**
 * When the resident host ends on its own (ADR 16 decision 1, Proposed): after the idle time with no request in flight
 * and no client holding it, or as soon as a file that makes it reachable is gone or replaced. A host whose socket or lease file was deleted can
 * never be joined again, and a new host would be elected beside it. It also ends, once no request is in flight and no
 * client holds it, when a user settings file holds something else than it read: the next host reads the new one.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import type { Clock } from '../facts/index.ts';
import { CONFIG_MAX_BYTES } from '../host/index.ts';

export interface HostLifetimeOptions {
  readonly clock: Clock;
  /** How long with no request, none in flight and no holder, before the host ends. */
  readonly idleMs: number;
  /** How often the files and the idle time are looked at. */
  readonly checkMs: number;
  /** The files that make this host reachable, as they are now: its lease and its socket. */
  readonly files: readonly string[];
  /** The user's settings files, which the host reads when it starts. */
  readonly settings: readonly string[];
  /** What {@link settingsDigests} gave before the host read them. Default: what they hold when the watch starts. */
  readonly settingsRead?: readonly string[];
  /** Called at each look the host survives, to keep what it needs in order. It must not throw. */
  readonly tend?: () => void;
  /** Called once, when the host should end. */
  readonly expire: () => void;
}

export interface HostLifetime {
  /** Run a request; the host does not count as idle while it is in flight. */
  track<T>(work: () => Promise<T>): Promise<T>;
  /**
   * The host does not count as idle until the returned function is called, however long no request comes; the idle
   * time then starts anew. Calling it again does nothing.
   */
  hold(): () => void;
  /** Stop looking. Safe to call twice. */
  stop(): void;
}

function inodeOf(file: string): number | undefined {
  try {
    return fs.statSync(file).ino;
  } catch {
    return undefined;
  }
}

/** A sha256 of the bytes of a settings file, as far as its loader reads; else why there are none. */
function digestOf(file: string): string {
  try {
    // Nothing but a regular file is opened: a pipe at this path would keep the host waiting.
    if (!fs.statSync(file).isFile()) return 'unreadable';
    const fd = fs.openSync(file, 'r');
    try {
      // One byte more than a settings file may hold, so that one that grows past the limit counts as changed.
      const bytes = Buffer.alloc(CONFIG_MAX_BYTES + 1);
      return createHash('sha256').update(bytes.subarray(0, fs.readSync(fd, bytes, 0, bytes.length, 0))).digest('hex');
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    return (error as { readonly code?: unknown }).code === 'ENOENT' ? 'missing' : 'unreadable';
  }
}

/** What each settings file holds now, to compare with {@link HostLifetimeOptions.settingsRead}. */
export function settingsDigests(files: readonly string[]): readonly string[] {
  return files.map(digestOf);
}

export function watchHostLifetime(options: HostLifetimeOptions): HostLifetime {
  const { clock, idleMs, checkMs, files, settings, expire } = options;
  const born = files.map(inodeOf);
  const read = options.settingsRead ?? settingsDigests(settings);
  let inFlight = 0;
  let holders = 0;
  let idleSince = clock.now();
  let stopped = false;
  let cancel: () => void = () => {};

  const unreachable = (): boolean => files.some((file, index) => inodeOf(file) !== born[index]);

  const settingsChanged = (): boolean => settingsDigests(settings).some((digest, index) => digest !== read[index]);

  function check(): void {
    // Lost files come first: a holder does not keep a host that nobody can join. It does keep one whose settings changed:
    // a holder starts no host, so ending this one would leave its session's hooks with nothing to answer them.
    if (unreachable() || (inFlight === 0 && holders === 0 && (clock.now() - idleSince >= idleMs || settingsChanged()))) {
      stopped = true;
      expire();
      return;
    }
    options.tend?.();
    arm();
  }

  function arm(): void {
    if (!stopped) cancel = clock.after(checkMs, check);
  }

  arm();

  return {
    async track<T>(work: () => Promise<T>): Promise<T> {
      inFlight += 1;
      try {
        return await work();
      } finally {
        inFlight -= 1;
        idleSince = clock.now();
      }
    },
    hold(): () => void {
      holders += 1;
      let held = true;
      return () => {
        if (!held) return;
        held = false;
        holders -= 1;
        idleSince = clock.now();
      };
    },
    stop(): void {
      stopped = true;
      cancel();
    },
  };
}
