import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { openDatabase } from '../sqlite/index.ts';
import { FakeClock, makeTempDir } from '../test-kit/index.ts';
import { openLedger } from './ledger.ts';
import type { EventKey } from './ledger.ts';
import type { Verdict } from './verdict.ts';

const first: Verdict = {
  kind: 'proceed',
  degraded: ['no_rules'],
  profile: { status: 'unconfirmed', advising_only: true },
};
const second: Verdict = { kind: 'proceed', profile: { status: 'confirmed', advising_only: false } };

/** An event of one agent session in one repository. */
const key = (id: string, over: Partial<EventKey> = {}): EventKey => ({ repository: '/repo', sessionId: 's1', kind: 'stop', id, ...over });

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
  assert.equal(ledger.get(key('e_1')), undefined);
  ledger.put(key('e_1'), first);
  assert.deepEqual(ledger.get(key('e_1')), first);
  assert.equal(ledger.get(key('e_2')), undefined);
});

test('the first verdict stored for an event stays', async (t) => {
  const ledger = await setup(t).open();
  ledger.put(key('e_1'), first);
  ledger.put(key('e_1'), second);
  assert.deepEqual(ledger.get(key('e_1')), first);
});

const others: ReadonlyArray<readonly [string, Partial<EventKey>]> = [
  ['repository', { repository: '/other' }],
  ['session', { sessionId: 's2' }],
  ['agent', { agentId: 'a1' }],
  ['event kind', { kind: 'decision' }],
];

for (const [what, other] of others) {
  test(`one id from another ${what} is another event`, async (t) => {
    const ledger = await setup(t).open();
    ledger.put(key('1'), first);
    assert.equal(ledger.get(key('1', other)), undefined);
    ledger.put(key('1', other), second);
    assert.deepEqual([ledger.get(key('1')), ledger.get(key('1', other))], [first, second]);
  });
}

test('verdicts are numbered in order, across reopening, under schema version 2', async (t) => {
  const { file, open, dir } = setup(t);
  const one = await open();
  one.put(key('e_1'), first);
  one.put(key('e_2'), second);
  one.close();
  const two = await open();
  two.put(key('e_3', { kind: 'session_end' }), first);
  two.close();

  const db = dir.adopt(await openDatabase(file, { timeoutMs: 1000 }));
  assert.equal(db.pragma('user_version'), 2);
  assert.deepEqual(
    db.prepare('SELECT id, kind, recorded_seq FROM verdicts ORDER BY recorded_seq').all(),
    [
      { id: 'e_1', kind: 'stop', recorded_seq: 1 },
      { id: 'e_2', kind: 'stop', recorded_seq: 2 },
      { id: 'e_3', kind: 'session_end', recorded_seq: 3 },
    ],
  );
});

test('a ledger of an earlier build, keyed by the event id alone, opens and answers nothing from it', async (t) => {
  const { file, open, dir } = setup(t);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = dir.adopt(await openDatabase(file, { timeoutMs: 1000 }));
  db.exec('CREATE TABLE verdicts (id TEXT PRIMARY KEY, kind TEXT NOT NULL, verdict TEXT NOT NULL, recorded_seq INTEGER NOT NULL)');
  db.exec('CREATE INDEX verdicts_recorded_seq ON verdicts (recorded_seq)');
  db.prepare('INSERT INTO verdicts (id, kind, verdict, recorded_seq) VALUES (?, ?, ?, 1)').run('e_1', 'stop', JSON.stringify(second));
  db.pragma('user_version', 1);
  db.close();

  const ledger = await open();
  assert.equal(ledger.get(key('e_1')), undefined, 'nothing says which repository that verdict was for');
  ledger.put(key('e_1'), first);
  ledger.close();
  assert.deepEqual((await open()).get(key('e_1')), first);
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
  db.pragma('user_version', 3);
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
