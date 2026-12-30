/**
 * `gsd-atlas health` says what each worktree costs now (MAP-14, ADR 65): the envelope on stdout as before, and one line
 * for each worktree on stderr.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';

import type { Envelope, HostClient } from '../host-client/index.ts';
import { runCli } from './index.ts';

const reply: Envelope = {
  schema: 'gsd-atlas.atlas-status/1',
  ok: true,
  data: {
    states: [
      { worktree: '/work/repo', state: 'asleep', reason: 'not_used_yet' },
      { worktree: '/work/trees/fix\u001b[2J', state: 'awake', reason: 'requested' },
    ],
  },
  diagnostics: [],
};

async function health(answer: Envelope = reply): Promise<{ readonly stdout: string[]; readonly stderr: string }> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const client: HostClient = { handle: () => Promise.resolve(answer) };
  const code = await runCli(['health'], {
    client,
    version: () => '9.9.9',
    stdout: { write: (text) => stdout.push(text) },
    stderr: { write: (text) => stderr.push(text) },
    cwd: path.resolve('some', 'work'),
  });
  assert.equal(code, 0, stderr.join(''));
  return { stdout, stderr: stderr.join('') };
}

describe('gsd-atlas health names each worktree', () => {
  it('writes one line for each worktree on stderr, with no control character from a folder name', async () => {
    const { stdout, stderr } = await health();
    assert.deepEqual(stdout.map((line) => JSON.parse(line)), [reply]);
    assert.match(stderr, /^gsd-atlas: repo: asleep \(not used yet\)\ngsd-atlas: fix[^\u001b\n]*: awake \(asked about\)\n$/);
  });

  it('writes no line for a reply that lists no worktree', async () => {
    const { stderr } = await health({ ...reply, data: null });
    assert.equal(stderr, '');
  });
});
