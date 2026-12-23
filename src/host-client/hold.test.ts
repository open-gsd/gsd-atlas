/**
 * The client side of a hold (FOUND-02, FOUND-04, D-21) against real sockets: a host that is not there yet, one that
 * has closed, one that refuses or is older, a socket in a folder of another user, and `stop()`. It asks again after
 * `retryMs`, which is 20 here and 30 seconds in the MCP server.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';

import { pollUntil } from '../../scripts/test-helpers/child-lines.ts';
import { PROTOCOL_VERSION, okEnvelope } from '../facts/index.ts';
import { ensureTokens, hostPaths, readToken, serveHostSocket } from '../host-transport/index.ts';
import type { HostPaths, HostSocketServer } from '../host-transport/index.ts';
import { makeTempDir } from '../test-kit/index.ts';
import { holdResidentHost } from './hold.ts';

const SKIP = process.platform === 'win32' ? 'the host has no socket on Windows yet' : false;
const RETRY_MS = 20;
/** Long enough for several more requests, had one been coming. */
const SEVERAL_RETRIES_MS = 10 * RETRY_MS;
/** Test-only ceiling, so that a hold which never comes fails its case and does not hang it. */
const CEILING_MS = 10_000;

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface Holds {
  readonly server: HostSocketServer;
  /** Holds that have begun. */
  begun(): number;
  /** Holds that have ended. */
  ended(): number;
}

interface Asked {
  readonly method: string | undefined;
  readonly url: string | undefined;
  readonly authorization: string | undefined;
}

interface Raw {
  /** Every request the hand-made server got. */
  readonly asked: readonly Asked[];
  connections(): number;
}

interface World {
  readonly root: string;
  readonly paths: HostPaths;
  /** Start a hold that is stopped in cleanup. It asks again after `RETRY_MS` unless `options` say otherwise. */
  hold(options?: { readonly retryMs?: number }): { stop(): void };
  /** Serve the socket as the resident host does. */
  serve(): Promise<Holds>;
  /**
   * Serve the socket with a hand-made server, after making the socket's folder and both token files. It answers each
   * request with the next of `statuses`, and once they are used up with a 200 that stays open.
   */
  serveRaw(statuses?: readonly number[]): Promise<Raw>;
}

function makeWorld(t: TestContext): World {
  const tmp = makeTempDir();
  const paths = hostPaths({ cacheRoot: tmp.path, majorVersion: 1, platform: process.platform, tmpDir: tmp.path });
  const stops: Array<() => unknown> = [];
  t.after(async () => {
    // The holds first: registered last, they are stopped before the servers they ask are closed.
    for (const stop of stops.reverse()) await stop();
    tmp.cleanup();
  });
  return {
    root: tmp.path,
    paths,
    hold(options = { retryMs: RETRY_MS }) {
      const hold = holdResidentHost({ paths, ...options });
      stops.push(() => hold.stop());
      return hold;
    },
    async serve() {
      let begun = 0;
      let ended = 0;
      const server = await serveHostSocket({
        paths,
        build: '9.9.9-test',
        protocol: PROTOCOL_VERSION,
        onDrain: () => {},
        handle: async () => okEnvelope('test/pong@1', {}),
        onHold: () => {
          begun += 1;
          return () => {
            ended += 1;
          };
        },
      });
      stops.unshift(() => server.close());
      return { server, begun: () => begun, ended: () => ended };
    },
    async serveRaw(statuses = []) {
      ensureTokens(paths);
      fs.mkdirSync(path.dirname(paths.socket), { recursive: true, mode: 0o700 });
      const asked: Asked[] = [];
      let connections = 0;
      const server = http.createServer((incoming, response) => {
        asked.push({ method: incoming.method, url: incoming.url, authorization: incoming.headers.authorization });
        const status = statuses[asked.length - 1];
        response.writeHead(status ?? 200);
        if (status === undefined) response.flushHeaders();
        else response.end();
      });
      server.on('connection', () => (connections += 1));
      await new Promise<void>((resolve) => server.listen(paths.socket, resolve));
      stops.unshift(() => {
        const done = new Promise<void>((resolve) => server.close(() => resolve()));
        server.closeAllConnections();
        return done;
      });
      return { asked, connections: () => connections };
    },
  };
}

const holdRequest = (paths: HostPaths): Asked => ({ method: 'GET', url: '/v1/hold', authorization: `Bearer ${String(readToken(paths.clientToken))}` });

describe('holding the resident host', () => {
  it('creates nothing where there is no host directory', { skip: SKIP }, async (t) => {
    const w = makeWorld(t);
    w.hold();
    await pause(SEVERAL_RETRIES_MS);
    assert.deepEqual(fs.readdirSync(w.root), []);
  });

  it('joins a host that starts later, and after that host closed the next one', { skip: SKIP }, async (t) => {
    const w = makeWorld(t);
    w.hold();
    await pause(SEVERAL_RETRIES_MS);

    const first = await w.serve();
    await pollUntil(CEILING_MS, 'the hold to reach a host that started later', () => first.begun() === 1);
    await first.server.close();
    await pollUntil(CEILING_MS, 'the closed host to release the hold', () => first.ended() === 1);

    const next = await w.serve();
    await pollUntil(CEILING_MS, 'the hold to reach the next host', () => next.begun() === 1);
  });

  it('asks again after a 404 from an older host, a 401 and a 503 from a stopping one', { skip: SKIP }, async (t) => {
    const w = makeWorld(t);
    const host = await w.serveRaw([404, 401, 503]);
    w.hold();

    await pollUntil(CEILING_MS, 'a fourth request', () => host.asked.length >= 4);
    // The fourth was answered 200 and stays open, so no other follows it.
    await pause(SEVERAL_RETRIES_MS);
    assert.deepEqual(host.asked, Array.from({ length: 4 }, () => holdRequest(w.paths)));
  });

  it('leaves its pause between two requests', { skip: SKIP }, async (t) => {
    const w = makeWorld(t);
    const host = await w.serveRaw(Array.from({ length: 1_000 }, () => 404));
    const retryMs = 200;
    const from = performance.now();
    w.hold({ retryMs });
    await pollUntil(CEILING_MS, 'four requests', () => host.asked.length >= 4);
    // A busy machine makes the pauses longer, never shorter, so only the lower bound is checked. The tenth is for the timer's rounding.
    const took = performance.now() - from;
    assert.ok(took >= 3 * retryMs * 0.9, `four requests, so three pauses, took ${String(took)} ms`);
  });

  it('without a pause given, does not ask again soon', { skip: SKIP }, async (t) => {
    const w = makeWorld(t);
    const host = await w.serveRaw(Array.from({ length: 1_000 }, () => 404));
    w.hold({});
    await pollUntil(CEILING_MS, 'a refused request', () => host.asked.length >= 1);
    await pause(SEVERAL_RETRIES_MS);
    assert.equal(host.asked.length, 1);
  });

  it('stop() closes the connection, and nothing is asked afterwards', { skip: SKIP }, async (t) => {
    const w = makeWorld(t);
    const host = await w.serve();
    const hold = w.hold();
    await pollUntil(CEILING_MS, 'the hold to begin', () => host.begun() === 1);

    hold.stop();
    await pollUntil(CEILING_MS, 'the host to see the hold end', () => host.ended() === 1);
    await pause(SEVERAL_RETRIES_MS);
    assert.equal(host.begun(), 1);
  });

  it('stop() between two requests keeps the next one from being sent', { skip: SKIP }, async (t) => {
    const w = makeWorld(t);
    const host = await w.serveRaw(Array.from({ length: 1_000 }, () => 404));
    const hold = w.hold();
    await pollUntil(CEILING_MS, 'a refused request', () => host.asked.length >= 2);

    hold.stop();
    // A request that was already on its way may still arrive.
    await pause(SEVERAL_RETRIES_MS);
    const asked = host.asked.length;
    await pause(SEVERAL_RETRIES_MS);
    assert.equal(host.asked.length, asked);
  });

  // T-04-70. No skip condition: it needs no second user and no root, only a `process.getuid` that answers as one.
  it('a host socket in a folder of another user gets no connection', async (t) => {
    const w = makeWorld(t);
    const host = await w.serveRaw();
    const real = process.getuid;
    assert.ok(real !== undefined, 'this system has user ids');
    let looks = 0;
    // Every later case in this file needs the real one, also when this case fails.
    t.after(() => {
      process.getuid = real;
    });
    process.getuid = () => {
      looks += 1;
      return real() + 1;
    };
    w.hold();

    await pollUntil(CEILING_MS, 'three looks at the folder, or a connection', () => looks >= 3 || host.connections() > 0);
    assert.equal(host.connections(), 0, 'the server got a connection from a folder of another user');

    // The same hold reaches the same server once the folder is this user's: only its owner kept the hold away.
    process.getuid = real;
    await pollUntil(CEILING_MS, 'the hold to reach the server', () => host.asked.length > 0);
    assert.deepEqual(host.asked, [holdRequest(w.paths)]);
  });
});
