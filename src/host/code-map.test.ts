/** The rendering of `ask history` answers. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { HISTORY_GAPS, SINCE_TEXTS } from '../code-map/history/messages.ts';
import type { HistoryGap } from '../code-map/history/timeline.ts';
import { renderSince } from './code-map.ts';

describe('an answer of `since` that its budget cut', () => {
  const file = (name: string) => ({ path: name, status: 'added' as const, uncommitted: false });
  const definitions = (path: string) => ({ path, added: ['one'], removed: [], changed: [] });
  const commit = (id: string) => ({ id, date: '2026-01-01T00:00:00Z', subject: '' });
  const gapsOf = (gaps: readonly HistoryGap[], sizes: readonly [number, number, number]) => {
    const found = {
      from: { commit: 'start' },
      files: [file('a.ts'), file('b.ts')],
      total: 2,
      symbols: [definitions('a.ts'), definitions('b.ts')],
      commits: [commit('one'), commit('two')],
      gaps,
    };
    const reply = renderSince(found, sizes);
    return { truncated: reply.truncated, gaps: (reply.data as { gaps: Array<{ code: string; about: string; text: string }> }).gaps };
  };
  const cut = { code: 'capped', about: '', text: HISTORY_GAPS.capped };
  const already: ReadonlyArray<readonly [string, HistoryGap]> = [
    ['names', { code: 'capped', about: 'a.ts', text: SINCE_TEXTS.names_capped }],
    ['commits', { code: 'capped', about: '', text: SINCE_TEXTS.commits_capped }],
    ['definitions', { code: 'capped', about: '', text: SINCE_TEXTS.symbols_capped }],
  ];

  for (const [what, gap] of already) {
    it(`marks a cut of files or definitions beside the gap for ${what}`, () => {
      for (const sizes of [[1, 2, 2], [2, 1, 2], [2, 2, 1]] as const) {
        const { truncated, gaps } = gapsOf([gap], sizes);
        assert.equal(truncated, true);
        assert.deepEqual(gaps, [gap, cut], sizes.join(', '));
      }
    });
  }

  it('gives the gap of the cut one time', () => {
    assert.deepEqual(gapsOf([{ code: 'capped', about: '' }], [1, 1, 1]).gaps, [cut]);
  });

  it('adds no gap where nothing was cut', () => {
    assert.deepEqual(gapsOf([], [2, 2, 2]).gaps, []);
  });
});
