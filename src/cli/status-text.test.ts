/** `gsd-atlas status` says the Code Map in words (plan 06-35): the envelope on stdout as before, and the lines on stderr. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';

import type { Envelope, HostClient } from '../host-client/index.ts';
import { runCli } from './index.ts';

const reply: Envelope = {
  schema: 'gsd-atlas.status/1',
  ok: true,
  data: {
    code_map: {
      back_ends: [{ id: 'alpha', state: 'behind', version: '1.2.3', tiers: ['grammar'], synced: 'behind' }],
      routing: [{ kind: 'definitions', languages: ['typescript', 'javascript'], back_ends: ['alpha'] }],
    },
  },
  diagnostics: [],
};

async function status(args: readonly string[]): Promise<{ readonly stdout: string[]; readonly stderr: string }> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const client: HostClient = { handle: () => Promise.resolve(reply) };
  const code = await runCli(['status', ...args], {
    client,
    version: () => '9.9.9',
    stdout: { write: (text) => stdout.push(text) },
    stderr: { write: (text) => stderr.push(text) },
    cwd: path.resolve('some', 'work'),
  });
  assert.equal(code, 0, stderr.join(''));
  return { stdout, stderr: stderr.join('') };
}

describe('gsd-atlas status says the Code Map', () => {
  it('writes its lines on stderr', async () => {
    const { stdout, stderr } = await status([]);
    assert.deepEqual(stdout.map((line) => JSON.parse(line)), [reply]);
    assert.equal(stderr, 'gsd-atlas: code map: alpha 1.2.3: grammar tier, can be behind the files\ngsd-atlas: code map: Atlas asks alpha about definitions\n');
  });

  it('writes no line with --json', async () => {
    assert.equal((await status(['--json'])).stderr, '');
  });
});
