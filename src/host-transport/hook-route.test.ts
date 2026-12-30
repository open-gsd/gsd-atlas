/**
 * The loopback hook route: a POSTed hook payload reaches the handler behind the hook token, and nothing else does
 * (threats T-04-21 to T-04-24 and T-04-52). Every test binds an ephemeral port.
 */
import assert from 'node:assert/strict';
import diagnostics from 'node:diagnostics_channel';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { within } from '../../scripts/test-helpers/child-lines.ts';
import { createClaudeCodeHookHandler } from '../hook-adapters/index.ts';
import type { HostClient, Request } from '../host-client/index.ts';
import { makeTempDir } from '../test-kit/index.ts';
import { HOOK_MAX_BODY_BYTES, ensureTokens, hostPaths, readToken, rotateHookToken, serveHookRoute } from './index.ts';
import type { HostPaths, HookRoute, ServeHookRouteOptions } from './index.ts';

const EDIT = fs.readFileSync(new URL('../hook-adapters/__fixtures__/claude-code/pre-tool-use-edit.json', import.meta.url), 'utf8');
const PATH = '/hooks/claude-code/pre-tool-use';

interface Post {
  readonly path?: string;
  readonly method?: string;
  readonly token?: string | undefined;
  readonly headers?: Record<string, string>;
  readonly body?: string;
}

interface Reply {
  readonly status: number;
  readonly body: string;
}

function post(port: number, { path = PATH, method = 'POST', token, headers = {}, body = '{}' }: Post): Promise<Reply> {
  const authorization: Record<string, string> = token === undefined ? {} : { authorization: `Bearer ${token}` };
  return new Promise((resolve, reject) => {
    const request = http.request(
      { host: '127.0.0.1', port, path, method, agent: false, headers: { 'content-type': 'application/json', ...authorization, ...headers } },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
        response.on('error', reject);
      },
    );
    request.on('error', reject);
    request.end(body);
  });
}

interface Route {
  readonly paths: HostPaths;
  readonly port: number;
  readonly token: string;
  readonly route: Extract<HookRoute, { listening: true }>;
}

async function withRoute(handle: ServeHookRouteOptions['handle'], run: (route: Route) => Promise<void>, extra: Partial<ServeHookRouteOptions> = {}): Promise<void> {
  const tmp = makeTempDir();
  try {
    const paths = hostPaths({ cacheRoot: tmp.path, majorVersion: 1, platform: process.platform, tmpDir: tmp.path });
    ensureTokens(paths);
    const route = await serveHookRoute({ port: 0, hookTokenFile: paths.hookToken, handle, ...extra });
    assert.ok(route.listening);
    try {
      await run({ paths, port: route.port, token: readToken(paths.hookToken) ?? '', route });
    } finally {
      await route.close();
    }
  } finally {
    tmp.cleanup();
  }
}

describe('hook route: a Claude Code edit', () => {
  it('the edit fixture POSTed with the hook token becomes one tell and an accepted answer', async () => {
    const requests: Request[] = [];
    const client: HostClient = {
      handle: async (request) => {
        requests.push(request);
        const profile = { status: 'unconfirmed', advising_only: true };
        return { schema: 'gsd-atlas.verdict/1', ok: true, data: { kind: 'proceed', profile }, diagnostics: [] };
      },
    };
    await withRoute(createClaudeCodeHookHandler(client).handle, async ({ port, token }) => {
      const reply = await post(port, { token, body: EDIT });
      assert.equal(reply.status, 200);
      assert.match(reply.body, /"hookEventName":"PreToolUse".*Atlas only recommends/);
      assert.equal(requests.length, 1);
      assert.equal(requests[0]?.kind, 'tell');
    });
  });
});

/** A route whose handler records each call and answers with an empty success. */
async function withRecorder(run: (route: Route, calls: string[]) => Promise<void>, extra: Partial<ServeHookRouteOptions> = {}): Promise<void> {
  const calls: string[] = [];
  const handle: ServeHookRouteOptions['handle'] = async (surface, event, body) => {
    calls.push(`${surface} ${event} ${body}`);
    return { status: 200, body: '' };
  };
  await withRoute(handle, (route) => run(route, calls), extra);
}

/** Send `text` as it is on a raw connection, then stall; resolves when the route has closed the connection. */
function stall(port: number, text: string): Promise<void> {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1', () => socket.write(text));
    socket.on('error', () => {});
    socket.on('data', () => {});
    socket.on('close', () => resolve());
  });
}

describe('hook route: the token', () => {
  it('no token, a wrong one and a shorter one are refused', async () => {
    await withRecorder(async ({ port, token }, calls) => {
      for (const attempt of [undefined, 'a'.repeat(64), token.slice(2), '']) {
        assert.deepEqual(await post(port, { token: attempt }), { status: 401, body: '' });
      }
      assert.equal(calls.length, 0);
    });
  });

  it('client token cannot use the hook route', async () => {
    await withRecorder(async ({ paths, port }, calls) => {
      assert.equal((await post(port, { token: readToken(paths.clientToken) })).status, 401);
      assert.equal(calls.length, 0);
    });
  });

  it('rotated hook token takes effect without a restart', async () => {
    await withRecorder(async ({ paths, port, token }, calls) => {
      assert.equal((await post(port, { token })).status, 200);
      const next = rotateHookToken(paths);
      assert.equal((await post(port, { token })).status, 401);
      assert.equal((await post(port, { token: next })).status, 200);
      assert.equal(calls.length, 2);
    });
  });

  it('the token file is read again only when its inode, size or modification time changes', async () => {
    await withRecorder(async ({ paths, port, token }) => {
      const stamp = new Date('2001-01-01T00:00:00Z');
      fs.utimesSync(paths.hookToken, stamp, stamp);
      assert.equal((await post(port, { token })).status, 200);
      fs.writeFileSync(paths.hookToken, 'b'.repeat(64));
      fs.utimesSync(paths.hookToken, stamp, stamp);
      assert.equal((await post(port, { token })).status, 200);
      fs.utimesSync(paths.hookToken, new Date(), new Date());
      assert.equal((await post(port, { token })).status, 401);
      assert.equal((await post(port, { token: 'b'.repeat(64) })).status, 200);
    });
  });

  it('a refused token and a token file that cannot be read are reported, each as what it is, and nothing else is', async () => {
    const refused: string[] = [];
    await withRecorder(
      async ({ paths, port, token }, calls) => {
        assert.equal((await post(port, { token })).status, 200);
        assert.equal((await post(port, { token, path: '/nowhere' })).status, 404);
        assert.deepEqual(refused, []);

        for (const attempt of ['a'.repeat(64), undefined]) assert.equal((await post(port, { token: attempt })).status, 401);
        assert.deepEqual(refused, ['token_rejected', 'token_rejected']);

        fs.rmSync(paths.hookToken);
        assert.equal((await post(port, { token })).status, 401);
        assert.deepEqual(refused, ['token_rejected', 'token_rejected', 'token_unreadable']);
        assert.equal(calls.length, 1);
      },
      { onRefused: (why) => refused.push(why) },
    );
  });
});

describe('hook route: who and what it refuses', () => {
  it('Origin header is refused', async () => {
    await withRecorder(async ({ port, token }, calls) => {
      for (const origin of ['https://example.com', `http://127.0.0.1:${String(port)}`, 'null', '']) {
        assert.equal((await post(port, { token, headers: { origin } })).status, 403, origin);
      }
      assert.equal(calls.length, 0);
    });
  });

  it('only the Host 127.0.0.1 or localhost with the port is answered', async () => {
    await withRecorder(async ({ port, token }, calls) => {
      for (const host of [`evil.example:${String(port)}`, '127.0.0.1', `127.0.0.1:${String(port + 1)}`, `localhost.example:${String(port)}`]) {
        assert.equal((await post(port, { token, headers: { host } })).status, 403, host);
      }
      assert.equal(calls.length, 0);
      assert.equal((await post(port, { token, headers: { host: `localhost:${String(port)}` } })).status, 200);
    });
  });

  it('a body over the cap is refused, whether or not its length is declared', async () => {
    await withRecorder(async ({ port, token }, calls) => {
      const body = 'x'.repeat(HOOK_MAX_BODY_BYTES + 1);
      assert.equal((await post(port, { token, body })).status, 413);
      assert.equal((await post(port, { token, body, headers: { 'transfer-encoding': 'chunked' } })).status, 413);
      assert.equal(calls.length, 0);
    });
  });

  it('another path or method is not found', async () => {
    await withRecorder(async ({ port, token }, calls) => {
      for (const path of ['/', '/v1/handle', '/hooks/claude-code', `${PATH}/more`, `${PATH}?x=1`]) {
        assert.equal((await post(port, { token, path })).status, 404, path);
      }
      assert.equal((await post(port, { token, method: 'GET', body: '' })).status, 404);
      assert.equal(calls.length, 0);
    });
  });

  it('a client that stalls in its headers or its body is cut off', async () => {
    await withRecorder(
      async ({ port, token }, calls) => {
        const head = `POST ${PATH} HTTP/1.1\r\nHost: 127.0.0.1:${String(port)}\r\n`;
        await within(3_000, 'the header stall to be cut off', stall(port, head));
        await within(3_000, 'the body stall to be cut off', stall(port, `${head}Authorization: Bearer ${token}\r\nContent-Length: 100\r\n\r\n{"a"`));
        assert.equal(calls.length, 0);
      },
      { timeouts: { headersMs: 200, requestMs: 400 } },
    );
  });
});

/**
 * One call on its own connection, for a test to give up: resolved once the route has it, which the `100 Continue` it
 * asks for shows. A `declared` length above what is sent leaves the call in the middle of its body.
 */
function begin(port: number, token: string, { path = PATH, sent = '{}', declared = Buffer.byteLength(sent) } = {}): Promise<net.Socket> {
  const head = `POST ${path} HTTP/1.1\r\nHost: 127.0.0.1:${String(port)}\r\nAuthorization: Bearer ${token}\r\nExpect: 100-continue\r\nContent-Length: ${String(declared)}\r\n\r\n`;
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => socket.write(`${head}${sent}`));
    socket.on('error', reject);
    socket.once('data', () => resolve(socket));
  });
}

const MID_BODY = { sent: '{"a"', declared: 100 } as const;

/** Wait until `done`, for at most three seconds. The assertion after it says what was missing. */
async function until(done: () => boolean): Promise<void> {
  for (let tries = 0; tries < 150 && !done(); tries += 1) await sleep(20);
}

/** Resolves once everything sent over loopback before this call has arrived: a new connection is made after it. */
async function loopbackDelivered(): Promise<void> {
  const server = net.createServer((socket) => socket.destroy());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  await new Promise<void>((resolve, reject) => {
    const socket = net.connect((server.address() as net.AddressInfo).port, '127.0.0.1', () => {
      socket.destroy();
      resolve();
    });
    socket.on('error', reject);
  });
  server.close();
}

/**
 * How many calls are reported as unanswered for one call that `handle` answers. It gets the caller's end of the
 * connection and the route's.
 */
async function unansweredWhen(handle: (caller: net.Socket, connection: net.Socket) => ReturnType<ServeHookRouteOptions['handle']>): Promise<number> {
  let unanswered = 0;
  let caller: net.Socket | undefined;
  let connection: net.Socket | undefined;
  const started = (message: unknown): void => {
    connection = (message as { socket: net.Socket }).socket;
  };
  diagnostics.subscribe('http.server.request.start', started);
  try {
    await withRoute(
      async () => {
        assert.ok(caller !== undefined && connection !== undefined);
        return handle(caller, connection);
      },
      async ({ port, token, route }) => {
        // The body follows the `100 Continue`, so that `caller` is set before the handler can run.
        caller = await begin(port, token, { sent: '', declared: 2 });
        caller.write('{}');
        await until(() => unanswered > 0);
        await within(3_000, 'close', route.close());
        caller.destroy();
      },
      { onUnanswered: () => (unanswered += 1) },
    );
  } finally {
    diagnostics.unsubscribe('http.server.request.start', started);
  }
  return unanswered;
}

describe('hook route: a call its caller gave up', () => {
  it('a caller that gives up while the handler works is reported, once for each such call', async () => {
    let arrived = 0;
    let unanswered = 0;
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const handle = async (): Promise<{ status: number; body: string }> => {
      arrived += 1;
      await gate;
      return { status: 200, body: '{}' };
    };
    await withRoute(
      handle,
      async ({ port, token, route }) => {
        const counted: number[] = [];
        for (const call of [1, 2]) {
          const socket = await begin(port, token);
          await until(() => arrived === call);
          socket.destroy();
          await until(() => unanswered === call);
          counted.push(unanswered);
        }
        release();
        await within(3_000, 'close', route.close());
        assert.deepEqual([...counted, unanswered], [1, 2, 2]);
      },
      { onUnanswered: () => (unanswered += 1) },
    );
  });

  // The order of a host that was stopped: what the caller did last waits, unread, when the answer is ready.
  it('a caller whose end waits unread when the answer is ready is reported', async () => {
    assert.equal(
      await unansweredWhen(async (caller, connection) => {
        connection.pause();
        caller.destroy();
        await loopbackDelivered();
        connection.resume();
        return { status: 200, body: '{}' };
      }),
      1,
    );
  });

  it('a caller whose end waits unread is reported also when the handler fails', async () => {
    assert.equal(
      await unansweredWhen(async (caller, connection) => {
        connection.pause();
        caller.destroy();
        await loopbackDelivered();
        connection.resume();
        throw new Error('the handler failed');
      }),
      1,
    );
  });

  // The connection stays unread, so the route writes to a reset connection that it has not heard from. Node 24 then
  // calls the response finished, and only the error the connection holds shows that the answer went nowhere.
  it('a caller that reset its connection, so that the answer is written to nobody, is reported', async () => {
    assert.equal(
      await unansweredWhen(async (caller, connection) => {
        connection.pause();
        caller.resetAndDestroy();
        await loopbackDelivered();
        return { status: 200, body: '{}' };
      }),
      1,
    );
  });

  it('an answer written while the connection of a caller that has gone is being closed is reported', async () => {
    assert.equal(
      await unansweredWhen(async (_caller, connection) => ({
        status: 200,
        // Read as the answer is written: the connection is then destroyed and not yet closed. Node 24 drops what is
        // written to it, with no error.
        get body(): string {
          connection.destroy();
          return '{}';
        },
      })),
      1,
    );
  });

  it('a caller that reads its answer and then resets its connection is answered', async () => {
    let unanswered = 0;
    await withRecorder(
      async ({ port, token, route }) => {
        const socket = await begin(port, token, { sent: '', declared: 2 });
        const read = new Promise<void>((resolve) =>
          socket.on('data', (chunk: Buffer) => {
            if (chunk.toString('utf8').includes('HTTP/1.1 200')) resolve();
          }),
        );
        socket.write('{}');
        await within(3_000, 'the answer', read);
        socket.resetAndDestroy();
        // The route has to see the reset before it closes, or closing would be why nothing was reported.
        await sleep(200);
        await within(3_000, 'close', route.close());
        assert.equal(unanswered, 0);
      },
      { onUnanswered: () => (unanswered += 1) },
    );
  });

  it('a caller that gives up in the middle of its body is reported once', async () => {
    let unanswered = 0;
    await withRecorder(
      async ({ port, token, route }, calls) => {
        (await begin(port, token, MID_BODY)).destroy();
        await until(() => unanswered > 0);
        await within(3_000, 'close', route.close());
        assert.equal(unanswered, 1);
        assert.equal(calls.length, 0);
      },
      { onUnanswered: () => (unanswered += 1) },
    );
  });

  it('an answered call, a refused one and a given-up one with a wrong token or path are not reported', async () => {
    let unanswered = 0;
    await withRecorder(
      async ({ port, token, route }, calls) => {
        assert.equal((await post(port, { token })).status, 200);
        assert.equal((await post(port, { token: 'a'.repeat(64) })).status, 401);
        assert.equal((await post(port, { token, headers: { origin: 'null' } })).status, 403);
        assert.equal((await post(port, { token, path: '/nowhere' })).status, 404);
        assert.equal((await post(port, { token, body: 'x'.repeat(HOOK_MAX_BODY_BYTES + 1) })).status, 413);
        (await begin(port, 'a'.repeat(64), MID_BODY)).destroy();
        (await begin(port, token, { ...MID_BODY, path: '/nowhere' })).destroy();
        // The route has to see these two go before it closes, or closing would be why nothing was reported.
        await sleep(200);
        await within(3_000, 'close', route.close());
        assert.equal(unanswered, 0);
        assert.equal(calls.length, 1);
      },
      { onUnanswered: () => (unanswered += 1) },
    );
  });

  it('a call that close() ends is not reported; the same call cut off while the route serves is', async () => {
    let unanswered = 0;
    const extra: Partial<ServeHookRouteOptions> = { timeouts: { headersMs: 200, requestMs: 400 }, onUnanswered: () => (unanswered += 1) };
    const stalled = async (port: number, token: string): Promise<{ ended: Promise<void> }> => {
      const socket = await begin(port, token, MID_BODY);
      return { ended: new Promise<void>((resolve) => socket.on('close', () => resolve())) };
    };
    await withRecorder(async ({ port, token }) => {
      await within(3_000, 'the stalled call to be cut off', (await stalled(port, token)).ended);
      await until(() => unanswered > 0);
      assert.equal(unanswered, 1);
    }, extra);
    await withRecorder(async ({ port, token, route }) => {
      const { ended } = await stalled(port, token);
      await within(3_000, 'close', route.close());
      await within(3_000, 'the connection to end', ended);
      assert.equal(unanswered, 1);
    }, extra);
  });
});

/** `post` for a client that asks to keep its connection: what each answer says of it, and whether one was reused. */
function postKept(agent: http.Agent, port: number, { path = PATH, token, headers = {}, body = '{}' }: Post): Promise<[number, string | undefined, boolean]> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      { host: '127.0.0.1', port, path, method: 'POST', agent, headers: { authorization: `Bearer ${token ?? ''}`, ...headers } },
      (response) => {
        response.resume();
        response.on('end', () => resolve([response.statusCode ?? 0, response.headers.connection, request.reusedSocket]));
        response.on('error', reject);
      },
    );
    request.on('error', reject);
    request.end(body);
  });
}

describe('hook route: its connections', () => {
  it('keeps none open: every answer says connection: close, and each call arrives on a new connection', async () => {
    const handle = async (_surface: string, _event: string, body: string): Promise<{ status: number; body: string }> => {
      if (body === 'fail') throw new Error('the handler failed');
      return { status: 200, body: '{}' };
    };
    await withRoute(handle, async ({ port, token }) => {
      const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
      try {
        const answers: [number, string | undefined, boolean][] = [];
        for (const call of [
          { token },
          { token: 'a'.repeat(64) },
          { token, headers: { origin: 'null' } },
          { token, path: '/nowhere' },
          { token, body: 'x'.repeat(HOOK_MAX_BODY_BYTES + 1) },
          { token, body: 'fail' },
          { token },
        ]) {
          answers.push(await postKept(agent, port, call));
        }
        assert.deepEqual(
          answers,
          [200, 401, 403, 404, 413, 500, 200].map((status) => [status, 'close', false]),
        );
      } finally {
        agent.destroy();
      }
    });
  });
});

describe('hook route: its life', () => {
  it('listens on 127.0.0.1, and a port that is taken is a result', async () => {
    await withRecorder(async ({ paths, port }) => {
      const second = await serveHookRoute({ port, hookTokenFile: paths.hookToken, handle: async () => ({ status: 200, body: '' }) });
      assert.deepEqual(second, { listening: false, error: 'EADDRINUSE', port });
    });
  });

  it('a handler that throws gives a 500 with no body', async () => {
    const handle = async (): Promise<never> => {
      throw new Error('/work/demo/secret');
    };
    await withRoute(handle, async ({ port, token }) => {
      assert.deepEqual(await post(port, { token }), { status: 500, body: '' });
    });
  });

  it('close lets a request in flight finish and then refuses connections', async () => {
    let release = (): void => {};
    let arrived = (): void => {};
    const inFlight = new Promise<void>((resolve) => {
      arrived = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const handle = async (): Promise<{ status: number; body: string }> => {
      arrived();
      await gate;
      return { status: 200, body: '{}' };
    };
    await withRoute(handle, async ({ port, token, route }) => {
      const reply = post(port, { token });
      await inFlight;
      const closed = route.close();
      release();
      assert.deepEqual(await within(3_000, 'the reply', reply), { status: 200, body: '{}' });
      await within(3_000, 'close', closed);
      await assert.rejects(post(port, { token }), /ECONNREFUSED/);
    });
  });
});
