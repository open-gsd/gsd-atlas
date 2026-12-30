/**
 * A worktree folder deleted without git stays in `git worktree list`, marked prunable, or unmarked when it is locked.
 * The next Host still watches and reconciles the others, and Atlas leaves git's list as it is.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import { PROTOCOL_VERSION } from '../facts/index.ts';
import type { Envelope } from '../facts/index.ts';
import { DEFAULT_INDEXER_CONFIG } from '../indexer/index.ts';
import { FakeClock } from '../test-kit/index.ts';
import { makeWorld, writeFiles } from './harness.test.ts';
import type { World } from './harness.test.ts';

interface Status {
  readonly tenant: {
    readonly startup: string;
    readonly startError?: string;
    readonly indexer: { readonly unwatched: readonly { readonly worktree: string; readonly code: string }[] } | null;
    readonly store: { readonly worktrees: readonly { readonly worktree: string }[] };
  };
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

const isStale = (reply: Envelope): boolean => reply.degraded?.includes('stale') ?? false;

/** A Host started over an index, once its start-up has settled. */
async function restarted(world: World) {
  const next = world.anotherHost();
  const ask = (kind: string, args: unknown) => next.handle({ protocol: PROTOCOL_VERSION, kind, args });
  const status = async (): Promise<Status['tenant']> => ((await ask('status', { repo: world.repo.dir })).data as Status).tenant;
  await eventually(async () => (await status()).startup !== 'pending', 'the start-up to settle');
  return { ask, status, close: () => next.close() };
}

/** A built main worktree and a built one beside it, with no Host running. */
async function twoBuilt(t: TestContext) {
  const clock = new FakeClock(1_000_000);
  const world = await makeWorld(t, { host: { clock } });
  const away = await world.addWorktree('away');
  for (const repo of [world.repo.dir, away]) assert.equal((await world.ask('build', { repo })).ok, true);
  await world.host.close();
  return { world, clock, away };
}

describe('Host: a worktree the start-up passed over', () => {
  /** It is there again, holding a new file: it is named as unwatched until `notice` makes the Indexer look. */
  async function comesBack(away: string, host: Awaited<ReturnType<typeof restarted>>, world: World, notice: () => Promise<void> | void) {
    writeFiles(away, { 'new.toy': 'fn arrived {\n}\n' });
    assert.equal((await host.status()).indexer?.unwatched.length, 1, 'nothing watches it yet');
    assert.equal(isStale(await host.ask('code_find', { name: 'helper', repo: world.repo.dir })), false, 'the other one is watched');

    await notice();
    await eventually(async () => (await host.status()).indexer?.unwatched.length === 0, 'the worktree to be watched again');
    const found = await host.ask('code_find', { name: 'arrived', repo: away });
    assert.match(JSON.stringify(found.data), /new\.toy/, JSON.stringify(found.diagnostics));
    assert.equal(isStale(found), false);
  }

  it('moved back, the first question about it wakes it and is answered current', async (t) => {
    const { world, away } = await twoBuilt(t);
    fs.renameSync(away, `${away}.moved`);
    const host = await restarted(world);
    fs.renameSync(`${away}.moved`, away);
    writeFiles(away, { 'new.toy': 'fn arrived {\n}\n' });
    const found = await host.ask('code_find', { name: 'arrived', repo: away });
    assert.match(JSON.stringify(found.data), /new\.toy/, JSON.stringify(found.diagnostics));
    assert.equal(isStale(found), false);
    assert.deepEqual((await host.status()).indexer?.unwatched, []);
  });

  it('moved back, it is covered at the next idle tick', async (t) => {
    const { world, clock, away } = await twoBuilt(t);
    fs.renameSync(away, `${away}.moved`);
    const host = await restarted(world);
    fs.renameSync(`${away}.moved`, away);
    await comesBack(away, host, world, () => clock.advance(DEFAULT_INDEXER_CONFIG.idleReconcileIntervalMs));
  });

  it('pruned and added again, it is covered when git says the worktrees changed', async (t) => {
    const { world, away } = await twoBuilt(t);
    fs.rmSync(away, { recursive: true, force: true });
    const host = await restarted(world);
    await world.repo.git(['worktree', 'prune']);
    await world.repo.git(['worktree', 'add', '--detach', away, 'HEAD']);
    await comesBack(away, host, world, () => world.manual.emitWorktrees());
  });

  it('is named by status when it is the only one that was built', async (t) => {
    const world = await makeWorld(t);
    const away = await world.addWorktree('away');
    assert.equal((await world.ask('build', { repo: away })).ok, true);
    await world.host.close();
    fs.rmSync(away, { recursive: true, force: true });
    const host = await restarted(world);
    assert.deepEqual((await host.status()).indexer?.unwatched, [{ worktree: away, code: 'gone' }]);
  });

  it('is forgotten by a later Host once its folder has been gone longer than the grace period, with git left as it is', async (t) => {
    const { world, clock, away } = await twoBuilt(t);
    fs.rmSync(away, { recursive: true, force: true });
    const listed = () => world.repo.git(['worktree', 'list', '--porcelain']);
    const before = await listed();
    const stored = async (host: Awaited<ReturnType<typeof restarted>>) => (await host.status()).store.worktrees.map((each) => each.worktree);

    // The first Host after the folder went records since when; the period is the store's `gc.graceMs`, 24 hours.
    const first = await restarted(world);
    assert.deepEqual(await stored(first), [world.repo.dir, away].sort());
    await first.close();
    await clock.advance(24 * 60 * 60 * 1000 + 1);

    const later = await restarted(world);
    assert.deepEqual(await stored(later), [world.repo.dir]);
    assert.equal((await later.ask('code_find', { name: 'helper', repo: world.repo.dir })).ok, true);
    assert.equal(await listed(), before, 'nothing is pruned, unlocked or removed');
  });

  it('is forgotten once pruned, and a new worktree there is indexed at its first question', async (t) => {
    const { world, away } = await twoBuilt(t);
    fs.rmSync(away, { recursive: true, force: true });
    const host = await restarted(world);
    await world.repo.git(['worktree', 'prune']);
    world.manual.emitWorktrees();
    await eventually(async () => (await host.status()).indexer?.unwatched.length === 0, 'the pruned root to be forgotten');

    await world.repo.git(['worktree', 'add', '--detach', away, 'HEAD']);
    world.manual.emitWorktrees();
    await eventually(async () => {
      const reply = await host.ask('code_find', { name: 'helper', repo: away });
      assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
      return JSON.stringify(reply.data).includes('b.toy');
    }, 'the new worktree to be indexed (D-02)');
  });
});
