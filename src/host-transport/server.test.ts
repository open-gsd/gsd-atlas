/**
 * The resident host transport end to end in one process (FOUND-02): elect a host, serve on its Unix socket, and
 * answer one authorised Request through an injected handler.
 */
import assert from 'node:assert/strict';
import diagnostics from 'node:diagnostics_channel';
import http from 'node:http';
import net from 'node:net';
import { describe, it } from 'node:test';
import { pollUntil, within } from '../../scripts/test-helpers/child-lines.ts';
import { socketRequest } from '../../scripts/test-helpers/socket-request.ts';
import { PROTOCOL_VERSION, okEnvelope } from '../facts/index.ts';
import type { Request } from '../facts/index.ts';
import { makeTempDir } from '../test-kit/index.ts';
import { connectOrElect, electHost, hostPaths, readToken, serveHostSocket } from './index.ts';
import type { HostPaths, HostSocketServer, ServeHostSocketOptions, TransportOrigin } from './index.ts';

const BUILD = '9.9.9-test';

interface Seen {
  readonly request: Request;
  readonly origin: TransportOrigin;
}

/** A temp cache root with its host paths; `run` may elect and serve, and everything is closed afterwards. */
async function withHost(
  run: (paths: HostPaths, onCleanup: (close: () => Promise<void>) => void) => Promise<void>,
): Promise<void> {
  const tmp = makeTempDir();
  const paths = hostPaths({ cacheRoot: tmp.path, majorVersion: 1, platform: process.platform, tmpDir: tmp.path });
  const closers: Array<() => Promise<void>> = [];
  try {
    await run(paths, (close) => closers.push(close));
  } finally {
    for (const close of closers.reverse()) await close();
    tmp.cleanup();
  }
}

async function startHost(paths: HostPaths, onCleanup: (close: () => Promise<void>) => void, seen: Seen[] = []) {
  const election = await electHost(paths, { version: BUILD });
  assert.equal(election.role, 'host');
  if (election.role !== 'host') throw new Error('unreachable');
  onCleanup(() => election.lease.release());
  const server = await serveHostSocket({
    paths,
    build: BUILD,
    protocol: PROTOCOL_VERSION,
    onDrain: () => {},
    handle: async (request, origin) => {
      seen.push({ request, origin });
      return okEnvelope('test/pong@1', { pong: true });
    },
  });
  onCleanup(() => server.close());
  return { lease: election.lease, server };
}

describe('resident host transport', { skip: process.platform === 'win32' }, () => {
  it('one Request answered over the socket', async () => {
    await withHost(async (paths, onCleanup) => {
      const seen: Seen[] = [];
      await startHost(paths, onCleanup, seen);

      const reply = await socketRequest(paths.socket, {
        method: 'POST',
        path: '/v1/handle',
        token: readToken(paths.clientToken),
        headers: { 'content-type': 'application/json', 'x-atlas-origin': 'cli' },
        body: JSON.stringify({ protocol: PROTOCOL_VERSION, kind: 'ping' }),
      });

      assert.equal(reply.status, 200);
      assert.deepStrictEqual(reply.body, { schema: 'test/pong@1', ok: true, data: { pong: true }, diagnostics: [] });
      assert.deepStrictEqual(seen, [{ request: { protocol: PROTOCOL_VERSION, kind: 'ping' }, origin: 'cli' }]);
    });
  });

  it('says that it is still working while a request runs, also once it is draining, and then answers it', async () => {
    await withHost(async (paths, onCleanup) => {
      let finish = (): void => {};
      const work = new Promise<void>((resolve) => {
        finish = resolve;
      });
      // A host that says nothing must fail this test, not hang it.
      const limit = setTimeout(finish, 10_000);
      const server = await serveHostSocket({
        paths,
        build: BUILD,
        protocol: PROTOCOL_VERSION,
        keepaliveMs: 10,
        onDrain: () => {},
        handle: async () => {
          await work;
          return okEnvelope('test/pong@1', { pong: true });
        },
      });
      onCleanup(() => server.close());

      const signs: number[] = [];
      const reply = await new Promise<{ status: number | undefined; text: string }>((resolve, reject) => {
        const request = http.request({
          socketPath: paths.socket,
          method: 'POST',
          path: '/v1/handle',
          headers: { authorization: `Bearer ${String(readToken(paths.clientToken))}` },
          agent: false,
        });
        request.on('information', ({ statusCode }) => {
          signs.push(statusCode);
          if (signs.length === 2) void server.close();
          if (signs.length === 4) finish();
        });
        request.on('response', (response) => {
          let text = '';
          response.setEncoding('utf8').on('data', (chunk: string) => (text += chunk));
          response.on('end', () => resolve({ status: response.statusCode, text }));
        });
        request.on('error', reject);
        request.end(JSON.stringify({ protocol: PROTOCOL_VERSION, kind: 'build' }));
      });
      clearTimeout(limit);

      assert.deepEqual(signs.slice(0, 4), [102, 102, 102, 102]);
      assert.equal(reply.status, 200);
      assert.deepEqual(JSON.parse(reply.text), okEnvelope('test/pong@1', { pong: true }));
    });
  });

  it('hello returns the protocol, the build and the pid', async () => {
    await withHost(async (paths, onCleanup) => {
      await startHost(paths, onCleanup);

      const reply = await socketRequest(paths.socket, { method: 'GET', path: '/v1/hello', token: readToken(paths.clientToken) });

      assert.equal(reply.status, 200);
      assert.deepStrictEqual(reply.body, { protocol: PROTOCOL_VERSION, build: BUILD, pid: process.pid });
    });
  });

  it('a second election returns client while the first holds the lease', async () => {
    await withHost(async (paths, onCleanup) => {
      await startHost(paths, onCleanup);

      assert.equal((await electHost(paths, { version: BUILD })).role, 'client');
    });
  });

  it('a new election returns host after the server is closed and the lease released', async () => {
    await withHost(async (paths, onCleanup) => {
      const first = await startHost(paths, onCleanup);
      await first.server.close();
      await first.lease.release();

      const second = await electHost(paths, { version: BUILD });

      assert.equal(second.role, 'host');
      if (second.role === 'host') await second.lease.release();
    });
  });

  it('connectOrElect takes the lease when nothing serves and joins the host that serves', async () => {
    await withHost(async (paths, onCleanup) => {
      const first = await connectOrElect(paths, { version: BUILD });
      assert.equal(first.role, 'host');
      if (first.role !== 'host') return;
      onCleanup(() => first.lease.release());
      const server = await serveHostSocket({
        paths,
        build: BUILD,
        protocol: PROTOCOL_VERSION,
        onDrain: () => {},
        handle: async () => okEnvelope('test/pong@1', {}),
      });
      onCleanup(() => server.close());

      const second = await connectOrElect(paths, { version: BUILD });

      assert.equal(second.role, 'client');
      if (second.role === 'client') assert.equal(second.hello.build, BUILD);
    });
  });
});

/** Test-only ceiling, so that an answer which never comes fails its case and does not hang it. */
const CEILING_MS = 10_000;

interface Holding {
  readonly server: HostSocketServer;
  /** One entry for each hold that began: how often its release was called. */
  readonly releases: number[];
  /** Resolves once a `/v1/handle` request reached the handler. */
  readonly working: Promise<void>;
  /** Let the handler answer. */
  finish(): void;
}

/** Serve the socket with `onHold`, and with a handler that answers only when told to. */
async function serveHolding(
  paths: HostPaths,
  onCleanup: (close: () => Promise<void>) => void,
  options: Partial<ServeHostSocketOptions> = {},
): Promise<Holding> {
  const releases: number[] = [];
  let started = (): void => {};
  const working = new Promise<void>((resolve) => (started = resolve));
  let finish = (): void => {};
  const work = new Promise<void>((resolve) => (finish = resolve));
  const server = await serveHostSocket({
    paths,
    build: BUILD,
    protocol: PROTOCOL_VERSION,
    onDrain: () => {},
    handle: async () => {
      started();
      await work;
      return okEnvelope('test/pong@1', { pong: true });
    },
    onHold: () => {
      const index = releases.push(0) - 1;
      return () => {
        releases[index] = (releases[index] ?? 0) + 1;
      };
    },
    ...options,
  });
  onCleanup(() => {
    finish();
    return server.close();
  });
  return { server, releases, working, finish: () => finish() };
}

interface Hold {
  readonly status: number | undefined;
  readonly request: http.ClientRequest;
  /** Resolves once the connection has gone, from either side. */
  readonly closed: Promise<void>;
}

/** `GET /v1/hold` on a connection of its own, resolved once the headers of the answer are in. */
function askToHold(paths: HostPaths, onCleanup: (close: () => Promise<void>) => void): Promise<Hold> {
  return new Promise((resolve, reject) => {
    const request = http.request({
      socketPath: paths.socket,
      path: '/v1/hold',
      headers: { authorization: `Bearer ${String(readToken(paths.clientToken))}` },
      agent: false,
    });
    const closed = new Promise<void>((done) => request.on('close', done));
    request.on('response', (response) => {
      response.on('error', () => {});
      response.resume();
      resolve({ status: response.statusCode, request, closed });
    });
    request.on('error', reject);
    request.end();
    onCleanup(async () => void request.destroy());
  });
}

/**
 * A request sent on a connection that already has one, after `close()` began: the only way to reach a closing host,
 * which no longer listens. The first request has no token and has not finished sending its body, so it keeps the
 * connection open. Resolves to everything the server sent once it has ended the connection.
 */
function holdAfterClose(paths: HostPaths, server: HostSocketServer): Promise<{ received: string; closed: Promise<void> }> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(paths.socket);
    let received = '';
    let closed: Promise<void> | undefined;
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      received += chunk;
      // The server says `100 Continue` as it takes the request on, so from here on the connection is not idle.
      if (closed !== undefined || !received.includes('100 Continue')) return;
      closed = server.close();
      socket.write(
        `}GET /v1/hold HTTP/1.1\r\nHost: atlas\r\nAuthorization: Bearer ${String(readToken(paths.clientToken))}\r\n\r\n`,
      );
    });
    socket.on('end', () => resolve({ received, closed: closed ?? Promise.resolve() }));
    socket.on('error', reject);
    socket.write('POST /v1/handle HTTP/1.1\r\nHost: atlas\r\nExpect: 100-continue\r\nContent-Length: 2\r\n\r\n{');
  });
}

describe('a connection that holds the resident host', { skip: process.platform === 'win32' }, () => {
  it('with a wrong or missing token is refused with 401 and holds nothing', async () => {
    await withHost(async (paths, onCleanup) => {
      const host = await serveHolding(paths, onCleanup);

      for (const token of [undefined, 'f'.repeat(64)]) {
        const reply = await socketRequest(paths.socket, { method: 'GET', path: '/v1/hold', token });
        assert.equal(reply.status, 401);
      }
      assert.deepEqual(host.releases, []);
    });
  });

  it('is answered 404 by a server without onHold, as by an older host', async () => {
    await withHost(async (paths, onCleanup) => {
      await startHost(paths, onCleanup);

      const reply = await socketRequest(paths.socket, { method: 'GET', path: '/v1/hold', token: readToken(paths.clientToken) });

      assert.equal(reply.status, 404);
    });
  });

  it('does not keep close() from resolving, which waits for the request in flight and releases each hold once', async () => {
    await withHost(async (paths, onCleanup) => {
      const host = await serveHolding(paths, onCleanup);
      const holds = [await askToHold(paths, onCleanup), await askToHold(paths, onCleanup)];
      assert.deepEqual(holds.map((each) => each.status), [200, 200]);
      const reply = socketRequest(paths.socket, {
        method: 'POST',
        path: '/v1/handle',
        token: readToken(paths.clientToken),
        body: JSON.stringify({ protocol: PROTOCOL_VERSION, kind: 'ping' }),
      });
      await within(CEILING_MS, 'the request to reach the handler', host.working);

      let resolved = false;
      const closed = host.server.close().then(() => {
        resolved = true;
      });
      await within(CEILING_MS, 'the held connections to end', Promise.all(holds.map((each) => each.closed)));
      await pollUntil(CEILING_MS, 'both releases', () => host.releases.every((count) => count > 0));
      assert.deepEqual(host.releases, [1, 1]);
      assert.equal(resolved, false, 'close() resolved while a request was in flight');

      host.finish();
      assert.deepEqual((await reply).body, okEnvelope('test/pong@1', { pong: true }));
      await within(CEILING_MS, 'close() to resolve', closed);
      assert.deepEqual(host.releases, [1, 1]);
    });
  });

  it('is released when the client destroys it', async () => {
    await withHost(async (paths, onCleanup) => {
      const host = await serveHolding(paths, onCleanup);
      const hold = await askToHold(paths, onCleanup);
      assert.deepEqual(host.releases, [0]);

      hold.request.destroy();

      await pollUntil(CEILING_MS, 'the release', () => host.releases[0] === 1);
    });
  });

  it('asked for after close() began is refused with 503 and holds nothing', async () => {
    await withHost(async (paths, onCleanup) => {
      const host = await serveHolding(paths, onCleanup);

      const { received, closed } = await within(CEILING_MS, 'the closing host to end the connection', holdAfterClose(paths, host.server));

      // Not anchored to a line start: a status line follows the body before it with no line break.
      assert.deepEqual(received.match(/HTTP\/1\.1 \d{3}/g), ['HTTP/1.1 100', 'HTTP/1.1 401', 'HTTP/1.1 503']);
      assert.match(received, /"code":"draining"/);
      assert.deepEqual(host.releases, []);
      await within(CEILING_MS, 'close() to resolve', closed);
    });
  });

  it('outlives the time a request may take', async () => {
    await withHost(async (paths, onCleanup) => {
      const host = await serveHolding(paths, onCleanup, { timeouts: { headersMs: 200, requestMs: 200 } });
      const hold = await askToHold(paths, onCleanup);

      // Several of the server's looks for requests that took too long, which it takes every 200 ms here.
      await new Promise((resolve) => setTimeout(resolve, 1_000));

      assert.equal(hold.request.destroyed, false);
      assert.deepEqual(host.releases, [0]);
    });
  });
});

describe('whether an answer was delivered', { skip: process.platform === 'win32' }, () => {
  /** One `/v1/handle` request to a handler that answers when told to; `heard` is what the server then says of the answer. */
  async function ask(paths: HostPaths, onCleanup: (close: () => Promise<void>) => void) {
    let hear = (_delivered: boolean): void => {};
    const heard = new Promise<boolean>((resolve) => (hear = resolve));
    let enter = (): void => {};
    const inside = new Promise<void>((resolve) => (enter = resolve));
    let answer = (): void => {};
    let fail = (_error: Error): void => {};
    const outcome = new Promise<void>((resolve, reject) => {
      answer = resolve;
      fail = reject;
    });
    const server = await serveHostSocket({
      paths,
      build: BUILD,
      protocol: PROTOCOL_VERSION,
      onDrain: () => {},
      handle: async (_request, _origin, _allowBuild, delivered) => {
        void delivered.then(hear);
        enter();
        await outcome;
        return okEnvelope('test/pong@1', { pong: true });
      },
    });
    onCleanup(() => {
      answer();
      return server.close();
    });
    const request = http.request({
      socketPath: paths.socket,
      method: 'POST',
      path: '/v1/handle',
      headers: { authorization: `Bearer ${String(readToken(paths.clientToken))}` },
      agent: false,
    });
    request.on('error', () => {});
    request.on('response', (response) => response.resume());
    request.end(JSON.stringify({ protocol: PROTOCOL_VERSION, kind: 'ping' }));
    await within(CEILING_MS, 'the request to reach the handler', inside);
    return { request, answer, fail, delivered: () => within(CEILING_MS, 'the word on the delivery', heard) };
  }

  it('is yes once the client has it', async () => {
    await withHost(async (paths, onCleanup) => {
      const asked = await ask(paths, onCleanup);
      asked.answer();
      assert.equal(await asked.delivered(), true);
    });
  });

  it('is no when the client has gone, while the handler still works', async () => {
    await withHost(async (paths, onCleanup) => {
      const asked = await ask(paths, onCleanup);
      asked.request.destroy();
      assert.equal(await asked.delivered(), false);
    });
  });

  it('is no when the client went the moment before, so that the answer is written to nobody', async () => {
    await withHost(async (paths, onCleanup) => {
      const asked = await ask(paths, onCleanup);
      // In one turn of the event loop: the server writes before it can have heard that the connection was closed.
      asked.request.destroy();
      asked.answer();
      assert.equal(await asked.delivered(), false);
    });
  });

  for (const step of ['end', 'destroy'] as const) {
    it(`is no when the server is just closing its side (${step}), before the response has heard of it`, async () => {
      await withHost(async (paths, onCleanup) => {
        let connection: net.Socket | undefined;
        const started = (message: unknown): void => {
          connection = (message as { socket: net.Socket }).socket;
        };
        diagnostics.subscribe('http.server.request.start', started);
        onCleanup(async () => void diagnostics.unsubscribe('http.server.request.start', started));
        const asked = await ask(paths, onCleanup);
        assert.ok(connection !== undefined);
        // Node drops what is written to such a connection, and reports no error for it.
        const socket = connection;
        const closing = socket[step].bind(socket) as () => net.Socket;
        socket[step] = () => {
          asked.answer();
          return closing();
        };
        asked.request.destroy();
        assert.equal(await asked.delivered(), false);
      });
    });
  }

  it('is no when the handler failed and the client got an error', async () => {
    await withHost(async (paths, onCleanup) => {
      const asked = await ask(paths, onCleanup);
      asked.fail(new Error('a bug'));
      assert.equal(await asked.delivered(), false);
    });
  });
});
