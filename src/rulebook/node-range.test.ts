// Availability of a Node API over an `engines` range (PROF-06; D-07). Every version list here is invented.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { satisfies } from 'semver';
import { availabilityOver, effectiveRange, linesBefore, linesFrom, linesIn, type Availability } from './node-range.ts';

interface Case {
  readonly added: readonly string[];
  readonly removed?: readonly string[];
  readonly engines: string | null;
  /** The lacking ranges, `present` for none. */
  readonly expect: readonly string[] | 'present' | 'unknown';
}

const answer = (expect: Case['expect']): Availability =>
  expect === 'present' || expect === 'unknown' ? { state: expect } : { state: 'absent', lacking: expect };

function check(cases: readonly Case[]): void {
  for (const { added, removed = [], engines, expect } of cases) {
    const label = `added ${JSON.stringify(added)} removed ${JSON.stringify(removed)} engines ${JSON.stringify(engines)}`;
    assert.deepEqual(availabilityOver({ added, removed, engines }), answer(expect), label);
  }
}

test('added in exactly the floor is available', () => {
  check([
    { added: ['24.18.0'], engines: '>=24.18.0', expect: 'present' },
    { added: ['24.16.0'], engines: '>=24.16.0', expect: 'present' },
    { added: ['24.16.0'], engines: '^24.16.0', expect: 'present' },
    { added: ['20.0.0'], engines: '>=24.16.0', expect: 'present' },
  ]);
});

test('one patch above the floor lacks the floor', () => {
  check([
    { added: ['24.16.1'], engines: '>=24.16.0', expect: ['>=24.16.0 <24.16.1'] },
    { added: ['24.18.0'], engines: '>=24.16.0', expect: ['>=24.16.0 <24.18.0'] },
    { added: ['24.18.0'], engines: '>24.16.0', expect: ['>=24.16.1 <24.18.0'] },
  ]);
});

test('a back-port covers its own line only', () => {
  const added = ['24.2.0', '22.17.0'];
  check([
    { added, engines: '>=24.16.0', expect: 'present' },
    { added, engines: '>=22.17.0 <23 || >=24.2.0', expect: 'present' },
    { added, engines: '>=22.17.0', expect: ['23.x', '>=24.0.0 <24.2.0'] },
    { added, engines: '>=22.0.0', expect: ['>=22.0.0 <22.17.0', '23.x', '>=24.0.0 <24.2.0'] },
    // An old line far below the range does not hide the part of a listed line that lacks the API.
    { added, engines: '>=24.0.0', expect: ['>=24.0.0 <24.2.0'] },
  ]);
});

test('two entries on one line are read as the earliest one', () => {
  check([
    { added: ['24.9.0', '24.4.0'], engines: '>=24.4.0', expect: 'present' },
    { added: ['24.9.0', '24.4.0'], engines: '>=24.2.0', expect: ['>=24.2.0 <24.4.0'] },
    // Such a list is not a clean back-port list, so a line it skips is not reported.
    { added: ['18.7.0', '18.0.0', '16.17.0'], engines: '>=16.17.0', expect: 'present' },
    { added: ['18.0.0', '16.17.0'], engines: '>=16.17.0', expect: ['17.x'] },
  ]);
});

test('a very old entry means present from there on', () => {
  check([
    { added: ['0.5.0', '18.0.0'], engines: '>=16', expect: 'present' },
    { added: ['0.1.92', '22.16.0'], engines: '>=22.12.0', expect: 'present' },
    { added: ['0.5.0', '18.0.0'], engines: '>=0.1.0 <1', expect: ['>=0.1.0 <0.5.0'] },
  ]);
});

test('an entry more than one major below the range fills the skipped lines', () => {
  const added = ['24.2.0', '20.5.0'];
  check([
    { added, engines: '>=22', expect: ['>=24.0.0 <24.2.0'] },
    { added, engines: '>=21', expect: ['21.x', '22.x', '23.x', '>=24.0.0 <24.2.0'] },
  ]);
});

test('each part of a split range is named from its own lowest version', () => {
  check([{ added: ['24.18.0'], engines: '>=20.12 <21 || >=24.16.0', expect: ['20.x', '>=24.16.0 <24.18.0'] }]);
});

test('a removal ends the availability', () => {
  check([
    { added: ['20.0.0'], removed: ['25.0.0'], engines: '>=24', expect: ['>=25.0.0'] },
    { added: ['20.0.0'], removed: ['25.0.0'], engines: '>=24 <25', expect: 'present' },
    { added: ['20.0.0'], removed: ['25.0.0'], engines: '>=27', expect: ['>=27.0.0'] },
    { added: ['20.0.0'], removed: ['24.18.0'], engines: '>=24.16.0', expect: ['>=24.18.0'] },
    {
      added: ['24.2.0', '22.17.0'],
      removed: ['25.0.0', '22.20.0'],
      engines: '>=22.17.0',
      expect: ['>=22.20.0 <23.0.0', '23.x', '>=24.0.0 <24.2.0', '>=25.0.0'],
    },
    // Listed as added again after the removal: the removal does not carry to later lines.
    { added: ['20.0.0', '22.4.0'], removed: ['21.0.0'], engines: '>=22.4.0', expect: 'present' },
  ]);
});

test('lacking ranges have one form per kind', () => {
  check([{ added: ['20.5.0'], removed: ['25.0.0'], engines: '>=19.0.0', expect: ['19.x', '>=20.0.0 <20.5.0', '>=25.0.0'] }]);
});

test('the order of the lists does not change the answer', () => {
  const engines = '>=22.0.0';
  for (const added of [
    ['24.2.0', '22.17.0', '20.5.0'],
    ['20.5.0', '24.2.0', '22.17.0'],
    ['22.17.0', '20.5.0', '24.2.0'],
  ]) {
    for (const removed of [
      ['25.0.0', '22.20.0'],
      ['22.20.0', '25.0.0'],
    ]) {
      check([{ added, removed, engines, expect: ['>=22.0.0 <22.17.0', '>=22.20.0 <23.0.0', '>=24.0.0 <24.2.0', '>=25.0.0'] }]);
    }
  }
});

test('a prerelease counts as its release', () => {
  check([
    { added: ['24.2.0-rc.1'], engines: '>=24.1.0', expect: ['>=24.1.0 <24.2.0'] },
    { added: ['v24.2.0'], engines: '>=24.2.0', expect: 'present' },
    { added: ['20.0.0'], removed: ['25.0.0-nightly.1'], engines: '>=24', expect: ['>=25.0.0'] },
  ]);
});

test('no version data is unknown', () => {
  const engines = '>=24.16.0';
  check([
    { added: [], engines, expect: 'unknown' },
    { added: [], removed: ['25.0.0'], engines, expect: 'unknown' },
    { added: ['soon'], engines, expect: 'unknown' },
    { added: ['26.0.0', '24'], engines, expect: 'unknown' },
    { added: ['26.0.0'], removed: ['later'], engines, expect: 'unknown' },
    { added: ['1000000.0.0'], engines, expect: 'unknown' },
    { added: ['26.0.0'], engines: 'not a range', expect: 'unknown' },
    { added: ['26.0.0'], engines: '', expect: 'unknown' },
    { added: ['26.0.0'], engines: null, expect: 'unknown' },
    { added: ['26.0.0'], engines: '>=2 <1', expect: 'unknown' },
    { added: ['26.0.0'], engines: '>=24.0.0 || '.repeat(1000), expect: 'unknown' },
  ]);
});

/** Which of `versions` the effective range allows. */
function allowed(declared: string | null, floor: string | null, versions: readonly string[]): readonly string[] {
  const range = effectiveRange({ declared, floor });
  assert.ok(range !== null, `no range for ${JSON.stringify({ declared, floor })}`);
  return versions.filter((version) => satisfies(version, range));
}

const PROBES = ['20.12.0', '22.0.0', '24.15.9', '24.16.0', '24.99.0', '25.0.0', '30.0.0'];
const FROM_FLOOR = ['24.16.0', '24.99.0', '25.0.0', '30.0.0'];

test('the declared range is narrowed to the confirmed floor', () => {
  assert.deepEqual(allowed('>=22', '24.16.0', PROBES), FROM_FLOOR);
  assert.deepEqual(allowed('^24.16.0', '24.16.0', PROBES), ['24.16.0', '24.99.0']);
  assert.deepEqual(allowed('>=20.12 <21 || >=24', '24.16.0', PROBES), FROM_FLOOR);
  assert.deepEqual(allowed('*', '24.16.0', PROBES), FROM_FLOOR);
});

test('a floor narrows the declared range and never widens it', () => {
  // Above everything declared: the range at or above the floor.
  assert.equal(effectiveRange({ declared: '^22', floor: '24.16.0' }), '>=24.16.0');
  // Below what is declared: the declared range stays.
  assert.deepEqual(allowed('>=24.16.0', '20.0.0', PROBES), FROM_FLOOR);
});

test('one of the two is enough', () => {
  assert.equal(effectiveRange({ declared: null, floor: '24.16.0' }), '>=24.16.0');
  assert.deepEqual(allowed('^24.16.0', null, PROBES), ['24.16.0', '24.99.0']);
  assert.equal(effectiveRange({ declared: null, floor: null }), null);
});

test('a text that is no range gives nothing to narrow', () => {
  for (const declared of ['not a range', '', '>=2 <1', '>=24.0.0 || '.repeat(30)]) {
    assert.equal(effectiveRange({ declared, floor: null }), null, declared);
    assert.equal(effectiveRange({ declared, floor: '24.16.0' }), '>=24.16.0', declared);
  }
  assert.equal(effectiveRange({ declared: null, floor: 'soon' }), null);
  assert.deepEqual(allowed('^24.16.0', 'soon', PROBES), ['24.16.0', '24.99.0']);
});

test('a long declared range is still judged once narrowed', () => {
  const declared = Array.from({ length: 40 }, (_, major) => `^${String(major)}`).join('||');
  const engines = effectiveRange({ declared, floor: '1.0.0' });
  assert.ok(declared.length <= 256 && engines !== null && engines.length > 256);
  assert.deepEqual(availabilityOver({ added: ['0.5.0', '18.0.0'], removed: [], engines }), { state: 'present' });
});

test('the lines a range reaches, up to the newest known one', () => {
  assert.deepEqual(linesIn('>=24.16.0', 26), [24, 25, 26]);
  assert.deepEqual(linesIn('^24.16.0', 26), [24]);
  assert.deepEqual(linesIn('>=20.12 <21 || >=24', 25), [20, 24, 25]);
  assert.deepEqual(linesIn('>=27', 26), []);
  assert.deepEqual(linesIn('not a range', 26), []);
  assert.deepEqual(linesIn(null, 26), []);
});

test('the lines a range is judged by run from its lowest one to the newest known one', () => {
  assert.deepEqual(linesFrom('^22.4.0', 26), [22, 23, 24, 25, 26]);
  assert.deepEqual(linesFrom('>=22.4.0', 26), linesIn('>=22.4.0', 26));
  // A closed range on the newest line needs that line alone.
  assert.deepEqual(linesFrom('^26.0.0', 26), [26]);
  assert.deepEqual(linesFrom('>=20.12 <21 || ^24', 25), [20, 21, 22, 23, 24, 25]);
  for (const engines of ['>=27', 'not a range', null]) assert.deepEqual(linesFrom(engines, 26), [], String(engines));
});

test('the line that is read below a range', () => {
  for (const engines of ['>=22.0.0', '^24.0.0', '>=21.0.0', '^22.0.0 || ^24.0.0']) assert.deepEqual(linesBefore(engines, 26), [20], engines);
  // A range that reaches line 20 or one below it has that line, or an older one, among its own.
  for (const engines of ['>=20.0.0', '^20.0.0 || ^24.0.0', '>=18.0.0', '>=27', 'not a range', null]) {
    assert.deepEqual(linesBefore(engines, 26), [], String(engines));
  }
});
