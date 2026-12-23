import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { failEnvelope, okEnvelope } from '../facts/index.ts';
import type { Envelope } from '../facts/index.ts';
import { FakeClock, makeTempDir } from '../test-kit/index.ts';
import { createGuide } from './guide.ts';
import type { AskBackend, GuideDeps } from './guide.ts';
import { openLedger } from './ledger.ts';
import { INTENTS } from './schema.ts';
import type { AskRequest } from './schema.ts';
import type { ProfileStatus } from './verdict.ts';

const CONFIRMED: ProfileStatus = { status: 'confirmed', advising_only: false };
const session = { surface: 'mcp', session_id: 's1', caller: 'agent', worktree: '/repo' } as const;
const how: AskRequest = { intent: 'how', question: 'how is x done?', symbols: ['x'], session };

const nonce = '0123456789abcdef0123456789abcdef';
/** What a Query answer carries around its data. */
const queryExtras = {
  citations: [{ id: 'c1', path: 'src/x.ts', line: 1, col: 1, endLine: 1, endCol: 9, confidence: 'EXTRACTED', debug: 'h1', text_ref: 'c1' }],
  watermark: { seq: 7, stalePaths: [] },
  untrusted_text: { nonce, entries: [{ ref: 'c1', text: `BEGIN-UNTRUSTED-${nonce}\nexport const x = 1;\nEND-UNTRUSTED-${nonce}` }] },
  truncated: true,
  more: 'cursor-2',
  hints: ['narrow the path'],
} as const;
const queryData = { results: [{ name: 'x', citation: 'c1' }] };
const queryReply = (): Envelope => okEnvelope('gsd-atlas.code-context/1', queryData, [], queryExtras);

/** A back-end that records what it was asked. */
function recording(reply: () => Envelope = queryReply) {
  const asked: AskRequest[] = [];
  const backend: AskBackend = (request) => {
    asked.push(request);
    return Promise.resolve(reply());
  };
  return { asked, backend };
}

async function setup(t: TestContext, over: Partial<GuideDeps> = {}) {
  const dir = makeTempDir();
  t.after(() => {
    dir.cleanup();
  });
  const file = path.join(dir.path, 'ledger.db');
  const clock = new FakeClock();
  const open = async () => dir.adopt(await openLedger({ file, clock }));
  const ledger = await open();
  const fake = recording();
  const deps: GuideDeps = { ledger, clock, profileStatus: () => CONFIRMED, backends: { how: fake.backend }, ...over };
  return { file, open, ledger, deps, asked: fake.asked, guide: createGuide(deps) };
}

test('how answers in reading order with the back-end’s envelope', async (t) => {
  const { guide } = await setup(t);
  const reply = await guide.ask(how);
  assert.equal(reply.ok, true);
  assert.deepEqual(Object.keys(reply.data ?? {}), ['rules', 'approved_way', 'facts', 'result', 'profile']);
  assert.deepEqual(reply.data, { rules: [], approved_way: null, facts: [], result: queryData, profile: CONFIRMED });
  assert.deepEqual(reply.citations, queryExtras.citations);
  assert.deepEqual(reply.watermark, queryExtras.watermark);
  assert.deepEqual(reply.untrusted_text, queryExtras.untrusted_text);
  assert.equal(reply.truncated, true);
  assert.equal(reply.more, 'cursor-2');
  assert.deepEqual(reply.hints, queryExtras.hints);
  assert.equal(reply.tier, 'grammar');
  assert.equal(reply.degraded, undefined);
});

test('repository text stays inside untrusted_text', async (t) => {
  const { guide } = await setup(t);
  const { untrusted_text: fenced, ...rest } = await guide.ask(how);
  assert.match(JSON.stringify(fenced), /export const x/);
  assert.doesNotMatch(JSON.stringify(rest), /export const x/);
});

test('the back-end’s tier and degraded codes are kept', async (t) => {
  const { backend } = recording(() => ({ ...okEnvelope('q/1', queryData, [], { tier: 'precise' }), degraded: ['stale', 'no_rules'] }));
  const { guide } = await setup(t, { backends: { impact: backend } });
  const reply = await guide.ask({ intent: 'impact', symbols: ['x'] });
  assert.equal(reply.tier, 'precise');
  assert.deepEqual(reply.degraded, ['stale', 'no_rules']);
});

test('the back-end gets a budget of 2000 tokens unless the request names one', async (t) => {
  const { guide, asked } = await setup(t);
  await guide.ask(how);
  await guide.ask({ ...how, budget_tokens: 500, cursor: 'cursor-2' });
  assert.deepEqual(asked, [
    { ...how, budget_tokens: 2000 },
    { ...how, budget_tokens: 500, cursor: 'cursor-2' },
  ]);
});

test('unbuilt intents answer not_built', async (t) => {
  const { guide, asked } = await setup(t);
  for (const intent of ['history', 'check', 'plan', 'review'] as const) {
    const reply = await guide.ask({ intent, session });
    assert.equal(reply.ok, true, intent);
    assert.deepEqual(reply.degraded, ['not_built'], intent);
    assert.equal(reply.tier, 'none', intent);
    assert.deepEqual(reply.data, { rules: [], approved_way: null, facts: [], result: null, profile: CONFIRMED }, intent);
  }
  assert.equal(asked.length, 0);
});

test('an intent with no back-end wired answers not_built', async (t) => {
  const { guide } = await setup(t, { backends: {} });
  assert.deepEqual((await guide.ask(how)).degraded, ['not_built']);
});

test('the profile is read for the request’s worktree, else the session’s', async (t) => {
  const worktrees: string[] = [];
  const unconfirmed: ProfileStatus = { status: 'unconfirmed', advising_only: true };
  const { guide } = await setup(t, {
    profileStatus: (worktree) => {
      worktrees.push(worktree);
      return unconfirmed;
    },
  });
  assert.deepEqual((await guide.ask({ ...how, worktree: '/other' })).data?.profile, unconfirmed);
  await guide.ask(how);
  assert.deepEqual(worktrees, ['/other', '/repo']);
});

test('with no worktree named, no profile counts as confirmed', async (t) => {
  let calls = 0;
  const { guide } = await setup(t, {
    profileStatus: () => {
      calls += 1;
      return CONFIRMED;
    },
  });
  const reply = await guide.ask({ intent: 'history' });
  assert.deepEqual(reply.data?.profile, { status: 'unconfirmed', advising_only: true });
  assert.equal(calls, 0);
});

test('a back-end that throws degrades the answer instead of throwing', async (t) => {
  const { guide } = await setup(t, { backends: { how: () => Promise.reject(new Error('secret detail')) } });
  const reply = await guide.ask(how);
  assert.equal(reply.ok, true);
  assert.deepEqual(reply.degraded, ['resolver_failed']);
  assert.equal(reply.tier, 'none');
  assert.equal(reply.data?.result, null);
  assert.doesNotMatch(JSON.stringify(reply), /secret detail/);
});

test('a back-end’s refusal comes through as it is', async (t) => {
  const refusal = failEnvelope('gsd-atlas.error/1', [{ code: 'bad_cursor', severity: 'error', message: 'stale cursor' }]);
  const { backend } = recording(() => refusal);
  const { guide } = await setup(t, { backends: { how: backend } });
  assert.deepEqual(await guide.ask(how), refusal);
});

test('an invalid request is refused before anything is asked or marked', async (t) => {
  const { guide, ledger, asked } = await setup(t);
  for (const request of [{ ...how, intent: 'guess' }, { ...how, budget_tokens: -1 }, { ...how, extra: 1 }]) {
    const reply = await guide.ask(request as AskRequest);
    assert.equal(reply.ok, false);
    assert.deepEqual(
      reply.diagnostics.map((d) => d.code),
      ['bad_request'],
    );
  }
  assert.equal(asked.length, 0);
  assert.deepEqual(ledger.consulted('s1'), []);
});

const sha256 = (file: string): string => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
/** The database and its write-ahead log: a write lands in the log first, so the database alone would not show it. */
const onDisk = (file: string): string[] => [sha256(file), fs.existsSync(`${file}-wal`) ? fs.statSync(`${file}-wal`).size.toString() : '0'];

test('ask makes no durable write', async (t) => {
  const { file, open, ledger, deps } = await setup(t);
  await createGuide(deps).tell({ id: 'e_1', kind: 'stop', session });
  ledger.close();
  const closed = sha256(file);

  const reopened = await open();
  const guide = createGuide({ ...deps, ledger: reopened, backends: { how: recording().backend, impact: recording().backend } });
  const before = onDisk(file);
  for (let i = 0; i < 25; i += 1) {
    const intent = INTENTS[i % INTENTS.length] ?? 'how';
    assert.equal((await guide.ask({ intent, symbols: ['x'], session })).ok, true);
  }
  assert.deepEqual(onDisk(file), before);
  assert.deepEqual(reopened.consulted('s1'), [...INTENTS]);
  assert.deepEqual(reopened.consulted('other'), []);
  reopened.close();
  assert.equal(sha256(file), closed);
});
