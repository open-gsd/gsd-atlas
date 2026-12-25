/**
 * The parser of a whole Node API document (SDK-01; plan 05-10), over invented documents. A key here is the name that code
 * imports, and a key that no import can produce holds a second `#`.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { SdkSymbolRow } from '../../fact-store/index.ts';
import { added, event, klass, method, nodeDocument, page, property, section } from './__fixtures__/widgets.ts';
import type { Entry } from './__fixtures__/widgets.ts';
import { originalOf } from './owners.ts';
import { parseNodeApi } from './parse.ts';
import { builtinSince, REPLACEMENT_ALIASES, replacementIn } from './replacement.ts';

const OPTIONS = { version: '24.99.0', sourceUrl: 'https://docs.example.invalid/api/all.json', readAt: '2026-12-23T00:00:00.000Z' };

function parse(document: unknown) {
  const parsed = parseNodeApi(document, OPTIONS);
  assert.ok(!('error' in parsed), JSON.stringify(parsed));
  return parsed;
}

const rowsOf = (document: unknown): ReadonlyMap<string, SdkSymbolRow> => new Map(parse(document).symbols.map((row) => [row.key, row]));

function rowAt(rows: ReadonlyMap<string, SdkSymbolRow>, key: string): SdkSymbolRow {
  const row = rows.get(key);
  assert.ok(row !== undefined, `${key} is in: ${[...rows.keys()].join(' ')}`);
  return row;
}

test('a method, a nested promises member, a class and its static method get the keys they are imported by', () => {
  const rows = rowsOf(nodeDocument());
  for (const [key, kind] of [
    ['node:widgets', 'module'],
    ['node:widgets#spin', 'method'],
    ['node:widgets/promises', 'module'],
    ['node:widgets/promises#spin', 'method'],
    ['node:widgets#Gear', 'class'],
    ['node:widgets#Gear.make', 'method'],
    ['node:widgets#Gear.defaultTeeth', 'property'],
    ['node:widgets#rpm', 'property'],
    ['node:gadgets#wind', 'method'],
  ] as const) {
    assert.equal(rowAt(rows, key).kind, kind, key);
  }
  assert.deepEqual(rowAt(rows, 'node:widgets/promises#spin').added, ['22.0.0']);
});

test('a property named Type takes its name from the heading text', () => {
  const rows = rowsOf(nodeDocument());
  assert.equal(rowAt(rows, 'node:widgets#rpm').kind, 'property');
  assert.ok(![...rows.keys()].some((key) => key.includes('Type')), [...rows.keys()].join(' '));
});

test('an instance member gets no importable key', () => {
  const rows = rowsOf(nodeDocument());
  assert.equal(rowAt(rows, 'node:widgets#gear#turn').kind, 'instance-method');
  assert.equal(rowAt(rows, 'node:widgets#Gear#mesh').kind, 'instance-method');
  assert.equal(rowAt(rows, 'node:widgets#Gear#teeth').kind, 'instance-property');
  assert.equal(rowAt(rows, 'node:widgets#Gear#event#jam').kind, 'event');
  for (const key of ['node:widgets#turn', 'node:widgets#mesh', 'node:widgets#teeth', 'node:widgets#Gear.mesh', 'node:widgets#jam']) {
    assert.equal(rows.get(key), undefined, key);
  }
});

test('a global and a member of process get their own keys', () => {
  const rows = rowsOf(nodeDocument());
  assert.equal(rowAt(rows, 'global#sprocket').kind, 'method');
  assert.deepEqual(rowAt(rows, 'global#sprocket').added, ['20.3.0']);
  assert.equal(rowAt(rows, 'node:process#spinDown').kind, 'method');
  assert.equal(rowAt(rows, 'node:process').kind, 'module');
});

test('the entry with an added version wins', () => {
  // The module's own page has a stub without versions; another page documents the class.
  const stub = page('widgets', { stability: 1, classes: [klass('Class: `widgets.Gear`')] });
  const real = page('gadgets', { stability: 2, classes: [klass('Class: `widgets.Gear`', added('v20.5.0'))] });
  for (const modules of [
    [stub, real],
    [real, stub],
  ]) {
    const { symbols } = parse(nodeDocument({ modules }));
    const found = symbols.filter((row) => row.key === 'node:widgets#Gear');
    assert.equal(found.length, 1);
    assert.deepEqual(found[0]?.added, ['20.5.0']);
    // The page that documents it is the one whose level it takes.
    assert.equal(found[0]?.stability, '2');
    assert.equal(found[0]?.stabilityFrom, 'page');
  }
});

test('options, error codes and prose sections are counted and give no row', () => {
  const plain = parse(nodeDocument({ miscs: [] }));
  const { symbols, skipped } = parse(
    nodeDocument({
      miscs: [
        {
          type: 'misc',
          textRaw: 'Command line',
          source: 'doc/api/cli.md',
          miscs: [
            { type: 'misc', textRaw: '`--spin-faster`', stability: 1 },
            { type: 'misc', textRaw: '`ERR_WIDGET_STUCK`' },
            { type: 'misc', textRaw: 'How the wheels turn' },
          ],
        },
      ],
    }),
  );
  assert.deepEqual(symbols, plain.symbols);
  assert.equal(skipped, plain.skipped + 4);
});

test('a heading that names no plain member is counted and gives no row', () => {
  const odd = [method('`gear[Symbol.dispose]()`'), method('How to call it'), method('`widgets.bad-name()`'), {}, 7 as never];
  const plain = parse(nodeDocument({ modules: [page('widgets')] }));
  const made = parse(nodeDocument({ modules: [page('widgets', { methods: odd })] }));
  assert.deepEqual(made.symbols, plain.symbols);
  assert.equal(made.skipped, plain.skipped + odd.length);
});

test('an empty document, a bare page and a member without versions give a stated result', () => {
  for (const [document, error] of [
    [{}, 'no_apis'],
    [{ modules: [], methods: [] }, 'no_apis'],
    [null, 'not_a_document'],
    [[], 'not_a_document'],
    ['text', 'not_a_document'],
  ] as const) {
    assert.deepEqual(parseNodeApi(document, OPTIONS), { error }, JSON.stringify(document));
  }
  const bare = parse({ modules: [page('widgets')] });
  assert.deepEqual(
    bare.symbols.map((row) => row.key),
    ['node:widgets'],
  );
  const plain = rowAt(rowsOf({ modules: [page('widgets', { methods: [method('`widgets.spin()`')] })] }), 'node:widgets#spin');
  assert.deepEqual([plain.added, plain.deprecated, plain.removed, plain.stability, plain.stabilityFrom], [[], [], [], null, null]);
});

test('rows are sorted by key and a document gives the same rows again', () => {
  const first = parse(nodeDocument()).symbols;
  const keys = first.map((row) => row.key);
  assert.deepEqual(keys, [...keys].sort());
  assert.deepEqual(parse(nodeDocument()).symbols, first);
});

/** The keys of `rows` under `start`, with their kinds. */
const under = (rows: ReadonlyMap<string, SdkSymbolRow>, start: string): readonly (readonly [string, string])[] =>
  [...rows.values()].filter((row) => row.key.startsWith(start)).map((row) => [row.key, row.kind]);

test('what stands below a property is reached through it', () => {
  const tools = (more: readonly Entry[]): Entry =>
    property('`widgets.tools`', {
      methods: [method('`widgets.tools.cut(x)`'), method('`tools.bend()`'), ...more],
      properties: [
        property('`edge` Type: {number}', { properties: [property('`edge` Type: {number}')] }),
        property('{number}', { name: 'dull', properties: [property('`tip` Type: {number}')] }),
      ],
      events: [event("Event: `'snap'`")],
      classes: [klass('Class: `ToolBox`', { methods: [method('`toolBox.open()`')] })],
    });
  const parsed = (more: readonly Entry[] = []) => parse({ modules: [page('widgets', { properties: [tools(more)] })] });
  const plain = parsed();
  const rows = new Map(plain.symbols.map((row) => [row.key, row]));
  assert.deepEqual(under(rows, 'node:widgets#'), [
    ['node:widgets#tools', 'property'],
    ['node:widgets#tools#ToolBox', 'class'],
    ['node:widgets#tools#ToolBox#open', 'instance-method'],
    ['node:widgets#tools.bend', 'method'],
    ['node:widgets#tools.cut', 'method'],
    ['node:widgets#tools.dull', 'property'],
    ['node:widgets#tools.dull.tip', 'property'],
    ['node:widgets#tools.edge', 'property'],
    ['node:widgets#tools.edge.edge', 'property'],
  ]);

  // A dotted heading that does not hold the property's name says nothing of where its API is.
  const elsewhere = parsed([method('`gears.spin()`')]);
  assert.deepEqual([elsewhere.symbols, elsewhere.skipped], [plain.symbols, plain.skipped + 1]);
  const nameless = parsed([{}, 7 as never, method('How to call it'), method('`widgets.tools.bad-name()`')]);
  assert.deepEqual([nameless.symbols, nameless.skipped], [plain.symbols, plain.skipped + 4]);

  const empty = rowsOf({ modules: [page('widgets', { properties: [property('`widgets.tools`')] })] });
  assert.deepEqual([...empty.keys()], ['node:widgets', 'node:widgets#tools']);

  // A part of a module that is a module of its own has the part's keys, and the part is listed as a module.
  const types = property('`util.types`', { methods: [method('`util.types.isCog(value)`')] });
  const util = rowsOf({ modules: [page('util', { stability: 2, properties: [types] })] });
  // `sys` is the same module under its older name.
  const sys = ['node:sys', 'node:sys#types', 'node:sys#types.isCog'];
  assert.deepEqual([...util.keys()], [...sys, 'node:util', 'node:util#types', 'node:util/types', 'node:util/types#isCog']);
  assert.equal(rowAt(util, 'node:util/types').kind, 'module');
});

test('what stands below a method is an overload or a member of it', () => {
  const join = method('`widgets.join()`', {
    ...added('v20.0.0'),
    methods: [
      method('`widgets.join(options)`', { stability: 1, ...added('v22.0.0') }),
      method('`widgets.join(path[, cb])`', added('v20.0.0')),
      method('`widgets.join.skip()`'),
      method('`twist()`'),
    ],
    properties: [property('`custom` Type: {symbol}'), property('`options.detached` Type: {boolean}')],
  });
  const mesh = method('`gear.mesh()`', {
    methods: [method('`gear.mesh(other)`'), method('`gear.mesh.skip()`')],
    properties: [property('`destroyed` Type: {boolean}')],
  });
  const widgets = (methods: readonly Entry[], teeth: readonly Entry[]) =>
    parse({ modules: [page('widgets', { stability: 2, methods, classes: [klass('Class: `widgets.Gear`', { methods: teeth })] })] });
  const made = widgets([join], [mesh]);
  const rows = new Map(made.symbols.map((row) => [row.key, row]));
  assert.deepEqual(under(rows, 'node:widgets#'), [
    ['node:widgets#Gear', 'class'],
    ['node:widgets#Gear#mesh', 'instance-method'],
    ['node:widgets#join', 'method'],
    ['node:widgets#join.custom', 'property'],
    ['node:widgets#join.skip', 'method'],
  ]);
  const joined = rowAt(rows, 'node:widgets#join');
  assert.deepEqual([joined.stability, joined.added], ['2', ['20.0.0']]);
  for (const key of ['node:widgets#join.detached', 'node:widgets#options.detached']) assert.equal(rows.get(key), undefined, key);
  // The bare method, the option, and below the instance method its member and its property.
  const bare = widgets([method('`widgets.join()`')], [method('`gear.mesh()`')]);
  assert.equal(made.skipped, bare.skipped + 4);
});

test("the loader's members are members of the global require", () => {
  const resolve = method('`require.resolve(request)`', { methods: [method('`require.resolve.paths(request)`')] });
  const loader = method('`require(id)`', {
    properties: [property('`cache` Type: {Object}'), property('`main` Type: {Object}')],
    methods: [resolve],
  });
  const scope = (parts: Entry) => rowsOf({ modules: [page('modules', { modules: [section('The module scope', parts)] })] });
  const rows = scope({ methods: [loader] });
  // Older lines list the loader among the scope's variables.
  assert.deepEqual(under(scope({ vars: [loader, method('`__dirname`')] }), ''), under(rows, ''));
  assert.deepEqual(under(rows, ''), [
    ['global#require', 'method'],
    ['global#require.cache', 'property'],
    ['global#require.main', 'property'],
    ['global#require.resolve', 'method'],
    ['global#require.resolve.paths', 'method'],
  ]);
});

test('hostile input gives a result and never throws', () => {
  // Members below members are read to the depth of sections, and no further.
  let members = property('`n` Type: {number}');
  for (let depth = 0; depth < 40; depth += 1) members = property('`n` Type: {number}', { properties: [members] });
  const deep = rowsOf({ modules: [page('widgets', { properties: [members] })] });
  const named = (count: number): string => `node:widgets#${Array.from({ length: count }, () => 'n').join('.')}`;
  assert.ok(deep.has(named(33)));
  assert.ok(!deep.has(named(34)));
  for (let depth = 0; depth < 5000; depth += 1) members = property('`n` Type: {number}', { methods: [members] });
  assert.doesNotThrow(() => parseNodeApi({ modules: [page('widgets', { properties: [members] })] }, OPTIONS));

  let nested: unknown = [];
  for (let depth = 0; depth < 100_000; depth += 1) nested = [nested];
  assert.doesNotThrow(() => parseNodeApi({ modules: [page('widgets', { extra: nested })] }, OPTIONS));
  let sections: Record<string, unknown> = section('end');
  for (let depth = 0; depth < 5000; depth += 1) sections = section('deeper', { modules: [sections] });
  assert.doesNotThrow(() => parseNodeApi({ modules: [page('widgets', { modules: [sections] })] }, OPTIONS));
  const odd = JSON.parse('{"__proto__": {"a": 1}, "modules": [{"source": "doc/api/constructor.md", "type": "module"}]}') as unknown;
  assert.deepEqual(
    parse(odd).symbols.map((row) => row.key),
    ['node:constructor'],
  );
  const rows = rowsOf(nodeDocument({ modules: [page('widgets', { methods: [method('`constructor.toString()`'), property('`__proto__`')] })] }));
  assert.equal(rowAt(rows, 'node:widgets#constructor#toString').kind, 'instance-method');

  // Headings and texts of the deprecations page that are far over their bounds, and entries of no shape.
  const entries = [
    { textRaw: `DEP9001: \`widgets.${'a.'.repeat(100_000)}\``, desc: '<p>Type: Runtime</p>' },
    { textRaw: `DEP9002: ${'`widgets.a`, '.repeat(50_000)}`, desc: '<p>Type: Runtime</p>' },
    { textRaw: 'DEP9003: `widgets.long`', desc: `<p>Type: Runtime</p><p>${'<'.repeat(100_000)}${'Use `'.repeat(50_000)}</p>` },
    { textRaw: 'DEP9004: `widgets.odd`', desc: 7, meta: { changes: [7, null, { version: 7 }] } },
    { textRaw: 'DEP9005: `constructor`', desc: '<p>Type: Runtime</p>' },
    7 as never,
  ];
  const listed = { source: 'doc/api/deprecations.md', miscs: [{ modules: entries }] };
  const crafted = rowsOf({ modules: [page('widgets')], miscs: [listed] });
  assert.deepEqual([...crafted.keys()], ['node:widgets', 'node:widgets#long']);
  assert.ok((rowAt(crafted, 'node:widgets#long').note?.length ?? 0) <= 200);
});

test('only a class is placed in another module by the module name it is written on', () => {
  // `gadgets.tick` on the widgets page may be a variable that happens to be named like the module.
  const widgets = page('widgets', { methods: [method('`gadgets.tick()`')], classes: [klass('Class: `gadgets.Cog`')] });
  const rows = rowsOf(nodeDocument({ modules: [widgets, page('gadgets')] }));
  assert.equal(rowAt(rows, 'node:widgets#gadgets#tick').kind, 'instance-method');
  assert.equal(rowAt(rows, 'node:gadgets#Cog').kind, 'class');
});

test('a bare member of a section of the global page named after an object belongs to that object', () => {
  const globals = {
    type: 'misc',
    textRaw: 'Global objects',
    source: 'doc/api/globals.md',
    miscs: [{ type: 'misc', textRaw: '`cogbox`', properties: [property('`teeth` Type: {number}')] }],
  };
  const rows = rowsOf(nodeDocument({ miscs: [globals] }));
  assert.equal(rowAt(rows, 'global#cogbox.teeth').kind, 'property');
  assert.equal(rowAt(rows, 'global#cogbox').kind, 'property');
  assert.equal(rows.get('global#teeth'), undefined);
});

/** A row without its key and heading, to compare a copy with what it is a copy of. */
const factsOf = (row: SdkSymbolRow): unknown => ({ ...row, key: '', declaration: '' });

const levelOf = (rows: ReadonlyMap<string, SdkSymbolRow>, key: string): unknown[] => {
  const row = rowAt(rows, key);
  return [row.stability, row.stabilityFrom];
};

test('a module has its rows under each of its names', () => {
  // The modules and objects are Node's own names; every member is invented.
  const polish = method('`path.polish(x)`', added('v20.1.0'));
  const posix = (methods: readonly Entry[]): Entry => property('`path.posix`', { methods });
  const plain = rowsOf({ modules: [page('path', { methods: [polish] })] });
  for (const key of ['node:path/posix#polish', 'node:path/win32#polish']) {
    assert.deepEqual(factsOf(rowAt(plain, key)), factsOf(rowAt(plain, 'node:path#polish')), key);
  }
  for (const key of ['node:path/posix', 'node:path/win32']) assert.equal(rowAt(plain, key).kind, 'module', key);

  // The row that the document has under a name stays.
  const own = [method('`path.posix.wax()`'), method('`path.posix.polish(x)`', added('v22.3.0'))];
  const rows = rowsOf({ modules: [page('path', { methods: [polish], properties: [posix(own)] })] });
  assert.deepEqual(rowAt(rows, 'node:path/posix#polish').added, ['22.3.0']);
  assert.deepEqual(rowAt(rows, 'node:path/win32#polish').added, ['20.1.0']);
  assert.ok(rows.has('node:path/posix#wax'));
  assert.equal(rows.get('node:path/win32#wax'), undefined);

  const types = property('`util.types`', { methods: [method('`util.types.isCog(value)`')] });
  const util = rowsOf({ modules: [page('util', { stability: 2, methods: [method('`util.polish()`')], properties: [types] })] });
  assert.deepEqual(factsOf(rowAt(util, 'node:sys#polish')), factsOf(rowAt(util, 'node:util#polish')));
  assert.deepEqual(factsOf(rowAt(util, 'node:sys#types.isCog')), factsOf(rowAt(util, 'node:util/types#isCog')));
  assert.equal(rowAt(util, 'node:sys').kind, 'module');

  const session = klass('Class: `inspector.Session`', { methods: [method('`session.post(name)`')] });
  const inspector = (modules: readonly Entry[]) =>
    rowsOf({ modules: [page('inspector', { stability: 2, methods: [method('`inspector.polish()`')], classes: [session], modules })] });
  const promises = section('Promises API', { name: 'promises_api', stability: 1, classes: [klass('Class: `inspector.Session`')] });
  const both = inspector([promises]);
  assert.deepEqual(levelOf(both, 'node:inspector/promises#polish'), ['1', 'page']);
  assert.deepEqual(levelOf(both, 'node:inspector/promises#Session'), ['1', 'class']);
  assert.deepEqual(levelOf(both, 'node:inspector#Session'), ['2', 'page']);
  assert.equal(both.get('node:inspector/promises#Session#post'), undefined);
  const callback = inspector([]);
  for (const key of ['node:inspector/promises', 'node:inspector/promises#polish', 'node:inspector/promises#Session', 'node:inspector/promises#Session#post']) {
    assert.equal(callback.get(key), undefined, key);
  }

  const iterable = section('Iterable Compression', { name: 'iterable_compression', stability: 1, methods: [method('`polishAll(input)`')] });
  const zlib = rowsOf({ modules: [page('zlib', { stability: 2, modules: [iterable] })] });
  assert.deepEqual(levelOf(zlib, 'node:zlib/iter#polishAll'), ['1', 'class']);
  assert.equal(rowAt(zlib, 'node:zlib/iter').kind, 'module');
  assert.equal(zlib.get('node:zlib#polishAll'), undefined);

  // A document without the module gives no row of its second names.
  assert.deepEqual(
    [...rowsOf(nodeDocument()).keys()].filter((key) => /^node:(assert|inspector|path|sys|zlib)\b/.test(key)),
    [],
  );
});

test('a module in a section has the date and the level of the section', () => {
  // The two module names are Node's own; every member is invented.
  const methods = [
    method('`inspector.polish()`', added('v8.0.0')),
    method('`inspector.wax()`'),
    method('`inspector.oil()`', added('v22.6.0', 'v18.5.0')),
    method('`inspector.buff()`', { stability: 1, stabilityText: 'Stability: 1.1 - Active development' }),
    method('`inspector.scrub()`', { stability: 0 }),
  ];
  const promises = (level: number): Entry =>
    section('Promises API', {
      name: 'promises_api',
      stability: level,
      ...added('v19.0.0'),
      classes: [klass('Class: `inspector.Session`')],
      methods: [method('`inspector.brew()`', { stability: 2, ...added('v20.0.0') })],
    });
  const inspector = (modules: readonly Entry[]) => rowsOf({ modules: [page('inspector', { stability: 2, methods, modules })] });
  const facts = (rows: ReadonlyMap<string, SdkSymbolRow>, key: string): unknown[] => [...levelOf(rows, key), rowAt(rows, key).added];

  const both = inspector([promises(1)]);
  assert.deepEqual(facts(both, 'node:inspector/promises'), ['1', 'page', ['19.0.0']]);
  // A copied member has the module's level and is there no earlier than the module. One that says no date stays without.
  assert.deepEqual(facts(both, 'node:inspector/promises#polish'), ['1', 'page', ['19.0.0']]);
  assert.deepEqual(facts(both, 'node:inspector/promises#wax'), ['1', 'page', []]);
  assert.deepEqual(facts(both, 'node:inspector/promises#oil'), ['1', 'page', ['22.6.0']]);
  // A level of its own that says more than stable stays.
  assert.deepEqual(facts(both, 'node:inspector/promises#buff').slice(0, 2), ['1', 'own']);
  assert.deepEqual(facts(both, 'node:inspector/promises#scrub').slice(0, 2), ['0', 'own']);
  // What the section describes itself keeps its own row.
  assert.deepEqual(facts(both, 'node:inspector/promises#brew'), ['2', 'own', ['20.0.0']]);
  assert.deepEqual(facts(both, 'node:inspector#polish'), ['2', 'page', ['8.0.0']]);

  // A section that is not experimental gives its date alone.
  const calm = inspector([promises(2)]);
  assert.deepEqual(facts(calm, 'node:inspector/promises#polish'), ['2', 'page', ['19.0.0']]);

  // A document without the section has no such module.
  assert.deepEqual(
    [...inspector([]).keys()].filter((key) => key.startsWith('node:inspector/')),
    [],
  );
});

test('a member that two sections head keeps each its own date', () => {
  // The module name is Node's own; every member is invented.
  const cogs = (extra: Entry = {}): Entry => property('`cogs` Type: {Object}', extra);
  const promises = section('Promises API', {
    name: 'promises_api',
    ...added('v19.0.0'),
    classes: [klass('Class: `Ratchet`')],
    properties: [cogs(added('v22.6.0'))],
  });
  const common = section('Common objects', { name: 'common_objects', properties: [cogs()] });
  for (const modules of [
    [promises, common],
    [common, promises],
  ]) {
    const rows = rowsOf({ modules: [page('fs', { stability: 2, modules })] });
    assert.deepEqual(rowAt(rows, 'node:fs#cogs').added, []);
    assert.deepEqual(rowAt(rows, 'node:fs/promises#cogs').added, ['22.6.0']);
    assert.deepEqual(rowAt(rows, 'node:fs/promises').added, ['19.0.0']);
    // A bare class of the section is of the section's module too.
    assert.ok(rows.has('node:fs/promises#Ratchet'));
    assert.equal(rows.get('node:fs#Ratchet'), undefined);
  }
});

test('the strict names have the facts of the strict functions', () => {
  const pairs = [
    ['equal', 'strictEqual'],
    ['notEqual', 'notStrictEqual'],
    ['deepEqual', 'deepStrictEqual'],
    ['notDeepEqual', 'notDeepStrictEqual'],
  ] as const;
  const loose = pairs.map(([name]) => method(`\`assert.${name}()\``, { stability: 3 }));
  const strict = pairs.map(([, name]) => method(`\`assert.${name}()\``, { stability: 2, ...added('v20.1.0') }));
  const rows = rowsOf({ modules: [page('assert', { stability: 2, methods: [...loose, ...strict, method('`assert.polish()`')] })] });
  for (const [name, taken] of pairs) {
    assert.deepEqual(levelOf(rows, `node:assert#${name}`), ['3', 'own'], name);
    assert.deepEqual(levelOf(rows, `node:assert/strict#${name}`), ['2', 'own'], name);
    assert.deepEqual(factsOf(rowAt(rows, `node:assert/strict#${name}`)), factsOf(rowAt(rows, `node:assert#${taken}`)), name);
    assert.ok(rows.has(`node:assert/strict#${taken}`), taken);
  }
  assert.ok(rows.has('node:assert/strict#polish'));
  assert.equal(rowAt(rows, 'node:assert/strict').kind, 'module');

  const without = rowsOf({ modules: [page('assert', { stability: 2, methods: loose })] });
  for (const [name] of pairs) assert.equal(without.get(`node:assert/strict#${name}`), undefined, name);
});

test('the members of an object that a class describes are members of the object', () => {
  const subtle = klass('Class: `SubtleCrypto`', { methods: [method('`subtle.polish()`', added('v20.1.0'))] });
  const crypto = klass('Class: `Crypto`', { stability: 1, methods: [method('`crypto.polish()`'), method('`crypto.wax()`', { stability: 0 })] });
  const webcrypto = rowsOf({ modules: [page('webcrypto', { stability: 2, classes: [subtle, crypto] })] });
  for (const key of ['node:crypto#subtle.polish', 'node:crypto#webcrypto.subtle.polish']) {
    assert.deepEqual(levelOf(webcrypto, key), ['2', 'class'], key);
    assert.deepEqual([rowAt(webcrypto, key).kind, rowAt(webcrypto, key).added], ['method', ['20.1.0']], key);
  }
  // The row of a global takes no level but its own.
  assert.deepEqual(levelOf(webcrypto, 'global#crypto.subtle.polish'), [null, null]);
  assert.deepEqual(levelOf(webcrypto, 'node:crypto#webcrypto.polish'), ['1', 'class']);
  assert.deepEqual(levelOf(webcrypto, 'global#crypto.polish'), [null, null]);
  assert.deepEqual(levelOf(webcrypto, 'global#crypto.wax'), ['0', 'own']);
  assert.ok([...webcrypto.values()].some((row) => row.kind === 'instance-method' && row.key.endsWith('#polish')));

  const mocked = rowsOf({
    modules: [
      page('test', {
        classes: [
          klass('Class: `MockTracker`', { methods: [method('`mock.polish()`')] }),
          klass('Class: `MockTimers`', { methods: [method('`timers.polish()`')] }),
        ],
        modules: [section('Snapshots', { methods: [method('`snapshot.polish()`'), method('`assert.polish()`')] })],
      }),
    ],
  });
  for (const key of ['node:test#mock.polish', 'node:test#mock.timers.polish', 'node:test#snapshot.polish', 'node:test#assert.polish']) {
    assert.equal(rowAt(mocked, key).kind, 'method', key);
  }

  const manager = klass('Class: `LockManager`', { methods: [method('`locks.polish()`')] });
  const threads = rowsOf({
    modules: [
      page('worker_threads', {
        methods: [method('`worker.wax()`')],
        properties: [property('{LockManager}', { name: 'locks', classes: [manager] })],
      }),
    ],
  });
  for (const key of ['node:worker_threads#locks.polish', 'global#navigator.locks.polish', 'node:worker_threads#wax']) {
    assert.ok(threads.has(key), key);
  }

  const streams = rowsOf({ modules: [page('webstreams', { methods: [method('`ReadableStream.polish()`')] })] });
  assert.ok(streams.has('node:stream/web#ReadableStream.polish'));

  // Headings that lost the name of their object.
  const lost = rowsOf({
    modules: [page('inspector', { methods: [method('`registerStorage(storage)`')] })],
    globals: [page('process', { type: 'global', properties: [property('`tls_alpn` Type: {boolean}')] })],
  });
  assert.equal(rowAt(lost, 'node:process#features.tls_alpn').kind, 'property');
  assert.equal(rowAt(lost, 'node:inspector#DOMStorage.registerStorage').kind, 'method');
  for (const key of ['node:process#tls_alpn', 'node:inspector#registerStorage']) assert.equal(lost.get(key), undefined, key);
});

/** The page of the global object, with the sections and classes given. */
const globalPage = (parts: Entry): Entry => ({ type: 'misc', textRaw: 'Global objects', source: 'doc/api/globals.md', stability: 2, ...parts });
const heading = (textRaw: string, parts: Entry = {}): Entry => ({ type: 'misc', textRaw, ...parts });

test('a global headed by its bare name has a row', () => {
  const cogbox = heading('`cogbox`', {
    stability: 1,
    ...added('v20.1.0'),
    properties: [property('`teeth` Type: {number}'), property('`cogbox.hub` Type: {number}')],
  });
  const globals = globalPage({
    miscs: [
      cogbox,
      heading('Class: `Sprocket`'),
      heading('Class `Flywheel`'),
      heading('`whirl(speed)`', added('v21.0.0')),
      heading('`gears` and more'),
      // The variables of a CommonJS module are no members of the global object.
      ...['`__dirname`', '`__filename`', '`exports`', '`module`', '`require(id)`'].map((name) => heading(name)),
    ],
    globals: [heading('`axle`')],
    modules: [section('`cam`')],
  });
  const rows = rowsOf({ miscs: [globals] });
  assert.deepEqual(
    [...rows.keys()],
    ['global#Flywheel', 'global#Sprocket', 'global#axle', 'global#cogbox', 'global#cogbox.hub', 'global#cogbox.teeth', 'global#whirl'],
  );
  assert.deepEqual(
    ['global#cogbox', 'global#Sprocket', 'global#Flywheel', 'global#whirl', 'global#axle'].map((key) => rowAt(rows, key).kind),
    ['property', 'class', 'class', 'method', 'property'],
  );
  assert.deepEqual([levelOf(rows, 'global#cogbox'), rowAt(rows, 'global#cogbox').added], [['1', 'own'], ['20.1.0']]);
  assert.deepEqual(rowAt(rows, 'global#whirl').added, ['21.0.0']);
  // Only its own level: neither the page's on a heading, nor the section's on a member.
  for (const key of ['global#Sprocket', 'global#cogbox.hub', 'global#cogbox.teeth']) assert.deepEqual(levelOf(rows, key), [null, null], key);
});

test('a member of a global that a module exports has the facts of the export', () => {
  const statics = [
    method('Static method: `URL.polish(input)`', added('v20.1.0')),
    method('Static method: `URL.wax()`', { stability: 1, stabilityText: 'Experimental' }),
  ];
  const url = (parts: Entry = {}) => page('url', { stability: 2, classes: [klass('Class: `URL`', { classMethods: statics, ...parts })] });
  const global = globalPage({ classes: [klass('Class: `URL`')] });
  const rows = rowsOf({ modules: [url()], miscs: [global] });
  assert.deepEqual([rowAt(rows, 'global#URL.polish').added, levelOf(rows, 'global#URL.polish')], [['20.1.0'], [null, null]]);
  assert.deepEqual([levelOf(rows, 'global#URL.wax'), rowAt(rows, 'global#URL.wax').note], [['1', 'own'], 'Experimental']);

  // A level that the member has from its class is not copied, nor is the note.
  const levelled = rowsOf({ modules: [url({ stability: 1, stabilityText: 'Experimental' })], miscs: [global] });
  assert.deepEqual(levelOf(levelled, 'node:url#URL.polish'), ['1', 'class']);
  assert.deepEqual([levelOf(levelled, 'global#URL.polish'), rowAt(levelled, 'global#URL.polish').note], [[null, null], null]);

  // The row that the document has for the global's member stays.
  const own = globalPage({
    classes: [klass('Class: `URL`')],
    miscs: [heading('`URL`', { methods: [method('`URL.polish(input)`', added('v22.3.0'))] })],
  });
  assert.deepEqual(rowAt(rowsOf({ modules: [url()], miscs: [own] }), 'global#URL.polish').added, ['22.3.0']);

  // A document without the global gives no copy.
  assert.deepEqual(
    [...rowsOf({ modules: [url()] }).keys()].filter((key) => key.startsWith('global#')),
    [],
  );

  const subtle = klass('Class: `SubtleCrypto`', { classMethods: [method('Static method: `SubtleCrypto.polish()`')] });
  assert.ok(rowsOf({ modules: [page('webcrypto', { classes: [subtle] })] }).has('global#SubtleCrypto.polish'));
});

test('the order of the lists in the document changes no key and no fact', () => {
  const overloads = [method('`path.polish(x)`', added('v20.1.0')), method('`path.polish(x, y)`', added('v22.0.0'))];
  const path = page('path', {
    stability: 2,
    methods: overloads,
    properties: [property('`path.posix`', { methods: [method('`path.posix.wax()`'), method('`path.posix.polish(x)`', added('v22.3.0'))] })],
    modules: [
      section('Faster', { stability: 1, methods: [method('`path.hurry()`'), method('`pathPromises.hurry()`')] }),
      section('Calm', { methods: [method('`path.rest()`'), method('`pathPromises.rest()`')] }),
    ],
  });
  const url = page('url', { classes: [klass('Class: `URL`', { classMethods: [method('Static method: `URL.polish(input)`')] })] });
  const globals = globalPage({
    classes: [klass('Class: `URL`')],
    miscs: [heading('`cogbox`', { properties: [property('`teeth` Type: {number}')] }), heading('`whirl()`')],
  });
  const document = nodeDocument({ modules: [...nodeDocument().modules, path, url], miscs: [globals] });
  /** Every list of the document the other way round, apart from the versions. */
  const reversed = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(reversed).reverse();
    if (typeof value !== 'object' || value === null) return value;
    return Object.fromEntries(Object.entries(value).map(([name, held]) => [name, name === 'meta' ? held : reversed(held)]));
  };
  const facts = (from: unknown) => parse(from).symbols.map((row) => ({ ...row, declaration: '' }));
  const rows = facts(document);
  const keys = rows.map((row) => row.key);
  assert.deepEqual(keys, [...keys].sort());
  for (const key of ['node:path/win32#polish', 'global#URL.polish', 'global#cogbox.teeth', 'global#whirl']) assert.ok(keys.includes(key), key);
  assert.deepEqual(facts(reversed(document)), rows);
});

/** The row of `widgets.old`, on a page that also has the APIs a note may name. */
function noted(stabilityText: string): SdkSymbolRow {
  const widgets = page('widgets', {
    stability: 2,
    methods: [
      method('`widgets.old(a[, b])`', { stability: 0, stabilityText }),
      method('`widgets.spin()`'),
      method('`widgets.whirl()`'),
      method('`gear.turn()`'),
    ],
    classes: [klass('Class: `widgets.Gear`', { classMethods: [method('Static method: `Gear.make()`')] })],
    modules: [section('Promises API', { methods: [method('`widgetsPromises.spin()`')] })],
  });
  // `hum()` is headed without its module's name, which code writes all the same.
  const gadgets = page('gadgets', { methods: [method('`gadgets.wind()`'), method('`hum()`')] });
  return rowAt(rowsOf(nodeDocument({ modules: [widgets, gadgets] })), 'node:widgets#old');
}

test('versions are plain and listed from the highest to the lowest', () => {
  const widgets = page('widgets', {
    methods: [
      method('`widgets.spin()`', {
        meta: { added: ['v9.1.0', '24.2.0', 'v24.2.0', 'soon', 7], deprecated: 'v25.0.0', removed: ['26.0.0', 'v100.0.0'] },
      }),
      method('`widgets.wind()`', { meta: { added: 'v1.0', deprecated: [], removed: null } }),
    ],
  });
  const rows = rowsOf({ modules: [widgets] });
  const spin = rowAt(rows, 'node:widgets#spin');
  assert.deepEqual([spin.added, spin.deprecated, spin.removed], [['24.2.0', '9.1.0'], ['25.0.0'], ['100.0.0', '26.0.0']]);
  const wind = rowAt(rows, 'node:widgets#wind');
  assert.deepEqual([wind.added, wind.deprecated, wind.removed], [[], [], []]);
});

test('overloads keep the added versions of the one that goes back furthest', () => {
  // Joined, the two lists would read as absent from 14, although the API has been there since 0.
  const first = method('`widgets.spin()`', added('v0.1.0'));
  const later = method('`widgets.spin(speed)`', { meta: { added: ['v18.2.0', 'v16.4.0'], deprecated: 'v18.2.0' } });
  for (const methods of [
    [first, later],
    [later, first],
  ]) {
    const spin = rowAt(rowsOf({ modules: [page('widgets', { methods })] }), 'node:widgets#spin');
    assert.deepEqual(spin.added, ['0.1.0']);
  }
});

test('a code span that names an API of the document is the replacement', () => {
  for (const [note, key] of [
    ['Deprecated: Use [`widgets.spin()`][] instead.', 'node:widgets#spin'],
    ['Deprecated. Please use the `widgets.spin(a[, b])` instead.', 'node:widgets#spin'],
    ['Deprecated, use `widgetsPromises.spin()`.', 'node:widgets/promises#spin'],
    ['Deprecated: replaced by `gadgets.wind`.', 'node:gadgets#wind'],
    ['Deprecated: Use `gadgets.hum()` instead.', 'node:gadgets#hum'],
    ['Deprecated: Use the static method `Gear.make()` instead.', 'node:widgets#Gear.make'],
    ['Deprecated. Use `whirl` instead.', 'node:widgets#whirl'],
    ['Deprecated: Use `sprocket()` instead.', 'global#sprocket'],
    ['Deprecated: Use `node:gadgets` instead.', 'node:gadgets'],
    ['Deprecated. Check `widgets.spin` instead.', 'node:widgets#spin'],
    ['Deprecated: Use [`Unknown.thing()`][] or [`widgets.whirl()`][] instead.\nUse [`widgets.whirl()`][].', 'node:widgets#whirl'],
  ] as const) {
    assert.equal(noted(note).replacement, key, note);
  }
});

test('prose without a known API names no replacement', () => {
  for (const note of [
    'Deprecated',
    'Deprecated: Use something newer instead.',
    'Deprecated: Use widgets.spin() instead.',
    'Deprecated: Use `Elsewhere.thing()` instead.',
    'Deprecated: Do not use `widgets.spin()`.',
    'Deprecated: We do not recommend using `widgets.spin()`.',
    'Deprecated: Use of `widgets.spin()` is discouraged.',
    'Deprecated: Use the second argument of `widgets.spin()`.',
    'Deprecated: `widgets.spin()` is faster.',
    'Deprecated: Use `widgets.old()` with one argument.',
    'Deprecated: Use `gear.turn()` instead.',
  ]) {
    assert.equal(noted(note).replacement, null, note);
  }
});

test('a note that names a JavaScript built-in gives it as the replacement', () => {
  for (const [note, key] of [
    ['Deprecated: Use `Array.isArray()` instead.', 'global#Array.isArray'],
    ['Deprecated: Use [`Object.assign()`][] instead.', 'global#Object.assign'],
    ['Deprecated: Use `Error.isError` instead.', 'global#Error.isError'],
    // The first of two, and the first that Atlas knows.
    ['Deprecated: Use `Error.isError()` instead. Use `Array.isArray()` for lists.', 'global#Error.isError'],
    ['Deprecated: Use `Elsewhere.thing()` instead. Use `Array.isArray()` for lists.', 'global#Array.isArray'],
    // The table is closed, and an expression names no API.
    ['Deprecated: Use `Array.sorted()` instead.', null],
    ['Deprecated: Use `Elsewhere.thing()` instead.', null],
    ["Deprecated: Use `typeof value === 'function'` instead.", null],
  ] as const) {
    assert.equal(noted(note).replacement, key, note);
  }
  for (const [key, since] of [
    ['global#Array.isArray', '0.1.14'],
    ['global#Object.assign', '4.0.0'],
    ['global#Error.isError', '24.0.0'],
    ['global#Array.sorted', null],
    ['node:widgets#spin', null],
    ['constructor', null],
    ['__proto__', null],
  ] as const) {
    assert.equal(builtinSince(key), since, key);
  }
});

test('a note that names a nested API or a member of a global gives its key', () => {
  const old = (textRaw: string, note: string): Entry => method(textRaw, { stability: 0, stabilityText: `Deprecated: Use \`${note}\` instead.` });
  const tools = property('`widgets.tools`', { methods: [method('`widgets.tools.cut()`')] });
  const types = property('`util.types`', { methods: [method('`util.types.isCog(value)`')] });
  const globals = (teeth: readonly Entry[]): Entry => ({
    type: 'misc',
    textRaw: 'Global objects',
    source: 'doc/api/globals.md',
    miscs: [{ type: 'misc', textRaw: '`cogbox`', properties: teeth }],
  });
  const replaced = (teeth: readonly Entry[]) => {
    const widgets = page('widgets', {
      methods: [old('`widgets.a()`', 'widgets.tools.cut()'), old('`widgets.b()`', 'cogbox.teeth')],
      properties: [tools],
    });
    const util = page('util', { methods: [old('`util.isCogged()`', 'util.types.isCog()')], properties: [types] });
    const rows = rowsOf(nodeDocument({ modules: [widgets, util], miscs: [globals(teeth)] }));
    return ['node:widgets#a', 'node:widgets#b', 'node:util#isCogged'].map((key) => rowAt(rows, key).replacement);
  };
  const nested = ['node:widgets#tools.cut', 'global#cogbox.teeth', 'node:util/types#isCog'];
  assert.deepEqual(replaced([property('`teeth` Type: {number}')]), nested);
  assert.deepEqual(replaced([]), [nested[0], null, nested[2]]);
});

test('an alias entry gives its key', () => {
  assert.ok(REPLACEMENT_ALIASES.length > 0);
  for (const { phrase, key, reason } of REPLACEMENT_ALIASES) {
    assert.ok(reason.length > 0, phrase);
    assert.equal(noted(`Deprecated: Use the ${phrase} API instead.`).replacement, key, phrase);
    assert.equal(replacementIn(`Deprecated: Do not use the ${phrase} API.`, () => undefined), null, phrase);
  }
});

test('a note is one line', () => {
  const widgets = page('widgets', {
    methods: [
      method('`widgets.spin()`', {
        stability: 1,
        stabilityText: '.2 - Experimental:\n  see [`widgets.whirl()`][] and\t[the guide](guide.html#a)\u0000 **now** <b>\u202e</b>&lt;x&gt;',
      }),
      method('`widgets.long(a[, b][, c])`', { stability: 0, stabilityText: `Deprecated. ${'very '.repeat(100)}long.` }),
    ],
  });
  const rows = rowsOf({ modules: [widgets] });
  assert.equal(rowAt(rows, 'node:widgets#spin').note, 'Experimental: see widgets.whirl() and the guide now x');
  const long = rowAt(rows, 'node:widgets#long');
  assert.equal(long.note?.length, 200);
  assert.ok(long.note?.startsWith('Deprecated. very very'), long.note ?? '');
  // The heading is kept as one plain line too.
  assert.equal(long.declaration, 'widgets.long(a[, b][, c])');
});

test('an API that only the deprecations page marks is listed with its code, and its row is not changed', () => {
  const entry = (heading: string, type = 'Runtime') => ({ type: 'module', textRaw: heading, desc: `<p>Type: ${type}</p>` });
  const deprecations = {
    type: 'misc',
    textRaw: 'Deprecated APIs',
    source: 'doc/api/deprecations.md',
    miscs: [
      {
        type: 'misc',
        textRaw: 'List of deprecated APIs',
        modules: [
          entry('DEP9001: `widgets.spin(a)`'),
          entry('DEP9002: `widgets.old`'),
          entry('DEP9003: `widgets.whirl`', 'Deprecation revoked'),
          entry('DEP9004: `widgets.unknown`'),
          entry('DEP9005: `widgets.whirl` without a speed'),
          entry("DEP9006: `require('sprocket')`"),
          entry('DEP9000: `sprocket()`', 'Documentation-only'),
        ],
      },
    ],
  };
  const widgets = page('widgets', {
    stability: 2,
    methods: [method('`widgets.spin()`'), method('`widgets.old()`', { stability: 0 }), method('`widgets.whirl()`')],
  });
  const { symbols, listed_deprecations } = parse(nodeDocument({ modules: [widgets], miscs: [deprecations] }));
  assert.deepEqual(listed_deprecations, ['DEP9000', 'DEP9001']);
  const spin = symbols.find((row) => row.key === 'node:widgets#spin');
  assert.deepEqual([spin?.stability, spin?.stabilityFrom, spin?.deprecated, spin?.replacement], ['2', 'page', [], null]);
  assert.deepEqual(parse(nodeDocument()).listed_deprecations, []);
});

/** An entry of the page of deprecations. A change is a version with what happened in it. */
const gone = (textRaw: string, type: string, text = '', changes: readonly (readonly [string | string[], string])[] = []): Entry => ({
  type: 'module',
  textRaw,
  desc: `<p>Type: ${type}</p>\n<p>${text}</p>`,
  meta: { changes: changes.map(([version, description]) => ({ version, description })) },
});

const deprecationsPage = (entries: readonly Entry[]): Entry => ({
  type: 'misc',
  textRaw: 'Deprecated things',
  source: 'doc/api/deprecations.md',
  miscs: [{ type: 'misc', textRaw: 'The list', modules: entries.map((entry, at) => ({ ...entry, textRaw: `DEP${String(9001 + at)}: ${String(entry.textRaw)}` })) }],
});

test('the deprecations page gives rows to the names that no other page has', () => {
  const ended: readonly (readonly [string, string])[] = [
    ['v22.0.0', 'End-of-Life.'],
    ['v21.0.0', 'Runtime deprecation.'],
  ];
  const widgets = page('widgets', {
    stability: 2,
    methods: [method('`widgets.spin()`'), method('`widgets.makeGear()`')],
    classes: [klass('Class: `widgets.Gear`')],
  });
  const relic = (name: string, type: string, changes = ended): Entry => gone(name, type, 'It is old.', changes);
  const entries = [
    gone('`widgets.Gear()` constructor', 'Runtime', 'Use <a href="w.html#make"><code>widgets.makeGear()</code></a> instead.'),
    relic('`widgets.unwind()`', 'End-of-Life'),
    relic('`widgets.a` and `widgets.b()`', 'Documentation-only', []),
    relic('`widgets.spin()`', 'Runtime', []),
    gone('`widgets.turned`', 'Runtime', 'It was renamed to <code>widgets.spin()</code>.'),
    gone('`widgets.hidden()`', 'Runtime.', 'Use the publicly documented <code>widgets.spin()</code> instead.'),
    // What gives no row: more than a name, no version of a removal, only a part removed, taken back, no module, no type.
    relic('`widgets.c()` with a number', 'End-of-Life'),
    relic('`widgets.d()`', 'End-of-Life', [['v22.0.0', 'Runtime deprecation.']]),
    relic('`widgets.e()`', 'End-of-Life', [['v22.0.0', 'End-of-Life (for one argument).']]),
    relic('`widgets.f()`', 'Deprecation revoked', []),
    relic('`widgets.g()`', 'Revoked', []),
    relic('`widgets.h({ deep: true })`', 'Runtime', []),
    relic("`widgets.i('now')`", 'Runtime', []),
    relic('`widgets.j` `options.k`', 'Runtime', []),
    relic('`widgets.l` and `WIDGETS=1`', 'Runtime', []),
    relic('the `widgets.m` class', 'Runtime', []),
    relic('the `widgets.q`', 'Runtime', []),
    relic('the `widgets.r()` constructor', 'Runtime', []),
    relic('`widgets.n` module', 'Runtime', []),
    relic('`relic`', 'Runtime', []),
    relic('`relics.wind()`', 'Runtime', []),
    relic("`require('relics')`", 'Runtime', []),
    { type: 'module', textRaw: '`widgets.o()`' },
    relic("`require('node:relics')`", 'Documentation-only', []),
  ];
  const before = parse(nodeDocument({ modules: [deprecationsPage(entries), widgets], miscs: [] })).symbols;
  const after = parse(nodeDocument({ modules: [widgets], miscs: [deprecationsPage(entries)] })).symbols;
  assert.deepEqual(before, after);
  const rows = new Map(after.map((row) => [row.key, row]));
  const without = rowsOf(nodeDocument({ modules: [widgets], miscs: [] }));
  assert.deepEqual(
    [...rows.keys()].filter((key) => !without.has(key)),
    [
      'node:relics',
      'node:widgets#Gear.new',
      'node:widgets#a',
      'node:widgets#b',
      'node:widgets#hidden',
      'node:widgets#m',
      'node:widgets#turned',
      'node:widgets#unwind',
    ],
  );
  // A name with a row of its own keeps it.
  for (const [key, row] of without) assert.deepEqual(rows.get(key), row, key);

  const made = rowAt(rows, 'node:widgets#Gear.new');
  assert.deepEqual(
    [made.kind, made.stability, made.stabilityFrom, made.replacement, made.note],
    ['deprecated', '0', 'own', 'node:widgets#makeGear', 'Use widgets.makeGear() instead.'],
  );
  assert.deepEqual([made.added, made.deprecated, made.removed], [[], [], []]);
  assert.deepEqual([made.declaration, made.sourceUrl], ['DEP9001: widgets.Gear() constructor', OPTIONS.sourceUrl]);
  const unwound = rowAt(rows, 'node:widgets#unwind');
  assert.deepEqual([unwound.kind, unwound.stability, unwound.stabilityFrom, unwound.removed], ['removed', null, null, ['22.0.0']]);
  for (const key of ['node:widgets#a', 'node:widgets#b', 'node:relics']) assert.deepEqual(levelOf(rows, key), ['0', 'own'], key);
  for (const key of ['node:widgets#turned', 'node:widgets#hidden']) assert.equal(rowAt(rows, key).replacement, 'node:widgets#spin', key);

  const written = deprecationsPage([gone('`new widgets.Gear()`', 'Application (not for packages)')]);
  assert.equal(rowsOf(nodeDocument({ modules: [widgets], miscs: [written] })).get('node:widgets#Gear.new')?.kind, 'deprecated');

  // The names that Atlas's own tables hold are Node's; every other word here is invented.
  const buffer = page('buffer', { classes: [klass('Class: `Buffer`', { classMethods: [method('Static method: `Buffer.from(x)`')] })] });
  const crypto = page('crypto', { classes: [klass('Class: `Certificate`')] });
  const real = rowsOf({
    modules: [buffer, crypto, page('module'), page('zlib')],
    miscs: [
      globalPage({ classes: [klass('Class: `Buffer`')] }),
      deprecationsPage([
        gone('`Buffer()` constructor', 'Runtime', 'Take one of these:</p>\n<ul><li>Use <code>Buffer.from()</code>.</li></ul><p>'),
        gone('`new crypto.Certificate()`', 'Documentation-only'),
        relic('`SlowBuffer`', 'End-of-Life'),
        relic('`Module.gleam()`', 'End-of-Life'),
        // Under these names the page means a value, not the module.
        relic('`buffer.gleam()`', 'Runtime', []),
        relic('`module.gleam`', 'Runtime', []),
        relic('`zlib.gleam`', 'Runtime', []),
      ]),
    ],
  });
  for (const key of ['node:buffer#Buffer.new', 'global#Buffer.new']) {
    const row = rowAt(real, key);
    assert.deepEqual([row.kind, row.stability, row.replacement, row.note], ['deprecated', '0', 'global#Buffer.from', 'Take one of these:'], key);
  }
  // Atlas names a replacement of its own for the `Buffer` constructor alone.
  assert.equal(rowAt(real, 'node:crypto#Certificate.new').replacement, null);
  for (const key of ['node:buffer#SlowBuffer', 'node:module#gleam']) assert.equal(rowAt(real, key).kind, 'removed', key);
  assert.deepEqual(
    [...real.keys()].filter((key) => key.endsWith('gleam')),
    ['node:module#Module.gleam', 'node:module#gleam'],
  );
});

test('import.meta and the module object of a file have rows that code can reach', () => {
  // The two objects are of the language and of a file's scope; every member is invented.
  const meta = property('`meta` {Object}', {
    name: 'meta',
    properties: [property('`spin` {number}', { name: 'spin', stability: 1 })],
    methods: [method('`import.meta.turn(name)`')],
  });
  const esm = page('esm', { stability: 2, properties: [meta] });
  const rows = rowsOf({ modules: [esm] });
  assert.deepEqual([...rows.keys()], ['global#import.meta', 'global#import.meta.spin', 'global#import.meta.turn']);
  assert.deepEqual(levelOf(rows, 'global#import.meta.spin'), ['1', 'own']);
  assert.deepEqual(
    [...rows.values()].map((row) => row.kind),
    ['property', 'property', 'method'],
  );

  const parts = {
    properties: [property('`module.parent` {Object}', { name: 'parent', stability: 0 }), typed('Type: {string}', 'filename'), typed('Type: {string}', 'gleam')],
  };
  /** A newer line has a section about the object, an older one a variable of the module scope. */
  const newer = section('The `module` object', parts);
  const older = section('The module scope', { vars: [{ type: 'var', name: 'module', textRaw: 'The `module` object', ...parts }] });
  for (const form of [newer, older]) {
    const scope = rowsOf({ modules: [page('modules', { modules: [form] })] });
    assert.deepEqual(
      [...scope.keys()].filter((key) => key.startsWith('global#')),
      ['global#module', 'global#module.filename', 'global#module.parent'],
      String(form.textRaw),
    );
    assert.deepEqual(levelOf(scope, 'global#module.parent'), ['0', 'own']);
    // The object itself has no level: it is a row so that a member of it can be read.
    assert.deepEqual(levelOf(scope, 'global#module'), [null, null]);
    assert.ok(![...scope.keys()].some((key) => key.startsWith('global#') && key.endsWith('gleam')));
  }
});

test('a module that is its own export has its members under that export', () => {
  // The modules and their exports of themselves are Node's own names; every member is invented.
  const events = page('events', {
    stability: 2,
    methods: [method('`events.addSpinListener()`', added('v20.5.0'))],
    classes: [
      klass('Class: `EventEmitter`', {
        classMethods: [method('Static method: `EventEmitter.polish()`', added('v22.0.0'))],
        methods: [method('`emitter.turn()`')],
      }),
      klass('Class: `events.Gear`', { methods: [method('`gear.mesh()`')] }),
    ],
  });
  const rows = rowsOf({
    modules: [
      events,
      page('events_more'),
      page('module', { methods: [method('`module.polish()`')], classes: [klass('Class: `module.Module`')] }),
      page('stream', { methods: [method('`stream.polish()`'), method('`stream.wax()`')] }),
      page('test', { methods: [method('`polish()`'), method('`test([name])`'), method('`it([name])`')] }),
    ],
  });
  const under = 'node:events#EventEmitter.addSpinListener';
  assert.deepEqual(factsOf(rowAt(rows, under)), factsOf(rowAt(rows, 'node:events#addSpinListener')));
  assert.equal(originalOf(under), 'node:events#addSpinListener');
  // The export itself, what the document has under it and an instance member are not copied.
  assert.deepEqual(
    [...rows.keys()].filter((key) => key.startsWith('node:events#EventEmitter')),
    ['node:events#EventEmitter', 'node:events#EventEmitter#turn', 'node:events#EventEmitter.Gear', under, 'node:events#EventEmitter.polish'],
  );
  assert.deepEqual(rowAt(rows, 'node:events#EventEmitter.polish').added, ['22.0.0']);
  for (const [copy, original] of [
    ['node:module#Module.polish', 'node:module#polish'],
    ['node:stream#Stream.polish', 'node:stream#polish'],
    ['node:stream#Stream.wax', 'node:stream#wax'],
    ['node:test#test.polish', 'node:test#polish'],
    ['node:test#it.polish', 'node:test#polish'],
  ] as const) {
    assert.deepEqual(factsOf(rowAt(rows, copy)), factsOf(rowAt(rows, original)), copy);
    assert.equal(originalOf(copy), original, copy);
  }
  for (const key of ['node:module#Module.Module', 'node:test#test.test', 'node:test#test.it', 'node:test#it.test', 'node:test#it.test.polish']) {
    assert.equal(rows.get(key), undefined, key);
  }
});

/** A newer line heads a property with its type, or with a word for its argument, and names it in `name`. */
const typed = (textRaw: string, name: string, extra: Entry = {}): Entry => ({ type: 'number', name, textRaw, ...extra });

test('a property headed with its type takes its name from `name`', () => {
  const widgets = page('widgets', {
    properties: [
      typed('Type: {number}', 'rpm', { stability: 0, ...added('v20.1.0') }),
      typed('{string[]} The invented cogs.', 'cogs'),
      typed('Returns: {boolean}', 'isSpun'),
      typed('`payload` {Object}', 'cogAdded'),
      typed('Type: {string}', "[Symbol.for('widgets.gear')]"),
      typed('Some prose {number}', 'prose'),
    ],
    classes: [klass('Class: `widgets.Gear`', { properties: [typed('Type: {number}', 'teeth')] })],
  });
  const rows = rowsOf(nodeDocument({ modules: [widgets], globals: [], methods: [] }));
  assert.deepEqual([...rows.keys()].sort(), [
    'node:widgets',
    'node:widgets#Gear',
    'node:widgets#Gear#teeth',
    'node:widgets#cogAdded',
    'node:widgets#cogs',
    'node:widgets#isSpun',
    'node:widgets#rpm',
  ]);
  assert.equal(rowAt(rows, 'node:widgets#rpm').stability, '0');
  assert.deepEqual(rowAt(rows, 'node:widgets#rpm').added, ['20.1.0']);
});

test('a static method written with its module keeps the class once', () => {
  const widgets = page('widgets', {
    classes: [klass('Class: `widgets.Gear`', { classMethods: [method('Static method: `widgets.Gear.forge(teeth)`')] })],
  });
  const rows = rowsOf(nodeDocument({ modules: [widgets], globals: [], methods: [] }));
  assert.deepEqual([...rows.keys()].sort(), ['node:widgets', 'node:widgets#Gear', 'node:widgets#Gear.forge']);
});

test('a class inside a class below a property is reached through the property', () => {
  const inner = klass('Class: `gadgets.Lid`', { methods: [method('`lid.lift()`')], classes: [klass('Class: `gadgets.Pin`')] });
  const box = klass('Class: `ToolBox`', { classes: [inner], modules: [section('More', { classes: [klass('Class: `gadgets.Key`')] })] });
  const widgets = page('widgets', { properties: [property('`widgets.tools`', { classes: [box] })] });
  const rows = rowsOf(nodeDocument({ modules: [widgets, page('gadgets')] }));
  assert.deepEqual(under(rows, 'node:widgets#'), [
    ['node:widgets#tools', 'property'],
    ['node:widgets#tools#ToolBox', 'class'],
    ['node:widgets#tools#ToolBox#Key', 'class'],
    ['node:widgets#tools#ToolBox#Lid', 'class'],
    ['node:widgets#tools#ToolBox#Lid#Pin', 'class'],
    ['node:widgets#tools#ToolBox#Lid#lift', 'instance-method'],
  ]);
  assert.deepEqual(under(rows, 'node:gadgets#'), []);
});

test('nested names give no key without end, and what is over the bound is counted', () => {
  const long = (letter: string): string => letter.repeat(200);
  const leaves = Array.from({ length: 50 }, (_, index) => property(`\`leaf${String(index)}\` Type: {number}`));
  let held = property(`\`${long('a')}\` Type: {number}`, { properties: leaves });
  for (let depth = 0; depth < 20; depth += 1) held = property(`\`${long('b')}\` Type: {number}`, { properties: [held, ...leaves] });
  const made = parse({ modules: [page('widgets', { properties: [held], classes: [klass(`Class: \`${long('c')}\``, { methods: [method(`\`x.${long('d')}()\``)] })] })] });
  const longest = Math.max(...made.symbols.map((row) => row.key.length));
  assert.ok(longest <= 256, String(longest));
  // The module, the outermost property, its leaves and the class are what is left. The rest is counted where it starts.
  assert.equal(made.symbols.length, 53);
  assert.equal(made.skipped, 2);
});

test("a module that only a section makes has the section's level, and an experimental one the version of its first member", () => {
  const packed = section('Iterable Compression', {
    name: 'iterable_compression',
    stability: 1,
    methods: [method('`zlib.packGzip(source)`', added('v24.5.0', 'v23.9.0')), method('`zlib.unpackGzip(source)`', added('v24.9.0'))],
  });
  const zlib = rowsOf({ modules: [page('zlib', { stability: 2, modules: [packed] })] });
  const part = rowAt(zlib, 'node:zlib/iter');
  assert.deepEqual([part.stability, part.stabilityFrom, part.added], ['1', 'page', ['24.5.0', '23.9.0']]);

  // A page of its own that says no version has the first one of its members, when it is experimental.
  const methods = [method('`widgets.spin()`', added('v24.2.0')), method('`widgets.turn()`', added('v23.1.0')), method('`widgets.stop()`')];
  assert.deepEqual(rowAt(rowsOf({ modules: [page('widgets', { stability: 1, methods })] }), 'node:widgets').added, ['23.1.0']);
  // A stable module may be older than the members that say a version.
  assert.deepEqual(rowAt(rowsOf({ modules: [page('widgets', { stability: 2, methods })] }), 'node:widgets').added, []);
});

/** A page of deprecations and a module that has one method. Every name is invented. */
const listedRows = (entries: readonly Entry[]): ReadonlyMap<string, SdkSymbolRow> =>
  rowsOf({ modules: [page('widgets', { stability: 2, methods: [method('`widgets.spin()`')] })], miscs: [deprecationsPage(entries)] });

test('the versions of an entry and the names of a heading are bounded, since each name is given each version', () => {
  const ending = (versions: unknown): Entry => gone('`widgets.a()`', 'End-of-Life', 'It is gone.', [[versions as string, 'End-of-Life.']]);
  const many = Array.from({ length: 5_000 }, (_, at) => `v24.0.${String(at)}`);
  const removed = rowAt(listedRows([ending(many)]), 'node:widgets#a').removed;
  assert.equal(removed.length, 32);
  assert.equal(removed[0], '24.0.31');
  // Entries that name one API together keep the highest of theirs.
  const together = [ending(many.slice(0, 32)), ending(many.slice(32, 64))];
  const overloads = together.map((entry) => method('`widgets.turn()`', { meta: { removed: (entry.meta as { changes: { version: unknown }[] }).changes[0]?.version } }));
  const joined = rowAt(rowsOf({ modules: [page('widgets', { methods: overloads })] }), 'node:widgets#turn').removed;
  assert.deepEqual([joined.length, joined[0]], [32, '24.0.63']);
  // A version longer than any real one is none.
  assert.equal(listedRows([ending(`v24.0.${'1'.repeat(40)}`)]).get('node:widgets#a'), undefined);
  assert.equal(rowAt(rowsOf({ modules: [page('widgets', { methods: [method('`widgets.spin()`', added(...many))] })] }), 'node:widgets#spin').added.length, 32);

  const names = (count: number): string => Array.from({ length: count }, (_, at) => `\`w.n${String(at)}\``).join(', ');
  const named = (count: number): number =>
    [...rowsOf({ modules: [page('w')], miscs: [deprecationsPage([gone(names(count), 'Runtime')])] }).keys()].filter((key) => /#n\d+$/.test(key)).length;
  assert.equal(named(16), 16);
  assert.equal(named(17), 0);
});

test('a heading and a text of the list of deprecations are read up to their bounds', () => {
  const long = (letter: string): string => `\`widgets.${letter.repeat(100)}()\``;
  const headed = listedRows([gone(`${long('a')} and ${long('b')}`, 'Runtime')]);
  assert.deepEqual([...headed.keys()], ['node:widgets', 'node:widgets#spin']);

  const said = 'Use <code>widgets.spin()</code> instead.';
  const told = (text: string): string | null => rowAt(listedRows([gone('`widgets.a()`', 'Runtime', text)]), 'node:widgets#a').replacement;
  assert.equal(told(said), 'node:widgets#spin');
  assert.equal(told(`${'It is old. '.repeat(400)}${said}`), null);
});

test('the order of the entries of the list changes no row, and a removal is told before a deprecation', () => {
  const marked = gone('`widgets.a()`', 'Runtime', 'It is old.');
  const ended = gone('`widgets.a()`', 'End-of-Life', 'It is gone.', [['v22.0.0', 'End-of-Life.']]);
  for (const entries of [
    [marked, ended],
    [ended, marked],
  ]) {
    const row = rowAt(listedRows(entries), 'node:widgets#a');
    assert.deepEqual([row.kind, row.removed], ['removed', ['22.0.0']]);
  }
});

test('making an instance of a class that two modules write by one name gives no row', () => {
  const one = (name: string): Entry => page(name, { classes: [klass('Class: `Gear`')] });
  const rows = rowsOf({ modules: [one('widgets'), one('gadgets')], miscs: [deprecationsPage([gone('`new Gear()`', 'Runtime')])] });
  assert.ok(rows.has('node:widgets#Gear') && rows.has('node:gadgets#Gear'));
  assert.deepEqual(
    [...rows.keys()].filter((key) => key.endsWith('.new')),
    [],
  );
});

test('a character reference in the text of a deprecation is read as its character', () => {
  const note = 'Pass &lt; 2 &amp;&amp; &gt; 0 as &quot;a&quot; or &#39;b&#39;.';
  assert.equal(rowAt(listedRows([gone('`widgets.a()`', 'Runtime', note)]), 'node:widgets#a').note, `Pass < 2 && > 0 as "a" or 'b'.`);
});
