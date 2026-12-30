/**
 * The Host's public types (tenant-composition ADR decision 5): the composition root for a process. It owns request
 * routing and the tenants; adapters only call `host.handle(request)`, through the HostClient seam.
 */
import type { CommandRunner, UserPermissions } from '../command-runner/index.ts';
import type { DiagnosticsFs, PlatformFacts, RandomSource } from '../diagnostics/index.ts';
import type { Resolver } from '../fact-store/index.ts';
import type { Clock, Envelope, Request } from '../facts/index.ts';
import type { Governor } from '../governor/index.ts';
import type { GrammarEngine } from '../grammar-engine/index.ts';
import type { EventSource, Indexer, IndexerDeps, ModuleHost } from '../indexer/index.ts';
import type { Roots } from '../lang/index.ts';
import type { PreciseTier, TypeScriptTierTuning } from '../precise-resolver/index.ts';
import type { GuideStatus } from '../query/index.ts';
import type { Tenant, TenantDeps, TenantTuning } from '../tenant/index.ts';
import type { HostStart, OutageLog } from '../host-transport/index.ts';

/**
 * The user-level configuration (trust-boundaries ADR): it comes from `<userDir>/config.json` and the environment
 * only, never from a repository. Every key is optional.
 */
export interface UserConfig {
  readonly store?: {
    /** Absolute directory under which each repository's store lives, in a folder named by its store id. */
    readonly dir?: string;
  };
  readonly indexer?: {
    readonly debounceMs?: number;
    readonly maxWaitMs?: number;
  };
  readonly gc?: {
    /** How long a retired file version is kept when git does not have its blob, in milliseconds. */
    readonly graceMs?: number;
  };
  /** Which commands the CommandRunner may start beyond its built-in read-only git rule. */
  readonly permissions?: UserPermissions;
  /**
   * First-party providers (SEC-02): they run by default, and a user turns one off here by id (`typescript` today).
   * An id nobody knows has no effect. The Host hands this list to the tenant factory; the provider table reads it.
   */
  readonly providers?: {
    readonly disabled?: readonly string[];
  };
  readonly host?: {
    /** The port the resident host serves agent hooks on. Read it with `hookPortOf`, which knows the default. */
    readonly hookPort?: number;
    /** The ports `init` may choose from, both ends included (D-26). Read it with `hookPortRangeOf`. */
    readonly hookPortRange?: { readonly from: number; readonly to: number };
  };
  readonly rules?: {
    /** The absolute folder of the rules the person shares over their repositories (D-24). */
    readonly sharedDir?: string;
  };
}

/** Whether agent hooks reach this process: it serves their port, another program holds it, or it serves no hooks. */
export type HookPortState = 'listening' | 'in_use' | 'off';

/** The hook calls a host refused since it started. `last_at` is an ISO time. */
export type HookRefusals = GuideStatus['hook_refusals'];

/**
 * Who a request comes from (D-15, SEC-02). `cli` is a person at a terminal. `mcp` is an agent's server: it never records
 * an approval (`allow` is refused) and, unless the server was started with `--allow-build`, never runs a command from the
 * user's permission list. `hook` is an agent host's hook: it has no more power than `mcp` and never the permission list.
 */
export type HostOrigin = 'cli' | 'mcp' | 'hook';

/** The request that checks a diff (plan 05-31). Its `rules_dir` and `index_file` are taken from the `cli` origin only. */
export const CHECK_KIND = 'check';

/** The powers of one request. The client declares them; one resident host serves clients of every origin. */
export interface RequestContext {
  readonly origin: HostOrigin;
  /** The `mcp` client was started with `--allow-build`. It gives no other origin anything. */
  readonly allowBuild: boolean;
  /** Whether the reply reached the client, once that is known. Absent: it does as soon as it is returned. */
  readonly delivered?: Promise<boolean>;
}

export interface HostOptions {
  /** The default module search roots. The composition root alone knows the home and working directories. */
  readonly roots: Roots;
  readonly engine: GrammarEngine;
  /** Default: the real runner with the user's permissions, created on first use. */
  readonly runner?: CommandRunner;
  /** Default: the real Governor with the approved limits, created on first use. */
  readonly governor?: Governor;
  /** Default: the system clock. */
  readonly clock?: Clock;
  /** The directory a repo-scoped request without `repo` or `cwd` is about. Default: `roots.repoRoot`. */
  readonly cwd?: string;
  /**
   * A tenant looks for npm-installed language modules in its own repository instead of `roots.npmRoots`. Set by the
   * resident host, whose own working directory is nobody's project. Default false.
   */
  readonly npmRootsPerRepo?: boolean;
  /** The user-level configuration folder; the cache fallback lives under it when `cacheRoot` is not given. */
  readonly userDir?: string;
  readonly config?: UserConfig;
  /** The user's configuration file was ignored: the shared rules are then not known, not absent. Default false. */
  readonly configIgnored?: boolean;
  /** The origin of a request that carries no context of its own. Default `cli`. */
  readonly origin?: HostOrigin;
  /** `--allow-build` for a request that carries no context: the user's permission list applies to `mcp` too. Default false. */
  readonly allowBuild?: boolean;
  /**
   * The user's permission list as it is now. The resident host sets it, so that an approval recorded while it runs is
   * seen by the next request. Default: `config.permissions`, as it was read.
   */
  readonly userPermissions?: () => UserPermissions | undefined;
  /**
   * The runner for a command the user approved, built with `permissions`. Default: `runner` when one is given (composed
   * with the same list), else a real runner.
   */
  readonly userRunner?: (permissions: UserPermissions) => CommandRunner;
  /** The outage log the Guide tells a session about, and clears of what was told. Set by the resident host alone. */
  readonly outageLog?: OutageLog;
  /** This process's start and the host before it, for `status`. Set by the resident host alone. */
  readonly hostStart?: Pick<HostStart, 'record' | 'previous'>;
  /** Where the hook route of the process that composed this Host stands, asked when `status` is. Default: `off`. */
  readonly hookPort?: () => HookPortState;
  /** Whether that process's hook port lies outside the person's range now, asked when `status` is. Default: it does not. */
  readonly hookPortOutsideRange?: () => boolean;
  /** The hook calls that process refused so far, asked when `status` is. Default: none. */
  readonly hookRefusals?: () => HookRefusals;
  /** The transport reports name. Default: `in-process` for a `cli` Host, `stdio` for another. */
  readonly transport?: 'unix-socket';
  /** The version of this build, recorded in a new store. */
  readonly version?: string;
  /** How long one look of the diff check may take, for tests on a busy machine. Default: `DIFF_CHECK_DEADLINE_MS`. */
  readonly diffDeadlineMs?: number | undefined;
  /**
   * How long a command waits for the look before it at most, for tests that change files the moment the command is let
   * go. Default: `BEFORE_WAIT_MS`.
   */
  readonly diffBeforeWaitMs?: number | undefined;
  /** False: record no metrics. Default true. */
  readonly metrics?: boolean;
  /**
   * Where diagnostics keeps what is not consent: saved reports, under `<stateDir>/diagnostics`. Set only by the composition
   * root (it alone knows the environment and the home directory); absent, a report cannot be saved.
   */
  readonly stateDir?: string;
  /** Where a store goes when the git common directory is not usable. Default: `<userDir>/cache`. */
  readonly cacheRoot?: string;
  /** Extra environment for every git command (a test's config isolation). */
  readonly gitEnv?: Readonly<Record<string, string>>;
  /**
   * The built-in precise adapter ids this composition knows (plan 03-23, SEC-02): `typescript` for the real bins. Only a
   * listed id is ever started, and only when the user has not turned it off; `lang_list` and `atlas_status` show a module's
   * precise tier as active only for these. Absent: none is known, so no precise tier exists (a Host built by a test, a
   * history question) and every answer stays grammar-tier.
   */
  readonly knownAdapters?: readonly string[];
  /** TEST HOOK. Tuning of the TypeScript tier (worker heap, limits, worker path). Production omits it. */
  readonly precise?: TypeScriptTierTuning;
  /** TEST HOOK. Called with each precise tier the Host builds, so a test or the trace script can read its statistics. */
  readonly tierHook?: (tier: PreciseTier) => void;
  /**
   * TEST HOOK. The store's resolver for a repository, given its directory; it replaces the tier table. Production leaves
   * it unset and the tier the module manifest names is used.
   */
  readonly resolverFactory?: (repoDir: string) => Resolver;
  /** Builds the event source of a tenant's Indexer. Absent: Indexers are reconcile-only. */
  readonly eventSource?: () => EventSource;
  /** TEST HOOK. Builds a tenant's Indexer; production omits it. */
  readonly indexerFactory?: (deps: IndexerDeps) => Indexer;
  /** Shortens waits in tests. */
  readonly tuning?: Partial<TenantTuning>;
  /**
   * How long a tenant, and a history module host, may be idle (no request, none in flight) before the Host closes it.
   * Default: the approved `host.idleEvictMs` (30 minutes). A request after eviction opens it again.
   */
  readonly idleEvictMs?: number;
  /** TEST HOOK. Builds a repository's Tenant from the dependencies the Host assembled; production omits it. */
  readonly tenantFactory?: (deps: TenantDeps) => Promise<Tenant>;
  /** TEST HOOK. Builds the module host of a repository's `history` questions; production omits it. */
  readonly moduleHostFactory?: (repoDir: string) => ModuleHost;
  /**
   * TEST HOOK. Where `history` creates its throwaway store (default: the operating system's temporary directory) and
   * how many source files a whole-tree history question reads (default: the approved `history.maxFiles`).
   */
  readonly history?: { readonly tmpRoot?: string; readonly maxFiles?: number; readonly nonce?: () => string };
  /**
   * What Node's API data is downloaded through (plan 05-21). The entry points pass the process's `fetch`. Absent: nothing
   * is ever downloaded, which is what a Host built by a test does.
   */
  readonly fetch?: typeof fetch | undefined;
  /** This process stays: it rechecks Node's data from `warm` on, and once a day. Set by the resident host alone. */
  readonly background?: boolean;
  /**
   * Facts for the diagnostics module (SKL-03). `catalogDir`, `io` and `platform` are TEST HOOKS: the folder the catalog is read
   * from (default: the one that ships with the package), the file-system calls the module makes (default: the real ones, so a
   * test can record which paths it touches) and the platform facts (default: this process's). `agentHost` is the agent host the
   * composition root was told about (`claude-code`, `cursor`, `codex`); default `unknown`.
   */
  readonly diagnostics?: {
    readonly catalogDir?: string;
    readonly io?: DiagnosticsFs;
    readonly platform?: PlatformFacts;
    readonly agentHost?: string;
  };
  /**
   * TEST HOOK. Tuning of `gsd-atlas bug` (SKL-04): the recorder events copied into a bundle (`bug.excerptEvents`), the
   * largest bundle written (`bug.bundleMaxBytes`; both in 03-CONSTANTS.md, production omits them) and the source of the
   * per-bundle hashing key, so a test can pin a token.
   */
  readonly bug?: {
    readonly excerptEvents?: number;
    readonly bundleMaxBytes?: number;
    readonly random?: RandomSource;
  };
}

export interface Host {
  /**
   * Answer one request with the powers of `context`, by default the Host's own `origin` and `allowBuild`. Every outcome,
   * including every error, is an envelope; only a bug rejects.
   */
  handle(request: Request, context?: RequestContext): Promise<Envelope>;
  /**
   * Load ahead what the first request would wait for, and in a process that stays (`background`) start the recheck of
   * Node's data. It runs once however many call it, never rejects and never waits for a download.
   */
  warm(): Promise<void>;
  /** Close one tenant and forget it; the next request for its repository opens it again. */
  closeTenant(storeId: string): Promise<void>;
  /** Close every tenant. Safe to call twice. */
  close(): Promise<void>;
}
