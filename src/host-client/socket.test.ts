/**
 * The socket client against a host that is gone, draining, refusing or of another build (plan 04-07 Task 2).
 *
 * Written for the Open GSD team's ruling `Q11 = drain` on research Open Question 11: a client that meets a host of
 * another build asks it to drain and exit, then re-elects. Under `refuse` these version cases would change.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';

import { PROTOCOL_VERSION } from '../facts/index.ts';
import type { Envelope, Request } from '../facts/index.ts';
import { connectOrElect, ensureTokens, hostPaths, serveHostSocket } from '../host-transport/index.ts';
import type { HostPaths, HostSocketServer } from '../host-transport/index.ts';
import { makeTempDir } from '../test-kit/index.ts';
import { createSocketHostClient } from './socket.ts';
import type { SocketHostClientOptions } from './socket.ts';

const BUILD = '0.2.0';
const SKIP = process.platform === 'win32' ? 'the host has no socket on Windows yet' : false;
const REQUEST: Request = { protocol: PROTOCOL_VERSION, kind: 'code_find', args: { name: 'load' } };

interface World {
  readonly paths: HostPaths;
  /** Every request a host served. */
  readonly served: Request[];
  /** Times the client asked a host to drain. */
  readonly drains: number;
  readonly connects: number;
  readonly launches: number;
  /** Serve the socket with a host of this build. */
  serve(build: string): Promise<HostSocketServer>;
  /** Serve the socket with a hand-made HTTP server, for replies the real host does not give. */
  serveRaw(listener: http.RequestListener): Promise<void>;
  /** A socket file with no listener: connecting to it is refused. */
  leaveStaleSocket(): Promise<void>;
  client(options?: Partial<SocketHostClientOptions>): ReturnType<typeof createSocketHostClient>;
}

const answer = (build: string): Envelope => ({ schema: 'test.host/1', ok: true, data: { build }, diagnostics: [] }) as unknown as Envelope;
const listen = (server: net.Server, socket: string): Promise<void> => new Promise((resolve) => server.listen(socket, resolve));
const closed = (server: net.Server): Promise<void> => new Promise((resolve) => server.close(() => resolve()));

function makeWorld(t: TestContext, launched: string = BUILD): World {
  const tmp = makeTempDir();
  const paths = hostPaths({ cacheRoot: tmp.path, majorVersion: 0, platform: process.platform, tmpDir: '/tmp' });
  ensureTokens(paths);
  fs.mkdirSync(path.dirname(paths.socket), { recursive: true, mode: 0o700 });

  const served: Request[] = [];
  const stops: Array<() => Promise<void>> = [];
  const counts = { drains: 0, connects: 0, launches: 0 };
  let drained: Promise<void> = Promise.resolve();

  const serve = async (build: string): Promise<HostSocketServer> => {
    const server: HostSocketServer = await serveHostSocket({
      paths,
      build,
      protocol: PROTOCOL_VERSION,
      async handle(request) {
        served.push(request);
        return answer(build);
      },
      onDrain() {
        counts.drains += 1;
        drained = server.close();
      },
    });
    stops.push(() => server.close());
    return server;
  };

  t.after(async () => {
    for (const stop of stops) await stop();
    if (path.dirname(paths.socket) !== paths.dir) fs.rmSync(path.dirname(paths.socket), { recursive: true, force: true });
    tmp.cleanup();
  });

  return {
    paths,
    served,
    get drains() {
      return counts.drains;
    },
    get connects() {
      return counts.connects;
    },
    get launches() {
      return counts.launches;
    },
    serve,
    async serveRaw(listener) {
      const server = http.createServer(listener);
      await listen(server, paths.socket);
      stops.push(() => closed(server));
    },
    async leaveStaleSocket() {
      const server = net.createServer();
      await listen(server, paths.socket);
      // Closing removes the path it listened on, so the file is moved aside and put back.
      fs.renameSync(paths.socket, `${paths.socket}.aside`);
      await closed(server);
      fs.renameSync(`${paths.socket}.aside`, paths.socket);
    },
    client(options = {}) {
      return createSocketHostClient({
        paths,
        origin: 'mcp',
        build: BUILD,
        cwd: tmp.path,
        connect(where, deps) {
          counts.connects += 1;
          return connectOrElect(where, deps);
        },
        async launch() {
          counts.launches += 1;
          await drained;
          await serve(launched);
        },
        ...options,
      });
    },
  };
}

const buildOf = (envelope: Envelope): unknown => (envelope.data as { build?: unknown } | null | undefined)?.build;
const codes = (envelope: Envelope): string[] => envelope.diagnostics.map((each) => each.code);

/** Answer the hello as a host of the client's build, and every other request with `reply`. */
const raw =
  (reply: (request: http.IncomingMessage) => { status: number; body: unknown }): http.RequestListener =>
  (request, response) => {
    request.resume();
    request.on('end', () => {
      const { status, body } = request.url === '/v1/hello' ? { status: 200, body: { protocol: PROTOCOL_VERSION, build: BUILD, pid: process.pid } } : reply(request);
      response.writeHead(status, { 'content-type': 'application/json', connection: 'close' });
      response.end(JSON.stringify(body));
    });
  };

describe('the socket client when the host is gone or refuses', { skip: SKIP }, () => {
  it('one reconnect and one re-send', async (t) => {
    const world = makeWorld(t);
    await world.leaveStaleSocket();

    const envelope = await world.client().handle(REQUEST);

    assert.equal(envelope.ok, true, JSON.stringify(envelope.diagnostics));
    assert.equal(world.connects, 1, 'one election');
    assert.equal(world.launches, 1, 'one launch');
    assert.equal(world.served.length, 1, 'one re-send reached the new host');
  });

  it('a second failure is an envelope with host_unreachable, not a throw', async (t) => {
    const world = makeWorld(t);
    await world.leaveStaleSocket();
    let elections = 0;
    const client = world.client({
      // Another process says it serves, and nothing listens.
      connect: async () => {
        elections += 1;
        return { role: 'client', hello: { protocol: PROTOCOL_VERSION, build: BUILD, pid: process.pid } };
      },
    });

    const envelope = await client.handle(REQUEST);

    assert.equal(envelope.ok, false);
    assert.deepEqual(codes(envelope), ['host_unreachable']);
    assert.equal(elections, 1);
    assert.equal(world.launches, 0);
  });

  it('a launch that is refused is an envelope with host_unreachable and its reason', async (t) => {
    const world = makeWorld(t);
    const client = world.client({
      launch: async () => {
        throw new Error('launching is denied here');
      },
    });

    const envelope = await client.handle(REQUEST);

    assert.deepEqual(codes(envelope), ['host_unreachable']);
    assert.match(envelope.diagnostics[0]?.message ?? '', /launching is denied here/);
  });

  it('an HTTP error reply is returned as it is and not retried', async (t) => {
    const world = makeWorld(t);
    let posts = 0;
    await world.serveRaw(
      raw(() => {
        posts += 1;
        return { status: 400, body: { error: { code: 'invalid_request', message: 'the body is not a Request' } } };
      }),
    );

    const envelope = await world.client().handle(REQUEST);

    assert.deepEqual(codes(envelope), ['invalid_request']);
    assert.equal(posts, 1);
    assert.equal(world.connects, 0);
  });

  it('a draining reply was not served, so the request is sent once more', async (t) => {
    const world = makeWorld(t);
    let posts = 0;
    await world.serveRaw(
      raw(() => {
        posts += 1;
        return posts === 1 ? { status: 503, body: { error: { code: 'draining', message: 'the host is stopping' } } } : { status: 200, body: answer('next') };
      }),
    );

    const envelope = await world.client().handle(REQUEST);

    assert.equal(buildOf(envelope), 'next');
    assert.equal(posts, 2);
    assert.equal(world.connects, 1);
  });

  it('requests that fail together share one restart', async (t) => {
    const world = makeWorld(t);
    const client = world.client();

    const envelopes = await Promise.all([client.handle(REQUEST), client.handle(REQUEST), client.handle(REQUEST)]);

    assert.deepEqual(envelopes.map((each) => each.ok), [true, true, true]);
    assert.equal(world.connects, 1);
    assert.equal(world.launches, 1);
  });
});

describe('the socket client and a host of another build (Q11 = drain)', { skip: SKIP }, () => {
  it('version skew drains the old host', async (t) => {
    const world = makeWorld(t);
    await world.serve('0.1.0');

    const envelope = await world.client().handle(REQUEST);

    assert.equal(buildOf(envelope), BUILD, 'the request is answered by a host of this build');
    assert.equal(world.drains, 1, 'one drain');
    assert.equal(world.connects, 1, 'then one election');
    assert.equal(world.launches, 1);
    assert.equal(world.served.length, 1, 'the old host served nothing');
  });

  it('a build the client cannot launch is not drained a second time', async (t) => {
    // The package was upgraded under a running client: what it launches is the new build.
    const world = makeWorld(t, '0.3.0');
    await world.serve('0.3.0');
    const client = world.client();

    const first = await client.handle(REQUEST);
    const second = await client.handle(REQUEST);

    assert.deepEqual([buildOf(first), buildOf(second)], ['0.3.0', '0.3.0']);
    assert.equal(world.drains, 1);
    assert.equal(world.launches, 1);
  });
});

describe('the directory a request is about', { skip: SKIP }, () => {
  it('a request without repo or cwd is sent with the cwd of the client', async (t) => {
    const world = makeWorld(t);
    await world.serve(BUILD);
    const client = world.client({ cwd: '/work/project' });

    await client.handle(REQUEST);
    await client.handle({ protocol: PROTOCOL_VERSION, kind: 'atlas_status' });
    await client.handle({ protocol: PROTOCOL_VERSION, kind: 'code_find', args: { name: 'load', repo: '/other' } });
    await client.handle({ protocol: PROTOCOL_VERSION, kind: 'lang_list', args: {} });

    assert.deepEqual(
      world.served.map((request) => request.args),
      [
        { name: 'load', cwd: '/work/project' },
        { cwd: '/work/project' },
        { name: 'load', repo: '/other' },
        { cwd: '/work/project', roots: { repoRoot: '/work/project', npmRoots: ['/work/project'] } },
      ],
    );
  });
});
