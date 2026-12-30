/**
 * A question reads the store synchronously, and a promise that is already settled is continued before any timer or
 * socket is looked at. So a long walk would hold the event loop of the Host from its first read to its last: the signal
 * of its time could not fire, and every other session would wait. A loop over such reads calls `breathe` at each turn,
 * which lets the event loop turn when the last time is `SLICE_MS` ago.
 */

/** The longest that a loop of reads goes on without a turn of the event loop, one read not counted. */
export const SLICE_MS = 25;

export type Breathe = () => Promise<void>;

export function createBreather(now: () => number = () => performance.now()): Breathe {
  let turned = now();
  return async () => {
    if (now() - turned < SLICE_MS) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
    turned = now();
  };
}

/** The one of the process: the event loop is one, so the time since its last turn is counted across questions. */
export const breathe: Breathe = createBreather();
