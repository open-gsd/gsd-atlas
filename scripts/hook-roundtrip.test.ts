/**
 * The hook round trip report (GUIDE-16, plan 04-16). The measurement is a report and never a gate, so no test here reads
 * a measured value: the tests check the shape of the report, that the script compares no time with anything, and that it
 * ends the hosts it started.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { makeTempDir } from '../src/test-kit/index.ts';
import { measureHookRoundTrip } from './hook-roundtrip.ts';

const SCRIPT = path.join(import.meta.dirname, 'hook-roundtrip.ts');
const SKIP = process.platform === 'win32' ? 'the host has no socket on Windows yet' : false;
/** Test-only ceiling on how long one run of the script may take on a busy machine before the test kills it. */
const CEILING_MS = 300_000;

interface Ran {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function run(args: readonly string[], env: Readonly<Record<string, string | undefined>>): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'], timeout: CEILING_MS });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') }));
  });
}

function assertNumber(value: unknown, label: string): void {
  assert.ok(typeof value === 'number' && Number.isFinite(value) && Math.sign(value) !== -1, `${label} is ${String(value)}`);
}

function assertSurface(surface: Record<string, unknown>, label: string, samples: number): void {
  assertNumber(surface['cold_ms'], `${label}.cold_ms`);
  const warm = surface['warm_ms'] as Record<string, unknown>;
  assert.deepEqual(Object.keys(warm).sort(), ['n', 'p50', 'p90', 'p99'], label);
  for (const key of ['p50', 'p90', 'p99']) assertNumber(warm[key], `${label}.warm_ms.${key}`);
  assert.equal(warm['n'], samples, `${label}.warm_ms.n`);
}

test('prints the report as JSON with one warm sample, exits 0 and leaves no directory behind', { skip: SKIP }, async (t) => {
  const tmp = makeTempDir();
  t.after(() => tmp.cleanup());

  const ran = await run(['--samples', '1'], { ...process.env, TMPDIR: tmp.path });

  assert.equal(ran.code, 0, ran.stderr);
  assert.match(ran.stdout, /"http_pre_tool_use"/, ran.stderr);
  const report = JSON.parse(ran.stdout) as Record<string, unknown>;
  assert.deepEqual(Object.keys(report).sort(), ['http_pre_tool_use', 'node', 'platform', 'session_start_command']);
  assert.equal(report['node'], process.version);
  assert.equal(report['platform'], process.platform);
  assertSurface(report['http_pre_tool_use'] as Record<string, unknown>, 'http_pre_tool_use', 1);
  const command = report['session_start_command'] as Record<string, unknown>;
  assertSurface(command, 'session_start_command', 1);
  assertNumber(command['unanswered'], 'session_start_command.unanswered');
  assert.match(ran.stderr, /report only/, 'the table is printed beside the JSON');
  assert.deepEqual(fs.readdirSync(tmp.path), []);
});

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test('ends its host and removes its directories when the measurement fails', { skip: SKIP }, async () => {
  const hosts: { readonly pid: number; readonly dir: string }[] = [];

  await assert.rejects(
    measureHookRoundTrip({
      samples: 1,
      onHost: (host) => {
        hosts.push(host);
        throw new Error('stopped by the test');
      },
    }),
    /stopped by the test/,
  );

  assert.equal(hosts.length, 1);
  for (const { pid, dir } of hosts) {
    assert.equal(alive(pid), false, `host ${String(pid)} is left`);
    assert.equal(fs.existsSync(dir), false, `${dir} is left`);
  }
});

test('takes no argument that could judge the numbers', { skip: SKIP }, async () => {
  for (const args of [['--max', '5'], ['--bound=5'], ['--fail'], ['--samples', '0']]) {
    const ran = await run(args, process.env);
    assert.equal(ran.code, 2, `${args.join(' ')}: ${ran.stderr}`);
    assert.equal(ran.stdout, '');
  }
});

// A relational operator written with spaces, so generics and arrows do not count, on a line that names a time.
const RELATIONAL = / [<>]=? /;
const TIME = /_ms\b|_MS\b|Ms\b|\bms\b|elapsed|cold|warm|\bp(?:50|90|99)\b|CEILING|TIMEOUT|BOUND/;

const comparesATime = (source: string): string[] =>
  source.split('\n').filter((line) => !/^\s*(?:\/\/|\/?\*)/.test(line) && RELATIONAL.test(line) && TIME.test(line));

test('the script compares no time with any bound', () => {
  const planted = 'if (report.cold_ms > 100) process.exitCode = 1;';
  assert.deepEqual(comparesATime(planted), [planted], 'the check sees a bound');
  assert.deepEqual(comparesATime(fs.readFileSync(SCRIPT, 'utf8')), []);
});
