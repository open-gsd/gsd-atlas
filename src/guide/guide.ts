/**
 * The Guide (ADR 31 decision 1, Proposed): one module with two entry points behind ports, independent of transport.
 * The Host supplies the ports; the Guide reads no file but its own ledger.
 */
import type { Clock, Envelope } from '../facts/index.ts';
import type { Ledger } from './ledger.ts';
import type { AskRequest, Intent, TellEvent } from './schema.ts';
import { tell } from './tell.ts';
import type { ProfileStatus, Verdict } from './verdict.ts';

/** Answers one intent. The reply's envelope fields (citations, watermark, fenced text, cursor) pass through `ask`. */
export type AskBackend = (request: AskRequest) => Promise<Envelope<unknown>>;

export interface GuideDeps {
  readonly ledger: Ledger;
  /** Not read yet: no Phase 4 verdict depends on the time. */
  readonly clock: Clock;
  profileStatus(worktree: string): ProfileStatus;
  readonly backends: Partial<Record<Intent, AskBackend>>;
}

export interface Guide {
  tell(event: TellEvent): Promise<Envelope<Verdict>>;
}

export function createGuide(deps: GuideDeps): Guide {
  return { tell: (event) => tell(deps, event) };
}
