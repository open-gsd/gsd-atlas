// The questions by kind: what each one gives over a real index, how a long answer comes in pages and what an answer says
// that it lacks. `CASES` is one table over one repository; a second back-end gets one line in `BACK_ENDS` and must give
// the same. Where the case is about paging, a cursor or a fault, the back-end is made up.
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { TestContext } from 'node:test';

import { allowAll, createRealRunner } from '../command-runner/index.ts';
import { openFactStore } from '../fact-store/index.ts';
import type { Reader, Resolver } from '../fact-store/index.ts';
import type { Request } from '../facts/index.ts';
import { createGovernor } from '../governor/index.ts';
import { createGrammarEngine } from '../grammar-engine/index.ts';
import { createIndexer } from '../indexer/index.ts';
import { createQuery } from '../query/index.ts';
import { createSourceTree } from '../source-tree/index.ts';
import type { SourceTree } from '../source-tree/index.ts';
import { FakeClock, createTempGitRepo, makeTempDir } from '../test-kit/index.ts';
import { createAlphaBackEnd, createCodeMap } from './index.ts';
import type { MapAnswer, MapQuestion } from './index.ts';
import type { BackEnd, MapUse, Target } from './types.ts';

const MODULES_DIR = path.resolve(import.meta.dirname, '..', '..', 'modules');

/** A store without a precise resolver: the compiler tier is not there. */
const noResolver: Resolver = async function* () {
  // resolves nothing
};

interface Made {
  readonly reader: Reader;
  readonly tree: SourceTree;
  readonly clock: FakeClock;
}

/** A back-end over the index of one repository. */
const BACK_ENDS: ReadonlyArray<{ readonly name: string; readonly create: (made: Made) => BackEnd }> = [
  { name: 'alpha', create: ({ reader, tree }) => createAlphaBackEnd({ reader: () => reader, tree }) },
];

/** A real repository, its index built by the real Indexer with the shipped language modules, and a Code Map over it. */
async function indexed(t: TestContext, files: Readonly<Record<string, string>>, options: { readonly backEnd?: number; readonly resolver?: Resolver } = {}) {
  const repo = await createTempGitRepo({ runner: createRealRunner({ decide: allowAll }), world: { committed: files } });
  const tmp = makeTempDir();
  const clock = new FakeClock(1000);
  const store = await openFactStore(
    path.join(tmp.path, 'store'),
    { resolver: options.resolver ?? noResolver, clock, gitHas: () => Promise.resolve(true) },
    { repo: 'toy', version: 'test' },
  );
  const tree = createSourceTree({ runner: createRealRunner(), repoDir: repo.dir, envOverlay: repo.envOverlay });
  const engine = createGrammarEngine();
  const indexer = createIndexer({
    tenant: 'test',
    tree,
    store,
    engine,
    roots: { repoRoot: repo.dir, userDir: path.join(tmp.path, 'user'), builtinDir: MODULES_DIR, npmRoots: [] },
    governor: createGovernor({ clock }),
    clock,
  });
  t.after(async () => {
    await indexer.stop();
    await engine.dispose();
    await store.close();
    tmp.cleanup();
    repo.cleanup();
  });
  await indexer.build(repo.dir);
  const reader = store.at(repo.dir);
  const backEnd = BACK_ENDS[options.backEnd ?? 0]!.create({ reader, tree, clock });
  const map = createCodeMap({ backEnds: { [backEnd.id]: backEnd } });
  return {
    repo,
    query: createQuery({ store, text: tree, clock }),
    ask: (question: MapQuestion) => map.ask(question, { worktree: repo.dir, waitMs: 60_000 }),
    /** Write a file and bring the index up to it. */
    async write(file: string, text: string): Promise<void> {
      repo.write(file, text);
      await indexer.build(repo.dir);
    },
  };
}

const itemsOf = (answer: MapAnswer) => answer.results?.items ?? [];
const filesOf = (answer: MapAnswer) => answer.files?.items ?? [];
const gapsOf = (answer: MapAnswer) => answer.gaps.map((gap) => gap.code);
const distinct = (values: readonly string[]): string[] => [...new Set(values)].sort();
const pathsOf = (rows: ReadonlyArray<{ readonly path: string }>): string[] => distinct(rows.map((row) => row.path));

/** `load` of `a.ts` is used in every way that the cases ask about; `g.ts` defines another `load`. */
const FILES: Readonly<Record<string, string>> = {
  'a.ts': 'export function load(): number {\n  return 1;\n}\n',
  'b.ts': "import { load } from './a';\nexport function run(): number {\n  return load();\n}\n",
  'c.ts': "import { load } from './a';\nexport const table = [load];\n",
  'd.ts': "import { run } from './b';\nexport function other(): number {\n  return run();\n}\n",
  'e.ts': "import * as a from './a';\na.load();\n",
  'f.test.ts': "import { load } from './a';\nload();\n",
  'g.ts': "export function load(): string {\n  return 'g';\n}\n",
  'h.ts': 'export async function plugin(name: string): Promise<unknown> {\n  return import(name);\n}\n',
  'i.ts': 'export class Shelf {}\nexport class Rack extends Shelf {}\n',
};

const LOAD = { symbol: 'load', path: 'a.ts' };

interface Case {
  readonly title: string;
  readonly question: MapQuestion;
  /** What the answer holds, as far as a second back-end must give the same. */
  readonly of: (answer: MapAnswer) => unknown;
  readonly expected: unknown;
  /** False where the answer says that the list can be incomplete, so that its last page is not said to be whole. */
  readonly whole?: false;
}

const CASES: readonly Case[] = [
  {
    title: 'definitions gives each definition of a name',
    question: { kind: 'definitions', target: { symbol: 'load' } },
    of: (answer) => itemsOf(answer).map((item) => [item.path, item.name, item.kind]),
    expected: [
      ['a.ts', 'load', 'function'],
      ['g.ts', 'load', 'function'],
    ],
  },
  {
    title: 'references gives each file that refers to the symbol',
    question: { kind: 'references', target: LOAD },
    of: (answer) => pathsOf(itemsOf(answer)),
    expected: ['b.ts', 'c.ts', 'e.ts', 'f.test.ts'],
  },
  {
    title: 'callers gives each function or file that calls, once',
    question: { kind: 'callers', target: LOAD },
    of: (answer) => distinct(itemsOf(answer).map((item) => item.name)),
    expected: ['e.ts', 'f.test.ts', 'run'],
  },
  {
    title: 'callees gives what a function calls, with the definition',
    question: { kind: 'callees', target: { symbol: 'run' } },
    of: (answer) => itemsOf(answer).map((item) => [item.name, item.path]),
    expected: [['load', 'a.ts']],
    // The alpha list never has the calls of a name that the function declares itself.
    whole: false,
  },
  {
    title: 'hierarchy gives the class that extends a class',
    question: { kind: 'hierarchy', target: { symbol: 'Shelf' } },
    of: (answer) => itemsOf(answer).map((item) => [item.name, item.direction, item.relation]),
    expected: [['Rack', 'subtype', 'extends']],
    whole: false,
  },
  {
    title: 'imports gives what a file imports and who imports it, in two lists',
    question: { kind: 'imports', target: { path: 'b.ts' } },
    of: (answer) => [itemsOf(answer).map((item) => item.name), (answer.importers?.items ?? []).map((item) => item.path)],
    expected: [['./a'], ['d.ts']],
  },
  {
    title: 'imports tells a computed import as one',
    question: { kind: 'imports', target: { path: 'h.ts' } },
    of: (answer) => itemsOf(answer).map((item) => [item.name, item.computed === true]),
    expected: [['(calculated)', true]],
  },
  {
    title: 'impact gives each file that uses the symbol, with the direct users first',
    question: { kind: 'impact', target: LOAD },
    of: (answer) => [pathsOf(filesOf(answer).filter((file) => file.hop === 1)), pathsOf(filesOf(answer).filter((file) => file.hop > 1))],
    expected: [['b.ts', 'c.ts', 'e.ts', 'f.test.ts'], ['d.ts']],
  },
];

for (const [at, backEnd] of BACK_ENDS.entries()) {
  describe(`each kind over the ${backEnd.name} back-end`, () => {
    for (const each of CASES) {
      test(each.title, async (t) => {
        const world = await indexed(t, FILES, { backEnd: at });
        const answer = await world.ask(each.question);
        assert.deepEqual(each.of(answer), each.expected);
        const section = answer.results ?? answer.files;
        assert.equal(section?.back_end, backEnd.name);
        assert.equal(section?.tier, 'grammar');
        assert.equal(answer.last, each.whole === false ? undefined : true);
      });
    }
  });
}

test('the five kinds give the same files as the code tools', async (t) => {
  const world = await indexed(t, FILES);
  const tool = async (kind: Request['kind'], args: Record<string, unknown>) => {
    const envelope = await world.query.ask({ protocol: 1, kind, args: { repo: world.repo.dir, ...args }, worktree: world.repo.dir } as Request);
    assert.equal(envelope.ok, true, JSON.stringify(envelope.diagnostics));
    return (envelope.data as { readonly results: ReadonlyArray<{ readonly path: string; readonly name: string; readonly kind: string; readonly section?: string; readonly via?: string }> }).results;
  };

  const definitions = await world.ask({ kind: 'definitions', target: { symbol: 'load' } });
  assert.deepEqual(pathsOf(itemsOf(definitions)), pathsOf(await tool('code_find', { name: 'load', mode: 'exact' })));

  const refs = await tool('code_refs', LOAD_ARGS);
  const references = await world.ask({ kind: 'references', target: LOAD });
  assert.deepEqual(pathsOf(itemsOf(references)), pathsOf(refs));
  assert.equal(itemsOf(references).length, refs.length);

  const callers = await world.ask({ kind: 'callers', target: LOAD });
  assert.deepEqual(pathsOf(itemsOf(callers)), pathsOf(refs.filter((ref) => ref.kind === 'call' || ref.kind === 'new' || ref.kind === 'member')));

  const imports = await world.ask({ kind: 'imports', target: { path: 'b.ts' } });
  const context = await tool('code_context', { name: 'run', path: 'b.ts' });
  assert.deepEqual(distinct(itemsOf(imports).map((item) => item.name)), distinct(context.filter((entry) => entry.section === 'import').map((entry) => entry.name)));
  const users = await tool('code_impact', { name: 'run', path: 'b.ts', depth: 1 });
  assert.deepEqual(pathsOf(imports.importers?.items ?? []), pathsOf(users.filter((user) => user.via === 'import')));

  const impact = await world.ask({ kind: 'impact', target: LOAD, depth: 2 });
  assert.deepEqual(pathsOf(filesOf(impact)), pathsOf(await tool('code_impact', { ...LOAD_ARGS, depth: 2 })));
});

const LOAD_ARGS = { name: 'load', path: 'a.ts' };

test('a name match of the grammar tier is INFERRED, and each item has its tier', async (t) => {
  const world = await indexed(t, FILES);
  const answer = await world.ask({ kind: 'references', target: LOAD });
  const call = itemsOf(answer).find((item) => item.path === 'b.ts');
  assert.deepEqual([call?.confidence, call?.tier, call?.name, call?.use], ['INFERRED', 'grammar', 'run', 'call']);
  assert.equal(
    itemsOf(answer).every((item) => item.tier === 'grammar'),
    true,
  );
});

// The index does not say whether a member site is a call, so the item says what it is: `member`. A call through an object
// of another file is found by the compiler only, so a list of a method without compiler facts is not said to be whole.
test('a method gives its calls through this, and says that the list can be incomplete', async (t) => {
  const world = await indexed(t, {
    'k.ts': 'export class Box {\n  open(): void {}\n  run(): void {\n    this.open();\n  }\n}\n',
    'm.ts': "import { Box } from './k';\nexport function use(box: Box): void {\n  box.open();\n}\n",
  });
  for (const kind of ['callers', 'references'] as const) {
    const answer = await world.ask({ kind, target: { symbol: 'open' } });
    assert.deepEqual(
      itemsOf(answer).map((item) => [item.name, item.use, item.confidence]),
      [['Box.run', 'member', 'INFERRED']],
      kind,
    );
    assert.deepEqual([gapsOf(answer), answer.last], [['precise_tier_missing'], undefined], kind);
  }
});

test('a symbol with a line names what is defined there, and a kind about a symbol says when it got a file', async (t) => {
  const world = await indexed(t, FILES);
  const byLine = await world.ask({ kind: 'callers', target: { path: 'a.ts', line: 1 } });
  assert.deepEqual(distinct(itemsOf(byLine).map((item) => item.name)), ['e.ts', 'f.test.ts', 'run']);
  const file = await world.ask({ kind: 'references', target: { path: 'a.ts' } });
  assert.deepEqual(gapsOf(file), ['needs_symbol']);
  assert.equal(file.results, undefined);
});

test('a name that no file has is told', async (t) => {
  const world = await indexed(t, FILES);
  for (const kind of ['definitions', 'references', 'callers', 'imports', 'impact'] as const) {
    const answer = await world.ask({ kind, target: { symbol: 'absent' } });
    assert.deepEqual(gapsOf(answer), ['not_found'], kind);
    // No list, and not an empty one: an empty list would read as a symbol that nobody uses.
    assert.deepEqual([answer.results, answer.files, answer.last], [undefined, undefined, undefined], kind);
  }
});

test('a file that defines nothing has an empty list of definitions, and a file that is not there is not found', async (t) => {
  const world = await indexed(t, FILES);
  const empty = await world.ask({ kind: 'definitions', target: { path: 'e.ts' } });
  assert.deepEqual([gapsOf(empty), itemsOf(empty), empty.last], [[], [], true]);
  const absent = await world.ask({ kind: 'definitions', target: { path: 'absent.ts' } });
  assert.deepEqual([gapsOf(absent), absent.results], [['not_found'], undefined]);
});

/** `count` files that each call `load` of `a.ts` `calls` times. */
function callingFiles(count: number, calls: number): Record<string, string> {
  const files: Record<string, string> = { 'a.ts': FILES['a.ts']! };
  for (let at = 0; at < count; at += 1) {
    const name = `u${String(at).padStart(2, '0')}`;
    const body = Array.from({ length: calls }, () => '  load();\n').join('');
    files[`${name}.ts`] = `import { load } from './a';\nexport function ${name}(): void {\n${body}}\n`;
  }
  return files;
}

/** Each page of a question, from the first one to the one that gives no cursor. */
async function pages(ask: (question: MapQuestion) => Promise<MapAnswer>, question: MapQuestion): Promise<MapAnswer[]> {
  const given: MapAnswer[] = [];
  let cursor: string | undefined;
  do {
    const answer = await ask(cursor === undefined ? question : { ...question, cursor });
    given.push(answer);
    cursor = answer.more;
    assert.ok(given.length < 50, 'the pages end');
  } while (cursor !== undefined);
  return given;
}

const placeOf = (item: { readonly path: string; readonly span: { readonly startLine: number; readonly startColumn: number } }): string =>
  `${item.path}:${String(item.span.startLine).padStart(4, '0')}:${String(item.span.startColumn).padStart(4, '0')}`;

test('the pages hold each reference once', async (t) => {
  const world = await indexed(t, callingFiles(12, 10));
  const given = await pages(world.ask, { kind: 'references', target: LOAD, limit: 50 });
  assert.deepEqual(
    given.map((answer) => itemsOf(answer).length),
    [50, 50, 20],
  );
  assert.equal(new Set(given.flatMap((answer) => itemsOf(answer).map(placeOf))).size, 120);
  assert.deepEqual(
    given.map((answer) => [answer.results?.total, answer.last === true, answer.more !== undefined]),
    [
      [120, false, true],
      [120, false, true],
      [120, true, false],
    ],
  );
});

test('items of equal rank come once across pages', async (t) => {
  const world = await indexed(t, callingFiles(6, 10));
  const question: MapQuestion = { kind: 'references', target: LOAD, limit: 50 };
  const first = await pages(world.ask, question);
  const places = first.flatMap((answer) => itemsOf(answer).map(placeOf));
  assert.equal(places.length, 60);
  assert.deepEqual(places, [...new Set(places)].sort(), 'each once, in the order of path, line and column');
  const second = await pages(world.ask, question);
  assert.deepEqual(
    second.map((answer) => itemsOf(answer).map(placeOf)),
    first.map((answer) => itemsOf(answer).map(placeOf)),
  );
});

/** 70 files call `load`; 60 more call a function of the first of them, and one of the 70 does so too. */
function usersOfUsers(): Record<string, string> {
  const files = callingFiles(70, 1);
  files['u01.ts'] = "import { load } from './a';\nimport { u00 } from './u00';\nexport function u01(): void {\n  load();\n  u00();\n}\n";
  for (let at = 0; at < 60; at += 1) {
    const name = `v${String(at).padStart(2, '0')}`;
    files[`${name}.ts`] = `import { u00 } from './u00';\nexport function ${name}(): void {\n  u00();\n}\n`;
  }
  return files;
}

test('the pages of an impact hold each file once', async (t) => {
  const world = await indexed(t, usersOfUsers());
  const question: MapQuestion = { kind: 'impact', target: LOAD, depth: 2, limit: 50 };
  const given = await pages(world.ask, question);
  assert.deepEqual(
    given.map((answer) => filesOf(answer).length),
    [50, 50, 30],
  );
  const all = given.flatMap(filesOf);
  assert.equal(new Set(all.map((file) => file.path)).size, 130);
  assert.deepEqual(
    all.map((file) => file.hop),
    [...Array.from({ length: 70 }, () => 1), ...Array.from({ length: 60 }, () => 2)],
  );
  assert.equal(all.find((file) => file.path === 'u01.ts')?.hop, 1);
  assert.deepEqual(
    given.map((answer) => [answer.files?.total, answer.last === true, answer.more !== undefined]),
    [
      [130, false, true],
      [130, false, true],
      [130, true, false],
    ],
  );
  const again = await pages(world.ask, question);
  assert.deepEqual(
    again.flatMap(filesOf).map((file) => file.path),
    all.map((file) => file.path),
  );
  const whole = await world.ask({ ...question, limit: 200 });
  assert.deepEqual(
    filesOf(whole).map((file) => file.path),
    all.map((file) => file.path),
  );
  assert.equal(whole.last, true);
});

test('an edit that changes no item between two pages is not told as a changed list', async (t) => {
  const world = await indexed(t, callingFiles(3, 2));
  const question: MapQuestion = { kind: 'references', target: LOAD, limit: 4 };
  const first = await world.ask(question);
  // A file of the list gets another content, with the same places in it.
  await world.write('u00.ts', `${callingFiles(3, 2)['u00.ts']!}// later\n`);
  const second = await world.ask({ ...question, cursor: first.more! });
  assert.deepEqual([gapsOf(second), itemsOf(second).length], [[], 2]);
});

test('a page after the index changed says that the list changed, and a change elsewhere does not', async (t) => {
  const world = await indexed(t, callingFiles(3, 2));
  const question: MapQuestion = { kind: 'references', target: LOAD, limit: 4 };
  const first = await world.ask(question);
  assert.deepEqual([gapsOf(first), first.degraded], [[], []]);

  await world.write('z.ts', 'export const z = 1;\n');
  const elsewhere = await world.ask({ ...question, cursor: first.more! });
  assert.deepEqual([gapsOf(elsewhere), elsewhere.degraded.includes('watermark_moved'), itemsOf(elsewhere).length], [[], true, 2]);

  // A new user that sorts before the cursor: the second page can not hold it.
  await world.write('b.ts', "import { load } from './a';\nload();\n");
  const changed = await world.ask({ ...question, cursor: first.more! });
  assert.deepEqual([gapsOf(changed), changed.degraded.includes('watermark_moved')], [['list_changed'], true]);
});

const CALLS: Readonly<Record<string, string>> = {
  'util.ts': 'export function helper(): void {}\nexport function later(): void {}\nexport class Thing {}\n',
  'main.ts': [
    "import { helper, later as soon, Thing } from './util';",
    "import * as u from './util';",
    '',
    'function local(): void {}',
    '',
    'export function main(list: number[]): void {',
    '  helper();',
    '  soon();',
    '  local();',
    '  list.push(1);',
    '  new Thing();',
    '  helper();',
    '  function inner(): void {',
    '    u.later();',
    '    local();',
    '  }',
    '  inner();',
    '}',
    '',
    'export function other(): void {',
    '  local();',
    '}',
    '',
  ].join('\n'),
};

test('callees come from inside the function', async (t) => {
  const world = await indexed(t, CALLS);
  const answer = await world.ask({ kind: 'callees', target: { symbol: 'main' } });
  // In the order of the first call; `inner()` is a name of the function itself, which the index does not keep.
  assert.deepEqual(
    itemsOf(answer).map((item) => [item.name, item.path, item.identity !== null, item.at?.span.startLine]),
    [
      ['helper', 'util.ts', true, 6],
      ['later', 'util.ts', true, 7],
      ['local', 'main.ts', true, 8],
      ['push', 'main.ts', false, 9],
      ['Thing', 'util.ts', true, 10],
    ],
  );
  assert.equal(
    itemsOf(answer).every((item) => item.tier === 'grammar' && item.confidence === 'INFERRED'),
    true,
  );
  const nested = await world.ask({ kind: 'callees', target: { symbol: 'inner' } });
  assert.deepEqual(
    itemsOf(nested).map((item) => [item.name, item.path]),
    [
      ['later', 'util.ts'],
      ['local', 'main.ts'],
    ],
  );
  assert.deepEqual(gapsOf(await world.ask({ kind: 'callees', target: { path: 'main.ts' } })), ['needs_symbol']);
});

test('callees are never told as the whole list, because a call of an own name is not in it', async (t) => {
  const world = await indexed(t, CALLS);
  for (const symbol of ['main', 'other']) {
    const answer = await world.ask({ kind: 'callees', target: { symbol } });
    assert.deepEqual([gapsOf(answer), answer.last], [['local_calls_missing'], undefined], symbol);
  }
});

const SHAPES: Readonly<Record<string, string>> = {
  'base.ts': 'export class Base {\n  run(): void {}\n}\nexport interface Runs {\n  run(): void;\n}\n',
  'mid.ts': "import { Base } from './base';\nimport type { Runs } from './base';\nexport class Mid extends Base implements Runs {\n  run(): void {}\n}\n",
  'leaf.ts': "import { Mid } from './mid';\nexport class Leaf extends Mid {\n  run(): void {}\n}\n",
};

const hierarchyOf = (answer: MapAnswer) => itemsOf(answer).map((item) => [item.name, item.direction, item.relation, item.tier, item.confidence]);

test('without the compiler, a hierarchy comes from the heritage names and says precise_tier_missing', async (t) => {
  const world = await indexed(t, SHAPES);
  const mid = await world.ask({ kind: 'hierarchy', target: { symbol: 'Mid' } });
  assert.deepEqual(hierarchyOf(mid), [
    ['Base', 'supertype', 'extends', 'grammar', 'INFERRED'],
    ['Runs', 'supertype', 'implements', 'grammar', 'INFERRED'],
    ['Leaf', 'subtype', 'extends', 'grammar', 'INFERRED'],
  ]);
  assert.deepEqual([gapsOf(mid), mid.last], [['precise_tier_missing'], undefined]);
  const runs = await world.ask({ kind: 'hierarchy', target: { symbol: 'Runs' } });
  assert.deepEqual(hierarchyOf(runs), [['Mid', 'subtype', 'implements', 'grammar', 'INFERRED']]);
  const method = await world.ask({ kind: 'hierarchy', target: { symbol: 'run', path: 'mid.ts' } });
  assert.deepEqual([hierarchyOf(method), gapsOf(method)], [[], ['precise_tier_missing']]);
});

test('without the compiler, a class whose heritage is an expression says precise_tier_missing', async (t) => {
  const world = await indexed(t, {
    'm.ts': 'export function mixin(): new () => object {\n  return class {};\n}\nexport class Mixed extends mixin() {}\n',
  });
  const answer = await world.ask({ kind: 'hierarchy', target: { symbol: 'Mixed' } });
  assert.deepEqual([hierarchyOf(answer), gapsOf(answer), answer.last], [[], ['precise_tier_missing'], undefined]);
});

/** A compiler that knows the relations of `SHAPES`. */
function compiler(): Resolver {
  const of = (file: string, qualifiedName: string, kind: 'class' | 'interface' | 'method') => ({ repo: 'toy', path: file, qualifiedName, kind });
  const base = of('base.ts', 'Base', 'class');
  const mid = of('mid.ts', 'Mid', 'class');
  const relations = [
    { from: mid, to: base, relation: 'extends' as const },
    { from: mid, to: of('base.ts', 'Runs', 'interface'), relation: 'implements' as const },
    { from: of('leaf.ts', 'Leaf', 'class'), to: mid, relation: 'extends' as const },
    { from: of('mid.ts', 'Mid.run', 'method'), to: of('base.ts', 'Base.run', 'method'), relation: 'overrides' as const },
    { from: of('leaf.ts', 'Leaf.run', 'method'), to: of('mid.ts', 'Mid.run', 'method'), relation: 'overrides' as const },
  ];
  return Object.assign(async function* () {}, {
    relations: async function* (files: readonly string[]) {
      for (const relation of relations) if (files.includes(relation.from.path)) yield { ...relation, resolver: 'scripted' };
    },
  }) as Resolver;
}

test('with the compiler, a hierarchy gives both directions and the methods that override', async (t) => {
  const world = await indexed(t, SHAPES, { resolver: compiler() });
  const mid = await world.ask({ kind: 'hierarchy', target: { symbol: 'Mid' } });
  assert.deepEqual(hierarchyOf(mid), [
    ['Base', 'supertype', 'extends', 'precise', 'EXTRACTED'],
    ['Runs', 'supertype', 'implements', 'precise', 'EXTRACTED'],
    // What a method of `Mid` overrides is above `Mid` too.
    ['Base.run', 'supertype', 'overrides', 'precise', 'EXTRACTED'],
    ['Leaf', 'subtype', 'extends', 'precise', 'EXTRACTED'],
    ['Leaf.run', 'subtype', 'overrides', 'precise', 'EXTRACTED'],
  ]);
  assert.deepEqual([gapsOf(mid), mid.results?.tier, mid.last], [[], 'precise', true]);
  const method = await world.ask({ kind: 'hierarchy', target: { symbol: 'run', path: 'mid.ts' } });
  assert.deepEqual(
    itemsOf(method).map((item) => [item.name, item.direction, item.relation, item.path]),
    [
      ['Base.run', 'supertype', 'overrides', 'base.ts'],
      ['Leaf.run', 'subtype', 'overrides', 'leaf.ts'],
    ],
  );
});

test('a kind nobody can answer says so', async (t) => {
  const world = await indexed(t, FILES);
  for (const kind of ['routes', 'cycles', 'dead_code'] as const) {
    const answer = await world.ask({ kind, target: LOAD });
    assert.deepEqual([answer.gaps, answer.results, answer.files, answer.last], [[{ code: 'not_routed', about: kind }], undefined, undefined, undefined], kind);
  }
});

// Made-up back-ends from here on.

const span = (line: number) => ({ startLine: line, startColumn: 0, endLine: line, endColumn: 1 });
const READ = { watermark: { seq: 1, stalePaths: [] }, degraded: [], capped: false };

const TARGET: Target = {
  identity: { repo: 'r', path: 'a.ts', qualifiedName: 'load', kind: 'function' },
  name: 'load',
  kind: 'function',
  path: 'a.ts',
  span: span(0),
  confidence: 'EXTRACTED',
  handle: 'a.ts',
};

const uses = (count: number): MapUse[] =>
  Array.from({ length: count }, (_, at) => ({
    identity: null,
    name: `u${String(at)}.ts`,
    kind: 'file',
    path: `u${String(at)}.ts`,
    span: span(0),
    hop: 1,
    via: 'import',
    tier: 'grammar',
    confidence: 'EXTRACTED',
    handle: `u${String(at)}`,
  }));

function madeUp(found: { readonly uses?: number; readonly capped?: boolean } = {}): BackEnd {
  return {
    id: 'alpha',
    status: () => Promise.resolve({ id: 'alpha', state: 'ready' }),
    resolve: () => Promise.resolve({ ...READ, targets: [TARGET] }),
    dependents: () => Promise.resolve({ ...READ, uses: uses(found.uses ?? 3), capped: found.capped ?? false }),
  };
}

const over = (backEnd: BackEnd) => {
  const map = createCodeMap({ backEnds: { alpha: backEnd } });
  return (question: MapQuestion) => map.ask(question, { worktree: '/repo' });
};

test('a cursor of another question is refused, with the reason', async () => {
  const ask = over(madeUp());
  const question: MapQuestion = { kind: 'impact', target: LOAD, depth: 2, limit: 2 };
  const { more } = await ask(question);
  assert.ok(more !== undefined);
  const refused = async (other: MapQuestion): Promise<unknown> => {
    const answer = await ask(other);
    return [answer.gaps, answer.files, answer.results];
  };
  const otherQuestion = [[{ code: 'bad_cursor', about: 'other_query' }], undefined, undefined];
  assert.deepEqual(await refused({ ...question, depth: 1, cursor: more }), otherQuestion, 'another depth');
  assert.deepEqual(await refused({ ...question, target: { symbol: 'load' }, cursor: more }), otherQuestion, 'another target');
  assert.deepEqual(await refused({ ...question, kind: 'callers', cursor: more }), otherQuestion, 'another kind');
  const elsewhere = await createCodeMap({ backEnds: { alpha: madeUp() } }).ask({ ...question, cursor: more }, { worktree: '/other' });
  assert.deepEqual(elsewhere.gaps, otherQuestion[0], 'another repository');
  assert.deepEqual((await ask({ ...question, cursor: 'not a cursor' })).gaps, [{ code: 'bad_cursor', about: 'malformed' }]);
  assert.deepEqual((await ask({ ...question, cursor: 'x'.repeat(5000) })).gaps, [{ code: 'bad_cursor', about: 'oversized' }]);
  // The size of a page is no part of the question.
  assert.equal(filesOf(await ask({ ...question, limit: 50, cursor: more })).length, 1);
});

test('a list that was cut is not said to be whole on its last page', async () => {
  const ask = over(madeUp({ uses: 3, capped: true }));
  const given = await pages(ask, { kind: 'impact', target: LOAD, limit: 2 });
  assert.equal(given.length, 2);
  assert.deepEqual(
    given.map((answer) => [gapsOf(answer), answer.last, answer.files?.total]),
    [
      [['capped'], undefined, 3],
      [['capped'], undefined, 3],
    ],
  );
});

test('a depth of zero and a depth over the maximum are told', async () => {
  const ask = over(madeUp());
  assert.deepEqual(gapsOf(await ask({ kind: 'impact', target: LOAD, depth: 0 })), ['depth_zero']);
  assert.deepEqual(gapsOf(await ask({ kind: 'impact', target: LOAD, depth: 9 })), ['depth_reduced']);
});

test('a back-end that does not answer a kind, and one that fails, give a gap and no list', async () => {
  const absent = await over(madeUp())({ kind: 'references', target: LOAD });
  assert.deepEqual([absent.gaps, absent.results], [[{ code: 'back_end_unavailable', about: 'alpha' }], undefined]);
  const failing = await over({ ...madeUp(), answer: () => Promise.reject(new Error('broken')) })({ kind: 'references', target: LOAD });
  assert.deepEqual([failing.gaps, failing.results], [[{ code: 'back_end_failed', about: 'alpha' }], undefined]);
});

test('an item that changes its rank between two pages is told, also when the index did not change', async () => {
  let precise = false;
  const item = (at: number, tier: 'grammar' | 'precise') => ({
    identity: null,
    name: `u${String(at)}.ts`,
    kind: 'file',
    path: `u${String(at)}.ts`,
    span: span(0),
    tier,
    confidence: 'EXTRACTED' as const,
  });
  const backEnd: BackEnd = {
    ...madeUp(),
    answer: () => Promise.resolve({ ...READ, targets: [TARGET], items: [item(0, 'grammar'), item(1, 'grammar'), item(2, precise ? 'precise' : 'grammar')] }),
  };
  const ask = over(backEnd);
  const question: MapQuestion = { kind: 'references', target: LOAD, limit: 2 };
  const { more } = await ask(question);
  precise = true;
  const second = await ask({ ...question, cursor: more! });
  assert.deepEqual(gapsOf(second), ['list_changed']);
});
