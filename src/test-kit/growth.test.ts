/** The growth check itself, over work whose cost is written down and not measured, so that no machine can change it. */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { assertLinearGrowth } from './growth.ts';

/** A meter that the work moves on by what it says it cost. */
function counted(cost: (size: number) => number): { run: (size: number) => void; meter: () => number; sizes: number[] } {
  let spent = 0;
  const sizes: number[] = [];
  return {
    run: (size) => {
      sizes.push(size);
      spent += cost(size);
    },
    meter: () => spent,
    sizes,
  };
}

test('linear work passes, after one run that is not measured', async () => {
  const work = counted((size) => size);
  assert.equal(await assertLinearGrowth('linear', 100, work.run, work.meter), 4);
  assert.deepEqual(work.sizes, [25, 100, 400]);
});

test('quadratic work fails after every repeat, and says by how much', async () => {
  const work = counted((size) => size * size);
  await assert.rejects(assertLinearGrowth('square', 100, work.run, work.meter), /square: 4 times the size cost 16\.0 times as much/);
  // The run that is not measured, the first measurement and four more.
  assert.deepEqual(work.sizes, [25, ...Array.from({ length: 5 }, () => [100, 400]).flat()]);
});

test('three slow measurements in a row do not fail linear work', async () => {
  let atLarge = 0;
  const work = counted((size) => size + (size === 400 && ++atLarge <= 3 ? 10_000 : 0));
  assert.equal(await assertLinearGrowth('slow', 100, work.run, work.meter), 4);
  assert.deepEqual(work.sizes, [25, ...Array.from({ length: 4 }, () => [100, 400]).flat()]);
});

test('one slow measurement does not fail linear work', async () => {
  let calls = 0;
  // The third run is the first at the large size: it pays for a pause.
  const work = counted((size) => size + (++calls === 3 ? 10_000 : 0));
  assert.equal(await assertLinearGrowth('paused', 100, work.run, work.meter), 4);
});
