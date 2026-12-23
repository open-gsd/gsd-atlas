/**
 * Who can use the host socket (threats T-04-08, T-04-10, T-04-11): the client token on every route, private files,
 * the origin header, the body cap, the request timeout and the drain.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { describe, it } from 'node:test';
import { within } from '../../scripts/test-helpers/child-lines.ts';
import { socketRequest } from '../../scripts/test-helpers/socket-request.ts';
import type { SocketReply, SocketRequest } from '../../scripts/test-helpers/socket-request.ts';
import { PROTOCOL_VERSION, okEnvelope } from '../facts/index.ts';
import type { Envelope } from '../facts/index.ts';
import { makeTempDir } from '../test-kit/index.ts';
import { MAX_BODY_BYTES, ensureTokens, hostPaths, readToken, rotateHookToken, sayHello, serveHostSocket } from './index.ts';
import type { HostPaths, ServeHostSocketOptions, TransportOrigin } from './index.ts';

const skip = process.platform === 'win32';
const PING = JSON.stringify({ protocol: PROTOCOL_VERSION, kind: 'ping' });

interface Host {
  readonly paths: HostPaths;
  /** The origin of every Request that reached the handler. */
  readonly origins: TransportOrigin[];
  /** A request with the client token unless `token` says otherwise; `path` defaults to `/v1/handle`. */
  send(request?: Partial<SocketRequest>): Promise<SocketReply>;
  readonly server: Awaited<ReturnType<typeof serveHostSocket>>;
}

/** A promise and the function that settles it. */
function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

async function withPaths(run: (paths: HostPaths) => Promise<void>): Promise<void> {
  const tmp = makeTempDir();
  try {
    await run(hostPaths({ cacheRoot: tmp.path, majorVersion: 1, platform: process.platform, tmpDir: tmp.path }));
  } finally {
    tmp.cleanup();
  }
}

async function withServer(run: (host: Host) => Promise<void>, extra: Partial<ServeHostSocketOptions> = {}): Promise<void> {
  await withPaths(async (paths) => {
    const origins: TransportOrigin[] = [];
    const server = await serveHostSocket({
      paths,
      build: 'test',
      protocol: PROTOCOL_VERSION,
      onDrain: () => {},
      handle: async (_request, origin) => {
        origins.push(origin);
        return okEnvelope('test/pong@1', {});
      },
      ...extra,
    });
    try {
      await run({
        paths,
        origins,
        server,
        send: (request = {}) =>
          socketRequest(paths.socket, {
            method: 'POST',
            path: '/v1/handle',
            token: readToken(paths.clientToken),
            body: PING,
            ...request,
          }),
      });
    } finally {
      await server.close();
    }
  });
}

const code = (reply: SocketReply): string | undefined => (reply.body as { error?: { code?: string } }).error?.code;

describe('host socket: the client token', { skip }, () => {
  it('a missing, wrong or shorter token is refused on every route and the handler is never called', async () => {
    await withServer(async ({ paths, origins, send }) => {
      const wrong = 'a'.repeat(64);
      assert.ok(wrong !== readToken(paths.clientToken));
      for (const token of [undefined, wrong, 'abc']) {
        for (const route of [{}, { method: 'GET' as const, path: '/v1/hello', body: '' }, { path: '/v1/drain' }, { path: '/nowhere' }]) {
          assert.equal((await send({ ...route, token })).status, 401);
        }
      }
      assert.deepStrictEqual(origins, []);
      assert.equal((await send()).status, 200, 'the refused drains did not drain the host');
    });
  });

  it('hook token cannot use the client route', async () => {
    await withServer(async ({ paths, origins, send }) => {
      const hook = readToken(paths.hookToken);
      assert.ok(hook !== undefined && hook !== readToken(paths.clientToken));

      assert.equal((await send({ token: hook })).status, 401);
      assert.deepStrictEqual(origins, []);
    });
  });
});

describe('host socket: the request', { skip }, () => {
  it('passes each origin on, takes a missing one as mcp and refuses any other', async () => {
    await withServer(async ({ origins, send }) => {
      for (const origin of ['cli', 'mcp', 'hook']) {
        assert.equal((await send({ headers: { 'x-atlas-origin': origin } })).status, 200);
      }
      assert.equal((await send()).status, 200);
      assert.deepStrictEqual(origins, ['cli', 'mcp', 'hook', 'mcp']);

      for (const origin of ['CLI', 'shell', '', 'cli, mcp']) {
        const reply = await send({ headers: { 'x-atlas-origin': origin } });
        assert.deepStrictEqual([reply.status, code(reply)], [400, 'invalid_origin'], JSON.stringify(origin));
      }
      assert.equal(origins.length, 4);
    });
  });

  it('oversized body is refused', async () => {
    await withServer(async ({ origins, send }) => {
      const padded = (bytes: number): string => PING + ' '.repeat(bytes - PING.length);

      const declared = await send({ body: padded(MAX_BODY_BYTES + 1) });
      const chunked = await send({ body: padded(MAX_BODY_BYTES + 1), headers: { 'transfer-encoding': 'chunked' } });

      assert.deepStrictEqual([declared.status, code(declared)], [413, 'body_too_large']);
      assert.deepStrictEqual([chunked.status, code(chunked)], [413, 'body_too_large']);
      assert.deepStrictEqual(origins, []);
      assert.equal((await send({ body: padded(MAX_BODY_BYTES) })).status, 200, 'a body at the cap is read');
    });
  });

  it('a body that is not JSON or not a Request is refused with a JSON error', async () => {
    await withServer(async ({ origins, send }) => {
      const notJson = await send({ body: '{"protocol":1,' });
      assert.deepStrictEqual([notJson.status, code(notJson)], [400, 'invalid_json']);

      const notRequests = [
        'null',
        '[]',
        '"ping"',
        '{}',
        '{"protocol":1}',
        '{"protocol":"1","kind":"ping"}',
        '{"protocol":1,"kind":""}',
        '{"protocol":1,"kind":"ping","worktree":7}',
        '{"protocol":1,"kind":"ping","budget_tokens":"9"}',
        '{"protocol":1,"kind":"ping","fresh":[1]}',
      ];
      for (const body of notRequests) {
        const reply = await send({ body });
        assert.deepStrictEqual([reply.status, code(reply)], [400, 'invalid_request'], body);
      }
      assert.deepStrictEqual(origins, []);
    });
  });

  it('a handler that fails is answered without its message', async () => {
    await withServer(
      async ({ send }) => {
        const reply = await send();

        assert.deepStrictEqual([reply.status, code(reply)], [500, 'internal_error']);
        assert.doesNotMatch(JSON.stringify(reply.body), /secret/);
      },
      { handle: async () => Promise.reject(new Error('secret detail')) },
    );
  });

  it('a request whose body never arrives is cut off', async () => {
    await withServer(
      async ({ paths, origins }) => {
        const socket = net.connect(paths.socket);
        socket.on('error', () => {});
        socket.resume();
        const closed = new Promise<void>((resolve) => socket.once('close', () => resolve()));
        socket.write(`POST /v1/handle HTTP/1.1\r\nHost: atlas\r\nAuthorization: Bearer ${String(readToken(paths.clientToken))}\r\nContent-Length: 50\r\n\r\n{`);

        try {
          await within(20_000, 'the host to cut off the stalled request', closed);
        } finally {
          socket.destroy();
        }
        assert.deepStrictEqual(origins, []);
      },
      { timeouts: { headersMs: 300, requestMs: 300 } },
    );
  });
});

describe('host files', { skip }, () => {
  const mode = (file: string): number => fs.statSync(file).mode & 0o777;

  it('the host directory is 0700, the token files 0600, and a later call keeps both tokens', async () => {
    await withPaths(async (paths) => {
      ensureTokens(paths);
      const first = [readToken(paths.clientToken), readToken(paths.hookToken)];

      assert.equal(mode(paths.dir), 0o700);
      assert.equal(mode(paths.clientToken), 0o600);
      assert.equal(mode(paths.hookToken), 0o600);
      assert.ok(first.every((token) => token !== undefined));
      assert.ok(first[0] !== first[1]);

      fs.chmodSync(paths.clientToken, 0o644);
      ensureTokens(paths);

      assert.ok(readToken(paths.clientToken) === first[0] && readToken(paths.hookToken) === first[1]);
      assert.equal(mode(paths.clientToken), 0o600, 'a widened mode is narrowed again');
      assert.deepStrictEqual(fs.readdirSync(paths.dir).sort(), ['client.token', 'hook.token']);
    });
  });

  it('rotating the hook token leaves the client token alone', async () => {
    await withPaths(async (paths) => {
      ensureTokens(paths);
      const client = fs.readFileSync(paths.clientToken);
      const hook = readToken(paths.hookToken);

      const rotated = rotateHookToken(paths);

      assert.ok(rotated !== hook, 'a new token');
      assert.ok(readToken(paths.hookToken) === rotated);
      assert.equal(mode(paths.hookToken), 0o600);
      assert.ok(fs.readFileSync(paths.clientToken).equals(client));
      assert.deepStrictEqual(fs.readdirSync(paths.dir).sort(), ['client.token', 'hook.token'], 'no temp file is left');
      ensureTokens(paths);
      assert.ok(readToken(paths.hookToken) === rotated);
    });
  });

  it('a host that starts replaces a token file that holds no token, and keeps one that does', async () => {
    const damaged = ['', 'not a token', 'a'.repeat(63), `${'a'.repeat(64)}\n${'b'.repeat(64)}`];
    for (const text of damaged) {
      for (const name of ['clientToken', 'hookToken'] as const) {
        await withPaths(async (paths) => {
          ensureTokens(paths);
          const other = name === 'clientToken' ? 'hookToken' : 'clientToken';
          const kept = readToken(paths[other]);
          fs.writeFileSync(paths[name], text, { mode: 0o644 });
          ensureTokens(paths);
          assert.equal(fs.readFileSync(paths[name], 'utf8') === text, true, 'a process that is not the host replaces nothing');
          fs.chmodSync(paths[other], 0o644);

          const server = await serveHostSocket({ paths, build: 'test', protocol: PROTOCOL_VERSION, onDrain: () => {}, handle: async () => okEnvelope('test/pong@1', {}) });
          try {
            assert.ok(readToken(paths[name]) !== undefined, `${name} holding ${JSON.stringify(text)}`);
            assert.equal(mode(paths[name]), 0o600);
            assert.ok(readToken(paths[other]) === kept);
            assert.equal(mode(paths[other]), 0o600);
            assert.equal((await sayHello(paths))?.build, 'test');
            assert.deepStrictEqual(fs.readdirSync(paths.dir).sort(), ['client.token', 'hook.token', 'host.sock'], 'no temp file is left');
          } finally {
            await server.close();
          }
        });
      }
    }
  });

  it('a host directory that is a link is refused', async () => {
    await withPaths(async (paths) => {
      const elsewhere = path.join(path.dirname(paths.dir), 'elsewhere');
      fs.mkdirSync(elsewhere, { recursive: true });
      fs.symlinkSync(elsewhere, paths.dir);

      assert.throws(() => ensureTokens(paths), /refusing to use/);
      assert.deepStrictEqual(fs.readdirSync(elsewhere), []);
    });
  });

  it('the token is not sent to a socket in a directory that is a link', async () => {
    await withPaths(async (paths) => {
      ensureTokens(paths);
      const real = path.join(path.dirname(paths.dir), 'planted');
      const linked = path.join(path.dirname(paths.dir), 'linked');
      fs.mkdirSync(real);
      fs.symlinkSync(real, linked);
      let asked = 0;
      const planted = http.createServer((_incoming, response) => {
        asked += 1;
        response.end('{}');
      });
      await new Promise<void>((resolve) => planted.listen(path.join(real, 'host.sock'), () => resolve()));
      try {
        assert.equal(await sayHello({ ...paths, socket: path.join(linked, 'host.sock') }), undefined);
        assert.equal(asked, 0);
      } finally {
        planted.close();
      }
    });
  });
});

describe('host socket: the socket file', { skip }, () => {
  const hello = { method: 'GET' as const, path: '/v1/hello', body: '' };
  const serve = (paths: HostPaths, build: string) =>
    serveHostSocket({ paths, build, protocol: PROTOCOL_VERSION, onDrain: () => {}, handle: async () => okEnvelope('test/pong@1', {}) });

  it('a host that ends leaves the socket of the host that took its place', async () => {
    await withPaths(async (paths) => {
      const first = await serve(paths, 'first');
      // Someone deleted the first one's files, so a second one was elected beside it.
      fs.rmSync(paths.socket);
      const second = await serve(paths, 'second');
      try {
        await first.close();

        const reply = await socketRequest(paths.socket, { ...hello, token: readToken(paths.clientToken) });
        assert.equal((reply.body as { build?: string }).build, 'second');
      } finally {
        await first.close();
        await second.close();
      }
    });
  });

  it('a host takes the place of a socket a dead one left, and removes its own', async () => {
    await withPaths(async (paths) => {
      ensureTokens(paths);
      fs.writeFileSync(paths.socket, '');
      const server = await serve(paths, 'only');
      try {
        assert.equal((await socketRequest(paths.socket, { ...hello, token: readToken(paths.clientToken) })).status, 200);
        assert.deepStrictEqual(fs.readdirSync(paths.dir).sort(), ['client.token', 'hook.token', 'host.sock']);
      } finally {
        await server.close();
      }
      assert.deepStrictEqual(fs.readdirSync(paths.dir).sort(), ['client.token', 'hook.token']);
    });
  });
});

describe('host socket: drain', { skip }, () => {
  it('finishes the request in flight, refuses new connections and calls onDrain once', async () => {
    const started = deferred<undefined>();
    const release = deferred<Envelope>();
    const drained = deferred<undefined>();
    let drains = 0;
    await withServer(
      async ({ paths, send, server }) => {
        const agent = new http.Agent({ keepAlive: true });
        const silent = net.connect(paths.socket);
        silent.on('error', () => {});
        try {
          // Two connections that have nothing in flight: one kept alive after a hello, one that never asked.
          assert.equal((await send({ method: 'GET', path: '/v1/hello', body: '', agent })).status, 200);
          const inFlight = send();
          await within(10_000, 'the handler to start', started.promise);

          assert.equal((await send({ path: '/v1/drain', body: '' })).status, 200);

          await assert.rejects(send(), /ENOENT|ECONNREFUSED/);
          assert.equal(drains, 0, 'not before the request in flight has finished');
          release.resolve(okEnvelope('test/pong@1', { late: true }));
          assert.deepStrictEqual((await inFlight).body, { schema: 'test/pong@1', ok: true, data: { late: true }, diagnostics: [] });
          await within(3_000, 'onDrain', drained.promise);
          await server.close();
          assert.equal(drains, 1);
        } finally {
          release.resolve(okEnvelope('test/pong@1', {}));
          silent.destroy();
          agent.destroy();
        }
      },
      {
        handle: async () => {
          started.resolve(undefined);
          return release.promise;
        },
        onDrain: () => {
          drains += 1;
          drained.resolve(undefined);
        },
      },
    );
  });

  it('waits for a handler whose client has gone', async () => {
    const started = deferred<undefined>();
    const release = deferred<Envelope>();
    const drained = deferred<undefined>();
    let finished = false;
    await withServer(
      async ({ paths, send }) => {
        const socket = net.connect(paths.socket);
        socket.on('error', () => {});
        socket.write(`POST /v1/handle HTTP/1.1\r\nHost: atlas\r\nAuthorization: Bearer ${String(readToken(paths.clientToken))}\r\nContent-Length: ${String(PING.length)}\r\n\r\n${PING}`);
        try {
          await within(10_000, 'the handler to start', started.promise);
          socket.destroy();
          let drainedEarly = false;
          void drained.promise.then(() => {
            drainedEarly = !finished;
          });

          assert.equal((await send({ path: '/v1/drain', body: '' })).status, 200);
          await new Promise<void>((resolve) => setTimeout(resolve, 100));
          finished = true;
          release.resolve(okEnvelope('test/pong@1', {}));
          await within(3_000, 'onDrain', drained.promise);

          assert.equal(drainedEarly, false);
        } finally {
          release.resolve(okEnvelope('test/pong@1', {}));
          socket.destroy();
        }
      },
      {
        handle: async () => {
          started.resolve(undefined);
          return release.promise;
        },
        onDrain: () => drained.resolve(undefined),
      },
    );
  });
});
