// The SDK uses of a `touch` answer: which imports and members count, what the catalog says of each, and that nothing of it
// is a judgement. The catalog is made up and held in memory.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ImportBinding, ImportSite, RefSite } from '../facts/index.ts';
import type { LookupResult } from '../sdk/index.ts';
import { GAPS, createCodeMap } from './index.ts';
import { sdkUses } from './sdk-uses.ts';
import type { SourceUses } from './sdk-uses.ts';
import type { BackEnd, SdkDeps, Target } from './types.ts';

const span = (line: number, from = 0, to = 10) => ({ startLine: line, startColumn: from, endLine: line, endColumn: to });

const binds = (imported: string, local = imported): ImportBinding => ({ imported, local });
const imports = (path: string, line: number, ...bindings: ImportBinding[]): ImportSite => ({
  path,
  span: span(line),
  style: 'es',
  ...(bindings.length === 0 ? {} : { bindings }),
});

/** `object.member` on `line`: the read of the object, and the member after its dot. */
const member = (path: string, object: string, name: string, line: number): RefSite[] => [
  { name: object, kind: 'read', importPath: path, span: span(line, 0, object.length) },
  { name, kind: 'member', importPath: path, span: span(line, object.length + 1, object.length + 1 + name.length) },
];

const file = (path: string, sites: readonly ImportSite[], refSites: readonly RefSite[] = []): SourceUses => ({ path, imports: sites, refSites });

const LINES = ['node:24.99.0', 'node:22.99.0'];
const FACTS = (symbol: string) => ({
  declaration: `made_up ${symbol}`,
  availability: [{ platform: 'node', introduced: ['1.0.0'], deprecated: [], obsoleted: [], renamed: null, replacement: null }],
  privacy_reason: null,
  source: 'https://docs.example.invalid/api.json',
  read_at: '2026-12-30T00:00:00.000Z',
});

/** What each made-up SDK lists. A lookup of anything else finds no symbol. */
const LISTED: Readonly<Record<string, readonly string[]>> = {
  'node:24.99.0': ['node:fs#readFileSync', 'node:fs#promises.readFile', 'node:fs'],
  'node:22.99.0': ['node:fs#readFileSync'],
  'types/express:4.0.0~abc': ['express'],
  'types/babel__core:7.0.0~abc': ['@babel/core#transform'],
};

function catalog(ids: readonly string[] = [...LINES, 'types/express:4.0.0~abc', 'types/babel__core:7.0.0~abc']) {
  const asked: string[] = [];
  const deps: SdkDeps = {
    ids: () => ids,
    lookup: (sdk, symbol): LookupResult => {
      asked.push(`${sdk} ${symbol}`);
      return LISTED[sdk]?.includes(symbol) === true ? FACTS(symbol) : { missing: 'symbol' };
    },
  };
  return { deps, asked };
}

const symbols = (files: readonly SourceUses[]): string[] => sdkUses(files, catalog().deps).uses.map((use) => use.symbol);

test('a named import is a use, with its place and what each Node line of the project says', () => {
  const found = sdkUses([file('a.ts', [imports('node:fs', 3, binds('readFileSync', 'read'))])], catalog().deps);
  assert.deepEqual(found, {
    uses: [
      {
        symbol: 'node:fs#readFileSync',
        uses: 1,
        places: [{ path: 'a.ts', span: span(3), confidence: 'EXTRACTED' }],
        facts: LINES.map((sdk) => ({ sdk, facts: FACTS('node:fs#readFileSync') })),
      },
    ],
    missing: false,
    cut: false,
  });
});

test('where a member of a whole module is read, the member is the use and the module is not', () => {
  assert.deepEqual(symbols([file('a.ts', [imports('fs', 0, binds('default', 'fs'))], member('fs', 'fs', 'readFileSync', 2))]), ['node:fs#readFileSync']);
  assert.deepEqual(symbols([file('a.ts', [imports('fs', 0, binds('*', 'all'))], member('fs', 'all', 'readFileSync', 2))]), ['node:fs#readFileSync']);
});

test('a member of a named import is a member of that name, and a member of an unknown object is left out', () => {
  const named = imports('node:fs', 0, binds('promises'));
  assert.deepEqual(symbols([file('a.ts', [named], member('node:fs', 'promises', 'readFile', 2))]), ['node:fs#promises', 'node:fs#promises.readFile']);
  // No read of the object stands before the dot, so the member could be one of `promises` or of another object.
  const alone: RefSite = { name: 'readFile', kind: 'member', importPath: 'node:fs', span: span(5, 20, 28) };
  assert.deepEqual(symbols([file('a.ts', [named], [alone])]), ['node:fs#promises']);
  // Where every name is the whole module, such a member can only be one of the module.
  assert.deepEqual(symbols([file('a.ts', [imports('node:fs', 0, binds('default', 'fs'))], [alone])]), ['node:fs#readFile']);
});

test('a module that is used as a whole, imported for its effect or re-exported is the use itself', () => {
  assert.deepEqual(symbols([file('a.ts', [imports('node:fs', 0, binds('default', 'fs'))])]), ['node:fs']);
  assert.deepEqual(symbols([file('a.ts', [{ path: 'node:fs', span: span(0), style: 'side-effect' }])]), ['node:fs']);
  assert.deepEqual(symbols([file('a.ts', [{ path: 'express', span: span(0), style: 'reexport' }])]), ['express']);
});

test('a package is asked about in its own type package, and a path of the project is no SDK use', () => {
  const { deps, asked } = catalog();
  const sites = [
    imports('express', 0, binds('default', 'express')),
    imports('@babel/core', 1, binds('transform')),
    imports('./load.ts', 2, binds('load')),
    imports('../up.ts', 3, binds('up')),
    imports('@/alias', 4, binds('alias')),
    imports('~/alias', 5, binds('home')),
    imports('#internal', 6, binds('inner')),
    imports('virtual:made', 7, binds('made')),
    { path: '', span: span(8), computed: true } as const,
  ];
  assert.deepEqual(
    sdkUses([file('a.ts', sites)], deps).uses.map((use) => use.symbol),
    ['express', '@babel/core#transform'],
  );
  assert.deepEqual(asked, ['types/express:4.0.0~abc express', 'types/babel__core:7.0.0~abc @babel/core#transform']);
});

test('a symbol that the catalog does not list is shown with facts null, without a gap', () => {
  const found = sdkUses([file('a.ts', [imports('node:fs', 0, binds('nothing')), imports('left-pad', 1, binds('default', 'pad'))])], catalog().deps);
  assert.deepEqual(
    found.uses.map((use) => [use.symbol, use.facts]),
    [
      ['node:fs#nothing', null],
      ['left-pad', null],
    ],
  );
  assert.equal(found.missing, false);
  // A line that does not list what another line lists says so.
  const [one] = sdkUses([file('a.ts', [imports('node:fs', 0, binds('promises'))], member('node:fs', 'promises', 'readFile', 1))], catalog().deps).uses.slice(1);
  assert.deepEqual(
    one?.facts?.map((each) => [each.sdk, each.facts === null]),
    [
      ['node:24.99.0', false],
      ['node:22.99.0', true],
    ],
  );
});

test('without a catalog every use is listed, and the facts are said to be missing', () => {
  const sites = [imports('node:fs', 0, binds('readFileSync')), imports('express', 1, binds('default', 'express'))];
  for (const deps of [catalog([]).deps, undefined]) {
    const found = sdkUses([file('a.ts', sites)], deps);
    assert.deepEqual(
      found.uses.map((use) => [use.symbol, use.facts]),
      [
        ['node:fs#readFileSync', null],
        ['express', null],
      ],
    );
    assert.equal(found.missing, true);
  }
  // Type packages without a Node line: a built-in module has no facts to be asked for.
  assert.equal(sdkUses([file('a.ts', sites)], catalog(['types/express:4.0.0~abc']).deps).missing, true);
  assert.equal(sdkUses([file('a.ts', [])], undefined).missing, false);
});

test('one symbol in several files is one row with their places, at most ten of them', () => {
  const read = (path: string) => file(path, [imports('node:fs', 0, binds('readFileSync'))]);
  const five = sdkUses(['e.ts', 'd.ts', 'c.ts', 'b.ts', 'a.ts'].map(read), catalog().deps);
  assert.equal(five.uses.length, 1);
  assert.deepEqual(
    five.uses[0]?.places.map((place) => place.path),
    ['e.ts', 'd.ts', 'c.ts', 'b.ts', 'a.ts'],
  );
  assert.equal(five.cut, false);

  const many = sdkUses(Array.from({ length: 12 }, (_, index) => read(`f${String(index)}.ts`)), catalog().deps);
  assert.deepEqual([many.uses[0]?.uses, many.uses[0]?.places.length, many.cut], [12, 10, true]);
});

test('a use is reported and not judged', () => {
  const found = sdkUses([file('a.ts', [imports('node:fs', 0, binds('readFileSync'), binds('nothing'))])], catalog().deps);
  assert.deepEqual(
    found.uses.map((use) => [use.symbol, use.facts === null]),
    [
      ['node:fs#readFileSync', false],
      ['node:fs#nothing', true],
    ],
  );
  const words = `${JSON.stringify(found)} ${GAPS.sdk_facts_missing}`;
  for (const outcome of ['proceed', 'redirect', 'escalate', 'block', 'deny', 'denied', 'allow', 'forbidden', 'unsafe', 'outdated', 'wrong', 'approved', 'rule']) {
    assert.doesNotMatch(words, new RegExp(outcome, 'i'), outcome);
  }
});

const target: Target = { identity: null, name: 'load.ts', kind: 'file', path: 'load.ts', confidence: 'EXTRACTED' };

/** A back-end with one target that `main.ts` uses directly and `start.ts` through `main.ts`. */
function backEndOf(sources: Readonly<Record<string, SourceUses>>) {
  const read = { watermark: { seq: 1, stalePaths: [] }, degraded: [], capped: false };
  const asked: string[] = [];
  const use = (path: string, hop: number) => ({
    identity: null,
    name: path,
    kind: 'file',
    path,
    span: span(0),
    hop,
    via: 'import' as const,
    tier: 'grammar' as const,
    confidence: 'EXTRACTED' as const,
    handle: path,
  });
  const backEnd: BackEnd = {
    id: 'alpha',
    status: () => Promise.resolve({ id: 'alpha', state: 'ready' }),
    resolve: () => Promise.resolve({ ...read, targets: [target] }),
    dependents: () => Promise.resolve({ ...read, uses: [use('main.ts', 1), use('start.ts', 2)] }),
    sourceOf: (_worktree, path) => {
      asked.push(path);
      return Promise.resolve({ ...read, source: sources[path] ?? null });
    },
  };
  return { backEnd, asked };
}

test("touch reads the uses of the targets' own files first, then of the direct users", async () => {
  const { backEnd, asked } = backEndOf({
    'load.ts': file('load.ts', [imports('node:fs', 0, binds('readFileSync'))]),
    'main.ts': file('main.ts', [imports('express', 0, binds('default', 'express'))]),
  });
  const answer = await createCodeMap({ backEnds: { alpha: backEnd } }).touch([{ path: 'load.ts' }], { worktree: '/repo' });
  assert.deepEqual(asked, ['load.ts', 'main.ts']);
  assert.deepEqual([answer.sdk.items.map((use) => use.symbol), answer.sdk.total, answer.sdk.back_end, answer.sdk.tier], [['node:fs#readFileSync', 'express'], 2, 'alpha', 'grammar']);
  assert.deepEqual(answer.gaps, [{ code: 'sdk_facts_missing', about: '' }]);
});

test('touch hands the SDKs of its caller on, and tells a cut list by a gap', async () => {
  const { backEnd } = backEndOf({
    'load.ts': file('load.ts', [imports('node:fs', 0, binds('readFileSync'), binds('nothing'))]),
  });
  const map = createCodeMap({ backEnds: { alpha: backEnd }, sdk: catalog().deps });
  const answer = await map.touch([{ path: 'load.ts' }], { worktree: '/repo', files: 1 });
  assert.deepEqual(
    [answer.sdk.items.map((use) => [use.symbol, use.facts?.length]), answer.sdk.total],
    [[['node:fs#readFileSync', 2]], 2],
  );
  // One file is read, since a list holds one here; the second file is not read.
  assert.deepEqual(
    answer.gaps.filter((gap) => gap.about === 'sdk'),
    [{ code: 'capped', about: 'sdk' }],
  );
});
