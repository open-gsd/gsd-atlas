/** The outage log. Stub: the behavior follows its failing tests. */
import type { HostPaths } from './paths.ts';

export const OUTAGE_REASONS = ['connect_failed', 'start_failed', 'timeout', 'bad_response', 'host_died', 'host_stopped'] as const;
export type OutageReason = (typeof OUTAGE_REASONS)[number];

export interface Outage {
  readonly at: string;
  readonly surface: string;
  readonly reason: OutageReason;
  readonly since?: string;
}

export type OutageLog = Pick<HostPaths, 'dir' | 'outageLog'>;

export function appendOutage(_paths: OutageLog, _outage: Omit<Outage, 'at'> & { readonly at?: string }): void {}

export function takeOutages(_paths: OutageLog): Outage[] {
  return [];
}
