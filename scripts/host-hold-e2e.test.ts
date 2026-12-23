/**
 * A connected `gsd-atlas-mcp` keeps the resident host (FOUND-02, FOUND-04, D-21): idleness does not end a host an MCP
 * server is connected to, and the host stops after its idle time once that server has gone, however it ended.
 *
 * The host is composed in this test process, so that its idle time of 30 minutes can be passed on a clock the test
 * moves; the MCP server is the real bin. Each case waits until the hold it is about has begun or ended before it moves
 * the clock. Every case has its own HOME, XDG and user directories and a free hook port, and ends its MCP server and
 * its host in cleanup, on failure too.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';

import { residentHostPaths } from '../src/bin/compose.ts';
import { serveResidentHost } from '../src/bin/gsd-atlas-host.ts';
import { watchHostLifetime } from '../src/bin/host-lifetime.ts';
import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { readHostRecord, readToken, sayHello } from '../src/host-transport/index.ts';
import type { HostPaths } from '../src/host-transport/index.ts';
import { HOST_DEFAULTS } from '../src/host/index.ts';
import { FakeClock, createTempGitRepo, makeTempDir } from '../src/test-kit/index.ts';
import { pollUntil, within } from './test-helpers/child-lines.ts';
import { startMcp } from './test-helpers/mcp-client.ts';
import type { McpClient } from './test-helpers/mcp-client.ts';
import { stderrOf } from './test-helpers/mcp-process.ts';
import { stopResidentHost } from './test-helpers/resident-host.ts';
import { socketRequest } from './test-helpers/socket-request.ts';

const EDIT = path.resolve(import.meta.dirname, '..', 'src', 'hook-adapters', '__fixtures__', 'claude-code', 'pre-tool-use-edit.json');

/** Test-only ceiling on how long a process may take to end on a busy machine. */
const CEILING_MS = 60_000;
/** Below the 30 seconds after which an MCP server asks again: a hold seen within it is from the first request. */
const HOLD_CEILING_MS = 20_000;
const IDLE_MS = HOST_DEFAULTS.idleEvictMs;
/** Enough past the idle time for the host's next look, which it takes every second. */
const ONE_CHECK_MS = 1_000;

/** A port nobody listens on just now. */
async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

interface World {
  readonly repo: string;
  readonly paths: HostPaths;
  /** The clock of the host's lifetime, and of nothing else. */
  readonly clock: FakeClock;
  /** Resolves once the host has stopped by itself. */
  readonly stopped: Promise<void>;
  /** A real `gsd-atlas-mcp` in the repository. */
  start(): McpClient;
  /** Wait until `count` holds have begun. */
  holdsBegun(count: number): Promise<void>;
  /** Wait until `count` holds have ended. */
  holdsEnded(count: number): Promise<void>;
  /** An edit, posted to the hook port as Claude Code's `http` hook posts it. Resolves to the status. */
  postEdit(): Promise<number>;
}

/** A repository and a resident host that already serves it. */
async function makeWorld(t: TestContext): Promise<World> {
  const repo = await createTempGitRepo({
    runner: createRealRunner({ decide: allowAll }),
    world: { committed: { 'src/greet.ts': "export const greeting = 'hi';\n" } },
  });
  const tmp = makeTempDir();
  const home = repo.envOverlay['HOME'] as string;
  const userDir = path.join(tmp.path, 'user');
  fs.mkdirSync(userDir);
  const port = await freePort();
  fs.writeFileSync(path.join(userDir, 'config.json'), JSON.stringify({ host: { hookPort: port } }));
  const own: Record<string, string> = {
    ...repo.envOverlay,
    XDG_DATA_HOME: path.join(tmp.path, 'd'),
    XDG_STATE_HOME: path.join(tmp.path, 's'),
    XDG_RUNTIME_DIR: path.join(tmp.path, 'r'),
    GSD_ATLAS_USER_DIR: userDir,
  };
  const env = { ...process.env, ...own, GSD_ATLAS_STATE_DIR: undefined, GSD_ATLAS_STORE_DIR: undefined };

  const clock = new FakeClock();
  let begun = 0;
  let released = 0;
  let onStopped = (): void => {};
  const stopped = new Promise<void>((resolve) => (onStopped = resolve));
  const warnings: string[] = [];
  const host = await serveResidentHost({
    env,
    home,
    cwd: repo.dir,
    stderr: { write: (text) => warnings.push(text) },
    onStopped: () => onStopped(),
    // The real lifetime on the test's clock, with its holds counted.
    watchLifetime: (options) => {
      const lifetime = watchHostLifetime({ ...options, clock });
      return {
        track: (work) => lifetime.track(work),
        stop: () => lifetime.stop(),
        hold: () => {
          const release = lifetime.hold();
          begun += 1;
          return () => {
            release();
            released += 1;
          };
        },
      };
    },
  });
  assert.ok(host.role === 'serving', `the host serves: ${host.role}`);

  const started: McpClient[] = [];
  t.after(async () => {
    for (const server of started) {
      server.kill();
      await server.exit();
    }
    await host.stop();
    // None should have been launched; one that was is stopped before its files go.
    await stopResidentHost(own);
    tmp.cleanup();
    repo.cleanup();
  });
  assert.deepEqual(warnings, []);

  const paths = residentHostPaths(env, home);
  const reached = (label: string, check: () => boolean): Promise<void> =>
    pollUntil(HOLD_CEILING_MS, label, check).catch((error: Error) => assert.fail(error.message));

  return {
    repo: repo.dir,
    paths,
    clock,
    stopped,
    start() {
      const server = startMcp({ cwd: repo.dir, env: own });
      started.push(server);
      return server;
    },
    holdsBegun: (count) => reached('the MCP server to hold the host', () => begun >= count),
    holdsEnded: (count) => reached('the host to see the hold end', () => released >= count),
    async postEdit() {
      const reply = await fetch(`http://127.0.0.1:${String(port)}/hooks/claude-code/pre-tool-use`, {
        method: 'POST',
        headers: { authorization: `Bearer ${readToken(paths.hookToken) ?? ''}`, 'content-type': 'application/json' },
        body: fs.readFileSync(EDIT, 'utf8').replaceAll('/work/demo', repo.dir),
      });
      await reply.text();
      return reply.status;
    },
  };
}

/** One tool call, answered by the host. The repository has no index, which the answer says. */
async function callStatus(mcp: McpClient, world: World): Promise<void> {
  const call = await mcp.callTool('atlas_status', { repo: world.repo });
  assert.deepEqual(
    call.envelope.diagnostics.map((each) => each.code),
    ['not_indexed'],
  );
}

/** The host answers on its socket and on its hook port. */
async function assertServing(world: World, after: string): Promise<void> {
  assert.equal((await sayHello(world.paths))?.pid, process.pid, `the host answers after ${after}`);
  assert.equal(await world.postEdit(), 200, `an edit hook is answered after ${after}`);
}

/** With nobody connected, the host stops one idle time later, as idle. */
async function assertStopsWhenIdle(world: World): Promise<void> {
  await world.clock.advance(IDLE_MS + ONE_CHECK_MS);
  await within(CEILING_MS, 'the idle host to stop', world.stopped);
  assert.equal(readHostRecord(world.paths)?.exit?.reason, 'idle');
}

describe('an MCP server and the resident host it is connected to', { skip: process.platform === 'win32' }, () => {
  it('a connected MCP server keeps an idle host, and the host stops after it has gone', async (t) => {
    const world = await makeWorld(t);
    const mcp = world.start();
    await mcp.handshake();
    await callStatus(mcp, world);

    await world.holdsBegun(1);
    await world.clock.advance(3 * IDLE_MS);
    await assertServing(world, 'three idle times');

    const exit = await mcp.shutdown();
    assert.equal(exit.exitCode, 0, stderrOf(exit));
    await world.holdsEnded(1);
    await assertStopsWhenIdle(world);
  });

  it('a killed MCP server does not keep the host', async (t) => {
    const world = await makeWorld(t);
    const mcp = world.start();
    await mcp.handshake();
    await callStatus(mcp, world);

    await world.holdsBegun(1);
    await world.clock.advance(3 * IDLE_MS);
    await assertServing(world, 'three idle times');

    mcp.kill();
    assert.equal((await mcp.exit()).signal, 'SIGKILL');
    await world.holdsEnded(1);
    await assertStopsWhenIdle(world);
  });

  it('an MCP server that never calls a tool holds a host that already serves', async (t) => {
    const world = await makeWorld(t);
    const mcp = world.start();
    await mcp.handshake();

    await world.holdsBegun(1);
    await world.clock.advance(3 * IDLE_MS);
    await assertServing(world, 'three idle times');
  });

  it('a drain ends a host that an MCP server holds', async (t) => {
    const world = await makeWorld(t);
    const mcp = world.start();
    await mcp.handshake();
    await world.holdsBegun(1);

    const reply = await socketRequest(world.paths.socket, { method: 'POST', path: '/v1/drain', token: readToken(world.paths.clientToken), body: '' });
    assert.equal(reply.status, 200);
    await within(CEILING_MS, 'the drained host to stop', world.stopped);
    assert.equal(readHostRecord(world.paths)?.exit?.reason, 'drain');
    await world.holdsEnded(1);

    // The server that had held the host still ends with its input: a hold keeps no process alive.
    const exit = await mcp.shutdown();
    assert.equal(exit.exitCode, 0, stderrOf(exit));
  });
});
