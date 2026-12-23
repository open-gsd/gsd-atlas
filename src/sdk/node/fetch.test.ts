/**
 * The downloads from nodejs.org (SDK-01, D-04; plan 05-18): one host, two paths, bounded and conditional. Every request
 * here goes to a fake `fetch`, so no test uses the network, and every body and release list is invented.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { fetchNodeJson, NODE_HOST } from './fetch.ts';
import type { FetchNodeJsonOptions } from './fetch.ts';
import { apiPath, newestPerLine, NODE_INDEX_PATH } from './releases.ts';

interface Call {
  readonly url: string;
  readonly init: RequestInit;
}

/** A `fetch` that records its calls and answers each with what `answer` makes. */
function fake(answer: (call: Call) => Response | Promise<Response>): { readonly fetch: typeof fetch; readonly calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    fetch: async (input, init) => {
      const call = { url: String(input), init: init ?? {} };
      calls.push(call);
      return answer(call);
    },
  };
}

const answering = (body: string | null, init: ResponseInit = {}) => fake(() => new Response(body, init));

const ask = (net: { readonly fetch: typeof fetch }, over: Partial<FetchNodeJsonOptions> = {}) =>
  fetchNodeJson({ path: NODE_INDEX_PATH, fetch: net.fetch, maxBytes: 1024, timeoutMs: 5000, ...over });

/** A body that sends `chunks` and then, unless `ends`, nothing more; `cancelled` says whether the reader gave it up. */
function stream(chunks: readonly string[], ends: boolean): { readonly body: ReadableStream<Uint8Array>; readonly state: { cancelled: boolean } } {
  const state = { cancelled: false };
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      if (ends) controller.close();
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { body, state };
}

test('only nodejs.org is ever asked', async () => {
  assert.equal(NODE_HOST, 'https://nodejs.org');
  const net = answering('[]');
  await ask(net);
  await ask(net, { path: apiPath('24.1.0') });
  assert.deepEqual(
    net.calls.map((call) => call.url),
    ['https://nodejs.org/dist/index.json', 'https://nodejs.org/docs/v24.1.0/api/all.json'],
  );
  for (const path of [
    '',
    '/',
    '/docs/v24.1.0/api/../../../dist/index.json',
    '/docs/v24.1.0/api/all.json/..',
    '//widgets.invalid/dist/index.json',
    'https://widgets.invalid/dist/index.json',
    '@widgets.invalid/dist/index.json',
    '.widgets.invalid/dist/index.json',
    '/dist/index.json?repo=widgets',
    '/dist/index.json#widgets',
    '/docs/v24/api/all.json',
    '/docs/latest-v24.x/api/all.json',
    apiPath('24.1.0-rc.1'),
    apiPath('..'),
  ]) {
    await assert.rejects(ask(net, { path }), RangeError, path);
  }
  assert.equal(net.calls.length, 2, 'a refused path makes no call');
});

test('a request says nothing about the project', async () => {
  const net = answering('[]');
  await ask(net);
  await ask(net, { etag: '"one"' });
  await ask(net, { etag: 'W/"two"' });
  // A validator that is not one is not sent: it came from outside and goes into a header.
  await ask(net, { etag: '"three"\r\nx-widgets: 1' });
  await ask(net, { etag: null });
  assert.deepEqual(
    net.calls.map((call) => call.init.headers),
    [
      { accept: 'application/json' },
      { accept: 'application/json', 'if-none-match': '"one"' },
      { accept: 'application/json', 'if-none-match': 'W/"two"' },
      { accept: 'application/json' },
      { accept: 'application/json' },
    ],
  );
  for (const { init } of net.calls) assert.deepEqual(Object.keys(init).sort(), ['headers', 'redirect', 'signal']);
});

test('an unchanged document is not downloaded again', async () => {
  const net = answering(null, { status: 304 });
  assert.deepEqual(await ask(net, { etag: '"one"' }), { kind: 'not_modified' });
  // Nothing was asked to be compared, so there is nothing that could be unchanged.
  assert.deepEqual(await ask(net), { kind: 'failed', reason: 'status' });
});

test('a document comes with its validator and the hash of its bytes', async () => {
  const body = '{ "widgets": [1, 2] }';
  const sha256 = createHash('sha256').update(body).digest('hex');
  assert.deepEqual(await ask(answering(body, { headers: { etag: '"one"' } })), { kind: 'ok', json: { widgets: [1, 2] }, etag: '"one"', sha256 });
  assert.deepEqual(await ask(answering(body)), { kind: 'ok', json: { widgets: [1, 2] }, etag: null, sha256 });
  assert.deepEqual(await ask(answering(body, { headers: { etag: 'no quotes' } })), { kind: 'ok', json: { widgets: [1, 2] }, etag: null, sha256 });
});

test('another status is a failure', async () => {
  for (const status of [201, 206, 404, 429, 500, 503]) {
    assert.deepEqual(await ask(answering('{}', { status })), { kind: 'failed', reason: 'status' }, String(status));
  }
});

test('a redirect is not followed', async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    const net = answering(null, { status, headers: { location: 'https://widgets.invalid/dist/index.json' } });
    assert.deepEqual(await ask(net), { kind: 'failed', reason: 'redirected' }, String(status));
    assert.equal(net.calls.length, 1, String(status));
    assert.equal(net.calls[0]?.init.redirect, 'manual');
  }
});

test('a body over the cap is stopped, whatever its length header says', async () => {
  const exact = JSON.stringify('x'.repeat(14));
  assert.equal(exact.length, 16);
  assert.equal((await ask(answering(exact), { maxBytes: 16 })).kind, 'ok');

  const over = stream(['"xxxxxxx', 'xxxxxxx"', ' '], false);
  const net = fake(() => new Response(over.body, { headers: { 'content-length': '2' } }));
  assert.deepEqual(await ask(net, { maxBytes: 16 }), { kind: 'failed', reason: 'too_large' });
  assert.ok(over.state.cancelled, 'the rest of the body is not read');
});

test('a body that never ends is given up', async () => {
  const endless = stream(['['], false);
  assert.deepEqual(await ask(fake(() => new Response(endless.body)), { timeoutMs: 30 }), { kind: 'failed', reason: 'timeout' });
  assert.ok(endless.state.cancelled);
});

test('an answer that never comes is given up', async () => {
  const net = fake(() => new Promise<Response>(() => {}));
  assert.deepEqual(await ask(net, { timeoutMs: 30 }), { kind: 'failed', reason: 'timeout' });
  assert.equal(net.calls[0]?.init.signal?.aborted, true, 'the request itself is told to stop');
});

test('a network error is offline', async () => {
  const refused = fake(() => Promise.reject(new TypeError('fetch failed')));
  assert.deepEqual(await ask(refused), { kind: 'failed', reason: 'offline' });
  const reset = fake(
    () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            controller.error(new TypeError('terminated'));
          },
        }),
      ),
  );
  assert.deepEqual(await ask(reset), { kind: 'failed', reason: 'offline' });
});

test('a body that is not JSON is a failure', async () => {
  assert.deepEqual(await ask(answering('<html>')), { kind: 'failed', reason: 'not_json' });
  assert.deepEqual(await ask(answering('')), { kind: 'failed', reason: 'not_json' });
  assert.deepEqual(await ask(answering(null)), { kind: 'failed', reason: 'not_json' });
});

test('a caller that aborts ends the request', async () => {
  const net = fake(() => new Promise<Response>(() => {}));
  const before = new AbortController();
  before.abort();
  assert.equal((await ask(net, { signal: before.signal })).kind, 'failed');
  assert.equal(net.calls.length, 0, 'an aborted caller sends nothing');

  const during = new AbortController();
  const answer = ask(net, { signal: during.signal, timeoutMs: 60_000 });
  during.abort();
  assert.equal((await answer).kind, 'failed');
  assert.equal(net.calls[0]?.init.signal?.aborted, true);
});

test('each asked line gets its newest release, never a candidate', () => {
  const index = [
    { version: 'v26.0.0-rc.1', date: '2026-01-01' },
    { version: 'v25.2.0' },
    { version: 'v25.10.0' },
    { version: 'v25.9.3' },
    { version: 'v24.3.1' },
    { version: 'v24.3.2-nightly20260101' },
    { version: '24.9.0' },
    { version: 'v24.9' },
    { version: 24 },
    { name: 'v24.8.0' },
    ['v24.7.0'],
    'v24.6.0',
    null,
    Object.create({ version: 'v24.5.0' }) as unknown,
  ];
  assert.deepEqual([...newestPerLine(index, [24, 25, 26, 27])].sort(), [
    [24, '24.3.1'],
    [25, '25.10.0'],
  ]);
  assert.deepEqual([...newestPerLine(index, [])], []);
  for (const other of [undefined, null, {}, 'widgets', []]) assert.equal(newestPerLine(other, [24]).size, 0);
});
