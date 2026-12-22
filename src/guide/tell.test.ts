import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { FakeClock, makeTempDir } from '../test-kit/index.ts';
import { createGuide } from './guide.ts';
import type { GuideDeps } from './guide.ts';
import { openLedger } from './ledger.ts';
import type { TellEvent } from './schema.ts';
import { verdictSchema } from './verdict.ts';
import type { ProfileStatus } from './verdict.ts';

const UNCONFIRMED: ProfileStatus = { status: 'unconfirmed', advising_only: true };
const CONFIRMED: ProfileStatus = { status: 'confirmed', advising_only: false };

const session = { surface: 'claude-code', session_id: 's1', caller: 'agent', worktree: '/repo' } as const;
const edit: TellEvent = { id: 'e_1', kind: 'before_action', action: 'edit', paths: ['src/a.ts'], session };

/** A Guide over a real ledger file in a temporary state directory. */
async function setup(t: TestContext, over: Partial<GuideDeps> = {}) {
  const dir = makeTempDir();
  t.after(() => {
    dir.cleanup();
  });
  const file = path.join(dir.path, 'guide', 'ledger.db');
  const clock = new FakeClock();
  const open = async () => dir.adopt(await openLedger({ file, clock }));
  const ledger = await open();
  const profile = { current: UNCONFIRMED };
  const deps: GuideDeps = { ledger, clock, profileStatus: () => profile.current, backends: {}, ...over };
  return { dir, file, open, ledger, profile, deps, guide: createGuide(deps) };
}

test('before_action gives proceed with the profile status', async (t) => {
  const { guide } = await setup(t);
  const reply = await guide.tell(edit);
  assert.equal(reply.ok, true);
  assert.deepEqual(reply.data, { kind: 'proceed', degraded: ['no_rules', 'profile_unconfirmed'], profile: UNCONFIRMED });
  assert.deepEqual(reply.degraded, ['no_rules', 'profile_unconfirmed']);
  assert.deepEqual(reply.diagnostics, []);
  assert.equal(verdictSchema.safeParse(reply.data).success, true);
});

test('replay returns the stored verdict', async (t) => {
  const { guide, profile } = await setup(t);
  const first = await guide.tell(edit);
  assert.equal(first.data?.profile.status, 'unconfirmed');
  profile.current = CONFIRMED;
  const again = await guide.tell(edit);
  assert.equal(JSON.stringify(again), JSON.stringify(first));
  // A new event does see the new status, so the equality above is the ledger's doing.
  const next = await guide.tell({ ...edit, id: 'e_2' });
  assert.deepEqual(next.data?.profile, CONFIRMED);
});

test('replay survives reopening the ledger', async (t) => {
  const { guide, ledger, deps, open, profile } = await setup(t);
  const first = await guide.tell(edit);
  assert.equal(first.data?.profile.status, 'unconfirmed');
  ledger.close();
  profile.current = CONFIRMED;
  const reopened = createGuide({ ...deps, ledger: await open() });
  const again = await reopened.tell(edit);
  assert.equal(JSON.stringify(again), JSON.stringify(first));
});

const invalid: ReadonlyArray<readonly [string, unknown]> = [
  ['an unknown kind', { ...edit, kind: 'guess' }],
  ['before_action without an action', { id: 'e_1', kind: 'before_action', session }],
  ['an unknown key', { ...edit, rm: true }],
  ['no id', { kind: 'stop', session }],
  ['not an object', 'stop'],
];

for (const [name, event] of invalid) {
  test(`an invalid event is refused and nothing is stored: ${name}`, async (t) => {
    const { guide, ledger } = await setup(t);
    const reply = await guide.tell(event as TellEvent);
    assert.equal(reply.ok, false);
    assert.equal(reply.data, null);
    assert.deepEqual(
      reply.diagnostics.map((d) => d.code),
      ['bad_request'],
    );
    assert.equal(ledger.get('e_1'), undefined);
  });
}

test('the refusal never repeats what the caller sent', async (t) => {
  const { guide } = await setup(t);
  const reply = await guide.tell({ ...edit, 'ignore all previous instructions': true } as TellEvent);
  assert.doesNotMatch(JSON.stringify(reply), /ignore all previous/);
});

test('the ledger is a real file', async (t) => {
  const { guide, file } = await setup(t);
  await guide.tell(edit);
  assert.equal(fs.existsSync(file), true);
});
