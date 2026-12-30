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

import { blockTestDownloads } from '../../scripts/test-helpers/no-downloads.ts';
import { catalogFile, openCatalog } from '../fact-store/index.ts';
import type { Catalog } from '../fact-store/index.ts';
import { PROTOCOL_VERSION, systemClock } from '../facts/index.ts';
import type { Envelope } from '../facts/index.ts';
import { createGrammarEngine } from '../grammar-engine/index.ts';
import type { GrammarEngine } from '../grammar-engine/index.ts';
import type { Verdict, VerdictBreak } from '../guide/index.ts';
import type { ProfileReading } from '../rulebook/index.ts';
import { FakeClock, makeTempDir } from '../test-kit/index.ts';
import type { CheckResult } from './check.ts';
import { createFactsKeeper, FACTS_RECHECK_MS, NODE_DATA_PROVIDER } from './facts.ts';
import type { FactsKeeper, FactsKeeperOptions } from './facts.ts';
import { makeWorld, writeFiles } from './harness.test.ts';
import type { World } from './harness.test.ts';
import type { Host, HostOptions, HostOrigin } from './index.ts';
import { WARM_WAIT_MS } from './warm.ts';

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

test('lines that an earlier parser read are built again by a host that does not stay', async (t) => {
  const made = kept(t);
  assert.equal(await made.keeper().ready('^24'), 'ready');
  await made.read((catalog) => {
    for (const sdk of catalog.sdks('node')) catalog.replaceSdk({ ...sdk, parser: 0 }, []);
  });
  made.site.urls.length = 0;

  assert.equal(await made.keeper().ready('^24'), 'ready');
  assert.deepEqual(made.site.urls, [INDEX, urlOf('24.1.0'), urlOf('25.2.0')]);
});

test('the ranges of two repositories are built together', async (t) => {
  const made = kept(t);
  const keeper = made.keeper();
  keeper.want('^22');
  keeper.want('^25');
  assert.equal(await keeper.ready('^25'), 'ready');
  assert.deepEqual(made.site.urls, [INDEX, urlOf('22.1.0'), urlOf('24.1.0'), urlOf('25.2.0')]);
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
  assert.deepEqual(await made.lines(), ['node:24.1.0', 'node:25.2.0']);
});

test('the off switch stops every request', async (t) => {
  const made = kept(t);
  const keeper = made.keeper({ disabled: true, background: true });
  keeper.want('>=24');
  await keeper.warm();
  assert.equal(await keeper.ready('>=24'), 'off');
  assert.deepEqual(await keeper.refresh(), { off: true, repaired: false, built: [], kept: [], failed: [] });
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
  assert.deepEqual(made.site.urls, [INDEX, urlOf('24.1.0'), urlOf('25.2.0')]);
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
  assert.equal(made.site.urls.length, 3);
});

test('a machine that holds only the lines of a closed range fetches the newer ones', async (t) => {
  const made = kept(t);
  assert.equal(await made.keeper().ready('>=24'), 'ready');
  // As an earlier Atlas left the catalog for `^24`: the release list and line 24 alone.
  await made.read((catalog) => catalog.removeSdk('node:25.2.0'));
  made.site.urls.length = 0;

  const keeper = made.keeper();
  await keeper.warm();
  assert.equal(keeper.state('^24'), 'missing');
  assert.equal(await keeper.ready('^24'), 'ready');
  assert.deepEqual(made.site.urls, [INDEX, urlOf('25.2.0')]);
  assert.equal(keeper.state('^24'), 'ready');
});

test('a newer line that can not be read leaves a closed range missing, and its own line is kept', async (t) => {
  const made = kept(t);
  made.site.answers.set(urlOf('25.2.0'), offline);
  const keeper = made.keeper();
  assert.equal(await keeper.ready('^24'), 'missing');
  assert.deepEqual(keeper.lastReport(), { built: ['node:24.1.0'], kept: [], failed: [{ source: urlOf('25.2.0'), reason: 'offline' }] });
  assert.deepEqual(await made.lines(), ['node:24.1.0']);
});

test('the line below a range is read last, and a range is ready without it', async (t) => {
  const made = kept(t);
  made.site.releases = ['20.1.0', '22.1.0', '24.1.0', '25.2.0'];
  made.site.answers.set(urlOf('20.1.0'), offline);
  const keeper = made.keeper();
  assert.equal(await keeper.ready('^24'), 'ready');
  await until(() => keeper.lastReport()?.failed.length === 1, 'the older line to have had its try');
  assert.deepEqual(made.site.urls, [INDEX, urlOf('24.1.0'), urlOf('25.2.0'), urlOf('20.1.0')]);
  assert.deepEqual(keeper.lastReport(), {
    built: ['node:24.1.0', 'node:25.2.0'],
    kept: [],
    failed: [{ source: urlOf('20.1.0'), reason: 'offline' }],
  });

  // The range has what it needs, so no want starts a request for the older line alone.
  made.site.urls.length = 0;
  keeper.want('^24');
  await aMoment();
  assert.deepEqual(made.site.urls, []);

  made.site.answers.clear();
  assert.deepEqual(await keeper.refresh(), { built: ['node:20.1.0'], kept: ['node:24.1.0', 'node:25.2.0'], failed: [] });
  assert.deepEqual(made.site.urls, [INDEX, urlOf('20.1.0')]);
  assert.deepEqual([...(await made.lines())].sort(), ['node:20.1.0', 'node:24.1.0', 'node:25.2.0']);

  // With two ranges wanted together, every line a verdict needs comes before the older one.
  const both = kept(t);
  both.site.releases = made.site.releases;
  const two = both.keeper();
  two.want('>=22');
  two.want('^24');
  assert.equal(await two.ready('>=22'), 'ready');
  await until(() => both.site.urls.length === 5, 'the older line to be asked for');
  assert.deepEqual(both.site.urls, [INDEX, urlOf('22.1.0'), urlOf('24.1.0'), urlOf('25.2.0'), urlOf('20.1.0')]);
});

test('a range is ready while the line below it is still being read', async (t) => {
  const made = kept(t);
  made.site.releases = ['20.1.0', '22.1.0', '24.1.0', '25.2.0'];
  made.site.answers.set(urlOf('20.1.0'), never);
  const keeper = made.keeper();
  assert.equal(await keeper.ready('^24'), 'ready');
  assert.equal(keeper.state('^24'), 'ready');
  await until(() => made.site.urls.length === 4, 'the older line to be asked for');
  assert.deepEqual(made.site.urls, [INDEX, urlOf('24.1.0'), urlOf('25.2.0'), urlOf('20.1.0')]);
  assert.equal(await keeper.ready('^24'), 'ready');

  // A keeper that finds every needed line stored asks for nothing and waits for nothing.
  made.site.urls.length = 0;
  assert.equal(await made.keeper().ready('^24'), 'ready');
  assert.deepEqual(made.site.urls, []);
});

test('a range whose needed line failed is missing while the line below it is still being read', async (t) => {
  const made = kept(t);
  made.site.releases = ['20.1.0', '22.1.0', '24.1.0', '25.2.0'];
  made.site.answers.set(urlOf('25.2.0'), offline);
  made.site.answers.set(urlOf('20.1.0'), never);
  const keeper = made.keeper();
  assert.equal(await keeper.ready('^24'), 'missing');
  assert.equal(keeper.state('^24'), 'missing');
  assert.deepEqual(keeper.lastReport()?.failed, [{ source: urlOf('25.2.0'), reason: 'offline' }]);
  // Asked again while the older line is still out: the answer does not wait for it either.
  assert.equal(await keeper.ready('^24'), 'missing');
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

  assert.deepEqual(await keeper.refresh(), { built: ['node:24.1.0', 'node:25.2.0'], kept: [], failed: [] });
  assert.deepEqual(await made.lines(), ['node:24.1.0', 'node:25.2.0']);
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
  made.site.urls.length = 0;

  fs.chmodSync(made.file, 0o000);
  try {
    const keeper = made.keeper();
    keeper.want('^22');
    const report = await keeper.refresh();
    assert.ok('failed' in report);
    assert.deepEqual(report.failed, [{ source: 'the SDK catalog', reason: 'catalog_unavailable' }]);
  } finally {
    fs.chmodSync(made.file, 0o600);
  }
  assert.deepEqual(fs.readFileSync(made.file), whole);
});

// ---------------------------------------------------------------------------------------------
// What starts a build in a host.

const PROJECT = {
  'package.json': `${JSON.stringify({ name: 'demo', type: 'module', engines: { node: '>=24.0.0' } })}\n`,
  'src/greet.js': "export const greeting = 'hi';\n",
};

interface Served {
  readonly world: World;
  readonly site: Site;
}

/** A host over a small project, with the built-in grammars, a session ledger and the fake nodejs.org. */
async function served(t: TestContext, over: Partial<HostOptions> = {}): Promise<Served> {
  const site = new Site();
  const tmp = makeTempDir();
  t.after(() => tmp.cleanup());
  const roots = {
    repoRoot: tmp.path,
    userDir: path.join(tmp.path, 'user'),
    builtinDir: path.resolve(import.meta.dirname, '..', '..', 'modules'),
    npmRoots: [],
  };
  const world = await makeWorld(t, { files: PROJECT, host: { roots, stateDir: path.join(tmp.path, 'state'), fetch: site.fetch, ...over } });
  return { world, site };
}

const send = (host: Host, kind: string, args: unknown, origin: HostOrigin = 'cli'): Promise<Envelope> =>
  host.handle({ protocol: PROTOCOL_VERSION, kind, args }, { origin, allowBuild: false });

/** Confirm the profile through a host that downloads nothing, as if it had been confirmed before. */
async function confirmedBefore(world: World): Promise<void> {
  const quiet = world.anotherHost({ fetch: undefined });
  const preview = await send(quiet, 'profile_preview', { repo: world.repo.dir });
  assert.equal(preview.ok, true, JSON.stringify(preview.diagnostics));
  const { sha256 } = preview.data as { sha256: string };
  const confirmed = await send(quiet, 'profile_confirm', { repo: world.repo.dir, sha256, human_id: 'reviewer' });
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed.diagnostics));
}

const sessionIn = (worktree: string): object => ({ surface: 'test', session_id: 'one', caller: 'agent', worktree });
const sessionStart = (worktree: string): object => ({ kind: 'session_start', id: 'start-1', session: sessionIn(worktree) });
const writeEvent = (worktree: string): object => ({
  kind: 'before_action',
  id: 'write-1',
  action: 'write',
  paths: ['src/greet.js'],
  proposed_content: "import { frobnicate } from 'node:widgets';\nexport const greeting = frobnicate();\n",
  session: sessionIn(worktree),
});

interface Told {
  readonly kind: string;
  readonly unchecked?: readonly { readonly rule_id: string; readonly reason: string }[];
}

test('the first event in a confirmed repository starts the download', async (t) => {
  const { world, site } = await served(t);
  site.answers.set(INDEX, never);
  await confirmedBefore(world);

  const reply = await send(world.host, 'tell', sessionStart(world.repo.dir), 'hook');
  assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
  await until(() => site.urls.length === 1, 'the release list to be asked for');
});

test('an edit does not wait for the download and leaves the Node rules unchecked', async (t) => {
  const { world, site } = await served(t);
  site.answers.set(INDEX, never);
  await confirmedBefore(world);

  const reply = await send(world.host, 'tell', writeEvent(world.repo.dir), 'hook');
  assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
  const verdict = reply.data as Told;
  assert.equal(verdict.kind, 'proceed');
  assert.ok(verdict.unchecked?.some((each) => each.reason === 'sdk_facts_missing'), JSON.stringify(verdict.unchecked));
  await until(() => site.urls.length === 1, 'the release list to be asked for');
});

test('an event in an unconfirmed repository requests nothing', async (t) => {
  const { world, site } = await served(t);
  assert.equal((await send(world.host, 'tell', writeEvent(world.repo.dir), 'hook')).ok, true);
  await aMoment();
  assert.deepEqual(site.urls, []);
});

test('a refresh by a person waits and reports each source', async (t) => {
  const { world, site } = await served(t);
  await confirmedBefore(world);
  site.answers.set(urlOf('24.1.0'), offline);

  const reply = await send(world.host, 'rules_refresh', { repo: world.repo.dir });
  assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
  assert.equal(reply.schema, 'gsd-atlas.rules-refresh/1');
  assert.deepEqual(reply.data, { built: ['node:25.2.0'], kept: [], failed: [{ source: urlOf('24.1.0'), reason: 'offline' }] });

  site.answers.clear();
  const again = await send(world.host, 'rules_refresh', { cwd: world.repo.dir });
  assert.deepEqual(again.data, { built: ['node:24.1.0'], kept: ['node:25.2.0'], failed: [] });
});

test('a refresh of a folder that is no repository is refused', async (t) => {
  const { world, site } = await served(t);
  const outside = makeTempDir();
  t.after(() => outside.cleanup());
  const reply = await send(world.host, 'rules_refresh', { repo: outside.path });
  assert.deepEqual(reply.diagnostics.map((entry) => entry.code), ['not_a_repo']);
  assert.deepEqual(site.urls, []);
});

test('an agent cannot start a refresh', async (t) => {
  const { world, site } = await served(t);
  await confirmedBefore(world);
  for (const origin of ['mcp', 'hook'] as const) {
    const reply = await send(world.host, 'rules_refresh', { repo: world.repo.dir }, origin);
    assert.equal(reply.ok, false);
    assert.deepEqual(reply.diagnostics.map((entry) => entry.code), ['not_permitted']);
  }
  await aMoment();
  assert.deepEqual(site.urls, []);
});

test('a host of a user who turned the download off requests nothing', async (t) => {
  const { world, site } = await served(t, { config: { providers: { disabled: [NODE_DATA_PROVIDER] } } });
  await confirmedBefore(world);
  assert.equal((await send(world.host, 'tell', writeEvent(world.repo.dir), 'hook')).ok, true);
  const reply = await send(world.host, 'rules_refresh', { repo: world.repo.dir });
  assert.deepEqual(reply.data, { off: true, built: [], kept: [], failed: [] });
  await aMoment();
  assert.deepEqual(site.urls, []);
});

test('a host whose user settings could not be read requests nothing', async (t) => {
  const { world, site } = await served(t, { configIgnored: true });
  await confirmedBefore(world);
  assert.equal((await send(world.host, 'tell', writeEvent(world.repo.dir), 'hook')).ok, true);
  const reply = await send(world.host, 'rules_refresh', { repo: world.repo.dir });
  assert.deepEqual(reply.data, { off: true, built: [], kept: [], failed: [] });
  await aMoment();
  assert.deepEqual(site.urls, []);
});

test('a host that does not stay sets no recheck', async (t) => {
  const clock = new FakeClock(Date.UTC(2026, 0, 2));
  const { world, site } = await served(t, { clock, background: false });
  await confirmedBefore(world);
  assert.equal((await send(world.host, 'rules_refresh', { repo: world.repo.dir })).ok, true);
  site.urls.length = 0;
  await clock.advance(FACTS_RECHECK_MS * 2);
  await aMoment();
  assert.deepEqual(site.urls, []);
});

/**
 * The invented module as each line's document has it. `frobnicate` is experimental from line 24 on and `settle` up to
 * it, so line 25 calls only `settle` stable, and line 25 has one function more.
 */
function widgetsOf(release: string): string {
  const line = release.split('.', 1)[0];
  const method = (name: string, stability: number, added: string): object => ({
    type: 'method',
    name,
    textRaw: `\`widgets.${name}()\``,
    stability,
    meta: { added: [added] },
  });
  const methods = [
    method('frobnicate', line === '22' ? 2 : 1, 'v20.3.0'),
    method('settle', line === '25' ? 2 : 1, 'v20.3.0'),
    ...(line === '25' ? [method('lately', 2, 'v25.1.0')] : []),
  ];
  return JSON.stringify({ ...DOCUMENT, modules: [{ type: 'module', name: 'widgets', textRaw: 'Widgets', methods }] });
}

/** `package.json` promises `range`, and a person confirms the profile and commits it. */
async function promises(world: World, range: string): Promise<void> {
  world.repo.write('package.json', `${JSON.stringify({ name: 'demo', type: 'module', engines: { node: range } })}\n`);
  await confirmedBefore(world);
  await world.repo.commitAll(`promise ${range}`);
}

const NEW_USES = "import { frobnicate, lately, settle } from 'node:widgets';\nexport const greeting = frobnicate() + lately() + settle();\n";

/** What a verdict says: each break and each advice with its statements and their sources, and the rules that lack facts. */
function saidBy(verdict: Verdict, unchecked: readonly { readonly rule_id: string; readonly reason: string }[]) {
  const breaks = verdict.kind === 'proceed' ? [] : [verdict, ...(verdict.more_breaks ?? [])];
  const said = (found: readonly VerdictBreak[]) =>
    found
      .map(({ rule, facts }) => ({ rule: rule.id, facts: facts.map(({ statement, citation }) => [statement, citation.url]) }))
      .sort((a, b) => a.rule.localeCompare(b.rule));
  return {
    breaks: said(breaks),
    advice: said(verdict.advice ?? []),
    missing: unchecked.filter(({ reason }) => reason === 'sdk_facts_missing'),
  };
}

test('machines with other Node lines say the same of a closed range, in an edit and in a check', async (t) => {
  const machine = async (): Promise<Served> => {
    const made = await served(t);
    for (const release of made.site.releases) made.site.answers.set(urlOf(release), () => new Response(widgetsOf(release)));
    return made;
  };
  // One machine holds nothing. The other's repository promised an open range before, so it holds line 22 too.
  const empty = await machine();
  await promises(empty.world, '^24.0.0');
  const full = await machine();
  await promises(full.world, '>=22.0.0');
  assert.equal((await send(full.world.host, 'rules_refresh', { repo: full.world.repo.dir })).ok, true);
  await promises(full.world, '^24.0.0');

  const answers = [];
  for (const { world } of [empty, full]) {
    world.repo.write('src/greet.js', NEW_USES);
    const checked = await send(world.host, 'check', { repo: world.repo.dir });
    assert.equal(checked.ok, true, JSON.stringify(checked.diagnostics));
    const result = checked.data as CheckResult;
    world.repo.write('src/greet.js', PROJECT['src/greet.js']);
    const told = await send(world.host, 'tell', { ...writeEvent(world.repo.dir), proposed_content: NEW_USES }, 'hook');
    assert.equal(told.ok, true, JSON.stringify(told.diagnostics));
    const verdict = told.data as Verdict;
    answers.push(saidBy(result.verdict, result.unchecked), saidBy(verdict, verdict.unchecked ?? []));
  }

  const [first, ...others] = answers;
  assert.deepEqual(first?.missing, []);
  assert.deepEqual(first?.breaks.map(({ rule }) => rule), ['atlas/api-availability', 'atlas/experimental-api']);
  assert.match(String(first?.breaks[0]?.facts[0]?.[0]), /widgets#lately.*missing in 24\.x/);
  assert.match(String(first?.breaks[1]?.facts[0]?.[0]), /widgets#frobnicate/);
  assert.equal(first?.breaks[1]?.facts[0]?.[1], urlOf('24.1.0'));
  // What a newer line calls stable is advice that says since which line (D-62).
  assert.deepEqual(first?.advice.map(({ rule }) => rule), ['atlas/experimental-api']);
  const [level, stable] = first?.advice[0]?.facts ?? [];
  assert.match(String(level?.[0]), /widgets#settle/);
  assert.equal(level?.[1], urlOf('24.1.0'));
  assert.match(String(stable?.[0]), /25 on, .*widgets#settle is stable/);
  assert.equal(stable?.[1], urlOf('25.2.0'));
  for (const other of others) assert.deepEqual(other, first);
});

// ---------------------------------------------------------------------------------------------
// The TypeScript facts of what a repository installed (plan 05-23). The compiler and the type package are invented.

/** A repository folder with an invented compiler and one type package in `node_modules`. */
function installedProject(t: TestContext) {
  const tmp = makeTempDir();
  t.after(() => tmp.cleanup());
  const write = (file: string, text: string): void => {
    fs.mkdirSync(path.dirname(path.join(tmp.path, file)), { recursive: true });
    fs.writeFileSync(path.join(tmp.path, file), text);
  };
  const widgets = (version: string): void => {
    write('node_modules/@types/widgets/package.json', JSON.stringify({ name: '@types/widgets', version }));
    write('node_modules/@types/widgets/index.d.ts', '/** @deprecated */\nexport function spin(): void;\n');
  };
  write('node_modules/typescript/package.json', JSON.stringify({ name: 'typescript', version: '6.0.9' }));
  write('node_modules/typescript/lib/lib.es5.d.ts', 'declare function frobText(text: string): string;\n');
  widgets('1.2.3');
  return { repo: { worktree: tmp.path }, widgets };
}

const CONFIRMED = {
  status: 'confirmed',
  advising_only: false,
  profile: { 'language-levels': { typescript: { declared: null, installed: '6.0.9', target: null, lib: ['ES5'] } } },
} as unknown as ProfileReading;

const UNCONFIRMED: ProfileReading = { status: 'unconfirmed', advising_only: true, reason: 'no_concept' };

/** The versions in SDK ids, without the hash of their content. */
const versions = (ids: readonly string[] | null): readonly string[] => (ids ?? []).map((id) => id.replace(/~.*$/, ''));

test('an upgraded package brings its own facts', async (t) => {
  const made = kept(t);
  const { repo, widgets } = installedProject(t);
  const keeper = made.keeper();
  assert.equal(keeper.typesOf(repo), null);
  keeper.wantTypes(repo, CONFIRMED);
  await until(() => keeper.typesOf(repo) !== null, 'the facts of the installed versions');
  assert.deepEqual(versions(keeper.typesOf(repo)), ['typescript:6.0.9', 'types/widgets:1.2.3']);

  widgets('2.0.0');
  keeper.wantTypes(repo, CONFIRMED);
  // The facts of the old version are gone at once, before the new ones are built.
  assert.equal(keeper.typesOf(repo), null);
  await until(() => keeper.typesOf(repo) !== null, 'the facts of the new version');
  assert.deepEqual(versions(keeper.typesOf(repo)), ['typescript:6.0.9', 'types/widgets:2.0.0']);
});

test('the TypeScript facts need no download, so the off switch does not stop them', async (t) => {
  const made = kept(t);
  const { repo } = installedProject(t);
  const keeper = made.keeper({ disabled: true, fetch: undefined });
  keeper.wantTypes(repo, CONFIRMED);
  await until(() => keeper.typesOf(repo) !== null, 'the facts of the installed versions');
  assert.equal(keeper.typesOf(repo)?.length, 2);
  assert.deepEqual(made.site.urls, []);
});

test('an unconfirmed profile and a closed keeper have no TypeScript facts', async (t) => {
  const made = kept(t);
  const { repo } = installedProject(t);
  const keeper = made.keeper();
  keeper.wantTypes(repo, UNCONFIRMED);
  const closed = made.keeper();
  await closed.close();
  closed.wantTypes(repo, CONFIRMED);
  await aMoment();
  assert.deepEqual([keeper.typesOf(repo), closed.typesOf(repo)], [null, null]);
});

// ---------------------------------------------------------------------------------------------
// A refresh with the download turned off (plan 06-14).

const NOTHING_DONE = { off: true, repaired: false, built: [], kept: [], failed: [] };

test('a damaged catalog is repaired with the download off', async (t) => {
  const made = kept(t);
  const { repo } = installedProject(t);
  damage(made.file);
  const keeper = made.keeper({ disabled: true });

  const report = await keeper.refresh('>=24', { worktree: repo.worktree, reading: CONFIRMED });
  assert.ok('repaired' in report, JSON.stringify(report));
  assert.deepEqual([report.off, report.repaired, versions(report.built), report.kept, report.failed], [true, true, ['typescript:6.0.9', 'types/widgets:1.2.3'], [], []]);
  assert.equal((await made.read((catalog) => catalog.sdks('typescript'))).length, 1);
  assert.deepEqual(await made.lines(), []);
  assert.deepEqual(made.site.urls, []);
});

test('with the download off a sound catalog stays as it is, and where there is none none is made', async (t) => {
  const made = kept(t);
  const { repo } = installedProject(t);
  const project = { worktree: repo.worktree, reading: CONFIRMED };

  assert.deepEqual(await made.keeper({ disabled: true }).refresh('>=24', project), NOTHING_DONE);
  assert.equal(fs.existsSync(made.file), false);
  assert.deepEqual(made.site.urls, []);

  assert.equal(await made.keeper().ready('>=24'), 'ready');
  made.site.urls.length = 0;
  const whole = fs.readFileSync(made.file);
  assert.deepEqual(await made.keeper({ disabled: true }).refresh('>=24', project), NOTHING_DONE);
  assert.deepEqual(fs.readFileSync(made.file), whole);
  assert.deepEqual(made.site.urls, []);
});

test('with the download off a damaged catalog is removed also where nothing can be built', async (t) => {
  const made = kept(t);
  const { repo } = installedProject(t);
  for (const project of [undefined, { worktree: repo.worktree, reading: UNCONFIRMED }]) {
    damage(made.file);
    const report = await made.keeper({ disabled: true }).refresh(undefined, project);
    assert.deepEqual(report, { ...NOTHING_DONE, repaired: true });
    assert.deepEqual(await made.lines(), []);
  }
  assert.deepEqual(made.site.urls, []);
});

test('with the download off the catalog of a newer Atlas is left as it is, and said to be unavailable', async (t) => {
  const made = kept(t);
  assert.equal(await made.keeper().ready('^24'), 'ready');
  const whole = fs.readFileSync(made.file);
  whole.writeUInt32BE(99, 60);
  fs.writeFileSync(made.file, whole);

  const report = await made.keeper({ disabled: true }).refresh('^24');
  assert.deepEqual(report, { ...NOTHING_DONE, failed: [{ source: 'the SDK catalog', reason: 'catalog_unavailable' }] });
  assert.deepEqual(fs.readFileSync(made.file), whole);
});

test('a refresh by a person repairs a damaged catalog with the download off, from what the repository installed', async (t) => {
  const settings = makeTempDir();
  t.after(() => settings.cleanup());
  blockTestDownloads(settings.path);
  const config = JSON.parse(fs.readFileSync(path.join(settings.path, 'config.json'), 'utf8')) as NonNullable<HostOptions['config']>;
  const { world, site } = await served(t, { config });
  writeFiles(world.repo.dir, {
    'tsconfig.json': '{ "compilerOptions": { "lib": ["ES5"] } }\n',
    'node_modules/typescript/package.json': JSON.stringify({ name: 'typescript', version: '6.0.9' }),
    'node_modules/typescript/lib/lib.es5.d.ts': 'declare function frobText(text: string): string;\n',
  });
  const quiet = world.anotherHost({ fetch: undefined });
  const preview = await send(quiet, 'profile_preview', { repo: world.repo.dir });
  const { sha256 } = preview.data as { sha256: string };
  assert.equal((await send(quiet, 'profile_confirm', { repo: world.repo.dir, sha256, human_id: 'reviewer' })).ok, true);
  // Closed, so that nothing of it still writes the catalog.
  await quiet.close();
  damage(catalogFile(path.join(world.tmp.path, 'cache')));

  const reply = await send(world.host, 'rules_refresh', { repo: world.repo.dir });
  assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
  const data = reply.data as { readonly off?: boolean; readonly repaired?: boolean; readonly built: readonly string[] };
  assert.deepEqual([data.off, data.repaired, versions(data.built)], [true, true, ['typescript:6.0.9']]);
  assert.deepEqual(site.urls, []);
});

test('after a refresh the next want builds the TypeScript facts again', async (t) => {
  const made = kept(t);
  const { repo } = installedProject(t);
  const keeper = made.keeper();
  keeper.wantTypes(repo, CONFIRMED);
  await until(() => keeper.typesOf(repo) !== null, 'the facts of the installed versions');
  fs.writeFileSync(made.file, 'no database at all');
  await keeper.refresh();
  assert.equal(keeper.typesOf(repo), null);
  keeper.wantTypes(repo, CONFIRMED);
  await until(() => keeper.typesOf(repo) !== null, 'the facts in the new catalog');
  assert.equal((await made.read((catalog) => catalog.sdks('typescript'))).length, 1);
});

test('a write that uses a deprecated name of the installed library is sent back', async (t) => {
  const { world } = await served(t);
  const installed = {
    'tsconfig.json': '{ "compilerOptions": { "lib": ["ES5"] } }\n',
    'node_modules/typescript/package.json': JSON.stringify({ name: 'typescript', version: '6.0.9' }),
    'node_modules/typescript/lib/lib.es5.d.ts':
      '/** @deprecated Use frobOther */\ndeclare function frobText(text: string): string;\ndeclare function frobOther(text: string): string;\n',
  };
  for (const [file, text] of Object.entries(installed)) {
    fs.mkdirSync(path.dirname(path.join(world.repo.dir, file)), { recursive: true });
    fs.writeFileSync(path.join(world.repo.dir, file), text);
  }
  await confirmedBefore(world);
  assert.equal((await send(world.host, 'rules_refresh', { repo: world.repo.dir })).ok, true);

  // The first write starts the build and is not held up by it, so a later one is the one that is judged.
  let reply: Envelope | undefined;
  for (let call = 1; call <= 500; call += 1) {
    const event = { ...writeEvent(world.repo.dir), id: `write-${String(call)}`, proposed_content: "export const greeting = frobText('x');\n" };
    reply = await send(world.host, 'tell', event, 'hook');
    if (verdictOf(reply).kind === 'redirect') break;
    await delay(10);
  }
  assert.ok(reply !== undefined);
  assert.equal(verdictOf(reply).kind, 'redirect', JSON.stringify(reply.data));
  assert.match(JSON.stringify(reply.data), /Use lib#frobOther instead\./);
});

// ---------------------------------------------------------------------------------------------
// What a resident host loads at its start.

/** A wait that never ends fails the case instead of the run. */
const LIMIT = { timeout: 60_000 };

/** The built-in grammars behind a gate, with the loads and the runs counted. */
function gatedEngine(t: TestContext, gate: Promise<void>): { readonly engine: GrammarEngine; loads: number; runs: number } {
  const real = createGrammarEngine();
  t.after(() => real.dispose());
  const seen = {
    loads: 0,
    runs: 0,
    engine: {
      async load(input) {
        seen.loads += 1;
        await gate;
        const grammar = await real.load(input);
        return {
          name: grammar.name,
          abi: grammar.abi,
          run: (source) => {
            seen.runs += 1;
            return grammar.run(source);
          },
          dispose: () => grammar.dispose(),
        };
      },
      dispose: () => real.dispose(),
    } satisfies GrammarEngine,
  };
  return seen;
}

function gate(): { readonly opened: Promise<void>; open(): void } {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
}

/** A confirmed profile with its facts in the catalog, and a host whose grammars wait behind a gate. */
async function warming(t: TestContext, { background = true }: { readonly background?: boolean } = {}) {
  const held = gate();
  t.after(() => held.open());
  const grammars = gatedEngine(t, held.opened);
  const clock = new FakeClock(Date.UTC(2026, 0, 2));
  const armed: number[] = [];
  const after = clock.after.bind(clock);
  clock.after = (ms, fn) => {
    armed.push(ms);
    return after(ms, fn);
  };
  const { world, site } = await served(t, { engine: grammars.engine, clock, background });
  await confirmedBefore(world);
  // Another process built the facts, as after an earlier start.
  const earlier = world.anotherHost({ background: false });
  assert.equal((await send(earlier, 'rules_refresh', { repo: world.repo.dir })).ok, true);
  /** Time may move only once the edit's wait is armed, however long a busy machine takes to get there. */
  const waiting = (): Promise<void> => until(() => armed.includes(WARM_WAIT_MS), 'the edit to wait for the start');
  return { world, site, clock, grammars, waiting, open: held.open };
}

/** A reply that says whether it has come. */
function watched(reply: Promise<Envelope>): { readonly reply: Promise<Envelope>; settled: boolean } {
  const seen = { reply, settled: false };
  void reply.finally(() => {
    seen.settled = true;
  });
  return seen;
}

const verdictOf = (reply: Envelope): Told => {
  assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
  return reply.data as Told;
};

const otherWrite = (worktree: string): object => ({ ...writeEvent(worktree), id: 'write-2' });

const UNLOADED = ['atlas/api-availability', 'atlas/deprecated-api', 'atlas/experimental-api'].map((rule_id) => ({
  rule_id,
  reason: 'sdk_facts_missing',
}));

test('the start loads the judging grammars once and parses nothing', LIMIT, async (t) => {
  const { world, grammars, open } = await warming(t);
  open();
  await Promise.all([world.host.warm(), world.host.warm()]);
  assert.equal(grammars.loads, 2, 'one load for each built-in module');
  assert.equal(grammars.runs, 0);
});

test('a call during the start waits for the one load', LIMIT, async (t) => {
  const { world, grammars, open } = await warming(t);
  const dir = world.repo.dir;
  const started = world.host.warm();
  const first = watched(send(world.host, 'tell', writeEvent(dir), 'hook'));
  const second = watched(send(world.host, 'tell', otherWrite(dir), 'hook'));
  await delay(300);
  assert.equal(first.settled || second.settled, false);

  open();
  assert.equal(verdictOf(await first.reply).kind, 'redirect');
  assert.equal(verdictOf(await second.reply).kind, 'redirect');
  await started;
  assert.equal(grammars.loads, 2);
});

test('a load that hangs lets the edit go ahead', LIMIT, async (t) => {
  const { world, clock, grammars, waiting } = await warming(t);
  const told = watched(send(world.host, 'tell', writeEvent(world.repo.dir), 'hook'));
  await waiting();
  await clock.advance(WARM_WAIT_MS - 1);
  await aMoment();
  assert.equal(told.settled, false);
  await clock.advance(1);

  const verdict = verdictOf(await told.reply);
  assert.equal(verdict.kind, 'proceed');
  assert.deepEqual(verdict.unchecked, UNLOADED);
  assert.equal(grammars.runs, 0);
});

test('the call after the load ended is judged', LIMIT, async (t) => {
  const { world, clock, waiting, open } = await warming(t);
  const told = send(world.host, 'tell', writeEvent(world.repo.dir), 'hook');
  await waiting();
  await clock.advance(WARM_WAIT_MS);
  assert.equal(verdictOf(await told).kind, 'proceed');

  open();
  await world.host.warm();
  // The same event again: a verdict that judged nothing was not stored.
  assert.equal(verdictOf(await send(world.host, 'tell', writeEvent(world.repo.dir), 'hook')).kind, 'redirect');
});

test('a host that does not stay loads at the first edit and waits for it', LIMIT, async (t) => {
  const { world, clock, open } = await warming(t, { background: false });
  const told = watched(send(world.host, 'tell', writeEvent(world.repo.dir), 'hook'));
  await delay(300);
  await clock.advance(WARM_WAIT_MS * 10);
  await aMoment();
  assert.equal(told.settled, false);
  open();
  assert.equal(verdictOf(await told.reply).kind, 'redirect');
});

test('a load that fails at the start is not fatal', LIMIT, async (t) => {
  const broken: GrammarEngine = { load: () => Promise.reject(new Error('no grammar')), dispose: () => Promise.resolve() };
  const { world } = await served(t, { engine: broken, background: true });
  await world.host.warm();
  assert.equal((await send(world.host, 'profile_status', { repo: world.repo.dir })).ok, true);
});
