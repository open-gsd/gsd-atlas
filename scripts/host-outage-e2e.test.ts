/**
 * The outage no client can see, against the real bins (GUIDE-12, PROF-05, plan 04-20): a resident host that dies or
 * stops between hook calls. Claude Code's `http` hook then fails open without a word, so the next host says what
 * happened to the one before it, and `gsd-atlas status` shows it.
 *
 * Every test has its own HOME, XDG and user directories and a free hook port, and ends its host in cleanup. A signal
 * goes only to the host this test launched and read back. The file ends by checking that no process it saw is left.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { after, test } from 'node:test';
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { residentHostPaths } from '../src/bin/compose.ts';
import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { PROTOCOL_VERSION } from '../src/facts/index.ts';
import { claudeHookOutputSchema } from '../src/hook-adapters/index.ts';
import { drainResidentHost } from '../src/host-client/index.ts';
import { appendOutage, readHostRecord, readToken, sayHello } from '../src/host-transport/index.ts';
import type { HostPaths } from '../src/host-transport/index.ts';
import { createTempGitRepo, makeTempDir } from '../src/test-kit/index.ts';
import { pollUntil } from './test-helpers/child-lines.ts';
import { startMcp } from './test-helpers/mcp-client.ts';
import { stopResidentHost } from './test-helpers/resident-host.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'src', 'bin', 'gsd-atlas.ts');
const FIXTURES = path.join(ROOT, 'src', 'hook-adapters', '__fixtures__', 'claude-code');
const SKIP = process.platform === 'win32' ? 'the host has no socket on Windows yet' : false;
/** Test-only ceiling on how long one command, or one wait, may take on a busy machine. */
const CEILING_MS = 60_000;

/** Every host this file saw. */
const seen = new Set<number>();

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** A port nothing listens on now. */
const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });

interface Ran {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

interface Guide {
  readonly host: {
    readonly transport: string;
    readonly pid: number;
    readonly started_at: string;
    readonly previous: { readonly started_at: string; readonly exit: { readonly at: string; readonly reason: string } | 'none_recorded' } | null;
  };
  readonly outages: Outages & { readonly pending: Outages };
}

interface Outages {
  readonly count: number;
  readonly last_reason: string | null;
  readonly last_at: string | null;
  readonly since: string | null;
}

/** An error envelope of `status`, which keeps `data` null and names the resident host's part beside it. */
interface Refused {
  readonly ok: boolean;
  readonly data: unknown;
  readonly degraded?: readonly string[];
  readonly diagnostics: readonly { readonly code: string }[];
  readonly guide?: Guide;
}

interface World {
  readonly paths: HostPaths;
  /** The test's repository. */
  readonly dir: string;
  /** The environment its processes get. */
  readonly env: Readonly<Record<string, string>>;
  /** Run `gsd-atlas <args>` in the test's repository, with `input` on standard input. */
  run(args: readonly string[], input?: string): Promise<Ran>;
  /** `gsd-atlas hook session-start` with the startup fixture; its context. */
  sessionStart(): Promise<string>;
  /** `gsd-atlas build`, so that `status` has an index to answer about. */
  build(): Promise<void>;
  /** `gsd-atlas status --json`: the reply's guide part. */
  guide(): Promise<Guide>;
  /** What Claude Code's `http` PreToolUse hook sends, to the hook port with the hook token. `signal` gives the call up. */
  editHook(signal?: AbortSignal): Promise<number>;
  /** The pid of the host that serves now, if any. */
  host(): Promise<number | undefined>;
}

async function makeWorld(t: TestContext): Promise<World> {
  const tmp = makeTempDir();
  const repo = await createTempGitRepo({ runner: createRealRunner({ decide: allowAll }), world: { committed: { 'src/a.ts': 'export const a = 1;\n' } } });
  const env: Record<string, string> = {
    ...repo.envOverlay,
    XDG_CACHE_HOME: path.join(tmp.path, 'c'),
    XDG_CONFIG_HOME: path.join(tmp.path, 'g'),
    XDG_DATA_HOME: path.join(tmp.path, 'd'),
    XDG_STATE_HOME: path.join(tmp.path, 's'),
    XDG_RUNTIME_DIR: path.join(tmp.path, 'r'),
    GSD_ATLAS_USER_DIR: path.join(tmp.path, 'user'),
  };
  const port = await freePort();
  fs.mkdirSync(path.join(tmp.path, 'user'), { recursive: true });
  fs.writeFileSync(path.join(tmp.path, 'user', 'config.json'), JSON.stringify({ host: { hookPort: port } }));
  const paths = residentHostPaths(env, env['HOME'] as string);

  const host = async (): Promise<number | undefined> => {
    const hello = await sayHello(paths);
    if (hello !== undefined) seen.add(hello.pid);
    return hello?.pid;
  };

  t.after(async () => {
    await host();
    await stopResidentHost(env);
    fs.rmSync(path.dirname(paths.socket), { recursive: true, force: true });
    tmp.cleanup();
    repo.cleanup();
  });

  const run = (args: readonly string[], input = ''): Promise<Ran> =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [CLI, ...args], { cwd: repo.dir, env: { ...process.env, ...env }, timeout: CEILING_MS });
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') }));
      child.stdin.end(input);
    });
  /** A fixture payload moved from its made-up directory into the test's repository. */
  const payload = (fixture: string): string => fs.readFileSync(path.join(FIXTURES, fixture), 'utf8').replaceAll('/work/demo', repo.dir);

  return {
    paths,
    dir: repo.dir,
    env,
    run,
    host,
    async sessionStart() {
      const ran = await run(['hook', 'session-start'], payload('session-start-startup.json'));
      assert.equal(ran.code, 0, ran.stderr);
      const context = claudeHookOutputSchema.parse(JSON.parse(ran.stdout)).hookSpecificOutput.additionalContext ?? '';
      await host();
      return context;
    },
    async build() {
      const ran = await run(['build']);
      assert.equal(ran.code, 0, `${ran.stdout}${ran.stderr}`);
    },
    async guide() {
      const ran = await run(['status', '--json']);
      const guide = (JSON.parse(ran.stdout || '{}') as { data?: { guide?: Guide } | null }).data?.guide;
      assert.ok(guide !== undefined, `status carries the guide part: ${ran.stdout}${ran.stderr}`);
      return guide;
    },
    async editHook(signal) {
      const reply = await fetch(`http://127.0.0.1:${String(port)}/hooks/claude-code/pre-tool-use`, {
        method: 'POST',
        headers: { authorization: `Bearer ${readToken(paths.hookToken) ?? ''}`, 'content-type': 'application/json' },
        body: payload('pre-tool-use-edit.json'),
        ...(signal === undefined ? {} : { signal }),
      });
      await reply.arrayBuffer();
      return reply.status;
    },
  };
}

const outageLog = (world: World): string => (fs.existsSync(world.paths.outageLog) ? fs.readFileSync(world.paths.outageLog, 'utf8') : '');

/** Signal the host this test launched, after reading its pid back, and wait until it is gone. */
async function end(world: World, signal: NodeJS.Signals): Promise<number> {
  const pid = await world.host();
  assert.ok(pid !== undefined, 'the host this test launched is serving');
  assert.equal((await world.guide()).host.pid, pid, 'status names the same process');
  process.kill(pid, signal);
  await pollUntil(CEILING_MS, `the host ${String(pid)} to exit after ${signal}`, () => !alive(pid));
  return pid;
}

test('host killed: the http hook fails open silently and the next SessionStart shows Atlas was unreachable', { skip: SKIP }, async (t) => {
  const world = await makeWorld(t);
  assert.doesNotMatch(await world.sessionStart(), /Atlas gave no answer/);
  assert.equal(await world.editHook(), 200);
  // `status` puts its guide part under `data` for a repository that has an index.
  await world.build();
  const first = await end(world, 'SIGKILL');

  // What Claude Code drops without a word: nothing answers, and nothing is written down.
  const before = outageLog(world);
  await assert.rejects(world.editHook(), (error: Error) => (error.cause as { code?: string } | undefined)?.code === 'ECONNREFUSED');
  assert.equal(outageLog(world), before);

  const context = await world.sessionStart();
  assert.match(context, /Atlas gave no answer/);
  assert.match(context, /host_died/);
  const guide = await world.guide();
  assert.notEqual(guide.host.pid, first);
  assert.ok(guide.outages.count >= 1, JSON.stringify(guide.outages));
  assert.equal(guide.outages.last_reason, 'host_died');
  assert.equal(guide.host.previous?.exit, 'none_recorded');
});

test('host stopped by a signal after a session is reported next session', { skip: SKIP }, async (t) => {
  const world = await makeWorld(t);
  await world.sessionStart();
  await world.build();
  await end(world, 'SIGTERM');
  const stopped = readHostRecord(world.paths)?.exit;
  assert.equal(stopped?.reason, 'signal');
  assert.ok((stopped?.tells_served ?? 0) >= 1, JSON.stringify(stopped));

  const context = await world.sessionStart();
  assert.match(context, /Atlas gave no answer/);
  assert.match(context, /host_stopped/);
  assert.ok(context.includes(`did not operate or check edits from ${stopped?.at ?? ''} to `), context);
  const guide = await world.guide();
  assert.equal(guide.outages.last_reason, 'host_stopped');
  assert.deepEqual(guide.host.previous?.exit, { at: stopped?.at, reason: 'signal' });
});

test('a drained host is not an outage', { skip: SKIP }, async (t) => {
  const world = await makeWorld(t);
  await world.sessionStart();
  await world.build();
  const pid = await world.host();
  assert.ok(pid !== undefined, 'the host this test launched is serving');
  assert.equal(await drainResidentHost(world.paths), 'draining');
  await pollUntil(CEILING_MS, `the drained host ${String(pid)} to exit`, () => !alive(pid));
  assert.equal(readHostRecord(world.paths)?.exit?.reason, 'drain');

  assert.doesNotMatch(await world.sessionStart(), /Atlas gave no answer/);
  const guide = await world.guide();
  const exit = guide.host.previous?.exit;
  assert.equal(typeof exit === 'object' ? exit.reason : exit, 'drain');
  assert.equal(guide.outages.count, 0);
});

test('status shows the outage that waits after a kill, takes nothing, and the next session is still told', { skip: SKIP }, async (t) => {
  const world = await makeWorld(t);
  await world.sessionStart();
  await world.build();
  await end(world, 'SIGKILL');

  // This `status` is what launches the next host, so no session has been told of the outage yet.
  const first = await world.run(['status']);
  assert.equal(first.code, 0, first.stderr);
  assert.match(first.stderr, /^gsd-atlas: host pid .*; the host before it, started .*, recorded no exit$/m);
  assert.match(first.stderr, /^gsd-atlas: outages: none told to a session by this host$/m);
  assert.match(first.stderr, /^gsd-atlas: outages no session has been told of yet: 1, last host_died at /m);
  // Asking takes nothing: two answers in a row show the same outage as waiting.
  for (const asked of ['once', 'again']) {
    const { outages } = await world.guide();
    assert.partialDeepStrictEqual(outages, { count: 0, pending: { count: 1, last_reason: 'host_died' } }, asked);
  }

  assert.match(await world.sessionStart(), /host_died/);
  const told = (await world.guide()).outages;
  assert.partialDeepStrictEqual(told, { count: 1, pending: { count: 0 } });
  assert.ok(told.since !== null, 'the death names its window');

  // The host that takes this one's place counts its own outages from 0 and still knows the last one told.
  const pid = await world.host();
  assert.ok(pid !== undefined, 'the host this test launched is serving');
  assert.equal(await drainResidentHost(world.paths), 'draining');
  await pollUntil(CEILING_MS, `the drained host ${String(pid)} to exit`, () => !alive(pid));
  const next = await world.guide();
  assert.notEqual(next.host.pid, pid);
  assert.partialDeepStrictEqual(next.outages, { count: 0, last_reason: 'host_died', last_at: told.last_at, since: told.since, pending: { count: 0 } });
  const text = await world.run(['status']);
  const line = `gsd-atlas: outages: none told to a session by this host; the last one told was host_died at ${String(told.last_at)}, no host from ${String(told.since)}\n`;
  assert.ok(text.stderr.includes(line), text.stderr);
  await world.host();
});

test('an edit hook that a paused host never answered shows in status and in the next session', { skip: SKIP }, async (t) => {
  const world = await makeWorld(t);
  await world.sessionStart();
  await world.build();
  // On a loaded machine the session start above can pass its time bound, and then records an outage itself. What is
  // already recorded is set aside, so that only what the edit calls add is judged.
  const before = outageLog(world);
  const earlier = (await world.guide()).outages;
  assert.equal(await world.editHook(), 200);
  const pid = await world.host();
  assert.ok(pid !== undefined, 'the host this test launched is serving');
  assert.equal((await world.guide()).host.pid, pid, 'status names the same process');
  assert.equal(outageLog(world), before, 'an answered call records nothing');

  // A hung host, as Claude Code meets it: the call is sent, the hook's time bound passes, and the edit goes ahead.
  try {
    process.kill(pid, 'SIGSTOP');
    await assert.rejects(world.editHook(AbortSignal.timeout(300)), { name: 'TimeoutError' });
  } finally {
    // Before the cleanup ends the host, and also when the test fails: a paused process would be left behind.
    process.kill(pid, 'SIGCONT');
  }

  let waiting = (await world.guide()).outages;
  for (const deadline = Date.now() + 10_000; waiting.pending.count === earlier.pending.count && Date.now() < deadline; ) {
    await sleep(100);
    waiting = (await world.guide()).outages;
  }
  const unanswered = earlier.pending.count + 1;
  assert.partialDeepStrictEqual(waiting, { count: earlier.count, pending: { count: unanswered, last_reason: 'timeout' } });
  // One line, which holds nothing of what the call sent.
  const [line, ...more] = outageLog(world).slice(before.length).trimEnd().split('\n');
  assert.deepEqual(more, []);
  const recorded = JSON.parse(line ?? '') as Record<string, unknown>;
  assert.deepEqual([Object.keys(recorded), recorded['surface'], recorded['reason']], [['at', 'surface', 'reason'], 'hook', 'timeout']);

  assert.match(await world.sessionStart(), new RegExp(`Atlas gave no answer ${String(unanswered)} times? \\(last: timeout, `));
  const told = await world.guide();
  assert.equal(told.host.pid, pid, 'the host that hung is the one that says so');
  assert.partialDeepStrictEqual(told.outages, { count: earlier.count + unanswered, last_reason: 'timeout', pending: { count: 0 } });
});

test('a session start whose client gave up is told nothing, so the outage waits for the next one', { skip: SKIP }, async (t) => {
  const world = await makeWorld(t);
  await world.sessionStart();
  await world.build();
  const pid = await world.host();
  assert.ok(pid !== undefined, 'the host this test launched is serving');
  assert.equal((await world.guide()).host.pid, pid, 'status names the same process');
  appendOutage(world.paths, { surface: 'hook', reason: 'timeout' });

  // The event reaches a host that hangs, and its client is gone before the host runs again.
  const session = { surface: 'claude-code', session_id: 'gone', caller: 'agent', worktree: world.dir };
  const body = JSON.stringify({ protocol: PROTOCOL_VERSION, kind: 'tell', args: { id: 'gone', kind: 'session_start', session } });
  try {
    process.kill(pid, 'SIGSTOP');
    await new Promise<void>((resolve, reject) => {
      const request = http.request({
        socketPath: world.paths.socket,
        method: 'POST',
        path: '/v1/handle',
        headers: { authorization: `Bearer ${readToken(world.paths.clientToken) ?? ''}`, 'x-atlas-origin': 'hook', 'content-length': Buffer.byteLength(body) },
        agent: false,
      });
      let given = false;
      // Giving up is itself an error to the request; one before that means the host was never asked.
      request.on('error', (error) => (given ? undefined : reject(error)));
      request.on('close', resolve);
      request.end(body, () => {
        given = true;
        request.destroy();
      });
    });
  } finally {
    process.kill(pid, 'SIGCONT');
  }

  await world.guide();
  await sleep(500);
  assert.partialDeepStrictEqual((await world.guide()).outages, { count: 0, pending: { count: 1, last_reason: 'timeout' } });
  assert.match(await world.sessionStart(), /Atlas gave no answer 1 time \(last: timeout, /);
  const told = await world.guide();
  assert.equal(told.host.pid, pid);
  assert.partialDeepStrictEqual(told.outages, { count: 1, pending: { count: 0 } });
});

test('status on a repository with no index says not_indexed and still shows the host and the outages, and takes nothing from the next session', { skip: SKIP }, async (t) => {
  const world = await makeWorld(t);
  await world.sessionStart();
  const pid = await world.host();
  assert.ok(pid !== undefined, 'the host this test launched is serving');
  process.kill(pid, 'SIGKILL');
  await pollUntil(CEILING_MS, `the host ${String(pid)} to exit after SIGKILL`, () => !alive(pid));

  /** The refusal every surface gives, with the resident host's part beside its diagnostics. */
  const refused = (line: string): Guide => {
    const reply = JSON.parse(line) as Refused;
    assert.deepEqual([reply.ok, reply.data, reply.degraded, reply.diagnostics.map((d) => d.code)], [false, null, undefined, ['not_indexed']], line);
    assert.ok(reply.guide !== undefined, `the refusal carries the guide part: ${line}`);
    return reply.guide;
  };

  // This `status` is what launches the next host, so no session has been told of the outage yet.
  const text = await world.run(['status']);
  assert.equal(text.code, 2, text.stderr);
  assert.match(text.stderr, /^gsd-atlas: error not_indexed: /m);
  assert.match(text.stderr, /^gsd-atlas: profile unconfirmed: Atlas is advising only$/m);
  assert.match(text.stderr, /^gsd-atlas: host pid \d+ \(unix-socket\) since .*hook port listening; the host before it, started .*, recorded no exit$/m);
  assert.match(text.stderr, /^gsd-atlas: outages: none told to a session by this host$/m);
  const first = refused(text.stdout);
  assert.notEqual(first.host.pid, pid);
  assert.equal(first.host.previous?.exit, 'none_recorded');
  assert.partialDeepStrictEqual(first.outages, { count: 0, pending: { count: 1 } });
  await world.host();

  assert.match(await world.sessionStart(), /host_died/);
  const json = await world.run(['status', '--json']);
  assert.equal(json.code, 2, json.stderr);
  assert.doesNotMatch(json.stderr, /profile|outages:/, '--json adds no text lines');
  const told = refused(json.stdout);
  assert.partialDeepStrictEqual(told.outages, { count: 1, last_reason: 'host_died', pending: { count: 0 } });

  // `health` and the MCP tool give the same bytes, but for the id each answer gets, masked by name.
  const masked = (line: string): string => line.replace(/"answer_id":"a_[0-9a-f]{16}"/, '"answer_id":"<id>"');
  const health = await world.run(['health']);
  assert.equal(health.code, 2, health.stderr);
  assert.equal(refused(health.stdout).host.pid, first.host.pid);
  const mcp = startMcp({ cwd: world.dir, env: world.env });
  t.after(() => mcp.killAndStderr());
  await mcp.initialize();
  const call = await mcp.callTool('atlas_status', { repo: world.dir });
  assert.equal(call.result.isError, true);
  assert.equal(masked(`${call.result.content[0]?.text ?? ''}\n`), masked((await world.run(['health', '--repo', world.dir])).stdout));
  await mcp.close();

  assert.equal(fs.existsSync(path.join(world.dir, '.git', 'gsd-atlas')), false, 'status created no store');
});

test('status says in text that the profile is unconfirmed, and --json prints the envelope alone', { skip: SKIP }, async (t) => {
  const world = await makeWorld(t);
  await world.build();
  const text = await world.run(['status']);
  assert.equal(text.code, 0, text.stderr);
  assert.match(text.stderr, /^gsd-atlas: profile unconfirmed: Atlas is advising only$/m);
  assert.match(text.stderr, /^gsd-atlas: host pid \d+ \(unix-socket\) since .*hook port listening/m);
  assert.match(text.stderr, /^gsd-atlas: outages: none told to a session by this host$/m);
  const json = await world.run(['status', '--json']);
  assert.equal(json.stderr, '');
  assert.equal((JSON.parse(json.stdout) as { data: { guide: { advising_only: boolean } } }).data.guide.advising_only, true);
  const health = await world.run(['health']);
  assert.equal((JSON.parse(health.stdout) as { data: { guide?: { profile: string } } }).data.guide?.profile, 'unconfirmed', health.stdout);
});

after(() => {
  assert.deepEqual([...seen].filter(alive), [], 'no host this file saw is left');
});
