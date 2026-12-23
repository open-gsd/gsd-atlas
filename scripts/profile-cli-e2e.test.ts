/**
 * The profile commands end to end (plan 04-18): the real `gsd-atlas` bin starts the resident host of a temporary HOME, and
 * the confirmation goes to that host over its socket, on a temporary copy of the core-like fixture. The bin has no
 * terminal here, so the person is the one injected part: the same `runCli` with a faked terminal. The id is made up.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { readVersion, residentHostPaths } from '../src/bin/compose.ts';
import { runCli } from '../src/cli/index.ts';
import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { createSocketHostClient } from '../src/host-client/index.ts';
import { PROFILE_EDITABLE_FIELDS } from '../src/rulebook/index.ts';
import { createTempGitRepo, makeTempDir } from '../src/test-kit/index.ts';
import { pinTestHookPort } from './test-helpers/hook-port.ts';
import { blockTestDownloads } from './test-helpers/no-downloads.ts';
import { stopResidentHost } from './test-helpers/resident-host.ts';

const BIN = path.resolve(import.meta.dirname, '..', 'src', 'bin', 'gsd-atlas.ts');
const FIXTURE = path.resolve(import.meta.dirname, '..', 'src', 'project-model', '__fixtures__', 'profile', 'core-like');
const CONCEPT = 'okf/atlas/environment-profile.md';
const runner = createRealRunner({ decide: allowAll });

interface Ran {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

interface World {
  readonly repo: string;
  /** The bin as a process, with no terminal. */
  bin(args: readonly string[]): Promise<Ran>;
  /** The CLI at a faked terminal, typing `answer`, over the socket of the host the bin started. */
  atTerminal(args: readonly string[], answer: string): Promise<Ran>;
}

async function world(t: TestContext): Promise<World> {
  const committed = Object.fromEntries(
    ['package.json', 'tsconfig.json', 'tsconfig.build.json', '.nvmrc'].map((name) => [name, fs.readFileSync(path.join(FIXTURE, name), 'utf8')]),
  );
  const repo = await createTempGitRepo({ runner, world: { committed } });
  const user = makeTempDir();
  const home = repo.envOverlay['HOME'] as string;
  const env = { ...repo.envOverlay, XDG_STATE_HOME: path.join(home, '.local', 'state'), GSD_ATLAS_USER_DIR: user.path };
  pinTestHookPort(env);
  blockTestDownloads(user.path);
  t.after(async () => {
    await stopResidentHost(env);
    user.cleanup();
    repo.cleanup();
  });
  const paths = residentHostPaths({ ...process.env, ...env }, home);
  return {
    repo: repo.dir,
    async bin(args) {
      const result = await runner.run({ executable: process.execPath, args: [BIN, ...args], cwd: repo.dir, env });
      assert.equal(result.spawnError, undefined, 'the bin must start');
      return { exitCode: result.exitCode, stdout: Buffer.from(result.stdout).toString('utf8'), stderr: Buffer.from(result.stderr).toString('utf8') };
    },
    async atTerminal(args, answer) {
      const stdout: string[] = [];
      const stderr: string[] = [];
      const exitCode = await runCli(args, {
        client: createSocketHostClient({
          paths,
          origin: 'cli',
          build: readVersion(),
          cwd: repo.dir,
          launch: () => Promise.reject(new Error('the bin already started the host')),
        }),
        version: readVersion,
        stdout: { write: (text) => stdout.push(text) },
        stderr: { write: (text) => stderr.push(text) },
        cwd: repo.dir,
        isTTY: true,
        stdoutIsTTY: true,
        prompt: () => Promise.resolve(answer),
      });
      return { exitCode, stdout: stdout.join(''), stderr: stderr.join('') };
    },
  };
}

test('a person sees the proposal, confirms it at a terminal, and then sees a changed input', async (t) => {
  const w = await world(t);
  const concept = path.join(w.repo, ...CONCEPT.split('/'));

  const proposed = await w.bin(['profile']);
  assert.equal(proposed.exitCode, 0, proposed.stderr);
  for (const part of ['from "package.json" engines.node: ">=24.0.0"', 'from ".nvmrc": "24"', 'compilerOptions.target: "ES2022"', '@types/node']) {
    assert.ok(proposed.stdout.includes(part), `the report holds ${part}\n${proposed.stdout}`);
  }
  assert.match(proposed.stdout, /^Status: unconfirmed - Atlas is advising only$/m);

  const refused = await w.bin(['profile', 'confirm']);
  assert.equal(refused.exitCode, 1, refused.stderr);
  assert.match(refused.stderr, /confirmation needs a person at a terminal/);
  assert.equal(fs.existsSync(concept), false, 'without a terminal nothing is written');

  const confirmed = await w.atTerminal(['profile', 'confirm', '--set', 'node_floor=24.1.0'], 'fixture-reviewer');
  assert.equal(confirmed.exitCode, 0, confirmed.stderr);
  assert.ok(confirmed.stderr.includes(`"${CONCEPT}"`), confirmed.stderr);
  const written = fs.readFileSync(concept, 'utf8');
  assert.match(written, /^type: Environment Profile$/m);
  assert.match(written, /human:fixture-reviewer/);
  assert.match(written, /24\.1\.0/);

  const after = await w.bin(['profile']);
  assert.equal(after.exitCode, 0, after.stderr);
  assert.match(after.stdout, /^Status: confirmed$/m);
  assert.match(after.stdout, /node_floor: confirmed "24\.1\.0" -> proposed "24\.0\.0"/);

  fs.writeFileSync(path.join(w.repo, '.nvmrc'), '26\n');
  const changed = await w.bin(['profile']);
  assert.match(changed.stdout, /^Status: changed/m);
  assert.match(changed.stdout, /node_line: confirmed "24" -> proposed "26"/);
});

test('the CLI accepts exactly the fields the Rulebook lets a person edit', async (t) => {
  const w = await world(t);
  // Starts the host; every later call is over its socket.
  await w.bin(['profile']);
  for (const field of PROFILE_EDITABLE_FIELDS) {
    // An empty id cancels after the preview, so nothing is written.
    const reply = await w.atTerminal(['profile', 'confirm', '--set', `${field}=${field === 'node_floor' ? '24.1.0' : field === 'ts_target' ? 'es2023' : ''}`], '');
    assert.equal(reply.exitCode, 1, `${field}: ${reply.stderr}`);
    assert.match(reply.stderr, /nothing was written/, field);
  }
  for (const field of ['node_line', 'typescript', 'types_node']) {
    const reply = await w.atTerminal(['profile', 'confirm', '--set', `${field}=1`], '');
    assert.match(reply.stderr, /Usage: gsd-atlas/, field);
  }
});
