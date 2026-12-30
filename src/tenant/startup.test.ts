import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import { DEFAULT_INDEXER_CONFIG, IndexerError } from '../indexer/index.ts';
import { FakeClock, realPath } from '../test-kit/index.ts';
import { DEFAULT_TENANT_TUNING } from './index.ts';
import type { Tenant } from './index.ts';
import type { FactStore, Reader } from '../fact-store/index.ts';
import {
  buildOk,
  captureStore,
  countingClock,
  eventually,
  find,
  makeCompilerWorld,
  makeTenantWorld,
  request,
  scriptedIndexers,
  settle,
  within,
} from './harness.test.ts';
import type { TenantWorld } from './harness.test.ts';

const DEADLINE = DEFAULT_TENANT_TUNING.startupReconcileDeadlineMs;

/** A repository whose store already indexes its worktree: a first tenant built it and went away. */
async function indexedWorld(t: TestContext): Promise<TenantWorld> {
  const world = await makeTenantWorld(t);
  const first = await world.open();
  await buildOk(first, world.repo);
  await first.close();
  return world;
}

const reconciling = (reply: { readonly degraded?: readonly string[] }): boolean => reply.degraded?.includes('reconciling') ?? false;

/** Wait until the scripted Indexer has been asked to start. */
const started = (scripted: ReturnType<typeof scriptedIndexers>) =>
  eventually(() => scripted.made[0]?.starts.length === 1, 'the start-up Indexer to be started');

/** A call that, once armed, has done its read and then stays open until it is released. */
function hold() {
  let armed = false;
  let entered = (): void => {};
  let release = (): void => {};
  const inside = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    inside,
    arm: () => {
      armed = true;
    },
    release: () => release(),
    async after<T>(work: Promise<T>): Promise<T> {
      const value = await work;
      if (armed) {
        entered();
        await gate;
      }
      return value;
    },
  };
}

/** `reader` with every read held by `held`: what it read is from before whatever happens while it is held. */
const heldReader = (reader: Reader, held: ReturnType<typeof hold>): Reader =>
  new Proxy(reader, {
    get(target, key, receiver) {
      const member: unknown = Reflect.get(target, key, receiver);
      if (typeof member !== 'function') return member;
      return (...args: unknown[]): unknown => {
        const result: unknown = Reflect.apply(member, target, args);
        return result instanceof Promise ? held.after(result) : result;
      };
    },
  });

describe('start-up Reconcile deadline', () => {
  it('opening a tenant wakes no worktree; Host.warm and src/host/warm.ts open no tenant and call no use', async (t) => {
    const { open } = await indexedWorld(t);
    const scripted = scriptedIndexers({ start: 'now' });
    const tenant = await open({ indexerFactory: scripted.factory });
    await eventually(async () => (await tenant.status()).startup === 'ready', 'start-up to be ready');
    await settle(20);
    assert.deepEqual(scripted.made[0]?.starts, [[]]);
    assert.deepEqual(scripted.made[0]?.attaches, []);
  });

  it('reconciling: the first request waits for the approved deadline, then is answered degraded; the code stays until start settles', async (t) => {
    const { repo, open } = await indexedWorld(t);
    const fake = new FakeClock(1_000_000);
    const clock = countingClock(fake);
    const scripted = scriptedIndexers();
    const tenant = await open({ clock, indexerFactory: scripted.factory });
    assert.equal((await tenant.status()).startup, 'pending');
    await started(scripted);
    assert.deepEqual(scripted.made[0]?.starts[0], [], 'the start covers no worktree');

    let settled = false;
    const first = tenant.handle(find('helper', repo.dir), repo.dir).then((reply) => {
      settled = true;
      return reply;
    });
    await eventually(() => clock.activeDelays().includes(DEADLINE), 'the wait to be a Clock.after timer of the approved length');
    assert.equal(settled, false, 'the answer waits while start is pending and the deadline has not passed');

    await fake.advance(DEADLINE);
    const answer = await within(first, 'the first answer');
    assert.equal(answer.ok, true, JSON.stringify(answer.diagnostics));
    assert.ok(reconciling(answer), 'the answer says the index is still catching up');

    // A second request while start is still pending does not wait again.
    const second = await within(tenant.handle(find('helper', repo.dir), repo.dir), 'the second answer');
    assert.ok(reconciling(second));
    assert.equal(clock.activeDelays().filter((ms) => ms === DEADLINE).length, 0);

    scripted.releaseStart();
    await eventually(async () => (await tenant.status()).startup === 'ready', 'start-up to be ready');
    assert.deepEqual(scripted.made[0]?.attaches, [repo.dir], 'the worktree asked about was woken, once');
    const third = await tenant.handle(find('helper', repo.dir), repo.dir);
    assert.equal(third.ok, true);
    assert.equal(reconciling(third), false, 'reconciling ends with the start-up');
  });

  it('a question that read the store while start was pending says reconciling, though start settles before it returns', async (t) => {
    const { repo, open } = await indexedWorld(t);
    const fake = new FakeClock(1_000_000);
    const clock = countingClock(fake);
    const scripted = scriptedIndexers();
    const held = hold();
    const capture = captureStore((store): FactStore => ({ ...store, at: (worktree) => heldReader(store.at(worktree), held) }));
    const tenant = await open({ clock, indexerFactory: scripted.factory, openStore: capture.open });
    await started(scripted);

    held.arm();
    const asked = tenant.handle(find('helper', repo.dir), repo.dir);
    await eventually(() => clock.activeDelays().includes(DEADLINE), 'the request to wait with the deadline');
    await fake.advance(DEADLINE);
    await within(held.inside, 'the query to read the store');
    scripted.releaseStart();
    await eventually(async () => (await tenant.status()).startup === 'ready', 'start-up to be ready');
    held.release();

    const answer = await within(asked, 'the held answer');
    assert.equal(answer.ok, true, JSON.stringify(answer.diagnostics));
    assert.ok(reconciling(answer), 'what was read before the start-up ended may lag the working tree');
  });

  it('a status that read the store while start was pending says pending, though start settles before it returns', async (t) => {
    const { open } = await indexedWorld(t);
    const scripted = scriptedIndexers();
    const held = hold();
    const capture = captureStore((store): FactStore => ({ ...store, status: () => held.after(store.status()) }));
    const tenant = await open({ indexerFactory: scripted.factory, openStore: capture.open });
    await started(scripted);

    held.arm();
    const asked = tenant.status();
    await within(held.inside, 'the store to be read');
    scripted.releaseStart();
    await settle();
    held.release();

    assert.equal((await within(asked, 'the held status')).startup, 'pending', 'the counts beside it are from before the end');
    assert.equal((await tenant.status()).startup, 'ready');
  });

  it('no idle round starts while start is pending, so the writer slot is left to the Indexer', async (t) => {
    const { repo, open } = await indexedWorld(t);
    const fake = new FakeClock(1_000_000);
    const clock = countingClock(fake);
    const scripted = scriptedIndexers();
    let slotTaken = 0;
    let collected = 0;
    const capture = captureStore((store): FactStore => ({
      ...store,
      maintain: (...args) => {
        slotTaken += 1;
        return store.maintain(...args);
      },
      collect: (...args) => {
        collected += 1;
        return store.collect(...args);
      },
    }));
    const tenant = await open({ clock, indexerFactory: scripted.factory, openStore: capture.open });
    await started(scripted);
    const asked = tenant.handle(find('helper', repo.dir), repo.dir);
    await eventually(() => clock.activeDelays().includes(DEADLINE), 'the request to wait with the deadline');
    await fake.advance(DEADLINE);
    await within(asked, 'the answer');
    await fake.advance(DEFAULT_TENANT_TUNING.idleAfterMs);
    assert.ok(clock.activeDelays().includes(DEFAULT_TENANT_TUNING.idleAfterMs), 'the round is asked for again, not started');
    await settle(20);
    assert.equal(slotTaken, 0, 'store.maintain takes the writer slot, which the start-up Indexer is about to take');
    assert.equal(collected, 0, 'no upkeep beside the start-up');

    scripted.releaseStart();
    await eventually(async () => (await tenant.status()).startup === 'ready', 'start-up to be ready');
    await fake.advance(DEFAULT_TENANT_TUNING.idleAfterMs);
    await eventually(async () => (await tenant.status()).idle.rounds === 1, 'the idle round to finish');
    assert.ok(slotTaken > 0, 'a settled start-up no longer holds the round back');
  });

  it('start finishing first answers without reconciling and cancels the deadline timer', async (t) => {
    const { repo, open } = await indexedWorld(t);
    const clock = countingClock(new FakeClock(1_000_000));
    const scripted = scriptedIndexers();
    const tenant = await open({ clock, indexerFactory: scripted.factory });
    await started(scripted);

    const pending = tenant.handle(find('helper', repo.dir), repo.dir);
    await eventually(() => clock.activeDelays().includes(DEADLINE), 'the request to wait with the deadline');
    scripted.releaseStart();
    const answer = await within(pending, 'the answer');
    assert.equal(answer.ok, true);
    assert.equal(reconciling(answer), false);
    assert.equal(clock.activeDelays().includes(DEADLINE), false, 'the cancelled timer leaves nothing pending');
  });

  it('a repository with no indexed worktree starts no Indexer, answers not_indexed at once and arms no deadline', async (t) => {
    const { repo, open } = await makeTenantWorld(t);
    const clock = countingClock(new FakeClock(1_000_000));
    const scripted = scriptedIndexers();
    const tenant = await open({ clock, indexerFactory: scripted.factory });
    assert.equal((await tenant.status()).startup, 'none');
    const answer = await within(tenant.handle(find('helper', repo.dir), repo.dir), 'the answer');
    assert.deepEqual(
      answer.diagnostics.map((d) => d.code),
      ['not_indexed'],
    );
    assert.equal(scripted.made.length, 0, 'no Indexer was even created');
    assert.equal(clock.armed.includes(DEADLINE), false);
  });

  it('after a build the worktree is attached and later answers carry no reconciling', async (t) => {
    const { repo, open } = await makeTenantWorld(t);
    const clock = countingClock(new FakeClock(1_000_000));
    const tenant = await open({ clock });
    assert.equal((await tenant.status()).startup, 'none');
    await buildOk(tenant, repo);
    const answer = await within(tenant.handle(find('helper', repo.dir), repo.dir), 'the answer');
    assert.equal(answer.ok, true, JSON.stringify(answer.diagnostics));
    assert.equal(reconciling(answer), false);
    assert.equal(clock.armed.includes(DEADLINE), false);
  });

  it('a start that rejects is told: its answers may be out of date, and status says it failed', async (t) => {
    const { repo, open } = await indexedWorld(t);
    const clock = countingClock(new FakeClock(1_000_000));
    const scripted = scriptedIndexers();
    const tenant = await open({ clock, indexerFactory: scripted.factory });
    await started(scripted);

    const pending = tenant.handle(find('helper', repo.dir), repo.dir);
    scripted.releaseStart(new IndexerError('lease_held', 'another holder has the writer'));
    const answer = await within(pending, 'the answer');
    assert.equal(answer.ok, true, 'the answer is served from the store');
    assert.equal(reconciling(answer), false);
    assert.ok(answer.degraded?.includes('stale'), 'nothing watches the worktree, so the answer may be behind');
    const status = await tenant.status();
    assert.equal(status.startup, 'failed');
    assert.equal(status.startError, 'lease_held');
    assert.ok((await tenant.handle(find('helper', repo.dir), repo.dir)).degraded?.includes('stale'), 'and so may the next one');

    // A build reads the worktree and watches it from then on.
    await buildOk(tenant, repo);
    assert.equal((await tenant.handle(find('helper', repo.dir), repo.dir)).degraded?.includes('stale') ?? false, false);
  });

  it('close while the start-up is pending and an answer waits leaves no timer', async (t) => {
    const { repo, open } = await indexedWorld(t);
    const clock = countingClock(new FakeClock(1_000_000));
    const scripted = scriptedIndexers();
    const tenant: Tenant = await open({ clock, indexerFactory: scripted.factory });
    await started(scripted);
    const pending = tenant.handle(find('helper', repo.dir), repo.dir);
    await settle();
    await within(tenant.close(), 'close');
    await within(pending, 'the waiting answer');
    assert.equal(clock.active(), 0, 'no deadline, metrics or idle timer survives close');
  });
});

describe('start-up with a worktree git cannot read', () => {
  const stale = (reply: { readonly degraded?: readonly string[] }): boolean => reply.degraded?.includes('stale') ?? false;

  it('says stale for that one only, and watches it again at an idle tick once it is repaired', async (t) => {
    const { repo, tmp, open } = await makeTenantWorld(t);
    const where = path.join(tmp.path, 'wt-other');
    await repo.git(['worktree', 'add', '-b', 'other', where]);
    const other = realPath(where);
    const first = await open();
    for (const root of [repo.dir, other]) assert.equal((await first.build(root)).ok, true);
    await first.close();

    const index = path.join(repo.dir, '.git', 'worktrees', 'wt-other', 'index');
    const kept = fs.readFileSync(index);
    fs.writeFileSync(index, 'not an index\n');
    for (const root of [repo.dir, other]) fs.writeFileSync(path.join(root, 'new.toy'), 'fn arrived {\n}\n');

    const clock = new FakeClock(1_000_000);
    const tenant = await open({ clock });
    await eventually(async () => (await tenant.status()).startup !== 'pending', 'the start-up to settle');
    assert.equal((await tenant.status()).startup, 'ready');

    const healthy = await tenant.handle(find('arrived', repo.dir), repo.dir);
    assert.match(JSON.stringify(healthy.data), /new\.toy/);
    assert.equal(stale(healthy), false);
    assert.equal(stale(await tenant.handle(find('helper', other), other)), true, 'nothing watches it');

    fs.writeFileSync(index, kept);
    await clock.advance(DEFAULT_INDEXER_CONFIG.idleReconcileIntervalMs);
    await eventually(async () => {
      const reply = await tenant.handle(find('arrived', other), other);
      return JSON.stringify(reply.data).includes('new.toy') && !stale(reply);
    }, 'the worktree to be watched again');
    assert.deepEqual((await tenant.status()).indexer?.unwatched, []);
  });

  it('clears all of it with the retry when the only worktree could not be read', async (t) => {
    const { repo, open } = await indexedWorld(t);
    const index = path.join(repo.dir, '.git', 'index');
    const kept = fs.readFileSync(index);
    fs.writeFileSync(index, 'not an index\n');
    fs.writeFileSync(path.join(repo.dir, 'new.toy'), 'fn arrived {\n}\n');

    const clock = new FakeClock(1_000_000);
    const tenant = await open({ clock });
    await eventually(async () => (await tenant.status()).startup !== 'pending', 'the start-up to settle');
    assert.equal(stale(await tenant.handle(find('helper', repo.dir), repo.dir)), true, 'nothing watches it');
    assert.deepEqual((await tenant.status()).indexer?.unwatched, [{ worktree: repo.dir, code: 'git_failed' }]);

    fs.writeFileSync(index, kept);
    await clock.advance(DEFAULT_INDEXER_CONFIG.idleReconcileIntervalMs);
    await eventually(async () => (await tenant.status()).indexer?.unwatched.length === 0, 'the retry to succeed');
    const reply = await tenant.handle(find('arrived', repo.dir), repo.dir);
    assert.match(JSON.stringify(reply.data), /new\.toy/);
    assert.equal(stale(reply), false);
    const status = await tenant.status();
    assert.equal(status.startup, 'ready');
    assert.equal(status.startError, undefined);
  });

  it('marks an awake worktree stale and names it in status while git cannot read it, and no other one', async (t) => {
    const { repo, tmp, open } = await makeTenantWorld(t);
    const where = path.join(tmp.path, 'wt-other');
    await repo.git(['worktree', 'add', '-b', 'other', where]);
    const other = realPath(where);
    const first = await open();
    for (const root of [repo.dir, other]) assert.equal((await first.build(root)).ok, true);
    await first.close();

    const clock = new FakeClock(1_000_000);
    const tenant = await open({ clock });
    await eventually(async () => (await tenant.status()).startup !== 'pending', 'the start-up to settle');
    const asked = async (root: string): Promise<boolean> => stale(await tenant.handle(find('helper', root), root));
    const reasonOf = async (root: string): Promise<string | undefined> => {
      const reply = await tenant.handle(request('atlas_status', {}), repo.dir);
      const { states } = reply.data as { states: readonly { worktree: string; state: string; reason: string }[] };
      const found = states.find((each) => each.worktree === root);
      return found === undefined ? undefined : `${found.state} ${found.reason}`;
    };
    for (const root of [repo.dir, other]) assert.equal(await asked(root), false);
    assert.equal(await reasonOf(other), 'awake requested');

    const index = path.join(repo.dir, '.git', 'worktrees', 'wt-other', 'index');
    const kept = fs.readFileSync(index);
    fs.writeFileSync(index, 'not an index\n');
    // The manual source tells of no edit, so only the mark says that the answer may be old.
    fs.writeFileSync(path.join(other, 'new.toy'), 'fn arrived {\n}\n');
    await clock.advance(DEFAULT_INDEXER_CONFIG.idleReconcileIntervalMs);
    await eventually(() => asked(other), 'the answers to be marked stale');

    assert.equal(await reasonOf(other), 'awake git_unreadable');
    assert.equal(await asked(repo.dir), false);
    assert.equal(await reasonOf(repo.dir), 'awake requested');

    fs.writeFileSync(index, kept);
    await clock.advance(DEFAULT_INDEXER_CONFIG.idleReconcileIntervalMs);
    await eventually(async () => !(await asked(other)), 'the mark to clear');
    assert.equal(await reasonOf(other), 'awake requested');
    assert.match(JSON.stringify((await tenant.handle(find('arrived', other), other)).data), /new\.toy/);
  });
});

describe('one worktree wakes while another is asked about', () => {
  it('the wake of another worktree does not mark an answer reconciling', async (t) => {
    const { repo, tmp, open } = await makeTenantWorld(t);
    const where = path.join(tmp.path, 'wt-slow');
    await repo.git(['worktree', 'add', '-b', 'slow', where]);
    const slow = realPath(where);
    const first = await open();
    for (const root of [repo.dir, slow]) assert.equal((await first.build(root)).ok, true);
    await first.close();

    const clock = new FakeClock(1_000_000);
    const scripted = scriptedIndexers({ start: 'now' });
    let release = (): void => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tenant = await open({
      clock,
      indexerFactory: (deps) => {
        const indexer = scripted.factory(deps);
        const attach = indexer.attach.bind(indexer) as (root: string) => Promise<void>;
        return Object.assign(indexer, { attach: (root: string) => (root === slow ? held : attach(root)) });
      },
    });

    // Past the start: what follows is the wait for a wake alone, the 2,000 ms of D-05.
    await eventually(async () => (await tenant.status()).startup === 'ready', 'start-up to be ready');
    try {
      const waiting = tenant.handle(find('helper', slow), slow);
      const other = await within(tenant.handle(find('helper', repo.dir), repo.dir), 'the answer about the other worktree');
      assert.equal(other.ok, true, JSON.stringify(other.diagnostics));
      assert.equal(reconciling(other), false);

      await eventually(async () => (await tenant.status()).startup === 'pending', 'the wake to be under way');
      await clock.advance(DEFAULT_TENANT_TUNING.wakeWaitMs);
      assert.ok(reconciling(await within(waiting, 'the answer that waited for its own wake')));
    } finally {
      // Also when an assertion failed: close waits for every wake.
      release();
    }
  });
});

/** Whether `check` holds after moving the clock by `step` again and again, within a few seconds of real time. */
async function reached(clock: FakeClock, step: number, check: () => boolean): Promise<boolean> {
  const until = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > until) return false;
    await clock.advance(step);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return true;
}

describe('a worktree that falls asleep, and a compiler on need (D-03, D-05)', () => {
  it('a question that needs no compiler starts none', async (t) => {
    const world = await makeCompilerWorld(t);
    const [first, second] = world.roots;
    const host = await world.host({ tuning: { idleAfterMs: 2 ** 30, warmStart: false } });

    assert.equal((await host.find(second)).ok, true);
    await settle(20);
    assert.deepEqual([host.starts(first), host.starts(second)], [0, 0], 'find in a sleeping worktree');

    assert.equal((await host.refs(second)).ok, true);
    assert.deepEqual([host.starts(first), host.starts(second)], [0, 1], 'refs starts one for its own worktree only');

    assert.equal(await host.fallsAsleep(second), true, 'it falls asleep, and its compiler ends');
    assert.equal((await host.find(second)).ok, true);
    await settle(20);
    assert.deepEqual([host.starts(second), host.compilers(second)], [1, 0], 'find wakes it without a compiler');
  });

  it('sleep and wake in a loop leave the number of watchers and compilers unchanged', async (t) => {
    const world = await makeCompilerWorld(t);
    const second = world.roots[1];
    const host = await world.host({ tuning: { idleAfterMs: 2 ** 30, warmStart: false } });
    const counts: Array<readonly number[]> = [];
    for (let turn = 0; turn < 3; turn += 1) {
      // A new file each turn, so that the compiler is needed again.
      fs.writeFileSync(path.join(second, 'src', `turn${String(turn)}.ts`), "import { compute } from './lib';\ncompute(2);\n");
      assert.equal((await host.refs(second)).ok, true);
      const awake = [world.manual.subscriptions(), host.compilers(second)];
      assert.equal(await host.fallsAsleep(second), true, `it falls asleep in turn ${String(turn)}`);
      counts.push([...awake, world.manual.subscriptions(), host.compilers(second)]);
    }
    assert.deepEqual(counts, [
      [1, 1, 0, 0],
      [1, 1, 0, 0],
      [1, 1, 0, 0],
    ]);
  });

  it('an answer given before the wake settled says reconciling, and the next one after it does not', async (t) => {
    const { repo, open } = await indexedWorld(t);
    const fake = new FakeClock(1_000_000);
    const clock = countingClock(fake);
    const scripted = scriptedIndexers({ start: 'now' });
    let gate = Promise.resolve();
    const detached: string[] = [];
    const tenant = await open({
      clock,
      indexerFactory: (deps) => {
        const indexer = scripted.factory(deps);
        const attach = indexer.attach.bind(indexer) as (root: string) => Promise<void>;
        return Object.assign(indexer, {
          attach: (root: string) => gate.then(() => attach(root)),
          detach: (root: string) => (detached.push(root), Promise.resolve()),
        });
      },
      tuning: { idleAfterMs: 2 ** 30 },
    });
    await eventually(async () => (await tenant.status()).startup === 'ready', 'start-up to be ready');
    assert.equal(reconciling(await within(tenant.handle(find('helper', repo.dir), repo.dir), 'the first answer')), false);

    await fake.advance(DEFAULT_TENANT_TUNING.worktreeSleepAfterMs);
    assert.equal(await reached(fake, 60_000, () => detached.length === 1), true, 'the worktree falls asleep');

    let release = (): void => {};
    gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      let settled = false;
      const waiting = tenant.handle(find('helper', repo.dir), repo.dir).then((reply) => {
        settled = true;
        return reply;
      });
      await eventually(() => clock.activeDelays().includes(DEFAULT_TENANT_TUNING.wakeWaitMs), 'the wait to be armed');
      await fake.advance(DEFAULT_TENANT_TUNING.wakeWaitMs - 1);
      await settle();
      assert.equal(settled, false, 'it waits the 2,000 ms of D-05');
      await fake.advance(1);
      assert.equal(reconciling(await within(waiting, 'the answer that waited')), true);
    } finally {
      release();
    }
    // `pending` covers a wake that runs.
    await eventually(async () => (await tenant.status()).startup === 'ready', 'the wake to end');
    assert.equal(reconciling(await within(tenant.handle(find('helper', repo.dir), repo.dir), 'the next answer')), false);
  });

  it('no worktree falls asleep while a request or a build of it is in flight', async (t) => {
    const { repo, open } = await indexedWorld(t);
    const fake = new FakeClock(1_000_000);
    const clock = countingClock(fake);
    const scripted = scriptedIndexers({ start: 'now' });
    const detached: string[] = [];
    let buildGate = Promise.resolve();
    const held = hold();
    const capture = captureStore((store): FactStore => ({ ...store, at: (worktree) => heldReader(store.at(worktree), held) }));
    const tenant = await open({
      clock,
      openStore: capture.open,
      indexerFactory: (deps) => {
        const indexer = scripted.factory(deps);
        const build = indexer.build.bind(indexer);
        return Object.assign(indexer, {
          build: (root: string) => buildGate.then(() => build(root)),
          detach: (root: string) => (detached.push(root), Promise.resolve()),
        });
      },
      tuning: { idleAfterMs: 2 ** 30 },
    });
    await eventually(async () => (await tenant.status()).startup === 'ready', 'start-up to be ready');
    const later = async (): Promise<void> => {
      await fake.advance(2 * DEFAULT_TENANT_TUNING.worktreeSleepAfterMs);
      await new Promise((resolve) => setTimeout(resolve, 100));
    };

    held.arm();
    const asked = tenant.handle(find('helper', repo.dir), repo.dir);
    await within(held.inside, 'the query to read the store');
    await later();
    await later();
    assert.deepEqual(detached, [], 'a request is in flight');
    held.release();
    assert.equal((await within(asked, 'the held answer')).ok, true);

    let release = (): void => {};
    buildGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const building = tenant.build(repo.dir);
    await settle(20);
    await later();
    await later();
    assert.deepEqual(detached, [], 'a build is in flight');
    release();
    assert.equal((await within(building, 'the build')).ok, true);

    assert.equal(await reached(fake, DEFAULT_TENANT_TUNING.worktreeSleepAfterMs, () => detached.length === 1), true, 'it falls asleep once nothing runs in it');
  });

  it('sleep keeps the stored overlay, the stored compiler answers and the metrics', async (t) => {
    const world = await makeCompilerWorld(t);
    const second = world.roots[1];
    // The Indexer's own regular check is put out of the way: only the sleep runs while the clock moves.
    const host = await world.host({ indexer: { idleReconcileIntervalMs: 2 ** 30 } });
    const before = await host.refs(second);
    assert.equal(before.ok, true, JSON.stringify(before.diagnostics));
    await host.tenant.statusEnvelope(1000);
    await host.advance(5 * 60_000);
    await settle(50);

    /** Every file of the store and what it holds. */
    const stored = (): Record<string, string> => {
      const files: Record<string, string> = {};
      const walk = (folder: string): void => {
        for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
          const full = path.join(folder, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (!entry.name.endsWith('-shm')) files[path.relative(world.storeDir, full)] = fs.readFileSync(full).toString('base64');
        }
      };
      walk(world.storeDir);
      return files;
    };
    const kept = stored();
    const overlays = (await host.tenant.status()).store.worktrees;

    assert.equal(await host.fallsAsleep(second), true, 'it falls asleep');
    assert.deepEqual(stored(), kept, 'byte for byte');
    assert.deepEqual((await host.tenant.status()).store.worktrees, overlays);
    assert.equal(host.clock.activeDelays().includes(60_000), false, 'nobody is awake, so no check of its own is armed');

    const starts = host.starts(second);
    assert.deepEqual((await host.refs(second)).data, before.data, 'the same answer');
    assert.equal(host.starts(second), starts, 'from the stored compiler answers');
  });
});
