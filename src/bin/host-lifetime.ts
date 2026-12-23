import type { Clock } from '../facts/index.ts';

export interface HostLifetimeOptions {
  readonly clock: Clock;
  readonly idleMs: number;
  readonly checkMs: number;
  readonly files: readonly string[];
  readonly expire: () => void;
}

export interface HostLifetime {
  track<T>(work: () => Promise<T>): Promise<T>;
  stop(): void;
}

export function watchHostLifetime(_options: HostLifetimeOptions): HostLifetime {
  return { track: (work) => work(), stop: () => {} };
}
