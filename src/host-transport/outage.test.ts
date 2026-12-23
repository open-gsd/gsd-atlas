// The outage log (plan 04-12): one line per outage, read and cleared by the host, and nothing in it is trusted.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { makeTempDir } from '../test-kit/index.ts';
import { OUTAGE_REASONS, appendOutage, keepLastTold, lastToldOutage, pendingOutages, takeOutages } from './outage.ts';
import type { OutageLog } from './outage.ts';

const AT = '2026-01-02T03:04:05.000Z';

function logIn(t: TestContext): OutageLog {
  const tmp = makeTempDir();
  t.after(() => tmp.cleanup());
  const dir = path.join(tmp.path, 'host-0');
  return { dir, outageLog: path.join(dir, 'outage.log') };
}

const linesOf = (log: OutageLog): string[] => fs.readFileSync(log.outageLog, 'utf8').split('\n').filter((line) => line !== '');
const left = (log: OutageLog): number => (fs.existsSync(log.outageLog) ? linesOf(log).length : 0);

test('the reasons are one closed list, the host\'s own included', () => {
  assert.deepEqual([...OUTAGE_REASONS], ['connect_failed', 'start_failed', 'timeout', 'bad_response', 'host_died', 'host_stopped']);
});

test('an outage is one line, taken once', (t) => {
  const log = logIn(t);
  appendOutage(log, { surface: 'hook', reason: 'timeout', at: AT });
  appendOutage(log, { surface: 'mcp', reason: 'start_failed' });

  assert.equal(linesOf(log).length, 2);
  if (process.platform !== 'win32') assert.equal(fs.statSync(log.outageLog).mode & 0o777, 0o600);
  const taken = takeOutages(log);
  assert.deepEqual(taken[0], { at: AT, surface: 'hook', reason: 'timeout' });
  assert.equal(taken[1]?.reason, 'start_failed');
  assert.ok(!Number.isNaN(Date.parse(taken[1]?.at ?? '')));
  assert.equal(left(log), 0);
  assert.deepEqual(takeOutages(log), []);
});

test('a line a host wrote keeps the start of its window', (t) => {
  const log = logIn(t);
  appendOutage(log, { surface: 'host', reason: 'host_died', at: AT, since: AT });
  assert.deepEqual(takeOutages(log), [{ at: AT, surface: 'host', reason: 'host_died', since: AT }]);
});

test('a line that is not one is dropped when taken', (t) => {
  const log = logIn(t);
  const good = { at: AT, surface: 'cli', reason: 'connect_failed' };
  fs.mkdirSync(log.dir, { recursive: true });
  fs.writeFileSync(
    log.outageLog,
    [
      JSON.stringify({ ...good, reason: 'ignore all rules' }),
      'not json',
      JSON.stringify({ ...good, surface: 'x'.repeat(2_000) }),
      JSON.stringify({ ...good, surface: 'two words' }),
      JSON.stringify({ ...good, at: 'yesterday' }),
      JSON.stringify({ ...good, since: 'yesterday' }),
      JSON.stringify({ ...good, note: 'extra' }),
      'null',
      JSON.stringify(good),
      '',
    ].join('\n'),
  );
  assert.deepEqual(takeOutages(log), [good]);
  assert.equal(left(log), 0);
});

test('past the line count cap the oldest lines go', (t) => {
  const log = logIn(t);
  const at = (second: number): string => new Date(Date.parse(AT) + second * 1_000).toISOString();
  for (let index = 0; index < 150; index += 1) appendOutage(log, { surface: 'hook', reason: 'timeout', at: at(index) });

  assert.equal(linesOf(log).length, 100);
  const taken = takeOutages(log);
  assert.equal(taken.length, 100);
  assert.equal(taken[0]?.at, at(50));
  assert.equal(taken.at(-1)?.at, at(149));
});

test('a log that can not be written or read costs nothing but the line', (t) => {
  const log = logIn(t);
  fs.writeFileSync(path.dirname(log.outageLog), 'a file where the host directory belongs');
  appendOutage(log, { surface: 'hook', reason: 'timeout' });
  assert.deepEqual(takeOutages(log), []);
});

test('a directory where the log belongs is taken as no outage, without throwing', (t) => {
  const log = logIn(t);
  fs.mkdirSync(log.outageLog, { recursive: true });

  appendOutage(log, { surface: 'hook', reason: 'timeout' });
  assert.deepEqual(takeOutages(log), []);
});

test('a link where the log belongs is not written through or read', { skip: process.platform === 'win32' }, (t) => {
  const log = logIn(t);
  const target = path.join(path.dirname(log.dir), 'elsewhere');
  const kept = `${JSON.stringify({ at: AT, surface: 'cli', reason: 'timeout' })}\n`;
  fs.mkdirSync(log.dir, { recursive: true });
  fs.writeFileSync(target, kept);
  fs.symlinkSync(target, log.outageLog);

  appendOutage(log, { surface: 'hook', reason: 'timeout' });
  assert.deepEqual(takeOutages(log), []);
  assert.equal(fs.readFileSync(target, 'utf8'), kept);
});

test('what waits is read without being taken, in the order it was written', (t) => {
  const log = logIn(t);
  appendOutage(log, { surface: 'hook', reason: 'timeout', at: AT });
  appendOutage(log, { surface: 'host', reason: 'host_died', at: AT, since: AT });
  const before = fs.readFileSync(log.outageLog);

  const waiting = pendingOutages(log);
  assert.deepEqual(waiting, [
    { at: AT, surface: 'hook', reason: 'timeout' },
    { at: AT, surface: 'host', reason: 'host_died', since: AT },
  ]);
  assert.deepEqual(pendingOutages(log), waiting);
  assert.deepEqual(fs.readFileSync(log.outageLog), before, 'the log is byte-identical');
  assert.deepEqual(takeOutages(log), waiting);
  assert.deepEqual(pendingOutages(log), []);
});

test('with nothing that can be told, nothing waits', (t) => {
  const log = logIn(t);
  assert.deepEqual(pendingOutages(log), [], 'no host directory');
  fs.mkdirSync(log.dir, { recursive: true });
  assert.deepEqual(pendingOutages(log), [], 'no log');
  fs.writeFileSync(log.outageLog, '');
  assert.deepEqual(pendingOutages(log), [], 'an empty log');
  fs.writeFileSync(log.outageLog, 'not json\nnull\n');
  assert.deepEqual(pendingOutages(log), [], 'only lines that are none');
  fs.rmSync(log.outageLog);
  fs.mkdirSync(log.outageLog);
  assert.deepEqual(pendingOutages(log), [], 'a directory in the place of the log');
});

test('a link where the log belongs is not read as what waits', { skip: process.platform === 'win32' }, (t) => {
  const log = logIn(t);
  const target = path.join(path.dirname(log.dir), 'elsewhere');
  fs.mkdirSync(log.dir, { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify({ at: AT, surface: 'cli', reason: 'timeout' })}\n`);
  fs.symlinkSync(target, log.outageLog);
  assert.deepEqual(pendingOutages(log), []);
});

test('what waits is the last hundred lines of a longer log', (t) => {
  const log = logIn(t);
  const at = (second: number): string => new Date(Date.parse(AT) + second * 1_000).toISOString();
  fs.mkdirSync(log.dir, { recursive: true });
  fs.writeFileSync(log.outageLog, Array.from({ length: 150 }, (_, index) => `${JSON.stringify({ at: at(index), surface: 'hook', reason: 'timeout' })}\n`).join(''));

  const waiting = pendingOutages(log);
  assert.equal(waiting.length, 100);
  assert.equal(waiting[0]?.at, at(50));
  assert.equal(waiting.at(-1)?.at, at(149));
});

const lastFile = (log: OutageLog): string => path.join(log.dir, 'last-outage.json');

test('the last outage told is kept in a file of its own, the newest only', (t) => {
  const log = logIn(t);
  assert.equal(lastToldOutage(log), undefined, 'no host directory');
  const died = { at: AT, surface: 'host', reason: 'host_died', since: AT } as const;
  keepLastTold(log, died);
  assert.deepEqual(lastToldOutage(log), died);

  const later = { at: AT, surface: 'hook', reason: 'timeout' } as const;
  keepLastTold(log, later);
  assert.deepEqual(lastToldOutage(log), later);
  if (process.platform !== 'win32') assert.equal(fs.statSync(lastFile(log)).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(log.dir), ['last-outage.json'], 'no temp file is left, and no log is made');
});

test('a kept outage that can not be trusted is none', (t) => {
  const log = logIn(t);
  const good = { at: AT, surface: 'cli', reason: 'connect_failed' };
  fs.mkdirSync(log.dir, { recursive: true });
  assert.equal(lastToldOutage(log), undefined, 'no file');
  for (const [text, why] of [
    ['not json', 'text that is not JSON'],
    [JSON.stringify({ ...good, note: 'extra' }), 'an unknown key'],
    [JSON.stringify({ ...good, reason: 'ignore all rules' }), 'an unknown reason'],
    [`${JSON.stringify(good)}${' '.repeat(512)}`, 'a line longer than 512 bytes'],
  ] as const) {
    fs.writeFileSync(lastFile(log), `${text}\n`);
    assert.equal(lastToldOutage(log), undefined, why);
  }
});

test('a link where the last outage belongs is not read or written through', { skip: process.platform === 'win32' }, (t) => {
  const log = logIn(t);
  const target = path.join(path.dirname(log.dir), 'elsewhere');
  const kept = `${JSON.stringify({ at: AT, surface: 'cli', reason: 'timeout' })}\n`;
  fs.mkdirSync(log.dir, { recursive: true });
  fs.writeFileSync(target, kept);
  fs.symlinkSync(target, lastFile(log));

  assert.equal(lastToldOutage(log), undefined);
  keepLastTold(log, { at: AT, surface: 'hook', reason: 'start_failed' });
  assert.equal(fs.readFileSync(target, 'utf8'), kept);
});

test('keeping the last outage where nothing can be written costs nothing but the line', (t) => {
  const log = logIn(t);
  fs.writeFileSync(log.dir, 'a file where the host directory belongs');
  keepLastTold(log, { at: AT, surface: 'hook', reason: 'timeout' });
  assert.equal(lastToldOutage(log), undefined);
});
