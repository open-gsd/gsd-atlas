import type { Clock } from '../facts/index.ts';
import type { HostExitReason, HostRecordPaths } from '../host-transport/index.ts';

export interface HostExitParts {
  readonly paths: HostRecordPaths;
  readonly pid: number;
  readonly clock: Pick<Clock, 'now'>;
  quiesce(): Promise<void>;
  tellsServed(): number;
  close(): Promise<void>;
  readonly lease: { release(): Promise<void> | void };
}

/** Stub for the failing tests. */
export function createHostExit(parts: HostExitParts): (reason: HostExitReason) => Promise<void> {
  return async () => {
    await parts.quiesce();
    await parts.close();
    await parts.lease.release();
  };
}
