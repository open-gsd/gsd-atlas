/**
 * The hook port of a test's own host: the test files run side by side in processes of their own, and a call that reaches
 * the host of another test is refused there with 401, because its token is another one.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { HOOK_PORT_RANGE, HOOK_PORT_TRIES, pickHookPort } from '../src/cli/init-port.ts';
import { residentHostPaths } from '../src/bin/compose.ts';
import { serveResidentHost } from '../src/bin/gsd-atlas-host.ts';
import type { ResidentHost } from '../src/bin/gsd-atlas-host.ts';
import { watchHostLifetime } from '../src/bin/host-lifetime.ts';
import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { PROTOCOL_VERSION } from '../src/facts/index.ts';
import { readToken } from '../src/host-transport/index.ts';
import type { GuideStatus } from '../src/query/index.ts';
import { FakeClock, makeTempDir } from '../src/test-kit/index.ts';
import { claimHookPort, pinTestHookPort } from './test-helpers/hook-port.ts';
import { socketRequest } from './test-helpers/socket-request.ts';

/** Enough that two processes drawing at random from twenty thousand ports without a look at each other share some. */
const HOSTS = 300;

/** Pins the port of `HOSTS` user directories below `dir`, and gives the ports back. */
const PIN = `
  const [helper, dir] = process.argv.slice(1);
  const { pinTestHookPort } = await import(helper);
  for (let at = 0; at < ${String(HOSTS)}; at += 1) pinTestHookPort({ GSD_ATLAS_USER_DIR: dir + '/' + at });
`;

const portsIn = (dir: string): number[] =>
  Array.from({ length: HOSTS }, (_, at) => {
    const config = JSON.parse(fs.readFileSync(path.join(dir, String(at), 'config.json'), 'utf8')) as { host: { hookPort: number } };
    return config.host.hookPort;
  });

test('no two hosts of tests that run at once get the same hook port, nor one the system hands out', async (t) => {
  const mine = makeTempDir();
  const theirs = makeTempDir();
  t.after(() => {
    mine.cleanup();
    theirs.cleanup();
  });
  for (let at = 0; at < HOSTS; at += 1) pinTestHookPort({ GSD_ATLAS_USER_DIR: path.join(mine.path, String(at)) });
  // This process holds its ports while the other one draws.
  const helper = new URL('./test-helpers/hook-port.ts', import.meta.url).href;
  const other = await createRealRunner({ decide: allowAll }).run({
    executable: process.execPath,
    args: ['--input-type=module', '-e', PIN, helper, theirs.path],
    cwd: mine.path,
  });
  assert.equal(other.exitCode, 0, Buffer.from(other.stderr).toString('utf8'));

  const ports = [...portsIn(mine.path), ...portsIn(theirs.path)];
  assert.equal(new Set(ports).size, 2 * HOSTS);
  assert.deepEqual(ports.filter((port) => port < HOOK_PORT_RANGE.from || port >= HOOK_PORT_RANGE.below), []);
});

/** A repeatable source of numbers from `from` up to, not including, `below` (mulberry32). */
function seeded(seed: number): (from: number, below: number) => number {
  let state = seed;
  return (from, below) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return from + Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296) * (below - from));
  };
}

/** `isFree` over a set of free ports, with every port it was asked about. */
function asked(free: readonly number[]): { readonly ports: number[]; readonly isFree: (port: number) => Promise<boolean> } {
  const ports: number[] = [];
  return { ports, isFree: async (port) => (ports.push(port), free.includes(port)) };
}

const portsOf = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, at) => from + at);

test('a range of one port gives that port', async () => {
  const range = { from: 40000, to: 40000 };
  assert.equal(await pickHookPort({ range, isFree: async () => true }), 40000);
  const taken = asked([]);
  assert.equal(await pickHookPort({ range, isFree: taken.isFree }), undefined);
  assert.deepEqual(taken.ports, [40000]);
});

test('both ends of a range are drawn, and nothing beyond them', async () => {
  const seen = new Set<number>();
  for (let seed = 0; seed < 200; seed += 1) {
    seen.add((await pickHookPort({ range: { from: 40000, to: 40002 }, draw: seeded(seed), isFree: async () => true })) as number);
  }
  assert.deepEqual([...seen].sort(), [40000, 40001, 40002]);
});

test('the one free port of a small range is found every time', async () => {
  const range = { from: 40000, to: 40010 };
  for (let seed = 0; seed < 200; seed += 1) {
    const free = 40000 + (seed % 11);
    assert.equal(await pickHookPort({ range, draw: seeded(seed), isFree: asked([free]).isFree }), free, `seed ${String(seed)}`);
  }
});

test('the only free port of a large range is found', async () => {
  const range = { from: 40000, to: 41999 };
  for (const free of [40000, 41234, 41999]) {
    const one = asked([free]);
    assert.equal(await pickHookPort({ range, draw: seeded(free), isFree: one.isFree }), free);
    assert.equal(new Set(one.ports).size, one.ports.length, 'no port is asked twice');
  }
  const none = asked([]);
  assert.equal(await pickHookPort({ range, draw: seeded(7), isFree: none.isFree }), undefined);
  assert.deepEqual([...none.ports].sort(), portsOf(40000, 41999));
  assert.notDeepEqual(none.ports, portsOf(40000, 41999), 'the order is random');
  // With the real source of numbers as well.
  assert.equal(await pickHookPort({ range, isFree: asked([41999]).isFree }), 41999);
});

test('without a range no more than the usual number of ports is tried', async () => {
  const none = asked([]);
  assert.equal(await pickHookPort({ draw: seeded(1), isFree: none.isFree }), undefined);
  assert.equal(none.ports.length, HOOK_PORT_TRIES);
  assert.deepEqual(none.ports.filter((port) => port < HOOK_PORT_RANGE.from || port >= HOOK_PORT_RANGE.below), []);
});

/** One user with a repository, whose resident hosts are started here, one after another. */
async function resident(t: TestContext) {
  const tmp = makeTempDir();
  const repo = path.join(tmp.path, 'repo');
  fs.mkdirSync(repo);
  const git = await createRealRunner({ decide: allowAll }).run({ executable: 'git', args: ['init', '-q'], cwd: repo });
  assert.equal(git.exitCode, 0);
  const env = {
    ...process.env,
    XDG_CACHE_HOME: path.join(tmp.path, 'c'),
    XDG_CONFIG_HOME: path.join(tmp.path, 'g'),
    XDG_DATA_HOME: path.join(tmp.path, 'd'),
    XDG_STATE_HOME: path.join(tmp.path, 's'),
    XDG_RUNTIME_DIR: path.join(tmp.path, 'r'),
    GSD_ATLAS_USER_DIR: path.join(tmp.path, 'user'),
    GSD_ATLAS_STATE_DIR: undefined,
    GSD_ATLAS_STORE_DIR: undefined,
  };
  fs.mkdirSync(env.GSD_ATLAS_USER_DIR);
  const paths = residentHostPaths(env, tmp.path);
  let running: Extract<ResidentHost, { role: 'serving' }> | undefined;
  const stop = async (): Promise<void> => {
    await running?.stop();
    running = undefined;
  };
  t.after(async () => {
    await stop();
    tmp.cleanup();
  });
  return {
    settings: (host: object): void => fs.writeFileSync(path.join(env.GSD_ATLAS_USER_DIR, 'config.json'), JSON.stringify({ host })),
    /** A new host, which reads the settings as they are now. */
    async start(): Promise<void> {
      await stop();
      const started = await serveResidentHost({
        env,
        home: tmp.path,
        cwd: tmp.path,
        stderr: { write: () => true },
        onStopped: () => {},
        // Its clock never moves, so a changed setting does not end it between two steps of a test.
        watchLifetime: (options) => watchHostLifetime({ ...options, clock: new FakeClock() }),
      });
      assert.equal(started.role, 'serving');
      if (started.role === 'serving') running = started;
    },
    async status(): Promise<GuideStatus> {
      const reply = await socketRequest(paths.socket, {
        method: 'POST',
        path: '/v1/handle',
        token: readToken(paths.clientToken),
        headers: { 'content-type': 'application/json', 'x-atlas-origin': 'cli' },
        body: JSON.stringify({ protocol: PROTOCOL_VERSION, kind: 'atlas_status', args: { repo } }),
      });
      // The repository has no index, so the host's part is beside the refusal.
      const { guide } = reply.body as { guide?: GuideStatus };
      assert.ok(guide !== undefined, JSON.stringify(reply.body));
      return guide;
    },
  };
}

test('status says to run init while the port of the host is outside the range', { skip: process.platform === 'win32' }, async (t) => {
  const user = await resident(t);
  const port = claimHookPort();
  user.settings({ hookPort: port });
  await user.start();
  assert.equal((await user.status()).hook_port_hint, undefined, 'no range, no hint');

  // A range set while the host runs is said at once. The host keeps its port and goes on listening.
  user.settings({ hookPort: port, hookPortRange: { from: 40000, to: 40010 } });
  const outside = await user.status();
  assert.match(outside.hook_port_hint ?? '', /^hook_port_outside_range: .*Run gsd-atlas init/);
  assert.equal(outside.hook_port, 'listening');

  // What `init` does: a port inside the range is saved, and a new host takes it.
  const next = claimHookPort();
  user.settings({ hookPort: next, hookPortRange: { from: next, to: next } });
  await user.start();
  const after = await user.status();
  assert.equal(after.hook_port_hint, undefined);
  assert.equal(after.hook_port, 'listening');
});

test('a host with no saved port opens none outside the range', { skip: process.platform === 'win32' }, async (t) => {
  const user = await resident(t);
  user.settings({ hookPortRange: { from: 40000, to: 40010 } });
  await user.start();
  const guide = await user.status();
  assert.equal(guide.hook_port, 'off');
  assert.match(guide.hook_port_hint ?? '', /Run gsd-atlas init/);
});
