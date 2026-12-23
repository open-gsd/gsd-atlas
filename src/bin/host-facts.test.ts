/**
 * The resident host and Node's data (plan 05-21): what its start loads and downloads, that a download ends with the host,
 * and that a host which lost the election downloads nothing. The release list is invented and no test uses the network.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

import { catalogFile, defaultCacheRoot, openCatalog } from '../fact-store/index.ts';
import { systemClock } from '../facts/index.ts';
import type { GrammarEngine } from '../grammar-engine/index.ts';
import { buildNodeFacts } from '../sdk/index.ts';
import { makeTempDir } from '../test-kit/index.ts';
import { serveResidentHost } from './gsd-atlas-host.ts';
import type { ResidentHost, ResidentHostOptions } from './gsd-atlas-host.ts';

const INDEX = 'https://nodejs.org/dist/index.json';
const DOCUMENT = { type: 'module', source: 'doc/api/widgets.md', modules: [{ type: 'module', name: 'widgets', textRaw: 'Widgets' }] };

/** A nodejs.org with one release, to fill the catalog from. */
const oneRelease: typeof fetch = (input) =>
  Promise.resolve(new Response(JSON.stringify(String(input) === INDEX ? [{ version: 'v24.1.0' }] : DOCUMENT)));

/** A `fetch` that never answers, and what it was asked. */
function unanswered(): { readonly fetch: typeof fetch; readonly urls: string[]; readonly signals: AbortSignal[] } {
  const urls: string[] = [];
  const signals: AbortSignal[] = [];
  return {
    urls,
    signals,
    fetch: (input, init) => {
      urls.push(String(input));
      if (init?.signal) signals.push(init.signal);
      return new Promise<Response>(() => {});
    },
  };
}

async function until(done: () => boolean, what: string): Promise<void> {
  for (let tries = 0; tries < 500; tries += 1) {
    if (done()) return;
    await delay(10);
  }
  assert.fail(`timed out waiting for ${what}`);
}

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

interface Machine {
  /** Start a resident host of this machine's one user. It is stopped when the test ends. */
  serve(over?: Partial<ResidentHostOptions>): Promise<ResidentHost>;
}

/** A user's directories, with one line of Node already in the catalog, so that a host has something to recheck. */
async function machine(t: TestContext): Promise<Machine> {
  const tmp = makeTempDir();
  const env = {
    ...process.env,
    XDG_CACHE_HOME: path.join(tmp.path, 'c'),
    XDG_CONFIG_HOME: path.join(tmp.path, 'g'),
    XDG_DATA_HOME: path.join(tmp.path, 'd'),
    XDG_STATE_HOME: path.join(tmp.path, 's'),
    XDG_RUNTIME_DIR: path.join(tmp.path, 'r'),
    GSD_ATLAS_USER_DIR: path.join(tmp.path, 'user'),
    GSD_ATLAS_STATE_DIR: undefined,
    GSD_ATLAS_STORE_DIR: undefined,
  };
  fs.mkdirSync(env.GSD_ATLAS_USER_DIR);
  fs.writeFileSync(path.join(env.GSD_ATLAS_USER_DIR, 'config.json'), JSON.stringify({ host: { hookPort: await freePort() } }));
  const catalog = await openCatalog({ file: catalogFile(defaultCacheRoot(env, os.homedir())) });
  try {
    const built = await buildNodeFacts({ catalog, clock: systemClock, linesFor: () => [24], fetch: oneRelease });
    assert.deepEqual(built.built, ['node:24.1.0']);
  } finally {
    catalog.close();
  }

  const stops: (() => Promise<void>)[] = [];
  t.after(async () => {
    for (const stop of stops) await stop();
    tmp.cleanup();
  });
  return {
    async serve(over = {}) {
      const started = await serveResidentHost({ env, home: os.homedir(), cwd: tmp.path, stderr: { write: () => true }, onStopped: () => {}, ...over });
      if (started.role === 'serving') stops.push(started.stop);
      return started;
    },
  };
}

/** An engine that loads nothing and counts what it was asked to load. */
function counting(): { loads: number; readonly wrapEngine: (built: GrammarEngine) => GrammarEngine } {
  const seen = {
    loads: 0,
    wrapEngine: (built: GrammarEngine): GrammarEngine => ({
      load: (input) => {
        seen.loads += 1;
        return built.load(input);
      },
      dispose: () => built.dispose(),
    }),
  };
  return seen;
}

test('a resident host loads the judging grammars and starts the recheck with no request from anybody', async (t) => {
  const site = unanswered();
  const engine = counting();
  const started = await (await machine(t)).serve({ fetch: site.fetch, wrapEngine: engine.wrapEngine });
  assert.equal(started.role, 'serving');
  await until(() => site.urls.length === 1 && engine.loads === 2, 'the start to load and to recheck');
  assert.deepEqual(site.urls, [INDEX]);
});

test('a download that runs when the idle time passes is aborted, and the host ends', async (t) => {
  const site = unanswered();
  let expire: (() => void) | undefined;
  let stopped = false;
  await (
    await machine(t)
  ).serve({
    fetch: site.fetch,
    onStopped: () => {
      stopped = true;
    },
    watchLifetime: (deps) => {
      expire = deps.expire;
      return { track: (work) => work(), hold: () => () => {}, stop: () => {} };
    },
  });
  await until(() => site.urls.length === 1, 'the recheck to ask');
  assert.equal(site.signals[0]?.aborted, false);

  expire?.();
  await until(() => stopped, 'the host to end');
  assert.equal(site.signals[0]?.aborted, true);
});

test('a host that lost the election downloads nothing', async (t) => {
  const user = await machine(t);
  const first = unanswered();
  assert.equal((await user.serve({ fetch: first.fetch })).role, 'serving');
  const second = unanswered();
  assert.equal((await user.serve({ fetch: second.fetch })).role, 'joined');
  await delay(200);
  assert.deepEqual(second.urls, []);
});
