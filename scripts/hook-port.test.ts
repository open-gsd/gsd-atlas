/**
 * The hook port of a test's own host: the test files run side by side in processes of their own, and a call that reaches
 * the host of another test is refused there with 401, because its token is another one.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { HOOK_PORT_RANGE } from '../src/cli/init-port.ts';
import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { makeTempDir } from '../src/test-kit/index.ts';
import { pinTestHookPort } from './test-helpers/hook-port.ts';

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
