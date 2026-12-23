import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { readHostRecord, recordHostStart } from '../host-transport/index.ts';
import type { HostRecord, HostRecordPaths } from '../host-transport/index.ts';
import { makeTempDir } from '../test-kit/index.ts';
import { createHostExit } from './host-exit.ts';

const NOW = '2026-12-22T12:00:00.000Z';

/** A recorded host, and what its record said at the moment the fake lease was released. */
function world(t: TestContext) {
  const tmp = makeTempDir();
  t.after(() => tmp.cleanup());
  const dir = path.join(tmp.path, 'host');
  const paths: HostRecordPaths = { dir, hostRecord: path.join(dir, 'host.json') };
  recordHostStart(paths, { pid: 7, build: '1.0.0', now: '2026-12-22T10:00:00.000Z' });
  const steps: string[] = [];
  const released: (HostRecord | undefined)[] = [];
  let tells = 0;
  const exit = createHostExit({
    paths,
    pid: 7,
    clock: { now: () => Date.parse(NOW) },
    quiesce: () => {
      // A request that was in flight is answered while the host quiesces.
      tells += 1;
      steps.push('quiesce');
      return Promise.resolve();
    },
    tellsServed: () => tells,
    close: () => {
      steps.push('close');
      return Promise.resolve();
    },
    lease: {
      release: () => {
        steps.push('release');
        released.push(readHostRecord(paths));
      },
    },
  });
  return { exit, steps, released };
}

for (const reason of ['idle', 'signal', 'drain'] as const) {
  test(`an exit by ${reason} is recorded before the lease is released`, async (t) => {
    const { exit, steps, released } = world(t);
    await exit(reason);
    assert.deepEqual(steps, ['quiesce', 'close', 'release']);
    assert.deepEqual(released[0]?.exit, { at: NOW, reason, tells_served: 1 });
  });
}

test('the first reason is the one recorded, and the lease is released once', async (t) => {
  const { exit, steps, released } = world(t);
  await Promise.all([exit('drain'), exit('signal')]);
  await exit('idle');
  assert.deepEqual(steps, ['quiesce', 'close', 'release']);
  assert.equal(released[0]?.exit?.reason, 'drain');
});
