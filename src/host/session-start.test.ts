// Where a session began (plan 06-39): the Host notes it at the first event or question of a session, and never a state
// that holds what that session wrote afterwards.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { PROTOCOL_VERSION, systemClock } from '../facts/index.ts';
import type { Envelope } from '../facts/index.ts';
import { openLedger } from '../guide/index.ts';
import type { SessionStart } from '../guide/index.ts';
import { createSourceTree } from '../source-tree/index.ts';
import { makeTempDir } from '../test-kit/index.ts';
import { composeGuide } from './guide.ts';
import { makeWorld, THREE_FILES, writeFiles } from './harness.test.ts';
import type { World } from './harness.test.ts';
import type { Resolved } from './route.ts';

interface Noting {
  readonly world: World;
  readonly root: string;
  readonly file: string;
  /** What the ledger holds of the session now. */
  now(session?: string): Promise<SessionStart | undefined>;
  /** The same, once it is there. */
  noted(session?: string): Promise<SessionStart>;
  tell(event: object): Promise<Envelope>;
}

async function noting(t: TestContext): Promise<Noting> {
  const state = makeTempDir();
  t.after(() => state.cleanup());
  const world = await makeWorld(t, { host: { stateDir: state.path, diffDeadlineMs: 60_000, diffBeforeWaitMs: 60_000 } });
  const root = world.repo.dir;
  const file = path.join(state.path, 'guide', 'ledger.db');
  const now = async (session = 's1'): Promise<SessionStart | undefined> => {
    const ledger = await openLedger({ file, clock: systemClock });
    try {
      return ledger.sessionStart(root, session);
    } finally {
      ledger.close();
    }
  };
  return {
    world,
    root,
    file,
    now,
    async noted(session) {
      for (let waited = 0; waited < 30_000; waited += 20) {
        const found = await now(session);
        if (found !== undefined) return found;
        await sleep(20);
      }
      throw new Error('the session was not noted');
    },
    async tell(event) {
      const reply = await world.host.handle({ protocol: PROTOCOL_VERSION, kind: 'tell', args: event }, { origin: 'mcp', allowBuild: false });
      assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
      return reply;
    },
  };
}

const sessionIn = (worktree: string, id = 's1') => ({ surface: 'claude-code', session_id: id, caller: 'agent', worktree }) as const;
const started = (worktree: string, id = 's1') => ({ id: `start-${id}`, kind: 'session_start', session: sessionIn(worktree, id) });
const before = (id: string, worktree: string, action: 'edit' | 'write' | 'command') => ({
  id,
  kind: 'before_action',
  action,
  ...(action === 'command' ? {} : { paths: ['a.toy'] }),
  session: sessionIn(worktree),
});

const pathsOf = (start: SessionStart | undefined): string[] | undefined => start?.files?.map((each) => each.path);
const headOf = async (world: World): Promise<string> => (await world.repo.git(['rev-parse', 'HEAD'])).trim();

test('the first event of a session notes where it began, and a later one changes nothing', async (t) => {
  const { world, root, tell, noted, now } = await noting(t);
  writeFiles(root, { 'a.toy': 'fn changed {\n}\n', 'new.txt': 'not committed\n' });
  fs.rmSync(path.join(root, 'b.toy'));

  await tell(started(root));
  const first = await noted();
  assert.equal(first.commit, await headOf(world));
  assert.equal(first.changed, 3);
  assert.deepEqual(pathsOf(first), ['a.toy', 'b.toy', 'new.txt']);
  assert.equal(first.files?.find((each) => each.path === 'b.toy')?.hash, '');
  assert.match(first.files?.find((each) => each.path === 'a.toy')?.hash ?? '', /^[0-9a-f]{40}$/);

  writeFiles(root, { 'c.toy': 'type Other {\n}\n' });
  await world.repo.git(['commit', '-am', 'later']);
  await tell(before('e1', root, 'edit'));
  await tell({ id: 'stop-1', kind: 'stop', session: sessionIn(root) });
  assert.deepEqual(await now(), first);
});

test('the first question of a session notes where it began', async (t) => {
  const { world, root, noted } = await noting(t);
  writeFiles(root, { 'new.txt': 'not committed\n' });
  const reply = await world.host.handle(
    { protocol: PROTOCOL_VERSION, kind: 'ask', args: { intent: 'plan', worktree: root, session: sessionIn(root) } },
    { origin: 'mcp', allowBuild: false },
  );
  assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
  assert.deepEqual(pathsOf(await noted()), ['new.txt']);
});

for (const action of ['edit', 'write', 'command'] as const) {
  test(`a session whose first event is before ${action === 'command' ? 'a command' : `a ${action}`} is noted before the reply lets it run`, async (t) => {
    const { root, tell, now } = await noting(t);
    await tell(before('e1', root, action));
    // Written at once: the note was taken before this, and it is there now.
    writeFiles(root, { 'a.toy': 'fn written_by_the_session {\n}\n', 'made.txt': 'x\n' });
    assert.deepEqual(pathsOf(await now()), []);
  });
}

test('a write that comes right after the session start waits for the note', async (t) => {
  const { root, tell, now } = await noting(t);
  await tell(started(root));
  await tell(before('e1', root, 'edit'));
  writeFiles(root, { 'a.toy': 'fn written_by_the_session {\n}\n' });
  assert.deepEqual(pathsOf(await now()), []);
});

test('a session first seen after it wrote is noted without a list of files', async (t) => {
  const { world, root, tell, noted } = await noting(t);
  writeFiles(root, { 'a.toy': 'fn written_by_the_session {\n}\n' });
  await tell({ id: 'stop-1', kind: 'stop', session: sessionIn(root) });
  const start = await noted();
  assert.deepEqual([start.commit, start.changed, start.files], [await headOf(world), null, null]);
});

test('two sessions are noted apart', async (t) => {
  const { root, tell, noted } = await noting(t);
  await tell(started(root));
  assert.deepEqual(pathsOf(await noted()), []);
  writeFiles(root, { 'new.txt': 'x\n' });
  await tell(started(root, 's2'));
  assert.deepEqual(pathsOf(await noted('s2')), ['new.txt']);
  assert.deepEqual(pathsOf(await noted()), []);
});

test('a session in a repository without a commit is noted with no commit, and its files as changed', async (t) => {
  const { root, tell, noted } = await noting(t);
  // The branch has no commit any more; the files and the index stay.
  fs.rmSync(path.join(root, '.git', 'refs', 'heads', 'main'));
  await tell(started(root));
  const start = await noted();
  assert.equal(start.commit, null);
  assert.deepEqual(pathsOf(start), Object.keys(THREE_FILES).sort());
});

test('a note that can not be written does not fail the event, and no later state is noted as the start', async (t) => {
  const state = makeTempDir();
  t.after(() => state.cleanup());
  const world = await makeWorld(t);
  const root = world.repo.dir;
  let tries = 0;
  const tree = createSourceTree({ runner: world.runner, repoDir: root, envOverlay: world.repo.envOverlay });
  const guide = composeGuide({
    stateDir: state.path,
    clock: systemClock,
    cwd: root,
    query: () => assert.fail('an event asks no code tool'),
    resolveRepo: () => Promise.resolve({ worktree: root, tree, identity: { rootCommit: null } } as unknown as Resolved),
    freshness: () => Promise.resolve('fresh'),
    openLedger: async (given) => ({
      ...(await openLedger(given)),
      noteSessionStart: () => {
        tries += 1;
        throw new Error('invented');
      },
    }),
  });
  t.after(() => guide.close());

  for (const event of [started(root), before('e1', root, 'edit'), before('e2', root, 'edit')]) {
    const reply = await guide.tell({ protocol: PROTOCOL_VERSION, kind: 'tell', args: event }, { origin: 'mcp', allowBuild: false });
    assert.equal((reply.data as { readonly kind: string }).kind, 'proceed', JSON.stringify(reply.diagnostics));
  }
  assert.equal(tries, 1);
});
