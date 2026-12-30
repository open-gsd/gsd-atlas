/**
 * SIGHUP against the real resident host (GUIDE-12, plan 04-20): a host that answered a session and then loses its
 * terminal gets SIGHUP. It must record `signal` as its exit, and the next SessionStart must say Atlas was unreachable
 * with `host_stopped`. Same setup pattern as scripts/host-outage-e2e.test.ts: a temporary HOME, XDG and user
 * directories, a free hook port, and a signal only to the host this file launched and read back.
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
import { claudeHookOutputSchema } from '../src/hook-adapters/index.ts';
import { readHostRecord, sayHello } from '../src/host-transport/index.ts';
import type { HostPaths } from '../src/host-transport/index.ts';
import { createTempGitRepo, makeTempDir } from '../src/test-kit/index.ts';
import { pollUntil } from './test-helpers/child-lines.ts';
import { stopResidentHost } from './test-helpers/resident-host.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'src', 'bin', 'gsd-atlas.ts');
const FIXTURES = path.join(ROOT, 'src', 'hook-adapters', '__fixtures__', 'claude-code');
const SKIP = process.platform === 'win32' ? 'the host has no SIGHUP and no socket on Windows yet' : false;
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

interface World {
  readonly paths: HostPaths;
  run(args: readonly string[], input?: string): Promise<Ran>;
  sessionStart(): Promise<string>;
  build(): Promise<void>;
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
  const payload = (fixture: string): string => fs.readFileSync(path.join(FIXTURES, fixture), 'utf8').replaceAll('/work/demo', repo.dir);

  return {
    paths,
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
  };
}

after(() => {
  assert.deepEqual([...seen].filter(alive), [], 'no host this file saw is left');
});

test('a host that answered a session and gets SIGHUP records signal, and the next session is told host_stopped', { skip: SKIP }, async (t) => {
  const world = await makeWorld(t);
  await world.sessionStart();
  await world.build();

  const pid = await world.host();
  assert.ok(pid !== undefined, 'the host this test launched is serving');
  process.kill(pid, 'SIGHUP');
  await pollUntil(CEILING_MS, `the host ${String(pid)} to exit after SIGHUP`, () => !alive(pid));

  const stopped = readHostRecord(world.paths)?.exit;
  assert.equal(stopped?.reason, 'signal', JSON.stringify(stopped));
  assert.ok((stopped?.tells_served ?? 0) >= 1, JSON.stringify(stopped));

  const context = await world.sessionStart();
  assert.match(context, /Atlas gave no answer/);
  assert.match(context, /host_stopped/);
  assert.ok(context.includes(`did not operate or check edits from ${stopped?.at ?? ''} to `), context);
});
