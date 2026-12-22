/**
 * One host per user and major version (ADR 16 decision 1, Proposed). The host is whoever holds the exclusive lock on
 * `host-lease.db`: the Fact Store's lease, which the operating system drops when the holder dies, SIGKILL included.
 * There is therefore no stale-host detection and no pid file.
 */
import http from 'node:http';
import path from 'node:path';
import { systemClock } from '../facts/index.ts';
import type { Clock } from '../facts/index.ts';
import { createLease } from '../fact-store/index.ts';
import type { Lease } from '../fact-store/index.ts';
import { HELLO_TIMEOUT_MS } from './defaults.ts';
import type { HostPaths } from './paths.ts';
import { ensurePrivateDir, isOwnDirectory, readToken } from './tokens.ts';

/** What a serving host says about itself. */
export interface Hello {
  readonly protocol: number;
  readonly build: string;
  readonly pid: number;
}

export interface ElectDeps {
  /** The build version of this process, kept in the lease's diagnostics. */
  readonly version: string;
  readonly clock?: Clock;
  /** Jitter source in [0, 1). Default `Math.random`. */
  readonly random?: () => number;
}

export type Election = { readonly role: 'host'; readonly lease: Lease } | { readonly role: 'client' };

export type Connection =
  | { readonly role: 'host'; readonly lease: Lease }
  | { readonly role: 'client'; readonly hello?: Hello };

/** Try to take the host lease. A `host` keeps the lease for its whole life and serves the socket. */
export async function electHost(paths: HostPaths, deps: ElectDeps): Promise<Election> {
  ensurePrivateDir(paths.dir);
  const lease = createLease({
    dir: paths.dir,
    dbName: path.basename(paths.lease),
    clock: deps.clock ?? systemClock,
    version: deps.version,
    ...(deps.random === undefined ? {} : { random: deps.random }),
  });
  return (await lease.tryAcquire()) ? { role: 'host', lease } : { role: 'client' };
}

function parseHello(text: string): Hello | undefined {
  try {
    const value = JSON.parse(text) as Partial<Hello> | null;
    if (typeof value?.protocol === 'number' && typeof value.build === 'string' && typeof value.pid === 'number') {
      return { protocol: value.protocol, build: value.build, pid: value.pid };
    }
  } catch {
    // not a hello
  }
  return undefined;
}

/**
 * Ask the host on the socket who it is. Undefined when nothing answers there. The token is sent only to a socket in a
 * directory this user owns, so a socket another user planted never receives it.
 */
export function sayHello(paths: HostPaths, timeoutMs: number = HELLO_TIMEOUT_MS): Promise<Hello | undefined> {
  const token = readToken(paths.clientToken);
  if (token === undefined || !isOwnDirectory(path.dirname(paths.socket))) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const request = http.request(
      {
        socketPath: paths.socket,
        method: 'GET',
        path: '/v1/hello',
        headers: { authorization: `Bearer ${token}` },
        agent: false,
        signal: AbortSignal.timeout(timeoutMs),
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('error', () => resolve(undefined));
        response.on('end', () => {
          resolve(response.statusCode === 200 ? parseHello(Buffer.concat(chunks).toString('utf8')) : undefined);
        });
      },
    );
    request.on('error', () => resolve(undefined));
    request.end();
  });
}

/** Join the host that serves, or become it. */
export async function connectOrElect(paths: HostPaths, deps: ElectDeps): Promise<Connection> {
  const hello = await sayHello(paths);
  if (hello !== undefined) return { role: 'client', hello };
  return electHost(paths, deps);
}
