/**
 * The build of the Node facts a range needs (SDK-01, RULE-16; plan 05-18), over the synthetic documents of the parser's
 * tests, an invented release list and a `fetch` that answers from memory and counts its requests. No test uses the
 * network.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';

import { openCatalog } from '../fact-store/index.ts';
import type { Catalog } from '../fact-store/index.ts';
import { FakeClock, makeTempDir } from '../test-kit/index.ts';
import type { TempDir } from '../test-kit/index.ts';
import { buildNodeFacts, buildTypescriptFacts, typescriptInstall } from './index.ts';
import type { BuildNodeFactsOptions, BuildReport } from './index.ts';
import { method, nodeDocument, page } from './node/__fixtures__/widgets.ts';

const INDEX = 'https://nodejs.org/dist/index.json';
const urlOf = (release: string): string => `https://nodejs.org/docs/v${release}/api/all.json`;
const NOW = Date.UTC(2026, 0, 2, 3, 4, 5);

/** A document with most of its APIs gone. */
const THIN = JSON.stringify(nodeDocument({ modules: [page('widgets', { methods: [method('`widgets.spin()`')] })], globals: [], methods: [] }));

/** nodejs.org as the tests make it: a release list with a validator, and one document for each release. */
class Site {
  releases = ['24.1.0', '25.2.0', '26.0.0'];
  /** What a URL answers instead of its usual document. */
  readonly answers = new Map<string, () => Response | Promise<Response>>();
  /** Every request, as its URL and the validator it sent. */
  readonly requests: (readonly [string, string | undefined])[] = [];

  body(url: string): string | undefined {
    if (url === INDEX) return JSON.stringify(this.releases.map((release) => ({ version: `v${release}` })));
    return this.releases.some((release) => urlOf(release) === url) ? JSON.stringify(nodeDocument()) : undefined;
  }

  get urls(): readonly string[] {
    return this.requests.map(([url]) => url);
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const sent = new Headers(init?.headers).get('if-none-match') ?? undefined;
    this.requests.push([url, sent]);
    const answer = this.answers.get(url);
    if (answer !== undefined) return answer();
    const body = this.body(url);
    if (body === undefined) return new Response('not found', { status: 404 });
    const etag = `"${createHash('sha256').update(body).digest('hex').slice(0, 16)}"`;
    return sent === etag ? new Response(null, { status: 304 }) : new Response(body, { headers: { etag } });
  };
}

let tmp: TempDir;
let catalog: Catalog;
let site: Site;

beforeEach(async () => {
  tmp = makeTempDir();
  catalog = tmp.adopt(await openCatalog({ file: path.join(tmp.path, 'catalog.db') }));
  site = new Site();
});
afterEach(() => tmp.cleanup());

/** Build the lines from `from` to `to`, as far as they reach the newest release. */
const build = (from = 24, to = 26, over: Partial<BuildNodeFactsOptions> = {}): Promise<BuildReport> =>
  buildNodeFacts({
    catalog,
    fetch: site.fetch,
    clock: new FakeClock(NOW),
    linesFor: (newest) => [24, 25, 26].filter((line) => line >= from && line <= to && line <= newest),
    ...over,
  });

const ids = (): readonly string[] => catalog.sdks('node').map((sdk) => sdk.id);
const SPIN = 'node:widgets#spin';

test('an empty catalog gets one SDK per asked line, each with its source, date and hash', async () => {
  const report = await build();
  assert.deepEqual(report, { built: ['node:24.1.0', 'node:25.2.0', 'node:26.0.0'], kept: [], failed: [] });
  assert.deepEqual(site.urls, [INDEX, urlOf('24.1.0'), urlOf('25.2.0'), urlOf('26.0.0')]);
  const sha256 = createHash('sha256').update(JSON.stringify(nodeDocument())).digest('hex');
  for (const sdk of catalog.sdks('node')) {
    assert.equal(sdk.sourceUrl, urlOf(sdk.version));
    assert.equal(sdk.readAt, '2026-01-02T03:04:05.000Z');
    assert.equal(sdk.contentSha256, sha256);
    assert.equal(sdk.etag, `"${sha256.slice(0, 16)}"`);
    assert.equal(catalog.symbol(sdk.id, SPIN)?.sourceUrl, urlOf(sdk.version));
    assert.deepEqual(catalog.source(urlOf(sdk.version)), {
      url: urlOf(sdk.version),
      etag: sdk.etag,
      readAt: sdk.readAt,
      sha256,
      lastFailure: null,
    });
  }
});

test('the caller is asked for its lines with the newest released major', async () => {
  const asked: number[] = [];
  await build(24, 26, {
    linesFor: (newest) => {
      asked.push(newest);
      return [24, 24];
    },
  });
  assert.deepEqual(asked, [26]);
  assert.deepEqual(ids(), ['node:24.1.0']);
});

test('an unchanged index costs one request', async () => {
  await build();
  site.requests.length = 0;
  const report = await build();
  assert.deepEqual(report, { built: [], kept: ['node:24.1.0', 'node:25.2.0', 'node:26.0.0'], failed: [] });
  assert.equal(site.requests.length, 1);
  assert.equal(site.requests[0]?.[0], INDEX);
  assert.notEqual(site.requests[0]?.[1], undefined, 'the request is conditional');
});

test('a new release downloads its line alone and the older one goes after it is in', async () => {
  await build();
  site.releases = ['24.1.0', '25.2.0', '25.3.0', '26.0.0'];
  site.requests.length = 0;
  const writes: string[] = [];
  const watched: Catalog = {
    ...catalog,
    replaceSdk(sdk, rows) {
      if (sdk.platform === 'node') writes.push(`in ${sdk.id}`);
      catalog.replaceSdk(sdk, rows);
    },
    removeSdk(id) {
      writes.push(`out ${id}`);
      catalog.removeSdk(id);
    },
  };
  const report = await build(24, 26, { catalog: watched });
  assert.deepEqual(report, { built: ['node:25.3.0'], kept: ['node:24.1.0', 'node:26.0.0'], failed: [] });
  assert.deepEqual(site.urls, [INDEX, urlOf('25.3.0')]);
  assert.deepEqual(writes, ['in node:25.3.0', 'out node:25.2.0']);
  assert.deepEqual(ids(), ['node:24.1.0', 'node:25.3.0', 'node:26.0.0']);
});

test('an older release that an interrupted build left behind is removed', async () => {
  await build(24, 24);
  const [sdk] = catalog.sdks('node');
  assert.ok(sdk !== undefined);
  catalog.replaceSdk({ ...sdk, id: 'node:24.0.0', version: '24.0.0' }, []);
  assert.deepEqual((await build(24, 24)).kept, ['node:24.1.0']);
  assert.deepEqual(ids(), ['node:24.1.0']);
});

test('one failed line does not stop the others', async () => {
  site.answers.set(urlOf('25.2.0'), () => new Response('no', { status: 500 }));
  const report = await build();
  assert.deepEqual(report, {
    built: ['node:24.1.0', 'node:26.0.0'],
    kept: [],
    failed: [{ source: urlOf('25.2.0'), reason: 'status' }],
  });
  assert.deepEqual(catalog.source(urlOf('25.2.0')), { url: urlOf('25.2.0'), etag: null, readAt: null, sha256: null, lastFailure: 'status' });
});

test('a failed line keeps its earlier facts', async () => {
  await build();
  site.releases = ['24.1.0', '25.3.0', '26.0.0'];
  site.answers.set(urlOf('25.3.0'), () => Promise.reject(new TypeError('fetch failed')));
  assert.deepEqual((await build()).failed, [{ source: urlOf('25.3.0'), reason: 'offline' }]);
  assert.deepEqual(ids(), ['node:24.1.0', 'node:25.2.0', 'node:26.0.0']);
  assert.ok(catalog.symbol('node:25.2.0', SPIN) !== undefined);

  // The index has not changed since, so the retry knows the releases without reading it again.
  site.answers.clear();
  site.requests.length = 0;
  assert.deepEqual((await build()).built, ['node:25.3.0']);
  assert.deepEqual(site.urls, [INDEX, urlOf('25.3.0')]);
  assert.equal(catalog.source(urlOf('25.3.0'))?.lastFailure, null);
});

test('a line that is newly asked is read while the index stays unread', async () => {
  await build(24, 24);
  site.requests.length = 0;
  assert.deepEqual(await build(24, 25), { built: ['node:25.2.0'], kept: ['node:24.1.0'], failed: [] });
  assert.deepEqual(site.urls, [INDEX, urlOf('25.2.0')]);
  assert.notEqual(site.requests[0]?.[1], undefined);
});

test('a document that is not one, or has lost most of its rows, replaces nothing', async () => {
  await build();
  const rows = catalog.symbolCount('node:25.2.0');
  assert.ok(rows > 4, String(rows));
  site.releases = ['24.2.0', '25.3.0', '26.1.0'];
  site.answers.set(urlOf('24.2.0'), () => new Response('{}'));
  site.answers.set(urlOf('25.3.0'), () => new Response(THIN));
  site.answers.set(urlOf('26.1.0'), () => new Response('<html>'));
  assert.deepEqual(await build(), {
    built: [],
    kept: [],
    failed: [
      { source: urlOf('24.2.0'), reason: 'not_an_api_document' },
      { source: urlOf('25.3.0'), reason: 'not_an_api_document' },
      { source: urlOf('26.1.0'), reason: 'not_json' },
    ],
  });
  assert.deepEqual(ids(), ['node:24.1.0', 'node:25.2.0', 'node:26.0.0']);
  assert.equal(catalog.symbolCount('node:25.2.0'), rows);
});

test('a line read for the first time is not measured against another', async () => {
  await build(24, 24);
  site.answers.set(urlOf('25.2.0'), () => new Response(THIN));
  assert.deepEqual((await build(24, 25)).built, ['node:25.2.0']);
});

test('an index that fails is listed as its own source and keeps everything', async () => {
  await build();
  const etag = catalog.source(INDEX)?.etag;
  assert.equal(typeof etag, 'string');
  for (const [answer, reason] of [
    [() => Promise.reject(new TypeError('fetch failed')), 'offline'],
    [() => new Response('[]'), 'no_releases'],
    [() => new Response('{"widgets":true}'), 'no_releases'],
  ] as const) {
    site.answers.set(INDEX, answer);
    assert.deepEqual(await build(), { built: [], kept: [], failed: [{ source: INDEX, reason }] });
    assert.equal(catalog.source(INDEX)?.lastFailure, reason);
    assert.equal(catalog.source(INDEX)?.etag, etag);
  }
  assert.deepEqual(ids(), ['node:24.1.0', 'node:25.2.0', 'node:26.0.0']);

  site.answers.clear();
  assert.equal((await build()).kept.length, 3);
  assert.equal(catalog.source(INDEX)?.lastFailure, null);
});

test('a range that reaches no released line builds nothing and says so', async () => {
  for (const linesFor of [() => [], () => [99]]) {
    assert.deepEqual(await build(24, 26, { linesFor }), { built: [], kept: [], failed: [{ source: INDEX, reason: 'no_released_line' }] });
  }
  assert.deepEqual(ids(), []);
  assert.deepEqual(site.urls, [INDEX, INDEX]);
});

test('aborting between two lines leaves complete lines only', async () => {
  const stop = new AbortController();
  site.answers.set(urlOf('25.2.0'), () => {
    stop.abort();
    return new Response(JSON.stringify(nodeDocument()));
  });
  assert.deepEqual(await build(24, 26, { signal: stop.signal }), { built: ['node:24.1.0'], kept: [], failed: [] });
  assert.deepEqual(ids(), ['node:24.1.0']);
  assert.deepEqual(site.urls, [INDEX, urlOf('24.1.0'), urlOf('25.2.0')]);
  assert.equal(catalog.source(urlOf('25.2.0')), undefined, 'an abort is no failure of the source');

  site.requests.length = 0;
  assert.deepEqual(await build(24, 26, { signal: stop.signal }), { built: [], kept: [], failed: [] });
  assert.equal(site.requests.length, 0);
});

test('two builds started together make one set of requests', async () => {
  const [first, second] = await Promise.all([build(), build()]);
  assert.deepEqual(second, first);
  assert.equal(first.built.length, 3);
  assert.equal(site.requests.length, 4);
  assert.deepEqual(ids(), ['node:24.1.0', 'node:25.2.0', 'node:26.0.0']);
});

test('two builds started together on a failing index ask once', async () => {
  site.answers.set(INDEX, () => Promise.reject(new TypeError('fetch failed')));
  const [first, second] = await Promise.all([build(), build(24, 25)]);
  assert.deepEqual(second, first);
  assert.equal(site.requests.length, 1);
});

test('a build that needs more than the running one reads only the rest', async () => {
  const [first, second, third] = await Promise.all([build(24, 24), build(24, 25), build(24, 25)]);
  assert.deepEqual(first.built, ['node:24.1.0']);
  assert.deepEqual(second, { built: ['node:25.2.0'], kept: ['node:24.1.0'], failed: [] });
  assert.deepEqual(third, second);
  assert.deepEqual(site.urls, [INDEX, urlOf('24.1.0'), INDEX, urlOf('25.2.0')]);
});

test('a build that waited for one that was aborted runs itself', async () => {
  const stop = new AbortController();
  const first = build(24, 24, { signal: stop.signal });
  const second = build(24, 24);
  stop.abort();
  assert.deepEqual((await first).built, []);
  assert.deepEqual((await second).built, ['node:24.1.0']);
});

// ---------------------------------------------------------------------------------------------
// The facts of what a project installed (SDK-02; plan 05-23). Every declaration is invented and written here.

const LIBRARY = `/** @deprecated Use frobOther */
declare function frobText(text: string): string;
declare function frobOther(text: string): string;
`;
const WIDGETS = `/** @deprecated Use spinFast */
export function spin(): void;
export function spinFast(): void;
`;

interface Installed {
  readonly compiler?: string | null;
  readonly widgets?: string;
  readonly declarations?: string;
}

/** A project under the test's folder with an invented compiler and one type package. */
function project(name = 'project', { compiler = '6.0.9', widgets = '1.2.3', declarations = WIDGETS }: Installed = {}): string {
  const root = path.join(tmp.path, name);
  const write = (file: string, text: string): void => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  if (compiler !== null) {
    write('node_modules/typescript/package.json', JSON.stringify({ name: 'typescript', version: compiler }));
    write('node_modules/typescript/lib/lib.es5.d.ts', LIBRARY);
  }
  write('node_modules/@types/widgets/package.json', JSON.stringify({ name: '@types/widgets', version: widgets }));
  write('node_modules/@types/widgets/index.d.ts', declarations);
  return root;
}

const typed = (projectRoot: string, now = NOW) => buildTypescriptFacts({ catalog, projectRoot, lib: ['ES5'], target: null, clock: new FakeClock(now) });
const LIBRARY_ID = /^typescript:6\.0\.9~lib-[0-9a-f]{8}\.[0-9a-f]{16}$/;
const WIDGETS_ID = /^types\/widgets:1\.2\.3~[0-9a-f]{16}$/;

test('the installed compiler and type package give two SDKs with their versions', async () => {
  const report = await typed(project());
  assert.deepEqual(report.failed, []);
  assert.equal(report.sdks.length, 2);
  assert.match(report.sdks[0] ?? '', LIBRARY_ID);
  assert.match(report.sdks[1] ?? '', WIDGETS_ID);
  assert.deepEqual(report.built, report.sdks);
  const [library] = catalog.sdks('typescript');
  const [widgets] = catalog.sdks('types/widgets');
  assert.deepEqual([library?.version, library?.readAt, widgets?.version], ['6.0.9', '2026-01-02T03:04:05.000Z', '1.2.3']);
  assert.equal(catalog.symbol(library?.id ?? '', 'lib#frobText')?.stability, '0');
  assert.equal(catalog.symbol(widgets?.id ?? '', 'widgets#spin')?.replacement, 'widgets#spinFast');
});

test('an unchanged install writes nothing', async () => {
  const root = project();
  const first = await typed(root);
  const again = await typed(root, NOW + 86_400_000);
  assert.equal(first.built.length, 2);
  assert.deepEqual([again.built, again.kept, again.sdks], [[], first.sdks, first.sdks]);
  assert.deepEqual(catalog.sdks('typescript').map((sdk) => sdk.readAt), ['2026-01-02T03:04:05.000Z']);
});

test('another version on disk gives another SDK id', async () => {
  const first = await typed(project());
  const upgraded = await typed(project('project', { widgets: '1.3.0' }));
  assert.match(upgraded.sdks[1] ?? '', /^types\/widgets:1\.3\.0~/);
  assert.equal(upgraded.sdks.includes(first.sdks[1] ?? ''), false);
  assert.equal(upgraded.sdks[0], first.sdks[0]);
});

test('a package that cannot be read is listed by name and does not stop the rest', async () => {
  const root = project();
  for (const [name, manifest] of [['broken', '{'], ['hollow', '{"version":"1.0.0"}']] as const) {
    fs.mkdirSync(path.join(root, 'node_modules', '@types', name), { recursive: true });
    fs.writeFileSync(path.join(root, 'node_modules', '@types', name, 'package.json'), manifest);
  }
  const report = await typed(root);
  assert.equal(report.sdks.length, 2);
  assert.deepEqual(report.failed, [
    { source: 'npm:@types/hollow@1.0.0', reason: 'not_readable' },
    { source: 'npm:@types/broken', reason: 'not_readable' },
  ]);
  assert.deepEqual(catalog.sdks('types/hollow'), []);
});

test('a library file that cannot be read is listed, and the others are kept', async () => {
  const root = project();
  const report = await buildTypescriptFacts({ catalog, projectRoot: root, lib: ['ES5', 'nowhere'], target: null, clock: new FakeClock(NOW) });
  assert.equal(report.sdks.length, 2);
  assert.deepEqual(report.failed, [{ source: 'npm:typescript@6.0.9', reason: 'not_readable' }]);
});

test('without a compiler the type packages are still read and the library is listed as missing', async () => {
  const report = await typed(project('project', { compiler: null }));
  assert.deepEqual(report.failed, [{ source: 'npm:typescript', reason: 'typescript_facts_missing' }]);
  assert.equal(report.sdks.length, 1);
  assert.match(report.sdks[0] ?? '', WIDGETS_ID);
});

test('two projects with the same versions share the rows', async () => {
  const first = await typed(project('one'));
  const second = await typed(project('two'));
  assert.deepEqual([second.built, second.kept], [[], first.sdks]);
  assert.equal(catalog.sdks('types/widgets').length, 1);
});

test('a package that another project changed under the same version has rows of its own', async () => {
  const honest = await typed(project('one'));
  const changed = await typed(project('two', { declarations: 'export function spin(): void;\n' }));
  assert.notEqual(changed.sdks[1], honest.sdks[1]);
  assert.equal(catalog.symbol(honest.sdks[1] ?? '', 'widgets#spin')?.stability, '0');
});

test('the install is told apart by the package files alone', async () => {
  const root = project();
  const before = typescriptInstall(root);
  fs.writeFileSync(path.join(root, 'node_modules/@types/widgets/index.d.ts'), 'export {};\n');
  assert.equal(typescriptInstall(root), before);
  assert.notEqual(typescriptInstall(project('project', { widgets: '1.3.0' })), before);
  assert.notEqual(typescriptInstall(project('project', { compiler: '6.1.0' })), before);
});

/** Put an SDK back as a build of an earlier Atlas left it: no parser version, and what that parser made of it. */
function asAnEarlierParserLeftIt(platform: string): void {
  for (const { parser: _, ...sdk } of catalog.sdks(platform)) catalog.replaceSdk(sdk, []);
}

test('a release that an earlier parser read is downloaded and read again', async () => {
  await build();
  asAnEarlierParserLeftIt('node');
  site.requests.length = 0;
  const report = await build();
  assert.deepEqual(report, { built: ['node:24.1.0', 'node:25.2.0', 'node:26.0.0'], kept: [], failed: [] });
  assert.deepEqual(site.urls, [INDEX, urlOf('24.1.0'), urlOf('25.2.0'), urlOf('26.0.0')]);
  assert.ok(catalog.symbol('node:25.2.0', SPIN) !== undefined);
  assert.deepEqual((await build()).built, []);
});

test('offline, what an earlier parser read stays until a download succeeds', async () => {
  await build(25, 25);
  const [sdk] = catalog.sdks('node');
  assert.ok(sdk !== undefined);
  const { parser: _, ...earlier } = sdk;
  const rows = [catalog.symbol(sdk.id, SPIN)!];
  catalog.replaceSdk(earlier, rows);
  site.answers.set(urlOf('25.2.0'), () => Promise.reject(new TypeError('fetch failed')));
  assert.deepEqual(await build(25, 25), { built: [], kept: [], failed: [{ source: urlOf('25.2.0'), reason: 'offline' }] });
  assert.deepEqual(catalog.sdks('node'), [earlier]);
  assert.ok(catalog.symbol(sdk.id, SPIN) !== undefined);
  site.answers.clear();
  assert.deepEqual((await build(25, 25)).built, ['node:25.2.0']);
});

test('a release that parser 1 read is downloaded and read again', async () => {
  await build();
  for (const sdk of catalog.sdks('node')) catalog.replaceSdk({ ...sdk, parser: 1 }, []);
  site.requests.length = 0;
  assert.deepEqual(await build(), { built: ['node:24.1.0', 'node:25.2.0', 'node:26.0.0'], kept: [], failed: [] });
  assert.deepEqual(site.urls, [INDEX, urlOf('24.1.0'), urlOf('25.2.0'), urlOf('26.0.0')]);
  assert.ok(catalog.symbol('node:25.2.0', SPIN) !== undefined);
  assert.deepEqual((await build()).built, []);
});

test('a release list that an earlier parser read is asked for again without its validator', async () => {
  await build(24, 24);
  asAnEarlierParserLeftIt('node-releases');
  site.requests.length = 0;
  await build(24, 24);
  assert.deepEqual(site.requests, [[INDEX, undefined]]);
});

test('installed facts that an earlier parser read are read again', async () => {
  const root = project();
  const first = await typed(root);
  asAnEarlierParserLeftIt('typescript');
  asAnEarlierParserLeftIt('types/widgets');
  const again = await typed(root);
  assert.deepEqual([again.built, again.kept], [first.sdks, []]);
  assert.equal(catalog.symbol(first.sdks[1] ?? '', 'widgets#spin')?.stability, '0');
});

test('a line with far fewer rows of a kind than the line before it is reported, and keeps what was read', async () => {
  const many = (count: number): string =>
    JSON.stringify(nodeDocument({ modules: [page('widgets', { methods: Array.from({ length: count }, (_, at) => method(`\`widgets.spin${String(at)}()\``)) })], globals: [], methods: [] }));
  site.answers.set(urlOf('24.1.0'), () => new Response(many(40)));
  site.answers.set(urlOf('25.2.0'), () => new Response(many(30)));
  assert.deepEqual((await build(24, 25)).failed, []);
  site.releases = ['24.1.0', '25.2.0', '26.0.0'];
  site.answers.set(urlOf('26.0.0'), () => new Response(many(10)));
  const report = await build();
  assert.deepEqual(report.failed, [{ source: urlOf('26.0.0'), reason: 'fewer_rows_than_line_before' }]);
  assert.deepEqual(ids(), ['node:24.1.0', 'node:25.2.0', 'node:26.0.0']);
});
