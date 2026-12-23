/**
 * The parser of a whole Node API document (SDK-01; plan 05-10), over invented documents. A key here is the name that code
 * imports, and a key that no import can produce holds a second `#`.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { SdkSymbolRow } from '../../fact-store/index.ts';
import { added, klass, method, nodeDocument, page, property, section } from './__fixtures__/widgets.ts';
import { parseNodeApi } from './parse.ts';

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

test('hostile input gives a result and never throws', () => {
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
  assert.equal(rowAt(rows, 'global#cogbox#teeth').kind, 'instance-property');
  assert.equal(rows.get('global#teeth'), undefined);
});
