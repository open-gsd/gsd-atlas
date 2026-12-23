#!/usr/bin/env node
/**
 * The resident host: one per user and major version (ADR 16, Proposed), launched detached by a client as
 * `gsd-atlas-host serve`. It takes the host lease, composes one Host and serves it on the socket. It ends on a drain
 * request, on SIGTERM or SIGINT, after the Host's idle eviction time with no request, or when its socket or lease file
 * is deleted; each way it finishes the requests in flight, closes every tenant and releases the lease.
 *
 * Beside the socket it serves the agent hook route on 127.0.0.1, on the port `hookPortOf` gives for the user's
 * configuration. A port another program holds is recorded for `status`; the socket serves all the same.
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
import { PROTOCOL_VERSION, systemClock } from '../facts/index.ts';
import { createClaudeCodeHookHandler } from '../hook-adapters/index.ts';
import type { HostClient } from '../host-client/index.ts';
import { appendOutage, connectOrElect, recordHostStart, serveHookRoute, serveHostSocket } from '../host-transport/index.ts';
import { HOST_DEFAULTS, hookPortOf } from '../host/index.ts';
import type { HookPortState } from '../host/index.ts';
import { composeHost, readVersion, residentHostPaths } from './compose.ts';
import { watchHostLifetime } from './host-lifetime.ts';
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
  /** Called once a host that ended itself (a drain request, idleness, a deleted file) has stopped. */
  readonly onStopped: () => void;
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

  const composed = composeHost({
    cwd: options.cwd,
    env: options.env,
    home: options.home,
    stderr: options.stderr,
    origin: 'mcp',
    allowBuild: false,
    npmRootsPerRepo: true,
    resident: true,
    hookPort: () => hookPortState,
    hostStart: started,
    ...(options.wrapRunner === undefined ? {} : { wrapRunner: options.wrapRunner }),
  });

  let stopping: Promise<void> | undefined;
  /** Finish the requests in flight, close the Host, then give up the lease. Safe to call again. */
  const stop = (): Promise<void> => {
    stopping ??= (async () => {
      lifetime?.stop();
      // A route that failed to start is `off` already; its failure was reported when it happened.
      const route = await hookRoute?.catch(() => undefined);
      if (route?.listening === true) await route.close();
      await server.close();
      await composed.dispose();
      // A long cache path puts the socket in its own directory. It is removed while the lease still keeps others out.
      if (path.dirname(paths.socket) !== paths.dir) {
        try {
          rmdirSync(path.dirname(paths.socket));
        } catch {
          // Not empty or already gone.
        }
      }
      await lease.release();
    })();
    return stopping;
  };
  const end = (): void => {
    void stop().finally(options.onStopped);
  };

  let lifetime: ReturnType<typeof watchHostLifetime> | undefined;
  let hookRoute: ReturnType<typeof serveHookRoute> | undefined;
  /** A request in flight keeps the host from counting as idle. */
  const tracked = <T>(work: () => Promise<T>): Promise<T> => (lifetime === undefined ? work() : lifetime.track(work));
  const server = await serveHostSocket({
    paths,
    build: version,
    protocol: PROTOCOL_VERSION,
    handle: (request, origin, allowBuild) =>
      tracked(() => composed.host.handle(request, { origin, allowBuild: origin === 'mcp' && allowBuild })),
    onDrain: end,
  });
  lifetime = watchHostLifetime({
    clock: systemClock,
    idleMs: HOST_DEFAULTS.idleEvictMs,
    checkMs: LIFETIME_CHECK_MS,
    files: [paths.lease, paths.socket],
    expire: end,
  });

  // Claude Code's `http` hooks reach the same Host on a loopback port, so no process starts per call (ADR 31 decision 8,
  // Proposed). Their requests carry origin `hook`, which never has a person's powers.
  const hooks: HostClient = {
    handle: (request) => composed.host.handle(request, { origin: 'hook', allowBuild: false }),
  };
  const handler = createClaudeCodeHookHandler(hooks);
  hookRoute = serveHookRoute({
    port: hookPortOf(composed.config ?? {}),
    hookTokenFile: paths.hookToken,
    handle: (surface, event, body) => tracked(() => handler.handle(surface, event, body)),
  });
  try {
    hookPortState = (await hookRoute).listening ? 'listening' : 'in_use';
  } catch (error) {
    // The socket serves every other surface; a port that can not be opened costs the hooks alone.
    options.stderr.write(`gsd-atlas-host: warning hook_route_failed: ${error instanceof Error ? error.message : String(error)}\n`);
  }
  return { role: 'serving', stop };
}

async function serve(): Promise<void> {
  const host = await serveResidentHost({
    env: process.env,
    home: os.homedir(),
    cwd: process.cwd(),
    stderr: process.stderr,
    onStopped: () => process.exit(0),
  });
  if (host.role === 'unreachable') {
    process.stderr.write(`gsd-atlas-host: error host_unreachable: ${host.reason}\n`);
    process.exitCode = 1;
  } else if (host.role === 'serving') {
    installShutdownHandlers({ process, dispose: host.stop, exit: (code) => process.exit(code) });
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
