#!/usr/bin/env node
/**
 * The resident host: one per user and major version (ADR 16, Proposed), launched detached by a client as
 * `gsd-atlas-host serve`. It takes the host lease, composes one Host and serves it on the socket. It ends on a drain
 * request, on SIGTERM or SIGINT, after the Host's idle eviction time with no request, or when its socket or lease file
 * is deleted; each way it finishes the requests in flight, closes every tenant and releases the lease.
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

import { PROTOCOL_VERSION, systemClock } from '../facts/index.ts';
import { connectOrElect, serveHostSocket } from '../host-transport/index.ts';
import { HOST_DEFAULTS } from '../host/index.ts';
import { composeHost, readVersion, residentHostPaths } from './compose.ts';
import { watchHostLifetime } from './host-lifetime.ts';
import { installShutdownHandlers } from './shutdown.ts';

/** How often the host looks at its idle time and at its own files. */
const LIFETIME_CHECK_MS = 1_000;
/** A host that is draining keeps the lease until its requests finish; its successor asks this many times. */
const ELECT_TRIES = 1_200;

async function serve(): Promise<void> {
  const paths = residentHostPaths(process.env, os.homedir());
  const version = readVersion();
  const connection = await connectOrElect(paths, { version, tries: ELECT_TRIES });
  // Another host serves this user: this one has nothing to do.
  if (connection.role === 'client') return;
  if (connection.role === 'unreachable') {
    process.stderr.write(`gsd-atlas-host: error host_unreachable: ${connection.reason}\n`);
    process.exitCode = 1;
    return;
  }
  const { lease } = connection;

  const composed = composeHost({
    cwd: process.cwd(),
    env: process.env,
    stderr: process.stderr,
    origin: 'mcp',
    allowBuild: false,
    npmRootsPerRepo: true,
    resident: true,
  });

  let stopping: Promise<void> | undefined;
  /** Finish the requests in flight, close the Host, then give up the lease. Safe to call again. */
  const stop = (): Promise<void> => {
    stopping ??= (async () => {
      lifetime?.stop();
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
    void stop().finally(() => process.exit(0));
  };

  let lifetime: ReturnType<typeof watchHostLifetime> | undefined;
  const server = await serveHostSocket({
    paths,
    build: version,
    protocol: PROTOCOL_VERSION,
    handle: (request, origin, allowBuild) => {
      const answer = () => composed.host.handle(request, { origin, allowBuild: origin === 'mcp' && allowBuild });
      return lifetime === undefined ? answer() : lifetime.track(answer);
    },
    onDrain: end,
  });
  lifetime = watchHostLifetime({
    clock: systemClock,
    idleMs: HOST_DEFAULTS.idleEvictMs,
    checkMs: LIFETIME_CHECK_MS,
    files: [paths.lease, paths.socket],
    expire: end,
  });
  installShutdownHandlers({ process, dispose: stop, exit: (code) => process.exit(code) });
}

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
