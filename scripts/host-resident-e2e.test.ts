/**
 * The resident host behind `gsd-atlas-mcp` (FOUND-04, FOUND-02): the shim launches it detached, it outlives the shim,
 * a second shim joins it, and it answers about the shim's repository, not about its own working directory.
 *
 * Every test has its own HOME, XDG, runtime and user directories. Every host it sees is drained in cleanup, on
 * failure too, and the file ends by checking that no process it saw is left.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import type { TestContext } from 'node:test';

import { composeHost, readVersion } from '../src/bin/compose.ts';
import { allowAll, commandHash, createRealRunner } from '../src/command-runner/index.ts';
import { PROTOCOL_VERSION } from '../src/host-client/index.ts';
import { addAllowEntry } from '../src/host/index.ts';
import { hostPaths, readToken, sayHello } from '../src/host-transport/index.ts';
import type { Hello, HostPaths } from '../src/host-transport/index.ts';
import { createTempGitRepo, makeTempDir } from '../src/test-kit/index.ts';
import type { TempGitRepo } from '../src/test-kit/index.ts';
import { pollUntil } from './test-helpers/child-lines.ts';
import { startMcp } from './test-helpers/mcp-client.ts';
import type { McpClient } from './test-helpers/mcp-client.ts';
import { stderrOf } from './test-helpers/mcp-process.ts';
import type { Envelope } from './test-helpers/mcp-process.ts';
import { socketRequest } from './test-helpers/socket-request.ts';

const BIN = path.resolve(import.meta.dirname, '..', 'src', 'bin', 'gsd-atlas-mcp.ts');
const CLI = path.resolve(import.meta.dirname, '..', 'src', 'bin', 'gsd-atlas.ts');
const TOY = path.resolve(import.meta.dirname, '..', 'test', 'fixtures', 'modules', 'toy');
const runner = createRealRunner({ decide: allowAll });

/** Test-only ceiling on how long a process may take to end on a busy machine. */
const CEILING_MS = 60_000;

/** Records the pid of the shim process, then becomes the real bin. */
const LAUNCHER = [
  "import fs from 'node:fs';",
  "import { pathToFileURL } from 'node:url';",
  'fs.writeFileSync(process.env.ATLAS_TEST_PID_FILE, String(process.pid));',
  'await import(pathToFileURL(process.env.ATLAS_TEST_BIN).href);',
  '',
].join('\n');

const FILES: Readonly<Record<string, string>> = {
  'a.ts': 'export function load(): number {\n  return 1;\n}\n',
  'b.ts': "import { load } from './a';\nexport function run(): number {\n  return load();\n}\n",
};

/** Every process this file saw: hosts and shims. */
const seen = new Set<number>();

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

interface Shim {
  readonly client: McpClient;
  pid(): number;
}

interface World {
  readonly repo: TempGitRepo;
  readonly paths: HostPaths;
  /** A directory that is not a repository. */
  readonly outside: string;
  start(cwd?: string): Shim;
  /** Who serves the socket now, if anybody. */
  host(): Promise<Hello | undefined>;
  /** Run `gsd-atlas` to completion in the repository, as the person who ran the agent would. */
  cli(args: readonly string[]): Promise<{ readonly code: number | null; readonly envelope: Envelope }>;
  /** The atlas user directory of this world. */
  readonly userDir: string;
}

/** Ask the serving host to drain, and wait until its process is gone. */
async function stopHost(paths: HostPaths): Promise<void> {
  const hello = await sayHello(paths);
  if (hello === undefined) return;
  seen.add(hello.pid);
  await socketRequest(paths.socket, { method: 'POST', path: '/v1/drain', token: readToken(paths.clientToken) });
  await pollUntil(CEILING_MS, `the host ${String(hello.pid)} to exit`, () => !alive(hello.pid));
}

interface WorldOptions {
  readonly files?: Readonly<Record<string, string>>;
  /** Prepare the repository before its index is built. */
  readonly prepare?: (repoDir: string) => void;
}

/** A temporary repository with an index built in this process, which then let go of it. */
async function makeWorld(t: TestContext, options: WorldOptions = {}): Promise<World> {
  const tmp = makeTempDir();
  const repo = await createTempGitRepo({ runner, world: { committed: options.files ?? FILES } });
  options.prepare?.(repo.dir);
  const env: Record<string, string> = {
    ...repo.envOverlay,
    XDG_CACHE_HOME: path.join(tmp.path, 'c'),
    XDG_CONFIG_HOME: path.join(tmp.path, 'g'),
    XDG_DATA_HOME: path.join(tmp.path, 'd'),
    XDG_STATE_HOME: path.join(tmp.path, 's'),
    XDG_RUNTIME_DIR: path.join(tmp.path, 'r'),
    GSD_ATLAS_USER_DIR: path.join(tmp.path, 'user'),
  };
  const outside = path.join(tmp.path, 'outside');
  fs.mkdirSync(outside);
  const launcher = path.join(tmp.path, 'launch.mjs');
  fs.writeFileSync(launcher, LAUNCHER);
  const paths = hostPaths({
    cacheRoot: env['XDG_CACHE_HOME'] as string,
    majorVersion: Number(readVersion().split('.')[0]),
    platform: process.platform,
    tmpDir: '/tmp',
  });

  const started: McpClient[] = [];
  t.after(async () => {
    for (const each of started) {
      each.kill();
      await each.exit();
    }
    await stopHost(paths);
    fs.rmSync(path.dirname(paths.socket), { recursive: true, force: true });
    tmp.cleanup();
    repo.cleanup();
  });

  const composed = composeHost({ cwd: repo.dir, env: { ...process.env, ...env }, home: env['HOME'] as string, stderr: { write: () => true } });
  try {
    const built = await composed.client.handle({ protocol: PROTOCOL_VERSION, kind: 'build', args: { repo: repo.dir } });
    assert.equal(built.ok, true, `the fixture build failed: ${JSON.stringify(built.diagnostics)}`);
  } finally {
    await composed.dispose();
  }

  let shims = 0;
  return {
    repo,
    paths,
    outside,
    start(cwd = outside) {
      const pidFile = path.join(tmp.path, `shim-${String((shims += 1))}.pid`);
      const client = startMcp({ bin: launcher, cwd, env: { ...env, ATLAS_TEST_BIN: BIN, ATLAS_TEST_PID_FILE: pidFile } });
      started.push(client);
      return {
        client,
        pid: () => {
          const pid = Number(fs.readFileSync(pidFile, 'utf8'));
          seen.add(pid);
          return pid;
        },
      };
    },
    async host() {
      const hello = await sayHello(paths);
      if (hello !== undefined) seen.add(hello.pid);
      return hello;
    },
    async cli(args) {
      const person = createRealRunner({ decide: allowAll, env: { ...process.env, ...env } });
      const done = await person.run({ executable: process.execPath, args: [CLI, ...args], cwd: repo.dir, timeoutMs: CEILING_MS });
      const text = Buffer.from(done.stdout).toString('utf8');
      assert.ok(text.startsWith('{'), `gsd-atlas ${args.join(' ')} printed no envelope: ${Buffer.from(done.stderr).toString('utf8')}`);
      return { code: done.exitCode, envelope: JSON.parse(text) as Envelope };
    },
    userDir: env['GSD_ATLAS_USER_DIR'] as string,
  };
}

const resultPaths = (envelope: Envelope): string[] => (envelope.data as { results: Array<{ path: string }> }).results.map((row) => row.path);

describe('the resident host behind gsd-atlas-mcp', { skip: process.platform === 'win32' }, () => {
  after(async () => {
    await pollUntil(CEILING_MS, 'every process this file saw to end', () => ![...seen].some(alive));
  });

  it('shim launches a detached host and the host outlives the shim', async (t) => {
    const world = await makeWorld(t);
    const first = world.start();
    await first.client.handshake();
    await first.client.listTools();
    assert.equal(await world.host(), undefined, 'initialize and tools/list start no host');

    const call = await first.client.callTool('atlas_status', { repo: world.repo.dir });
    assert.equal(call.envelope.ok, true, JSON.stringify(call.envelope.diagnostics));
    const host = await world.host();
    assert.ok(host !== undefined, 'a host serves the socket after the first call');
    assert.notEqual(host.pid, first.pid(), 'the host is not the shim');

    const exit = await first.client.shutdown();
    assert.equal(exit.exitCode, 0, stderrOf(exit));
    assert.ok(alive(host.pid), 'the host outlives the shim');

    const second = world.start();
    await second.client.handshake();
    const again = await second.client.callTool('atlas_status', { repo: world.repo.dir });
    assert.equal(again.envelope.ok, true, JSON.stringify(again.envelope.diagnostics));
    assert.equal((await world.host())?.pid, host.pid, 'a second shim joins the running host');
    await second.client.shutdown();
  });

  it('after an agent session ends, gsd-atlas build and maintain run through the host that stayed up', async (t) => {
    const script = [process.execPath, 'tools/index.mjs'] as const;
    const world = await makeWorld(t, {
      prepare: (repoDir) => {
        const moduleDir = path.join(repoDir, '.gsd-atlas', 'languages', 'idx');
        fs.cpSync(TOY, moduleDir, { recursive: true, filter: (from) => !path.basename(from).startsWith('fixtures') });
        const manifest = JSON.parse(fs.readFileSync(path.join(moduleDir, 'atlas-lang.json'), 'utf8')) as Record<string, unknown>;
        fs.writeFileSync(
          path.join(moduleDir, 'atlas-lang.json'),
          JSON.stringify({ ...manifest, name: 'idx', extensions: ['.idx'], tiers: ['grammar', 'precise'], precise: { command: script } }),
        );
        fs.mkdirSync(path.join(repoDir, 'tools'));
        fs.writeFileSync(path.join(repoDir, 'tools', 'index.mjs'), 'process.exit(0);\n');
      },
    });
    const shim = world.start(world.repo.dir);
    await shim.client.handshake();
    const call = await shim.client.callTool('atlas_status', { repo: world.repo.dir });
    assert.equal(call.envelope.ok, true, JSON.stringify(call.envelope.diagnostics));
    await shim.client.shutdown();
    const host = await world.host();
    assert.ok(host !== undefined, 'the host stays up after the agent session');

    const succeed = async (args: readonly string[]): Promise<Envelope> => {
      const done = await world.cli(args);
      assert.equal(done.code, 0, `${args.join(' ')}: ${JSON.stringify(done.envelope.diagnostics)}`);
      return done.envelope;
    };
    await succeed(['build']);
    await succeed(['maintain']);
    const ran = async (): Promise<boolean | undefined> =>
      ((await succeed(['maintain', 'resolve'])).data as { tasks: { resolve: { precise?: { command?: { ran: boolean } } } } }).tasks.resolve.precise?.command?.ran;
    assert.equal(await ran(), false, 'nothing is approved yet');
    const sha256 = commandHash({ executable: script[0], args: [script[1]], cwd: '.' }, world.repo.dir);
    assert.ok(sha256 !== null);
    assert.equal((await world.host())?.pid, host.pid, 'one host served all of it');
    // The approval changes the user's settings, so the host that answers next may be a new one.
    assert.equal(addAllowEntry(world.userDir, { repo: world.repo.dir, executable: script[0], sha256 }).ok, true);
    assert.equal(await ran(), true, 'the approval is in force');
  });

  it("a request that names no repository is answered about the shim's working directory", async (t) => {
    const world = await makeWorld(t, {
      prepare: (repoDir) => fs.cpSync(TOY, path.join(repoDir, '.gsd-atlas', 'languages', 'toy'), { recursive: true }),
    });
    const shim = world.start(world.repo.dir);
    await shim.client.handshake();

    const found = await shim.client.callTool('code_find', { name: 'load' });
    assert.ok(await world.host(), 'the answer came through the host');
    assert.equal(found.envelope.ok, true, JSON.stringify(found.envelope.diagnostics));
    assert.equal(resultPaths(found.envelope)[0], 'a.ts');

    const listed = await shim.client.callTool('lang_list', {});
    const modules = (listed.envelope.data as { modules: Array<{ name: string; source: string }> }).modules;
    assert.equal(modules.find((module) => module.name === 'toy')?.source, 'repo', JSON.stringify(modules));
    await shim.client.shutdown();
  });

  it("a language module installed in the repository's node_modules is served by the resident host", async (t) => {
    const world = await makeWorld(t, {
      files: { ...FILES, 'c.toy': 'fn helper {\n}\n' },
      prepare: (repoDir) => fs.cpSync(TOY, path.join(repoDir, 'node_modules', 'gsd-atlas-lang-toy'), { recursive: true }),
    });
    world.repo.write('c.toy', 'fn helper {\n}\nfn added {\n}\n');
    const shim = world.start(world.repo.dir);
    await shim.client.handshake();

    const found = await shim.client.callTool('code_find', { name: 'added', repo: world.repo.dir, fresh: ['c.toy'] });
    assert.ok(await world.host(), 'the answer came through the host');
    assert.equal(found.envelope.ok, true, JSON.stringify(found.envelope.diagnostics));
    assert.deepEqual(resultPaths(found.envelope), ['c.toy']);
    await shim.client.shutdown();
  });

  it('stdio client keeps working across a host restart between two calls', async (t) => {
    const world = await makeWorld(t);
    const shim = world.start();
    await shim.client.handshake();
    const before = await shim.client.callTool('code_find', { name: 'load', repo: world.repo.dir });
    assert.equal(before.envelope.ok, true, JSON.stringify(before.envelope.diagnostics));
    const first = await world.host();
    assert.ok(first !== undefined, 'the first call was served by a host');

    process.kill(first.pid, 'SIGKILL');
    await pollUntil(CEILING_MS, 'the killed host to be gone', () => !alive(first.pid));

    const after = await shim.client.callTool('code_find', { name: 'load', repo: world.repo.dir });
    assert.equal(after.envelope.ok, true, JSON.stringify(after.envelope.diagnostics));
    assert.deepEqual(resultPaths(after.envelope), resultPaths(before.envelope));
    const second = await world.host();
    assert.ok(second !== undefined, 'a new host serves the socket');
    assert.notEqual(second.pid, first.pid);
    await shim.client.shutdown();
  });
});
