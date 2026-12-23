/**
 * When the resident host ends on its own (ADR 16 decision 1, Proposed): after the idle time with no request in flight
 * and no client holding it, or as soon as a file that makes it reachable is gone or replaced. A host whose socket or lease file was deleted can
 * never be joined again, and a new host would be elected beside it.
 */
import fs from 'node:fs';
import type { Clock } from '../facts/index.ts';

export interface HostLifetimeOptions {
  readonly clock: Clock;
  /** How long with no request, none in flight and no holder, before the host ends. */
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

export function watchHostLifetime(options: HostLifetimeOptions): HostLifetime {
  const { clock, idleMs, checkMs, files, expire } = options;
  const born = files.map(inodeOf);
  let inFlight = 0;
  let holders = 0;
  let idleSince = clock.now();
  let stopped = false;
  let cancel: () => void = () => {};

  const unreachable = (): boolean => files.some((file, index) => inodeOf(file) !== born[index]);

  function check(): void {
    // Lost files come first: a holder does not keep a host that nobody can join.
    if (unreachable() || (inFlight === 0 && holders === 0 && clock.now() - idleSince >= idleMs)) {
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
