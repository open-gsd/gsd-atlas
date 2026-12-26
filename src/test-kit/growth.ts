/**
 * Says whether the cost of some work grows with its size or with the square of it, without saying anything about how fast
 * the machine is. The same work runs at one size and at four times that size. Four times the work is about four times
 * the processor time, and the square of it about sixteen.
 */
import assert from 'node:assert/strict';

/** How many times larger the large size is. */
const TIMES = 4;

/** Halfway between linear (4) and quadratic (16), as a factor: each is this far from it by a factor of two. */
export const GROWTH_LINE = 8;

/** Processor time of this process and all its threads in ms, so that other work on the machine does not count. */
const processorMs = (): number => {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
};

/** How often a ratio over the line is measured again. */
const REPEATS = 4;

/**
 * Fails when `run` costs more than GROWTH_LINE times as much at `4 * size` as at `size`. While the ratio is over the
 * line both sizes are measured again, at most REPEATS times, and the lowest time of each counts: a pause for the garbage
 * collector or a slow core can spoil a few measurements, but work that is linear shows it in one that is left alone,
 * and no number of repeats makes quadratic work cheaper than it is. Returns the ratio.
 *
 * Choose `size` so that one run takes long enough to measure. `meter` is for this helper's own test.
 */
export async function assertLinearGrowth(
  label: string,
  size: number,
  run: (size: number) => unknown,
  meter: () => number = processorMs,
): Promise<number> {
  const cost = async (at: number): Promise<number> => {
    const started = meter();
    await run(at);
    return meter() - started;
  };
  // Once before measuring, so that loading and compiling are not charged to the small size. A quarter of it is enough
  // for that and costs little.
  await run(Math.ceil(size / TIMES));
  let small = await cost(size);
  let large = await cost(TIMES * size);
  for (let repeat = 0; repeat < REPEATS && large > GROWTH_LINE * small; repeat += 1) {
    small = Math.min(small, await cost(size));
    large = Math.min(large, await cost(TIMES * size));
  }
  const ratio = large / small;
  assert.ok(
    large <= GROWTH_LINE * small,
    `${label}: ${String(TIMES)} times the size cost ${ratio.toFixed(1)} times as much (${small.toFixed(0)} ms, then ${large.toFixed(0)} ms)`,
  );
  return ratio;
}
