// From a judgement to counts (MEAS-01, D-22; plan 05-38). Only closed words leave this file: a moment, a verdict kind, a
// rule family, an outcome and an unchecked reason. A rule's own id, a path, a symbol and source text are dropped here,
// before anything is queued. The counts stay on this machine: nothing here opens a connection.
//
// Recording never raises and never holds up an answer. Each call only queues work, which starts after the caller has had
// its turn, and a file that cannot be written ends recording, not the verdict.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import type { Clock } from '../facts/index.ts';
import type { JudgedBreak, Ledger, TellEvent, Verdict } from '../guide/index.ts';
import { UNCHECKED_CODES, createNoopMetrics, openMetrics } from '../metrics/index.ts';
import type {
  FindingOutcome,
  Metrics,
  MetricsEvent,
  MetricsRange,
  MetricsReport,
  RuleFamily,
  UncheckedCode,
  VerdictKind,
  VerdictMoment,
} from '../metrics/index.ts';
import type { RuleId } from '../rulebook/index.ts';

/** How many repositories' files are open at once. */
const OPEN_MAX = 8;
/** How long a write waits for a file that another process has locked. The wait holds up the whole host, so it is short. */
const BUSY_TIMEOUT_MS = 25;
/** The most the vocabulary takes in one verdict. */
const UNCHECKED_MAX = 10_000;
/** How many checked changes are remembered, so that one is counted once as a commit. */
const SEEN_MAX = 64;
const STORE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const FINGERPRINT = /^[0-9a-f]{64}$/;

export interface VerdictMetricsOptions {
  /** The state folder. Absent: nothing is recorded. */
  readonly stateDir: string | undefined;
  /** False: the person turned metrics off. */
  readonly enabled: boolean;
  readonly clock: Clock;
  /** How many events wait for a write before the oldest is dropped. */
  readonly queueMax?: number;
}

export interface CountedRepository {
  readonly identity: { readonly storeId: string };
}

/** What earlier verdicts of the session redirected on the files of a change, as rule ids. */
export interface Before {
  /** Redirected, and not yet counted as followed. */
  readonly open: readonly string[];
  /** Redirected, and counted as followed already. */
  readonly counted: readonly string[];
}

/** One run of a check. */
export interface CheckCounted {
  /** `commit` for the commit hook, `ci` for a base check from the command line, `asked` for any other. */
  readonly moment: 'commit' | 'ci' | 'asked';
  readonly verdict: VerdictKind;
  readonly unchecked: readonly { readonly reason: string }[];
  /** The rules it broke and those that only advised, by id. */
  readonly breaks: readonly string[];
  readonly advice: readonly string[];
  /** A SHA-256 of what was checked. A commit check of the same content is counted once. */
  readonly content?: string;
}

export interface VerdictCounts {
  readonly recording: boolean;
  /** Why nothing is recorded, or not all of it: a fixed code. */
  readonly reason?: string;
  readonly rules: MetricsReport['rules'];
}

export interface VerdictMetrics {
  /** False: the person turned metrics off, or there is no state folder, so nothing is ever recorded. */
  readonly on: boolean;
  /** A verdict on an event. `checked` is the judge's list of rule ids, because the verdict only holds their number. */
  told(repo: CountedRepository, moment: VerdictMoment, verdict: Verdict, told: { readonly checked: readonly string[]; readonly before?: Before }): void;
  committed(repo: CountedRepository, result: CheckCounted): void;
  /** A person allowed a use, or lowered a rule. */
  overruled(repo: CountedRepository, operation: 'allow' | 'lower', family: RuleFamily | undefined): void;
  report(repo: CountedRepository, range: MetricsRange): Promise<VerdictCounts>;
  /** Writes what is queued and closes every file. Later calls record nothing. */
  close(): Promise<void>;
}

/** The one mapping from the Guide's moments to the counted ones. A new moment does not compile without an entry. */
const MOMENTS: Readonly<Record<NonNullable<JudgedBreak['moment']>, VerdictMoment>> = {
  before: 'before_edit',
  after: 'after_command',
  stop: 'stop',
};

export const momentOf = (moment: NonNullable<JudgedBreak['moment']>): VerdictMoment => MOMENTS[moment];

/** A new built-in rule does not compile without its family. */
const FAMILIES: Readonly<Record<RuleId, RuleFamily>> = {
  'atlas/api-availability': 'api_availability',
  'atlas/experimental-api': 'experimental_api',
  'atlas/deprecated-api': 'deprecated_api',
  'atlas/required-reason-api': 'required_reason_api',
  'atlas/protected-files': 'protected_files',
  'atlas/unreviewed-approval': 'unreviewed_approval',
};

/** The closed family of a rule id. A rule that a person wrote has no name here, only where it came from. */
export function familyOf(ruleId: string): RuleFamily | undefined {
  if (ruleId.startsWith('repo/')) return 'authored';
  if (ruleId.startsWith('shared/')) return 'shared';
  return Object.hasOwn(FAMILIES, ruleId) ? FAMILIES[ruleId as RuleId] : undefined;
}

const familiesOf = (ruleIds: readonly string[]): ReadonlySet<RuleFamily> =>
  new Set(ruleIds.flatMap((id) => familyOf(id) ?? []));

const codesOf = (unchecked: readonly { readonly reason: string }[]): UncheckedCode[] =>
  unchecked
    .map(({ reason }) => reason)
    .filter((reason): reason is UncheckedCode => (UNCHECKED_CODES as readonly string[]).includes(reason))
    .slice(0, UNCHECKED_MAX);

const finding = (family: RuleFamily, outcome: FindingOutcome): MetricsEvent => ({ kind: 'finding', family, outcome, count: 1 });

/** The rules a clean edit followed: at once, or after it was redirected for them. */
function followed(verdict: Verdict, checked: readonly string[], before: Before | undefined): MetricsEvent[] {
  if (verdict.kind !== 'proceed') return [];
  const advised = familiesOf((verdict.advice ?? []).map((each) => each.rule.id));
  const open = familiesOf(before?.open ?? []);
  const counted = familiesOf(before?.counted ?? []);
  return [...familiesOf(checked)].flatMap((family) => {
    if (advised.has(family)) return [];
    if (open.has(family)) return [finding(family, 'followed_after_redirect')];
    return counted.has(family) ? [] : [finding(family, 'followed_first_time')];
  });
}

function checkEvents({ moment, verdict, unchecked, breaks, advice }: CheckCounted): MetricsEvent[] {
  const said: MetricsEvent = { kind: 'verdict', moment, verdict, unchecked: codesOf(unchecked) };
  if (moment !== 'commit') return [said];
  const reached = [...familiesOf(breaks)].map((family) => finding(family, 'reached_commit'));
  const unchanged = verdict === 'proceed' ? [...familiesOf(advice)].map((family) => finding(family, 'advice_committed_unchanged')) : [];
  return [said, ...reached, ...unchanged];
}

const digest = (parts: unknown): string => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

/** An event and a verdict on it, as the Guide decided them. */
export interface Decided {
  readonly event: TellEvent;
  readonly verdict: Verdict;
  /** The judge's list of the rules it decided. */
  readonly checked: readonly string[];
  /** The files an edit or a write would leave, from the worktree root. */
  readonly files: readonly string[];
}

const MOMENT_OF_EVENT: Partial<Record<TellEvent['kind'], NonNullable<JudgedBreak['moment']>>> = {
  before_action: 'before',
  after_action: 'after',
  stop: 'stop',
};

/**
 * Counts a decided event once, however often it is delivered, and follows up what the session was redirected for. The
 * session ledger holds the marks, so a restart counts nothing twice. A command's end and a Stop are decided again each
 * time they arrive, so only one that goes further, to an escalation, is counted a second time.
 */
export function countDecided(
  metrics: VerdictMetrics,
  ledger: Pick<Ledger, 'noticeGiven' | 'markNotice' | 'repeats'>,
  repo: CountedRepository & { readonly worktree: string },
  { event, verdict, checked, files }: Decided,
): void {
  const moment = MOMENT_OF_EVENT[event.kind];
  if (!metrics.on || moment === undefined) return;
  const { session_id: session, agent_id: agent } = event.session;
  const first = (mark: string): boolean => {
    if (ledger.noticeGiven(repo.worktree, mark)) return false;
    ledger.markNotice(repo.worktree, mark);
    return true;
  };
  const mark = digest([session, agent ?? null, event.kind, event.id]);
  const fresh = first(`counted:${mark}`);
  const further = verdict.kind === 'escalate' && first(`escalated:${mark}`);
  if (!fresh && !further) return;

  const open = new Set<string>();
  const counted = new Set<string>();
  if (moment === 'before' && verdict.kind === 'proceed') {
    for (const rule of checked) {
      for (const file of files) {
        const times = ledger.repeats(repo.worktree, session, rule, file).target;
        // A rule that redirects again after it was followed can be followed again.
        if (times > 0) (first(`followed:${digest([session, rule, file, times])}`) ? open : counted).add(rule);
      }
    }
  }
  metrics.told(repo, momentOf(moment), verdict, { checked, before: { open: [...open], counted: [...counted] } });
}

/** Whether a file could be made in `directory`: its nearest entry that is there is a folder this process may write. */
function writable(directory: string): boolean {
  let at = directory;
  while (!fs.existsSync(at) && path.dirname(at) !== at) at = path.dirname(at);
  try {
    if (!fs.statSync(at).isDirectory()) return false;
    fs.accessSync(at, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function seenBefore(file: string): readonly string[] {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(parsed) ? parsed.filter((each): each is string => typeof each === 'string' && FINGERPRINT.test(each)) : [];
  } catch {
    return [];
  }
}

export function createVerdictMetrics({ stateDir, enabled, clock, queueMax }: VerdictMetricsOptions): VerdictMetrics {
  const directory = stateDir === undefined ? undefined : path.join(stateDir, 'guide', 'metrics');
  const off = !enabled ? 'disabled' : directory === undefined ? 'no_state_folder' : undefined;
  /** By store id, the one used longest ago first. */
  const files = new Map<string, Metrics>();
  let closed = false;
  /** Every file is opened, written and closed in one line, so no two of these overlap. */
  let chain: Promise<unknown> = Promise.resolve();

  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const next = chain.then(work);
    chain = next.catch(() => undefined);
    return next;
  };

  async function open(storeId: string): Promise<Metrics> {
    const known = files.get(storeId);
    files.delete(storeId);
    if (known !== undefined) {
      files.set(storeId, known);
      return known;
    }
    if (files.size >= OPEN_MAX) {
      const [oldest, held] = files.entries().next().value as [string, Metrics];
      files.delete(oldest);
      await held.close();
    }
    const file = path.join(directory as string, `${storeId}.db`);
    const metrics = await openMetrics(file, { clock }, { busyTimeoutMs: BUSY_TIMEOUT_MS, ...(queueMax === undefined ? {} : { queueMax }) });
    // One that could not be opened is tried again the next time.
    if (metrics.status().recording) files.set(storeId, metrics);
    return metrics;
  }

  /** Queues `events` for a repository, unless `once` names a change that was counted before. */
  function add(repo: CountedRepository, events: () => readonly MetricsEvent[], once?: string): void {
    const { storeId } = repo.identity;
    if (closed || off !== undefined || !STORE_ID.test(storeId)) return;
    // The caller goes on first: an answer is sent before any file is touched.
    void inTurn(async () => {
      await new Promise((resolve) => setImmediate(resolve));
      const metrics = await open(storeId);
      if (!metrics.status().recording) return;
      if (once !== undefined && FINGERPRINT.test(once)) {
        const file = path.join(directory as string, `${storeId}.seen`);
        const seen = seenBefore(file);
        if (seen.includes(once)) return;
        fs.writeFileSync(file, JSON.stringify([...seen, once].slice(-SEEN_MAX)));
      }
      for (const event of events()) metrics.record(event);
    }).catch(() => undefined);
  }

  const nothing = async (range: MetricsRange, reason: string): Promise<VerdictCounts> => ({
    recording: false,
    reason,
    rules: (await createNoopMetrics(reason).report(range)).rules,
  });

  return {
    on: off === undefined,
    told(repo, moment, verdict, { checked, before }) {
      add(repo, () => [
        { kind: 'verdict', moment, verdict: verdict.kind, unchecked: codesOf(verdict.unchecked ?? []) },
        // Only an edit or a write is judged before it is there, so only that one can follow a rule.
        ...(moment === 'before_edit' ? followed(verdict, checked, before) : []),
      ]);
    },
    committed(repo, result) {
      add(repo, () => checkEvents(result), result.moment === 'commit' ? result.content : undefined);
    },
    overruled(repo, operation, family) {
      if (family === undefined) return;
      add(repo, () => [finding(family, operation === 'allow' ? 'person_allowed' : 'rule_lowered')]);
    },
    async report(repo, range) {
      const { storeId } = repo.identity;
      if (off !== undefined) return nothing(range, off);
      if (closed || !STORE_ID.test(storeId)) return nothing(range, 'closed');
      try {
        return await inTurn(async () => {
          // Asking makes no file: a repository nothing was counted for has none.
          if (!files.has(storeId) && !fs.existsSync(path.join(directory as string, `${storeId}.db`))) {
            const { rules } = await createNoopMetrics('empty').report(range);
            return writable(directory as string) ? { recording: true, rules } : { recording: false, reason: 'open_failed', rules };
          }
          const metrics = await open(storeId);
          const { rules } = await metrics.report(range);
          const { recording, reason, dropped } = metrics.status();
          if (!recording) return { recording, reason: reason ?? 'open_failed', rules };
          return dropped > 0 ? { recording: false, reason: 'queue_full', rules } : { recording, rules };
        });
      } catch {
        return nothing(range, 'open_failed');
      }
    },
    async close() {
      closed = true;
      await inTurn(async () => {
        const held = [...files.values()];
        files.clear();
        await Promise.all(held.map((metrics) => metrics.close()));
      }).catch(() => undefined);
    },
  };
}
