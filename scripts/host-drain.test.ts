/**
 * A resident host that is drained while a request is in flight ends as drained (GUIDE-12, plan 04-20): it was asked to
 * hand over, so its successor reports no outage. The host is composed in this test process, so that a request can be
 * held open, and it looks at its own files on the real clock, as it does in use.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { readVersion, residentHostPaths } from '../src/bin/compose.ts';
import { serveResidentHost } from '../src/bin/gsd-atlas-host.ts';
import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { PROTOCOL_VERSION } from '../src/facts/index.ts';
import { createSocketHostClient } from '../src/host-client/index.ts';
import { readHostRecord, readToken } from '../src/host-transport/index.ts';
import { createTempGitRepo, makeTempDir } from '../src/test-kit/index.ts';
import { within } from './test-helpers/child-lines.ts';
import { pinTestHookPort } from './test-helpers/hook-port.ts';
import { socketRequest } from './test-helpers/socket-request.ts';

/** Longer than the host's own check of its files, which is made every second. */
const PAST_A_CHECK_MS = 2_500;

test('a host drained with a request in flight records drain, and answers that request', { skip: process.platform === 'win32' }, async (t) => {
  const repo = await createTempGitRepo({ runner: createRealRunner({ decide: allowAll }), world: { committed: { 'a.ts': 'export const a = 1;\n' } } });
  const user = makeTempDir();
  const home = repo.envOverlay['HOME'] as string;
  const env = {
    ...process.env,
    ...repo.envOverlay,
    XDG_STATE_HOME: path.join(home, '.local', 'state'),
    GSD_ATLAS_USER_DIR: user.path,
    GSD_ATLAS_STATE_DIR: undefined,
    GSD_ATLAS_STORE_DIR: undefined,
  };
  pinTestHookPort({ ...env, HOME: home });

  let started = (): void => {};
  const working = new Promise<void>((resolve) => (started = resolve));
  let release = (): void => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let stopped = (): void => {};
  const ended = new Promise<void>((resolve) => (stopped = resolve));

  const host = await serveResidentHost({
    env,
    home,
    cwd: repo.dir,
    stderr: { write: () => true },
    wrapRunner: (built) => ({
      stream: (...args) => built.stream(...args),
      run: async (...args) => {
        started();
        await gate;
        return built.run(...args);
      },
    }),
    onStopped: () => stopped(),
  });
  assert.ok(host.role === 'serving', host.role);
  t.after(async () => {
    release();
    await host.stop();
    user.cleanup();
    repo.cleanup();
  });

  const paths = residentHostPaths(env, home);
  const client = createSocketHostClient({ paths, origin: 'cli', build: readVersion(), cwd: repo.dir, launch: () => Promise.reject(new Error('the host is already serving')) });
  const build = client.handle({ protocol: PROTOCOL_VERSION, kind: 'build', args: { repo: repo.dir } });
  await within(30_000, 'the build to start', working);

  const reply = await socketRequest(paths.socket, { method: 'POST', path: '/v1/drain', token: readToken(paths.clientToken), body: '' });
  assert.equal(reply.status, 200);
  assert.equal(fs.existsSync(paths.socket), false, 'nobody new can connect');
  await new Promise<void>((resolve) => setTimeout(resolve, PAST_A_CHECK_MS));
  release();

  assert.equal((await build).ok, true);
  await within(30_000, 'the host to end', ended);
  assert.equal(readHostRecord(paths)?.exit?.reason, 'drain');
});
