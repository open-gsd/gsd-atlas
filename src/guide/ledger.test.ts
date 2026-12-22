import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { openDatabase } from '../sqlite/index.ts';
import { FakeClock, makeTempDir } from '../test-kit/index.ts';
import { openLedger } from './ledger.ts';
import type { Verdict } from './verdict.ts';

const first: Verdict = {
  kind: 'proceed',
  degraded: ['no_rules'],
  profile: { status: 'unconfirmed', advising_only: true },
};
const second: Verdict = { kind: 'proceed', profile: { status: 'confirmed', advising_only: false } };

function setup(t: TestContext) {
  const dir = makeTempDir();
  t.after(() => {
    dir.cleanup();
  });
  const file = path.join(dir.path, 'guide', 'ledger.db');
  const open = async () => dir.adopt(await openLedger({ file, clock: new FakeClock() }));
  return { dir, file, open };
}

test('get returns what put stored, and nothing for an unknown id', async (t) => {
  const ledger = await setup(t).open();
  assert.equal(ledger.get('e_1'), undefined);
  ledger.put('e_1', 'stop', first);
  assert.deepEqual(ledger.get('e_1'), first);
  assert.equal(ledger.get('e_2'), undefined);
});

test('the first verdict stored for an id stays', async (t) => {
  const ledger = await setup(t).open();
  ledger.put('e_1', 'stop', first);
  ledger.put('e_1', 'decision', second);
  assert.deepEqual(ledger.get('e_1'), first);
});

test('verdicts are numbered in order, across reopening, under schema version 1', async (t) => {
  const { file, open, dir } = setup(t);
  const one = await open();
  one.put('e_1', 'stop', first);
  one.put('e_2', 'stop', second);
  one.close();
  const two = await open();
  two.put('e_3', 'session_end', first);
  two.close();

  const db = dir.adopt(await openDatabase(file, { timeoutMs: 1000 }));
  assert.equal(db.pragma('user_version'), 1);
  assert.deepEqual(
    db.prepare('SELECT id, kind, recorded_seq FROM verdicts ORDER BY recorded_seq').all(),
    [
      { id: 'e_1', kind: 'stop', recorded_seq: 1 },
      { id: 'e_2', kind: 'stop', recorded_seq: 2 },
      { id: 'e_3', kind: 'session_end', recorded_seq: 3 },
    ].map((row) => Object.assign(Object.create(null) as object, row)),
  );
});

test('consulted marks are kept in memory only', async (t) => {
  const { open } = setup(t);
  const ledger = await open();
  assert.deepEqual(ledger.consulted('s1'), []);
  ledger.markConsulted('s1', 'how');
  ledger.markConsulted('s1', 'impact');
  ledger.markConsulted('s1', 'how');
  ledger.markConsulted('s2', 'plan');
  assert.deepEqual(ledger.consulted('s1'), ['how', 'impact']);
  assert.deepEqual(ledger.consulted('s2'), ['plan']);
  ledger.close();
  assert.deepEqual((await open()).consulted('s1'), []);
});

test('a ledger written by a newer Atlas is refused, not changed', async (t) => {
  const { open, file, dir } = setup(t);
  (await open()).close();
  const db = dir.adopt(await openDatabase(file, { timeoutMs: 1000 }));
  db.pragma('user_version', 2);
  db.close();
  await assert.rejects(openLedger({ file, clock: new FakeClock() }), /newer/);
});

test('closing twice does nothing the second time', async (t) => {
  const ledger = await setup(t).open();
  ledger.close();
  assert.doesNotThrow(() => {
    ledger.close();
  });
});
