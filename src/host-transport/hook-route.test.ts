/**
 * The loopback hook route: a POSTed hook payload reaches the handler behind the hook token, and nothing else does
 * (threats T-04-21 to T-04-24 and T-04-52). Every test binds an ephemeral port.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { describe, it } from 'node:test';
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
      assert.match(reply.body, /"hookEventName":"PreToolUse".*advising only/);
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
