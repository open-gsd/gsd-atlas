/**
 * The Host: the composition root for a process (tenant-composition ADR decision 5). It validates a request,
 * resolves its repository to a worktree, finds or lazily creates that repository's Tenant, runs the work through
 * the shared Governor in the request's class, and returns the Envelope. The tenant registry is function-scoped
 * state: there are no module-level singletons, so two Hosts in one process are fully independent.
 *
 * A tenant is created on the first code request for its repository, never before, so `lang_list` and a tool listing
 * pay no store-open or Reconcile cost. Tenants never see each other's requests: the registry key is the store id
 * Source Tree derives from the repository's root commit and its real common git directory.
 */
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { compilerWorkerShape, createRealRunner, decide, eslintWorkerShape, processListShape } from '../command-runner/index.ts';
import type { CommandRunner, UserPermissions } from '../command-runner/index.ts';
import { SchemaTooNew, catalogFile, findExistingStore, probeStore } from '../fact-store/index.ts';
import type { ResolveStoreLocationInput } from '../fact-store/index.ts';
import { PROTOCOL_VERSION, createAnswerId, diagnostic, failEnvelope, okEnvelope, systemClock } from '../facts/index.ts';
import type { Envelope, Request } from '../facts/index.ts';
import { createGovernor } from '../governor/index.ts';
import type { Governor, JobClass } from '../governor/index.ts';
import { createModuleHost } from '../indexer/index.ts';
import type { IndexerConfig, ModuleHost } from '../indexer/index.ts';
import { resolveModules } from '../lang/index.ts';
import { resolveWorkerPath } from '../precise-resolver/index.ts';
import type { PreciseTier } from '../precise-resolver/index.ts';
import { ERROR_SCHEMA, HOOK_PORT_HINT, TOOL_NAMES, errorEnvelope } from '../query/index.ts';
import type { GuideStatus, GuidedRefusal, RuleCounts } from '../query/index.ts';
import { resolveLinterWorkerPath } from '../rulebook/index.ts';
import type { ProfileReading } from '../rulebook/index.ts';
import { createKeptHashes, createSourceTree } from '../source-tree/index.ts';
import type { SourceTree } from '../source-tree/index.ts';
import { DEFAULT_TENANT_TUNING, FLIGHT_FILE, FLIGHT_PREVIOUS_FILE, createFlightRecorder, createTenant, noRecentEnvelope, notIndexedNoStore } from '../tenant/index.ts';
import type { CommandGate, Tenant, Turn } from '../tenant/index.ts';
import { ALLOW_KIND, handleAllow, needsApprovalFrom, permissionsFor } from './allow.ts';
import type { AllowDeps } from './allow.ts';
import { BUG_KIND, BUG_SCHEMA, configFactsOf, createBugState, handleBug, readTenant } from './bug.ts';
import type { BugDeps, BugRepoData, BugWant } from './bug.ts';
import { HOST_DEFAULTS } from './defaults.ts';
import { DIAGNOSTICS_KIND, factsFromStatus, handleDiagnostics, platformFactsOf } from './diagnostics.ts';
import type { DiagnosticsDeps, RepoFacts } from './diagnostics.ts';
import { NODE_DATA_PROVIDER, createFactsKeeper, factsRange } from './facts.ts';
import { codeMapFor, codeMapState, historyFor, openSdk } from './code-map.ts';
import type { ImpactQuestion, WhenQuestion } from './code-map.ts';
import { ASK_KIND, TELL_KIND, composeGuide, statusGuide } from './guide.ts';
import { HISTORY_KIND, runHistory } from './history.ts';
import { LINTER_PROVIDER } from './linter.ts';
import { createTier } from './tiers.ts';
import type { HistoryDeps } from './history.ts';
import { createIdleRegistry } from './idle-registry.ts';
import { LANG_KINDS, handleLang } from './lang.ts';
import { checkRequest } from './check.ts';
import type { CheckRequestDeps } from './check.ts';
import { createProfileReader } from './profile-reading.ts';
import { GIT_HOOK_KIND, gitHookRequest } from './git-hook.ts';
import type { GitHookDeps } from './git-hook.ts';
import { handleProfile, isProfileKind } from './profile.ts';
import type { ProfileKind } from './profile.ts';
import { DEFAULT_SINCE, classFor, firstProblem, isAdmissionOnly, isRepoKind, parseRepoArgs, parseSince, resolveRepository, short } from './route.ts';
import type { RepoArgs, RepoKind, Resolved, Selection } from './route.ts';
import { composeRulebook } from './rulebook.ts';
import { createRuleSets, rulesRequest } from './rules.ts';
import type { RulesRequestDeps } from './rules.ts';
import { CHECK_KIND } from './types.ts';
import type { Host, HostOptions, RequestContext } from './types.ts';
import { createVerdictMetrics } from './verdict-metrics.ts';
import { boundedByStart, loadJudgingGrammars, shareLoads } from './warm.ts';

const ignore = (): void => {};

const errorName = (error: unknown): string => {
  const code = (error as { readonly code?: unknown } | null)?.code;
  if (typeof code === 'string' && code !== '') return code;
  return error instanceof Error ? error.name : 'Error';
};

/** What answers over a Tenant in place of its Query, for one request that passed the same gates. */
type Made = (tenant: Tenant, worktree: string, turn: Turn, repo: Resolved) => Promise<Envelope>;

const NOT_A_REPO = 'repo must be an existing directory inside a git repository.';

const ALLOW_FORBIDDEN = 'Approvals are recorded only by a person at a terminal with "gsd-atlas allow"; this server cannot record one.';

const RATE_FORBIDDEN = 'Ratings are given only by a person at a terminal with "gsd-atlas rate"; this server cannot record one.';

/** The metrics window a diagnostics report reads: 30 days, the metrics retention. */
const DIAGNOSTICS_WINDOW_MS = 30 * 86_400_000;

/** A folder name inside the user's directory that is never a repository, so the module scan has no repository to read. */
const NO_REPOSITORY = '.diagnostics-no-repository';

const DIAGNOSTICS_FORBIDDEN =
  'Diagnostics are controlled only by a person at a terminal with "gsd-atlas diagnostics"; this server cannot change or build them.';

/** `status` says so when hooks can not reach this host; the socket, and every other surface, is unaffected. */
const HOOK_PORT_IN_USE = diagnostic(
  'hook_port_in_use',
  'warning',
  'Another program holds the hook port, so agent hooks do not reach this host. Free the port, or set host.hookPort in the user configuration, and start the host again.',
);

const BUG_FORBIDDEN = 'Bug bundles are made only by a person at a terminal with "gsd-atlas bug"; this server cannot make or write one.';

/** Envelope schema of an `index_state` reply (internal, plan 02-44). */
export const INDEX_STATE_SCHEMA = 'gsd-atlas.index-state/1';

/** The data of an `index_state` reply: the repository's main worktree, and whether it has an index to read. */
export interface IndexStateData {
  readonly repo: string;
  readonly indexed: boolean;
}

export function createHost(options: HostOptions): Host {
  const tenants = new Map<string, Promise<Tenant>>();
  const clock = options.clock ?? systemClock;
  // What the rules did, as counts in a file for each repository under the state folder (MEAS-01). `metrics: false` stops it.
  const verdictMetrics = createVerdictMetrics({ stateDir: options.stateDir, enabled: options.metrics !== false, clock });
  const config = options.config ?? {};
  const hostCwd = options.cwd ?? options.roots.repoRoot;
  const cacheRoot = options.cacheRoot ?? path.join(options.userDir ?? options.roots.userDir, 'cache');
  let closed = false;
  // One reader for every answer about the profile, so that they agree and share what was read from HEAD.
  const profiles = createProfileReader();

  // WR-10: a tenant, and a history module host, idle for the approved `host.idleEvictMs` is closed and forgotten.
  // `closing` holds a tenant that is being closed, so a request for the same store waits for its lease to go.
  const idleEvictMs = options.idleEvictMs ?? HOST_DEFAULTS.idleEvictMs;
  const closing = new Map<string, Promise<void>>();
  const tenantIdle = createIdleRegistry({ clock, idleMs: idleEvictMs, onIdle: (storeId) => closeTenant(storeId) });
  const historyIdle = createIdleRegistry({ clock, idleMs: idleEvictMs, onIdle: (repoDir) => disposeHistoryModule(repoDir) });

  // The real runner and Governor are created on first use, so a Host that only serves lang kinds builds neither.
  let runner: CommandRunner | undefined = options.runner;
  let governor: Governor | undefined = options.governor;
  // D-15, SEC-02: the origin of each request decides which permission list it may use. A request without a context of
  // its own has the powers the Host was composed with.
  const composedContext: RequestContext = { origin: options.origin ?? 'cli', allowBuild: options.allowBuild === true };
  const userList = options.userPermissions ?? ((): UserPermissions | undefined => config.permissions);
  const grantedTo = (context: RequestContext): UserPermissions | undefined => permissionsFor(context.origin, context.allowBuild, userList());
  const transport = options.transport ?? (composedContext.origin === 'cli' ? 'in-process' : 'stdio');
  // The compiler and linter workers are started only through the runner's exact built-in shapes (plans 03-19 and 05-28),
  // built here from the running Node and the package's own worker files; on macOS the process list is one too (plan 06-25).
  // A Host given its own runner was composed with them.
  const builtinShapes = (): ReturnType<typeof compilerWorkerShape>[] => [
    compilerWorkerShape({ execPath: process.execPath, workerPath: resolveWorkerPath() }),
    eslintWorkerShape({ execPath: process.execPath, workerPath: resolveLinterWorkerPath() }),
    ...(process.platform === 'darwin' ? [processListShape()] : []),
  ];
  // Git and the built-in workers: this runner needs no user list.
  const getRunner = (): CommandRunner => (runner ??= createRealRunner({ builtinShapes: builtinShapes() }));
  /** The runner that starts a module's command for a caller holding `granted`: with no list, only built-ins start. */
  const commandRunner = (granted: UserPermissions | undefined): CommandRunner =>
    granted === undefined
      ? getRunner()
      : (options.userRunner?.(granted) ?? options.runner ?? createRealRunner({ builtinShapes: builtinShapes(), user: granted }));
  /** Whether `granted` approves exactly this command for `repoDir`; the first-party git rule is not an approval. */
  function userApproved(granted: UserPermissions | undefined, repoDir: string, command: readonly string[]): boolean {
    const [executable, ...rest] = command;
    if (executable === undefined || granted === undefined || granted.allow.length === 0) return false;
    const decision = decide({ executable, args: rest, cwd: repoDir }, { repo: repoDir }, granted);
    return decision.allowed && decision.via === 'user';
  }
  /**
   * SEC-02 (plan 03-29): a language module's `precise.command` runs only for a command a person approved exactly, and
   * only when the caller of THIS request may use the user's list. A Tenant is shared by every origin, so each
   * maintenance request brings its own gate.
   */
  function commandGate(context: RequestContext, repoDir: string): CommandGate {
    const granted = grantedTo(context);
    return { runner: commandRunner(granted), approved: (command) => userApproved(granted, repoDir, command), needsApprovalFrom };
  }
  const getGovernor = (): Governor => (governor ??= createGovernor({ clock }));

  const makeTree = (repoDir: string): SourceTree =>
    createSourceTree({ runner: getRunner(), repoDir, ...(options.gitEnv === undefined ? {} : { envOverlay: options.gitEnv }) });

  /** The user's Indexer settings; a key they left out keeps its approved default. */
  function indexerSettings(): Partial<IndexerConfig> | undefined {
    const given = config.indexer;
    if (given === undefined) return undefined;
    return {
      ...(given.debounceMs === undefined ? {} : { debounceMs: given.debounceMs }),
      ...(given.maxWaitMs === undefined ? {} : { maxWaitMs: given.maxWaitMs }),
    };
  }

  /**
   * What decides where a repository's store lives. The ONE place it is built, so the tenant's store location and the
   * Host's look at whether a store exists can never drift apart (WR-01): both read the user's `store.dir` and the
   * Host's cache root, never anything from the repository (T-02-36).
   */
  const storeSettings = (): { readonly cacheRoot: string; readonly storeDir?: string } => ({
    cacheRoot,
    ...(config.store?.dir === undefined ? {} : { storeDir: config.store.dir }),
  });

  /** The location rules' input for `resolved`, exactly as `createTenant` builds it from the same settings. */
  function locationInput(resolved: Resolved): ResolveStoreLocationInput {
    const settings = storeSettings();
    return {
      storeId: resolved.identity.storeId,
      commonDir: resolved.identity.commonDir,
      repoDir: resolved.repoDir,
      cacheRoot: settings.cacheRoot,
      ...(settings.storeDir === undefined ? {} : { override: settings.storeDir }),
    };
  }

  /**
   * The precise adapters this composition knows, and the user's switch (SEC-02). A tier is built only for a known id, from
   * this Host's own table and runner, and a tier the user turned off starts nothing (plan 03-23).
   */
  const knownAdapters: readonly string[] = options.knownAdapters ?? [];
  // A settings file that could not be read may have turned off the project's linter, which runs repository code, or the
  // download. Both stay off until it is repaired (the Open GSD team's ruling on WR-B7).
  const disabledProviders: readonly string[] =
    options.configIgnored === true ? [LINTER_PROVIDER, NODE_DATA_PROVIDER] : (config.providers?.disabled ?? []);
  function tierFor(id: string): PreciseTier | undefined {
    if (!knownAdapters.includes(id)) return undefined;
    const tier = createTier(id, {
      runner: getRunner(),
      disabled: disabledProviders,
      ...(options.precise === undefined ? {} : { tuning: options.precise }),
    });
    if (tier !== undefined) options.tierHook?.(tier);
    return tier;
  }

  /** The module roots of one repository's work: the composition's, or with the repository as the npm root. */
  const rootsOf = (repoDir: string): HostOptions['roots'] =>
    options.npmRootsPerRepo === true ? { ...options.roots, npmRoots: [repoDir] } : options.roots;

  /** The version the Code Map names as its alpha's. */
  const atlasVersion = options.version ?? '0.0.0';

  function tenantFor(resolved: Resolved): Promise<Tenant> {
    const key = resolved.identity.storeId;
    const known = tenants.get(key);
    if (known !== undefined) return known;
    const indexer = indexerSettings();
    const created = (options.tenantFactory ?? createTenant)({
      tree: resolved.tree,
      identity: resolved.identity,
      repoDir: resolved.repoDir,
      roots: rootsOf(resolved.repoDir),
      engine: options.engine,
      governor: getGovernor(),
      clock,
      ...storeSettings(),
      ...(indexer === undefined ? {} : { indexer }),
      ...(config.gc?.graceMs === undefined ? {} : { graceMs: config.gc.graceMs }),
      // SEC-02: the user's list of first-party providers to turn off; the tier table below reads it.
      ...(config.providers === undefined ? {} : { providers: config.providers }),
      tiers: tierFor,
      knownAdapters,
      commands: commandGate(composedContext, resolved.repoDir),
      ...(options.resolverFactory === undefined ? {} : { resolverFactory: options.resolverFactory }),
      ...(options.hostStart === undefined
        ? {}
        : { guide: (worktree?: string) => guideStatus({ ...resolved, worktree: worktree ?? resolved.worktree }) }),
      ...(options.version === undefined ? {} : { version: options.version }),
      codeMap: (worktree, reading) => codeMapState(worktree, reading, atlasVersion),
      ...(options.metrics === undefined ? {} : { metrics: options.metrics }),
      ...(options.eventSource === undefined ? {} : { eventSource: options.eventSource }),
      ...(options.indexerFactory === undefined ? {} : { indexerFactory: options.indexerFactory }),
      ...(options.tuning === undefined ? {} : { tuning: options.tuning }),
    });
    tenants.set(key, created);
    // A failed creation is forgotten, so the next request tries again; the callers see the failure themselves.
    created.catch(() => {
      if (tenants.get(key) === created) tenants.delete(key);
    });
    return created;
  }

  /** An envelope for a repository whose tenant could not be created: this repository only (T-02-68). */
  function tenantFailure(error: unknown): Envelope {
    if (error instanceof SchemaTooNew) {
      return errorEnvelope('schema_too_new', 'The index of this repository was written by a newer gsd-atlas. Upgrade gsd-atlas, or remove the index.');
    }
    return errorEnvelope('store_unavailable', short(`The index of this repository could not be opened (${errorName(error)}).`));
  }

  const busy = (retryAfter: number): Envelope =>
    errorEnvelope('busy', `The host is busy. Try again in ${String(retryAfter)} milliseconds.`, { retry_after: retryAfter });

  /**
   * Run `work` in a Governor slot of `cls`; a busy answer ends the request without running it (HST-03). Whoever waits
   * for Indexer work holds no slot meanwhile, because that work needs one: `work` must not wait for any. What does wait
   * goes through `admitted`, or does its waiting first.
   */
  async function held(tenant: string, cls: JobClass, work: () => Promise<Envelope>): Promise<Envelope> {
    const outcome = await getGovernor().run({ tenant, class: cls, cost: 1 }, work);
    if (outcome.kind === 'ok') return outcome.value;
    if (outcome.kind === 'busy') return busy(outcome.retry_after);
    return errorEnvelope('timeout', 'The request took too long and was stopped.');
  }

  /**
   * Wait for a turn in the Governor class without holding the slot while the work runs, for work that waits for the
   * Indexer: a build, a maintenance task, bringing paths up to date. The Indexer schedules that in pieces, each a job
   * of its own; holding a slot for the whole request as well would leave a few requests starving their own pieces.
   */
  async function admitted(tenant: string, cls: JobClass, work: () => Promise<Envelope>): Promise<Envelope> {
    const outcome = await getGovernor().run({ tenant, class: cls, cost: 1 }, () => Promise.resolve());
    if (outcome.kind === 'busy') return busy(outcome.retry_after);
    if (outcome.kind === 'timeout') return errorEnvelope('timeout', 'The request took too long and was stopped.');
    return work();
  }

  /** The request Query sees: `atlas_status` takes only `repo`, which the worktree already carries. */
  function forwarded(request: Request, kind: RepoKind): Request {
    if (kind !== 'atlas_status') return request;
    const { repo: _repo, cwd: _cwd, ...rest } = (request.args ?? {}) as Record<string, unknown>;
    return { ...request, args: rest };
  }

  /**
   * The ONE predicate that says whether a repository has an index to read: a tenant is already open for it, or the
   * shared location rules find a store file that holds an index, or one that somebody built and that holds none now,
   * whose worktree a question indexes (D-02), or one written by a newer gsd-atlas, which a tenant reports as
   * `schema_too_new`. It opens no tenant, takes no lease and writes nothing; the read gate of every
   * non-build request and the `index_state` request both ask it, so they can never disagree. A probe that fails
   * throws, and each caller turns that into its own error envelope.
   */
  async function hasIndex(resolved: Resolved): Promise<boolean> {
    if (tenants.has(resolved.identity.storeId)) return true;
    const existing = findExistingStore(locationInput(resolved));
    if (existing === undefined) return false;
    const state = await probeStore(existing);
    return state === 'indexed' || state === 'built_empty' || state === 'newer_schema';
  }

  async function repoRequest(request: Request, kind: RepoKind, context: RequestContext, made?: Made): Promise<Envelope> {
    const parsed: RepoArgs = parseRepoArgs(kind, request.args);
    if (!parsed.ok) return errorEnvelope('invalid_args', parsed.message);

    const resolved = await resolveRepository(parsed.selection, hostCwd, makeTree);
    if (resolved === null) return errorEnvelope('not_a_repo', NOT_A_REPO);

    // WR-10: the request is counted as in flight BEFORE its tenant is looked up, so the idle timer can never close a
    // tenant under it. When it ends, a repository that has no tenant (nothing was built) keeps no idle timer.
    const key = resolved.identity.storeId;
    tenantIdle.begin(key);
    try {
      return await serveRepo(request, kind, parsed, resolved, context, made);
    } finally {
      tenantIdle.end(key);
      if (!tenants.has(key)) tenantIdle.forget(key);
    }
  }

  async function serveRepo(
    request: Request,
    kind: RepoKind,
    parsed: Extract<RepoArgs, { readonly ok: true }>,
    resolved: Resolved,
    context: RequestContext,
    made?: Made,
  ): Promise<Envelope> {
    // A tenant that is being closed (idle eviction, `closeTenant`) releases its writer lease before a new one may
    // open the same store; otherwise the new tenant would find the lease taken and start as a follower.
    await closing.get(resolved.identity.storeId);

    // Plan 02-44: `index_state` is the read gate's own question, answered and nothing more: no tenant, no lease, no write.
    if (kind === 'index_state') {
      try {
        const data: IndexStateData = { repo: resolved.repoDir, indexed: await hasIndex(resolved) };
        return okEnvelope(INDEX_STATE_SCHEMA, data);
      } catch (error) {
        return tenantFailure(error);
      }
    }

    // WR-01: only `build` may create a store. Any other kind needs a tenant that is already open or a store that
    // already holds an index; otherwise nothing is opened, created, locked or written (QRY-06).
    // WR-02: a store that exists but holds nothing to read is not opened by a question either, because opening it
    // as the leader would take the lease and make the advertised `gsd-atlas build` fail with exit 3.
    if (kind !== 'build') {
      try {
        if (!(await hasIndex(resolved))) {
          // A rating of "the newest answer" or "the session" with no index has nothing to find; say so in its own words.
          if (kind === 'rate' && parsed.rate !== undefined && parsed.rate.scope !== 'feature' && parsed.rate.answerId === undefined) {
            return noRecentEnvelope(parsed.rate.scope);
          }
          return kind === 'status' || kind === 'atlas_status' ? unindexedStatus(kind, resolved, parsed.sinceMs) : notIndexedNoStore();
        }
      } catch (error) {
        return tenantFailure(error);
      }
    }

    let tenant: Tenant;
    try {
      tenant = await tenantFor(resolved);
    } catch (error) {
      return tenantFailure(error);
    }

    const cls = classFor(kind);
    const inSlot = (work: () => Promise<Envelope>): Promise<Envelope> => held(tenant.storeId, cls, work);
    const run = (): Promise<Envelope> => {
      switch (kind) {
        case 'build':
          return tenant.build(resolved.worktree);
        case 'maintain':
          return tenant.maintain(parsed.task, { worktree: resolved.worktree, full: parsed.full, commands: commandGate(context, resolved.repoDir) });
        case 'status':
          return inSlot(() => statusWithHooks(tenant, resolved, parsed.sinceMs));
        case 'rate':
          // The arguments were checked with the rest; a missing `rate` here would be a bug in `parseRepoArgs`.
          return inSlot(async () => (parsed.rate === undefined ? errorEnvelope('invalid_args', 'rate: scope and value are required.') : tenant.rate(parsed.rate)));
        default:
          // A question may wait for its fresh paths or for the start-up, so the Tenant takes the slot after that.
          return made === undefined ? tenant.handle(forwarded(request, kind), resolved.worktree, inSlot) : made(tenant, resolved.worktree, inSlot, resolved);
      }
    };
    const reply = await (isAdmissionOnly(kind) ? admitted(tenant.storeId, cls, run) : run());
    // A tenant whose store closed itself (after a failed recovery) can only answer `store_unavailable` from now on.
    // It is closed and forgotten so the next request retries with a fresh one; the registry holds the close back
    // until every request still running on this tenant, this one included, has ended.
    if (reply.diagnostics.some((entry) => entry.code === 'store_unavailable')) tenantIdle.evict(resolved.identity.storeId);
    return reply;
  }

  /**
   * What the rules did in `repo` in the last `sinceMs`. The counts of verdicts are a file of their own (plan 05-38).
   * Undefined: this Host keeps no state, so it counts nothing and says nothing of counts.
   */
  async function countsOf(repo: Resolved, sinceMs: number): Promise<RuleCounts | undefined> {
    if (options.stateDir === undefined) return undefined;
    const now = clock.now();
    const { recording, reason, rules } = await verdictMetrics.report(repo, { since: now - sinceMs, until: now });
    const { verdicts, findings, unchecked } = rules;
    return { recording, ...(reason === undefined ? {} : { reason }), verdicts, findings, unchecked };
  }

  /** The resident host's part of a status answer. Only that host records a start to report. */
  async function guideStatus(repo: Resolved, counts?: RuleCounts): Promise<GuideStatus | undefined> {
    const start = options.hostStart;
    if (start === undefined) return undefined;
    // The window of an `atlas_status`, which names none.
    const counted = counts ?? (await countsOf(repo, parseSince(DEFAULT_SINCE) as number));
    const shown = await statusGuide(repo, {
      start,
      transport: options.transport ?? 'unix-socket',
      hookPort: options.hookPort?.() ?? 'off',
      hookRefusals: options.hookRefusals?.() ?? { token_rejected: 0, token_unreadable: 0, malformed: 0, last_at: null },
      outages: guide.outageCounts(),
      readProfile: profiles.read,
      ...(await guide.statusParts(repo)),
    });
    const hinted = options.hookPortOutsideRange?.() === true ? { ...shown, hook_port_hint: HOOK_PORT_HINT } : shown;
    return counted === undefined ? hinted : { ...hinted, counts: counted };
  }

  const withHookPortWarning = (reply: Envelope): Envelope =>
    options.hookPort?.() === 'in_use' ? { ...reply, diagnostics: [...reply.diagnostics, HOOK_PORT_IN_USE] } : reply;

  async function statusWithHooks(tenant: Tenant, resolved: Resolved, sinceMs: number): Promise<Envelope> {
    const answered = await tenant.statusEnvelope(sinceMs);
    const counts = await countsOf(resolved, sinceMs);
    const shown = await guideStatus(resolved, counts);
    let reply = answered;
    if (answered.data !== null && counts !== undefined) {
      const data = answered.data as { readonly report?: { readonly rules?: object } };
      const { verdicts, findings, unchecked } = counts;
      // The panel's own rules part holds the counts too, so a reader of `report` finds them where it looked.
      const report = data.report?.rules === undefined ? {} : { report: { ...data.report, rules: { ...data.report.rules, verdicts, findings, unchecked } } };
      reply = { ...answered, data: { ...data, ...report, ...(shown === undefined ? {} : { guide: shown }) } };
    } else if (answered.data !== null && shown !== undefined) {
      reply = { ...answered, data: { ...(answered.data as object), guide: shown } };
    }
    if (reply.data !== null) {
      // The same section as `atlas_status` gives. Nothing is woken for it.
      const codeMap = await codeMapState(resolved.worktree, () => tenant.mapReading(resolved.worktree), atlasVersion);
      reply = { ...reply, data: { ...(reply.data as object), code_map: codeMap } };
    }
    return withHookPortWarning(reply);
  }

  /**
   * `status` and `atlas_status` with no index: the same refusal, with the resident host's part beside it, which needs no
   * index to know (PROF-05). Like the refusal itself it opens no tenant and writes nothing.
   */
  async function unindexedStatus(kind: 'status' | 'atlas_status', resolved: Resolved, sinceMs: number): Promise<GuidedRefusal> {
    const shown = await countsOf(resolved, sinceMs)
      .then((counts) => guideStatus(resolved, counts))
      .catch(() => undefined);
    const reply: GuidedRefusal = shown === undefined ? notIndexedNoStore() : { ...notIndexedNoStore(), guide: shown };
    return kind === 'status' ? withHookPortWarning(reply) : reply;
  }

  /**
   * The module host of a repository's history questions, created on first use and shared by later ones, until it has
   * been idle for `idleEvictMs` (WR-10), when it is disposed and the next question makes a new one.
   */
  const historyModules = new Map<string, ModuleHost>();
  /**
   * One Source Tree for the history questions of each repository. It keeps what git said of a commit, so the pages after
   * the first start no `git log`. It goes when the module host of those questions goes.
   */
  const timelineTrees = new Map<string, SourceTree>();
  /** The file hashes of the comparisons with a start, for the ones to come. */
  const sinceHashes = createKeptHashes();
  function historyModuleHost(repoDir: string): ModuleHost {
    let found = historyModules.get(repoDir);
    if (found === undefined) {
      found =
        options.moduleHostFactory?.(repoDir) ??
        createModuleHost({ engine: options.engine, roots: { ...rootsOf(repoDir), repoRoot: repoDir } });
      historyModules.set(repoDir, found);
    }
    return found;
  }

  async function disposeHistoryModule(repoDir: string): Promise<void> {
    timelineTrees.delete(repoDir);
    const found = historyModules.get(repoDir);
    if (found === undefined) return;
    historyModules.delete(repoDir);
    await found.dispose().catch(ignore);
  }

  /**
   * `history` (STO-09): needs a Source Tree, a module host and the engine, never a Tenant, so it works on a repository
   * nobody indexed and in a process that is not the writer. It reads git objects and writes only to a throwaway store.
   */
  async function historyRequest(request: Request): Promise<Envelope> {
    const parsed: RepoArgs = parseRepoArgs('code_find', request.args);
    if (!parsed.ok) return errorEnvelope('invalid_args', parsed.message);
    const resolved = await resolveRepository(parsed.selection, hostCwd, makeTree);
    if (resolved === null) return errorEnvelope('not_a_repo', NOT_A_REPO);
    // WR-10: counted as in flight before the module host is looked up, so it is never disposed under this question.
    historyIdle.begin(resolved.repoDir);
    try {
      return await serveHistory(request, resolved);
    } finally {
      historyIdle.end(resolved.repoDir);
    }
  }

  function serveHistory(request: Request, resolved: Resolved): Promise<Envelope> {
    const deps: HistoryDeps = {
      tree: resolved.tree,
      modules: historyModuleHost(resolved.repoDir),
      clock,
      worktree: resolved.worktree,
      repoName: resolved.identity.storeId,
      keepOut: [resolved.repoDir, resolved.identity.commonDir, ...(config.store?.dir === undefined ? [] : [config.store.dir])],
      ...(options.history?.tmpRoot === undefined ? {} : { tmpRoot: options.history.tmpRoot }),
      ...(options.history?.maxFiles === undefined ? {} : { maxFiles: options.history.maxFiles }),
      ...(options.history?.nonce === undefined ? {} : { nonce: options.history.nonce }),
    };
    return held(resolved.identity.storeId, classFor('code_find'), () => runHistory(deps, request));
  }

  /**
   * `allow` (D-15): the CLI's two-step approval of one command. It needs the repository's identity (git, through the same
   * resolver every repo request uses) and the user's directory, never a tenant or a store, so it works on a repository
   * nobody indexed. It runs in the `interactive` class under one fixed Governor key: approvals are rare and have no
   * tenant to be fair to.
   */
  function allowRequest(request: Request): Promise<Envelope> {
    const deps: AllowDeps = {
      userDir: options.userDir ?? options.roots.userDir,
      roots: options.roots,
      resolveRepo: async (selection) => {
        const resolved = await resolveRepository(selection, hostCwd, makeTree);
        return resolved === null ? null : { repoDir: resolved.repoDir };
      },
    };
    return held(ALLOW_KIND, classFor('allow'), () => handleAllow(request, deps));
  }

  /**
   * What `lang_list` needs to show a module's `precise.command` as approved: a check, against the permission list the
   * caller of this request may use (so an MCP server without `--allow-build` shows it as still needing approval), whether
   * the person approved that exact command for the repository around the request. It asks the very rule the runner will
   * apply, `decide`, and counts only a user approval. With no list there is nothing to resolve or check, so a caller that
   * has no approvals pays nothing for it. Nothing is started and nothing is read from the repository.
   */
  async function approvalCheck(request: Request, context: RequestContext): Promise<((command: readonly string[]) => boolean) | undefined> {
    if (request.kind !== 'lang_list') return undefined;
    const granted = grantedTo(context);
    if (granted === undefined || granted.allow.length === 0) return undefined;
    const args = (typeof request.args === 'object' && request.args !== null ? request.args : {}) as { repo?: unknown; roots?: { repoRoot?: unknown } | null };
    const named =
      typeof args.repo === 'string' ? args.repo : typeof args.roots?.repoRoot === 'string' ? args.roots.repoRoot : options.roots.repoRoot;
    if (!path.isAbsolute(named)) return undefined;
    const resolved = await resolveRepository({ repo: named }, hostCwd, makeTree);
    if (resolved === null) return undefined;
    const { repoDir } = resolved;
    return (command) => userApproved(granted, repoDir, command);
  }

  /**
   * What the diagnostics collectors read about one repository: its worktree count, and, when it has an index, the metrics
   * report and the codes of the answers it gave. Counts and codes only. It follows `repoRequest`: a store is never created
   * (only a repository that already has an index gets a Tenant), the request is counted as in flight so the idle timer cannot
   * close the tenant under it, and the work runs in a Governor slot.
   */
  async function diagnosticsRepoFacts(selection: Selection): Promise<RepoFacts | null> {
    const resolved = await resolveRepository(selection, hostCwd, makeTree);
    if (resolved === null) return null;
    const key = resolved.identity.storeId;
    tenantIdle.begin(key);
    try {
      await closing.get(key);
      let worktrees: number | null = null;
      try {
        worktrees = (await resolved.tree.worktrees()).filter((entry) => !entry.bare).length;
      } catch {
        worktrees = null;
      }
      const none: RepoFacts = { worktrees, index: null, activity: null, errorCodes: null };
      let tenant: Tenant;
      try {
        if (!(await hasIndex(resolved))) return none;
        tenant = await tenantFor(resolved);
      } catch {
        return none;
      }
      let data: unknown = null;
      const codes: Record<string, number> = {};
      await held(tenant.storeId, classFor('status'), async () => {
        const reply = await tenant.statusEnvelope(DIAGNOSTICS_WINDOW_MS);
        if (reply.ok) data = reply.data;
        for (const event of tenant.recentAnswers(DEFAULT_TENANT_TUNING.flightMaxEvents)) {
          if (event.outcome !== undefined && event.outcome !== 'ok') codes[event.outcome] = (codes[event.outcome] ?? 0) + 1;
        }
        return reply;
      });
      return { worktrees, ...factsFromStatus(data), errorCodes: codes };
    } finally {
      tenantIdle.end(key);
      if (!tenants.has(key)) tenantIdle.forget(key);
    }
  }

  /**
   * Clear the flight recorder of the repository `selection` names, if its store exists: `diagnostics disable` removes what was
   * kept locally. It never creates a store or a folder; true when a recorder file was there.
   */
  async function diagnosticsClearFlight(selection: Selection): Promise<boolean> {
    const resolved = await resolveRepository(selection, hostCwd, makeTree);
    if (resolved === null) return false;
    const existing = findExistingStore(locationInput(resolved));
    if (existing === undefined) return false;
    const dir = path.join(existing.dir, 'flight');
    const had = [FLIGHT_FILE, FLIGHT_PREVIOUS_FILE].some((name) => existsSync(path.join(dir, name)));
    createFlightRecorder({ dir, maxEvents: DEFAULT_TENANT_TUNING.flightMaxEvents, maxBytes: DEFAULT_TENANT_TUNING.flightMaxBytes, clock }).clear();
    return had;
  }

  /**
   * `diagnostics` (SKL-03): the user's choices and the reports built from them. It needs the user's directory and the
   * version, never a repository file; the data it collects is assembled here and nowhere else. The module registry is read
   * from the user's roots only (a repository can name a module anything), and a report names built-in modules only.
   */
  function diagnosticsRequest(request: Request): Promise<Envelope> {
    const userDir = options.userDir ?? options.roots.userDir;
    const deps: DiagnosticsDeps = {
      userDir,
      version: options.version ?? '0.0.0',
      catalogDir: options.diagnostics?.catalogDir,
      io: options.diagnostics?.io,
      platform: options.diagnostics?.platform ?? platformFactsOf(os.platform(), os.release(), process.versions.node),
      agentHost: options.diagnostics?.agentHost ?? 'unknown',
      transport,
      modules: () =>
        resolveModules({ ...options.roots, repoRoot: path.join(userDir, NO_REPOSITORY), npmRoots: [] }).modules.map((entry) => ({
          name: entry.name,
          source: entry.source,
          tiers: entry.tiers.map((tier) => ({ tier: tier.tier, active: tier.active })),
        })),
      repoFacts: diagnosticsRepoFacts,
      clock,
      stateDir: options.stateDir,
      clearFlight: diagnosticsClearFlight,
    };
    // Not wrapped in a Governor slot of its own: the part that reads a repository takes the repository's slot itself
    // (`diagnosticsRepoFacts`), and holding an outer slot while waiting for an inner one could starve under load.
    // The rest is a few small reads and writes in the user's own folders.
    return handleDiagnostics(request, deps);
  }

  /**
   * `bug` (SKL-04): the two-step bundle request. Its state (collected bundles waiting for their digest, written digests) is
   * this Host's own. It writes under the Host's cache root, never into a repository.
   */
  const bugState = createBugState();
  const startedAt = clock.now();

  /**
   * What the approved bug types need from one repository, from its Tenant. It follows `diagnosticsRepoFacts`: a store is never
   * created (only a repository that already has an index gets a Tenant), the request is counted as in flight so the idle timer
   * cannot close the tenant under it, and the read runs in a Governor slot. Null: not a repository, or not indexed.
   */
  async function bugRepoData(selection: Selection, want: BugWant): Promise<BugRepoData | null> {
    const resolved = await resolveRepository(selection, hostCwd, makeTree);
    if (resolved === null) return null;
    const key = resolved.identity.storeId;
    tenantIdle.begin(key);
    try {
      await closing.get(key);
      let tenant: Tenant;
      try {
        if (!(await hasIndex(resolved))) return null;
        tenant = await tenantFor(resolved);
      } catch {
        return null;
      }
      let found = null as BugRepoData | null;
      await held(tenant.storeId, classFor('status'), async () => {
        try {
          found = await readTenant(tenant, resolved.worktree, want);
        } catch {
          found = null;
        }
        return okEnvelope(BUG_SCHEMA, null);
      });
      return found;
    } finally {
      tenantIdle.end(key);
      if (!tenants.has(key)) tenantIdle.forget(key);
    }
  }

  /**
   * `bug --clear`: empty the flight recorder of the repository `selection` names, if its store exists, and report how many
   * answers it held. It never creates a store or a folder. Null: the selection is not a repository.
   */
  async function bugClearFlight(selection: Selection): Promise<number | null> {
    const resolved = await resolveRepository(selection, hostCwd, makeTree);
    if (resolved === null) return null;
    const existing = findExistingStore(locationInput(resolved));
    if (existing === undefined) return 0;
    const dir = path.join(existing.dir, 'flight');
    return createFlightRecorder({ dir, maxEvents: DEFAULT_TENANT_TUNING.flightMaxEvents, maxBytes: DEFAULT_TENANT_TUNING.flightMaxBytes, clock }).clear();
  }

  function bugRequest(request: Request): Promise<Envelope> {
    const userDir = options.userDir ?? options.roots.userDir;
    const deps: BugDeps = {
      version: options.version ?? '0.0.0',
      catalogDir: options.diagnostics?.catalogDir,
      io: options.diagnostics?.io,
      cacheRoot,
      clock,
      state: bugState,
      machine: () => ({
        node: process.versions.node,
        sqlite: process.versions.sqlite ?? 'unknown',
        // The Host never asks for another driver: `node:sqlite` is what a composed Host opens (better-sqlite3 is a test fallback).
        driver: 'node:sqlite',
        // The user's roots only, never the repository (a repository can name a module anything); a module is built in or the user's.
        modules: resolveModules({ ...options.roots, repoRoot: path.join(userDir, NO_REPOSITORY), npmRoots: [] }).modules.map((entry) => ({
          name: entry.name,
          builtin: entry.source === 'builtin',
          version: entry.version ?? 'unknown',
          schemaVersion: entry.schemaVersion,
        })),
        config: configFactsOf(config, options.metrics),
      }),
      hostHealth: () => ({ tenantsLoaded: tenants.size, transport, uptimeMs: Math.max(0, clock.now() - startedAt) }),
      repoData: bugRepoData,
      clearFlight: bugClearFlight,
      excerptEvents: options.bug?.excerptEvents,
      bundleMaxBytes: options.bug?.bundleMaxBytes,
      random: options.bug?.random,
    };
    // Like `diagnostics`, not wrapped in a Governor slot of its own: the part that reads a repository takes the repository's slot.
    return handleBug(request, deps);
  }

  /**
   * The Guide's staleness port: the Tenant brings `paths` up to date and says whether it managed to. It follows
   * `repoRequest`: a store is never created (a repository nobody indexed has no facts to be behind).
   */
  async function freshness(resolved: Resolved, paths: readonly string[]): Promise<'fresh' | 'stale'> {
    const key = resolved.identity.storeId;
    tenantIdle.begin(key);
    try {
      await closing.get(key);
      if (!(await hasIndex(resolved))) return 'fresh';
      const tenant = await tenantFor(resolved);
      let state: 'fresh' | 'stale' = 'stale';
      await admitted(tenant.storeId, classFor('code_find'), async () => {
        state = await tenant.freshen(resolved.worktree, paths);
        return okEnvelope(INDEX_STATE_SCHEMA, null);
      });
      return state;
    } finally {
      tenantIdle.end(key);
      if (!tenants.has(key)) tenantIdle.forget(key);
    }
  }

  // Node's data for the rules: who may start a download, and when. Without `options.fetch` nothing is ever requested.
  const background = options.background === true;
  const facts = createFactsKeeper({
    catalog: { file: catalogFile(cacheRoot) },
    clock,
    disabled: disabledProviders.includes(NODE_DATA_PROVIDER),
    fetch: options.fetch,
    background,
  });

  // The repository's rules and the shared folder's (D-24), which only the person's own settings name.
  const rules = createRuleSets({
    catalog: { file: catalogFile(cacheRoot) },
    sharedDir: config.rules?.sharedDir,
    configIgnored: options.configIgnored === true,
    clock,
    // The Guide, composed below, opens the session ledger. The exceptions to review are kept in it.
    reviews: () => guide.keptLedger(),
  });
  /** The rule sets being loaded. */
  const loading = new Set<Promise<unknown>>();

  /**
   * The rules of `repo` are loaded, and the facts a confirmed profile needs are built if the catalog lacks them. It
   * starts the work and does not wait.
   */
  function wantFacts(reading: ProfileReading, repo: Resolved): void {
    const load: Promise<unknown> = rules
      .forRepository(repo)
      .catch(ignore)
      .finally(() => loading.delete(load));
    loading.add(load);
    const range = factsRange(reading);
    if (range !== null) facts.want(range);
    facts.wantTypes(repo, reading);
  }

  /** The profile of `repo` as it stands, or with `committed` in place of HEAD. Null: it can not be read. */
  const readingOf = async (repo: Resolved, committed?: string): Promise<ProfileReading | null> => {
    try {
      return await profiles.read(repo, committed);
    } catch {
      return null;
    }
  };

  /** The range `repo` needs facts for. Null: none, or its profile can not be read. */
  const factsRangeOf = async (repo: Resolved): Promise<string | null> => {
    const reading = await readingOf(repo);
    return reading === null ? null : factsRange(reading);
  };

  const rulesDeps: RulesRequestDeps = {
    verdictMetrics,
    sets: rules,
    resolve: (selection) => resolveRepository(selection, hostCwd, makeTree),
    facts,
    factsRangeOf,
    readingOf,
    held: (job) => held('rules', classFor('allow'), job),
  };

  // The rules an edit or a write is judged by. The SDK catalog is opened by the first one.
  // A process that stays loads the judging grammars at its start, and the Rulebook gets those same loads.
  const engine = background ? shareLoads(options.engine) : options.engine;
  const rulebook = composeRulebook({
    engine,
    roots: options.roots,
    catalogFile: catalogFile(cacheRoot),
    clock,
    typesOf: (repo) => facts.typesOf(repo),
    ruleSets: rules,
  });

  // The check of a diff (plan 05-31): the same judgement as an edit's, in the full lane, with the linter.
  const checkDeps: CheckRequestDeps = {
    verdictMetrics,
    rulebook,
    ruleSets: rules,
    facts,
    readingOf,
    makeTree,
    runner: getRunner,
    disabled: disabledProviders,
    resolve: (selection) => resolveRepository(selection, hostCwd, makeTree),
    admit: (job) => admitted('check', classFor('allow'), job),
  };

  // The git pre-commit hook (plan 05-36): a repository and its hooks folder, no tenant and no store.
  const gitHookDeps: GitHookDeps = {
    resolve: (selection) => resolveRepository(selection, hostCwd, makeTree),
    held: (job) => held('git-hook', classFor('allow'), job),
  };

  let warming: Promise<void> | undefined;
  /** What the catalog holds, and in a process that stays the grammars and the recheck. One load for every caller. */
  function warm(): Promise<void> {
    if (closed) return Promise.resolve();
    warming ??= Promise.allSettled([facts.warm(), background ? loadJudgingGrammars(engine, options.roots) : undefined]).then(ignore);
    return warming;
  }

  /**
   * `ask impact`: the Code Map over the repository's Tenant. It passes what a `code_impact` request passes, and it is
   * marked and recorded as one.
   */
  async function impact(question: ImpactQuestion, context: RequestContext): Promise<Envelope> {
    if (closed) return errorEnvelope('host_closed', 'This host was closed.');
    const { worktree, refs, budgetTokens } = question;
    const request: Request = {
      protocol: PROTOCOL_VERSION,
      kind: 'code_impact',
      args: { repo: worktree, refs, ...(budgetTokens === undefined ? {} : { budget_tokens: budgetTokens }) },
      worktree,
    };
    const made: Made = (tenant, root, turn, repo) => {
      // The Node lines of the confirmed profile and the type packages that were read. Nothing is requested for them.
      const sdkOf = async () => openSdk(catalogFile(cacheRoot), await factsRangeOf(repo), facts.typesOf(repo) ?? []);
      return codeMapFor(tenant, sdkOf, atlasVersion).touch(request, root, turn, question);
    };
    return stampAnswer(request.kind, await repoRequest(request, 'code_impact', context, made));
  }

  /**
   * `ask history`: the commits of files and symbols. It passes what a code request passes. It is not one of the kinds
   * that are recorded and get an answer id, as the answer holds no fact that `explain` could open.
   */
  async function whenChangedRequest(question: WhenQuestion, context: RequestContext): Promise<Envelope> {
    if (closed) return errorEnvelope('host_closed', 'This host was closed.');
    const { worktree } = question;
    const request: Request = { protocol: PROTOCOL_VERSION, kind: 'atlas_history', args: { repo: worktree }, worktree };
    const made: Made = async (tenant, root, turn, repo) => {
      // In flight for the whole question, so neither the module host nor the kept commits are disposed under it (WR-10).
      historyIdle.begin(repo.repoDir);
      try {
        const tree = timelineTrees.get(repo.repoDir) ?? repo.tree;
        timelineTrees.set(repo.repoDir, tree);
        const shallow = (): boolean => existsSync(path.join(repo.identity.commonDir, 'shallow'));
        // The module host of the history questions reads the files of commits.
        const parse = async (file: string, text: string, blob: string) => {
          const outcome = await historyModuleHost(repo.repoDir).extract(file, text, blob);
          return outcome.kind === 'facts' ? outcome.facts.symbols : undefined;
        };
        const reads = (file: string): boolean => historyModuleHost(repo.repoDir).extensions().includes(path.extname(file).toLowerCase());
        // The shared folder of a rule's history: only the person's own settings name it, and git runs in it as in a project.
        const dir = config.rules?.sharedDir;
        const rules = { version: atlasVersion, shared: dir === undefined ? undefined : { dir, home: os.homedir(), open: makeTree } };
        const deps = { repository: repo.identity.storeId, tree, shallow, parse, reads, hashes: sinceHashes, rules };
        return await historyFor(tenant, deps)(request, root, turn, question);
      } finally {
        historyIdle.end(repo.repoDir);
      }
    };
    return repoRequest(request, 'code_impact', context, made);
  }

  // `ask` and `tell` (ADR 31): one Guide for every surface. Its ledger is opened by the first of them.
  const guide = composeGuide({
    // Where nothing is loaded ahead, the first edit loads what it needs and waits for it.
    rulebook: background ? boundedByStart(rulebook, warm, clock) : rulebook,
    verdictMetrics,
    stateDir: options.stateDir,
    diffDeadlineMs: options.diffDeadlineMs,
    diffBeforeWaitMs: options.diffBeforeWaitMs,
    clock,
    cwd: hostCwd,
    // The very path a `code_*` request takes, with the powers of whoever asked.
    query: dispatch,
    impact,
    whenChanged: whenChangedRequest,
    resolveRepo: (directory) => resolveRepository({ repo: directory }, hostCwd, makeTree),
    freshness,
    outageLog: options.outageLog,
    readProfile: profiles.read,
    onReading: wantFacts,
    asking: { check: checkDeps, ruleSets: rules, facts },
    version: options.version ?? '0.0.0',
  });

  /** The profile kinds: the repository is resolved as for every other kind; no tenant and no store is needed. */
  function profileRequest(kind: ProfileKind, request: Request, context: RequestContext): Promise<Envelope> {
    const deps = {
      clock,
      version: options.version ?? '0.0.0',
      resolveRepo: (selection: Selection) => resolveRepository(selection, hostCwd, makeTree),
      readProfile: profiles.read,
      onConfirmed: (repo: Resolved): void => {
        void readingOf(repo).then((reading) => {
          if (reading !== null) wantFacts(reading, repo);
        });
      },
    };
    return held('profile', classFor('allow'), () => handleProfile(kind, request, context, deps));
  }

  async function dispatch(request: Request, context: RequestContext): Promise<Envelope> {
    if (request.protocol !== PROTOCOL_VERSION) {
      return errorEnvelope(
        'unsupported_protocol',
        `protocol ${short(String(request.protocol))} is not supported; this host speaks protocol ${String(PROTOCOL_VERSION)}`,
      );
    }
    if (closed) return errorEnvelope('host_closed', 'This host was closed.');
    return stampAnswer(request.kind, await route(request, context));
  }

  /**
   * D-16: a tool answer carries an `answer_id`, added once the answer exists, so the CLI's and the MCP server's JSON both
   * name it and a later `rate --last` or `bug` can point at it without keeping its content. A Tenant stamps (and
   * records) the answers it gives itself, with the same id it hands the flight recorder; the Host stamps the rest of
   * the tool answers: `lang_list`, which needs no Tenant, and a tool request refused before a Tenant saw it. The kinds
   * that are not tool answers (`build`, `maintain`, `status`, `index_state`, `history`, `allow`, `lang_test`) get none.
   */
  function stampAnswer(kind: string, envelope: Envelope): Envelope {
    if (envelope.answer_id !== undefined || !(TOOL_NAMES as readonly string[]).includes(kind)) return envelope;
    return { ...envelope, answer_id: createAnswerId() };
  }

  async function route(request: Request, context: RequestContext): Promise<Envelope> {
    // Only a person at a terminal may approve, control diagnostics, make a bug bundle or rate.
    const person = context.origin === 'cli';
    if (request.kind.startsWith('rules_')) return rulesRequest(request, context, rulesDeps);
    // Open to every origin: a check writes nothing. What only a person may name is refused inside.
    if (request.kind === CHECK_KIND) return checkRequest(request, context, checkDeps);
    // Only a person installs a hook; an agent is refused inside, before the arguments are read.
    if (request.kind === GIT_HOOK_KIND) return gitHookRequest(request, context, gitHookDeps);
    if ((LANG_KINDS as readonly string[]).includes(request.kind)) {
      const approved = await approvalCheck(request, context);
      return handleLang(request, {
        roots: options.roots,
        engine: options.engine,
        knownAdapters,
        disabledAdapters: disabledProviders,
        ...(approved === undefined ? {} : { approved }),
      });
    }
    if (request.kind === HISTORY_KIND) return historyRequest(request);
    // Both are open to every origin: `ask` writes nothing durable and a verdict grants no power.
    if (request.kind === TELL_KIND) {
      const reply = await guide.tell(request, context);
      // A rule set read for this event is loaded before the agent goes on, so that judging its next edit starts nothing.
      await Promise.all(loading);
      return reply;
    }
    if (request.kind === ASK_KIND) return guide.ask(request, context);
    // Every origin may preview and read a profile; only a person may confirm one.
    if (isProfileKind(request.kind)) return profileRequest(request.kind, request, context);
    // D-15: an agent never records an approval, whatever the request carries. Checked before the arguments are read.
    if (request.kind === ALLOW_KIND) return person ? allowRequest(request) : errorEnvelope('allow_forbidden', ALLOW_FORBIDDEN);
    // SKL-03: diagnostics are the user's. An agent is refused the whole kind, whatever the arguments, before reading them.
    if (request.kind === DIAGNOSTICS_KIND) {
      return person ? diagnosticsRequest(request) : errorEnvelope('diagnostics_forbidden', DIAGNOSTICS_FORBIDDEN);
    }
    // SKL-04: a bug bundle is a person's. An agent is refused the whole kind, whatever the arguments, before reading them.
    if (request.kind === BUG_KIND) return person ? bugRequest(request) : errorEnvelope('bug_forbidden', BUG_FORBIDDEN);
    // D-16: users rate, agents do not. There is no MCP tool for it; the request kind itself is refused to an agent too.
    if (request.kind === 'rate' && !person) return errorEnvelope('rate_forbidden', RATE_FORBIDDEN);
    if (isRepoKind(request.kind)) return repoRequest(request, request.kind, context);
    return errorEnvelope('unknown_kind', `request kind ${short(JSON.stringify(request.kind))} is not known to this host`);
  }

  async function closeTenant(storeId: string): Promise<void> {
    tenantIdle.forget(storeId);
    const found = tenants.get(storeId);
    if (found === undefined) return closing.get(storeId);
    tenants.delete(storeId);
    const done = (async (): Promise<void> => {
      try {
        await (await found).close();
      } catch {
        // A tenant that never opened has nothing to close.
      }
    })();
    closing.set(storeId, done);
    try {
      await done;
    } finally {
      if (closing.get(storeId) === done) closing.delete(storeId);
    }
  }

  return {
    async handle(request: Request, context: RequestContext = composedContext): Promise<Envelope> {
      try {
        return await dispatch(request, context);
      } catch (error) {
        // Only a bug gets here. Say so by name, without the message: it can quote paths.
        return failEnvelope(ERROR_SCHEMA, [
          diagnostic('internal_error', 'error', 'The request failed inside the host.', errorName(error)),
        ]);
      }
    },

    closeTenant,

    warm,

    async close(): Promise<void> {
      closed = true;
      // No idle timer may fire during shutdown (WR-10).
      tenantIdle.close();
      historyIdle.close();
      await Promise.all([...tenants.keys()].map((storeId) => closeTenant(storeId).catch(ignore)));
      const modules = [...historyModules.values()];
      historyModules.clear();
      await Promise.all(modules.map((each) => each.dispose().catch(ignore)));
      await guide.close().catch(ignore);
      // Writes the counts that are still queued.
      await verdictMetrics.close().catch(ignore);
      // Aborts a download that still runs, so that closing never waits for one.
      await facts.close().catch(ignore);
      await rulebook.close().catch(ignore);
      await rules.close().catch(ignore);
    },
  };
}
