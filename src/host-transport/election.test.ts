/** How a client waits while another process is becoming the host: jittered pauses, a limit, and taking over. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Clock } from '../facts/index.ts';
import { makeTempDir } from '../test-kit/index.ts';
import { connectOrElect, electHost } from './election.ts';
import type { Hello } from './election.ts';
import { hostPaths } from './paths.ts';
import type { HostPaths } from './paths.ts';

const HELLO: Hello = { protocol: 1, build: 'test', pid: 1 };

/** A fake clock whose sleeps return at once and are recorded. `onSleep` runs during each pause. */
function recordingClock(onSleep: (sleeps: number) => Promise<void> = async () => {}): Clock & { readonly sleeps: number[] } {
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => 0,
    sleep: async (ms) => {
      sleeps.push(ms);
      await onSleep(sleeps.length);
    },
    after: () => () => {},
  };
}

/** Host paths whose lease this test holds, as a host that has not begun serving would. */
async function withHeldLease(run: (paths: HostPaths, release: () => Promise<void>) => Promise<void>): Promise<void> {
  const tmp = makeTempDir();
  const paths = hostPaths({ cacheRoot: tmp.path, majorVersion: 1, platform: process.platform, tmpDir: tmp.path });
  const holder = await electHost(paths, { version: 'holder' });
  if (holder.role !== 'host') throw new Error('the test could not take the lease');
  try {
    await run(paths, () => holder.lease.release());
  } finally {
    await holder.lease.release();
    tmp.cleanup();
  }
}

describe('connectOrElect', () => {
  it('gives up as unreachable after the configured tries, pausing with jitter between the bounds', async () => {
    await withHeldLease(async (paths) => {
      const clock = recordingClock();
      const draws = [0, 0.5, 0.999];
      let hellos = 0;

      const result = await connectOrElect(paths, {
        version: 'client',
        clock,
        random: () => draws[clock.sleeps.length % draws.length] ?? 0,
        tries: 4,
        delayMinMs: 100,
        delayMaxMs: 200,
        hello: async () => {
          hellos += 1;
          return undefined;
        },
      });

      assert.equal(result.role, 'unreachable');
      if (result.role === 'unreachable') {
        assert.match(result.reason, /4 tries/);
        assert.match(result.reason, /starting, or stopping once its last requests, such as a build, have ended/);
      }
      assert.equal(hellos, 4);
      assert.deepStrictEqual(clock.sleeps.map(Math.round), [100, 150, 200]);
    });
  });

  it('pauses before asking again, and joins the host once it answers', async () => {
    await withHeldLease(async (paths) => {
      const clock = recordingClock();
      const asked: number[] = [];

      const result = await connectOrElect(paths, {
        version: 'client',
        clock,
        hello: async () => {
          asked.push(clock.sleeps.length);
          return asked.length < 3 ? undefined : HELLO;
        },
      });

      assert.deepStrictEqual(result, { role: 'client', hello: HELLO });
      assert.deepStrictEqual(asked, [0, 1, 2], 'one pause between two asks, never a tight loop');
      assert.ok(clock.sleeps.every((ms) => ms > 0));
    });
  });

  it('takes over when the holder of the lease goes away without serving', async () => {
    await withHeldLease(async (paths, release) => {
      const clock = recordingClock(async (pauses) => {
        if (pauses === 2) await release();
      });

      const result = await connectOrElect(paths, { version: 'client', clock, hello: async () => undefined });

      assert.equal(result.role, 'host');
      assert.equal(clock.sleeps.length, 2);
      if (result.role === 'host') await result.lease.release();
    });
  });
});
