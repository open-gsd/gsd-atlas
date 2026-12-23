/**
 * Test support: end the resident host a test's `gsd-atlas-mcp` processes launched, before the test's directories are
 * removed. The host is found by the same environment the shim was given, so call this with the fixture's own.
 * Lives outside `src` so it is neither built nor run as a test.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { residentHostPaths } from '../../src/bin/compose.ts';
import { electHost, readToken, sayHello } from '../../src/host-transport/index.ts';
import { pollUntil } from './child-lines.ts';
import { socketRequest } from './socket-request.ts';

/** Test-only ceiling on how long a host may take to end on a busy machine. */
const CEILING_MS = 60_000;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function pathsOf(env: Readonly<Record<string, string>>): ReturnType<typeof residentHostPaths> {
  const home = env['HOME'];
  assert.ok(home !== undefined, 'a test stops only the host of its own temporary HOME');
  return residentHostPaths({ ...process.env, ...env }, home);
}

/**
 * Signal the host that serves this environment and wait for it to exit: what ending "the process that holds the store"
 * means once a shim's requests are served by the resident host. Fails when no host is serving.
 */
export async function signalResidentHost(env: Readonly<Record<string, string>>, signal: NodeJS.Signals): Promise<void> {
  const hello = await sayHello(pathsOf(env));
  assert.ok(hello !== undefined, 'a resident host is serving');
  process.kill(hello.pid, signal);
  await pollUntil(CEILING_MS, `the host ${String(hello.pid)} to exit after ${signal}`, () => !alive(hello.pid));
}

/** Drain the host of this environment and wait until no process holds its lease. Does nothing when none was started. */
export async function stopResidentHost(env: Readonly<Record<string, string>>): Promise<void> {
  const paths = pathsOf(env);
  if (!fs.existsSync(paths.dir)) return;
  await pollUntil(CEILING_MS, 'the resident host to stop', async () => {
    const hello = await sayHello(paths);
    if (hello !== undefined) {
      await socketRequest(paths.socket, { method: 'POST', path: '/v1/drain', token: readToken(paths.clientToken) });
      await pollUntil(CEILING_MS, `the host ${String(hello.pid)} to exit`, () => !alive(hello.pid));
    }
    // A host that does not answer yet, or no longer, still holds the lease.
    const election = await electHost(paths, { version: 'test' });
    if (election.role !== 'host') return false;
    await election.lease.release();
    return true;
  });
  if (path.dirname(paths.socket) !== paths.dir) fs.rmSync(path.dirname(paths.socket), { recursive: true, force: true });
}
