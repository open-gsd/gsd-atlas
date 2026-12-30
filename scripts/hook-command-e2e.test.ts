/**
 * The SessionStart and PreCompact command hooks against the real bins (GUIDE-12, GUIDE-14, PROF-05, plan 04-12):
 * `gsd-atlas hook session-start` is run as Claude Code runs it, with the payload on standard input.
 *
 * Every test has its own HOME, XDG and user directories and its own hook port, and ends its host in cleanup. The file
 * ends by checking that no process it saw is left.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, test } from 'node:test';
import type { TestContext } from 'node:test';

import { readVersion, residentHostPaths } from '../src/bin/compose.ts';
import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { systemClock } from '../src/facts/index.ts';
import { claudeHookOutputSchema, toTellEvent } from '../src/hook-adapters/index.ts';
import { PROTOCOL_VERSION, createSocketHostClient } from '../src/host-client/index.ts';
import type { HostClient } from '../src/host-client/index.ts';
import { appendOutage, electHost, ensureTokens, readToken, sayHello } from '../src/host-transport/index.ts';
import type { HostPaths } from '../src/host-transport/index.ts';
import { composeGuide } from '../src/host/guide.ts';
import { loadUserConfig } from '../src/host/index.ts';
import { createTempGitRepo, makeTempDir } from '../src/test-kit/index.ts';
import { pinTestHookPort } from './test-helpers/hook-port.ts';
import { blockTestDownloads } from './test-helpers/no-downloads.ts';
import { stopResidentHost } from './test-helpers/resident-host.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'src', 'bin', 'gsd-atlas.ts');
const FIXTURES = path.join(ROOT, 'src', 'hook-adapters', '__fixtures__', 'claude-code');
const PROFILE_FIXTURE = path.join(ROOT, 'src', 'project-model', '__fixtures__', 'profile', 'core-like');
const SKIP = process.platform === 'win32' ? 'the host has no socket on Windows yet' : false;
/** Test-only ceiling on how long one hook command may run on a busy machine before the test kills it. */
const CEILING_MS = 60_000;

const FILES: Readonly<Record<string, string>> = Object.fromEntries(
  ['package.json', 'tsconfig.json', 'tsconfig.build.json', '.nvmrc'].map((name) => [name, fs.readFileSync(path.join(PROFILE_FIXTURE, name), 'utf8')]),
);

/** Every host this file saw. */
const seen = new Set<number>();

interface Ran {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

interface World {
  readonly repo: string;
  readonly env: Readonly<Record<string, string>>;
  readonly paths: HostPaths;
  /** Run `gsd-atlas hook <name>` with the fixture on standard input, moved into the test's repository. */
  hook(name: string, fixture: string): Promise<Ran>;
  /** Run `gsd-atlas <args>` in the test's repository. */
  cli(args: readonly string[]): Promise<Ran>;
  /** The pid of the host that serves now, if any. */
  host(): Promise<number | undefined>;
  /** A client of the host that is already serving. */
  client(origin: 'cli' | 'hook'): HostClient;
}

/** A fixture payload moved from its made-up directory into the test's repository. */
const payload = (repo: string, fixture: string): string => fs.readFileSync(path.join(FIXTURES, fixture), 'utf8').replaceAll('/work/demo', repo);

async function makeWorld(t: TestContext): Promise<World> {
  const tmp = makeTempDir();
  const repo = await createTempGitRepo({ runner: createRealRunner({ decide: allowAll }), world: { committed: FILES } });
  const env: Record<string, string> = {
    ...repo.envOverlay,
    XDG_CACHE_HOME: path.join(tmp.path, 'c'),
    XDG_CONFIG_HOME: path.join(tmp.path, 'g'),
    XDG_DATA_HOME: path.join(tmp.path, 'd'),
    XDG_STATE_HOME: path.join(tmp.path, 's'),
    XDG_RUNTIME_DIR: path.join(tmp.path, 'r'),
    GSD_ATLAS_USER_DIR: path.join(tmp.path, 'user'),
  };
  pinTestHookPort(env);
  blockTestDownloads(path.join(tmp.path, 'user'));
  const paths = residentHostPaths(env, env['HOME'] as string);

  t.after(async () => {
    const hello = await sayHello(paths);
    if (hello !== undefined) seen.add(hello.pid);
    await stopResidentHost(env);
    fs.rmSync(path.dirname(paths.socket), { recursive: true, force: true });
    tmp.cleanup();
    repo.cleanup();
  });

  const run = (args: readonly string[], input: string): Promise<Ran> =>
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

  return {
    repo: repo.dir,
    env,
    paths,
    hook: (name, fixture) => run(['hook', name], payload(repo.dir, fixture)),
    cli: (args) => run(args, ''),
    async host() {
      const hello = await sayHello(paths);
      if (hello !== undefined) seen.add(hello.pid);
      return hello?.pid;
    },
    client: (origin) =>
      createSocketHostClient({
        paths,
        origin,
        build: readVersion(),
        cwd: repo.dir,
        launch: () => Promise.reject(new Error('the host is already serving')),
      }),
  };
}

/** A person at the CLI confirms the profile of the test's repository. */
async function confirmProfile(world: World): Promise<void> {
  const send = (kind: string, args: object) => world.client('cli').handle({ protocol: PROTOCOL_VERSION, kind, args: { repo: world.repo, ...args } });
  const preview = await send('profile_preview', {});
  assert.equal(preview.ok, true, JSON.stringify(preview.diagnostics));
  const confirmed = await send('profile_confirm', { sha256: (preview.data as { sha256: string }).sha256, human_id: 'reviewer' });
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed.diagnostics));
}

/** The context of a SessionStart output: standard output is that one JSON object and nothing else. */
function contextOf(ran: Ran): string {
  assert.equal(ran.code, 0, ran.stderr);
  const body = claudeHookOutputSchema.parse(JSON.parse(ran.stdout));
  assert.equal(body.hookSpecificOutput.hookEventName, 'SessionStart', ran.stdout);
  return body.hookSpecificOutput.additionalContext ?? '';
}

test('session start launches the host and says advising only', { skip: SKIP }, async (t) => {
  const world = await makeWorld(t);
  assert.equal(await world.host(), undefined);

  const context = contextOf(await world.hook('session-start', 'session-start-startup.json'));
  for (const expected of ['Atlas only recommends', 'Breaks to correct: none recorded', 'Checklist items to complete: none recorded', 'atlas_how']) {
    assert.ok(context.includes(expected), `${expected} is in: ${context}`);
  }

  const pid = await world.host();
  assert.ok(pid !== undefined, 'the host keeps running after the hook command ended');
  assert.match(contextOf(await world.hook('session-start', 'session-start-startup.json')), /Atlas only recommends/);
  assert.equal(await world.host(), pid, 'the second run joined it');

  // What a command hook sends can not confirm a profile.
  const reply = await world.client('hook').handle({
    protocol: PROTOCOL_VERSION,
    kind: 'profile_confirm',
    args: { repo: world.repo, sha256: '0'.repeat(64), human_id: 'reviewer' },
  });
  assert.deepEqual(
    reply.diagnostics.map((entry) => entry.code),
    ['not_permitted'],
  );
  assert.equal(fs.existsSync(path.join(world.repo, 'okf')), false);
});

test('a session event sent again shows what changed, and a tool event replays its verdict', { skip: SKIP }, async (t) => {
  const world = await makeWorld(t);
  const start = async (): Promise<string> => contextOf(await world.hook('session-start', 'session-start-startup.json'));
  assert.match(await start(), /Atlas only recommends/);
  const edit = toTellEvent('PreToolUse', JSON.parse(payload(world.repo, 'pre-tool-use-edit.json')));
  const first = await world.client('hook').handle({ protocol: PROTOCOL_VERSION, kind: 'tell', args: edit });
  assert.equal(first.ok, true, JSON.stringify(first.diagnostics));

  await confirmProfile(world);

  // The same payload, so the same event id: what a session is told is decided again.
  const context = await start();
  assert.match(context, /Profile: confirmed/);
  assert.doesNotMatch(context, /Atlas only recommends/);
  const again = await world.client('hook').handle({ protocol: PROTOCOL_VERSION, kind: 'tell', args: edit });
  assert.deepEqual(again.data, first.data);
});

const UNBLOCKED = /checks no change and stops no edit/;
const SINCE = '2026-01-02T03:04:05.000Z';

/** Hold the host lease, so that no host can serve until the returned release is called. */
async function holdLease(t: TestContext, world: World): Promise<() => Promise<void>> {
  const election = await electHost(world.paths, { version: 'test' });
  assert.ok(election.role === 'host', 'no host holds the lease');
  let released: Promise<void> | undefined;
  const release = (): Promise<void> => (released ??= election.lease.release());
  // Registered after the world's own cleanup, so the world's drain still finds the lease free.
  t.after(release);
  return release;
}

/** A stand-in host on the real socket: it answers hello as this build does, and `answer` replies to a request. */
async function standIn(t: TestContext, world: World, answer: (response: http.ServerResponse) => void): Promise<() => Promise<void>> {
  ensureTokens(world.paths);
  fs.mkdirSync(path.dirname(world.paths.socket), { recursive: true, mode: 0o700 });
  fs.rmSync(world.paths.socket, { force: true });
  const server = http.createServer((request, response) => {
    request.resume();
    request.on('end', () => {
      if (request.url === '/v1/hello') response.end(JSON.stringify({ protocol: PROTOCOL_VERSION, build: readVersion(), pid: process.pid }));
      else answer(response);
    });
  });
  await new Promise<void>((resolve) => server.listen(world.paths.socket, resolve));
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> =>
    (closing ??= new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }));
  t.after(close);
  return close;
}

test('stopped host: edits are not blocked and the outage shows next session', { skip: SKIP }, async (t) => {
  const world = await makeWorld(t);
  const start = async (): Promise<string> => contextOf(await world.hook('session-start', 'session-start-startup.json'));
  await start();
  const compacting = await world.hook('pre-compact', 'pre-compact-auto.json');
  assert.equal(compacting.code, 0, compacting.stderr);
  assert.match(compacting.stdout, /^Atlas session context\n[^{]*Atlas only recommends/);
  await stopResidentHost(world.env);

  // An edit's `http` hook finds nobody on the port, which Claude Code lets pass.
  const port = loadUserConfig(world.env['GSD_ATLAS_USER_DIR'] as string, {}).config.host?.hookPort;
  await assert.rejects(
    fetch(`http://127.0.0.1:${String(port)}/hooks/claude-code/pre-tool-use`, {
      method: 'POST',
      headers: { authorization: `Bearer ${readToken(world.paths.hookToken) ?? ''}` },
      body: payload(world.repo, 'pre-tool-use-edit.json'),
    }),
  );

  const release = await holdLease(t, world);
  assert.match(await start(), UNBLOCKED);
  const unreachable = await world.hook('pre-compact', 'pre-compact-auto.json');
  assert.equal(unreachable.code, 0, unreachable.stderr);
  assert.match(unreachable.stdout, /^Atlas gave no answer before this compaction/);
  await release();

  // `status` shows what the hook commands logged, and takes none of it.
  const status = await world.cli(['status', '--json']);
  const { guide } = JSON.parse(status.stdout) as { guide: { outages: object } };
  assert.partialDeepStrictEqual(guide.outages, { count: 0, pending: { count: 2, last_reason: 'timeout' } }, status.stdout);
  await world.host();

  assert.match(await start(), /Atlas gave no answer 2 times \(last: timeout, \d{4}-/);
  assert.doesNotMatch(await start(), /Atlas gave no answer/);
});

test('a hung host and a garbled host fail open, and the command ends by itself', { skip: SKIP }, async (t) => {
  const world = await makeWorld(t);
  const start = async (): Promise<string> => contextOf(await world.hook('session-start', 'session-start-startup.json'));
  const release = await holdLease(t, world);

  const closeHung = await standIn(t, world, () => {});
  assert.match(await start(), UNBLOCKED);
  await closeHung();
  const closeGarbled = await standIn(t, world, (response) => response.end('not json'));
  assert.match(await start(), UNBLOCKED);
  await closeGarbled();
  await release();

  assert.match(await start(), /Atlas gave no answer 2 times \(last: bad_response, /);
});

test("a host's own outage line shows next session with its window", { skip: SKIP }, async (t) => {
  const world = await makeWorld(t);
  appendOutage(world.paths, { surface: 'host', reason: 'host_stopped', since: SINCE, at: SINCE });

  const context = contextOf(await world.hook('session-start', 'session-start-startup.json'));
  assert.match(context, /Atlas gave no answer 1 time \(last: host_stopped, /);
  assert.ok(context.includes(`It did not operate or check edits from ${SINCE} to `), context);

  // What the host keeps for `status`.
  const state = makeTempDir();
  const guide = composeGuide({
    stateDir: state.path,
    clock: systemClock,
    cwd: world.repo,
    query: () => assert.fail('a session event asks no code tool'),
    resolveRepo: async () =>
      ({ worktree: world.repo, identity: { rootCommit: null }, tree: { readText: async () => ({ kind: 'missing' }) } }) as never,
    freshness: async () => 'fresh',
    outageLog: world.paths,
  });
  t.after(async () => {
    await guide.close();
    state.cleanup();
  });
  // A new Guide on the same host directory knows the outage that host told above, and has told none itself.
  assert.deepEqual(guide.outageCounts(), { count: 0, last_reason: 'host_stopped', last_at: SINCE, since: SINCE, pending: { count: 0, last_reason: null, last_at: null, since: null } });
  appendOutage(world.paths, { surface: 'host', reason: 'host_stopped', since: SINCE, at: SINCE });
  const event = toTellEvent('SessionStart', JSON.parse(payload(world.repo, 'session-start-startup.json')));
  assert.equal((await guide.tell({ protocol: PROTOCOL_VERSION, kind: 'tell', args: event })).ok, true);
  assert.deepEqual(guide.outageCounts(), { count: 1, last_reason: 'host_stopped', last_at: SINCE, since: SINCE, pending: { count: 0, last_reason: null, last_at: null, since: null } });
});

after(() => {
  for (const pid of seen) {
    assert.throws(() => process.kill(pid, 0), `the host ${String(pid)} is gone`);
  }
});
