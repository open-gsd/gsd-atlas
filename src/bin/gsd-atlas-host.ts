#!/usr/bin/env node
/**
 * The resident host: one per user and major version (ADR 16, Proposed), launched detached by a client as
 * `gsd-atlas-host serve`. It takes the host lease, composes one Host and serves it on the socket. It ends on a drain
 * request, on SIGTERM, SIGINT or SIGHUP, after the Host's idle eviction time with no request and no connected MCP
 * server, when its socket or lease file is deleted, or, once no request is in flight and no MCP server is connected,
 * when the user's `config.json` has changed; each way it finishes the requests in flight, records how it ended, closes every tenant and
 * releases the lease. A host that starts reads that record and reports a predecessor that died, or stopped after
 * answering a session, through the outage log.
 *
 * Beside the socket it serves the agent hook route on 127.0.0.1, on the port `hookPortToServe` gives for the user's
 * configuration. A port another program holds is recorded for `status`; the socket serves all the same. A saved port
 * outside `host.hookPortRange` is served still, and `status` says to run `init`.
 *
 * Its standard streams are ignored by the launcher. Each request carries its own origin in its headers, and the Host
 * decides its powers from that; `--allow-build` counts only from an `mcp` client. The Host is composed with the least
 * power any client has (origin `mcp`, no `--allow-build`). The approvals it reads are those of its own user directory,
 * and the rest of its environment is that of the client that launched it.
 */
import { rmdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

import type { CommandRunner } from '../command-runner/index.ts';
import type { GrammarEngine } from '../grammar-engine/index.ts';
import { PROTOCOL_VERSION, systemClock } from '../facts/index.ts';
import type { Envelope, Request } from '../facts/index.ts';
import { createClaudeCodeHookHandler } from '../hook-adapters/index.ts';
import type { HostClient } from '../host-client/index.ts';
import { appendOutage, connectOrElect, recordHostStart, repairTokens, serveHookRoute, serveHostSocket } from '../host-transport/index.ts';
import type { HostExitReason } from '../host-transport/index.ts';
import { CONFIG_FILE, HOST_DEFAULTS, TELL_KIND, hookPortOf, hookPortRangeOf, hookPortToServe, isHookPortAllowed, loadUserConfig } from '../host/index.ts';
import type { HookPortState, HookRefusals, RequestContext } from '../host/index.ts';
import { composeHost, readVersion, residentHostPaths, userDirOf } from './compose.ts';
import { createHostExit } from './host-exit.ts';
import { settingsDigests, watchHostLifetime } from './host-lifetime.ts';
import { installShutdownHandlers } from './shutdown.ts';

/** How often the host looks at its idle time and at its own files. */
const LIFETIME_CHECK_MS = 1_000;
/** A host that is draining keeps the lease until its requests finish; its successor asks this many times. */
const ELECT_TRIES = 1_200;

export interface ResidentHostOptions {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly home: string;
  /** The directory the Host was launched in. */
  readonly cwd: string;
  /** Where warnings go. */
  readonly stderr: { write(text: string): unknown };
  /** TEST HOOK. See `composeHost`. */
  readonly wrapRunner?: (built: CommandRunner) => CommandRunner;
  /** TEST HOOK. See `composeHost`. */
  readonly wrapEngine?: (built: GrammarEngine) => GrammarEngine;
  /** Called once a host that ended itself (a drain request, idleness, a deleted file) has stopped. */
  readonly onStopped: () => void;
  /** TEST HOOK. What says when the host is idle or unreachable. Default `watchHostLifetime`. */
  readonly watchLifetime?: typeof watchHostLifetime;
  /** What Node's API data is downloaded through. `serve` passes the process's `fetch`; absent, nothing is. */
  readonly fetch?: typeof fetch;
  /** TEST HOOK. See `composeHost`. */
  readonly diffDeadlineMs?: number;
  /** TEST HOOK. See `composeHost`. */
  readonly diffBeforeWaitMs?: number;
}

export type ResidentHost =
  /** This process serves the user. `stop` finishes the requests in flight and gives up the lease. Safe to call again. */
  | { readonly role: 'serving'; stop(): Promise<void> }
  /** Another host serves this user: there is nothing to do. */
  | { readonly role: 'joined' }
  | { readonly role: 'unreachable'; readonly reason: string };

export async function serveResidentHost(options: ResidentHostOptions): Promise<ResidentHost> {
  const paths = residentHostPaths(options.env, options.home);
  const version = readVersion();
  const connection = await connectOrElect(paths, { version, tries: ELECT_TRIES });
  if (connection.role === 'client') return { role: 'joined' };
  if (connection.role === 'unreachable') return { role: 'unreachable', reason: connection.reason };
  const { lease } = connection;
  // An agent's `http` hook fails open without a word while no host runs, so this host says what happened to the one
  // before it. Before the socket serves, so that the session start that launched this host finds the line.
  const started = recordHostStart(paths, { pid: process.pid, build: version, now: new Date(systemClock.now()).toISOString() });
  if (started.outage !== undefined) appendOutage(paths, { surface: 'host', ...started.outage });
  /** For `status`; the route is started once the socket serves. */
  let hookPortState: HookPortState = 'off';
  /** An agent host treats a refused hook call as nothing, so this count is the only trace of one. */
  let hookRefusals: HookRefusals = { token_rejected: 0, token_unreadable: 0, malformed: 0, last_at: null };
  const refused = (why: Exclude<keyof HookRefusals, 'last_at'>): void => {
    hookRefusals = { ...hookRefusals, [why]: hookRefusals[why] + 1, last_at: new Date(systemClock.now()).toISOString() };
  };

  // The one settings file, the user's own. Its state is taken before the Host reads it, so a change made while this host
  // starts counts too.
  const settings = [path.join(userDirOf(options.env, options.home), CONFIG_FILE)];
  const settingsRead = settingsDigests(settings);

  const composed = composeHost({
    cwd: options.cwd,
    env: options.env,
    home: options.home,
    stderr: options.stderr,
    origin: 'mcp',
    allowBuild: false,
    npmRootsPerRepo: true,
    resident: true,
    background: true,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.diffDeadlineMs === undefined ? {} : { diffDeadlineMs: options.diffDeadlineMs }),
    ...(options.diffBeforeWaitMs === undefined ? {} : { diffBeforeWaitMs: options.diffBeforeWaitMs }),
    hookPort: () => hookPortState,
    hookRefusals: () => hookRefusals,
    // The port is the one of this start. The range is read each time, so one set while this host runs is said at once.
    hookPortOutsideRange: () => {
      const now = loadUserConfig(userDirOf(options.env, options.home), options.env).config;
      return !isHookPortAllowed(hookPortOf(composed.config ?? {}), hookPortRangeOf(now));
    },
    hostStart: started,
    ...(options.wrapRunner === undefined ? {} : { wrapRunner: options.wrapRunner }),
    ...(options.wrapEngine === undefined ? {} : { wrapEngine: options.wrapEngine }),
  });

  /** How many `tell` requests were answered: a host that stops after one may leave a session behind. */
  let tells = 0;
  const answer = async (request: Request, context: RequestContext): Promise<Envelope> => {
    const reply = await composed.host.handle(request, context);
    if (request.kind === TELL_KIND && reply.ok) tells += 1;
    return reply;
  };

  let lifetime: ReturnType<typeof watchHostLifetime> | undefined;
  let hookRoute: ReturnType<typeof serveHookRoute> | undefined;
  /** Finish the requests in flight, record why, close the Host, then give up the lease. Safe to call again. */
  const exitHost = createHostExit({
    paths,
    pid: process.pid,
    clock: systemClock,
    quiesce: async () => {
      lifetime?.stop();
      // A route that failed to start is `off` already; its failure was reported when it happened.
      const route = await hookRoute?.catch(() => undefined);
      if (route?.listening === true) await route.close();
      await server.close();
    },
    tellsServed: () => tells,
    close: async () => {
      await composed.dispose();
      // A long cache path puts the socket in its own directory. It is removed while the lease still keeps others out.
      if (path.dirname(paths.socket) !== paths.dir) {
        try {
          rmdirSync(path.dirname(paths.socket));
        } catch {
          // Not empty or already gone.
        }
      }
    },
    lease,
  });
  const end = (reason: HostExitReason): void => {
    void exitHost(reason).finally(options.onStopped);
  };

  /** A request in flight keeps the host from counting as idle. */
  const tracked = <T>(work: () => Promise<T>): Promise<T> => (lifetime === undefined ? work() : lifetime.track(work));
  const server = await serveHostSocket({
    paths,
    build: version,
    protocol: PROTOCOL_VERSION,
    handle: (request, origin, allowBuild, delivered) =>
      tracked(() => answer(request, { origin, allowBuild: origin === 'mcp' && allowBuild, delivered })),
    // The drain removes the socket file itself. While requests finish, that must not be taken for a host that lost it.
    onDraining: () => lifetime?.stop(),
    onDrain: () => end('drain'),
    // A connected MCP server keeps the host, so that its session's `http` hooks go on being answered (D-21).
    onHold: () => lifetime?.hold() ?? (() => {}),
  });
  lifetime = (options.watchLifetime ?? watchHostLifetime)({
    clock: systemClock,
    idleMs: HOST_DEFAULTS.idleEvictMs,
    checkMs: LIFETIME_CHECK_MS,
    files: [paths.lease, paths.socket],
    settings,
    settingsRead,
    // The host reads its tokens for each request, so a file damaged while it runs would shut every client out for as
    // long as hooks or requests keep it from ending.
    tend: () => {
      try {
        repairTokens(paths);
      } catch {
        // It can not be written now. The next look tries again.
      }
    },
    // Deleted files and changed settings end it the way idleness does: nothing handed over, and no person asked it to drain.
    expire: () => end('idle'),
  });

  // Claude Code's `http` hooks reach the same Host on a loopback port, so no process starts per call (ADR 31 decision 8,
  // Proposed). Their requests carry origin `hook`, which never has a person's powers.
  const hooks: HostClient = {
    handle: (request) => answer(request, { origin: 'hook', allowBuild: false }),
  };
  const handler = createClaudeCodeHookHandler(hooks, { onMalformed: () => refused('malformed') });
  const port = hookPortToServe(composed.config ?? {});
  if (port !== undefined) {
    hookRoute = serveHookRoute({
      port,
      hookTokenFile: paths.hookToken,
      handle: (surface, event, body) => tracked(() => handler.handle(surface, event, body)),
      onRefused: refused,
      // A host that hung, then ran again: Claude Code had given the call up and let the edit go on. It has no process of
      // its own to record that, so this host does (GUIDE-12). A command hook that times out records its own.
      onUnanswered: () => appendOutage(paths, { surface: 'hook', reason: 'timeout' }),
    });
    try {
      hookPortState = (await hookRoute).listening ? 'listening' : 'in_use';
    } catch (error) {
      // The socket serves every other surface; a port that can not be opened costs the hooks alone.
      options.stderr.write(`gsd-atlas-host: warning hook_route_failed: ${error instanceof Error ? error.message : String(error)}\n`);
    }
  }
  // Both ways in are open. What the first call would wait for is loaded now, and Node's data is rechecked; a call that
  // comes meanwhile waits a bounded time for the load and never for a download.
  void composed.host.warm();
  // `stop` is what a signal does.
  return { role: 'serving', stop: () => exitHost('signal') };
}

async function serve(): Promise<void> {
  const host = await serveResidentHost({
    env: process.env,
    home: os.homedir(),
    cwd: process.cwd(),
    stderr: process.stderr,
    onStopped: () => process.exit(0),
    fetch: globalThis.fetch,
  });
  if (host.role === 'unreachable') {
    process.stderr.write(`gsd-atlas-host: error host_unreachable: ${host.reason}\n`);
    process.exitCode = 1;
  } else if (host.role === 'serving') {
    // SIGHUP too: a signal the host does not handle would end it with nothing recorded.
    installShutdownHandlers({ process, dispose: host.stop, exit: (code) => process.exit(code), signals: ['SIGINT', 'SIGTERM', 'SIGHUP'] });
  }
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  if (argv.length !== 1 || argv[0] !== 'serve') {
    process.stderr.write('Usage: gsd-atlas-host serve\n');
    process.exitCode = 1;
  } else {
    try {
      await serve();
    } catch (error) {
      process.stderr.write(`gsd-atlas-host: error internal_error: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exit(2);
    }
  }
}
