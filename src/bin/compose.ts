/**
 * The composition root shared by the bins (HST-02, D-03): the one place that knows the working directory, the
 * home directory and the environment, and so the one place that builds the real runner, the pooled Grammar
 * Engine, the Governor, the system clock, the module roots and the user configuration, and hands them to the
 * Host. Everything it builds comes from the arguments, never from a repository.
 */
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { compilerWorkerShape, createRealRunner, eslintWorkerShape, hostLauncherShape, launchDetached, processListShape } from '../command-runner/index.ts';
import type { CommandRunner, UserPermissions } from '../command-runner/index.ts';
import { defaultCacheRoot } from '../fact-store/index.ts';
import { diagnostic, systemClock } from '../facts/index.ts';
import { createGovernor } from '../governor/index.ts';
import { createPooledGrammarEngine } from '../grammar-engine/index.ts';
import type { GrammarEngine } from '../grammar-engine/index.ts';
import { createInProcessHostClient, createSocketHostClient, hostPaths } from '../host-client/index.ts';
import type { HostClient, HostPaths, Roots } from '../host-client/index.ts';
import { createHost, createTierMemory, defaultStateDir, loadUserConfig, permissionsFor } from '../host/index.ts';
import type { Host, HostOptions, HostOrigin, UserConfig } from '../host/index.ts';
import { createParcelEventSource } from '../indexer/index.ts';
import { resolveWorkerPath } from '../precise-resolver/index.ts';
import type { PreciseTier, TypeScriptTierTuning } from '../precise-resolver/index.ts';
import { resolveLinterWorkerPath } from '../rulebook/index.ts';

/** The package root: two levels up from src/bin (dev) or dist/bin (published). */
export const PACKAGE_ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** The version in the package's own package.json. */
export function readVersion(): string {
  const raw = readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8');
  const parsed: unknown = JSON.parse(raw);
  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    'version' in parsed &&
    typeof parsed.version === 'string'
  ) {
    return parsed.version;
  }
  throw new Error('gsd-atlas: package.json has no version');
}

export interface ComposeOptions {
  /** The working directory: the repository a request without `repo` or `cwd` is about, and the npm module root. */
  readonly cwd: string;
  /** The user's environment: `GSD_ATLAS_USER_DIR`, `GSD_ATLAS_STORE_DIR`, `XDG_CACHE_HOME`, and what child processes inherit. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Where configuration warnings go. */
  readonly stderr: { write(text: string): unknown };
  /** The home directory. Default: the operating system's. */
  readonly home?: string;
  /** Who started this composition: `gsd-atlas` is `cli`, `gsd-atlas-mcp` is `mcp` (D-15). Default `cli`. */
  readonly origin?: HostOrigin;
  /** `gsd-atlas-mcp --allow-build`: the user's permission list applies to an `mcp` origin too. Default false. */
  readonly allowBuild?: boolean;
  /** Where this process's hook route stands, for `status`. Only the resident host serves one. */
  readonly hookPort?: HostOptions['hookPort'];
  /** The hook calls this process refused, for `status`. */
  readonly hookRefusals?: HostOptions['hookRefusals'];
  /** Whether this process's hook port lies outside the person's range, for `status`. */
  readonly hookPortOutsideRange?: HostOptions['hookPortOutsideRange'];
  /** This process's start and the host before it, for `status`. Only the resident host records them. */
  readonly hostStart?: HostOptions['hostStart'];
  /** TEST HOOK. Takes every runner this composition builds and returns the one the Host is to use. Production omits it. */
  readonly wrapRunner?: (built: CommandRunner) => CommandRunner;
  /** TEST HOOK. Takes the pooled Grammar Engine and returns the one the Host is to use. Production omits it. */
  readonly wrapEngine?: (built: GrammarEngine) => GrammarEngine;
  /** TEST HOOK. Called with each precise tier the Host builds (the trace script reads its statistics). Production omits it. */
  readonly tierHook?: (tier: PreciseTier) => void;
  /**
   * The machine's RAM in bytes, from which the compiler memory budget (25 percent by default) is derived. Default:
   * `os.totalmem()`. A test injects it; the trace script sets it to run a small budget (plan 03-27).
   */
  readonly totalMemBytes?: number;
  /** TEST HOOK. Tuning of the TypeScript tier (limits, sampler period). The memory budget and pool are always the Host's own. */
  readonly precise?: Omit<TypeScriptTierTuning, 'memory'>;
  /**
   * TEST HOOK. Tuning of every tenant (plan 03-29: `resolveBoundMs: 0` builds without the eager compiler pass, which the
   * measurement script `precise-gate.ts --lazy` uses to look at the reads' own memory behavior). Production omits it.
   */
  readonly tuning?: HostOptions['tuning'];
  /** Tenants look for npm language modules in their own repository. The resident host sets it. Default false. */
  readonly npmRootsPerRepo?: boolean;
  /**
   * This composition serves clients of every origin until it is evicted: it reads the user's approvals for each request
   * that may use them, and reports the socket as its transport. The resident host sets it. Default false.
   */
  readonly resident?: boolean;
  /** What Node's API data is downloaded through. The entry points pass the process's `fetch`; absent, nothing is. */
  readonly fetch?: HostOptions['fetch'];
  /** TEST HOOK. See `HostOptions.diffDeadlineMs`. */
  readonly diffDeadlineMs?: number;
  /** TEST HOOK. See `HostOptions.diffBeforeWaitMs`. */
  readonly diffBeforeWaitMs?: number;
  /** This process stays, so it loads ahead and rechecks Node's data. Only the resident host sets it. Default false. */
  readonly background?: boolean;
}

export interface Composed {
  readonly host: Host;
  /** The user configuration this composition read. Set by `composeHost`. */
  readonly config?: UserConfig;
  readonly client: HostClient;
  /** The runner the Host uses, with the permissions this origin may use. Set by `composeHost`; a test reads it. */
  readonly runner?: CommandRunner;
  /** Close the Host (every tenant) and the pooled engine. Safe to call twice. */
  dispose(): Promise<void>;
}

/**
 * The Atlas user directory as configured: `GSD_ATLAS_USER_DIR` as it was given, else `<home>/.config/gsd-atlas`. The
 * host resolves it; `init` refuses a relative one, so that it never writes under the working directory.
 */
export function userDirOf(env: Readonly<Record<string, string | undefined>>, home: string): string {
  const fromEnv = env['GSD_ATLAS_USER_DIR'];
  return fromEnv !== undefined && fromEnv !== '' ? fromEnv : path.join(home, '.config', 'gsd-atlas');
}

/**
 * Repo root and npm root are the working directory; the user dir is that of {@link userDirOf};
 * the built-in dir is `<package root>/modules` when it exists.
 */
function defaultRoots(options: ComposeOptions, home: string): Roots {
  const builtin = path.join(PACKAGE_ROOT, 'modules');
  return {
    repoRoot: options.cwd,
    userDir: path.resolve(userDirOf(options.env, home)),
    builtinDir: existsSync(builtin) ? builtin : null,
    npmRoots: [options.cwd],
  };
}

export function composeHost(options: ComposeOptions): Composed {
  const home = options.home ?? os.homedir();
  const roots = defaultRoots(options, home);

  const loaded = loadUserConfig(roots.userDir, options.env);
  for (const warning of loaded.diagnostics) options.stderr.write(`gsd-atlas: warning ${warning.code}: ${warning.message}\n`);
  const { config } = loaded;
  const origin = options.origin ?? 'cli';
  const allowBuild = options.allowBuild === true;

  // The pooled engine with the approved defaults: its pool size, recycle interval and parse deadline are the
  // constants of 02-CONSTANTS.md, carried by the pool itself.
  const pooled = createPooledGrammarEngine();
  const engine = options.wrapEngine === undefined ? pooled : options.wrapEngine(pooled);
  // Plan 03-27 (D-21): ONE memory budget and worker pool for the whole Host, from the machine's RAM and the approved
  // constants. Every tenant's tier draws on it, so the compiler's memory is bounded machine-wide, not per repository.
  const memory = createTierMemory({ totalMemBytes: options.totalMemBytes ?? os.totalmem() });
  const wrap = options.wrapRunner ?? ((built: CommandRunner): CommandRunner => built);
  const runner = wrap(makeRunner({ env: options.env, permissions: config.permissions, origin, allowBuild }));
  /** What the resident host adds: approvals recorded after it started, and a runner that holds them. */
  const resident: Partial<HostOptions> = {
    transport: 'unix-socket',
    userPermissions: () => loadUserConfig(roots.userDir, options.env).config.permissions,
    userRunner: (user) => wrap(makeRunner({ env: options.env, permissions: user, origin: 'cli' })),
  };
  const host = createHost({
    // The resident host alone takes the outage log, so that what it takes reaches a session.
    ...(options.resident === true ? { ...resident, outageLog: residentHostPaths(options.env, home) } : {}),
    ...(options.hookPort === undefined ? {} : { hookPort: options.hookPort }),
    ...(options.hookRefusals === undefined ? {} : { hookRefusals: options.hookRefusals }),
    ...(options.hookPortOutsideRange === undefined ? {} : { hookPortOutsideRange: options.hookPortOutsideRange }),
    ...(options.hostStart === undefined ? {} : { hostStart: options.hostStart }),
    roots,
    engine,
    runner,
    governor: createGovernor({ clock: systemClock }),
    clock: systemClock,
    cwd: options.cwd,
    userDir: roots.userDir,
    config,
    ...(loaded.ignored ? { configIgnored: true } : {}),
    origin,
    allowBuild,
    version: readVersion(),
    cacheRoot: defaultCacheRoot(options.env, home),
    // SKL-03: where saved diagnostics reports live. Only this root knows the environment and the home directory.
    stateDir: defaultStateDir(options.env, home),
    eventSource: () => createParcelEventSource(),
    knownAdapters: KNOWN_ADAPTERS,
    precise: { ...options.precise, memory },
    ...(options.tierHook === undefined ? {} : { tierHook: options.tierHook }),
    ...(options.tuning === undefined ? {} : { tuning: options.tuning }),
    ...(options.npmRootsPerRepo === undefined ? {} : { npmRootsPerRepo: options.npmRootsPerRepo }),
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.diffDeadlineMs === undefined ? {} : { diffDeadlineMs: options.diffDeadlineMs }),
    ...(options.diffBeforeWaitMs === undefined ? {} : { diffBeforeWaitMs: options.diffBeforeWaitMs }),
    ...(options.background === undefined ? {} : { background: options.background }),
  });
  const client = createInProcessHostClient({ roots, engine, host });

  let disposing: Promise<void> | undefined;
  return {
    host,
    config,
    client,
    runner,
    dispose(): Promise<void> {
      disposing ??= (async () => {
        await host.close();
        await memory.pool.close();
        await engine.dispose();
      })();
      return disposing;
    },
  };
}

/** Where the files of this user's resident host are. Every client and the host must compute them the same way. */
export function residentHostPaths(env: Readonly<Record<string, string | undefined>>, home: string): HostPaths {
  return hostPaths({
    cacheRoot: defaultCacheRoot(env, home),
    majorVersion: Number(readVersion().split('.')[0]),
    platform: process.platform,
    // Fixed, not TMPDIR: it differs between a terminal and a sandboxed agent, and they must find the same socket.
    tmpDir: process.platform === 'win32' ? os.tmpdir() : '/tmp',
  });
}

/** The absolute path of the host entry file beside this one: `src/bin` in a checkout, `dist/bin` when published. */
export function resolveHostEntry(): string {
  const self = fileURLToPath(import.meta.url);
  return path.join(path.dirname(self), `gsd-atlas-host${path.extname(self)}`);
}

export interface SocketClientOptions {
  /** The working directory: the repository a request without `repo` or `cwd` is about. */
  readonly cwd: string;
  /** The user's environment: it says where the host is, and a host launched from here inherits it. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The home directory. Default: the operating system's. */
  readonly home?: string;
  /** Who the requests come from. */
  readonly origin: HostOrigin;
  /** `gsd-atlas-mcp --allow-build`. Default false. */
  readonly allowBuild?: boolean;
  /** TEST HOOK. Start a resident host. Default: the detached launcher. */
  readonly launch?: () => Promise<void>;
}

export type ComposedSocketClient = Pick<Composed, 'client' | 'dispose'>;

/** The client of the resident host. It composes no Host: it launches one through the Command Runner when none serves. */
export function composeSocketClient(options: SocketClientOptions): ComposedSocketClient {
  // The host runs in another directory, so a relative user directory is resolved against this one first.
  const userDir = options.env['GSD_ATLAS_USER_DIR'];
  const env =
    userDir === undefined || userDir === '' ? options.env : { ...options.env, GSD_ATLAS_USER_DIR: path.resolve(options.cwd, userDir) };
  const client = createSocketHostClient({
    paths: residentHostPaths(env, options.home ?? os.homedir()),
    origin: options.origin,
    allowBuild: options.allowBuild === true,
    build: readVersion(),
    cwd: options.cwd,
    launch:
      options.launch ??
      (async () => {
        const launcher = hostLauncherShape({ nodePath: process.execPath, entryPath: resolveHostEntry() });
        const result = await launchDetached(launcher, { env });
        if (!result.ok) {
          throw new Error(`the resident host was not started: ${result.diagnostics.map((each) => each.message).join('; ')}`);
        }
      }),
  });
  // Each request has its own connection, so there is nothing to close; the host stays for other clients.
  return { client, dispose: () => Promise.resolve() };
}

/**
 * The requests a `gsd-atlas` command answers in its own process. None writes a store, and each needs this terminal:
 * `allow` records into this command's user directory, `lang test` takes a path as it was typed, `lang list` reads this
 * command's module roots, and `index_state` is the question of `init`, which starts no program.
 */
const CLI_OWN_KINDS: ReadonlySet<string> = new Set(['allow', 'lang_list', 'lang_test', 'index_state']);

export interface CliClientOptions extends ComposeOptions {
  /** TEST HOOK. Start a resident host. Default: the detached launcher. */
  readonly launch?: () => Promise<void>;
}

/**
 * The client of the `gsd-atlas` command (D-04, Q6 = through-host): whatever opens a store goes to the resident host with
 * origin `cli`, so one process writes each store and `build` and `maintain` work while agent sessions are open. The
 * command composes a Host of its own only for `CLI_OWN_KINDS`, on Windows, where the host has no socket yet, and for
 * `health` when no host can be reached; that answer carries the `host_unreachable` warning.
 */
export function composeCliClient(options: CliClientOptions): ComposedSocketClient {
  const home = options.home ?? os.homedir();
  let own: Composed | undefined;
  /** The user configuration's warnings are written once, by whichever path reads it first. */
  let warned = false;
  const inThisProcess = (): Composed => {
    own ??= composeHost({ ...options, origin: 'cli', stderr: warned ? { write: () => true } : options.stderr });
    warned = true;
    return own;
  };
  const resident =
    process.platform === 'win32'
      ? undefined
      : composeSocketClient({
          cwd: options.cwd,
          env: options.env,
          home,
          origin: 'cli',
          ...(options.launch === undefined ? {} : { launch: options.launch }),
        });
  /** The host's own standard error is discarded, so the person is told about their configuration here. */
  const warnOnce = (): void => {
    if (warned) return;
    warned = true;
    const loaded = loadUserConfig(defaultRoots(options, home).userDir, options.env);
    for (const warning of loaded.diagnostics) options.stderr.write(`gsd-atlas: warning ${warning.code}: ${warning.message}\n`);
  };

  return {
    client: {
      async handle(request) {
        if (resident === undefined || CLI_OWN_KINDS.has(request.kind)) return inThisProcess().client.handle(request);
        warnOnce();
        const reply = await resident.client.handle(request);
        const failure = reply.diagnostics[0];
        if (request.kind !== 'atlas_status' || failure?.code !== 'host_unreachable') return reply;
        const answered = await inThisProcess().client.handle(request);
        return { ...answered, diagnostics: [...answered.diagnostics, diagnostic('host_unreachable', 'warning', failure.message)] };
      },
    },
    dispose: () => own?.dispose() ?? Promise.resolve(),
  };
}

/** What decides the runner a Host gets: the environment its children inherit, the user's list, and who started the Host. */
export interface RunnerOptions {
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The permission list the user's configuration holds. */
  readonly permissions?: UserPermissions | undefined;
  /** Who started the Host. Default `cli`. */
  readonly origin?: HostOrigin | undefined;
  /** `--allow-build`: an MCP server may use the user's list. Default false. */
  readonly allowBuild?: boolean | undefined;
  /** Which system's built-ins the runner gets. Defaults to `process.platform`; tests set it. */
  readonly platform?: NodeJS.Platform | undefined;
}

/**
 * The real runner of a composition (D-15, SEC-02). A person at a terminal (`cli`) gets the user's permission list. An
 * agent's server (`mcp`) is built WITHOUT it unless the person started it with `--allow-build`, so a command the user
 * approved for the CLI is denied by the runner itself when the request came through MCP; the first-party git rule is
 * unaffected. The list is read once per composition: a later approval is seen by the next composition, not this one.
 */
export function makeRunner(options: RunnerOptions): CommandRunner {
  const user = permissionsFor(options.origin ?? 'cli', options.allowBuild === true, options.permissions);
  return createRealRunner({
    env: options.env,
    // The non-git built-ins (plans 03-19, 03-23, 05-28 and 06-25): the compiler and linter workers, and on macOS the
    // process list, each accepted only as its exact shape.
    builtinShapes: [
      compilerWorkerShape({ execPath: process.execPath, workerPath: resolveWorkerPath() }),
      eslintWorkerShape({ execPath: process.execPath, workerPath: resolveLinterWorkerPath() }),
      ...((options.platform ?? process.platform) === 'darwin' ? [processListShape()] : []),
    ],
    ...(user === undefined ? {} : { user }),
  });
}

/** The built-in precise adapters this composition root knows (SEC-02): the Host builds a tier only for these. */
export const KNOWN_ADAPTERS: readonly string[] = ['typescript'];

/** The usage line of `gsd-atlas-mcp`. */
export const MCP_USAGE = [
  'Usage: gsd-atlas-mcp [--allow-build]',
  '  A stateless MCP server on standard input and output.',
  '  --allow-build   let this server run the commands you approved with "gsd-atlas allow". Without it, an approved command is',
  '                  never run for an MCP request. Start it yourself; an agent must not choose this flag.',
  '',
].join('\n');

/** What `gsd-atlas-mcp` makes of its arguments. */
export type McpFlags =
  | { readonly ok: true; readonly allowBuild: boolean; readonly help: boolean }
  | { readonly ok: false; readonly message: string; readonly exitCode: number };

/** The only flags are `--allow-build` and `--help`; anything else, a value or a stray word is refused with the usage line. */
export function parseMcpFlags(argv: readonly string[]): McpFlags {
  let allowBuild = false;
  for (const argument of argv) {
    if (argument === '--allow-build') allowBuild = true;
    else if (argument === '--help' || argument === '-h') return { ok: true, allowBuild: false, help: true };
    else return { ok: false, message: `gsd-atlas-mcp: unknown argument\n${MCP_USAGE}`, exitCode: 1 };
  }
  return { ok: true, allowBuild, help: false };
}
