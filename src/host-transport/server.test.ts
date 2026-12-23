/**
 * The resident host transport end to end in one process (FOUND-02): elect a host, serve on its Unix socket, and
 * answer one authorised Request through an injected handler.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import { socketRequest } from '../../scripts/test-helpers/socket-request.ts';
import { PROTOCOL_VERSION, okEnvelope } from '../facts/index.ts';
import type { Request } from '../facts/index.ts';
import { makeTempDir } from '../test-kit/index.ts';
import { connectOrElect, electHost, hostPaths, readToken, serveHostSocket } from './index.ts';
import type { HostPaths, TransportOrigin } from './index.ts';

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
