/**
 * When the resident host ends on its own (ADR 16 decision 1, Proposed): after the idle time with no request in flight,
 * or as soon as a file that makes it reachable is gone or replaced. A host whose socket or lease file was deleted can
 * never be joined again, and a new host would be elected beside it.
 */
import fs from 'node:fs';
import type { Clock } from '../facts/index.ts';

export interface HostLifetimeOptions {
  readonly clock: Clock;
  /** How long with no request, and none in flight, before the host ends. */
  readonly idleMs: number;
  /** How often the files and the idle time are looked at. */
  readonly checkMs: number;
  /** The files that make this host reachable, as they are now: its lease and its socket. */
  readonly files: readonly string[];
  /** Called at each look the host survives, to keep what it needs in order. It must not throw. */
  readonly tend?: () => void;
  /** Called once, when the host should end. */
  readonly expire: () => void;
}

export interface HostLifetime {
  /** Run a request; the host does not count as idle while it is in flight. */
  track<T>(work: () => Promise<T>): Promise<T>;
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

export function watchHostLifetime(options: HostLifetimeOptions): HostLifetime {
  const { clock, idleMs, checkMs, files, expire } = options;
  const born = files.map(inodeOf);
  let inFlight = 0;
  let idleSince = clock.now();
  let stopped = false;
  let cancel: () => void = () => {};

  const unreachable = (): boolean => files.some((file, index) => inodeOf(file) !== born[index]);

  function check(): void {
    if (unreachable() || (inFlight === 0 && clock.now() - idleSince >= idleMs)) {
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
    stop(): void {
      stopped = true;
      cancel();
    },
  };
}
