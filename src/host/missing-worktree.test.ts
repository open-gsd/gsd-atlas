/**
 * A worktree folder deleted without git stays in `git worktree list`, marked prunable, or unmarked when it is locked.
 * The next Host still watches and reconciles the others, and Atlas leaves git's list as it is.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { PROTOCOL_VERSION } from '../facts/index.ts';
import { makeWorld, writeFiles } from './harness.test.ts';

interface Status {
  readonly tenant: { readonly startup: string; readonly startError?: string };
}

/** Poll until `check` holds; the work behind it runs on real I/O. */
async function eventually(check: () => Promise<boolean>, what: string): Promise<void> {
  const until = Date.now() + 30_000;
  while (!(await check())) {
    if (Date.now() > until) assert.fail(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe('Host: a worktree deleted without git', () => {
  for (const locked of [false, true]) {
    it(`does not stop the start-up of the others (${locked ? 'locked' : 'not locked'})`, async (t) => {
      const world = await makeWorld(t);
      const kept = await world.addWorktree('kept');
      const gone = await world.addWorktree('gone');
      for (const repo of [world.repo.dir, kept, gone]) assert.equal((await world.ask('build', { repo })).ok, true);
      await world.host.close();
      if (locked) await world.repo.git(['worktree', 'lock', gone]);
      fs.rmSync(gone, { recursive: true, force: true });
      const listed = () => world.repo.git(['worktree', 'list', '--porcelain']);
      const before = await listed();
      writeFiles(kept, { 'new.toy': 'fn arrived {\n}\n' });

      const next = world.anotherHost();
      const ask = (kind: string, args: unknown) => next.handle({ protocol: PROTOCOL_VERSION, kind, args });
      const status = async (): Promise<Status['tenant']> => ((await ask('status', { repo: world.repo.dir })).data as Status).tenant;
      await eventually(async () => (await status()).startup !== 'pending', 'the start-up to settle');

      assert.equal((await status()).startError, undefined);
      assert.equal((await status()).startup, 'ready');
      const found = await ask('code_find', { name: 'arrived', repo: kept });
      assert.match(JSON.stringify(found.data), /new\.toy/, JSON.stringify(found));
      assert.equal(found.degraded?.includes('stale') ?? false, false);
      assert.equal(world.manual.subscriptions() > 0, true, 'the others are watched');
      assert.equal(await listed(), before, 'nothing is pruned, unlocked or removed');
    });
  }
});
