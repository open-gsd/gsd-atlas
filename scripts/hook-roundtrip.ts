/**
 * The hook round trip report (GUIDE-16, plan 04-16): how long Claude Code waits for Atlas, for the `http` PreToolUse
 * hook and for the SessionStart command hook. It is a report and never a gate (PRD 13, Proposed: no new gate until the
 * team agrees what an evaluation tests): it prints what it measured and judges none of it. It exits 1 only when it could
 * not measure, and CI runs it as a step that may fail.
 *
 * Cold and warm are the Open GSD team's words (research Open Question 10): cold is the first call to a resident host that
 * was just started, with the repository not yet open; warm is every later call. The host is listening before each
 * measured call, so the time to start it is in neither number. The repository is indexed first, because a host opens
 * only an indexed one. A SessionStart event names no file, so it never opens the repository.
 *
 * Everything runs from the source entries in a temporary HOME, XDG, user directory and repository, on a hook port of its
 * own, and every host it starts is ended, also when the measurement fails.
 *
 * Usage: node scripts/hook-roundtrip.ts [--samples N]
 */
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';

import { residentHostPaths } from '../src/bin/compose.ts';
import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { claudeHookOutputSchema } from '../src/hook-adapters/index.ts';
import { readToken, sayHello } from '../src/host-transport/index.ts';
import { writeHookPortSetting } from '../src/host/index.ts';
import { createTempGitRepo, makeTempDir } from '../src/test-kit/index.ts';
import { pollUntil } from './test-helpers/child-lines.ts';
import { stopResidentHost } from './test-helpers/resident-host.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'src', 'bin', 'gsd-atlas.ts');
const HOST = path.join(ROOT, 'src', 'bin', 'gsd-atlas-host.ts');
const FIXTURES = path.join(ROOT, 'src', 'hook-adapters', '__fixtures__', 'claude-code');
const DEFAULT_SAMPLES = 20;
/** Guards against a process that hangs, so the report ends. It says nothing about the measured times. */
const HANG_MS = 120_000;

export interface Warm {
  readonly p50: number;
  readonly p90: number;
  readonly p99: number;
  /** How many warm calls the three percentiles are over. */
  readonly n: number;
}

export interface Surface {
  readonly cold_ms: number;
  readonly warm_ms: Warm;
}

export interface RoundTripReport {
  readonly node: string;
  readonly platform: string;
  readonly http_pre_tool_use: Surface;
  /** `unanswered` counts the runs, cold and warm, in which the command gave up on the host and said so. */
  readonly session_start_command: Surface & { readonly unanswered: number };
}

export interface MeasuringHost {
  readonly pid: number;
  /** The temporary directory that holds everything the host writes. */
  readonly dir: string;
}

export interface RoundTripOptions {
  /** Warm calls on each surface. */
  readonly samples: number;
  /** TEST HOOK. Called when a measuring host serves, before the first call to it. */
  readonly onHost?: (host: MeasuringHost) => void;
}

interface World {
  readonly dir: string;
  readonly repo: string;
  readonly env: Record<string, string>;
  readonly port: number;
}

interface Ran {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly ms: number;
}

const round = (ms: number): number => Math.round(ms * 100) / 100;

/** Nearest-rank percentiles. */
function warmOf(times: readonly number[]): Warm {
  const sorted = [...times].sort((a, b) => a - b);
  const at = (percent: number): number => round(sorted[Math.ceil((percent * sorted.length) / 100) - 1] as number);
  return { p50: at(50), p90: at(90), p99: at(99), n: sorted.length };
}

/** A fixture payload moved from its made-up directory into the measured repository. */
const payload = (world: World, fixture: string): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(path.join(FIXTURES, fixture), 'utf8').replaceAll('/work/demo', world.repo)) as Record<string, unknown>;

/** Run one of the source entries to completion, timed from the spawn to the closed output. */
function runEntry(world: World, args: readonly string[], input = ''): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const child = spawn(process.execPath, args, { cwd: world.repo, env: world.env, timeout: HANG_MS });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', reject);
    child.on('close', (code) =>
      resolve({ code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8'), ms: performance.now() - started }),
    );
    // A child that ends without reading its input is judged by its exit code.
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

/** A port nobody listens on just now. */
async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

/** Whether something accepts a connection on the port. Nothing is sent. */
const accepts = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });

/** One PreToolUse call on a connection of its own, timed until the whole reply has arrived. */
function postPreToolUse(world: World, token: string, body: string): Promise<{ readonly status: number; readonly body: string; readonly ms: number }> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const request = http.request(
      {
        host: '127.0.0.1',
        port: world.port,
        method: 'POST',
        path: '/hooks/claude-code/pre-tool-use',
        agent: false,
        timeout: HANG_MS,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
      },
      (reply) => {
        const chunks: Buffer[] = [];
        reply.on('data', (chunk: Buffer) => chunks.push(chunk));
        reply.on('error', reject);
        reply.on('end', () =>
          resolve({ status: reply.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8'), ms: performance.now() - started }),
        );
      },
    );
    request.on('timeout', () => request.destroy(new Error('the hook route did not answer')));
    request.on('error', reject);
    request.end(body);
  });
}

async function measureHttp(world: World, samples: number): Promise<Surface> {
  const token = readToken(residentHostPaths(world.env, world.env['HOME'] as string).hookToken) ?? '';
  const event = payload(world, 'pre-tool-use-edit.json');
  const times: number[] = [];
  for (const call of Array.from({ length: samples + 1 }, (_, index) => index)) {
    // A new tool call each time: the host answers a known id from its ledger, without deciding.
    const reply = await postPreToolUse(world, token, JSON.stringify({ ...event, tool_use_id: `toolu_roundtrip_${String(call)}` }));
    // The route fails open with an empty body, so only a hook output shows that the Guide answered.
    if (reply.status !== 200 || reply.body === '') throw new Error(`the hook route gave no verdict (HTTP ${String(reply.status)})`);
    claudeHookOutputSchema.parse(JSON.parse(reply.body));
    times.push(reply.ms);
  }
  const [cold, ...warm] = times;
  return { cold_ms: round(cold as number), warm_ms: warmOf(warm) };
}

async function measureSessionStart(world: World, samples: number): Promise<Surface & { readonly unanswered: number }> {
  const input = JSON.stringify(payload(world, 'session-start-startup.json'));
  const times: number[] = [];
  let unanswered = 0;
  for (let call = 0; call !== samples + 1; call += 1) {
    const ran = await runEntry(world, [CLI, 'hook', 'session-start'], input);
    if (ran.code !== 0 || ran.stdout === '') throw new Error(`hook session-start printed nothing (exit ${String(ran.code)}): ${ran.stderr.trim()}`);
    const context = claudeHookOutputSchema.parse(JSON.parse(ran.stdout)).hookSpecificOutput.additionalContext ?? '';
    // The Guide's session context lists the open findings; the text of a command that gave up does not.
    if (!context.includes('Open findings')) unanswered += 1;
    times.push(ran.ms);
  }
  const [cold, ...warm] = times;
  return { cold_ms: round(cold as number), warm_ms: warmOf(warm), unanswered };
}

/** Start a resident host, run `body` against it and end it, whatever `body` does. */
async function withHost<T>(world: World, onHost: RoundTripOptions['onHost'], body: () => Promise<T>): Promise<T> {
  const paths = residentHostPaths(world.env, world.env['HOME'] as string);
  // Started outside the repository, so that nothing has opened it before the first call.
  const child: ChildProcess = spawn(process.execPath, [HOST, 'serve'], { cwd: world.dir, env: world.env, stdio: 'ignore' });
  const exited = new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
    child.once('error', () => resolve());
  });
  const gone = (): boolean => child.exitCode !== null || child.signalCode !== null;
  try {
    await pollUntil(HANG_MS, 'the resident host to serve', async () => {
      if (gone()) throw new Error(`the resident host ended (exit ${String(child.exitCode)})`);
      return (await sayHello(paths))?.pid === child.pid && (await accepts(world.port));
    });
    onHost?.({ pid: child.pid as number, dir: world.dir });
    return await body();
  } finally {
    try {
      await stopResidentHost(world.env);
    } finally {
      if (!gone()) child.kill('SIGKILL');
      await exited;
    }
  }
}

/** A temporary repository, indexed, with a user configuration that names a free hook port. */
async function withWorld<T>(body: (world: World) => Promise<T>): Promise<T> {
  const tmp = makeTempDir();
  try {
    const repo = await createTempGitRepo({
      runner: createRealRunner({ decide: allowAll }),
      world: { committed: { 'src/greet.ts': "export const greeting = 'hi';\n" } },
    });
    try {
      const inherited = Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined && !entry[0].startsWith('GSD_ATLAS_'));
      const env: Record<string, string> = {
        ...Object.fromEntries(inherited),
        ...repo.envOverlay,
        XDG_CACHE_HOME: path.join(tmp.path, 'c'),
        XDG_CONFIG_HOME: path.join(tmp.path, 'g'),
        XDG_DATA_HOME: path.join(tmp.path, 'd'),
        XDG_STATE_HOME: path.join(tmp.path, 's'),
        XDG_RUNTIME_DIR: path.join(tmp.path, 'r'),
        GSD_ATLAS_USER_DIR: path.join(tmp.path, 'user'),
      };
      const port = await freePort();
      writeHookPortSetting(env['GSD_ATLAS_USER_DIR'] as string, port);
      const world: World = { dir: tmp.path, repo: repo.dir, env, port };
      try {
        const built = await runEntry(world, [CLI, 'build']);
        if (built.code !== 0) throw new Error(`gsd-atlas build failed (exit ${String(built.code)}): ${built.stderr.trim()}`);
        // The build started a host, which now has the repository open.
        await stopResidentHost(env);
        return await body(world);
      } finally {
        // Also a host that a command started on its own.
        await stopResidentHost(env);
      }
    } finally {
      repo.cleanup();
    }
  } finally {
    tmp.cleanup();
  }
}

export function measureHookRoundTrip({ samples, onHost }: RoundTripOptions): Promise<RoundTripReport> {
  return withWorld(async (world) => {
    // A host of its own for each surface, so that each has a cold call.
    const httpHook = await withHost(world, onHost, () => measureHttp(world, samples));
    const command = await withHost(world, onHost, () => measureSessionStart(world, samples));
    return { node: process.version, platform: process.platform, http_pre_tool_use: httpHook, session_start_command: command };
  });
}

function table(report: RoundTripReport): string {
  const row = (name: string, cells: readonly (string | number)[]): string =>
    `${name.padEnd(22)}${cells.map((cell) => String(cell).padStart(11)).join('')}`;
  const surface = (name: string, { cold_ms, warm_ms }: Surface): string => row(name, [cold_ms, warm_ms.p50, warm_ms.p90, warm_ms.p99]);
  const { http_pre_tool_use: httpHook, session_start_command: command } = report;
  return [
    `Hook round trip in milliseconds, report only. Node ${report.node}, ${report.platform}, ${String(httpHook.warm_ms.n)} warm calls each.`,
    row('hook', ['cold', 'warm p50', 'warm p90', 'warm p99']),
    surface('http PreToolUse', httpHook),
    surface('SessionStart command', command),
    'Cold: the first call to a host just started, repository not yet open. Warm: later calls. Starting the host is not counted.',
    'The command hook and the host run from the source entries.',
    ...(command.unanswered === 0 ? [] : [`SessionStart runs in which the command gave up on the host: ${String(command.unanswered)}.`]),
    '',
  ].join('\n');
}

if (import.meta.main) {
  let samples: number | undefined;
  try {
    const { values } = parseArgs({ options: { samples: { type: 'string', default: String(DEFAULT_SAMPLES) } } });
    samples = /^[1-9]\d*$/.test(values.samples) ? Number(values.samples) : undefined;
  } catch {
    samples = undefined;
  }
  if (samples === undefined) {
    process.stderr.write('Usage: node scripts/hook-roundtrip.ts [--samples N]\n');
    process.exitCode = 2;
  } else {
    const report = await measureHookRoundTrip({ samples });
    process.stderr.write(table(report));
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  }
}
