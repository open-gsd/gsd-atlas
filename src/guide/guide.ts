/**
 * The Guide (ADR 31 decision 1, Proposed): one module with two entry points behind ports, independent of transport.
 * The Host supplies the ports; the Guide reads no file but its own ledger.
 */
import type { Clock, Envelope } from '../facts/index.ts';
import { ask } from './ask.ts';
import type { Answer, RulesPort } from './ask.ts';
import type { SessionContext } from './context.ts';
import type { Ledger, OpenBreak } from './ledger.ts';
import type { AskRequest, Intent, TellEvent } from './schema.ts';
import { tell } from './tell.ts';
import type { ApprovedWay, CitedFact, ProfileStatus, RuleRef, UncheckedReason, Verdict } from './verdict.ts';

/** Answers one intent. The reply's envelope fields (citations, watermark, fenced text, cursor) pass through `ask`. */
export type AskBackend = (request: AskRequest) => Promise<Envelope<unknown>>;

/** A rule an action breaks, as the Guide tells it: the rule, the approved way and the facts with their sources. */
export interface JudgedBreak {
  readonly rule: RuleRef;
  readonly approved_way: ApprovedWay;
  readonly facts: readonly CitedFact[];
  /** The file that breaks the rule, from the worktree root. Redirects are counted on it. */
  readonly target?: string;
  /** The key of what breaks the rule there. */
  readonly key?: string;
  /** The exact command a person would run to allow it. */
  readonly allow?: string;
  /** Where a draft exception for this break goes. */
  readonly draft?: string;
  /** How many uses of the key the file held before the session added to them; a command's breaks carry it. */
  readonly baseline?: number;
  /** When the break was seen: before the action, after a command, or at Stop. */
  readonly moment?: 'before' | 'after' | 'stop';
}

/** What the rules say about one action, in the Guide's own words for it: the Guide knows no rule. */
export interface Judged {
  readonly breaks: readonly JudgedBreak[];
  /** Found, but nothing blocks for it. */
  readonly advice: readonly JudgedBreak[];
  /** The rules that could not be checked, and why. */
  readonly unchecked: readonly { readonly rule_id: string; readonly reason: UncheckedReason }[];
  /** The ids of the rules that were decided. */
  readonly checked: readonly string[];
  /** After a command and at Stop: the breaks recorded before whose files still hold them. */
  readonly open?: readonly JudgedBreak[];
  /** The recorded breaks in files the rules cannot read now. */
  readonly unread?: readonly OpenBreak[];
  /** The recorded breaks this look proved gone. Every other one stays recorded, also one it never saw. */
  readonly resolved?: readonly OpenBreak[];
  /** Changes in the worktree that are not from this session. */
  readonly elsewhere?: readonly { readonly path: string }[];
}

export interface GuideDeps {
  readonly ledger: Ledger;
  /** Not read yet: no Phase 4 verdict depends on the time. */
  readonly clock: Clock;
  profileStatus(worktree: string): ProfileStatus;
  /** The root of the repository's worktree that a session's directory is in. Absent: the directory as the session named it. */
  repositoryOf?(worktree: string): string;
  readonly backends: Partial<Record<Intent, AskBackend>>;
  /** What the rules say of a `how` question. Absent: the answer names no rule. */
  readonly rulesFor?: RulesPort;
  /** Brings the paths up to date as far as it can, then says whether their facts are still behind. */
  staleness?(paths: readonly string[], worktree: string): Promise<'fresh' | 'stale'>;
  /**
   * The outage port: a note that Atlas was unreachable, for the verdict being decided. The Guide never reads the outage
   * log itself, and does not say whether the verdict arrived: the Host knows that.
   */
  outageNote?(): string | undefined;
  /** What the session context says of the rules, asked for only when a context is rendered. The Host reads the rules. */
  ruleNews?(): Pick<SessionContext, 'rules' | 'notice'>;
  /**
   * What the rules say about an edit or a write before it, about what a command changed after it, and about the session's
   * open breaks at Stop. Absent, or undefined: nothing was judged, and nothing blocks.
   */
  judge?(event: TellEvent): Promise<Judged | undefined>;
}

export interface Guide {
  ask(request: AskRequest): Promise<Envelope<Answer>>;
  tell(event: TellEvent): Promise<Envelope<Verdict>>;
}

export function createGuide(deps: GuideDeps): Guide {
  return { ask: (request) => ask(deps, request), tell: (event) => tell(deps, event) };
}
