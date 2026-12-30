/**
 * The Tenant: one repository's composition (tenant-composition ADR decision 5). In the order they depend on each
 * other: the Source Tree the Host built, the store location, the Fact Store with the cross-process writer lease,
 * Metrics beside it, the Indexer (created when something needs it), and Query over the store with the Indexer's
 * `ensureFresh` and the status ports.
 *
 * Nothing is indexed until someone asks for a build (D-11). When the store already indexes worktrees, the
 * Indexer is started for exactly those, so changes are watched and the start-up Reconcile repairs what happened
 * while nothing was running.
 */
import path from 'node:path';
import {
  DEFAULT_GC_GRACE_MS,
  IDLE_MAINTENANCE,
  StoreClosed,
  UnknownWorktree,
  WriterBusy,
  openFactStore,
  resolveStoreLocation,
} from '../fact-store/index.ts';
import type { FactStore, MaintenanceResult, Reader, ResolveResult, Resolver } from '../fact-store/index.ts';
import { PROTOCOL_VERSION, createAnswerId, createSessionId, okEnvelope } from '../facts/index.ts';
import type { DegradedCode, Diagnostic, Envelope, ProjectContextProvider, Request } from '../facts/index.ts';
import { DEFAULT_INDEXER_CONFIG, IndexerError, createIndexer, createModuleHost, eligibleWorktrees } from '../indexer/index.ts';
import type { BuildResult, Indexer, IndexerNotice, ModuleHost } from '../indexer/index.ts';
import { readGrammarVersion, resolveModules } from '../lang/index.ts';
import { createNoopMetrics, openMetrics } from '../metrics/index.ts';
import type { Metrics } from '../metrics/index.ts';
import type { PreciseTier } from '../precise-resolver/index.ts';
import { BUG_HINT, DEFAULT_QUERY_CONFIG, createQuery, errorEnvelope, resolveQueryConfig } from '../query/index.ts';
import type { ExplainPort, FreshPort, TierInfo } from '../query/index.ts';
import { chooseAdrDirs, createAdrDirectory } from './adr.ts';
import { DEFAULT_TENANT_TUNING } from './defaults.ts';
import { createFollowerFresh, createPendingReader } from './follower-overlay.ts';
import { createFlightRecorder } from './flight.ts';
import type { FlightEventInput, FlightRecorder } from './flight.ts';
import { createIdleMaintainer } from './idle.ts';
import { declaredPreciseCommands, mergeCommandReports, runApprovedPreciseCommand } from './precise-command.ts';
import { recordRating } from './rate.ts';
import { readRepoConfig } from './repo-config.ts';
import type { RateInput } from './rate.ts';
import { answerEvent, flightAnswer, flightFailure, isAnsweredKind } from './record.ts';
import { emptyUntilStored } from './empty-reader.ts';
import {
  buildNotes,
  firstIndexFailed,
  leaseHeldEnvelope,
  notIndexedEnvelope,
  pendingRefusedEnvelope,
  storeUnavailableEnvelope,
  worktreeBeingIndexed,
} from './messages.ts';
import type { LeaseHolderName } from './messages.ts';
import { createNotIndexed } from './not-indexed.ts';
import { createOutputFilter, createTenantProjectProvider, preciseAdapterIds } from './project.ts';
import type { ProjectProvider } from './project.ts';
import { createStatusPort, mayBeBehind } from './status-port.ts';
import { createWorkingSet } from './working-set.ts';
import type { Usable } from './working-set.ts';
import { BUILD_SCHEMA, MAINTAIN_SCHEMA, STATUS_SCHEMA } from './types.ts';
import type { CommandReport, ExplainSummary, MaintainOptions, MaintainTask, MapReading, TaskReport, ReadView, Tenant, TenantDeps, TenantStatus, TenantTuning, Turn } from './types.ts';

/** The part of a `code_explain` fact explanation that `explainSummary` reads. */
interface ExplanationShape {
  readonly kind?: unknown;
  readonly fact?: { readonly tier?: unknown; readonly confidence?: unknown; readonly extractor?: unknown };
  readonly resolution?: { readonly cache?: unknown } | null;
}

/** The tasks `all` runs, in this order. */
const ALL_TASKS = ['reconcile', 'resolve', 'refresh', 'collect', 'compact', 'check'] as const;
type SingleTask = (typeof ALL_TASKS)[number];

/** What the tasks of one `maintain` request add to its envelope beyond their reports (plan 03-29: a command that was not approved). */
interface TaskSink {
  readonly diagnostics: Diagnostic[];
  readonly degraded: DegradedCode[];
}

/** The tasks that work on one worktree's overlay, so the worktree must have been built. */
const WORKTREE_TASKS: ReadonlySet<SingleTask> = new Set<SingleTask>(['reconcile', 'refresh']);

/**
 * The most slices one store task is run in before it is reported incomplete. A task that reports complete ends at
 * once; this only stops one that never does. Not a timeout, a queue bound or a gate threshold, so it has no row in
 * 02-CONSTANTS.md.
 */
const MAX_SLICES = 10_000;

/**
 * How often unused worktrees are looked for while one is awake. The idle round looks too, but a tenant that is asked all
 * the time has no quiet period for one.
 */
const SLEEP_CHECK_MS = 60_000;

/** A repository whose modules name no known precise adapter has no precise tier: the store resolves nothing, and every edge stays grammar-tier. */
const noPreciseTier: Resolver = async function* () {
  // resolves nothing
};

const ignore = (): void => {};

/**
 * The precise tier the manifests of the repository's modules name (plan 03-23): the first id, in code-unit order, that the
 * Host's table can build. An id nobody knows starts nothing (T-03-235).
 */
function openTier(tiers: TenantDeps['tiers'], roots: TenantDeps['roots']): PreciseTier | undefined {
  if (tiers === undefined) return undefined;
  for (const id of preciseAdapterIds(roots)) {
    const tier = tiers(id);
    if (tier !== undefined) return tier;
  }
  return undefined;
}

/**
 * While the tier is switched off, every read that has sites to resolve carries `precise_unavailable`, and the cache is keyed
 * apart from the one a running tier fills (so a "nothing found" recorded while it was off is not believed after it is on).
 */
function keyedByTier(provider: ProjectProvider | undefined, tier: PreciseTier | undefined): ProjectContextProvider | undefined {
  if (provider === undefined || tier === undefined || tier.active) return provider;
  return async (scope) => {
    const project = await provider(scope);
    return {
      ...project,
      context: { ...project.context, id: `${project.context.id}+${tier.id}:off` },
      degraded: [...(project.degraded ?? []), 'precise_unavailable'],
    };
  };
}

const codeOf = (error: unknown): string => {
  const code = (error as { readonly code?: unknown } | null)?.code;
  return typeof code === 'string' && code !== '' ? code : 'internal_error';
};

/** What a finished build reports: counts only, so no repository path or text reaches the envelope. */
function buildData(worktree: string, result: BuildResult): Record<string, unknown> {
  const failedCodes: Record<string, number> = {};
  for (const failure of result.failed) failedCodes[failure.code] = (failedCodes[failure.code] ?? 0) + 1;
  return {
    worktree,
    files: result.files,
    parsed: result.parsed,
    linked: result.linked,
    removed: result.removed,
    skipped: result.skipped.length,
    failed: result.failed.length,
    failedCodes,
  };
}

/** What was so before a request read the store. */
interface Before {
  readonly waking: boolean;
  readonly unwatched: boolean;
  readonly follower: boolean;
  /** Set when the worktree has had no whole index yet (D-02). */
  readonly first?: 'running' | 'failed';
}

export async function createTenant(deps: TenantDeps): Promise<Tenant> {
  const tuning: TenantTuning = { ...DEFAULT_TENANT_TUNING, ...deps.tuning };
  const { tree, identity, clock, governor } = deps;
  const roots = { ...deps.roots, repoRoot: deps.repoDir };

  const location = resolveStoreLocation({
    storeId: identity.storeId,
    commonDir: identity.commonDir,
    repoDir: deps.repoDir,
    cacheRoot: deps.cacheRoot,
    ...(deps.storeDir === undefined ? {} : { override: deps.storeDir }),
  });

  // Lease changes arrive through `onLeaseChange` and are applied one at a time, once the store exists (see below).
  let closed = false;
  let leaseLost = false;
  let leaseWork: Promise<void> = Promise.resolve();
  let storeOpened: () => void = () => {};
  const storeReady = new Promise<void>((resolve) => {
    storeOpened = resolve;
  });
  const onLeaseChange = (held: boolean): void => {
    if (closed) return;
    leaseWork = leaseWork
      .then(() => storeReady)
      .then(() => applyLease(held))
      .catch(ignore);
  };

  // TSM-03: the project the modules' manifests name (`project.model`) is described once per path set, and the store and
  // the Indexer both read the same description. No module names a model: no provider, and Phase 2 behaviour as it was.
  const projectProvider = createTenantProjectProvider(tree, roots);

  // Plan 03-23: the precise tier the modules' manifests name through `precise.adapter`, from the Host's own table. The
  // test hook, when given, replaces its resolver. Nothing is started here: the tier starts its worker on the first read.
  const tier = openTier(deps.tiers, roots);
  const resolver: Resolver = deps.resolverFactory?.(deps.repoDir) ?? tier?.resolver ?? noPreciseTier;
  const projectContext = keyedByTier(projectProvider, tier);

  let store: FactStore;
  try {
    store = await (deps.openStore ?? openFactStore)(
      location.dir,
      { resolver, clock, gitHas: (hash) => tree.hasObject(hash), gitHasAll: (hashes) => tree.hasObjects(hashes) },
      {
        lease: 'acquire',
        ...(projectContext === undefined ? {} : { projectContext }),
        takeover: { retryMinMs: tuning.takeoverRetryMinMs, retryMaxMs: tuning.takeoverRetryMaxMs },
        onLeaseChange,
        ...(deps.version === undefined ? {} : { version: deps.version }),
        ...(deps.graceMs === undefined ? {} : { graceMs: deps.graceMs }),
      },
    );
  } catch (error) {
    await tier?.close().catch(ignore);
    throw error;
  }
  storeOpened();

  // IN-10: from here on a throw must not leave the store, and with it the writer lease, held by an object nobody
  // references. `abandon` closes what was opened so far and rethrows the original error.
  let openedMetrics: Metrics | undefined;
  let followerModules: ModuleHost | undefined;
  async function abandon(error: unknown): Promise<never> {
    closed = true;
    await followerModules?.dispose().catch(ignore);
    await openedMetrics?.close().catch(ignore);
    await tier?.close().catch(ignore);
    await store.close().catch(ignore);
    throw error;
  }

  let metrics: Metrics;
  try {
    metrics =
      deps.metrics === false
        ? createNoopMetrics('disabled')
        : typeof deps.metrics === 'object'
          ? deps.metrics
          : await openMetrics(path.join(location.dir, 'metrics.db'), { clock });
    openedMetrics = metrics;
  } catch (error) {
    return abandon(error);
  }

  /**
   * Recording never alters or delays an answer (MET-02, T-02-99): it runs after the envelope exists, and whatever it
   * throws is dropped. Metrics itself never throws; an injected double might.
   */
  const recording = (work: () => void): void => {
    try {
      work();
    } catch {
      // a metrics failure is not the caller's problem
    }
  };

  /**
   * The flight recorder (plan 03-17, D-16): a capped local file beside the store that every process answering for this
   * repository appends to, so `rate` and `bug` in another process can name the last answer. It needs no writer lease,
   * so a follower records too. A user who turned metrics off gets no recorder either: nothing is kept about their use.
   * The session marker is written lazily, just before this Tenant's first recorded answer, so a process that only rates
   * or builds does not become "the newest session".
   */
  const flight: FlightRecorder | null =
    deps.metrics === false
      ? null
      : createFlightRecorder({
          dir: path.join(location.dir, 'flight'),
          maxEvents: tuning.flightMaxEvents,
          maxBytes: tuning.flightMaxBytes,
          clock,
        });
  const ownSessionId = createSessionId();
  let sessionMarked = false;

  /** Append one answer event; the session marker goes in first, once, just before this Tenant's first recorded answer. */
  const appendFlight = (event: FlightEventInput): void => {
    if (flight === null) return;
    if (!sessionMarked) {
      sessionMarked = true;
      flight.append({ kind: 'session', id: ownSessionId });
    }
    flight.append(event);
  };

  /** How many of the newest answers the `gsd-atlas bug` hint looks at (plan 03-32, DIAGNOSTICS 9.1). */
  const HINT_WINDOW = 50;
  const recentInternalError = (): boolean => flight?.recent(HINT_WINDOW, 'answer').some((event) => event.outcome === 'internal_error') ?? false;

  /** The Indexer's notices feed the freshness panel: how long a changed path waited before it was indexed. */
  const onIndexerNotice = (notice: IndexerNotice): void => {
    if (notice.kind !== 'indexed') return;
    recording(() => {
      metrics.record({ kind: 'freshness', lagMs: notice.lagMs });
    });
  };

  let indexer: Indexer | undefined;
  let closing: Promise<void> | undefined;
  let startError: string | undefined;
  /** The worktrees a build has read and watched since a start that failed. */
  const builtSince = new Set<string>();
  /** The worktrees whose wake is in progress, and the work of each. */
  const waking = new Map<string, Promise<void>>();
  /** The worktrees whose first index is in progress (D-02). */
  const indexingFirst = new Set<string>();
  /** How many builds and maintenance requests run now. */
  let working = 0;
  /** The worktrees a build has just read and watched: the Working Set learns of it, and nothing more is done. */
  const watching = new Set<string>();
  /** The worktrees asked about in this process: what it wakes when it gains the writer lease. */
  const asked = new Set<string>();
  /** The worktree of the request that opened this tenant: its first wake starts the compiler worker ahead. */
  let opener: string | undefined;
  /** Set once that was done, or the worktree fell asleep: from then on a compiler starts only for a question. */
  let openerWarmed = false;

  /** The Indexer of this tenant, created on first need. Never after close, never without the writer lease (STO-08). */
  function getIndexer(): Indexer {
    if (closed || closing !== undefined) throw new IndexerError('stopped', 'the tenant was closed');
    if (indexer === undefined) {
      const source = deps.eventSource?.();
      const indexerDeps = {
        tenant: identity.storeId,
        tree,
        store,
        engine: deps.engine,
        roots,
        governor,
        clock,
        onNotice: onIndexerNotice,
        // Nothing waits for this look: the sync that reports it is what a forgetting has to wait for.
        onUnlisted: () => void workingSet.tidy().catch(ignore),
        ...(projectProvider === undefined ? {} : { outputFilter: createOutputFilter(projectProvider) }),
        ...(source === undefined ? {} : { source }),
        ...(deps.indexer === undefined ? {} : { config: deps.indexer }),
      };
      indexer = (deps.indexerFactory ?? createIndexer)(indexerDeps);
    }
    return indexer;
  }

  /** Whether the Indexer was to cover `worktree` and does not, or git cannot read it: either way its facts may be old. */
  const unwatched = (worktree: string): boolean => mayBeBehind(indexer?.status(), worktree);

  /** Who holds the writer lease, when the store can say (`lease.json`); never throws. */
  const holderName = async (): Promise<LeaseHolderName | undefined> => {
    try {
      const holder = (await store.status()).leaseHolder;
      return holder === undefined ? undefined : { pid: holder.pid, version: holder.version };
    } catch {
      return undefined;
    }
  };

  const leaseHeld = async (): Promise<Envelope> => leaseHeldEnvelope(await holderName());

  /** The store exists but this worktree was never built (WR-02): names the process that holds the writer, if known. */
  const notIndexed = async (): Promise<Envelope> => notIndexedEnvelope(await holderName());

  /** An error that ends a request as an envelope; anything else is a bug and goes on. */
  async function failure(error: unknown): Promise<Envelope> {
    if (error instanceof StoreClosed) return storeUnavailableEnvelope();
    if (error instanceof WriterBusy) return leaseHeld();
    if (error instanceof UnknownWorktree) return notIndexed();
    if (error instanceof IndexerError) {
      if (error.code === 'lease_held') return leaseHeld();
      if (error.code === 'unknown_worktree') return errorEnvelope('unknown_worktree', 'That directory is not a worktree of the repository.');
      return errorEnvelope('tenant_closed', 'The repository was closed while the request ran.');
    }
    throw error;
  }

  /**
   * An answer that carries a degraded code of the precise tier gains the tier's fixed-text diagnostic for it (plan 03-23):
   * `compiler_fallback` names why the bundled compiler was used, `precise_unavailable` says the tier is off or no config
   * covers a file. The text holds no repository text. Failures and answers without such a code are returned as they are.
   */
  function explained(envelope: Envelope, worktree: string): Envelope {
    const codes = envelope.degraded ?? [];
    if (tier === undefined || !envelope.ok || codes.length === 0) return envelope;
    const facts = projectProvider?.precise(worktree);
    const added: Diagnostic[] = [];
    for (const code of codes) {
      const note = tier.explain(code, facts);
      if (note !== undefined && !envelope.diagnostics.some((known) => known.code === note.code && known.message === note.message)) added.push(note);
    }
    return added.length === 0 ? envelope : { ...envelope, diagnostics: [...envelope.diagnostics, ...added] };
  }

  /** True when this process holds the writer lease: the only process that indexes or runs maintenance (STO-08). */
  const isLeader = async (): Promise<boolean> => !leaseLost && (await store.status()).writerLeaseHeld;

  /** True when the store has an overlay for `worktree`, that is, somebody built it. */
  const isIndexed = async (worktree: string): Promise<boolean> =>
    (await store.status()).worktrees.some((entry) => entry.worktree === worktree);

  /**
   * The module host of the follower overlay (`followerModules`, declared above so a failed construction can dispose
   * it), made on the first `fresh` request a follower answers (a leader's Indexer has its own) and disposed with the Tenant.
   */
  const followerHost = (): ModuleHost => (followerModules ??= createModuleHost({ engine: deps.engine, roots }));
  const followerModulesLazy: ModuleHost = {
    extensions: () => followerHost().extensions(),
    extract: (filePath, text, contentHash) => followerHost().extract(filePath, text, contentHash),
    dispose: async () => {
      if (followerModules !== undefined) await followerModules.dispose();
    },
  };
  // The store names its symbols after its directory unless it was told otherwise; the Tenant never tells it.
  const storeRepo = path.basename(path.resolve(location.dir));
  /** The largest file that is read, for the content of a question too. */
  let maxFileBytes: number;
  let followerFresh: FreshPort;
  try {
    const indexerSettings = { ...DEFAULT_INDEXER_CONFIG, ...deps.indexer };
    maxFileBytes = indexerSettings.maxFileBytes;
    followerFresh = createFollowerFresh({
      tree,
      modules: followerModulesLazy,
      store,
      clock,
      maxRaceRetries: indexerSettings.maxRaceRetries,
      maxFileBytes: indexerSettings.maxFileBytes,
      repo: storeRepo,
    });
  } catch (error) {
    return abandon(error);
  }

  /**
   * Query's read-your-writes port. A worktree nobody built is never indexed because a request named paths (D-11); one
   * whose first index runs gets the named paths first (D-02).
   * The writer-lease holder asks its Indexer. A follower never writes: it parses the paths into an in-memory overlay
   * for this request only (D-03). The choice is made per call, so a follower that takes the lease over starts using
   * its Indexer with the next request.
   */
  const fresh: FreshPort = {
    async ensureFresh(worktree, paths, waitMs) {
      const status = await store.status();
      if (!indexingFirst.has(worktree) && !status.worktrees.some((entry) => entry.worktree === worktree)) {
        return { complete: true, stalePaths: [], invalid: [] };
      }
      if (!leaseLost && status.writerLeaseHeld) return getIndexer().ensureFresh(worktree, paths, waitMs);
      // A follower parses in this very call, so the call is work and takes a slot. The Indexer's jobs take their own.
      const parsed = await governor.run({ tenant: identity.storeId, class: 'fresh', cost: 1 }, () =>
        followerFresh.ensureFresh(worktree, paths, waitMs),
      );
      return parsed.kind === 'ok' ? parsed.value : { complete: false, stalePaths: paths, invalid: [] };
    },
  };

  /**
   * The code of the precise tier's last failure (plan 03-26): set when an answer that resolves carried `resolver_failed` or
   * `memory_budget`, cleared by the next such answer that carried neither. It is what `tierInfo` reports as `degraded`; nothing
   * is probed and no worker is started to find out.
   */
  const FAILURE_CODES: readonly DegradedCode[] = ['resolver_failed', 'memory_budget'];
  const RESOLVING_KINDS: ReadonlySet<string> = new Set(['code_refs', 'code_context', 'code_impact']);
  let preciseFailure: DegradedCode | undefined;

  const moduleRegistry = (): ReturnType<typeof resolveModules> =>
    resolveModules(roots, {
      ...(deps.knownAdapters === undefined ? {} : { knownAdapters: deps.knownAdapters }),
      ...(deps.providers?.disabled === undefined ? {} : { disabledAdapters: deps.providers.disabled }),
    });

  /** The fixed sentences of `tierInfo`: nothing from the repository, the registry's manifests or an error is copied into them. */
  const TIER_TEXT = {
    disabled: 'the typescript provider is turned off in the user configuration',
    needsApproval: 'the precise command of a language module is not approved for this repository',
    none: 'no language module declares a precise tier',
    unavailable: 'the precise adapter a language module names is not available in this installation',
    noProject: 'no TypeScript project configuration was found in this repository',
    failed: 'the compiler worker failed on its last use; answers fall back to grammar facts',
    memory: 'the compiler worker reached its memory limit on its last use; answers fall back to grammar facts',
  } as const;

  function tierInfoFor(worktree: string): TierInfo {
    const precise = moduleRegistry().modules.flatMap((entry) => entry.tiers.filter((each) => each.tier === 'precise'));
    const facts = projectProvider?.precise(worktree);
    const compiler =
      facts === undefined
        ? undefined
        : {
            name: 'typescript',
            version: facts.compiler.version,
            source: facts.compiler.source,
            case: facts.compiler.case,
            ...(facts.compiler.reason === undefined ? {} : { reason: facts.compiler.reason }),
          };
    if ((tier !== undefined && !tier.active) || precise.some((each) => each.reason === 'provider_disabled')) {
      return { precise: 'disabled', reason: TIER_TEXT.disabled };
    }
    if (!precise.some((each) => each.active)) {
      if (precise.some((each) => each.reason === 'command_not_approved')) return { precise: 'needs_approval', reason: TIER_TEXT.needsApproval };
      return { precise: 'inactive', reason: precise.length === 0 ? TIER_TEXT.none : TIER_TEXT.unavailable };
    }
    if (facts !== undefined && facts.configs.length === 0) return { precise: 'inactive', reason: TIER_TEXT.noProject };
    if (preciseFailure !== undefined) {
      return {
        precise: 'degraded',
        reason: preciseFailure === 'memory_budget' ? TIER_TEXT.memory : TIER_TEXT.failed,
        code: preciseFailure,
        ...(compiler === undefined ? {} : { compiler }),
      };
    }
    return { precise: 'active', ...(compiler === undefined ? {} : { compiler }) };
  }

  /** What `code_explain` reads beyond the Fact Store (plan 03-26): the tier, the flight recorder and the module's grammar version. */
  const explainPort: ExplainPort = {
    tierInfo: async (worktree) => tierInfoFor(worktree),
    answer: (id) => {
      const found = flight?.recent(tuning.flightMaxEvents, 'answer').find((event) => event.id === id);
      if (found === undefined) return null;
      return {
        id: found.id,
        tool: found.tool ?? '',
        outcome: found.outcome ?? '',
        ms: found.ms ?? '',
        degraded: found.degraded ?? [],
        count: found.count ?? 0,
        handles: found.handles ?? [],
      };
    },
    // The grammar version the module's facts are written with (its pinned grammar), not the module's own manifest version.
    grammarVersion: (module) => {
      const entry = moduleRegistry().modules.find((each) => each.name === module);
      return entry === undefined ? undefined : readGrammarVersion(entry.dir);
    },
  };

  // Plan 03-28: which ADR file a citation number names, joined at read time against the repository's ADR directory. The directory
  // comes from the repository's config file when it names one, else from the module manifests, else the convention list.
  const adrDirectory = createAdrDirectory({
    tree,
    dirsFor: async (worktree) => {
      const config = await readRepoConfig(tree, worktree);
      return { dirs: chooseAdrDirs(config, moduleRegistry().modules.map((entry) => entry.adrDirs)), diagnostics: config.diagnostics };
    },
  });

  // While a first index runs, the worktree reads as empty until the store holds something of it (D-02).
  const readerAt = (worktree: string) => (indexingFirst.has(worktree) ? emptyUntilStored(store.at(worktree)) : store.at(worktree));
  /** See {@link Indexer.leftOut}. A follower has no Indexer, and knows of no such file. */
  const leftOut = (worktree: string): ReadonlyMap<string, string> => indexer?.leftOut(worktree) ?? new Map<string, string>();
  const notIndexedFiles = createNotIndexed({
    tree,
    extensions: () => followerModulesLazy.extensions(),
    maxBytes: maxFileBytes,
    ...(projectProvider === undefined ? {} : { outputs: createOutputFilter(projectProvider).exclude }),
    leftOut: (worktree) => leftOut(worktree),
    // A follower has no Indexer. A wake and a first index read the whole worktree, so they need no telling.
    hand: (worktree, file) => {
      if (!leaseLost && !waking.has(worktree) && !indexingFirst.has(worktree)) indexer?.submit(worktree, file);
    },
  });
  /** What `withReader` lends: what Query reads through. */
  const view: ReadView = { at: readerAt, text: tree, config: resolveQueryConfig(undefined), notIndexed: notIndexedFiles, leftOut };

  /** What a worktree's Code Map was when it fell asleep: what `status` shows of it until it is woken. */
  const rested = new Map<string, MapReading>();

  /** The tiers that answer now, in the order of their strength. */
  const activeTiers = (): string[] => {
    const active = new Set(statusPort.tiers().flatMap((module) => module.tiers.filter((each) => each.active).map((each) => each.tier)));
    return (['grammar', 'precise', 'platform'] as const).filter((tier) => active.has(tier));
  };

  /** What the store counts and the Indexer holds in memory of `root` now. It reads no file and starts nothing. */
  async function readingNow(root: string): Promise<MapReading> {
    const entry = (await store.status()).worktrees.find((each) => each.worktree === root);
    // Any path does: the watermark of every read lists the files whose facts are old or not there yet.
    const old = entry === undefined || entry.stalePaths === 0 ? [] : (await store.at(root).fileFacts('')).watermark.stalePaths;
    const known = indexer?.unread(root);
    // A file that was tried at its content and left out of the index is not one that waits to be read.
    const left = leftOut(root);
    const unsure =
      known === undefined ||
      !known.watched ||
      known.checking ||
      waking.has(root) ||
      indexingFirst.has(root) ||
      (startError !== undefined && !builtSince.has(root)) ||
      failedToWake(root) ||
      unwatched(root);
    return {
      tiers: activeTiers(),
      stored: entry !== undefined,
      ...(entry === undefined ? {} : { seq: entry.seq }),
      unread: [...new Set([...old.filter((file) => !left.has(file)), ...(known?.paths ?? [])])],
      unsure,
    };
  }

  /** A sleeping worktree is told as it was when it fell asleep; asking about it does not wake it. */
  async function mapReading(root: string): Promise<MapReading> {
    const before = rested.get(root);
    const asleep = workingSet.status().some((each) => each.worktree === root && each.state === 'asleep');
    return before !== undefined && asleep ? { ...before, asOf: 'last_request' } : readingNow(root);
  }

  const codeMap = deps.codeMap;
  const statusPort = createStatusPort({
    store,
    indexer: () => indexer,
    worktreeStates: () => workingSet.status(),
    governor,
    roots,
    ...(deps.knownAdapters === undefined ? {} : { knownAdapters: deps.knownAdapters }),
    ...(deps.providers?.disabled === undefined ? {} : { disabledAdapters: deps.providers.disabled }),
    ...(flight === null ? {} : { recentInternalError }),
    ...(deps.guide === undefined ? {} : { guide: deps.guide }),
    ...(codeMap === undefined ? {} : { codeMap: (worktree: string) => codeMap(worktree, () => mapReading(worktree)) }),
  });

  let query: ReturnType<typeof createQuery>;
  try {
    query = createQuery({
      store: { ...store, at: readerAt },
      text: tree,
      adr: adrDirectory,
      explain: explainPort,
      fresh,
      status: statusPort,
      clock,
    });
  } catch (error) {
    return abandon(error);
  }

  // The start of the Indexer covers no worktree (ADR 65 section 2); the Working Set wakes each one a request names.
  // While it runs `starting` is set. It never rejects; a failure becomes `startError`.
  let starting: Promise<void> | undefined;
  let startAttempted = false;

  /**
   * Plan 03-29 (Pitfall 5): over a worktree that is already indexed, start the precise tier's worker in the background once
   * the start-up Reconcile has described the project, so the first question that needs the compiler does not pay for its start.
   * A failure is silent: nothing is logged or answered, and the first question meets the same failure, or none, by itself.
   */
  function warmStart(worktrees: readonly string[]): void {
    if (!tuning.warmStart || closed || tier === undefined || !tier.active || tier.warm === undefined) return;
    for (const worktree of worktrees) {
      const facts = projectProvider?.precise(worktree);
      const context = projectProvider?.resolution(worktree);
      if (facts === undefined || context === undefined || facts.configs.length === 0) continue;
      tier.warm(worktree, facts, context).catch(ignore);
    }
  }

  /** The worktrees the store knows that git no longer gives to be watched. Empty when git cannot be asked. */
  async function goneWorktrees(): Promise<readonly string[]> {
    const stored = (await store.status()).worktrees.map((entry) => entry.worktree);
    try {
      const eligible = eligibleWorktrees(await tree.worktrees(), identity.commonDir);
      return stored.filter((root) => !eligible.has(root));
    } catch {
      // The start asks git itself, and says what is wrong with it.
      return [];
    }
  }

  /**
   * Start the Indexer covering no worktree: it takes the writer slot and watches the git directory. A gone worktree is
   * named to it, so that `status` names it and it is dropped once git no longer lists it. Only a writer-lease holder
   * calls this (STO-08), over a store that indexes something, and never twice at once.
   */
  function beginIndexing(): void {
    if (closed || starting !== undefined) return;
    startError = undefined;
    builtSince.clear();
    startAttempted = true;
    const work = (async () => {
      await getIndexer().start({ worktrees: await goneWorktrees() });
    })();
    const mine: Promise<void> = work
      .catch((error: unknown) => {
        startError = codeOf(error);
      })
      .then(() => {
        if (starting === mine) starting = undefined;
      });
    starting = mine;
  }

  /** The wait of the requests that have nothing to wake while the Indexer is still starting: one deadline for all. */
  let startWait: { readonly passed: Promise<void>; pass(): void } | undefined;

  /** The first open of a store: settles with the start, or when the approved deadline has run from the first request. */
  function startedOrLate(): Promise<void> {
    const running = starting;
    if (closed || running === undefined) return Promise.resolve();
    if (startWait !== undefined) return startWait.passed;
    let resolve = ignore;
    const passed = new Promise<void>((done) => {
      resolve = done;
    });
    const cancel = clock.after(tuning.startupReconcileDeadlineMs, resolve);
    const wait = {
      passed,
      pass() {
        cancel();
        resolve();
      },
    };
    startWait = wait;
    void running.then(() => {
      wait.pass();
      if (startWait === wait) startWait = undefined;
    });
    return passed;
  }

  /**
   * Whether other work runs: the start-up, a wake or a first index, a build or a maintenance request, or a sync or a
   * queued or running job of the Indexer. Idle work neither starts nor goes on beside it.
   */
  function idleBusy(): boolean {
    if (starting !== undefined || waking.size > 0 || working > 0) return true;
    const now = indexer?.status();
    return now !== undefined && (now.reconciling || now.queued > 0 || now.running > 0);
  }

  /**
   * Hold `worktree` for a build or a maintenance request, which counts as other work until the returned function is
   * called. A hold that fails counts as nothing: idle work must not be put off for good.
   */
  async function holdForWork(worktree: string): Promise<() => void> {
    working += 1;
    try {
      const release = await workingSet.hold(worktree);
      return () => {
        working -= 1;
        release();
      };
    } catch (error) {
      working -= 1;
      throw error;
    }
  }

  let cancelSleepCheck: (() => void) | undefined;
  /** The check in flight, if any: `close` waits for it. */
  let sleepCheck: Promise<void> | undefined;

  /** Look for unused worktrees in a while. No timer runs while every worktree is asleep. */
  function checkForSleepLater(): void {
    if (closed || cancelSleepCheck !== undefined) return;
    cancelSleepCheck = clock.after(SLEEP_CHECK_MS, () => {
      cancelSleepCheck = undefined;
      // A look is idle work too: beside other work it is put off by the same time.
      if (idleBusy()) {
        checkForSleepLater();
        return;
      }
      sleepCheck = workingSet
        .tidy()
        .catch(ignore)
        .then(() => {
          if (workingSet.status().some((each) => each.state !== 'asleep')) checkForSleepLater();
        });
    });
  }

  /** Start work for one worktree with `read`. Only the two functions below call this. */
  function bringUp(root: string, read: () => Promise<void>): Promise<void> {
    checkForSleepLater();
    // A build has just read it and watched it.
    if (watching.has(root)) return Promise.resolve();
    const work = (async () => {
      try {
        await starting;
        await read();
        // Plan 03-29: the compiler worker starts ahead for the worktree the tenant was opened for, now that it is read.
        if (root === opener && !openerWarmed) {
          openerWarmed = true;
          warmStart([root]);
        }
      } finally {
        waking.delete(root);
      }
    })();
    waking.set(root, work);
    return work;
  }

  /** Wake one worktree: watch it and Reconcile it (ADR 65 section 2). The Working Set alone calls this. */
  function wake(root: string): Promise<void> {
    rested.delete(root);
    return bringUp(root, async () => {
      // After a start that failed nothing watches, until a build reads the worktree or the lease is gained again.
      if (startError !== undefined && !builtSince.has(root)) throw new IndexerError('stopped', 'the indexer did not start');
      await getIndexer().attach(root);
    });
  }

  /**
   * Index a worktree the store does not know, then watch it (D-02). The compiler pass of a build is not run: the first
   * question that needs the compiler asks for its own sites. The Working Set alone calls this.
   */
  function firstIndex(root: string): Promise<void> {
    rested.delete(root);
    indexingFirst.add(root);
    return bringUp(root, async () => {
      await getIndexer().build(root);
      builtSince.add(root);
      await getIndexer().attach(root);
    }).finally(() => indexingFirst.delete(root));
  }

  /**
   * End the work for one worktree: its watcher and what the Indexer holds in memory, then its compiler. Nothing here
   * writes to the Fact Store, so the file list and the stored answers stay. Each step runs even if the one before failed;
   * the first failure is thrown.
   */
  async function sleep(root: string): Promise<void> {
    if (root === opener) openerWarmed = true;
    // Before the watcher goes: what is true of the worktree now is what it is asleep with. A failure keeps nothing.
    await readingNow(root).then((reading) => rested.set(root, reading), ignore);
    let failed: { readonly error: unknown } | undefined;
    for (const step of [() => indexer?.detach(root), () => tier?.release?.(root), () => store.dropKeptRows(root)]) {
      try {
        await step();
      } catch (error) {
        failed ??= { error };
      }
    }
    if (failed !== undefined) throw failed.error;
  }

  const workingSet = createWorkingSet({
    clock,
    limits: tuning,
    goneGraceMs: deps.graceMs ?? DEFAULT_GC_GRACE_MS,
    worktreeUse: () => store.worktreeUse(),
    recordUse: (entries) => store.recordUse(entries),
    forget: (root) => {
      rested.delete(root);
      return store.forgetWorktree(root);
    },
    // A request that arrives while the Indexer is still starting waits no longer than the deadline of the first open.
    startingWaitMs: () => (starting === undefined ? undefined : tuning.startupReconcileDeadlineMs),
    wake,
    index: firstIndex,
    built: async () => (await store.status()).built,
    sleep,
    known: async () => (await store.status()).worktrees.map((entry) => entry.worktree),
    listed: async () => {
      try {
        const entries = await tree.worktrees();
        const eligible = eligibleWorktrees(entries, identity.commonDir);
        return entries.map((entry) => ({ ...entry, watchable: eligible.has(entry.path) }));
      } catch {
        return null;
      }
    },
    leader: isLeader,
  });

  /**
   * A request names `worktree`: wake it, and wait for that no longer than the approved deadline (D-05). A worktree with
   * nothing to wake (the store does not know it, say) waits for a start that is under way. A failure is not the
   * request's: what the store holds is still answered. The worktree stays awake until the result is released.
   */
  async function useWorktree(worktree: string): Promise<Usable> {
    asked.add(worktree);
    const used = await workingSet.use(worktree).catch((): Usable => ({ usable: true, settled: true, release: ignore }));
    // A wait that ran out has waited long enough.
    if (used.settled) await startedOrLate();
    return used;
  }

  /** Wake a worktree that nobody waits for. */
  const wakeBeside = (worktree: string): void => {
    void workingSet.use(worktree).then((used) => used.release(), ignore);
  };

  /** True when the last wake of `worktree` failed: nothing watches it. */
  const failedToWake = (worktree: string): boolean =>
    workingSet.status().some((each) => each.worktree === worktree && each.reason === 'wake_failed');

  /** Gaining the lease (a follower took over): start indexing what the store indexes, once. */
  async function applyLease(held: boolean): Promise<void> {
    if (closed) return;
    if (held) {
      leaseLost = false;
      if (indexer !== undefined || starting !== undefined) return;
      if ((await store.status()).worktrees.length === 0) return;
      // First, so that the start is not told of a worktree that is about to be forgotten.
      await workingSet.tidy().catch(ignore);
      beginIndexing();
      // What was asked about in this process while it followed is woken now, and no other worktree.
      for (const root of asked) wakeBeside(root);
      return;
    }
    // Lost: no Indexer, watcher or writer task may outlive the lease. Behave as a follower from here on.
    leaseLost = true;
    const running = indexer;
    indexer = undefined;
    if (running !== undefined) await running.stop().catch(ignore);
    // The Working Set sees that this process follows now: every worktree is asleep.
    await workingSet.tidy().catch(ignore);
  }

  // Idle maintenance (STO-10). The counters feed `status().idle`; a failed step is counted and swallowed.
  let idleRounds = 0;
  let idleLastRoundAt: number | null = null;
  let idleFailedSteps = 0;

  /**
   * Record the index-health gauge: files and stale paths summed over the overlays the store holds, the paths the
   * Indexer gave up on, and the store size. Counts only (MET-02). `flush` writes it now.
   */
  async function recordHealth(flush: boolean): Promise<void> {
    const storeStatus = await store.status();
    let files = 0;
    let staleFiles = 0;
    for (const entry of storeStatus.worktrees) {
      files += entry.files;
      staleFiles += entry.stalePaths;
    }
    const errorFiles = indexer?.status().failed.length ?? 0;
    recording(() => {
      metrics.record({ kind: 'index_health', files, errorFiles, staleFiles, sizeBytes: storeStatus.sizeBytes });
    });
    if (flush) {
      try {
        await metrics.flush();
      } catch {
        // the gauge is still queued
      }
    }
  }

  type Attempt<T> = { readonly kind: 'ok'; readonly value: T } | { readonly kind: 'busy' } | { readonly kind: 'failed' };

  /**
   * One step of an idle round, submitted to the Governor at the maintenance class. A busy Governor ends the round
   * quietly (the next quiet period tries again); a step that throws is counted and the next step still runs.
   */
  async function attempt<T>(work: () => Promise<T>): Promise<Attempt<T>> {
    try {
      const outcome = await governor.run({ tenant: identity.storeId, class: 'maintenance', cost: 1 }, work);
      if (outcome.kind === 'ok') return { kind: 'ok', value: outcome.value };
      if (outcome.kind === 'busy') return { kind: 'busy' };
    } catch {
      // counted below
    }
    idleFailedSteps += 1;
    return { kind: 'failed' };
  }

  /**
   * One slice of store upkeep, with the idle policy (`IDLE_MAINTENANCE`, STO-05, D-16): the store asks for a full
   * compaction, which vacuums only past the recorded thresholds and only after the collect step of the same call
   * finished, so a healthy store is never vacuumed. The store's `maintain` takes the in-process writer slot, which a
   * running Indexer holds; then `collect` and `compact` (which need the lease, not the slot) do the same work with
   * the same policy (the full request goes with the compact step only after a collect that reported complete), and
   * a `check` that is due closes the pass. A VACUUM that has started cannot be interrupted: it is the one documented exception to
   * the 200 ms maintenance bound (02-CONSTANTS.md). While the start-up or a wake is pending, the slot is left alone: an
   * Indexer that finds it taken gives up (`lease_held`) and answers then stay old.
   */
  async function maintenanceSlice(): Promise<MaintenanceResult> {
    if (starting === undefined && waking.size === 0) {
      try {
        return await store.maintain(tuning.maintenanceSliceMs, IDLE_MAINTENANCE);
      } catch (error) {
        if (!(error instanceof WriterBusy)) throw error;
      }
    }
    const collected = await store.collect({ budgetMs: tuning.maintenanceSliceMs });
    const compacted = await store.compact({ budgetMs: tuning.maintenanceSliceMs, ...(collected.complete ? { full: IDLE_MAINTENANCE.full } : {}) });
    const complete = collected.complete && compacted.complete;
    if (complete) await store.check({ checkIntervalMs: IDLE_MAINTENANCE.checkIntervalMs });
    return {
      complete,
      spentMs: collected.spentMs + compacted.spentMs,
      processed: collected.processed + compacted.processed,
    };
  }

  /**
   * One idle round (STO-10): on the lease holder the store upkeep in slices until complete, then a refresh of each
   * awake worktree; on every process the metrics rollup and the index-health gauge. It checks
   * `shouldYield` before every step and stops quietly when a request has arrived or other work has begun. It does not
   * start beside other work at all (`idleBusy`). The full compaction the store upkeep requests when due is the one step
   * a `shouldYield` cannot interrupt once it has started.
   */
  async function idleRound(shouldYield: () => boolean): Promise<void> {
    if (closed) return;
    await workingSet.tidy().catch(ignore);
    if (shouldYield()) return;
    if (await isLeader().catch(() => false)) {
      let complete = false;
      for (let slice = 0; slice < MAX_SLICES && !complete; slice += 1) {
        if (shouldYield()) return;
        const step = await attempt(maintenanceSlice);
        if (step.kind === 'busy') return;
        if (step.kind === 'failed') break;
        complete = step.value.complete;
      }
      if (indexer !== undefined) {
        const listed = await tree
          .worktrees()
          .then((entries) => eligibleWorktrees(entries, identity.commonDir))
          .catch(() => new Map<string, string>());
        // Only awake worktrees: a sleeping one costs nothing until a request names it.
        const awake = new Set(workingSet.status().flatMap((each) => (each.state === 'awake' ? [each.worktree] : [])));
        for (const entry of (await store.status()).worktrees) {
          if (!listed.has(entry.worktree) || !awake.has(entry.worktree)) continue;
          if (shouldYield()) return;
          // A refresh waits for jobs of its own, so it only takes a turn to be let in and holds no slot meanwhile.
          if ((await attempt(() => Promise.resolve())).kind === 'busy') return;
          await getIndexer()
            .refresh(entry.worktree)
            .catch(() => {
              idleFailedSteps += 1;
            });
        }
      }
    }
    if (shouldYield()) return;
    if ((await attempt(() => metrics.rollup())).kind === 'busy') return;
    if (shouldYield()) return;
    if ((await attempt(() => recordHealth(true))).kind === 'busy') return;
    idleRounds += 1;
    idleLastRoundAt = clock.now();
  }

  const idle = createIdleMaintainer({
    clock,
    idleAfterMs: tuning.idleAfterMs,
    run: idleRound,
    busy: idleBusy,
    onError() {
      idleFailedSteps += 1;
    },
  });

  let opening: Awaited<ReturnType<FactStore['status']>>;
  try {
    opening = await store.status();
  } catch (error) {
    return abandon(error);
  }
  // No worktree is woken here: the Working Set learns which ones the store knows, and forgets those that are due
  // before the start is told of the gone ones. A follower forgets nothing and starts nothing: no Indexer, no watcher.
  // It starts one when it takes over (`applyLease`).
  await workingSet.tidy().catch(ignore);
  if (opening.writerLeaseHeld && opening.worktrees.length > 0) beginIndexing();

  async function snapshot(): Promise<TenantStatus> {
    // As in `handle`: counts read while the start-up was pending are reported as pending, though it may have settled since.
    const startingBefore = starting !== undefined || waking.size > 0;
    const storeStatus = await store.status();
    return {
      storeId: identity.storeId,
      location,
      leader: !leaseLost && storeStatus.writerLeaseHeld,
      store: storeStatus,
      indexer: indexer?.status() ?? null,
      governor: governor.status(),
      metrics: metrics.status(),
      startup: startingBefore || starting !== undefined || waking.size > 0 ? 'pending' : startError !== undefined ? 'failed' : startAttempted ? 'ready' : 'none',
      idle: { lastRoundAt: idleLastRoundAt, rounds: idleRounds, failedSteps: idleFailedSteps },
      ...(startError === undefined ? {} : { startError }),
    };
  }

  /**
   * A store task run in time-boxed slices (the approved `maintenance.sliceMs`) until it reports complete. Each call
   * is resumable and idempotent, so a task that did not finish is simply called again.
   */
  async function sliced(call: (budgetMs: number) => Promise<MaintenanceResult>): Promise<TaskReport> {
    let processed = 0;
    let spentMs = 0;
    for (let slice = 0; slice < MAX_SLICES; slice += 1) {
      const result = await call(tuning.maintenanceSliceMs);
      processed += result.processed;
      spentMs += result.spentMs;
      if (result.complete) return { complete: true, spentMs, processed };
    }
    return { complete: false, spentMs, processed };
  }

  /**
   * True when something can answer the eager pass: a test hook's resolver, or a precise tier the user has not switched off. A
   * repository whose modules name no known tier has none, and `resolve` then does nothing (and needs neither lease nor overlay).
   */
  const hasResolver = (): boolean => deps.resolverFactory !== undefined || tier?.active === true;

  /** What the eager pass of one task came to, summed over its slices. */
  interface PassOutcome {
    readonly complete: boolean;
    readonly spentMs: number;
    readonly asked: number;
    readonly answered: number;
    /** Why it stopped before the end of the overlay: the time bound (`budget`), or a failure of the resolver or the cache. */
    readonly stopped: 'budget' | 'failure' | undefined;
  }

  /**
   * The eager pass (plan 03-29) in slices: each slice is one `store.resolve` call of at most `sliceMs`, so other work can take a
   * turn between them. It ends at the end of the overlay, at a failure (the next run asks again), when `boundMs` of this
   * pass has passed, or after `MAX_SLICES`. `slice` wraps one call (the build runs it in a Governor job, `maintain` does not).
   */
  async function resolveInSlices(
    worktree: string,
    boundMs: number | undefined,
    slice: (call: () => Promise<ResolveResult>) => Promise<ResolveResult | undefined>,
  ): Promise<PassOutcome> {
    const startedAt = clock.now();
    let asked = 0;
    let answered = 0;
    let spentMs = 0;
    for (let count = 0; count < MAX_SLICES; count += 1) {
      const left = boundMs === undefined ? tuning.maintenanceSliceMs : Math.max(0, boundMs - (clock.now() - startedAt));
      const budgetMs = Math.min(tuning.maintenanceSliceMs, left);
      const result = await slice(() => store.resolve(worktree, { budgetMs, batchSize: tuning.resolveBatchSites }));
      if (result === undefined) return { complete: false, spentMs: Math.max(0, clock.now() - startedAt), asked, answered, stopped: 'budget' };
      asked += result.asked;
      answered += result.answered;
      spentMs += result.spentMs;
      if (result.complete) return { complete: true, spentMs, asked, answered, stopped: undefined };
      if (result.stopped === 'failure') return { complete: false, spentMs, asked, answered, stopped: 'failure' };
      if (boundMs !== undefined && clock.now() - startedAt >= boundMs) return { complete: false, spentMs, asked, answered, stopped: 'budget' };
    }
    return { complete: false, spentMs, asked, answered, stopped: 'budget' };
  }

  /**
   * The eager pass that follows a build: bounded by `precise.requestTimeoutMs`, in the `indexing` class. A new build is a new
   * attempt, so a compiler memory stop is forgotten first. True when the pass ran out of its bound; a pass that failed, or that
   * could not run because the lease or the store went away, is not a build failure and leaves the cache to the reads.
   */
  async function buildPass(worktree: string): Promise<boolean> {
    if (!hasResolver() || tuning.resolveBoundMs <= 0) return false;
    tier?.clearMemoryStop();
    try {
      const outcome = await resolveInSlices(worktree, tuning.resolveBoundMs, async (call) => {
        const ran = await governor.run({ tenant: identity.storeId, class: 'indexing', cost: 1 }, call);
        return ran.kind === 'ok' ? ran.value : undefined;
      });
      return outcome.stopped === 'budget';
    } catch {
      return false;
    }
  }

  /** What `resolve` says when its pass stopped on a failure: fixed words. */
  const PASS_FAILED_NOTE = 'the precise pass stopped because the compiler or the cache failed; run it again to continue';

  /**
   * One maintenance task. `collect`, `compact` and `check` call the store directly: they need write authority (the
   * lease) but not the in-process writer slot, which the Indexer holds, so they run while it indexes. The store's own
   * `maintain` wrapper takes that slot and would answer `WriterBusy` here.
   */
  async function runTask(task: SingleTask, options: MaintainOptions, sink: TaskSink): Promise<TaskReport> {
    const started = clock.now();
    const took = (): number => Math.max(0, clock.now() - started);
    switch (task) {
      case 'reconcile': {
        const outcome = await getIndexer().reconcile(options.worktree);
        return { complete: true, spentMs: outcome.durationMs, processed: outcome.changed };
      }
      case 'resolve': {
        const gate = options.commands ?? deps.commands;
        const declared = gate === undefined ? [] : declaredPreciseCommands(roots);
        if (!hasResolver() && declared.length === 0) return { complete: true, spentMs: 0, processed: 0, note: 'no precise tier is active' };
        let report: TaskReport = { complete: true, spentMs: 0, processed: 0 };
        if (hasResolver()) {
          // An explicit resolve asks again after a memory stop (plan 03-27): the person is asking for it.
          tier?.clearMemoryStop();
          const pass = await resolveInSlices(options.worktree, undefined, async (call) => call());
          report = {
            complete: pass.complete,
            spentMs: pass.spentMs,
            processed: pass.asked,
            ...(pass.stopped === 'failure' ? { note: PASS_FAILED_NOTE } : {}),
            precise: { asked: pass.asked, answered: pass.answered, complete: pass.complete },
          };
        }
        if (gate === undefined || declared.length === 0) return report;
        // A module's own command (plan 03-29, SEC-02): only for the exact command a person approved, through the runner, with
        // the approved limit, and only how it ended is reported.
        const ended: CommandReport[] = [];
        for (const each of declared) {
          const outcome = await runApprovedPreciseCommand({
            runner: gate.runner,
            repoDir: deps.repoDir,
            command: each.command,
            timeoutMs: tuning.resolveBoundMs > 0 ? tuning.resolveBoundMs : DEFAULT_TENANT_TUNING.resolveBoundMs,
            now: () => clock.now(),
            approved: gate.approved,
            needsApprovalFrom: gate.needsApprovalFrom,
          });
          ended.push(outcome.report);
          if (outcome.refusal !== undefined) {
            if (!sink.degraded.includes(outcome.refusal.degraded)) sink.degraded.push(outcome.refusal.degraded);
            if (!sink.diagnostics.some((known) => known.code === outcome.refusal?.diagnostic.code)) sink.diagnostics.push(outcome.refusal.diagnostic);
          }
        }
        const command = mergeCommandReports(ended);
        return {
          ...report,
          spentMs: report.spentMs + (command?.ms ?? 0),
          precise: { asked: report.precise?.asked ?? 0, answered: report.precise?.answered ?? 0, complete: report.precise?.complete ?? true, ...(command === undefined ? {} : { command }) },
        };
      }
      case 'refresh': {
        const { processed } = await getIndexer().refresh(options.worktree);
        return { complete: true, spentMs: took(), processed };
      }
      case 'collect':
        return sliced((budgetMs) => store.collect({ budgetMs }));
      case 'compact':
        return sliced((budgetMs) => store.compact({ budgetMs, ...(options.full === true ? { full: true } : {}) }));
      case 'check': {
        const result = await store.check();
        return { complete: true, spentMs: took(), processed: result.problems.length, ok: result.ok };
      }
    }
  }

  /** The part of a code request that works: read the store, then stamp and record the answer. */
  async function answer(
    request: Request,
    worktree: string,
    read: () => Promise<Envelope>,
    started: number,
    before: Before,
  ): Promise<Envelope> {
    let answered: Envelope;
    try {
      answered = await read();
    } catch (error) {
      // The store closed itself (a failed recovery, plan 02-31): an answer, not an internal error.
      if (error instanceof StoreClosed) {
        idle.touch();
        return storeUnavailableEnvelope();
      }
      // Plan 03-32: anything else is a bug in atlas. The Host turns it into an `internal_error` envelope; the recorder keeps an
      // event for it (the tool, the arguments and the code, never the message) so `status` can point at `gsd-atlas bug`.
      recording(() => {
        const event = flightFailure(request, clock.now() - started, createAnswerId());
        if (event !== null) appendFlight(event);
      });
      throw error;
    }
    // D-02: a follower indexes nothing and names who does, and a first index that failed left nothing to answer from.
    const unindexed = !answered.ok && answered.diagnostics[0]?.code === 'not_indexed';
    let lagging = answered;
    if (before.first === 'failed' && request.kind.startsWith('code_') && (answered.ok || unindexed)) lagging = firstIndexFailed();
    else if (before.follower && unindexed) lagging = await notIndexed();
    else if (before.first === 'running' && answered.ok) lagging = { ...answered, hints: [...(answered.hints ?? []), worktreeBeingIndexed()] };
    // While its worktree is being woken, an answer may lag the working tree: say so (D-02). Another's wake is not its concern.
    const mark = (code: DegradedCode): void => {
      if (lagging.ok && !(lagging.degraded ?? []).includes(code)) lagging = { ...lagging, degraded: [...(lagging.degraded ?? []), code] };
    };
    if (before.waking || waking.has(worktree)) mark('reconciling');
    // After a start that failed nothing watches the worktree, so what the store holds may be behind.
    // The same for a worktree that could not be woken or that the Indexer passed over; before the read too, as it may
    // be covered meanwhile.
    if ((startError !== undefined && !builtSince.has(worktree)) || failedToWake(worktree) || before.unwatched || unwatched(worktree)) mark('stale');
    const envelope = explained(lagging, worktree);
    const elapsed = clock.now() - started;
    // The last failure of the precise tier, for `tierInfo`: an answer that resolves either names one or clears it.
    if (envelope.ok && RESOLVING_KINDS.has(request.kind)) {
      preciseFailure = FAILURE_CODES.find((code) => (envelope.degraded ?? []).includes(code));
    }
    // The answer id is added once the answer exists (D-16); it holds no content. The same id goes to the recorder.
    const id = isAnsweredKind(request.kind) ? createAnswerId() : undefined;
    const stamped = id === undefined ? envelope : { ...envelope, answer_id: id };
    recording(() => {
      const event = answerEvent(request.kind, envelope, elapsed);
      if (event !== null) metrics.record(event);
    });
    recording(() => {
      if (id === undefined) return;
      const event = flightAnswer(request, envelope, elapsed, id);
      if (event !== null) appendFlight(event);
    });
    idle.touch();
    return stamped;
  }

  /**
   * `handle` and `withReader`: wake the worktree, get ready what reads, and answer in the request's turn. What `ready`
   * waits for takes no turn.
   */
  async function served(
    request: Request,
    worktree: string,
    turn: Turn,
    ready: () => Promise<() => Promise<Envelope>>,
  ): Promise<Envelope> {
    const started = clock.now();
    idle.touch();
    opener ??= worktree;
    // Both waits are for jobs of the Indexer, which need slots: they come before the turn.
    const used = await useWorktree(worktree);
    try {
      // Read before the query too: the wake may end while the query still holds what it read before that.
      const before: Before = {
        waking: !used.settled || waking.has(worktree),
        unwatched: unwatched(worktree),
        follower: !used.usable && used.reason === 'follower',
        ...(used.first === true ? { first: used.usable ? 'running' : 'failed' } : {}),
      };
      const read = await ready();
      return await turn(() => answer(request, worktree, read, started, before));
    } finally {
      used.release();
    }
  }

  return {
    storeId: identity.storeId,
    location,

    mapReading,

    handle(request: Request, worktree: string, turn: Turn = (work) => work()): Promise<Envelope> {
      const ready = (): Promise<() => Promise<Envelope>> =>
        query.ready({ ...request, worktree }).catch((error: unknown) => () => Promise.reject(error as Error));
      return served(request, worktree, turn, ready);
    },

    withReader(request, worktree, turn, read): Promise<Envelope> {
      return served(request, worktree, turn, () => Promise.resolve(() => read(view)));
    },

    withPending(request, worktree, turn, pending, use): Promise<Envelope> {
      // The recorder is given the request with the files, and keeps their paths and sizes only (record.ts).
      const args = typeof request.args === 'object' && request.args !== null ? (request.args as Record<string, unknown>) : {};
      // The reader and the files in it are this question's own, and go with it (T-06-73).
      const read = async (): Promise<Envelope> => {
        const made = await createPendingReader(view.at(worktree), pending, {
          worktree,
          tree,
          modules: followerModulesLazy,
          clock,
          repo: storeRepo,
          maxFileBytes,
        });
        if (!made.ok) return pendingRefusedEnvelope(made.field, made.rule);
        const at = (asked: string): Reader => (asked === worktree ? made.reader : view.at(asked));
        // A file that the content takes away is on the disk and not in this reader's index. It is not a new file.
        const notIndexed: ReadView['notIndexed'] = (asked, held, signal) =>
          notIndexedFiles(asked, asked === worktree ? new Map([...held, ...made.read.map((file): [string, string] => [file, ''])]) : held, signal);
        return use({ at, text: made.text, config: view.config, notIndexed, read: made.read, notRead: made.notRead });
      };
      return served({ ...request, args: { ...args, pending } }, worktree, turn, () => Promise.resolve(read));
    },

    async build(worktree: string): Promise<Envelope> {
      idle.touch();
      // Nothing of this worktree is ended while it is built.
      const release = await holdForWork(worktree);
      try {
        if (!(await isLeader())) return await leaseHeld();
        const ix = getIndexer();
        const result = await ix.build(worktree);
        rested.delete(worktree);
        // D-02: from now on a question may index a worktree of this repository that the store does not know.
        await store.markBuilt();
        await ix.attach(worktree);
        builtSince.add(worktree);
        asked.add(worktree);
        watching.add(worktree);
        try {
          (await workingSet.use(worktree)).release();
        } finally {
          watching.delete(worktree);
        }
        // Plan 03-29: the compiler is asked about every reference site before the build returns, so the first question is a
        // cache hit. A pass that cannot finish in its bound leaves the build successful, with a note.
        const timedOut = await buildPass(worktree);
        // The dashboard's index-health panel fills after a build, not only after the first idle round.
        await recordHealth(false).catch(ignore);
        // The envelope's notes come from the build result alone (amendment of 2026-10-18); `data` keeps its documented keys.
        return okEnvelope(BUILD_SCHEMA, buildData(worktree, result), buildNotes(result.skipped, timedOut));
      } catch (error) {
        return failure(error);
      } finally {
        release();
        idle.touch();
      }
    },

    async maintain(task: MaintainTask, options: MaintainOptions): Promise<Envelope> {
      const tasks: readonly SingleTask[] = task === 'all' ? ALL_TASKS : [task];
      idle.touch();
      const release = await holdForWork(options.worktree);
      try {
        // Only `resolve` while nothing can answer it (no precise tier is active) needs neither the writer nor an overlay.
        const resolving = hasResolver();
        const commanding = (options.commands ?? deps.commands) !== undefined && declaredPreciseCommands(roots).length > 0;
        if (tasks.some((each) => each !== 'resolve' || resolving || commanding) && !(await isLeader())) return await leaseHeld();
        if (tasks.some((each) => WORKTREE_TASKS.has(each) || (each === 'resolve' && resolving)) && !(await isIndexed(options.worktree))) {
          return await notIndexed();
        }
        const reports: Partial<Record<SingleTask, TaskReport>> = {};
        const sink: TaskSink = { diagnostics: [], degraded: [] };
        for (const each of tasks) reports[each] = await runTask(each, options, sink);
        const reply = okEnvelope(MAINTAIN_SCHEMA, { tasks: reports }, sink.diagnostics);
        return sink.degraded.length === 0 ? reply : { ...reply, degraded: sink.degraded };
      } catch (error) {
        return failure(error);
      } finally {
        release();
        idle.touch();
      }
    },

    async freshen(worktree: string, paths: readonly string[]): Promise<'fresh' | 'stale'> {
      idle.touch();
      asked.add(worktree);
      const release = await workingSet.hold(worktree);
      // Somebody edits there: it is woken beside this answer, which does not wait for it.
      wakeBeside(worktree);
      try {
        const report = await fresh.ensureFresh(worktree, paths, DEFAULT_QUERY_CONFIG.ensureFreshWaitMs);
        return report.complete ? 'fresh' : 'stale';
      } catch {
        return 'stale';
      } finally {
        release();
        idle.touch();
      }
    },

    status: snapshot,

    tierInfo: async (worktree: string): Promise<TierInfo> => tierInfoFor(worktree),

    async statusEnvelope(sinceMs: number): Promise<Envelope> {
      const until = clock.now();
      const range = { since: until - sinceMs, until };
      // An answer served a moment ago is still in the recorder queue; write it so the report shows it.
      try {
        await metrics.flush();
      } catch {
        // the report below still answers, from what is stored
      }
      try {
        const [report, tenant] = await Promise.all([metrics.report(range), snapshot()]);
        // Plan 03-32: a store that was rebuilt after corruption, or a recent internal error, points at `gsd-atlas bug`.
        const hint = tenant.store.rebuiltAfterCorruption !== undefined || recentInternalError();
        return okEnvelope(STATUS_SCHEMA, { range, report, tenant }, [], hint ? { hints: [BUG_HINT] } : undefined);
      } catch (error) {
        if (error instanceof StoreClosed) return storeUnavailableEnvelope();
        throw error;
      }
    },

    recentAnswers(n: number) {
      return flight?.recent(n, 'answer') ?? [];
    },

    lastAnswerId(): string | null {
      return flight?.lastAnswer()?.id ?? null;
    },

    sessionId(): string | null {
      return flight?.sessionId() ?? null;
    },

    async explainSummary(handle: string, worktree: string): Promise<ExplainSummary> {
      try {
        // Straight to Query, not through `handle`: this is a look at an answer for a bug bundle, not an answer, so it must
        // neither stamp an id nor become the newest event of the recorder it is reading.
        const reply = await query.ask({ protocol: PROTOCOL_VERSION, kind: 'code_explain', args: { handle }, worktree });
        if (!reply.ok) return { handle, status: reply.diagnostics[0]?.code === 'stale_handle' ? 'stale' : 'unknown' };
        const explanation = (reply.data as { explanation?: ExplanationShape } | null)?.explanation;
        if (explanation === undefined || explanation === null) return { handle, status: 'unknown' };
        const word = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
        const kind = word(explanation.kind);
        const tier = word(explanation.fact?.tier);
        const confidence = word(explanation.fact?.confidence);
        const extractor = word(explanation.fact?.extractor);
        const cache = word(explanation.resolution?.cache);
        return {
          handle,
          status: 'ok',
          ...(kind === undefined ? {} : { kind }),
          ...(tier === undefined ? {} : { tier }),
          ...(confidence === undefined ? {} : { confidence }),
          ...(extractor === undefined ? {} : { extractor }),
          ...(cache === undefined ? {} : { cache }),
        };
      } catch {
        return { handle, status: 'unknown' };
      }
    },

    async rate(input: RateInput): Promise<Envelope> {
      idle.touch();
      try {
        return await recordRating({ metrics, flight }, input);
      } finally {
        idle.touch();
      }
    },

    close(): Promise<void> {
      // First thing: nothing may start in a closing Tenant, whatever lease change or start-up is still in flight.
      closed = true;
      cancelSleepCheck?.();
      cancelSleepCheck = undefined;
      closing ??= (async () => {
        // Every request that waits for a wake goes on at once.
        const rested = workingSet.close();
        startWait?.pass();
        // The Indexer is told first: a sync then ends after the piece it is on, also one that runs beside an idle round or
        // is a step of it. No idle timer may outlive the Tenant, and a round in flight is asked to yield and awaited.
        const running = indexer;
        const stopping = running?.stop().catch(ignore);
        await idle.close();
        await rested;
        await sleepCheck;
        await leaseWork.catch(ignore);
        await stopping;
        await starting?.catch(ignore);
        await Promise.allSettled([...waking.values()]);
        // The start-up or a wake may have created the Indexer after the stop above looked; it is stopped now.
        if (indexer !== undefined && indexer !== running) await indexer.stop().catch(ignore);
        await followerModulesLazy.dispose().catch(ignore);
        // The compiler worker ends with the Tenant (TSM-05): its stdin is closed, and it is killed after the grace period.
        await tier?.close().catch(ignore);
        await metrics.close();
        await store.close();
      })();
      return closing;
    },
  };
}
