// The resident host's Guide (plan 04-10): `tell` and `ask` reach one Guide in the Host, with the repository's real
// profile status, the alpha Query behind `how` and `impact`, and the session ledger under the state directory.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { createRealRunner } from '../command-runner/index.ts';
import { PROTOCOL_VERSION } from '../facts/index.ts';
import type { Envelope } from '../facts/index.ts';
import { createSocketHostClient, hostPaths } from '../host-client/index.ts';
import { serveHostSocket } from '../host-transport/index.ts';
import type { ProjectFs } from '../project-model/index.ts';
import { confirmProfile, createRepositoryWriter, previewConfirm } from '../rulebook/index.ts';
import { createSourceTree } from '../source-tree/index.ts';
import { makeTempDir } from '../test-kit/index.ts';
import { makeWorld, THREE_FILES, writeFiles } from './harness.test.ts';
import type { World, WorldOptions } from './harness.test.ts';
import type { HostOrigin } from './index.ts';

// ---------------------------------------------------------------------------------------------
// Helpers

const PROFILE_FIXTURE = path.join(import.meta.dirname, '..', 'project-model', '__fixtures__', 'profile', 'core-like');
const NOW = Date.parse('2026-12-22T12:00:00.000Z');

/** The toy files the code tools read, beside the project files a profile is proposed from. */
const FILES: Readonly<Record<string, string>> = {
  ...THREE_FILES,
  ...Object.fromEntries(
    ['package.json', 'tsconfig.json', 'tsconfig.build.json', '.nvmrc'].map((name) => [name, fs.readFileSync(path.join(PROFILE_FIXTURE, name), 'utf8')]),
  ),
};

interface GuideWorld {
  readonly world: World;
  readonly stateDir: string;
}

async function guideWorld(t: TestContext, options: WorldOptions = {}): Promise<GuideWorld> {
  const state = makeTempDir();
  const world = await makeWorld(t, { files: FILES, ...options, host: { stateDir: state.path, ...options.host } });
  t.after(() => state.cleanup());
  return { world, stateDir: state.path };
}

/** One request with the origin it came from, as the socket and the hook route hand it to the Host. */
function send(world: World, kind: string, args: unknown, origin: HostOrigin = 'mcp'): Promise<Envelope> {
  return world.host.handle({ protocol: PROTOCOL_VERSION, kind, args }, { origin, allowBuild: false });
}

const sessionIn = (worktree: string) => ({ surface: 'claude-code', session_id: 'session-1', caller: 'agent', worktree }) as const;

const beforeEdit = (id: string, worktree: string, paths: readonly string[] = ['a.toy']) => ({
  id,
  kind: 'before_action',
  action: 'edit',
  paths,
  session: sessionIn(worktree),
});

interface VerdictData {
  readonly kind: string;
  readonly degraded?: readonly string[];
  readonly profile: { readonly status: string; readonly advising_only: boolean };
}

const verdictOf = (reply: Envelope): VerdictData => {
  assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
  return reply.data as VerdictData;
};

/** Confirm the proposed profile as a person at the CLI would, with the Rulebook's own helpers. */
async function confirmIn(root: string): Promise<void> {
  const tree = createSourceTree({ runner: createRealRunner(), repoDir: root });
  const project: ProjectFs = {
    readText: (file) => tree.readText(root, file),
    async exists(files) {
      const found = new Set<string>();
      for (const file of files) if ((await tree.readText(root, file)).kind === 'ok') found.add(file);
      return found;
    },
  };
  const preview = await previewConfirm({ fs: project, root: '', edits: {} });
  assert.ok(preview.ok, 'the preview is made');
  const written = await confirmProfile({
    fs: project,
    writer: createRepositoryWriter(root),
    root: '',
    edits: {},
    previewSha256: preview.sha256,
    humanId: 'reviewer',
    origin: 'cli',
    clock: { now: () => NOW },
    version: '0.0.0-test',
  });
  assert.ok(written.ok, 'the profile is confirmed');
}

// ---------------------------------------------------------------------------------------------
// tell

test("tell reports the repository's profile status", async (t) => {
  const { world } = await guideWorld(t);
  const dir = world.repo.dir;

  const first = await send(world, 'tell', beforeEdit('event-1', dir));
  const before = verdictOf(first);
  assert.equal(before.kind, 'proceed');
  assert.deepEqual(before.profile, { status: 'unconfirmed', advising_only: true });
  assert.deepEqual(before.degraded, ['no_rules', 'profile_unconfirmed']);

  await confirmIn(dir);

  const after = verdictOf(await send(world, 'tell', beforeEdit('event-2', dir)));
  assert.deepEqual(after.profile, { status: 'confirmed', advising_only: false });
  assert.deepEqual(after.degraded, ['no_rules']);
  // ADR 31 decision 13: the first event was decided; its verdict does not change.
  assert.deepEqual(await send(world, 'tell', beforeEdit('event-1', dir)), first);
});

test('tell accepts a session that works in a subdirectory of the repository', async (t) => {
  const { world } = await guideWorld(t);
  writeFiles(world.repo.dir, { 'sub/d.toy': 'fn deep {\n}\n' });
  await confirmIn(world.repo.dir);

  const verdict = verdictOf(await send(world, 'tell', beforeEdit('event-sub', path.join(world.repo.dir, 'sub'), ['d.toy'])));
  assert.equal(verdict.profile.status, 'confirmed');
});

test("tell brings the event's paths up to date before it answers", async (t) => {
  const { world } = await guideWorld(t);
  const dir = world.repo.dir;
  assert.equal((await world.ask('build', { repo: dir })).ok, true);
  writeFiles(dir, { 'sub/later.toy': 'fn arrived {\n}\n' });

  // The path is named from the session's own directory, a subdirectory here.
  const verdict = verdictOf(await send(world, 'tell', beforeEdit('event-fresh', path.join(dir, 'sub'), ['later.toy'])));
  assert.equal(verdict.degraded?.includes('stale'), false);

  const found = await world.ask('code_find', { name: 'arrived', repo: dir });
  assert.match(JSON.stringify(found.data), /sub\/later\.toy/);
});

test('tell for a worktree that is not a repository is refused', async (t) => {
  const { world } = await guideWorld(t);
  const outside = makeTempDir();
  t.after(() => outside.cleanup());

  for (const worktree of [outside.path, 'relative/directory']) {
    const reply = await send(world, 'tell', beforeEdit('event-outside', worktree));
    assert.equal(reply.ok, false);
    assert.deepEqual(
      reply.diagnostics.map((entry) => entry.code),
      ['unknown_worktree'],
    );
  }
});

test('the session ledger is kept under the state directory', async (t) => {
  const { world, stateDir } = await guideWorld(t);
  await send(world, 'tell', beforeEdit('event-1', world.repo.dir));
  assert.equal(fs.existsSync(path.join(stateDir, 'guide', 'ledger.db')), true);
});

test('tell over the socket gives the same verdict', async (t) => {
  const { world } = await guideWorld(t);
  const dir = world.repo.dir;
  const tmp = makeTempDir();
  const paths = hostPaths({ cacheRoot: tmp.path, majorVersion: 0, platform: process.platform, tmpDir: '/tmp' });
  const server = await serveHostSocket({
    paths,
    build: 'test',
    protocol: PROTOCOL_VERSION,
    handle: (given, origin) => world.host.handle(given, { origin, allowBuild: false }),
    onDrain: () => {},
  });
  t.after(async () => {
    await server.close();
    if (path.dirname(paths.socket) !== paths.dir) fs.rmSync(path.dirname(paths.socket), { recursive: true, force: true });
    tmp.cleanup();
  });
  const client = createSocketHostClient({
    paths,
    origin: 'mcp',
    build: 'test',
    cwd: dir,
    launch: () => Promise.reject(new Error('the host is already serving')),
  });

  const overSocket = await client.handle({ protocol: PROTOCOL_VERSION, kind: 'tell', args: beforeEdit('event-socket', dir) });
  assert.equal(verdictOf(overSocket).profile.status, 'unconfirmed');
  // The replay through the Host directly and a new event with the same facts read the same.
  const direct = await send(world, 'tell', beforeEdit('event-socket', dir));
  assert.equal(JSON.stringify(overSocket), JSON.stringify(direct));
  const fresh = await send(world, 'tell', beforeEdit('event-direct', dir));
  assert.equal(JSON.stringify(overSocket), JSON.stringify(fresh));
});
