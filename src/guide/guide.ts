/**
 * The Guide (ADR 31 decision 1, Proposed): one module with two entry points behind ports, independent of transport.
 * The Host supplies the ports; the Guide reads no file but its own ledger.
 */
import type { Clock, Envelope } from '../facts/index.ts';
import { ask } from './ask.ts';
import type { Answer } from './ask.ts';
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
  /** The root of the repository's worktree that a session's directory is in. Absent: the directory as the session named it. */
  repositoryOf?(worktree: string): string;
  readonly backends: Partial<Record<Intent, AskBackend>>;
  /** Brings the paths up to date as far as it can, then says whether their facts are still behind. */
  staleness?(paths: readonly string[], worktree: string): Promise<'fresh' | 'stale'>;
  /**
   * The outage port: a note that Atlas was unreachable, for the verdict being decided. The Guide never reads the outage
   * log itself, and does not say whether the verdict arrived: the Host knows that.
   */
  outageNote?(): string | undefined;
}

export interface Guide {
  ask(request: AskRequest): Promise<Envelope<Answer>>;
  tell(event: TellEvent): Promise<Envelope<Verdict>>;
}

export function createGuide(deps: GuideDeps): Guide {
  return { ask: (request) => ask(deps, request), tell: (event) => tell(deps, event) };
}
