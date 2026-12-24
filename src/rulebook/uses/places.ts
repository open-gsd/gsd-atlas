/**
 * The parts of a file that its tests touch, by what each test is about (T-05-151). A test is held once, with all that it
 * is about, however many places it touches: a call of a check, or of a chosen runner, adds a place and nothing more.
 */
import type { Interval } from './bindings.ts';
import { ENTRY_WORK } from './work.ts';
import type { Spend } from './work.ts';

interface Test {
  readonly id: number;
  readonly regions: Interval[];
}

export interface Places {
  /** A part of the file that is about one topic. */
  add(topic: string, region: Interval): void;
  /** A part that the test `id` touches. `topics` is asked once for each test, and says all that the test is about. */
  touch(id: string, topics: () => ReadonlySet<string>, region: Interval): void;
  /** Every part that is about `topic`. Asked when all of them are added. */
  of(topic: string): Interval[] | undefined;
}

export function placesBy(spend: Spend): Places {
  const own = new Map<string, Interval[]>();
  const tests = new Map<string, Test>();
  const about = new Map<string, Test[]>();
  /** The parts of each set of tests, so that topics that the same tests are about share one list. */
  const together = new Map<string, Interval[]>();
  const found = new Map<string, Interval[] | undefined>();

  const push = <T>(into: Map<string, T[]>, key: string, value: T): void => {
    const list = into.get(key);
    if (list === undefined) into.set(key, [value]);
    else list.push(value);
  };

  function gather(topic: string): Interval[] | undefined {
    const direct = own.get(topic);
    const held = about.get(topic);
    if (held === undefined) return direct;
    if (direct === undefined && held.length === 1) return (held[0] as Test).regions;
    spend(held.length * ENTRY_WORK);
    const signature = direct === undefined ? held.map((test) => test.id).join() : undefined;
    let regions = signature === undefined ? undefined : together.get(signature);
    if (regions === undefined) {
      const length = held.reduce((sum, test) => sum + test.regions.length, direct?.length ?? 0);
      spend(length * ENTRY_WORK);
      regions = direct === undefined ? [] : [...direct];
      for (const test of held) for (const region of test.regions) regions.push(region);
      if (signature !== undefined) together.set(signature, regions);
    }
    return regions;
  }

  return {
    add(topic, region) {
      spend(ENTRY_WORK);
      push(own, topic, region);
    },
    touch(id, topics, region) {
      let test = tests.get(id);
      if (test === undefined) {
        test = { id: tests.size, regions: [] };
        tests.set(id, test);
        const all = topics();
        spend(all.size * ENTRY_WORK);
        for (const topic of all) push(about, topic, test);
      }
      spend(ENTRY_WORK);
      test.regions.push(region);
    },
    of(topic) {
      if (!found.has(topic)) found.set(topic, gather(topic));
      return found.get(topic);
    },
  };
}
