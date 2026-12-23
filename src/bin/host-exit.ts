/**
 * The one way the resident host ends (GUIDE-12, plan 04-20): idle, drained or signalled, it finishes the requests in
 * flight, records how it ended while it still holds the lease, closes the Host and only then lets a successor in.
 */
import type { Clock } from '../facts/index.ts';
import { recordHostExit } from '../host-transport/index.ts';
import type { HostExitReason, HostRecordPaths } from '../host-transport/index.ts';

export interface HostExitParts {
  readonly paths: HostRecordPaths;
  readonly pid: number;
  readonly clock: Pick<Clock, 'now'>;
  /** Stop taking requests and let the ones in flight finish. */
  quiesce(): Promise<void>;
  /** The `tell` requests answered, read once nothing is in flight. */
  tellsServed(): number;
  /** Close the Host and remove what it put on disk. */
  close(): Promise<void>;
  readonly lease: { release(): Promise<void> | void };
}

/** The first call ends the host and names the reason; later calls wait for it. */
export function createHostExit(parts: HostExitParts): (reason: HostExitReason) => Promise<void> {
  let exiting: Promise<void> | undefined;
  return (reason) => {
    exiting ??= (async () => {
      await parts.quiesce();
      recordHostExit(parts.paths, { pid: parts.pid, reason, now: new Date(parts.clock.now()).toISOString(), tellsServed: parts.tellsServed() });
      await parts.close();
      await parts.lease.release();
    })();
    return exiting;
  };
}
