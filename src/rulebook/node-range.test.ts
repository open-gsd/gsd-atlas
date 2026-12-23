// Availability of a Node API over an `engines` range (PROF-06; D-07). Every version list here is invented.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { availabilityOver, type Availability } from './node-range.ts';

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
