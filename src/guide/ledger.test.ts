import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';

import { openDatabase } from '../sqlite/index.ts';
import { FakeClock, makeTempDir } from '../test-kit/index.ts';
import { openLedger } from './ledger.ts';
import type { EventKey, OpenBreak, Snapshot } from './ledger.ts';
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

test('verdicts are numbered in order, across reopening, under schema version 5', async (t) => {
  const { file, open, dir } = setup(t);
  const one = await open();
  one.put(key('e_1'), first);
  one.put(key('e_2'), second);
  one.close();
  const two = await open();
  two.put(key('e_3', { kind: 'session_end' }), first);
  two.close();

  const db = dir.adopt(await openDatabase(file, { timeoutMs: 1000 }));
  assert.equal(db.pragma('user_version'), 5);
  assert.deepEqual(
    db.prepare('SELECT id, kind, recorded_seq FROM verdicts ORDER BY recorded_seq').all(),
    [
      { id: 'e_1', kind: 'stop', recorded_seq: 1 },
      { id: 'e_2', kind: 'stop', recorded_seq: 2 },
      { id: 'e_3', kind: 'session_end', recorded_seq: 3 },
    ],
  );
});

for (const version of [0, 1]) {
  test(`a ledger of an earlier build, keyed by the event id alone, at version ${String(version)}, opens and answers nothing from it`, async (t) => {
    const { file, open, dir } = setup(t);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = dir.adopt(await openDatabase(file, { timeoutMs: 1000 }));
    db.exec('CREATE TABLE verdicts (id TEXT PRIMARY KEY, kind TEXT NOT NULL, verdict TEXT NOT NULL, recorded_seq INTEGER NOT NULL)');
    db.exec('CREATE INDEX verdicts_recorded_seq ON verdicts (recorded_seq)');
    db.prepare('INSERT INTO verdicts (id, kind, verdict, recorded_seq) VALUES (?, ?, ?, 1)').run('e_1', 'stop', JSON.stringify(second));
    db.pragma('user_version', version);
    db.close();

    const ledger = await open();
    assert.equal(ledger.get(key('e_1')), undefined, 'nothing says which repository that verdict was for');
    ledger.put(key('e_1'), first);
    ledger.close();
    assert.deepEqual((await open()).get(key('e_1')), first);
  });
}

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
  db.pragma('user_version', 6);
  const layout = db.prepare('SELECT name, sql FROM sqlite_master ORDER BY name').all();
  db.close();
  await assert.rejects(openLedger({ file, clock: new FakeClock() }), /newer/);

  const after = dir.adopt(await openDatabase(file, { timeoutMs: 1000 }));
  assert.equal(after.pragma('user_version'), 6);
  assert.deepEqual(after.prepare('SELECT name, sql FROM sqlite_master ORDER BY name').all(), layout);
});

test('closing twice does nothing the second time', async (t) => {
  const ledger = await setup(t).open();
  ledger.close();
  assert.doesNotThrow(() => {
    ledger.close();
  });
});

/** The statements the version before made its file with, kept literal: the upgrade must read what is on disk now. */
const VERSION_2 = [
  `CREATE TABLE verdicts (repository TEXT NOT NULL, session_id TEXT NOT NULL, agent_id TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
    verdict TEXT NOT NULL, recorded_seq INTEGER NOT NULL, PRIMARY KEY (repository, session_id, agent_id, kind, id))`,
  'CREATE INDEX verdicts_recorded_seq ON verdicts (recorded_seq)',
];

/** A version 2 file with two verdicts, one of the session's own agent and one of a subagent. `db` is still open. */
async function version2(t: TestContext) {
  const world = setup(t);
  fs.mkdirSync(path.dirname(world.file), { recursive: true });
  const db = world.dir.adopt(await openDatabase(world.file, { timeoutMs: 1000 }));
  for (const statement of VERSION_2) db.exec(statement);
  const insert = db.prepare(
    'INSERT INTO verdicts (repository, session_id, agent_id, kind, id, verdict, recorded_seq) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  insert.run('/repo', 's1', '', 'stop', 'e_1', JSON.stringify(first), 1);
  insert.run('/repo', 's1', 'a1', 'decision', 'e_2', JSON.stringify(second), 2);
  db.pragma('user_version', 2);
  return { ...world, db };
}

const subagents = key('e_2', { agentId: 'a1', kind: 'decision' });

test('a version 2 ledger keeps its verdicts', async (t) => {
  const { db, open, dir, file } = await version2(t);
  db.close();
  const ledger = await open();
  assert.deepEqual([ledger.get(key('e_1')), ledger.get(subagents)], [first, second]);
  ledger.put(key('e_1'), second);
  assert.deepEqual(ledger.get(key('e_1')), first, 'a replayed event keeps its first answer');
  ledger.put(key('e_3'), second);
  ledger.close();

  const after = dir.adopt(await openDatabase(file, { timeoutMs: 1000 }));
  assert.equal(after.pragma('user_version'), 5);
  assert.deepEqual(after.prepare('SELECT id, recorded_seq FROM verdicts ORDER BY recorded_seq').all(), [
    { id: 'e_1', recorded_seq: 1 },
    { id: 'e_2', recorded_seq: 2 },
    { id: 'e_3', recorded_seq: 3 },
  ]);
});

/** Opens the ledger in a thread of its own, so two opens can wait for one write lock at the same time. */
const OPENER = `
const { parentPort, workerData } = require('node:worker_threads');
(async () => {
  const { openLedger } = await import(workerData.module);
  parentPort.postMessage('ready');
  try {
    const ledger = await openLedger({ file: workerData.file, clock: { now: () => 0 } });
    const kept = ledger.get(workerData.key);
    ledger.close();
    parentPort.postMessage({ kept });
  } catch (error) {
    parentPort.postMessage({ failed: String(error) });
  }
})();
`;

function opener(t: TestContext, file: string) {
  const worker = new Worker(OPENER, {
    eval: true,
    workerData: { module: new URL('./ledger.ts', import.meta.url).href, file, key: key('e_1') },
  });
  t.after(async () => {
    await worker.terminate();
  });
  let ready: () => void = () => {};
  let done: (result: unknown) => void = () => {};
  const isReady = new Promise<void>((resolve, reject) => {
    ready = resolve;
    worker.once('error', reject);
  });
  const result = new Promise<unknown>((resolve, reject) => {
    done = resolve;
    worker.once('error', reject);
  });
  worker.on('message', (message: unknown) => {
    if (message === 'ready') ready();
    else done(message);
  });
  return { isReady, result };
}

test('a version 2 ledger opened by two at once is upgraded once', async (t) => {
  const { db, file } = await version2(t);
  // Both read version 2 and then wait here, so the one that goes second must read the version again.
  db.exec('BEGIN IMMEDIATE');
  const two = [opener(t, file), opener(t, file)];
  await Promise.all(two.map(({ isReady }) => isReady));
  await sleep(500);
  db.exec('COMMIT');

  assert.deepEqual(await Promise.all(two.map(({ result }) => result)), [{ kept: first }, { kept: first }]);
  assert.equal(db.pragma('user_version'), 5);
});

test('an upgrade that fails leaves the version 2 ledger as it was', async (t) => {
  const { db, file } = await version2(t);
  // Stands in for any failure part of the way through: one of the new tables cannot be made.
  db.exec('CREATE TABLE notices (unrelated TEXT)');
  await assert.rejects(openLedger({ file, clock: new FakeClock() }), /notices/);
  assert.equal(db.pragma('user_version'), 2);
  assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all(), [
    { name: 'notices' },
    { name: 'verdicts' },
  ]);
  assert.equal(db.prepare('SELECT COUNT(*) AS kept FROM verdicts').get()?.kept, 2);
});

const RULE = 'atlas/experimental-api';
const redirect = (target: string, rule = RULE) => ({ rule, target });

test('a redirect counts for its target and for its rule', async (t) => {
  const ledger = await setup(t).open();
  const counts = (target: string, rule = RULE) => ledger.repeats('/repo', 's1', rule, target);
  assert.deepEqual(counts('src/a.ts'), { target: 0, rule: 0 });

  ledger.settle(key('e_1'), first, [redirect('src/a.ts')]);
  assert.deepEqual(ledger.get(key('e_1')), first);
  assert.deepEqual(counts('src/a.ts'), { target: 1, rule: 1 });

  ledger.settle(key('e_2'), first, [redirect('src/b.ts')]);
  assert.deepEqual(counts('src/b.ts'), { target: 1, rule: 2 });

  ledger.settle(key('e_3'), first, [redirect('src/a.ts'), redirect('src/a.ts', 'atlas/deprecated-api')]);
  assert.deepEqual(counts('src/a.ts'), { target: 2, rule: 3 });
  assert.deepEqual(counts('src/a.ts', 'atlas/deprecated-api'), { target: 1, rule: 1 });
});

test('one event counts a rule and target once, however many breaks name them', async (t) => {
  const ledger = await setup(t).open();
  ledger.settle(key('e_1'), first, [redirect('src/a.ts'), redirect('src/a.ts')]);
  assert.deepEqual(ledger.repeats('/repo', 's1', RULE, 'src/a.ts'), { target: 1, rule: 1 });
});

test('repeats survive a reopen', async (t) => {
  const { open } = setup(t);
  const one = await open();
  one.settle(key('e_1'), first, [redirect('src/a.ts')]);
  one.settle(key('e_2'), first, [redirect('src/a.ts'), redirect('src/b.ts')]);
  const before = one.repeats('/repo', 's1', RULE, 'src/a.ts');
  one.close();
  const two = await open();
  assert.deepEqual(before, { target: 2, rule: 3 });
  assert.deepEqual(two.repeats('/repo', 's1', RULE, 'src/a.ts'), before);
});

test('a replayed event is not counted', async (t) => {
  const { open } = setup(t);
  const one = await open();
  one.settle(key('e_1'), first, [redirect('src/a.ts')]);
  one.settle(key('e_1'), second, [redirect('src/a.ts'), redirect('src/b.ts')]);
  one.put(key('e_2'), first);
  one.settle(key('e_2'), second, [redirect('src/a.ts')]);
  one.close();
  const two = await open();
  two.settle(key('e_1'), second, [redirect('src/a.ts')]);
  assert.deepEqual([two.get(key('e_1')), two.get(key('e_2'))], [first, first]);
  assert.deepEqual(two.repeats('/repo', 's1', RULE, 'src/a.ts'), { target: 1, rule: 1 });
});

test('a subagent adds to its session count; another session or repository does not', async (t) => {
  const ledger = await setup(t).open();
  ledger.settle(key('e_1'), first, [redirect('src/a.ts')]);
  ledger.settle(key('e_1', { agentId: 'a1' }), first, [redirect('src/a.ts')]);
  ledger.settle(key('e_1', { sessionId: 's2' }), first, [redirect('src/a.ts')]);
  ledger.settle(key('e_1', { repository: '/other' }), first, [redirect('src/a.ts')]);
  assert.deepEqual(ledger.repeats('/repo', 's1', RULE, 'src/a.ts'), { target: 2, rule: 2 });
  assert.deepEqual(ledger.repeats('/repo', 's2', RULE, 'src/a.ts'), { target: 1, rule: 1 });
  assert.deepEqual(ledger.repeats('/other', 's1', RULE, 'src/a.ts'), { target: 1, rule: 1 });
});

test('a verdict and its counts are written together', async (t) => {
  const { open, file, dir } = setup(t);
  const ledger = await open();
  const db = dir.adopt(await openDatabase(file, { timeoutMs: 1000 }));
  db.exec("CREATE TRIGGER cut BEFORE INSERT ON redirects WHEN NEW.target = 'src/b.ts' BEGIN SELECT RAISE(ABORT, 'cut'); END");

  assert.throws(() => {
    ledger.settle(key('e_1'), first, [redirect('src/a.ts'), redirect('src/b.ts')]);
  }, /cut/);
  assert.equal(ledger.get(key('e_1')), undefined);
  assert.deepEqual(ledger.repeats('/repo', 's1', RULE, 'src/a.ts'), { target: 0, rule: 0 });
});

const snapshot: Snapshot = {
  'src/a.ts': { hash: 'h1', breaks: null },
  'src/b.ts': { hash: 'h2', breaks: [{ rule: RULE, key: 'node:widgets#frobnicate', count: 2 }] },
  'src/gone.ts': { hash: null, breaks: [] },
};

test('a snapshot is taken once', async (t) => {
  const { open } = setup(t);
  const one = await open();
  one.putSnapshot('/repo', 's1', 'c1', snapshot);
  one.close();
  const two = await open();
  assert.equal(two.takeSnapshot('/repo', 's2', 'c1'), undefined);
  assert.equal(two.takeSnapshot('/other', 's1', 'c1'), undefined);
  assert.deepEqual(two.takeSnapshot('/repo', 's1', 'c1'), snapshot);
  assert.equal(two.takeSnapshot('/repo', 's1', 'c1'), undefined);
  assert.equal(two.takeSnapshot('/repo', 's1', 'never put'), undefined);
});

test('the snapshots that hold a key are named in the order they were stored', async (t) => {
  const ledger = await setup(t).open();
  const ran = { ...snapshot, '/ran': { hash: null, breaks: null } };
  ledger.putSnapshot('/repo', 's1', 'c2', ran);
  ledger.putSnapshot('/repo', 's1', 'c1', ran);
  ledger.putSnapshot('/repo', 's1', 'c3', snapshot);
  ledger.putSnapshot('/repo', 's2', 'c4', ran);
  assert.deepEqual(ledger.snapshotIds('/repo', 's1', '/ran'), ['c2', 'c1']);
});

test('a session holds at most 32 snapshots, and the oldest goes first', async (t) => {
  const ledger = await setup(t).open();
  ledger.putSnapshot('/repo', 's2', 'c1', snapshot);
  for (let n = 1; n <= 32; n += 1) ledger.putSnapshot('/repo', 's1', `c${String(n)}`, {});
  // Stored again, so it is now the newest and the second is the oldest.
  ledger.putSnapshot('/repo', 's1', 'c1', snapshot);
  ledger.putSnapshot('/repo', 's1', 'c33', {});

  const kept = Array.from({ length: 33 }, (_, i) => `c${String(i + 1)}`).filter(
    (id) => ledger.takeSnapshot('/repo', 's1', id) !== undefined,
  );
  assert.equal(kept.length, 32);
  assert.ok(!kept.includes('c2'), 'the oldest was dropped');
  assert.deepEqual(ledger.takeSnapshot('/repo', 's2', 'c1'), snapshot);
});

const broken: OpenBreak = { rule: RULE, target: 'src/a.ts', key: 'node:widgets#frobnicate' };

test('open breaks survive a reopen', async (t) => {
  const { open } = setup(t);
  const one = await open();
  assert.deepEqual(one.openBreaks('/repo', 's1'), []);
  one.setOpenBreaks('/repo', 's1', [broken, { ...broken, target: 'src/b.ts' }]);
  one.setOpenBreaks('/repo', 's1', [broken]);
  one.close();
  const two = await open();
  assert.deepEqual(two.openBreaks('/repo', 's1'), [broken]);
  assert.deepEqual([two.openBreaks('/repo', 's2'), two.openBreaks('/other', 's1')], [[], []]);
  two.setOpenBreaks('/repo', 's1', []);
  assert.deepEqual(two.openBreaks('/repo', 's1'), []);
});

test('an open break keeps how many uses were there before the command, and one stored without it has none', async (t) => {
  const { open } = setup(t);
  const one = await open();
  one.setOpenBreaks('/repo', 's1', [{ ...broken, baseline: 2 }, { ...broken, target: 'src/b.ts' }]);
  one.close();
  assert.deepEqual((await open()).openBreaks('/repo', 's1'), [{ ...broken, baseline: 2 }, { ...broken, target: 'src/b.ts' }]);
});

test('the Stop hold is per repository and session and survives a reopen', async (t) => {
  const { open } = setup(t);
  const one = await open();
  assert.equal(one.heldAtStop('/repo', 's1'), false);
  one.markHeldAtStop('/repo', 's1');
  one.markHeldAtStop('/repo', 's1');
  one.close();
  const two = await open();
  const held = () => [two.heldAtStop('/repo', 's1'), two.heldAtStop('/repo', 's2'), two.heldAtStop('/other', 's1')];
  assert.deepEqual(held(), [true, false, false]);
  two.clearHeldAtStop('/repo', 's1');
  assert.deepEqual(held(), [false, false, false]);
});

test('a session knows the files it left', async (t) => {
  const { open } = setup(t);
  const one = await open();
  assert.deepEqual(one.knownFiles('/repo', 's1'), new Map());
  one.noteFiles('/repo', 's1', [
    { path: 'src/a.ts', hash: 'h1' },
    { path: 'src/b.ts', hash: 'h2' },
  ]);
  one.noteFiles('/repo', 's1', [{ path: 'src/a.ts', hash: 'h3' }]);
  one.noteFiles('/repo', 's1', [{ path: 'src/gone.ts', hash: null }]);
  one.close();
  const two = await open();
  assert.deepEqual(
    two.knownFiles('/repo', 's1'),
    new Map([
      ['src/a.ts', 'h3'],
      ['src/b.ts', 'h2'],
      ['src/gone.ts', null],
    ]),
  );
  assert.deepEqual([two.knownFiles('/repo', 's2').size, two.knownFiles('/other', 's1').size], [0, 0]);
});

test('a notice is given once per repository', async (t) => {
  const { open } = setup(t);
  const one = await open();
  assert.equal(one.noticeGiven('/repo', 'rules_in_force'), false);
  one.markNotice('/repo', 'rules_in_force');
  one.markNotice('/repo', 'rules_in_force');
  one.close();
  const two = await open();
  assert.equal(two.noticeGiven('/repo', 'rules_in_force'), true);
  assert.deepEqual([two.noticeGiven('/other', 'rules_in_force'), two.noticeGiven('/repo', 'another')], [false, false]);
});

test('a surface seen is remembered, with when it was first and last seen', async (t) => {
  const { file, dir } = setup(t);
  const clock = new FakeClock(1000);
  const open = async () => dir.adopt(await openLedger({ file, clock }));
  const one = await open();
  assert.deepEqual(one.surfaces(), new Map());
  one.markSurface('codex');
  await clock.advance(500);
  one.markSurface('codex');
  one.markSurface('claude-code');
  one.close();
  assert.deepEqual(
    (await open()).surfaces(),
    new Map([
      ['claude-code', 1500],
      ['codex', 1500],
    ]),
  );
  const db = dir.adopt(await openDatabase(file, { timeoutMs: 1000 }));
  assert.deepEqual(db.prepare("SELECT first_seen, last_seen FROM surfaces WHERE surface = 'codex'").get(), {
    first_seen: 1000,
    last_seen: 1500,
  });
});

test('only the named fields of a snapshot and of an open break are stored, so no source text gets in', async (t) => {
  const { open, file, dir } = setup(t);
  const ledger = await open();
  const text = 'const secret = 1;';
  const file1 = { hash: 'h1', breaks: [{ rule: RULE, key: 'k', count: 1, text }], text };
  const judged = { ...broken, text };
  ledger.putSnapshot('/repo', 's1', 'c1', { 'src/a.ts': file1 });
  ledger.setOpenBreaks('/repo', 's1', [judged]);

  const db = dir.adopt(await openDatabase(file, { timeoutMs: 1000 }));
  const rows = [
    ...db.prepare('SELECT snapshot AS kept FROM snapshots').all(),
    ...db.prepare('SELECT breaks AS kept FROM open_breaks').all(),
  ];
  assert.equal(rows.length, 2);
  assert.ok(!JSON.stringify(rows).includes('secret'));
});

test('a stored value of another shape is read as absent', async (t) => {
  const { open, file, dir } = setup(t);
  const ledger = await open();
  const db = dir.adopt(await openDatabase(file, { timeoutMs: 1000 }));
  for (const [n, other] of ['not json', '{"src/a.ts":{"hash":1,"breaks":null}}', 'null'].entries()) {
    const command = `c${String(n)}`;
    ledger.putSnapshot('/repo', 's1', command, snapshot);
    db.prepare('UPDATE snapshots SET snapshot = ? WHERE command_id = ?').run(other, command);
    assert.equal(ledger.takeSnapshot('/repo', 's1', command), undefined, other);
  }
  ledger.setOpenBreaks('/repo', 's1', [broken]);
  db.exec(`UPDATE open_breaks SET breaks = '[{"rule":1}]'`);
  assert.deepEqual(ledger.openBreaks('/repo', 's1'), []);
  ledger.noteFiles('/repo', 's1', [
    { path: 'src/a.ts', hash: 'h1' },
    { path: 'src/b.ts', hash: 'h2' },
  ]);
  db.exec("UPDATE session_files SET hash = x'00' WHERE path = 'src/a.ts'");
  assert.deepEqual(ledger.knownFiles('/repo', 's1'), new Map([['src/b.ts', 'h2']]));
});

/** What version 3 added to a version 2 file, kept literal for the same reason. */
const ADDED_BY_VERSION_3 = [
  `CREATE TABLE redirects (repository TEXT NOT NULL, session_id TEXT NOT NULL, rule TEXT NOT NULL, target TEXT NOT NULL,
    times INTEGER NOT NULL, PRIMARY KEY (repository, session_id, rule, target))`,
  `CREATE TABLE snapshots (repository TEXT NOT NULL, session_id TEXT NOT NULL, command_id TEXT NOT NULL, snapshot TEXT NOT NULL,
    stored_seq INTEGER NOT NULL, PRIMARY KEY (repository, session_id, command_id))`,
  'CREATE TABLE open_breaks (repository TEXT NOT NULL, session_id TEXT NOT NULL, breaks TEXT NOT NULL, PRIMARY KEY (repository, session_id))',
  'CREATE TABLE stop_holds (repository TEXT NOT NULL, session_id TEXT NOT NULL, PRIMARY KEY (repository, session_id))',
  `CREATE TABLE session_files (repository TEXT NOT NULL, session_id TEXT NOT NULL, path TEXT NOT NULL, hash TEXT,
    PRIMARY KEY (repository, session_id, path))`,
  'CREATE TABLE notices (repository TEXT NOT NULL, notice TEXT NOT NULL, PRIMARY KEY (repository, notice))',
  'CREATE TABLE surfaces (surface TEXT PRIMARY KEY, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL)',
];

test('a version 3 ledger keeps its verdicts, gets the table of reviews, and no later open runs a step', async (t) => {
  const { db, open, dir, file } = await version2(t);
  for (const statement of ADDED_BY_VERSION_3) db.exec(statement);
  db.pragma('user_version', 3);
  db.close();

  const one = await open();
  assert.deepEqual([one.get(key('e_1')), one.get(subagents)], [first, second]);
  one.close();
  const after = dir.adopt(await openDatabase(file, { timeoutMs: 1000 }));
  assert.equal(after.pragma('user_version'), 5);
  const layout = after.prepare('SELECT name, sql FROM sqlite_master ORDER BY name').all();
  assert.ok(layout.some((entry) => entry.name === 'exception_reviews'));
  after.close();

  // A step run again would fail: its table is there already.
  (await open()).close();
  const again = dir.adopt(await openDatabase(file, { timeoutMs: 1000 }));
  assert.deepEqual(again.prepare('SELECT name, sql FROM sqlite_master ORDER BY name').all(), layout);
});

/**
 * A version 4 ledger with a row in each of its tables: the statements and rows that the ledger of commit b38aee4b wrote,
 * read back from the file it made. Nothing of them is written by hand.
 */
const VERSION_4 = [
  'CREATE TABLE verdicts (repository TEXT NOT NULL, session_id TEXT NOT NULL, agent_id TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, verdict TEXT NOT NULL, recorded_seq INTEGER NOT NULL, PRIMARY KEY (repository, session_id, agent_id, kind, id))',
  'CREATE INDEX verdicts_recorded_seq ON verdicts (recorded_seq)',
  'CREATE TABLE redirects (repository TEXT NOT NULL, session_id TEXT NOT NULL, rule TEXT NOT NULL, target TEXT NOT NULL, times INTEGER NOT NULL, PRIMARY KEY (repository, session_id, rule, target))',
  'CREATE TABLE snapshots (repository TEXT NOT NULL, session_id TEXT NOT NULL, command_id TEXT NOT NULL, snapshot TEXT NOT NULL, stored_seq INTEGER NOT NULL, PRIMARY KEY (repository, session_id, command_id))',
  'CREATE TABLE open_breaks (repository TEXT NOT NULL, session_id TEXT NOT NULL, breaks TEXT NOT NULL, PRIMARY KEY (repository, session_id))',
  'CREATE TABLE stop_holds (repository TEXT NOT NULL, session_id TEXT NOT NULL, PRIMARY KEY (repository, session_id))',
  'CREATE TABLE session_files (repository TEXT NOT NULL, session_id TEXT NOT NULL, path TEXT NOT NULL, hash TEXT, PRIMARY KEY (repository, session_id, path))',
  'CREATE TABLE notices (repository TEXT NOT NULL, notice TEXT NOT NULL, PRIMARY KEY (repository, notice))',
  'CREATE TABLE surfaces (surface TEXT PRIMARY KEY, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL)',
  'CREATE TABLE exception_reviews (repository TEXT NOT NULL, worktree TEXT NOT NULL, seen TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (repository, worktree, id))',
  `INSERT INTO verdicts VALUES ('/repo', 's1', '', 'stop', 'e_1', '{"kind":"proceed","profile":{"status":"confirmed","advising_only":false}}', 1)`,
  "INSERT INTO redirects VALUES ('/repo', 's1', 'r/one', 'a.ts', 1)",
  `INSERT INTO snapshots VALUES ('/repo', 's1', 'c1', '{"a.ts":{"hash":"aaaa","breaks":[]}}', 1)`,
  `INSERT INTO open_breaks VALUES ('/repo', 's1', '[{"rule":"r/one","target":"a.ts","key":"k"}]')`,
  "INSERT INTO stop_holds VALUES ('/repo', 's1')",
  "INSERT INTO session_files VALUES ('/repo', 's1', 'a.ts', 'aaaa')",
  "INSERT INTO session_files VALUES ('/repo', 's1', 'gone.ts', NULL)",
  "INSERT INTO notices VALUES ('/repo', 'rules')",
  "INSERT INTO surfaces VALUES ('claude-code', 1700000000000, 1700000000000)",
  "INSERT INTO exception_reviews VALUES ('/repo', '/repo', 'seen', 'repo/old')",
];

async function version4(t: TestContext) {
  const world = setup(t);
  fs.mkdirSync(path.dirname(world.file), { recursive: true });
  const db = world.dir.adopt(await openDatabase(world.file, { timeoutMs: 1000 }));
  for (const statement of VERSION_4) db.exec(statement);
  db.pragma('user_version', 4);
  return { ...world, db };
}

const TABLES_OF_4 = ['verdicts', 'redirects', 'snapshots', 'open_breaks', 'stop_holds', 'session_files', 'notices', 'surfaces', 'exception_reviews'];

const rowsOf = (db: Awaited<ReturnType<typeof openDatabase>>) => TABLES_OF_4.map((table) => db.prepare(`SELECT * FROM ${table}`).all());

test('a version 4 ledger keeps every row', async (t) => {
  const { db, open, dir, file } = await version4(t);
  const before = rowsOf(db);
  db.close();

  const ledger = await open();
  assert.equal(ledger.get(key('e_1'))?.kind, 'proceed');
  assert.deepEqual(ledger.knownFiles('/repo', 's1'), new Map([['a.ts', 'aaaa'], ['gone.ts', null]]));
  assert.deepEqual(ledger.exceptionReviews('/repo', '/repo', 'seen'), ['repo/old']);
  ledger.close();

  const after = dir.adopt(await openDatabase(file, { timeoutMs: 1000 }));
  assert.equal(after.pragma('user_version'), 5);
  assert.deepEqual(rowsOf(after), before);
  after.close();
  assert.equal((await open()).sessionStart('/repo', 's1'), undefined);
});

test('a version 4 ledger opened by two at once is upgraded once', async (t) => {
  const { db, file } = await version4(t);
  db.exec('BEGIN IMMEDIATE');
  const two = [opener(t, file), opener(t, file)];
  await Promise.all(two.map(({ isReady }) => isReady));
  await sleep(500);
  db.exec('COMMIT');

  const results = (await Promise.all(two.map(({ result }) => result))) as Array<{ kept?: { kind: string }; failed?: string }>;
  assert.deepEqual(results.map((each) => [each.kept?.kind, each.failed]), [['proceed', undefined], ['proceed', undefined]]);
  assert.equal(db.pragma('user_version'), 5);
});

test('an upgrade that fails leaves the version 4 ledger usable', async (t) => {
  const { db, open, file } = await version4(t);
  // Stands in for any failure of the step: its table cannot be made.
  db.exec('CREATE TABLE session_starts (unrelated TEXT)');
  const before = rowsOf(db);
  await assert.rejects(openLedger({ file, clock: new FakeClock() }), /session_starts/);
  assert.equal(db.pragma('user_version'), 4);
  assert.deepEqual(rowsOf(db), before);

  db.exec('DROP TABLE session_starts');
  db.close();
  assert.equal((await open()).get(key('e_1'))?.kind, 'proceed');
});

const startFiles = (count: number) => Array.from({ length: count }, (_, at) => ({ path: `src/f${String(at)}.ts`, hash: at === 0 ? '' : 'abc' }));

test('where a session began is kept by repository and session, with its changed files', async (t) => {
  const { open, file, dir } = setup(t);
  const one = await open();
  one.noteSessionStart('/repo', 's1', { commit: 'c1', files: startFiles(2) });
  one.noteSessionStart('/repo', 's2', { commit: null, files: [] });
  one.noteSessionStart('/repo', 's3', { commit: 'c1', files: null });
  one.close();

  const two = await open();
  assert.deepEqual(two.sessionStart('/repo', 's1'), { commit: 'c1', changed: 2, files: startFiles(2), startedAt: new FakeClock().now() });
  assert.deepEqual(two.sessionStart('/repo', 's2'), { commit: null, changed: 0, files: [], startedAt: new FakeClock().now() });
  assert.deepEqual(two.sessionStart('/repo', 's3'), { commit: 'c1', changed: null, files: null, startedAt: new FakeClock().now() });
  assert.equal(two.sessionStart('/other', 's1'), undefined);
  assert.equal(two.sessionStart('/repo', 's4'), undefined);
  two.close();

  // Only a path and a hash of each file is stored.
  two.close();
  const db = dir.adopt(await openDatabase(file, { timeoutMs: 1000 }));
  assert.equal(
    db.prepare("SELECT dirty_files FROM session_starts WHERE session_id = 's1'").get()?.dirty_files,
    '[{"path":"src/f0.ts","hash":""},{"path":"src/f1.ts","hash":"abc"}]',
  );
});

test('a session noted twice at once keeps the first commit', async (t) => {
  const { open } = setup(t);
  const [one, two] = [await open(), await open()];
  one.noteSessionStart('/repo', 's1', { commit: 'first', files: [] });
  two.noteSessionStart('/repo', 's1', { commit: 'second', files: startFiles(3) });
  assert.equal(one.sessionStart('/repo', 's1')?.commit, 'first');
  assert.deepEqual(two.sessionStart('/repo', 's1')?.files, []);
});

test('more than 2,000 changed files are noted by number', async (t) => {
  const ledger = await setup(t).open();
  ledger.noteSessionStart('/repo', 'all', { commit: 'c1', files: startFiles(2000) });
  ledger.noteSessionStart('/repo', 'more', { commit: 'c1', files: startFiles(2001) });
  assert.equal(ledger.sessionStart('/repo', 'all')?.files?.length, 2000);
  assert.deepEqual(
    [ledger.sessionStart('/repo', 'more')?.changed, ledger.sessionStart('/repo', 'more')?.files],
    [2001, null],
  );
});

const RULES = 'hash-of-the-rules';

test('the exceptions to review are kept per repository and worktree, under the rules they were found by', async (t) => {
  const { open } = setup(t);
  const one = await open();
  assert.deepEqual(one.exceptionReviews('store', '/repo', RULES), []);
  one.setExceptionReviews('store', '/repo', RULES, ['repo/b', 'repo/a', 'repo/b']);
  one.setExceptionReviews('store', '/linked', RULES, ['repo/c']);
  one.close();

  const two = await open();
  const listed = (repository: string, worktree: string, rules = RULES) => two.exceptionReviews(repository, worktree, rules);
  assert.deepEqual(listed('store', '/repo'), ['repo/a', 'repo/b']);
  assert.deepEqual(listed('store', '/linked'), ['repo/c']);
  assert.deepEqual([listed('other', '/repo'), listed('store', '/repo', 'other rules')], [[], []]);

  // The list is replaced as a whole, and an empty one removes it.
  two.setExceptionReviews('store', '/repo', 'other rules', ['repo/d']);
  assert.deepEqual([listed('store', '/repo'), listed('store', '/repo', 'other rules')], [[], ['repo/d']]);
  two.setExceptionReviews('store', '/repo', 'other rules', []);
  assert.deepEqual([listed('store', '/repo', 'other rules'), listed('store', '/linked')], [[], ['repo/c']]);
});

// How long a session start is kept: 30 days, by the clock of the ledger.
const KEPT_MS = 30 * 24 * 60 * 60 * 1000;
const NOTE = { commit: 'c1', files: [] };

/** A ledger file under a clock that the test moves, or gives a time of its own. */
function timed(t: TestContext) {
  const world = setup(t);
  const clock = new FakeClock(1_000);
  const open = async (at: FakeClock = clock) => world.dir.adopt(await openLedger({ file: world.file, clock: at }));
  const raw = async () => world.dir.adopt(await openDatabase(world.file, { timeoutMs: 1000 }));
  const rows = async () =>
    (await raw()).prepare('SELECT repository, session_id FROM session_starts ORDER BY repository, session_id').all().map((row) => `${String(row.repository)} ${String(row.session_id)}`);
  return { clock, open, raw, rows };
}

test('a session start is given until it is 30 days old, and not at that age', async (t) => {
  const { clock, open, rows } = timed(t);
  const ledger = await open();
  ledger.noteSessionStart('/repo', 's1', NOTE);
  await clock.advance(KEPT_MS - 1);
  assert.equal(ledger.sessionStart('/repo', 's1')?.commit, 'c1');
  await clock.advance(1);
  assert.equal(ledger.sessionStart('/repo', 's1'), undefined);
  // Nothing was opened or noted since, so the row is still in the file.
  assert.deepEqual(await rows(), ['/repo s1']);
});

test('an open removes the old starts of every repository and session, and no other row', async (t) => {
  const { clock, open, rows } = timed(t);
  const one = await open();
  one.noteSessionStart('/repo', 's1', NOTE);
  one.noteSessionStart('/other', 's2', NOTE);
  one.put(key('e_1'), first);
  one.noteFiles('/repo', 's1', [{ path: 'a.ts', hash: 'h' }]);
  await clock.advance(1);
  one.noteSessionStart('/repo', 'young', NOTE);
  one.close();
  await clock.advance(KEPT_MS - 1);

  const two = await open();
  assert.deepEqual(await rows(), ['/repo young']);
  assert.deepEqual([two.get(key('e_1')), two.knownFiles('/repo', 's1').size], [first, 1]);
});

test('a note removes the old starts of other sessions', async (t) => {
  const { clock, open, rows } = timed(t);
  const ledger = await open();
  ledger.noteSessionStart('/repo', 's1', NOTE);
  ledger.noteSessionStart('/other', 's2', NOTE);
  await clock.advance(KEPT_MS);
  ledger.noteSessionStart('/repo', 's3', NOTE);
  assert.deepEqual(await rows(), ['/repo s3']);
});

test('a session that is noted again after 30 days gets a new start', async (t) => {
  const { clock, open } = timed(t);
  const ledger = await open();
  ledger.noteSessionStart('/repo', 's1', NOTE);
  await clock.advance(KEPT_MS);
  ledger.noteSessionStart('/repo', 's1', { commit: 'c2', files: null });
  assert.deepEqual(ledger.sessionStart('/repo', 's1'), { commit: 'c2', changed: null, files: null, startedAt: clock.now() });
});

test('a start from a time that the clock has not reached is not removed', async (t) => {
  const { open, rows } = timed(t);
  (await open(new FakeClock(3 * KEPT_MS))).noteSessionStart('/repo', 's1', NOTE);
  const back = await open();
  back.noteSessionStart('/repo', 's2', NOTE);
  assert.equal(back.sessionStart('/repo', 's1')?.commit, 'c1');
  assert.deepEqual(await rows(), ['/repo s1', '/repo s2']);
});

test('a removal that fails fails no open and no note, and an old start is still not given', async (t) => {
  const { clock, open, raw, rows } = timed(t);
  const one = await open();
  one.noteSessionStart('/repo', 's1', NOTE);
  one.noteSessionStart('/repo', 's2', NOTE);
  (await raw()).exec("CREATE TRIGGER no_removal BEFORE DELETE ON session_starts BEGIN SELECT RAISE(ABORT, 'invented'); END");
  await clock.advance(KEPT_MS);

  const two = await open();
  assert.equal(two.sessionStart('/repo', 's1'), undefined);
  two.noteSessionStart('/repo', 's3', NOTE);
  // The old row of the same session does not keep its new start out.
  two.noteSessionStart('/repo', 's1', { commit: 'c2', files: [] });
  assert.deepEqual([two.sessionStart('/repo', 's3')?.commit, two.sessionStart('/repo', 's1')?.commit], ['c1', 'c2']);
  assert.deepEqual(await rows(), ['/repo s1', '/repo s2', '/repo s3']);
});

test('a ledger that another process holds for a write opens, and keeps its old rows for later', async (t) => {
  const { clock, open, raw, rows } = timed(t);
  (await open()).noteSessionStart('/repo', 's1', NOTE);
  await clock.advance(KEPT_MS);
  const holder = await raw();
  holder.exec('BEGIN IMMEDIATE');
  const two = await open();
  assert.equal(two.sessionStart('/repo', 's1'), undefined);
  holder.exec('COMMIT');
  assert.deepEqual(await rows(), ['/repo s1']);
});
