/**
 * Where an API's stability comes from, in one document and over the lines of an `engines` range (SDK-01; plan 05-10), over
 * invented documents. An unknown stability stays unknown: it never blocks.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { SdkSymbolRow } from '../../fact-store/index.ts';
import { klass, method, nodeDocument, page, property, section } from './__fixtures__/widgets.ts';
import type { Entry } from './__fixtures__/widgets.ts';
import { parseNodeApi } from './parse.ts';
import { stabilityAcross, stabilityMajor } from './stability.ts';
import type { LineStability } from './stability.ts';

function rowsOf(...modules: Entry[]): ReadonlyMap<string, SdkSymbolRow> {
  const parsed = parseNodeApi(nodeDocument({ modules, globals: [], methods: [] }), {
    version: '24.99.0',
    sourceUrl: 'https://docs.example.invalid/api/all.json',
    readAt: '2026-12-23T00:00:00.000Z',
  });
  assert.ok(!('error' in parsed), JSON.stringify(parsed));
  return new Map(parsed.symbols.map((row) => [row.key, row]));
}

const levelOf = (rows: ReadonlyMap<string, SdkSymbolRow>, key: string): unknown[] => {
  const row = rows.get(key);
  assert.ok(row !== undefined, `${key} is in: ${[...rows.keys()].join(' ')}`);
  return [row.stability, row.stabilityFrom];
};

test('a level with its sub-level in the text and one written as a number have the same major', () => {
  const rows = rowsOf(
    page('widgets', {
      methods: [
        method('`widgets.inText()`', { stability: 1, stabilityText: '.2 - Release candidate' }),
        method('`widgets.asNumber()`', { stability: 1.2, stabilityText: 'Experimental' }),
        method('`widgets.words()`', { stability: '1' }),
        method('`widgets.outside()`', { stability: 9 }),
      ],
    }),
  );
  assert.deepEqual(levelOf(rows, 'node:widgets#inText'), ['1.2', 'own']);
  assert.deepEqual(levelOf(rows, 'node:widgets#asNumber'), ['1.2', 'own']);
  assert.deepEqual(levelOf(rows, 'node:widgets#words'), [null, null]);
  assert.deepEqual(levelOf(rows, 'node:widgets#outside'), [null, null]);
  for (const [value, major] of [['1', 1], ['1.0', 1], ['1.2', 1], ['0', 0], ['2', 2], ['3', 3]] as const) {
    assert.equal(stabilityMajor(value), major, value);
  }
  for (const value of [null, '', 'stable', '1x', '4', '-1']) assert.equal(stabilityMajor(value), null, String(value));
});

test("an API's own level wins over its class's, and its class's over its page's", () => {
  const rows = rowsOf(
    page('widgets', {
      stability: 2,
      classes: [
        klass('Class: `widgets.Gear`', {
          stability: 1,
          classMethods: [method('Static method: `Gear.make()`'), method('Static method: `Gear.old()`', { stability: 0 })],
          methods: [method('`gear.mesh()`')],
        }),
        klass('Class: `widgets.Cog`', { classMethods: [method('Static method: `Cog.make()`')] }),
      ],
    }),
  );
  assert.deepEqual(levelOf(rows, 'node:widgets#Gear'), ['1', 'own']);
  assert.deepEqual(levelOf(rows, 'node:widgets#Gear.make'), ['1', 'class']);
  assert.deepEqual(levelOf(rows, 'node:widgets#Gear.old'), ['0', 'own']);
  assert.deepEqual(levelOf(rows, 'node:widgets#Gear#mesh'), ['1', 'class']);
  assert.deepEqual(levelOf(rows, 'node:widgets#Cog.make'), ['2', 'page']);
});

test('the level of a section is that of what stands in it', () => {
  const rows = rowsOf(
    page('widgets', {
      stability: 2,
      modules: [
        section('Faster spinning', {
          stability: 1,
          methods: [method('`widgets.hurry()`')],
          modules: [
            section('Still faster', { methods: [method('`widgets.rush()`')] }),
            section('Calm again', { stability: 2, methods: [method('`widgets.rest()`')] }),
          ],
        }),
        section('Plain spinning', { stability: 2, methods: [method('`widgets.idle()`')] }),
      ],
    }),
  );
  assert.deepEqual(levelOf(rows, 'node:widgets#hurry'), ['1', 'class']);
  assert.deepEqual(levelOf(rows, 'node:widgets#idle'), ['2', 'page']);
  // A section without a level hands its holder's on; one with the page's major goes back to the page.
  assert.deepEqual(levelOf(rows, 'node:widgets#rush'), ['1', 'class']);
  assert.deepEqual(levelOf(rows, 'node:widgets#rest'), ['2', 'page']);
});

test('a class and what stands below a member take the level around them', () => {
  const holder = property('`widgets.tools`', { stability: 1, methods: [method('`widgets.tools.cut()`')] });
  const rows = rowsOf(
    page('widgets', {
      stability: 2,
      properties: [holder],
      modules: [
        section('Faster spinning', {
          stability: 1,
          properties: [property('`widgets.jigs`', { methods: [method('`widgets.jigs.hold()`')] })],
          classes: [
            klass('Class: `widgets.Gear`', { classMethods: [method('Static method: `Gear.make()`')] }),
            klass('Class: `widgets.Cog`', { stability: 2, classMethods: [method('Static method: `Cog.make()`')] }),
          ],
        }),
      ],
    }),
  );
  assert.deepEqual(levelOf(rows, 'node:widgets#Gear'), ['1', 'class']);
  assert.deepEqual(levelOf(rows, 'node:widgets#Gear.make'), ['1', 'class']);
  assert.deepEqual(levelOf(rows, 'node:widgets#Cog'), ['2', 'own']);
  assert.deepEqual(levelOf(rows, 'node:widgets#Cog.make'), ['2', 'class']);
  assert.deepEqual(levelOf(rows, 'node:widgets#jigs.hold'), ['1', 'class']);
  assert.deepEqual(levelOf(rows, 'node:widgets#tools.cut'), ['1', 'class']);
});

test('a level that only one of two entries has from a section does not speak for the API', () => {
  const faster = (methods: readonly Entry[]): Entry => section('Faster spinning', { stability: 1, methods });
  const plain = method('`widgets.spin()`');
  const both = rowsOf(page('widgets', { stability: 2, methods: [plain], modules: [faster([method('`widgets.spin(speed)`')])] }));
  assert.deepEqual(levelOf(both, 'node:widgets#spin'), ['2', 'page']);
  const marked = rowsOf(page('widgets', { stability: 2, modules: [faster([plain]), faster([method('`widgets.spin(speed)`')])] }));
  assert.deepEqual(levelOf(marked, 'node:widgets#spin'), ['1', 'class']);
});

test('a module that only the members of a section name takes no level from them', () => {
  const faster = section('Faster spinning', { stability: 1, methods: [method('`widgetsPromises.spin()`')] });
  const rows = rowsOf(page('widgets', { stability: 2, modules: [faster] }));
  assert.deepEqual(levelOf(rows, 'node:widgets/promises#spin'), ['1', 'class']);
  assert.deepEqual(levelOf(rows, 'node:widgets/promises'), [null, null]);
  // A member outside the section gives the page's level, whichever of the two is read first.
  const calm = section('Calm spinning', { methods: [method('`widgetsPromises.wind()`')] });
  for (const modules of [
    [faster, calm],
    [calm, faster],
  ]) {
    assert.deepEqual(levelOf(rowsOf(page('widgets', { stability: 2, modules })), 'node:widgets/promises'), ['2', 'page']);
  }
});

test('a level that only one overload has does not speak for the API', () => {
  const stable = method('`widgets.spin()`', { meta: { added: 'v20.0.0' } });
  const marked = method('`widgets.spin(speed)`', { stability: 0, meta: { added: 'v20.0.0' } });
  for (const methods of [
    [stable, marked],
    [marked, stable],
  ]) {
    assert.deepEqual(levelOf(rowsOf(page('widgets', { stability: 2, methods })), 'node:widgets#spin'), ['2', 'page']);
  }
  assert.deepEqual(levelOf(rowsOf(page('widgets', { stability: 2, methods: [marked, marked] })), 'node:widgets#spin'), ['0', 'own']);
});

test('a level that a page has only from one of its miscs is not the level of the page', () => {
  const early = { stability: 1, stabilityText: '.1 - Early words' };
  const spinning = (misc?: Entry): Entry =>
    page('widgets', {
      ...early,
      ...(misc === undefined ? {} : { miscs: [section('Tuning hooks', misc)] }),
      methods: [method('`widgets.spin()`'), method('`widgets.rush()`', { stability: 1 })],
      modules: [section('Faster spinning', { stability: 1, methods: [method('`widgets.hurry()`')] })],
    });
  const levels = (entry: Entry): unknown[] => {
    const rows = rowsOf(entry);
    return ['node:widgets', 'node:widgets#spin', 'node:widgets#rush', 'node:widgets#hurry'].map((key) => levelOf(rows, key));
  };

  // One of the page's parts has this level and these words: the generator lifted them, and the page has none.
  assert.deepEqual(levels(spinning(early)), [[null, null], [null, null], ['1', 'own'], ['1', 'class']]);
  assert.equal(rowsOf(spinning(early)).get('node:widgets')?.note, null);

  // Without such a part, with other words or with another level, the level is the page's own.
  const kept = [['1.1', 'own'], ['1.1', 'page'], ['1', 'own'], ['1.1', 'page']];
  for (const misc of [undefined, { stability: 1, stabilityText: '.1 - Other words' }, { stability: 2, stabilityText: '.1 - Early words' }]) {
    assert.deepEqual(levels(spinning(misc)), kept, JSON.stringify(misc));
  }

  // Without words on either, nothing shows that the level was lifted.
  const silent = rowsOf(
    page('widgets', { stability: 1, miscs: [section('Tuning hooks', { stability: 1 })], methods: [method('`widgets.spin()`')] }),
  );
  assert.deepEqual(levelOf(silent, 'node:widgets'), ['1', 'own']);
  assert.deepEqual(levelOf(silent, 'node:widgets#spin'), ['1', 'page']);

  // The page of Node's own where this is so, with an API that only the page would give a level.
  const loader = rowsOf(
    page('module', { ...early, miscs: [section('Tuning hooks', early)], methods: [method('`module.createRequire(filename)`')] }),
  );
  assert.deepEqual(levelOf(loader, 'node:module#createRequire'), [null, null]);
});

const own = (stability: string): LineStability['row'] => ({ stability, stabilityFrom: 'own' });
const fromPage = (stability: string): LineStability['row'] => ({ stability, stabilityFrom: 'page' });
const UNKNOWN = { stability: null, from: null, version: null };
const across = (...lines: LineStability[]) => stabilityAcross(lines, { lowestMajor: 22 });

test("a page's level counts when the lowest and the newest line both give it", () => {
  assert.deepEqual(across({ version: '22.9.0', row: fromPage('1') }, { version: '26.1.0', row: fromPage('1.2') }), {
    stability: '1.2',
    from: 'page',
    version: '26.1.0',
  });
  // The newest line has the page but no longer this member: its page still speaks.
  assert.deepEqual(across({ version: '22.9.0', row: fromPage('1') }, { version: '26.1.0', page: { stability: '1' } }), {
    stability: '1',
    from: 'page',
    version: '26.1.0',
  });
  assert.deepEqual(across({ version: '22.9.0', row: fromPage('1') }, { version: '26.1.0', page: { stability: '2' } }), UNKNOWN);
  // One line is both the lowest and the newest.
  assert.deepEqual(across({ version: '22.9.0', row: fromPage('1') }), { stability: '1', from: 'page', version: '22.9.0' });
});

test('a marker only in the lowest line does not count', () => {
  const nothing = { stability: null, stabilityFrom: null } as const;
  assert.deepEqual(across({ version: '26.1.0', row: nothing }, { version: '22.9.0', row: fromPage('1') }), UNKNOWN);
  assert.deepEqual(across({ version: '22.9.0', row: fromPage('1') }, { version: '26.1.0', page: { stability: null } }), UNKNOWN);
  // Nor one only in the newest line, or in a line between them.
  assert.deepEqual(across({ version: '22.9.0', row: nothing }, { version: '26.1.0', row: fromPage('1') }), UNKNOWN);
  assert.deepEqual(across({ version: '24.9.0', row: fromPage('1') }, { version: '26.1.0', row: fromPage('1') }), UNKNOWN);
});

test('a marker in the lowest line counts when the newest does not document the page', () => {
  assert.deepEqual(across({ version: '22.9.0', row: fromPage('1') }, { version: '26.1.0' }), {
    stability: '1',
    from: 'page',
    version: '22.9.0',
  });
});

test('a lowest line without the page leaves the word to the lowest line that has it', () => {
  // The lowest line's document is held and has neither a row of the API nor the module's page.
  const without = { version: '22.9.0' };
  const newest = { version: '26.1.0', row: fromPage('1.2'), page: { stability: '1.2' } };
  const agreed = { stability: '1.2', from: 'page', version: '26.1.0' };
  assert.deepEqual(across(without, { version: '24.9.0', row: fromPage('1') }, newest), agreed);
  assert.deepEqual(across(without, { version: '24.9.0', page: { stability: '1' } }, newest), agreed);
  // The two that have the page disagree, or the lower of them says no level.
  assert.deepEqual(across(without, { version: '24.9.0', row: fromPage('2') }, newest), UNKNOWN);
  assert.deepEqual(across(without, { version: '24.9.0', page: { stability: null } }, newest), UNKNOWN);
  assert.deepEqual(across(without, { version: '24.9.0', row: { stability: null, stabilityFrom: null } }, newest), UNKNOWN);
  // Only one line of the range has the page: it decides.
  assert.deepEqual(across(without, newest), agreed);
  assert.deepEqual(across(without, { version: '24.9.0', row: fromPage('1'), page: { stability: '1' } }, { version: '26.1.0' }), {
    stability: '1',
    from: 'page',
    version: '24.9.0',
  });
  // No line has a row for the module, as for a global: a line without the API's row may still have the page.
  assert.deepEqual(across(without, { version: '26.1.0', row: fromPage('1') }), UNKNOWN);
  // Without the lowest line's document nothing is known, and a line below the range does not stand in for it.
  assert.deepEqual(across({ version: '24.9.0', row: fromPage('1') }, newest), UNKNOWN);
  assert.deepEqual(across({ version: '20.9.0', row: fromPage('1') }, newest), UNKNOWN);
});

test("the newest line that documents an API has the word on its own level", () => {
  assert.deepEqual(across({ version: '22.9.0', row: own('1') }, { version: '26.1.0', row: own('2') }, { version: '24.0.0', row: own('1.1') }), {
    stability: '2',
    from: 'own',
    version: '26.1.0',
  });
  // Removed in the newest line: the newest line that still has it speaks.
  assert.deepEqual(across({ version: '22.9.0', row: own('1') }, { version: '24.0.0', row: own('0') }, { version: '26.1.0' }), {
    stability: '0',
    from: 'own',
    version: '24.0.0',
  });
  // A marker that the newest line dropped is not brought back from an older one.
  assert.deepEqual(across({ version: '22.9.0', row: own('1') }, { version: '26.1.0', row: fromPage('2') }), UNKNOWN);
  assert.deepEqual(across({ version: '22.9.0', row: own('1'), page: { stability: '2' } }, { version: '26.1.0', row: fromPage('2') }), {
    stability: '2',
    from: 'page',
    version: '26.1.0',
  });
  assert.deepEqual(across({ version: '26.1.0', row: { stability: '1', stabilityFrom: 'class' } }), {
    stability: '1',
    from: 'class',
    version: '26.1.0',
  });
});

test('nothing anywhere is unknown', () => {
  const rows = rowsOf(page('widgets', { methods: [method('`widgets.spin()`')] }));
  assert.deepEqual(levelOf(rows, 'node:widgets#spin'), [null, null]);
  const nothing = { stability: null, stabilityFrom: null } as const;
  assert.deepEqual(across({ version: '22.9.0', row: nothing }, { version: '26.1.0', row: nothing }), UNKNOWN);
  assert.deepEqual(across(), UNKNOWN);
  assert.deepEqual(across({ version: '26.1.0' }), UNKNOWN);
});
