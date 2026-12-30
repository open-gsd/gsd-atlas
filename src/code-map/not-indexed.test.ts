import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { completeness } from './complete.ts';
import type { CompletenessDeps } from './complete.ts';
import type { MapSnapshot } from './types.ts';

const SNAPSHOT: MapSnapshot = { watermark: { seq: 1, stalePaths: [] }, files: new Map([['a.ts', 'h']]) };

/** A comparison over one indexed file that is the target, so that only the look for new files can say something. */
const deps = (notIndexed: CompletenessDeps['notIndexed'], signal?: AbortSignal): CompletenessDeps => ({
  snapshot: SNAPSHOT,
  searchText: () => Promise.resolve({ hits: [], changed: [], cut: false, watermark: SNAPSHOT.watermark }),
  sourceOf: () => Promise.resolve(null),
  defines: () => Promise.resolve(true),
  notIndexed,
  signal,
});

const compared = (of: CompletenessDeps) => completeness('load', { files: [], own: ['a.ts'] }, of);

describe('files that the index does not hold', () => {
  it('are told as changed files, so the list is not complete', async () => {
    const found = await compared(deps(() => Promise.resolve(['late.ts'])));
    assert.deepEqual([found.complete, found.why, found.changed], [false, ['files_changed'], ['late.ts']]);
  });

  it('say nothing where there is none', async () => {
    const found = await compared(deps(() => Promise.resolve([])));
    assert.deepEqual([found.complete, found.why], [true, []]);
  });

  it('make the list not known to be complete where the look fails', async () => {
    const found = await compared(deps(() => Promise.reject(new Error('git failed'))));
    assert.deepEqual([found.complete, found.why, found.cut], [false, ['search_cut'], true]);
  });

  it('make the list not known to be complete where the look does not end in the time of the question', async () => {
    const late = new AbortController();
    const found = compared(
      deps(() => {
        late.abort();
        return new Promise<never>(() => {});
      }, late.signal),
    );
    assert.deepEqual((await found).why, ['search_cut']);
  });

  it('are looked for beside the search, not after it', async () => {
    const order: string[] = [];
    let release = (): void => {};
    // The look ends only once the search has begun, so a comparison that waits for the look first never ends.
    const of = deps(() => {
      order.push('look');
      return new Promise<readonly string[]>((resolve) => {
        release = () => resolve([]);
      });
    });
    await compared({
      ...of,
      searchText: (...given) => {
        order.push('search');
        release();
        return of.searchText(...given);
      },
    });
    assert.deepEqual(order, ['look', 'search']);
  });
});
