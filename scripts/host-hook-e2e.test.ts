/**
 * The hook route on the resident host (FOUND-03, plan 04-10): Claude Code's `http` hook reaches the Guide inside the
 * host, on the one configured port, with no process per call.
 *
 * The host is composed in this test process, so its Command Runner can be recorded. Every test has its own HOME, XDG
 * and user directories and its own free port, set through the user configuration, and stops its host in cleanup.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { readVersion, residentHostPaths } from '../src/bin/compose.ts';
import { serveResidentHost } from '../src/bin/gsd-atlas-host.ts';
import { allowAll, createRealRunner, createRecordingRunner } from '../src/command-runner/index.ts';
import type { RecordingRunner } from '../src/command-runner/index.ts';
import { systemClock } from '../src/facts/index.ts';
import { eventKey, openLedger } from '../src/guide/index.ts';
import { claudeHookOutputSchema, toTellEvent } from '../src/hook-adapters/index.ts';
import { PROTOCOL_VERSION, createSocketHostClient } from '../src/host-client/index.ts';
import type { Envelope, HostClient, TellEvent } from '../src/host-client/index.ts';
import { defaultStateDir } from '../src/host/index.ts';
import { readToken, sayHello } from '../src/host-transport/index.ts';
import type { HostPaths } from '../src/host-transport/index.ts';
import { createTempGitRepo, makeTempDir } from '../src/test-kit/index.ts';

const FIXTURES = path.resolve(import.meta.dirname, '..', 'src', 'hook-adapters', '__fixtures__', 'claude-code');
const PRE_TOOL_USE = ['edit', 'multiedit', 'subagent', 'unknown-tool', 'write'].map((name) => `pre-tool-use-${name}.json`);
const CALLS_EACH = 20;

/** A port nobody listens on just now. */
async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

interface World {
  readonly repo: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly home: string;
  readonly paths: HostPaths;
  readonly port: number;
  readonly recorder: RecordingRunner;
  readonly client: HostClient;
  stop(): Promise<void>;
}

/** A repository, a user configuration naming `port`, and a resident host serving them. */
async function hostWorld(t: TestContext, port?: number): Promise<World> {
  const repo = await createTempGitRepo({
    runner: createRealRunner({ decide: allowAll }),
    world: { committed: { 'src/greet.ts': "export const greeting = 'hi';\n" } },
  });
  const user = makeTempDir();
  const home = repo.envOverlay['HOME'] as string;
  const hookPort = port ?? (await freePort());
  fs.writeFileSync(path.join(user.path, 'config.json'), JSON.stringify({ host: { hookPort } }));
  const env = {
    ...process.env,
    ...repo.envOverlay,
    XDG_STATE_HOME: path.join(home, '.local', 'state'),
    GSD_ATLAS_USER_DIR: user.path,
    GSD_ATLAS_STATE_DIR: undefined,
    GSD_ATLAS_STORE_DIR: undefined,
  };

  let recorder: RecordingRunner | undefined;
  const warnings: string[] = [];
  const started = await serveResidentHost({
    env,
    home,
    cwd: repo.dir,
    stderr: { write: (text) => warnings.push(text) },
    wrapRunner: (built) => (recorder = createRecordingRunner({ delegate: built })),
    onStopped: () => {},
  });
  assert.ok(started.role === 'serving', `the host serves: ${started.role}`);
  t.after(async () => {
    await started.stop();
    user.cleanup();
    repo.cleanup();
  });
  assert.deepEqual(warnings, []);
  assert.ok(recorder !== undefined, 'the composed runner was handed to the test');
  const paths = residentHostPaths(env, home);
  const client = createSocketHostClient({
    paths,
    origin: 'cli',
    build: readVersion(),
    cwd: repo.dir,
    launch: () => Promise.reject(new Error('the host is already serving')),
  });
  return { repo: repo.dir, env, home, paths, port: hookPort, recorder, client, stop: () => started.stop() };
}

/** A fixture payload moved from its made-up directory into the test's repository. */
const payload = (world: World, fixture: string): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(path.join(FIXTURES, fixture), 'utf8').replaceAll('/work/demo', world.repo)) as Record<string, unknown>;

async function post(world: World, body: unknown): Promise<{ readonly status: number; readonly body: string }> {
  const reply = await fetch(`http://127.0.0.1:${String(world.port)}/hooks/claude-code/pre-tool-use`, {
    method: 'POST',
    headers: { authorization: `Bearer ${readToken(world.paths.hookToken) ?? ''}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: reply.status, body: await reply.text() };
}

const tell = (world: World, event: TellEvent): Promise<Envelope> =>
  world.client.handle({ protocol: PROTOCOL_VERSION, kind: 'tell', args: event });

/** The first event of a session, as its command hook tells it over the socket. */
async function startSession(world: World): Promise<void> {
  const event = toTellEvent('SessionStart', payload(world, 'session-start-startup.json'));
  assert.ok(event !== undefined);
  assert.equal((await tell(world, event)).ok, true);
}

test('hook calls start no process', async (t) => {
  const world = await hostWorld(t);
  await startSession(world);
  world.recorder.reset();

  for (const fixture of PRE_TOOL_USE) {
    const body = payload(world, fixture);
    for (let call = 0; call < CALLS_EACH; call += 1) {
      const reply = await post(world, body);
      assert.equal(reply.status, 200, fixture);
      if (reply.body !== '') assert.equal(claudeHookOutputSchema.safeParse(JSON.parse(reply.body)).success, true, reply.body);
      // Another tool is not Atlas's business; every other fixture hears that nothing is confirmed yet.
      assert.equal(reply.body === '', fixture === 'pre-tool-use-unknown-tool.json', fixture);
    }
  }
  assert.deepEqual(world.recorder.starts, []);
});

test('a hook call and a tell over the socket reach the same verdict', async (t) => {
  const world = await hostWorld(t);
  const events: TellEvent[] = [];
  for (const fixture of PRE_TOOL_USE) {
    const body = payload(world, fixture);
    assert.equal((await post(world, body)).status, 200);
    const event = toTellEvent('PreToolUse', body);
    if (event !== undefined) events.push(event);
  }
  assert.equal(events.length, PRE_TOOL_USE.length - 1);

  const ledger = await openLedger({ file: path.join(defaultStateDir(world.env, world.home), 'guide', 'ledger.db'), clock: systemClock });
  t.after(() => ledger.close());
  for (const event of events) {
    const kept = ledger.get(eventKey(event, fs.realpathSync.native(event.session.worktree)));
    assert.ok(kept !== undefined, `the hook's event is in the ledger: ${event.paths?.join() ?? ''}`);
    assert.deepEqual((await tell(world, event)).data, kept);
    // The same facts under an id nobody has sent are decided the same way.
    assert.deepEqual((await tell(world, { ...event, id: `${event.id}-again` })).data, kept);
  }
});

test('host listens on the configured hook port', async (t) => {
  const port = await freePort();
  const world = await hostWorld(t, port);

  assert.equal((await post(world, payload(world, 'pre-tool-use-edit.json'))).status, 200);
  await world.stop();
  await assert.rejects(post(world, {}), 'nothing listens once the host stopped');
  assert.equal(await sayHello(world.paths), undefined);
});

test('status counts the hook calls the host refused, with an index and without, and shows none of what they sent', async (t) => {
  const world = await hostWorld(t);
  const ask = (kind: string): Promise<Envelope> => world.client.handle({ protocol: PROTOCOL_VERSION, kind, args: { repo: world.repo } });
  interface Shown {
    readonly guide?: { readonly hook_refusals?: { readonly last_at: string | null } };
  }
  const refusals = (reply: Envelope) => ((reply.data ?? reply) as Shown).guide?.hook_refusals;
  assert.deepEqual(refusals(await ask('status')), { token_rejected: 0, token_unreadable: 0, malformed: 0, last_at: null });

  const wrong = 'c'.repeat(64);
  const url = `http://127.0.0.1:${String(world.port)}/hooks/claude-code/pre-tool-use`;
  const edit = JSON.stringify(payload(world, 'pre-tool-use-edit.json'));
  for (let call = 0; call < 2; call += 1) {
    assert.equal((await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${wrong}` }, body: edit })).status, 401);
  }
  assert.deepEqual(await post(world, { note: 'said-by-a-hook' }), { status: 200, body: '' });

  const unindexed = await ask('status');
  assert.equal(unindexed.ok, false, 'nothing was built yet');
  assert.equal((await ask('build')).ok, true);
  for (const reply of [unindexed, await ask('status'), await ask('atlas_status')]) {
    const { last_at, ...counts } = refusals(reply) ?? { last_at: null };
    assert.deepEqual(counts, { token_rejected: 2, token_unreadable: 0, malformed: 1 });
    assert.ok(!Number.isNaN(Date.parse(String(last_at))), String(last_at));
    for (const secret of [wrong, readToken(world.paths.hookToken) ?? '', 'said-by-a-hook']) assert.equal(JSON.stringify(reply).includes(secret), false);
  }
});

test('a serving host replaces a token file that was damaged, and every surface reaches it again', async (t) => {
  const world = await hostWorld(t);
  const { clientToken, hookToken } = world.paths;
  for (const file of [clientToken, hookToken]) fs.writeFileSync(file, '');

  const giveUp = Date.now() + 60_000;
  while ((readToken(clientToken) === undefined || readToken(hookToken) === undefined) && Date.now() < giveUp) await new Promise((resolve) => setTimeout(resolve, 100));

  assert.notEqual(await sayHello(world.paths), undefined);
  assert.equal((await post(world, payload(world, 'pre-tool-use-edit.json'))).status, 200);
});

test('hook port collision keeps the socket serving', async (t) => {
  const blocker = net.createServer((socket) => socket.destroy());
  await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => blocker.close(() => resolve())));

  const world = await hostWorld(t, (blocker.address() as net.AddressInfo).port);
  assert.notEqual(await sayHello(world.paths), undefined);
  assert.equal((await world.client.handle({ protocol: PROTOCOL_VERSION, kind: 'build', args: { repo: world.repo } })).ok, true);
  const status = await world.client.handle({ protocol: PROTOCOL_VERSION, kind: 'status', args: { repo: world.repo } });
  assert.equal(status.ok, true);
  assert.deepEqual(
    status.diagnostics.map((entry) => entry.code),
    ['hook_port_in_use'],
  );
});
