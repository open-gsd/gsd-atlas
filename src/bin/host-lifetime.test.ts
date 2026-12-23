import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import { FakeClock, makeTempDir } from '../test-kit/index.ts';
import { watchHostLifetime } from './host-lifetime.ts';
import type { HostLifetime } from './host-lifetime.ts';

interface World {
  readonly clock: FakeClock;
  readonly files: readonly [string, string];
  readonly lifetime: HostLifetime;
  expired(): number;
  tended(): number;
}

function world(t: TestContext): World {
  const tmp = makeTempDir();
  const files = [path.join(tmp.path, 'lease'), path.join(tmp.path, 'socket')] as const;
  for (const file of files) fs.writeFileSync(file, '');
  const clock = new FakeClock();
  let expired = 0;
  let tended = 0;
  const lifetime = watchHostLifetime({ clock, idleMs: 1_000, checkMs: 100, files, tend: () => void (tended += 1), expire: () => void (expired += 1) });
  t.after(() => {
    lifetime.stop();
    tmp.cleanup();
  });
  return { clock, files, lifetime, expired: () => expired, tended: () => tended };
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

  it('stop cancels the check', async (t) => {
    const w = world(t);
    w.lifetime.stop();
    await w.clock.advance(5_000);
    assert.equal(w.expired(), 0);
    assert.equal(w.clock.pending(), 0);
  });
});
