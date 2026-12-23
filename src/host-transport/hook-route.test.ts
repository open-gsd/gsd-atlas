/**
 * The loopback hook route: a POSTed hook payload reaches the handler behind the hook token, and nothing else does
 * (threats T-04-21 to T-04-24 and T-04-52). Every test binds an ephemeral port.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { describe, it } from 'node:test';
import { createClaudeCodeHookHandler } from '../hook-adapters/index.ts';
import type { HostClient, Request } from '../host-client/index.ts';
import { makeTempDir } from '../test-kit/index.ts';
import { ensureTokens, hostPaths, readToken, serveHookRoute } from './index.ts';
import type { HostPaths, ServeHookRouteOptions } from './index.ts';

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
}

async function withRoute(handle: ServeHookRouteOptions['handle'], run: (route: Route) => Promise<void>, extra: Partial<ServeHookRouteOptions> = {}): Promise<void> {
  const tmp = makeTempDir();
  try {
    const paths = hostPaths({ cacheRoot: tmp.path, majorVersion: 1, platform: process.platform, tmpDir: tmp.path });
    ensureTokens(paths);
    const route = await serveHookRoute({ port: 0, hookTokenFile: paths.hookToken, handle, ...extra });
    assert.ok(route.listening);
    try {
      await run({ paths, port: route.port, token: readToken(paths.hookToken) ?? '' });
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
