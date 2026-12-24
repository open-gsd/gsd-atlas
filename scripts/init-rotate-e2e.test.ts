/**
 * `gsd-atlas init` against the real bins and a real resident host (INTG-06): what it writes into Claude Code's settings
 * is used as Claude Code uses it (the command hook through a shell, the HTTP hook with its URL and header), a rotated
 * hook token reaches a host that is already running, and a changed hook port stops the host that listens on the old one.
 *
 * The test has its own HOME, XDG and user directories and its own hook port, and ends its host in cleanup.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { after, test } from 'node:test';
import type { TestContext } from 'node:test';

import { residentHostPaths } from '../src/bin/compose.ts';
import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { readToken, sayHello } from '../src/host-transport/index.ts';
import type { HostPaths } from '../src/host-transport/index.ts';
import { createTempGitRepo, makeTempDir } from '../src/test-kit/index.ts';
import { pollUntil } from './test-helpers/child-lines.ts';
import { pinTestHookPort } from './test-helpers/hook-port.ts';
import { stopResidentHost } from './test-helpers/resident-host.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'src', 'bin', 'gsd-atlas.ts');
const FIXTURES = path.join(ROOT, 'src', 'hook-adapters', '__fixtures__', 'claude-code');
const SKIP = process.platform === 'win32' ? 'the host has no socket on Windows yet' : false;
/** Test-only ceiling on how long one command may run, or a host take to stop, on a busy machine. */
const CEILING_MS = 60_000;

/** Every host this file saw. */
const seen = new Set<number>();

interface Ran {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

interface Hook {
  readonly url?: string;
  readonly command?: string;
  readonly headers?: Record<string, string>;
}

interface World {
  readonly repo: string;
  readonly paths: HostPaths;
  readonly settings: string;
  readonly config: string;
  init(...args: string[]): Promise<Ran>;
  /** Run the SessionStart command exactly as the settings give it to a shell. */
  sessionStart(): Promise<Ran>;
  /** What the settings hold for one event: Atlas's is the only entry here. */
  hook(event: 'PreToolUse' | 'SessionStart' | 'PreCompact'): Hook;
  /** The pid of the host that serves now, if any. */
  host(): Promise<number | undefined>;
  hostGone(): Promise<void>;
}

const payload = (repo: string, fixture: string): string => fs.readFileSync(path.join(FIXTURES, fixture), 'utf8').replaceAll('/work/demo', repo);

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

async function makeWorld(t: TestContext): Promise<World> {
  const tmp = makeTempDir();
  const repo = await createTempGitRepo({ runner: createRealRunner({ decide: allowAll }), world: { committed: { 'a.ts': 'export const a = 1;\n' } } });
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
  const home = env['HOME'] as string;
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  const paths = residentHostPaths(env, home);
  const settings = path.join(home, '.claude', 'settings.json');

  t.after(async () => {
    const hello = await sayHello(paths);
    if (hello !== undefined) seen.add(hello.pid);
    await stopResidentHost(env);
    fs.rmSync(path.dirname(paths.socket), { recursive: true, force: true });
    tmp.cleanup();
    repo.cleanup();
  });

  const run = (executable: string, args: readonly string[], input: string): Promise<Ran> =>
    new Promise((resolve, reject) => {
      const child = spawn(executable, args, { cwd: repo.dir, env: { ...process.env, ...env }, timeout: CEILING_MS });
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') }));
      child.stdin.end(input);
    });

  const hook = (event: 'PreToolUse' | 'SessionStart' | 'PreCompact'): Hook => {
    const body = JSON.parse(fs.readFileSync(settings, 'utf8')) as { hooks: Record<string, Array<{ hooks: Hook[] }>> };
    return body.hooks[event]?.[0]?.hooks[0] ?? {};
  };

  const host = async (): Promise<number | undefined> => {
    const hello = await sayHello(paths);
    if (hello !== undefined) seen.add(hello.pid);
    return hello?.pid;
  };

  return {
    repo: repo.dir,
    paths,
    settings,
    config: path.join(env['GSD_ATLAS_USER_DIR'] as string, 'config.json'),
    init: (...args) => run(process.execPath, [CLI, 'init', '--agent', 'claude', ...args], ''),
    sessionStart: () => run('/bin/sh', ['-c', hook('SessionStart').command ?? 'false'], payload(repo.dir, 'session-start-startup.json')),
    hook,
    host,
    hostGone: () => pollUntil(CEILING_MS, 'the host to stop', async () => (await host()) === undefined),
  };
}

/** Send the PreToolUse fixture where the settings send it, with `token` or the token the settings hold. Returns the status. */
async function preToolUse(world: World, url: string, token?: string): Promise<number> {
  const reply = await fetch(url, {
    method: 'POST',
    headers: { authorization: token === undefined ? (world.hook('PreToolUse').headers?.['Authorization'] ?? '') : `Bearer ${token}`, 'content-type': 'application/json', connection: 'close' },
    body: payload(world.repo, 'pre-tool-use-edit.json'),
  });
  await reply.text();
  return reply.status;
}

const savedPort = (world: World): unknown => (JSON.parse(fs.readFileSync(world.config, 'utf8')) as { host?: { hookPort?: unknown } }).host?.hookPort;

test('rotation reaches a running host', { skip: SKIP }, async (t) => {
  const world = await makeWorld(t);

  const installed = await world.init();
  assert.equal(installed.code, 0, installed.stderr);
  assert.equal(await world.host(), undefined, 'init starts no host');

  const started = await world.sessionStart();
  assert.equal(started.code, 0, started.stderr);
  assert.match(started.stdout, /advising only/);
  const pid = await world.host();
  assert.ok(pid !== undefined, 'the command hook started the host');

  const url = world.hook('PreToolUse').url ?? '';
  assert.equal(new URL(url).port, String(savedPort(world)));
  const old = readToken(world.paths.hookToken) as string;
  assert.equal(await preToolUse(world, url), 200);

  const rotated = await world.init('--rotate-hook-token');
  assert.equal(rotated.code, 0, rotated.stderr);
  const next = readToken(world.paths.hookToken) as string;
  assert.notEqual(next, old);
  assert.equal(world.hook('PreToolUse').headers?.['Authorization'], `Bearer ${next}`);
  assert.equal(await preToolUse(world, url, old), 401, 'the old token is refused');
  assert.equal(await preToolUse(world, url), 200, 'the new token is accepted');
  assert.equal(await world.host(), pid, 'by the host that was already running');
  assert.ok(!`${rotated.stdout}${rotated.stderr}`.includes(next));

  // A second run changes nothing and leaves the host alone.
  const again = await world.init();
  assert.equal(again.code, 0, again.stderr);
  assert.equal(await world.host(), pid);

  // A new port: the host that listens on the old one is drained, and the next one listens where the settings say.
  const port = await freePort();
  const moved = await world.init('--hook-port', String(port));
  assert.equal(moved.code, 0, moved.stderr);
  await world.hostGone();
  const movedUrl = world.hook('PreToolUse').url ?? '';
  assert.equal(new URL(movedUrl).port, String(port));
  assert.equal(savedPort(world), port);
  assert.equal((await world.sessionStart()).code, 0);
  const second = await world.host();
  assert.ok(second !== undefined && second !== pid);
  assert.equal(await preToolUse(world, movedUrl), 200);
  await assert.rejects(preToolUse(world, url), 'nothing listens on the old port');

  // Removing takes the port away from the running host too.
  const removed = await world.init('--remove');
  assert.equal(removed.code, 0, removed.stderr);
  await world.hostGone();
  assert.equal(savedPort(world), undefined);
  assert.deepEqual(JSON.parse(fs.readFileSync(world.settings, 'utf8')), {});
});

// A host stops answering before its process has ended, so each one gets the ceiling to end. The hook has no time limit of
// its own: the runner gives a hook none unless a `timeout` option or `--test-timeout` sets one.
after(async () => {
  for (const pid of seen) {
    const ended = (): boolean => {
      try {
        process.kill(pid, 0);
        return false;
      } catch {
        return true;
      }
    };
    // At the ceiling the assertion below says what is wrong.
    await pollUntil(CEILING_MS, `the host ${String(pid)} to end`, ended).catch(() => undefined);
    assert.throws(() => process.kill(pid, 0), `the host ${String(pid)} is gone`);
  }
});
