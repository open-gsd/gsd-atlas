/**
 * When Node's data is downloaded, rechecked and left alone (plan 05-21). The release list and the API documents are
 * invented, and `fetch` answers from memory and counts its requests. No test uses the network.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

import { openCatalog } from '../fact-store/index.ts';
import type { Catalog } from '../fact-store/index.ts';
import { systemClock } from '../facts/index.ts';
import { FakeClock, makeTempDir } from '../test-kit/index.ts';
import { createFactsKeeper, FACTS_RECHECK_MS, NODE_DATA_PROVIDER } from './facts.ts';
import type { FactsKeeper, FactsKeeperOptions } from './facts.ts';

const INDEX = 'https://nodejs.org/dist/index.json';
const urlOf = (release: string): string => `https://nodejs.org/docs/v${release}/api/all.json`;

const DOCUMENT = {
  type: 'module',
  source: 'doc/api/widgets.md',
  modules: [
    {
      type: 'module',
      name: 'widgets',
      textRaw: 'Widgets',
      methods: [{ type: 'method', name: 'frobnicate', textRaw: '`widgets.frobnicate()`', stability: 1.1, meta: { added: ['v20.3.0'] } }],
    },
  ],
};

/** nodejs.org as the tests make it: a release list with a validator, and one document for each release. */
class Site {
  releases = ['22.1.0', '24.1.0', '25.2.0'];
  /** What a URL answers instead of its usual document. */
  readonly answers = new Map<string, () => Response | Promise<Response>>();
  readonly urls: string[] = [];
  /** The signal of each request, by its URL. */
  readonly signals = new Map<string, AbortSignal>();

  readonly fetch: typeof fetch = async (input, init) => {
    const url = String(input);
    this.urls.push(url);
    if (init?.signal) this.signals.set(url, init.signal);
    const answer = this.answers.get(url);
    if (answer !== undefined) return answer();
    const body =
      url === INDEX
        ? JSON.stringify(this.releases.map((release) => ({ version: `v${release}` })))
        : this.releases.some((release) => urlOf(release) === url)
          ? JSON.stringify(DOCUMENT)
          : undefined;
    if (body === undefined) return new Response('not found', { status: 404 });
    const etag = `"${createHash('sha256').update(body).digest('hex').slice(0, 16)}"`;
    const sent = new Headers(init?.headers).get('if-none-match');
    return sent === etag ? new Response(null, { status: 304 }) : new Response(body, { headers: { etag } });
  };
}

const never = (): Promise<Response> => new Promise<Response>(() => {});
const offline = (): Promise<Response> => Promise.reject(new TypeError('fetch failed'));

/** Wait for something a background job does. */
async function until(done: () => boolean, what: string): Promise<void> {
  for (let tries = 0; tries < 500; tries += 1) {
    if (done()) return;
    await delay(10);
  }
  assert.fail(`timed out waiting for ${what}`);
}
/** Long enough for a queued job to have run, where the test expects it to request nothing. */
const aMoment = (): Promise<void> => delay(100);

interface Kept {
  readonly file: string;
  readonly site: Site;
  readonly clock: FakeClock;
  keeper(over?: Partial<FactsKeeperOptions>): FactsKeeper;
  lines(): Promise<readonly string[]>;
  read<T>(work: (catalog: Catalog) => T): Promise<T>;
}

function kept(t: TestContext): Kept {
  const tmp = makeTempDir();
  const file = path.join(tmp.path, 'catalog', 'catalog.db');
  const site = new Site();
  const clock = new FakeClock(Date.UTC(2026, 0, 2));
  const made: FactsKeeper[] = [];
  t.after(async () => {
    for (const each of made) await each.close();
    tmp.cleanup();
  });
  const read = async <T>(work: (catalog: Catalog) => T): Promise<T> => {
    const catalog = await openCatalog({ file });
    try {
      return work(catalog);
    } finally {
      catalog.close();
    }
  };
  return {
    file,
    site,
    clock,
    read,
    lines: () => read((catalog) => catalog.sdks('node').map((sdk) => sdk.id)),
    keeper(over = {}) {
      const keeper = createFactsKeeper({ catalog: { file }, clock, disabled: false, background: false, fetch: site.fetch, ...over });
      made.push(keeper);
      return keeper;
    },
  };
}

test('the recheck is once in a day and the off switch has its own id', () => {
  assert.equal(FACTS_RECHECK_MS, 86_400_000);
  assert.equal(NODE_DATA_PROVIDER, 'nodejs-api-data');
});

test('ten wants start one build', async (t) => {
  const made = kept(t);
  const keeper = made.keeper();
  for (let call = 0; call < 10; call += 1) keeper.want('>=24');
  assert.equal(keeper.state('>=24'), 'building');
  assert.equal(await keeper.ready('>=24'), 'ready');
  assert.deepEqual(made.site.urls, [INDEX, urlOf('24.1.0'), urlOf('25.2.0')]);
  assert.deepEqual(await made.lines(), ['node:24.1.0', 'node:25.2.0']);
  assert.equal(keeper.state('>=24'), 'ready');
  assert.deepEqual(keeper.lastReport(), { built: ['node:24.1.0', 'node:25.2.0'], kept: [], failed: [] });
});

test('a range whose lines are in the catalog needs no request', async (t) => {
  const made = kept(t);
  assert.equal(await made.keeper().ready('>=24'), 'ready');
  made.site.urls.length = 0;

  const later = made.keeper();
  later.want('^24');
  assert.equal(await later.ready('>=24'), 'ready');
  await aMoment();
  assert.deepEqual(made.site.urls, []);
});

test('the ranges of two repositories are built together', async (t) => {
  const made = kept(t);
  const keeper = made.keeper();
  keeper.want('^22');
  keeper.want('^25');
  assert.equal(await keeper.ready('^25'), 'ready');
  assert.deepEqual(made.site.urls, [INDEX, urlOf('22.1.0'), urlOf('25.2.0')]);
});

test('a recheck costs one request', async (t) => {
  const made = kept(t);
  assert.equal(await made.keeper().ready('>=24'), 'ready');
  made.site.urls.length = 0;

  const keeper = made.keeper({ background: true });
  // Nothing was asked of this keeper yet: the lines the catalog holds are what it rechecks.
  await keeper.warm();
  await until(() => made.site.urls.length === 1, 'the recheck at the start');
  await aMoment();
  await made.clock.advance(FACTS_RECHECK_MS - 1);
  await aMoment();
  assert.deepEqual(made.site.urls, [INDEX]);
  await made.clock.advance(1);
  await until(() => made.site.urls.length === 2, 'the recheck after a day');
  await aMoment();
  assert.deepEqual(made.site.urls, [INDEX, INDEX]);
});

test('with nothing wanted and nothing held a recheck requests nothing', async (t) => {
  const made = kept(t);
  const keeper = made.keeper({ background: true });
  await keeper.warm();
  await made.clock.advance(FACTS_RECHECK_MS * 2);
  await aMoment();
  assert.deepEqual(made.site.urls, []);
  // A want after that is answered as ever.
  assert.equal(await keeper.ready('^24'), 'ready');
});

test('a keeper that stays in the background rechecks only after it was warmed', async (t) => {
  const made = kept(t);
  assert.equal(await made.keeper().ready('^24'), 'ready');
  made.site.urls.length = 0;
  made.keeper();
  const quiet = made.keeper();
  await quiet.warm();
  await made.clock.advance(FACTS_RECHECK_MS * 2);
  await aMoment();
  assert.deepEqual(made.site.urls, []);
});

test('waiting for facts never repeats a failed build', async (t) => {
  const made = kept(t);
  made.site.answers.set(INDEX, offline);
  const keeper = made.keeper();
  assert.equal(await keeper.ready('^24'), 'missing');
  assert.equal(made.site.urls.length, 1);
  made.site.answers.clear();

  assert.equal(await keeper.ready('^24'), 'missing');
  keeper.want('^24');
  await aMoment();
  assert.equal(made.site.urls.length, 1);
  assert.equal(keeper.state('^24'), 'missing');
  assert.deepEqual(keeper.lastReport(), { built: [], kept: [], failed: [{ source: INDEX, reason: 'offline' }] });
});

test('a failed build is tried again by a refresh', async (t) => {
  const made = kept(t);
  made.site.answers.set(urlOf('24.1.0'), offline);
  const keeper = made.keeper();
  assert.equal(await keeper.ready('>=24'), 'missing');
  // One source failed: the other line was written all the same.
  assert.deepEqual(keeper.lastReport(), { built: ['node:25.2.0'], kept: [], failed: [{ source: urlOf('24.1.0'), reason: 'offline' }] });
  made.site.answers.clear();

  assert.deepEqual(await keeper.refresh(), { built: ['node:24.1.0'], kept: ['node:25.2.0'], failed: [] });
  assert.equal(keeper.state('>=24'), 'ready');
});

test('a failed build is tried again by the next recheck', async (t) => {
  const made = kept(t);
  made.site.answers.set(INDEX, offline);
  const keeper = made.keeper({ background: true });
  await keeper.warm();
  assert.equal(await keeper.ready('^24'), 'missing');
  made.site.answers.clear();
  await made.clock.advance(FACTS_RECHECK_MS);
  await until(() => keeper.state('^24') === 'ready', 'the recheck to build');
  assert.deepEqual(await made.lines(), ['node:24.1.0']);
});

test('the off switch stops every request', async (t) => {
  const made = kept(t);
  const keeper = made.keeper({ disabled: true, background: true });
  keeper.want('>=24');
  await keeper.warm();
  assert.equal(await keeper.ready('>=24'), 'off');
  assert.deepEqual(await keeper.refresh(), { off: true });
  await made.clock.advance(FACTS_RECHECK_MS * 2);
  await aMoment();
  assert.equal(keeper.state('>=24'), 'off');
  assert.deepEqual(made.site.urls, []);
});

test('ten waits at once start one build', async (t) => {
  const made = kept(t);
  const keeper = made.keeper();
  const answers = await Promise.all(Array.from({ length: 10 }, () => keeper.ready('^24')));
  assert.deepEqual(answers, Array.from({ length: 10 }, () => 'ready'));
  assert.deepEqual(made.site.urls, [INDEX, urlOf('24.1.0')]);
});

test('waiting for facts joins the build that runs', async (t) => {
  const made = kept(t);
  let answer!: () => void;
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  made.site.answers.set(urlOf('24.1.0'), async () => {
    await held;
    return new Response(JSON.stringify(DOCUMENT));
  });
  const keeper = made.keeper();
  keeper.want('^24');
  await until(() => made.site.urls.length === 2, 'the document to be asked for');
  let ended: string | undefined;
  const waiting = keeper.ready('^24').then((state) => (ended = state));
  await aMoment();
  assert.equal(ended, undefined);
  answer();
  assert.equal(await waiting, 'ready');
  assert.equal(made.site.urls.length, 2);
});

test('a close aborts the build and leaves whole lines', async (t) => {
  const made = kept(t);
  made.site.answers.set(urlOf('25.2.0'), never);
  const keeper = made.keeper();
  keeper.want('>=24');
  await until(() => made.site.urls.length === 3, 'the second document to be asked for');
  await keeper.close();
  assert.equal(made.site.signals.get(urlOf('25.2.0'))?.aborted, true);
  assert.deepEqual(await made.lines(), ['node:24.1.0']);
  keeper.want('^22');
  await aMoment();
  assert.equal(made.site.urls.length, 3);
});

test('the recheck timer does not keep a process alive', async (t) => {
  const made = kept(t);
  const timers = (): number => process.getActiveResourcesInfo().filter((kind) => kind === 'Timeout').length;
  const before = timers();
  const keeper = made.keeper({ background: true, clock: systemClock });
  await keeper.warm();
  await aMoment();
  assert.equal(timers(), before);
});

test('a catalog that can not be written is a failure of the build, not a throw', async (t) => {
  const made = kept(t);
  // The catalog's folder is a file, so there is nowhere to open a database.
  fs.writeFileSync(path.dirname(made.file), 'in the way');
  const keeper = made.keeper();
  const failed = { built: [], kept: [], failed: [{ source: 'the SDK catalog', reason: 'catalog_unavailable' }] };
  assert.equal(await keeper.ready('^24'), 'missing');
  assert.deepEqual(keeper.lastReport(), failed);
  assert.deepEqual(await keeper.refresh(), failed);
  assert.deepEqual(made.site.urls, []);
});

/** A file that is no database, where the catalog belongs. */
function damage(file: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const leftover of ['-wal', '-shm']) fs.rmSync(`${file}${leftover}`, { force: true });
  fs.writeFileSync(file, 'this is not a database\n'.repeat(200));
}

test('a refresh builds a damaged catalog anew', async (t) => {
  const made = kept(t);
  damage(made.file);
  const keeper = made.keeper();
  assert.equal(await keeper.ready('^24'), 'missing');
  assert.equal(fs.readFileSync(made.file, 'utf8').startsWith('this is not a database'), true, 'only a refresh removes it');

  assert.deepEqual(await keeper.refresh(), { built: ['node:24.1.0'], kept: [], failed: [] });
  assert.deepEqual(await made.lines(), ['node:24.1.0']);
  assert.equal(keeper.state('^24'), 'ready');
});

test('a refresh leaves the catalog of a newer Atlas as it is', async (t) => {
  const made = kept(t);
  assert.equal(await made.keeper().ready('^24'), 'ready');
  const whole = fs.readFileSync(made.file);
  // The schema version is the four bytes at offset 60 of the header.
  whole.writeUInt32BE(99, 60);
  fs.writeFileSync(made.file, whole);
  made.site.urls.length = 0;

  const keeper = made.keeper();
  keeper.want('^22');
  const report = await keeper.refresh();
  assert.deepEqual(report, { built: [], kept: [], failed: [{ source: 'the SDK catalog', reason: 'catalog_unavailable' }] });
  assert.deepEqual(fs.readFileSync(made.file), whole);
  assert.deepEqual(made.site.urls, []);
});

test('a refresh leaves a catalog it is not allowed to read', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const made = kept(t);
  assert.equal(await made.keeper().ready('^24'), 'ready');
  const whole = fs.readFileSync(made.file);
  fs.chmodSync(made.file, 0o000);
  t.after(() => fs.chmodSync(made.file, 0o600));
  made.site.urls.length = 0;

  const keeper = made.keeper();
  keeper.want('^22');
  const report = await keeper.refresh();
  assert.ok('failed' in report);
  assert.deepEqual(report.failed, [{ source: 'the SDK catalog', reason: 'catalog_unavailable' }]);
  fs.chmodSync(made.file, 0o600);
  assert.deepEqual(fs.readFileSync(made.file), whole);
});
