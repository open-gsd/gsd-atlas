// The routing table (ADR 34 decision 5, proposed): which back-end answers which kind of question in which language, and
// what `touch` does with a back-end that is missing or fails.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCodeMap } from './index.ts';
import { GAPS } from './messages.ts';
import { ROUTING, checkRouting, languageOf, routeFor } from './routing.ts';
import type { RoutingEntry, RoutingTable } from './routing.ts';
import { MapClosed, NotInRepo, QUESTION_KINDS } from './types.ts';
import type { BackEnd, BackEndId, BackEndState, TouchAnswer } from './types.ts';

const LANGUAGES = ['typescript', 'javascript'] as const;
const NOT_YET = ['routes', 'cycles', 'dead_code'];

/** A made-up back-end: every ref names one file, which `<id>.ts` uses. */
function fake(id: BackEndId, options: { readonly state?: BackEndState; readonly fails?: Error; readonly asked?: string[] } = {}): BackEnd {
  const read = { watermark: { seq: 1, stalePaths: [] }, degraded: [], capped: false };
  return {
    id,
    status: () => Promise.resolve({ id, state: options.state ?? 'ready' }),
    resolve: (_worktree, ref) => {
      options.asked?.push(id);
      if (options.fails !== undefined) return Promise.reject(options.fails);
      const file = 'symbol' in ref ? `${ref.symbol}.ts` : ref.path;
      return Promise.resolve({ ...read, targets: [{ identity: null, name: file, kind: 'file', path: file, confidence: 'EXTRACTED' as const }] });
    },
    dependents: () => {
      const file = `${id}.ts`;
      const span = { startLine: 0, startColumn: 0, endLine: 0, endColumn: 1 };
      const use = { identity: null, name: file, kind: 'file', path: file, span, hop: 1, via: 'import' as const, tier: 'grammar' as const, confidence: 'EXTRACTED' as const, handle: file };
      return Promise.resolve({ ...read, uses: [use] });
    },
  };
}

/** The table with every TypeScript and JavaScript question sent to `backEnds`. */
const sentTo = (...backEnds: BackEndId[]): RoutingTable => ROUTING.map((entry) => ({ ...entry, route: { backEnds } }));

const ask = (backEnds: Partial<Record<BackEndId, BackEnd>>, routing: RoutingTable): Promise<TouchAnswer> =>
  createCodeMap({ backEnds, routing }).touch([{ symbol: 'load' }], { worktree: '/repo' });

const gapsOf = (answer: TouchAnswer): string[] => answer.gaps.map((gap) => `${gap.code} ${gap.about}`);

test('every kind of question has a route for TypeScript and for JavaScript', () => {
  for (const language of LANGUAGES) {
    for (const kind of QUESTION_KINDS) {
      assert.equal(ROUTING.filter((entry) => entry.kind === kind && entry.language === language).length, 1, `${kind} ${language}`);
      if (!NOT_YET.includes(kind)) assert.deepEqual(routeFor(kind, language), { backEnds: ['alpha'] }, `${kind} ${language}`);
    }
  }
  checkRouting(ROUTING);
});

test('routes, cycles and dead code are not routed yet', () => {
  for (const language of LANGUAGES) {
    for (const kind of ['routes', 'cycles', 'dead_code'] as const) assert.equal(routeFor(kind, language), 'not_routed');
  }
});

test('the language of a question is that of its path', () => {
  assert.equal(languageOf({ path: 'a.js' }), 'javascript');
  assert.equal(languageOf({ symbol: 'load', path: 'lib/a.mjs' }), 'javascript');
  assert.equal(languageOf({ path: 'a.tsx' }), 'typescript');
  assert.equal(languageOf({ symbol: 'load' }), 'typescript');
});

test('a changed table needs no change of a caller', async () => {
  const backEnds = { alpha: fake('alpha'), codegraph: fake('codegraph') };
  const before = await ask(backEnds, ROUTING);
  assert.equal(before.users.back_end, 'alpha');
  const after = await ask(backEnds, sentTo('codegraph', 'alpha'));
  assert.equal(after.users.back_end, 'codegraph');
  assert.deepEqual(
    after.users.items.map((use) => use.path),
    ['codegraph.ts'],
  );
  assert.deepEqual(after.gaps, []);
});

test('the back-ends are asked in the order of the table', async () => {
  const asked: string[] = [];
  const failing = { alpha: fake('alpha', { asked, fails: new Error('invented') }), codegraph: fake('codegraph', { asked, fails: new Error('invented') }) };
  const answer = await ask(failing, sentTo('codegraph', 'alpha'));
  assert.deepEqual(asked, ['codegraph', 'alpha']);
  assert.equal(answer.users.back_end, null);
  assert.deepEqual(answer.targets, []);
  assert.deepEqual(gapsOf(answer), ['back_end_failed codegraph', 'back_end_failed alpha']);
});

test('after a back-end that fails, the next one answers and the gap names the first', async () => {
  const answer = await ask({ alpha: fake('alpha'), codegraph: fake('codegraph', { fails: new Error('invented') }) }, sentTo('codegraph', 'alpha'));
  assert.equal(answer.users.back_end, 'alpha');
  assert.equal(answer.targets.length, 1);
  assert.deepEqual(gapsOf(answer), ['back_end_failed codegraph']);
});

test('a back-end that is not available is skipped with a gap', async () => {
  for (const state of ['not_installed', 'starting', 'failed', 'off'] as const) {
    const answer = await ask({ alpha: fake('alpha'), codegraph: fake('codegraph', { state }) }, sentTo('codegraph', 'alpha'));
    assert.equal(answer.users.back_end, 'alpha', state);
    assert.deepEqual(gapsOf(answer), ['back_end_unavailable codegraph'], state);
  }
  const behind = await ask({ codegraph: fake('codegraph', { state: 'behind' }) }, sentTo('codegraph'));
  assert.equal(behind.users.back_end, 'codegraph');
  const absent = await ask({ alpha: fake('alpha') }, sentTo('codegraph', 'alpha'));
  assert.deepEqual(gapsOf(absent), ['back_end_unavailable codegraph']);
});

test('a question that the table does not route gets a gap and no error', async () => {
  const without = ROUTING.filter((entry) => entry.kind !== 'impact');
  const written: RoutingTable = ROUTING.map((entry): RoutingEntry => (entry.kind === 'impact' ? { ...entry, route: 'not_routed' } : entry));
  for (const table of [without, written]) {
    const answer = await ask({ alpha: fake('alpha') }, table);
    assert.equal(answer.users.back_end, null);
    assert.deepEqual(gapsOf(answer), ['not_routed impact']);
  }
});

test('two entries for one kind and language are refused at the start', () => {
  const twice: RoutingTable = [...ROUTING, { kind: 'impact', language: 'javascript', route: { backEnds: ['codegraph'] } }];
  assert.throws(() => checkRouting(twice), /impact.*javascript/);
  assert.throws(() => createCodeMap({ backEnds: {}, routing: twice }), /impact.*javascript/);
});

test('only an unknown repository and a closed map are thrown', async () => {
  await assert.rejects(ask({ alpha: fake('alpha', { fails: new NotInRepo('invented') }) }, ROUTING), NotInRepo);
  await assert.rejects(ask({ alpha: fake('alpha', { fails: new MapClosed('invented') }) }, ROUTING), MapClosed);
  const map = createCodeMap({ backEnds: { alpha: fake('alpha') } });
  map.close();
  await assert.rejects(map.touch([{ symbol: 'load' }], { worktree: '/repo' }), MapClosed);
});

test('each gap has words', () => {
  for (const code of ['not_found', 'ambiguous', 'capped', 'no_target', 'not_routed', 'back_end_failed', 'back_end_unavailable'] as const) {
    assert.equal(GAPS[code].length > 0, true, code);
  }
});
