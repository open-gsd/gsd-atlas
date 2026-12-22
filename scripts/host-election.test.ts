/**
 * One resident host per user across real processes (FOUND-02): simultaneous starts, a later start that joins, a host
 * killed with SIGKILL, and a drained one. Every test has its own HOME, XDG, runtime and temp directories, and every
 * process it starts has ended when it is over.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hostPaths, readToken, sayHello } from '../src/host-transport/index.ts';
import type { HostPaths } from '../src/host-transport/index.ts';
import { makeTempDir } from '../src/test-kit/index.ts';
import { lineReader, within } from './test-helpers/child-lines.ts';
import type { LineReader } from './test-helpers/child-lines.ts';
import { socketRequest } from './test-helpers/socket-request.ts';

const HELPER = fileURLToPath(new URL('./test-helpers/host-elector.ts', import.meta.url));
/** Test-only ceiling on how long a child may take to start or react on a busy machine. */
const CEILING_MS = 60_000;

interface Elector {
  readonly child: ChildProcessWithoutNullStreams;
  readonly lines: LineReader;
  readonly exited: Promise<number | null>;
  /** The next line the child prints; fails with the child's stderr when it ends first. */
  line(): Promise<string>;
}

interface World {
  readonly paths: HostPaths;
  start(...args: string[]): Elector;
}

const started: ChildProcessWithoutNullStreams[] = [];
const running = (child: ChildProcessWithoutNullStreams): boolean => child.exitCode === null && child.signalCode === null;

async function withWorld(run: (world: World) => Promise<void>, cacheName = 'c'): Promise<void> {
  const tmp = makeTempDir();
  const env = {
    PATH: process.env['PATH'] ?? '',
    HOME: path.join(tmp.path, 'h'),
    XDG_CACHE_HOME: path.join(tmp.path, cacheName),
    XDG_CONFIG_HOME: path.join(tmp.path, 'g'),
    XDG_DATA_HOME: path.join(tmp.path, 'd'),
    XDG_STATE_HOME: path.join(tmp.path, 's'),
    XDG_RUNTIME_DIR: path.join(tmp.path, 'r'),
    TMPDIR: tmp.path,
  };
  const paths = hostPaths({ cacheRoot: env.XDG_CACHE_HOME, majorVersion: 1, platform: process.platform, tmpDir: env.TMPDIR });
  const mine: Elector[] = [];

  const start = (...args: string[]): Elector => {
    const child = spawn(process.execPath, [HELPER, ...args], { env, stdio: 'pipe' });
    started.push(child);
    let errors = '';
    child.stderr.on('data', (chunk: Buffer) => {
      errors += chunk.toString('utf8');
    });
    const exited = new Promise<number | null>((resolve) => child.once('close', (code) => resolve(code)));
    const lines = lineReader(child.stdout);
    const elector: Elector = {
      child,
      lines,
      exited,
      line: async () => {
        const line = await within(CEILING_MS, 'a line from an elector', lines.next());
        if (line === undefined) throw new Error(`the elector ended without a line: ${errors}`);
        return line;
      },
    };
    mine.push(elector);
    return elector;
  };

  try {
    await run({ paths, start });
  } finally {
    for (const { child } of mine) if (running(child)) child.kill('SIGKILL');
    await within(CEILING_MS, 'the electors to end', Promise.all(mine.map((elector) => elector.exited)));
    tmp.cleanup();
  }
}

/** Start two electors, release them at the same moment, and return the host and the other one's line. */
async function race(world: World): Promise<{ host: Elector; other: string }> {
  const electors = [world.start('race'), world.start('race')] as const;
  for (const elector of electors) assert.equal(await elector.line(), 'ready');
  for (const elector of electors) elector.child.stdin.write('go\n');
  const lines = await Promise.all(electors.map((elector) => elector.line()));
  const hosts = electors.filter((_, index) => lines[index] === 'host');
  assert.equal(hosts.length, 1, `exactly one host, got ${lines.join(' and ')}`);
  return { host: hosts[0] as Elector, other: lines.find((line) => line !== 'host') ?? '' };
}

describe('host election across processes', { skip: process.platform === 'win32' }, () => {
  after(() => {
    assert.deepStrictEqual(started.filter(running).map((child) => child.pid), [], 'no elector is left running');
  });

  it('two simultaneous starts elect one host', async () => {
    await withWorld(async (world) => {
      const { host, other } = await race(world);

      assert.equal(other, `client ${String(host.child.pid)}`);
      assert.equal((await sayHello(world.paths))?.pid, host.child.pid);
      const third = world.start();
      assert.equal(await third.line(), `client ${String(host.child.pid)}`, 'a later start joins the running host');
      assert.equal(await within(CEILING_MS, 'the client to end', third.exited), 0);
      assert.equal((await sayHello(world.paths))?.pid, host.child.pid);
    });
  });

  it('a SIGKILLed host is replaced', async () => {
    await withWorld(async (world) => {
      const first = world.start();
      assert.equal(await first.line(), 'host');
      const token = readToken(world.paths.clientToken);
      first.child.kill('SIGKILL');
      await within(CEILING_MS, 'the host to die', first.exited);
      assert.ok(fs.lstatSync(world.paths.socket).isSocket(), 'the dead host left its socket file');
      assert.equal(await sayHello(world.paths), undefined);

      const second = world.start();

      assert.equal(await second.line(), 'host');
      assert.equal((await sayHello(world.paths))?.pid, second.child.pid);
      assert.ok(token !== undefined && readToken(world.paths.clientToken) === token, 'a restart keeps the token');
    });
  });

  it('a drained host exits and the next start is the host', async () => {
    await withWorld(async (world) => {
      const first = world.start();
      assert.equal(await first.line(), 'host');

      const reply = await socketRequest(world.paths.socket, { method: 'POST', path: '/v1/drain', token: readToken(world.paths.clientToken) });

      assert.equal(reply.status, 200);
      assert.equal(await within(CEILING_MS, 'the drained host to end', first.exited), 0);
      const second = world.start();
      assert.equal(await second.line(), 'host');
    });
  });

  it('a long cache path still elects one host, on a socket under the temp directory', async () => {
    await withWorld(async (world) => {
      assert.notEqual(path.dirname(world.paths.socket), world.paths.dir);

      const { host, other } = await race(world);

      assert.equal(other, `client ${String(host.child.pid)}`);
      assert.ok(fs.lstatSync(world.paths.socket).isSocket());
      assert.equal(fs.statSync(path.dirname(world.paths.socket)).mode & 0o777, 0o700);
    }, 'c'.repeat(120));
  });
});
