/**
 * A question reads the store many times, and its loops let the event loop turn (./breathe.ts), so the store can be
 * written between two of its reads. An answer must not hold two states. A question that such a commit came into is done
 * once more with no turn of the event loop, so that no writer of this process comes in between.
 */
import type { Reader } from '../fact-store/index.ts';
import { withoutTurns } from './breathe.ts';

/** `work` over `reader`; a second time when the reads of the first one carried two watermarks. */
export async function fromOneState<T>(reader: Reader, work: (reader: Reader) => Promise<T>): Promise<T> {
  let first: number | undefined;
  let moved = false;
  const watched = new Proxy(reader, {
    get(target, name, receiver) {
      const value: unknown = Reflect.get(target, name, receiver);
      if (typeof value !== 'function') return value;
      return async (...args: unknown[]) => {
        const read = (await Reflect.apply(value, target, args)) as { watermark?: { seq?: number } } | undefined;
        const seq = read?.watermark?.seq;
        if (seq !== undefined) {
          first ??= seq;
          moved ||= seq !== first;
        }
        return read;
      };
    },
  });
  const answer = await work(watched);
  return moved ? withoutTurns(() => work(reader)) : answer;
}
