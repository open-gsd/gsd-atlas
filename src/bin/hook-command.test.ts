// The command hooks against a hand-made host on the real socket path (plan 04-12): what they send, what they print.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { PROTOCOL_VERSION } from '../facts/index.ts';
import type { Clock } from '../facts/index.ts';
import { claudeHookOutputSchema } from '../hook-adapters/index.ts';
import { ensureTokens } from '../host-transport/index.ts';
import type { HostPaths } from '../host-transport/index.ts';
import { makeTempDir } from '../test-kit/index.ts';
import { readVersion, residentHostPaths } from './compose.ts';
import { runHookCommand } from './hook-command.ts';

const SKIP = process.platform === 'win32' ? 'the host has no socket on Windows yet' : false;
const FIXTURES = path.join(import.meta.dirname, '..', 'hook-adapters', '__fixtures__', 'claude-code');

const fixture = (name: string): string => fs.readFileSync(path.join(FIXTURES, name), 'utf8');

const PROCEED = {
  kind: 'proceed',
  context: 'Atlas session context\nProfile: unconfirmed - Atlas is advising only',
  degraded: ['no_rules', 'profile_unconfirmed'],
  profile: { status: 'unconfirmed', advising_only: true },
};

/** What the fake host was sent on `/v1/handle`. */
interface Sent {
  readonly headers: http.IncomingHttpHeaders;
  readonly body: Record<string, unknown>;
}

interface World {
  readonly home: string;
  readonly env: Readonly<Record<string, string>>;
  readonly paths: HostPaths;
  /** Serve the socket as a host of this build. `answer` writes the reply to a request. */
  serve(answer: (response: http.ServerResponse) => void): Promise<Sent[]>;
}

function makeWorld(t: TestContext): World {
  const tmp = makeTempDir();
  const home = path.join(tmp.path, 'home');
  const env = { HOME: home, XDG_CACHE_HOME: path.join(tmp.path, 'c'), GSD_ATLAS_USER_DIR: path.join(tmp.path, 'user') };
  const paths = residentHostPaths(env, home);
  const stops: Array<() => Promise<void>> = [];
  t.after(async () => {
    for (const stop of stops) await stop();
    fs.rmSync(path.dirname(paths.socket), { recursive: true, force: true });
    tmp.cleanup();
  });
  return {
    home,
    env,
    paths,
    async serve(answer) {
      ensureTokens(paths);
      fs.mkdirSync(path.dirname(paths.socket), { recursive: true, mode: 0o700 });
      const sent: Sent[] = [];
      const server = http.createServer((request, response) => {
        const chunks: Buffer[] = [];
        request.on('data', (chunk: Buffer) => chunks.push(chunk));
        request.on('end', () => {
          if (request.url === '/v1/hello') {
            response.end(JSON.stringify({ protocol: PROTOCOL_VERSION, build: readVersion(), pid: process.pid }));
            return;
          }
          sent.push({ headers: request.headers, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown> });
          answer(response);
        });
      });
      await new Promise<void>((resolve) => server.listen(paths.socket, resolve));
      stops.push(
        () =>
          new Promise<void>((resolve) => {
            server.closeAllConnections();
            server.close(() => resolve());
          }),
      );
      return sent;
    },
  };
}

const answerWith =
  (data: unknown) =>
  (response: http.ServerResponse): void => {
    response.end(JSON.stringify({ schema: 'gsd-atlas.verdict/1', ok: true, data, diagnostics: [] }));
  };

interface Run {
  readonly code: Promise<number>;
  readonly out: string[];
  readonly err: string[];
}

function run(world: World, event: string, input: string | AsyncIterable<string>, extra: { clock?: Clock; launch?: () => Promise<void> } = {}): Run {
  const out: string[] = [];
  const err: string[] = [];
  const code = runHookCommand({
    event,
    stdin: typeof input === 'string' ? [input] : input,
    stdout: { write: (text) => out.push(text) },
    stderr: { write: (text) => err.push(text) },
    env: world.env,
    home: world.home,
    cwd: world.home,
    launch: () => Promise.reject(new Error('this test starts no host')),
    ...extra,
  });
  return { code, out, err };
}

test('the hook command declares origin hook and never allow-build', { skip: SKIP }, async (t) => {
  const world = makeWorld(t);
  const sent = await world.serve(answerWith(PROCEED));

  const ran = run(world, 'session-start', fixture('session-start-startup.json'));
  assert.equal(await ran.code, 0);

  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.headers['x-atlas-origin'], 'hook');
  assert.equal(sent[0]?.headers['x-atlas-allow-build'], undefined);
  assert.equal(sent[0]?.body['kind'], 'tell');
  assert.equal((sent[0]?.body['args'] as { kind?: unknown }).kind, 'session_start');

  const printed = claudeHookOutputSchema.parse(JSON.parse(ran.out.join('')));
  assert.equal(printed.hookSpecificOutput.additionalContext, PROCEED.context);
});
