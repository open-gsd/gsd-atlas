import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { makeTempDir } from '../test-kit/index.ts';
import { predecessorOutage, readHostRecord, recordHostExit, recordHostStart } from './host-record.ts';
import type { HostExitReason, HostRecordPaths } from './host-record.ts';

const STARTED = '2026-12-22T10:00:00.000Z';
const ENDED = '2026-12-22T11:00:00.000Z';
const NOW = '2026-12-22T12:00:00.000Z';

function world(t: TestContext): HostRecordPaths {
  const tmp = makeTempDir();
  t.after(() => tmp.cleanup());
  const dir = path.join(tmp.path, 'host');
  return { dir, hostRecord: path.join(dir, 'host.json') };
}

/** A predecessor that started, and then ended as `exit` says, or without saying. */
function before(paths: HostRecordPaths, exit?: { reason: HostExitReason; tellsServed: number }): void {
  recordHostStart(paths, { pid: 111, build: '1.0.0', now: STARTED });
  if (exit !== undefined) recordHostExit(paths, { pid: 111, now: ENDED, ...exit });
}

const next = (paths: HostRecordPaths) => recordHostStart(paths, { pid: 222, build: '1.0.0', now: NOW });

test('no previous record: no outage, and this host is recorded', (t) => {
  const paths = world(t);
  const started = next(paths);
  assert.equal(started.outage, undefined);
  assert.equal(started.previous, undefined);
  assert.deepEqual(readHostRecord(paths), { pid: 222, build: '1.0.0', started_at: NOW });
});

test('a predecessor that recorded no exit died: host_died since it started', (t) => {
  const paths = world(t);
  before(paths);
  assert.deepEqual(next(paths).outage, { reason: 'host_died', since: STARTED, at: NOW });
});

test('an idle exit after two tells: host_stopped since the exit', (t) => {
  const paths = world(t);
  before(paths, { reason: 'idle', tellsServed: 2 });
  const started = next(paths);
  assert.deepEqual(started.outage, { reason: 'host_stopped', since: ENDED, at: NOW });
  assert.deepEqual(started.previous?.exit, { at: ENDED, reason: 'idle', tells_served: 2 });
});

test('a signal exit after one tell: host_stopped since the exit', (t) => {
  const paths = world(t);
  before(paths, { reason: 'signal', tellsServed: 1 });
  assert.deepEqual(next(paths).outage, { reason: 'host_stopped', since: ENDED, at: NOW });
});

test('a drained predecessor is no outage, however many tells it answered', (t) => {
  const paths = world(t);
  before(paths, { reason: 'drain', tellsServed: 5 });
  const started = next(paths);
  assert.equal(started.previous?.exit?.reason, 'drain');
  assert.equal(started.outage, undefined);
});

test('a predecessor that stopped after no tell is no outage', (t) => {
  const paths = world(t);
  before(paths, { reason: 'idle', tellsServed: 0 });
  const started = next(paths);
  assert.equal(started.previous?.exit?.reason, 'idle');
  assert.equal(started.outage, undefined);
});

for (const [name, text] of [
  ['a record that is not JSON', 'not json'],
  ['a record of the wrong shape', JSON.stringify({ pid: 'one', build: '1.0.0', started_at: STARTED })],
  ['a record with a key nobody writes', JSON.stringify({ pid: 1, build: '1.0.0', started_at: STARTED, extra: true })],
  ['a record that is too long', JSON.stringify({ pid: 1, build: '1.0.0', started_at: STARTED, pad: 'x'.repeat(5000) })],
] as const) {
  test(`${name} is no known predecessor, and is replaced`, (t) => {
    const paths = world(t);
    fs.mkdirSync(paths.dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(paths.hostRecord, text);
    const started = next(paths);
    assert.equal(started.previous, undefined);
    assert.equal(started.outage, undefined);
    assert.equal(readHostRecord(paths)?.pid, 222);
  });
}

test('the record is written whole, for its owner only, and leaves no temporary file', (t) => {
  const paths = world(t);
  before(paths, { reason: 'idle', tellsServed: 1 });
  next(paths);
  assert.deepEqual(fs.readdirSync(paths.dir), ['host.json']);
  if (process.platform !== 'win32') assert.equal(fs.statSync(paths.hostRecord).mode & 0o777, 0o600);
});

test('an exit is recorded only on the record of the host that exits', (t) => {
  const paths = world(t);
  next(paths);
  recordHostExit(paths, { pid: 111, reason: 'idle', now: ENDED, tellsServed: 1 });
  assert.equal(readHostRecord(paths)?.exit, undefined);
  recordHostExit(paths, { pid: 222, reason: 'idle', now: ENDED, tellsServed: 1 });
  assert.equal(readHostRecord(paths)?.exit?.reason, 'idle');
});

test('an exit after the directory is gone writes nothing', (t) => {
  const paths = world(t);
  next(paths);
  fs.rmSync(paths.dir, { recursive: true });
  recordHostExit(paths, { pid: 222, reason: 'idle', now: ENDED, tellsServed: 1 });
  assert.equal(fs.existsSync(paths.dir), false);
});

test('with no record at all there is nothing to say', () => {
  assert.equal(predecessorOutage(undefined, NOW), undefined);
});
