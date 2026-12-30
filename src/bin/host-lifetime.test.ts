import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import { loadUserConfig } from '../host/index.ts';
import { FakeClock, makeTempDir } from '../test-kit/index.ts';
import * as lifetimes from './host-lifetime.ts';
import { watchHostLifetime } from './host-lifetime.ts';
import type { HostLifetime } from './host-lifetime.ts';

interface World {
  readonly clock: FakeClock;
  readonly files: readonly [string, string];
  /** The user settings file, in a folder that holds nothing else the host watches. */
  readonly settings: string;
  readonly lifetime: HostLifetime;
  expired(): number;
  tended(): number;
}

/** `settings` is what the settings file holds when the watch starts; null: there is none. */
function world(t: TestContext, checkMs = 100, settings: string | null = '{}'): World {
  const tmp = makeTempDir();
  const files = [path.join(tmp.path, 'lease'), path.join(tmp.path, 'socket')] as const;
  for (const file of files) fs.writeFileSync(file, '');
  const config = path.join(tmp.path, 'config.json');
  if (settings !== null) fs.writeFileSync(config, settings);
  const clock = new FakeClock();
  let expired = 0;
  let tended = 0;
  const lifetime = watchHostLifetime({ clock, idleMs: 1_000, checkMs, files, settings: [config], tend: () => void (tended += 1), expire: () => void (expired += 1) });
  t.after(() => {
    lifetime.stop();
    tmp.cleanup();
  });
  return { clock, files, settings: config, lifetime, expired: () => expired, tended: () => tended };
}

describe('when the resident host ends on its own', () => {
  it('ends once after the idle time with no request', async (t) => {
    const w = world(t);
    await w.clock.advance(900);
    assert.equal(w.expired(), 0);
    await w.clock.advance(5_000);
    assert.equal(w.expired(), 1);
    assert.equal(w.clock.pending(), 0, 'nothing is left armed');
  });

  it('stays while a request is in flight, and counts the idle time from its end', async (t) => {
    const w = world(t);
    let finish = (): void => {};
    const work = w.lifetime.track(
      () =>
        new Promise<string>((resolve) => {
          finish = () => resolve('done');
        }),
    );
    await w.clock.advance(5_000);
    assert.equal(w.expired(), 0);
    finish();
    assert.equal(await work, 'done');
    await w.clock.advance(900);
    assert.equal(w.expired(), 0);
    await w.clock.advance(200);
    assert.equal(w.expired(), 1);
  });

  it('counts a request that failed as finished', async (t) => {
    const w = world(t);
    await assert.rejects(w.lifetime.track(() => Promise.reject(new Error('no'))), /no/);
    await w.clock.advance(1_100);
    assert.equal(w.expired(), 1);
  });

  it('ends when a file that makes it reachable is removed', async (t) => {
    const w = world(t);
    fs.rmSync(w.files[1]);
    await w.clock.advance(100);
    assert.equal(w.expired(), 1);
  });

  it('ends when a file that makes it reachable is replaced', async (t) => {
    const w = world(t);
    fs.writeFileSync(`${w.files[0]}.new`, '');
    fs.renameSync(`${w.files[0]}.new`, w.files[0]);
    await w.clock.advance(100);
    assert.equal(w.expired(), 1);
  });

  it('tends the host at every look it survives, and not once it has lost a file', async (t) => {
    const w = world(t);
    await w.clock.advance(300);
    assert.equal(w.tended(), 3);
    fs.rmSync(w.files[0]);
    await w.clock.advance(1_000);
    assert.deepEqual([w.tended(), w.expired()], [3, 1]);
  });

  it('stays while a client holds it, however long no request comes', async (t) => {
    const w = world(t);
    w.lifetime.hold();
    await w.clock.advance(5_000);
    assert.equal(w.expired(), 0);
  });

  it('counts the idle time from the release: one millisecond short of it stays, the full time ends', async (t) => {
    // A look every millisecond, so that the host's answer at each one can be seen.
    const w = world(t, 1);
    const release = w.lifetime.hold();
    await w.clock.advance(5_000);
    release();
    await w.clock.advance(999);
    assert.equal(w.expired(), 0);
    await w.clock.advance(1);
    assert.equal(w.expired(), 1);
  });

  it('stays at a look that finds a holder, also when the idle time is reached at that moment', async (t) => {
    const w = world(t, 1);
    await w.clock.advance(999);
    w.lifetime.hold();
    await w.clock.advance(1);
    assert.equal(w.expired(), 0);
  });

  for (const order of [
    [0, 1],
    [1, 0],
  ] as const) {
    it(`with two holders counts as idle only after both have gone, holder ${String(order[0] + 1)} first, and a release counts once`, async (t) => {
      const w = world(t);
      const releases = [w.lifetime.hold(), w.lifetime.hold()];
      releases[order[0]]?.();
      releases[order[0]]?.();
      await w.clock.advance(5_000);
      assert.equal(w.expired(), 0);
      releases[order[1]]?.();
      await w.clock.advance(1_000);
      assert.equal(w.expired(), 1);
    });
  }

  it('ends when a file that makes it reachable is removed, although it is held', async (t) => {
    const w = world(t);
    w.lifetime.hold();
    fs.rmSync(w.files[1]);
    await w.clock.advance(100);
    assert.equal(w.expired(), 1);
  });

  it('stop cancels the check', async (t) => {
    const w = world(t);
    w.lifetime.stop();
    await w.clock.advance(5_000);
    assert.equal(w.expired(), 0);
    assert.equal(w.clock.pending(), 0);
  });
});

describe('when the settings of the resident host change', () => {
  const CHANGED = '{ "host": { "hookPort": 21001 } }';

  it('a changed settings file ends the host once nothing is in flight', async (t) => {
    const w = world(t);
    fs.writeFileSync(w.settings, CHANGED);
    await w.clock.advance(100);
    assert.equal(w.expired(), 1);
    assert.equal(w.clock.pending(), 0, 'nothing is left armed');
  });

  it('waits for the request in flight to end', async (t) => {
    const w = world(t);
    let finish = (): void => {};
    const work = w.lifetime.track(() => new Promise<void>((resolve) => (finish = resolve)));
    fs.writeFileSync(w.settings, CHANGED);
    await w.clock.advance(5_000);
    assert.equal(w.expired(), 0);
    finish();
    await work;
    await w.clock.advance(100);
    assert.equal(w.expired(), 1);
  });

  it('stays while a client holds it, and ends at the first look after the last has gone and nothing is in flight', async (t) => {
    const w = world(t);
    const releases = [w.lifetime.hold(), w.lifetime.hold()];
    fs.writeFileSync(w.settings, CHANGED);
    await w.clock.advance(5_000);
    assert.equal(w.expired(), 0);
    assert.equal(w.tended(), 50, 'it is tended at each look, as before the change');
    releases[0]?.();
    await w.clock.advance(100);
    assert.equal(w.expired(), 0, 'one holder is left');
    let finish = (): void => {};
    const work = w.lifetime.track(() => new Promise<void>((resolve) => (finish = resolve)));
    releases[1]?.();
    await w.clock.advance(5_000);
    assert.equal(w.expired(), 0, 'a request is in flight');
    finish();
    await work;
    // One look, far short of the idle time.
    await w.clock.advance(100);
    assert.equal(w.expired(), 1);
  });

  it('stays when the file is written again with the same bytes', async (t) => {
    const w = world(t);
    fs.writeFileSync(`${w.settings}.new`, '{}');
    fs.renameSync(`${w.settings}.new`, w.settings);
    await w.clock.advance(500);
    assert.equal(w.expired(), 0);
  });

  it('counts a deleted file as a change', async (t) => {
    const w = world(t);
    fs.rmSync(w.settings);
    await w.clock.advance(100);
    assert.equal(w.expired(), 1);
  });

  it('counts a created file as a change', async (t) => {
    const w = world(t, 100, null);
    await w.clock.advance(500);
    assert.equal(w.expired(), 0);
    fs.writeFileSync(w.settings, CHANGED);
    await w.clock.advance(100);
    assert.equal(w.expired(), 1);
  });

  it('ends once for a file that is not valid: the next host reads the defaults, warns and stays', async (t) => {
    const w = world(t);
    fs.writeFileSync(w.settings, '{ not json');
    // Short of the idle time, so only the change can end it.
    await w.clock.advance(500);
    assert.equal(w.expired(), 1);

    const loaded = loadUserConfig(path.dirname(w.settings), {});
    assert.deepEqual(loaded.config, {});
    assert.deepEqual(loaded.diagnostics.map((each) => each.code), ['user_config_ignored']);
    const next = world(t, 100, '{ not json');
    await next.clock.advance(900);
    assert.equal(next.expired(), 0);
  });

  it('counts a change made between the read of the settings and the start of the watch', async (t) => {
    const w = world(t);
    w.lifetime.stop();
    const settingsRead = lifetimes.settingsDigests([w.settings]);
    fs.writeFileSync(w.settings, CHANGED);
    const clock = new FakeClock();
    let expired = 0;
    const late = watchHostLifetime({ clock, idleMs: 1_000, checkMs: 100, files: w.files, settings: [w.settings], settingsRead, expire: () => void (expired += 1) });
    t.after(() => late.stop());
    await clock.advance(100);
    assert.equal(expired, 1);
  });
});
