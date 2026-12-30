/**
 * `atlas_status`: how current and healthy the index is, from injected ports only (QRY-03). The answer is state,
 * never benefit: it carries counts and flags, no source text, no file paths beyond the repository root, and no
 * value statistics (tokens saved, calls avoided; value-dashboard ADR decision 10). The stale paths and the failed
 * paths are counted and never listed, and the path the store moved a corrupt file to is reduced to a flag.
 */
import path from 'node:path';
import type { DegradedCode, Envelope } from '../facts/index.ts';
import { okEnvelope } from '../facts/index.ts';
import { cleanField } from './cite.ts';
import { ATLAS_STATUS_SCHEMA, errorEnvelope, withDegraded } from './envelope.ts';
import type { CodeMapState, GuideStatus, IndexerStatusLike, PolicyMode, RuleCounts, RuleStatus, StatusPort, WorktreeStateLike } from './types.ts';

/**
 * The policy mode until the Policy module lands in Phase 7 (the module does not exist yet). The Host's status port
 * returns this constant; when Policy arrives the port supplies the real mode and nothing here changes.
 */
export const POLICY_OFF: PolicyMode = 'off';

/**
 * The one sentence `atlas_status` and `status` carry as a hint when the store was rebuilt after corruption or one of the
 * flight recorder's newest answers was an internal error (plan 03-32, DIAGNOSTICS 9.1). Fixed: it names no path, no code and
 * no cause. It is a hint, not a health reason or a degraded code, so a benign repository stays `ok`.
 */
export const BUG_HINT = 'something went wrong; run gsd-atlas bug';

/**
 * What `status` says while the port of the resident host lies outside the person's `host.hookPortRange` (D-26). Fixed
 * text: it names no port and no file.
 */
export const HOOK_PORT_HINT = 'hook_port_outside_range: The hook port is outside host.hookPortRange. Run gsd-atlas init to choose a port inside it.';

/** Why the index is degraded, in the fixed order reasons are reported. */
export const HEALTH_REASONS = [
  'follower',
  'rebuilding',
  'reconciling',
  'stale_files',
  'watch_fallback',
  'indexer_failures',
  'worktree_failed',
] as const;

export type HealthReason = (typeof HEALTH_REASONS)[number];

/** The degraded code that mirrors a health reason, where the closed vocabulary has one. */
const REASON_CODE: Readonly<Partial<Record<HealthReason, DegradedCode>>> = {
  follower: 'follower',
  rebuilding: 'rebuilding',
  reconciling: 'reconciling',
  stale_files: 'stale',
};

/** The `data` of an `atlas_status` answer. */
export interface StatusSnapshot {
  /** The repository root the request named; null when it named none. */
  readonly repo: string | null;
  readonly worktrees: readonly { readonly worktree: string; readonly seq: number; readonly staleCount: number }[];
  /** Each known worktree, whether it is asleep, waking or awake, and why (ADR 65 section 1). */
  readonly states: readonly WorktreeStateLike[];
  readonly store: {
    readonly schemaVersion: number;
    readonly sizeBytes: number;
    /** True when this process holds the writer lease. */
    readonly writerLeaseHeld: boolean;
    /** True when a corrupt store was found, moved aside and rebuilt. */
    readonly rebuilt: boolean;
  };
  /** Null when this process runs no Indexer. */
  readonly indexer: {
    readonly watchMode: string;
    readonly queued: number;
    readonly running: number;
    readonly failed: number;
    readonly reconciling: boolean;
    readonly lastReconcileAt: number | null;
    readonly lastIndexedAt: number | null;
    /**
     * How many files the last Reconcile left out of the index (quick task 261021-re7): by the built-in tooling and
     * build-output defaults and by the repository's `.atlasignore`. Null before any Reconcile recorded it. Counts only: no
     * health reason and no degraded code, so a repository that hides many files stays `ok`.
     */
    readonly excluded: { readonly byDefaults: number; readonly byAtlasignore: number } | null;
  } | null;
  readonly governor: { readonly queued: number; readonly running: number; readonly leases: number };
  /**
   * Citations the index holds (plan 03-28, amendment of 2026-10-18). `filesWithGaps` is how many files, summed over the listed
   * worktrees, hold ADR mentions the index could not store (a comment over the comment size bound, or more mentions than the
   * per-file cap). A count only: it adds no health reason and no degraded code, so a benign repository stays `ok`.
   */
  readonly citations: { readonly filesWithGaps: number };
  readonly tiers: readonly { readonly module: string; readonly grammar: boolean; readonly precise: boolean; readonly platform: boolean }[];
  readonly policy: PolicyMode;
  readonly health: 'ok' | 'degraded';
  readonly reasons: readonly HealthReason[];
  /** Present when the resident host answers. It adds no health reason: `health` is about the index. */
  readonly guide?: GuideStatus;
  /** The back-ends of the Code Map and the routing table, for the worktree asked about. It adds no health reason. */
  readonly code_map?: CodeMapState;
}

type Difference = GuideStatus['difference'][number];

const fieldValue = (value: Difference['confirmed']): string => (value === null ? 'none' : typeof value === 'string' ? value : value.join(', '));

function profileLine({ profile, difference, pending }: GuideStatus): string {
  if (profile === 'unconfirmed') return 'profile unconfirmed: Atlas is advising only';
  const waits = pending === undefined ? '' : `; a change to it waits for a person (${pending}), and the committed one applies`;
  if (profile === 'confirmed') return `profile confirmed${waits}`;
  const fields = difference.map((each) => `${each.field} ${fieldValue(each.confirmed)} -> ${fieldValue(each.proposed)}`).join('; ');
  return `profile changed since a person confirmed it, and the confirmed one applies: ${fields}${waits}`;
}

function hostLine({ host, hook_port }: GuideStatus): string {
  const port = { listening: 'hook port listening', in_use: 'hook port in use, so hooks do not reach this host', off: 'hook port off' }[hook_port];
  const { previous } = host;
  const before =
    previous === null
      ? 'no host before it is known'
      : previous.exit === 'none_recorded'
        ? `the host before it, started ${previous.started_at}, recorded no exit`
        : `the host before it ended (${previous.exit.reason}) at ${previous.exit.at}`;
  return `host pid ${String(host.pid)} (${host.transport}) since ${host.started_at}, ${port}; ${before}`;
}

/** Nothing while no call was refused. */
function refusalLines({ hook_refusals: { token_rejected, token_unreadable, malformed, last_at } }: GuideStatus): string[] {
  const parts = [
    ...(token_rejected === 0 ? [] : [`${String(token_rejected)} with a wrong token`]),
    ...(token_unreadable === 0 ? [] : [`${String(token_unreadable)} while the token file held no token`]),
    ...(malformed === 0 ? [] : [`${String(malformed)} that it could not read as an edit`]),
  ];
  if (parts.length === 0) return [];
  return [
    `hook calls this host refused: ${parts.join(', ')}; last at ${String(last_at)}. Nothing was checked for them. Run gsd-atlas init to give the hooks the current token`,
  ];
}

const noHostFrom = (since: string | null): string => (since === null ? '' : `, no host from ${since}`);

function outageLine({ outages: { count, last_reason, last_at, since } }: GuideStatus): string {
  if (count === 0) {
    const none = 'outages: none told to a session by this host';
    // A host before this one told the last outage, and this one has told none.
    return last_reason === null ? none : `${none}; the last one told was ${last_reason} at ${String(last_at)}${noHostFrom(since)}`;
  }
  return `outages told to a session by this host: ${String(count)}, last ${String(last_reason)} at ${String(last_at)}${noHostFrom(since)}`;
}

/** Nothing while no outage waits in the log. */
function pendingLines({ outages: { pending } }: GuideStatus): string[] {
  const { count, last_reason, last_at, since } = pending;
  if (count === 0) return [];
  return [`outages no session has been told of yet: ${String(count)}, last ${String(last_reason)} at ${String(last_at)}${noHostFrom(since)}`];
}

type Facts = NonNullable<RuleStatus['facts']>;

function factsLine({ state, read_at, failed }: Facts): string {
  if (state === 'ready') return `Node facts: ready${read_at === null ? '' : `, read ${read_at.slice(0, 10)}`}`;
  if (state === 'building') return 'Node facts: being downloaded';
  if (state === 'off') return 'Node facts: download turned off';
  if (failed.length === 0) return 'Node facts: missing, none has been downloaded';
  return `Node facts: missing; ${failed.map(({ source, reason }) => `${source} failed (${reason})`).join(', ')}`;
}

/** One line for each kind of thing there is some of. */
const named = (title: string, items: readonly string[]): string[] => (items.length === 0 ? [] : [`${title}: ${items.join(', ')}`]);

/** What is in force and what is broken. A failed source that the facts line names is not named again. */
function ruleLines({ rules }: GuideStatus): string[] {
  if (rules === undefined) return [];
  const { enforced, advice, facts, unreadable, pending, drafts, review, ended, sources_failed } = rules;
  const said = facts?.state === 'missing' ? facts.failed : [];
  const others = sources_failed.filter((each) => !said.some(({ source, reason }) => source === each.source && reason === each.reason));
  return [
    ...(facts === undefined ? [] : [`rules: ${String(enforced)} enforced, ${String(advice)} advice only`, factsLine(facts)]),
    ...(unreadable.length === 0 ? [] : [`rule files that cannot be read: ${String(unreadable.length)}`]),
    ...unreadable.map(({ path, problem }) => `cannot read ${path} (${problem})`),
    ...named('changes that wait for approval, while the committed version applies', pending),
    ...named('drafts that wait for approval', drafts),
    ...named('exceptions to review, because the fact behind them changed', review),
    ...named('exceptions that ended', ended),
    ...others.map(({ source, reason }) => `source failed: ${source} (${reason})`),
  ];
}

const lastSeen = (at: string | null, never: string): string => (at === null ? never : `last seen ${at}`);

/** Codex runs a new hook only after a person trusts it, so a Codex that was never heard names where that is done. */
function surfaceLines({ surfaces }: GuideStatus): string[] {
  if (surfaces === undefined) return [];
  return [
    `Claude Code: ${lastSeen(surfaces.claude_code.last_seen, 'not seen yet')}`,
    `Codex: ${lastSeen(surfaces.codex.last_seen, 'not seen yet; it runs a new hook only after it is trusted with /hooks')}`,
  ];
}

/** The moments of a verdict in words, in the order they are said. */
const MOMENTS: Readonly<Record<string, string>> = {
  before_edit: 'before an edit',
  after_command: 'after a command',
  stop: 'at stop',
  commit: 'at a commit',
  ci: 'in CI',
  asked: 'when asked',
};
const KINDS = ['proceed', 'redirect', 'escalate'] as const;

/**
 * The counts in words: verdicts by moment, rules followed and breaks that reached a commit, then what a person overruled
 * apart from the advice that was committed unchanged (D-22), and the rules left unchecked by reason.
 */
function countLines(counts: RuleCounts | undefined): string[] {
  if (counts === undefined) return [];
  const { recording, reason, verdicts, findings, unchecked } = counts;
  const off = recording ? [] : [`rule counts: not recording (${String(reason)})`];
  const moments = Object.entries(MOMENTS).flatMap(([moment, words]) => {
    const kinds = KINDS.flatMap((kind) => {
      const count = verdicts[moment]?.[kind] ?? 0;
      return count === 0 ? [] : [`${String(count)} ${kind}`];
    });
    return kinds.length === 0 ? [] : [`${words}: ${kinds.join(', ')}`];
  });
  if (moments.length === 0 && Object.keys(findings).length === 0 && Object.keys(unchecked).length === 0) {
    return recording ? ['rule counts: none yet'] : off;
  }
  const total = (outcome: string): number => Object.values(findings).reduce((sum, outcomes) => sum + (outcomes[outcome] ?? 0), 0);
  const allowed = total('person_allowed');
  const lowered = total('rule_lowered');
  const reasons = Object.entries(unchecked)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([why, count]) => `${why} ${String(count)}`);
  return [
    ...off,
    ...(moments.length === 0 ? [] : [`rule verdicts: ${moments.join('; ')}`]),
    `rules followed: ${String(total('followed_first_time'))} at once, ${String(total('followed_after_redirect'))} after a redirect; breaks that reached a commit: ${String(total('reached_commit'))}`,
    `a person overruled a rule: ${String(allowed + lowered)} (uses allowed ${String(allowed)}, rules lowered ${String(lowered)})`,
    `advice committed unchanged: ${String(total('advice_committed_unchanged'))}`,
    `rules not checked: ${reasons.length === 0 ? 'none' : reasons.join(', ')}`,
  ];
}

/**
 * The text of `status`'s resident host part: one line for the profile, the lines of the rules, one for the host and one
 * for each agent host, any refused hook calls and the outages told, and last, while some wait, one for the outages no
 * session has been told of.
 */
export function guideLines(guide: GuideStatus): string[] {
  const said = [profileLine(guide), ...ruleLines(guide), ...countLines(guide.counts), hostLine(guide)];
  if (guide.hook_port_hint !== undefined) said.push(guide.hook_port_hint);
  said.push(...surfaceLines(guide));
  return [...said, ...refusalLines(guide), outageLine(guide), ...pendingLines(guide)];
}

/** Why a worktree is in its state, in words. The reasons are a closed list (ADR 65): none holds repository text. */
const WORKTREE_REASON_WORDS: Readonly<Record<string, string>> = {
  not_used_yet: 'not used yet',
  requested: 'asked about',
  wake_failed: 'could not be woken',
  follower: 'another process holds the writer',
  git_unreadable: 'git cannot read it',
};

/** The worktree states as text: one line for each, under the folder's own name. */
export function worktreeLines(states: readonly WorktreeStateLike[]): string[] {
  return states.map(({ worktree, state, reason }) => `${path.basename(worktree)}: ${state} (${WORKTREE_REASON_WORDS[reason] ?? reason})`);
}

/** At most this many lines say what the Code Map is, the last of them saying what was left out. */
const CODE_MAP_LINES = 8;

type BackEndShown = CodeMapState['back_ends'][number];

const SYNC_WORDS: Readonly<Record<BackEndShown['synced'], string>> = {
  current: 'no change waits to be read',
  behind: 'can be behind the files',
  none: 'has not read the files',
};

/** The states of a back-end that answers no question now. */
const DOWN_WORDS: Readonly<Record<Exclude<BackEndShown['state'], 'ready' | 'behind'>, string>> = {
  not_installed: 'not installed',
  starting: 'starts now',
  failed: 'failed',
  off: 'off',
};

const FAILURE_WORDS: Readonly<Record<NonNullable<BackEndShown['reason']>, string>> = {
  no_index: 'because it has no index for this worktree',
  closed: 'because it was closed',
  internal_error: 'because of an internal error',
};

const listed = (words: readonly string[]): string =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1) ?? ''}`;

function backEndLine({ id, version, state, tiers, synced, reason, as_of }: BackEndShown): string {
  const name = cleanField(version === null ? id : `${id} ${version}`);
  const then = as_of === undefined ? '' : ', as it was at the last use of the worktree';
  if (state !== 'ready' && state !== 'behind') {
    return `code map: ${name}: ${DOWN_WORDS[state]}${reason === undefined ? '' : `, ${FAILURE_WORDS[reason]}`}${then}`;
  }
  const held = tiers.length === 0 ? '' : `${listed(tiers)} ${tiers.length === 1 ? 'tier' : 'tiers'}, `;
  const read = synced === 'none' || state === 'ready' ? synced : 'behind';
  return `code map: ${name}: ${held}${SYNC_WORDS[read]}${then}`;
}

/** One line for each route, over the kinds that share it. The languages are named only where those of a kind differ. */
function routeLines(routing: CodeMapState['routing']): string[] {
  const split = new Set(routing.map((row) => row.kind).filter((kind, at, kinds) => kinds.indexOf(kind) !== at));
  const shared = new Map<string, { readonly row: CodeMapState['routing'][number]; readonly kinds: string[] }>();
  for (const row of routing) {
    const key = JSON.stringify([row.back_ends, row.shadow, split.has(row.kind) ? row.languages : null]);
    const line = shared.get(key) ?? { row, kinds: [] };
    line.kinds.push(row.kind.replaceAll('_', ' '));
    shared.set(key, line);
  }
  return [...shared.values()].map(({ row, kinds }) => {
    const languages = routing.some((each) => each !== row && each.kind === row.kind) ? ` (${row.languages.join(', ')})` : '';
    const what = `${listed(kinds)}${languages}`;
    if (row.back_ends.length === 0) return `code map: Atlas has no part for ${what}`;
    const chain = `${row.back_ends.join(', then ')}${row.back_ends.length > 1 ? ',' : ''}`;
    const beside = row.shadow === undefined ? '' : `, and also asks ${row.shadow}, to compare`;
    return `code map: Atlas asks ${chain} about ${what}${beside}`;
  });
}

/** The Code Map as text: each back-end, then which questions it gets. */
export function codeMapLines({ back_ends, routing }: CodeMapState): string[] {
  const lines = [...back_ends.map(backEndLine), ...routeLines(routing)];
  if (lines.length <= CODE_MAP_LINES) return lines;
  const left = lines.length - CODE_MAP_LINES + 1;
  return [...lines.slice(0, CODE_MAP_LINES - 1), `code map: ${String(left)} more lines, which \`gsd-atlas status --json\` gives`];
}

const UNAVAILABLE_MESSAGE ='The index status is not available from this host right now.';

const unavailable = (message: string): Envelope => errorEnvelope('unavailable', message);

export async function runStatus(ports: StatusPort | undefined, repo: string | undefined): Promise<Envelope> {
  if (ports === undefined) return unavailable('atlas_status needs the host to supply its status ports; this host has none.');
  let snapshot: StatusSnapshot;
  let hinted = false;
  try {
    const store = await ports.store();
    const indexer = ports.indexer();
    const governor = ports.governor();
    const worktrees = store.worktrees.map((entry) => ({ worktree: cleanField(entry.worktree), seq: entry.seq, staleCount: entry.stalePaths }));
    const states = ports.worktreeStates().map(({ worktree, state, reason }) => ({ worktree: cleanField(worktree), state, reason }));

    const reasons: HealthReason[] = [];
    const add = (reason: HealthReason, when: boolean): void => {
      if (when) reasons.push(reason);
    };
    add('follower', !store.writerLeaseHeld);
    add('rebuilding', store.rebuiltAfterCorruption !== undefined);
    add('reconciling', indexer !== null && indexer.reconciling);
    add('stale_files', worktrees.some((entry) => entry.staleCount > 0));
    add('watch_fallback', indexer !== null && indexer.watchMode === 'reconcile-only');
    add('indexer_failures', indexer !== null && indexer.failed.length > 0);
    // A sleeping worktree is no fault; one that could not be woken is.
    add('worktree_failed', states.some((each) => each.reason === 'wake_failed'));
    const guide = await guideOf(ports, repo);
    const codeMap = await codeMapOf(ports, repo);

    snapshot = {
      repo: repo === undefined || repo === '' ? null : cleanField(repo),
      worktrees,
      states,
      store: {
        schemaVersion: store.schemaVersion,
        sizeBytes: store.sizeBytes,
        writerLeaseHeld: store.writerLeaseHeld,
        rebuilt: store.rebuiltAfterCorruption !== undefined,
      },
      indexer:
        indexer === null
          ? null
          : {
              watchMode: cleanField(indexer.watchMode),
              queued: indexer.queued,
              running: indexer.running,
              failed: indexer.failed.length,
              reconciling: indexer.reconciling,
              lastReconcileAt: indexer.lastReconcile === null ? null : indexer.lastReconcile.at,
              lastIndexedAt: indexer.lastIndexedAt,
              excluded: excludedOf(indexer.lastReconcile),
            },
      governor: { queued: governor.queued, running: governor.running, leases: governor.leases },
      citations: { filesWithGaps: store.worktrees.reduce((sum, entry) => sum + entry.citationGapFiles, 0) },
      tiers: ports.tiers().map((entry) => ({
        module: cleanField(entry.module),
        grammar: entry.tiers.some((tier) => tier.tier === 'grammar' && tier.active),
        precise: entry.tiers.some((tier) => tier.tier === 'precise' && tier.active),
        platform: entry.tiers.some((tier) => tier.tier === 'platform' && tier.active),
      })),
      policy: ports.policy(),
      health: reasons.length === 0 ? 'ok' : 'degraded',
      reasons,
      ...(guide === undefined ? {} : { guide }),
      ...(codeMap === undefined ? {} : { code_map: codeMap }),
    };
    hinted = store.rebuiltAfterCorruption !== undefined || recentInternalError(ports);
  } catch {
    // The port's own error text is not echoed: it can quote paths.
    return unavailable(UNAVAILABLE_MESSAGE);
  }

  const codes: DegradedCode[] = [];
  for (const reason of snapshot.reasons) {
    const code = REASON_CODE[reason];
    if (code !== undefined) codes.push(code);
  }
  return withDegraded(okEnvelope(ATLAS_STATUS_SCHEMA, snapshot, [], hinted ? { hints: [BUG_HINT] } : undefined), codes);
}

/** The exclusion counts of the last Reconcile as two plain numbers, or null when none were recorded (nothing else is copied). */
function excludedOf(last: IndexerStatusLike['lastReconcile']): { readonly byDefaults: number; readonly byAtlasignore: number } | null {
  const counts = last?.excluded;
  return counts === undefined ? null : { byDefaults: counts.byDefaults, byAtlasignore: counts.byAtlasignore };
}

/** The resident host's part, or nothing: a port that throws does not make the index status unavailable. */
async function guideOf(ports: StatusPort, repo: string | undefined): Promise<GuideStatus | undefined> {
  try {
    return await ports.guide?.(repo === '' ? undefined : repo);
  } catch {
    return undefined;
  }
}

/** True when the recorder port says a recent answer was an internal error. A port that throws, or none, says no. */
function recentInternalError(ports: StatusPort): boolean {
  try {
    return ports.recentInternalError?.() === true;
  } catch {
    return false;
  }
}

/** The Code Map for the worktree named, or nothing: a port that throws does not make the index status unavailable. */
async function codeMapOf(ports: StatusPort, repo: string | undefined): Promise<CodeMapState | undefined> {
  if (repo === undefined || repo === '') return undefined;
  try {
    return await ports.codeMap?.(repo);
  } catch {
    return undefined;
  }
}
