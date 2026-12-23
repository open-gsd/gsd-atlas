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
import path from 'node:path';
import { after, test } from 'node:test';
import type { TestContext } from 'node:test';

import { readVersion, residentHostPaths } from '../src/bin/compose.ts';
import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { claudeHookOutputSchema, toTellEvent } from '../src/hook-adapters/index.ts';
import { PROTOCOL_VERSION, createSocketHostClient } from '../src/host-client/index.ts';
import type { HostClient } from '../src/host-client/index.ts';
import { sayHello } from '../src/host-transport/index.ts';
import type { HostPaths } from '../src/host-transport/index.ts';
import { createTempGitRepo, makeTempDir } from '../src/test-kit/index.ts';
import { pinTestHookPort } from './test-helpers/hook-port.ts';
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
  const paths = residentHostPaths(env, env['HOME'] as string);

  t.after(async () => {
    const hello = await sayHello(paths);
    if (hello !== undefined) seen.add(hello.pid);
    await stopResidentHost(env);
    fs.rmSync(path.dirname(paths.socket), { recursive: true, force: true });
    tmp.cleanup();
    repo.cleanup();
  });

  return {
    repo: repo.dir,
    env,
    paths,
    hook: (name, fixture) =>
      new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [CLI, 'hook', name], { cwd: repo.dir, env: { ...process.env, ...env }, timeout: CEILING_MS });
        const out: Buffer[] = [];
        const err: Buffer[] = [];
        child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
        child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
        child.on('error', reject);
        child.on('close', (code) => resolve({ code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') }));
        child.stdin.end(payload(repo.dir, fixture));
      }),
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
  for (const expected of ['advising only', 'Open findings: none', 'Open checklist items: none', 'atlas_how']) {
    assert.ok(context.includes(expected), `${expected} is in: ${context}`);
  }

  const pid = await world.host();
  assert.ok(pid !== undefined, 'the host keeps running after the hook command ended');
  assert.match(contextOf(await world.hook('session-start', 'session-start-startup.json')), /advising only/);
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
  assert.match(await start(), /advising only/);
  const edit = toTellEvent('PreToolUse', JSON.parse(payload(world.repo, 'pre-tool-use-edit.json')));
  const first = await world.client('hook').handle({ protocol: PROTOCOL_VERSION, kind: 'tell', args: edit });
  assert.equal(first.ok, true, JSON.stringify(first.diagnostics));

  await confirmProfile(world);

  // The same payload, so the same event id: what a session is told is decided again.
  const context = await start();
  assert.match(context, /Profile: confirmed/);
  assert.doesNotMatch(context, /advising only/);
  const again = await world.client('hook').handle({ protocol: PROTOCOL_VERSION, kind: 'tell', args: edit });
  assert.deepEqual(again.data, first.data);
});

after(() => {
  for (const pid of seen) {
    assert.throws(() => process.kill(pid, 0), `the host ${String(pid)} is gone`);
  }
});
