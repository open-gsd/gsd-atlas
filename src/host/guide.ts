/**
 * The resident host's Guide (ADR 31 decisions 1, 7 and 13, Proposed): the ports the Guide module asks for, filled by
 * the Host with the Rulebook's environment profile, the Tenant's freshness and a session ledger under the state
 * directory. One composition serves every surface, so one event gets one verdict wherever it arrives. The Rulebook
 * also judges the edits and writes the Guide is told of, and the diff check looks around each command and at Stop.
 *
 * The Guide's profile port answers at once and the Rulebook reads files, so each request reads the profile first and
 * hands the Guide what it read. The ledger is shared by every request.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DEGRADED_CODES, okEnvelope } from '../facts/index.ts';
import type { Clock, Envelope, Request } from '../facts/index.ts';
import { DEFAULT_BUDGET_TOKENS, askRequestSchema, createGuide, eventKey, openLedger, tellEventSchema } from '../guide/index.ts';
import type { AskBackend, AskRequest, BuiltIntent, EventKind, GuideDeps, Ledger, TellEvent, Verdict } from '../guide/index.ts';
import { dropOutages, keepLastTold, lastToldOutage, outagesWithout, pendingOutages } from '../host-transport/index.ts';
import type { HostStart, Outage, OutageLog, OutageReason } from '../host-transport/index.ts';
import { buildRequest, cleanField, errorEnvelope, weakestTier } from '../query/index.ts';
import type { GuideStatus } from '../query/index.ts';
import type { ProfileReading } from '../rulebook/index.ts';
import { createDiffCheck } from './diff-check.ts';
import type { DiffCheck, LeftFile } from './diff-check.ts';
import type { HeadOf } from './head.ts';
import { createProfileReader } from './profile-reading.ts';
import type { ProfileReader } from './profile-reading.ts';
import type { Resolved } from './route.ts';
import type { HostRulebook } from './rulebook.ts';
import type { HookPortState, HookRefusals, RequestContext } from './types.ts';

export const ASK_KIND = 'ask';
export const TELL_KIND = 'tell';

/** Where the session ledger is, under the state directory (the Open GSD team's ruling `Q12 = persist`, plan 04-19). */
const LEDGER = ['guide', 'ledger.db'] as const;

type ProfileStatus = ReturnType<GuideDeps['profileStatus']>;

/**
 * The events decided every time: a session start and a compaction send the same id again after the profile or the outage
 * log has changed, and a command's end and a Stop are about the files as they are then. Every other event is answered
 * once, and again with the stored verdict.
 */
const DECIDED_EVERY_TIME: ReadonlySet<EventKind> = new Set(['session_start', 'before_compaction', 'after_action', 'stop']);

/** What the Guide is told when there is no repository to read a profile from: nothing was confirmed. */
const UNCONFIRMED: ProfileStatus = { status: 'unconfirmed', advising_only: true };

export interface ComposeGuideOptions {
  /** Undefined: this Host keeps no state, so it has no ledger and serves no Guide. */
  readonly stateDir: string | undefined;
  readonly clock: Clock;
  /** The directory a question that names no repository is about. */
  readonly cwd: string;
  /** The code tools as this caller may use them: the path a `code_*` request takes. */
  query(request: Request, context: RequestContext): Promise<Envelope>;
  /** The repository around `directory`, or null when there is none. */
  resolveRepo(directory: string): Promise<Resolved | null>;
  /** Brings `paths` (worktree-relative) up to date as far as it can. It never creates a store. */
  freshness(repo: Resolved, paths: readonly string[]): Promise<'fresh' | 'stale'>;
  /** The outage log this Host tells the next session about. Only the resident host has one. */
  readonly outageLog?: OutageLog | undefined;
  /**
   * Judges the edits and writes the Guide is told of. Absent: nothing is judged. With `findingsOf`, commands are looked at
   * before and after, and Stop, as well.
   */
  readonly rulebook?: (Pick<HostRulebook, 'judgeEvent'> & Partial<Pick<HostRulebook, 'findingsOf'>>) | undefined;
  /** The host's reader of the profile. Absent: the Guide makes its own. */
  readonly readProfile?: ProfileReader['read'] | undefined;
  /** Called with the profile read for each event, before the event is decided. It must not wait for anything. */
  onReading?(reading: ProfileReading, repo: Resolved): void;
}

/** A number of outages and the last of them. */
export interface OutageSummary {
  readonly count: number;
  readonly last_reason: OutageReason | null;
  readonly last_at: string | null;
  /** The start of the latest window in which no host was running. */
  readonly since: string | null;
}

/**
 * The outages for `status`: `count` of those this Host has told in its life, the last one told, by this Host or one
 * before it, and `pending`, the ones that wait in the log. One counts as told once its reply was delivered.
 */
export interface OutageCounts extends OutageSummary {
  readonly pending: OutageSummary;
}

/**
 * What outages, oldest first, add up to after `before`, and `down`, the latest of them that names a window. A line with
 * a window is a host's word about its predecessor; a client may have logged a failure after it, so the window is not
 * only read from the last.
 */
function addUp(before: OutageSummary, outages: readonly Outage[]): { readonly sum: OutageSummary; readonly down: Outage | undefined } {
  const last = outages.at(-1);
  if (last === undefined) return { sum: before, down: undefined };
  const down = outages.findLast((each) => each.since !== undefined);
  return { sum: { count: before.count + outages.length, last_reason: last.reason, last_at: last.at, since: down?.since ?? before.since }, down };
}

const NO_OUTAGES: OutageSummary = { count: 0, last_reason: null, last_at: null, since: null };

export interface HostGuide {
  ask(request: Request, context: RequestContext): Promise<Envelope>;
  /** `context` says when the reply was delivered. Without one it is as soon as it is returned. */
  tell(request: Request, context?: RequestContext): Promise<Envelope>;
  outageCounts(): OutageCounts;
  close(): Promise<void>;
}

export interface StatusGuideFacts {
  /** This process's start and the host before it. */
  readonly start: Pick<HostStart, 'record' | 'previous'>;
  readonly transport: string;
  readonly hookPort: HookPortState;
  readonly hookRefusals: HookRefusals;
  readonly outages: OutageCounts;
  /** The host's own reader, so that `status` says what every other answer says. */
  readonly readProfile?: ProfileReader['read'] | undefined;
}

/** What `status` shows of the resident host for one worktree: its profile, this process, the one before it and the outages. */
export async function statusGuide(
  repo: HeadOf,
  { start: { record, previous }, transport, hookPort, hookRefusals, outages, readProfile = createProfileReader().read }: StatusGuideFacts,
): Promise<GuideStatus> {
  return {
    ...(await profilePart(readProfile, repo)),
    hook_port: hookPort,
    hook_refusals: hookRefusals,
    host: {
      transport,
      pid: record.pid,
      started_at: record.started_at,
      previous:
        previous === undefined
          ? null
          : {
              started_at: previous.started_at,
              exit: previous.exit === undefined ? 'none_recorded' : { at: previous.exit.at, reason: previous.exit.reason },
            },
    },
    outages,
  };
}

/**
 * The arguments without `repo` and `cwd`, and the directory they named. The socket client adds `cwd` to a request that
 * names no repository; the Guide's inputs are strict and name their worktree themselves.
 */
function splitSelection(args: unknown): { readonly given: unknown; readonly named: string | undefined } {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return { given: args, named: undefined };
  const { repo, cwd, ...given } = args as Record<string, unknown>;
  const named = typeof repo === 'string' ? repo : typeof cwd === 'string' ? cwd : undefined;
  return { given, named };
}

/** The arguments, with the request's own budget when they name none, as the code tools read it. */
function withBudget({ args, budget_tokens }: Request): unknown {
  if (budget_tokens === undefined || typeof args !== 'object' || args === null || Array.isArray(args)) return args;
  return { budget_tokens, ...args };
}

const unknownWorktree = (): Envelope => errorEnvelope('unknown_worktree', 'The worktree must be an absolute directory inside a git repository.');

const noLedger = (): Envelope => errorEnvelope('ledger_unavailable', 'This host could not open its session ledger.');

/** The repository's profile as it was read. Undefined: it can not be read, so it was not confirmed. */
async function readingOf(read: ProfileReader['read'], repo: Resolved): Promise<ProfileReading | undefined> {
  try {
    return await read(repo);
  } catch {
    return undefined;
  }
}

/** Where the profile stands, as the Guide is told it. */
const statusOf = (reading: ProfileReading | undefined): ProfileStatus =>
  reading === undefined ? UNCONFIRMED : { status: reading.status, advising_only: reading.advising_only };

/** A difference's value, made safe to show: it was read from the repository's files. */
const cleanValue = (value: string | readonly string[] | null): string | readonly string[] | null =>
  value === null ? null : typeof value === 'string' ? cleanField(value) : value.map(cleanField);

/** The profile as `status` shows it: where it stands and, when an input changed, which fields differ. */
async function profilePart(read: ProfileReader['read'], repo: HeadOf): Promise<Pick<GuideStatus, 'profile' | 'advising_only' | 'difference' | 'pending'>> {
  try {
    const reading = await read(repo);
    const difference =
      reading.status === 'changed'
        ? reading.difference.map(({ field, confirmed, proposed }) => ({ field, confirmed: cleanValue(confirmed), proposed: cleanValue(proposed) }))
        : [];
    // One of Atlas's own reason codes, never repository text.
    const pending = reading.status === 'unconfirmed' || reading.pending === undefined ? {} : { pending: reading.pending };
    return { profile: reading.status, advising_only: reading.advising_only, difference, ...pending };
  } catch {
    return { profile: UNCONFIRMED.status, advising_only: UNCONFIRMED.advising_only, difference: [] };
  }
}

/** Event paths are relative to the session's directory, which may be below the worktree root; the facts are keyed by the root. */
export function fromRoot(repo: Resolved, directory: string, paths: readonly string[]): string[] {
  let real = directory;
  try {
    real = fs.realpathSync.native(directory);
  } catch {
    // The directory was removed since it resolved; its paths are read as given.
  }
  return paths.map((file) => path.relative(repo.worktree, path.resolve(real, file)).split(path.sep).join('/'));
}

// ---------------------------------------------------------------------------------------------
// The back-ends of `ask how` and `ask impact`: the alpha's code tools, asked as a `code_*` request would ask them.

/** The most symbols one question is answered about. */
const MAX_SYMBOLS = 5;
const NAME_A_SYMBOL = 'Name a symbol in "symbols" to get facts about it.';
const MORE_SYMBOLS = `Only the first ${String(MAX_SYMBOLS)} symbols were answered. Ask again about the others.`;
const PAGE_ONE = 'Some results were cut. Ask about one symbol, with its "more" value as "cursor", to page through it.';

type CodeTool = 'code_context' | 'code_impact';
type Query = (request: Request) => Promise<Envelope>;

const resultCount = (reply: Envelope): number => (reply.data as { results?: readonly unknown[] } | null)?.results?.length ?? 0;

/** One symbol's answer. A name no definition has exactly gets the names near it, when there are any. */
async function aboutSymbol(tool: CodeTool, name: string, asked: AskRequest, budget: number, query: Query): Promise<Envelope> {
  const common = { name, repo: asked.worktree, budget_tokens: budget };
  const found = await query(
    buildRequest(tool, {
      ...common,
      ...(asked.paths?.length === 1 ? { path: asked.paths[0] } : {}),
      ...(asked.cursor === undefined ? {} : { more: asked.cursor }),
    }),
  );
  if (tool !== 'code_context' || !found.ok || found.truncated === true || resultCount(found) > 0) return found;
  // A `code_find` cursor would not continue a context question, so none is given.
  const { more: _more, ...near } = await query(buildRequest('code_find', common));
  return near.ok && resultCount(near) > 0 ? near : found;
}

/** A reply with its citation and text ids prefixed, and its text fenced with `nonce`, so several can share one envelope. */
function apart(reply: Envelope, prefix: string, nonce: string): { readonly reply: Envelope; readonly data: object } {
  const own = reply.untrusted_text?.nonce ?? nonce;
  return {
    data: JSON.parse(
      JSON.stringify(reply.data, (key, value: unknown) => (key === 'citation' && typeof value === 'string' ? prefix + value : value)),
    ) as object,
    reply: {
      ...reply,
      citations: (reply.citations ?? []).map((citation) => ({
        ...citation,
        id: prefix + citation.id,
        ...(citation.text_ref === undefined ? {} : { text_ref: prefix + citation.text_ref }),
      })),
      untrusted_text: {
        nonce,
        // The text never holds its own nonce (Query omits such a line), so only the fence's two markers change.
        entries: (reply.untrusted_text?.entries ?? []).map((entry) => ({ ref: prefix + entry.ref, text: entry.text.replaceAll(own, nonce) })),
      },
    },
  };
}

/** Several symbols' answers as one envelope: `result.symbols` holds each, in the order asked. */
function together(replies: readonly Envelope[]): Envelope {
  const nonce = replies.find((each) => each.untrusted_text !== undefined)?.untrusted_text?.nonce;
  const parts = replies.map((each, index) => apart(each, `s${String(index + 1)}-`, nonce ?? ''));
  const all = parts.map((part) => part.reply);
  const truncated = all.some((each) => each.truncated === true);
  const watermarks = all.flatMap((each) => each.watermark ?? []);
  const degraded = DEGRADED_CODES.filter((code) => all.some((each) => each.degraded?.includes(code)));
  const hints = [...new Set([...all.flatMap((each) => each.hints ?? []), ...(truncated ? [PAGE_ONE] : [])])];
  const data = { symbols: parts.map(({ data, reply }) => ({ ...data, ...(reply.more === undefined ? {} : { more: reply.more }) })) };
  const envelope = okEnvelope(all[0]?.schema ?? '', data, all.flatMap((each) => each.diagnostics), {
    citations: all.flatMap((each) => each.citations ?? []),
    ...(watermarks.length === 0
      ? {}
      : {
          watermark: {
            seq: Math.max(...watermarks.map((mark) => mark.seq)),
            stalePaths: [...new Set(watermarks.flatMap((mark) => mark.stalePaths))],
          },
        }),
    ...(nonce === undefined ? {} : { untrusted_text: { nonce, entries: all.flatMap((each) => each.untrusted_text?.entries ?? []) } }),
    ...(truncated ? { truncated: true } : {}),
    ...(hints.length === 0 ? {} : { hints }),
    tier: weakestTier(all.map((each) => each.tier)),
  });
  return degraded.length === 0 ? envelope : { ...envelope, degraded };
}

function codeBackend(tool: CodeTool, query: Query): AskBackend {
  return async (asked) => {
    const symbols = [...new Set(asked.symbols ?? [])];
    if (symbols.length === 0) {
      return { ...okEnvelope('', null, [], { hints: [NAME_A_SYMBOL], tier: 'none' }), degraded: ['no_rules'] };
    }
    const named = symbols.slice(0, MAX_SYMBOLS);
    // The budget is for the whole answer, so the symbols share it.
    const budget = Math.max(1, Math.floor((asked.budget_tokens ?? DEFAULT_BUDGET_TOKENS) / named.length));
    const replies: Envelope[] = [];
    for (const name of named) {
      const reply = await aboutSymbol(tool, name, asked, budget, query);
      if (!reply.ok) return reply;
      replies.push(reply);
    }
    const whole = replies.length === 1 ? (replies[0] as Envelope) : together(replies);
    return symbols.length === named.length ? whole : { ...whole, hints: [...(whole.hints ?? []), MORE_SYMBOLS] };
  };
}

// ---------------------------------------------------------------------------------------------
// The repository of a request. Resolving one asks git, and a hook asks before every edit, so an answer is kept for as
// long as the directory belongs to the same `.git` entry, which is read without starting a process.

/** The nearest directory at or above `directory` that holds `.git`, and which entry that is. Undefined: there is none. */
function gitEntryOf(directory: string): string | undefined {
  try {
    let current = fs.realpathSync.native(directory);
    for (;;) {
      const entry = fs.lstatSync(path.join(current, '.git'), { throwIfNoEntry: false });
      if (entry !== undefined) return `${current}\0${String(entry.dev)}:${String(entry.ino)}`;
      const parent = path.dirname(current);
      if (parent === current) return undefined;
      current = parent;
    }
  } catch {
    return undefined;
  }
}

function keptResolver(resolveRepo: ComposeGuideOptions['resolveRepo']): ComposeGuideOptions['resolveRepo'] {
  const kept = new Map<string, { readonly entry: string; readonly repo: Resolved }>();
  return async (directory) => {
    if (!path.isAbsolute(directory)) return null;
    const entry = gitEntryOf(directory);
    const known = kept.get(directory);
    if (known !== undefined && known.entry === entry) return known.repo;
    const repo = await resolveRepo(directory);
    // A repository with no commit yet has no identity of its own, so it is asked about again.
    if (entry !== undefined && repo !== null && repo.identity.rootCommit !== null) kept.set(directory, { entry, repo });
    else kept.delete(directory);
    return repo;
  };
}

export function composeGuide(options: ComposeGuideOptions): HostGuide {
  const { stateDir, clock, outageLog: log, readProfile = createProfileReader().read } = options;
  let opening: Promise<Ledger> | undefined;
  let closed = false;
  // The last outage a host before this one told a session about is still the last one told; `count` is this Host's own.
  const kept = log === undefined ? undefined : lastToldOutage(log);
  let told: OutageSummary = { ...addUp(NO_OUTAGES, kept === undefined ? [] : [kept]).sum, count: 0 };

  /** The outages each reply on its way to a client names. They wait in the log still, and no other reply names them. */
  const carried = new Set<readonly Outage[]>();

  /**
   * The outage port of one request, and what it gave to the reply. The log is only read here, so an outage whose reply
   * is lost, or whose host ends, is still waiting. Nothing here throws, as the outage log does not.
   */
  function outagePort(log: OutageLog): { note(): string | undefined; settle(delivered: boolean): void } {
    const named: Outage[] = [];
    return {
      note() {
        named.push(...outagesWithout(pendingOutages(log), [...carried].flat()));
        const last = named.at(-1);
        if (last === undefined) {
          // What another reply names stays. A log that holds nothing else to tell is only cleaned.
          dropOutages(log, []);
          return undefined;
        }
        carried.add(named);
        const { down } = addUp(NO_OUTAGES, named);
        const times = `${String(named.length)} ${named.length === 1 ? 'time' : 'times'}`;
        const note = `Atlas was unreachable ${times} (last: ${last.reason}, ${last.at})`;
        return down === undefined ? note : `${note}; it was not running from ${String(down.since)} to ${down.at}, and edits then were not checked`;
      },
      settle(delivered) {
        const last = named.at(-1);
        if (!carried.delete(named) || last === undefined || !delivered) return;
        told = addUp(told, named).sum;
        keepLastTold(log, { at: last.at, surface: last.surface, reason: last.reason, ...(told.since === null ? {} : { since: told.since }) });
        dropOutages(log, named);
      },
    };
  }

  /** The ledger, opened by the first request. A failed open is tried again by the next one. */
  async function ledgerNow(): Promise<Ledger | undefined> {
    if (stateDir === undefined || closed) return undefined;
    opening ??= openLedger({ file: path.join(stateDir, ...LEDGER), clock });
    try {
      return await opening;
    } catch {
      opening = undefined;
      return undefined;
    }
  }

  /** The diff check of one request: uses are counted under the profile read for it. */
  function diffCheckFor(reading: ProfileReading): DiffCheck<Resolved> | undefined {
    const { rulebook } = options;
    if (rulebook?.findingsOf === undefined) return undefined;
    return createDiffCheck<Resolved>({
      sourceTree: (repo) => repo.tree,
      ledgerOf: ledgerNow,
      findingsOf: (repo, file, content) => rulebook.findingsOf?.(repo, file, content, reading) ?? Promise.resolve(null),
      clock,
    });
  }

  /** What one request brings to its Guide beside the repository and its profile. */
  interface Brought {
    readonly backends?: GuideDeps['backends'];
    readonly outageNote?: GuideDeps['outageNote'];
    readonly diffCheck?: DiffCheck<Resolved> | undefined;
    /** Given the files an edit or a write would leave, as the judgement built them. */
    onJudged?(left: readonly LeftFile[]): void;
  }

  /** A Guide for one request: `reading` was read from its repository, and `backends` ask with its caller's powers. */
  function guideFor(
    ledger: Ledger,
    repo: Resolved | undefined,
    reading: ProfileReading | undefined,
    { backends = {}, outageNote, diffCheck, onJudged }: Brought = {},
  ) {
    const profile = statusOf(reading);
    const { rulebook } = options;
    // A judgement that failed let the action through for no reason worth keeping: that verdict is not stored, so the
    // same event is judged anew.
    let failed = false;
    const keeps = (verdict: Verdict): boolean => !failed || verdict.kind !== 'proceed';
    const stored: Ledger = {
      ...ledger,
      put: (key, verdict) => {
        if (keeps(verdict)) ledger.put(key, verdict);
      },
      settle: (key, verdict, redirected) => {
        if (keeps(verdict)) ledger.settle(key, verdict, redirected);
      },
    };
    /** What a command changed, or what the session left open at Stop, in the Guide's words. */
    const lookedAt = async (at: Resolved, event: TellEvent) => {
      if (diffCheck === undefined) return undefined;
      const found =
        event.kind === 'stop'
          ? { breaks: [], ...(await diffCheck.atStop(at, event.session)) }
          : await diffCheck.after(at, event.session, event.id);
      const { breaks, open, unread, elsewhere } = found;
      return { breaks, open, unread, elsewhere, advice: [], unchecked: [], checked: [] };
    };
    const judgeFor = async (at: Resolved, under: ProfileReading, event: TellEvent) => {
      try {
        if (event.kind !== 'before_action') return await lookedAt(at, event);
        const judged = await rulebook?.judgeEvent(at, event, under);
        failed = judged?.failed === true;
        if (judged?.left !== undefined) onJudged?.(judged.left);
        return judged;
      } catch (error) {
        failed = true;
        throw error;
      }
    };
    return createGuide({
      ledger: stored,
      clock,
      profileStatus: () => profile,
      backends,
      ...(repo === undefined
        ? {}
        : {
            repositoryOf: () => repo.worktree,
            staleness: (paths: readonly string[], directory: string) => options.freshness(repo, fromRoot(repo, directory, paths)),
          }),
      ...(rulebook === undefined || repo === undefined || reading === undefined
        ? {}
        : { judge: (event: TellEvent) => judgeFor(repo, reading, event) }),
      ...(outageNote === undefined ? {} : { outageNote }),
    });
  }

  const resolve = keptResolver(options.resolveRepo);

  return {
    async tell(request, context) {
      const ledger = await ledgerNow();
      if (ledger === undefined) return noLedger();
      const { given } = splitSelection(request.args);
      const parsed = tellEventSchema.safeParse(given);
      // An event that is not one is refused by the Guide, before it reads any port.
      if (!parsed.success) return guideFor(ledger, undefined, undefined).tell(given as TellEvent);
      const repo = await resolve(parsed.data.session.worktree);
      if (repo === null) return unknownWorktree();
      const kept: Ledger = DECIDED_EVERY_TIME.has(parsed.data.kind) ? { ...ledger, get: () => undefined } : ledger;
      const reading = await readingOf(readProfile, repo);
      if (reading !== undefined) options.onReading?.(reading, repo);
      const event = parsed.data;
      const diffCheck = reading === undefined ? undefined : diffCheckFor(reading);
      // Recorded before the reply lets the command run, and only once: a second delivery may come after it ran. A diff
      // check that fails holds nothing up, and without its record nothing is held against the session.
      if (event.kind === 'before_action' && event.action === 'command' && ledger.get(eventKey(event, repo.worktree)) === undefined) {
        await diffCheck?.before(repo, event.session, event.id).catch(() => undefined);
      }
      /** The reply, after what an edit that was let through will leave is noted as the session's own. */
      const answer = async (outageNote?: GuideDeps['outageNote']) => {
        let left: readonly LeftFile[] | undefined;
        const onJudged = (files: readonly LeftFile[]): void => {
          left = files;
        };
        const guide = guideFor(kept, repo, reading, { diffCheck, onJudged, ...(outageNote === undefined ? {} : { outageNote }) });
        const reply = await guide.tell(event);
        if (left !== undefined && reply.data?.kind === 'proceed') {
          await diffCheck?.letThrough(repo, event.session, left).catch(() => undefined);
        }
        return reply;
      };
      if (log === undefined) return answer();
      const outages = outagePort(log);
      let answered = false;
      try {
        const reply = await answer(outages.note);
        answered = reply.ok;
        return reply;
      } finally {
        // A verdict that could not be given named nothing to anybody.
        if (!answered || context?.delivered === undefined) outages.settle(answered);
        else void context.delivered.then(outages.settle);
      }
    },

    async ask(request, context) {
      const ledger = await ledgerNow();
      if (ledger === undefined) return noLedger();
      const { given, named } = splitSelection(withBudget(request));
      const parsed = askRequestSchema.safeParse(given);
      if (!parsed.success) return guideFor(ledger, undefined, undefined).ask(given as AskRequest);
      const repo = await resolve(parsed.data.worktree ?? parsed.data.session?.worktree ?? named ?? options.cwd);
      if (repo === null) return unknownWorktree();
      const query: Query = (asked) => options.query(asked, context);
      const backends: Record<BuiltIntent, AskBackend> = { how: codeBackend('code_context', query), impact: codeBackend('code_impact', query) };
      return guideFor(ledger, repo, await readingOf(readProfile, repo), { backends }).ask({ ...parsed.data, worktree: repo.worktree });
    },

    // The log is read each time, so what waits in it is what no session has been told of at this moment.
    outageCounts: () => ({ ...told, pending: addUp(NO_OUTAGES, log === undefined ? [] : pendingOutages(log)).sum }),

    async close() {
      closed = true;
      const ledger = await opening?.catch(() => undefined);
      opening = undefined;
      ledger?.close();
    },
  };
}
