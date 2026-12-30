/** The state of the Code Map as `status` shows it (plan 06-35): each back-end and the routing table, from memory only. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createAlphaStatus } from './alpha/adapter.ts';
import type { AlphaState } from './alpha/adapter.ts';
import { ROUTING } from './routing.ts';
import type { RoutingTable } from './routing.ts';
import { mapStatus } from './status.ts';
import { askRoute } from './touch.ts';
import { MapClosed, NotInRepo, QUESTION_KINDS } from './types.ts';
import type { BackEnd, Gap } from './types.ts';

const HELD: AlphaState = { version: '1.2.3', tiers: ['grammar'], stored: true, seq: 7, unread: [], unsure: false };

const alphaWith = (over: Partial<AlphaState> = {}) => createAlphaStatus(() => Promise.resolve({ ...HELD, ...over }));

const shown = async (over: Partial<AlphaState> = {}) => (await mapStatus({ backEnds: { alpha: alphaWith(over) } }, '/w')).back_ends;

/** A back-end whose every read fails the test: `status` asks for its state and for nothing else. */
function onlyStatus(status: BackEnd['status']): BackEnd {
  const started = (): never => assert.fail('status asked a back-end for facts');
  return { id: 'codegraph', status, resolve: started, dependents: started, answer: started, snapshot: started, searchText: started };
}

describe('mapStatus', () => {
  it('shows the alpha back-end alone: ready, with the version of Atlas and its tiers', async () => {
    assert.deepEqual(await shown({ tiers: ['grammar', 'precise'] }), [
      { id: 'alpha', state: 'ready', version: '1.2.3', tiers: ['grammar', 'precise'], synced: 'current', watermark: 7 },
    ]);
  });

  it('a back-end that is behind says so', async () => {
    for (const over of [{ unread: ['a.ts'] }, { unsure: true }]) {
      const [alpha] = await shown(over);
      assert.deepEqual([alpha?.state, alpha?.synced], ['behind', 'behind'], JSON.stringify(over));
    }
    // The paths are the back-end's own knowledge; `status` names none.
    assert.equal(JSON.stringify(await shown({ unread: ['secret/a.ts'] })).includes('secret'), false);
  });

  it('a back-end that has read nothing is `none`, also while there is work to do', async () => {
    const [idle] = await shown({ stored: false });
    assert.deepEqual([idle?.state, idle?.synced, idle?.watermark], ['ready', 'none', null]);
    const [busy] = await shown({ stored: false, unsure: true });
    assert.deepEqual([busy?.state, busy?.synced, busy?.watermark], ['behind', 'none', null]);
  });

  it('says when the state is that of the last request', async () => {
    const [alpha] = await shown({ asOf: 'last_request' });
    assert.equal(alpha?.as_of, 'last_request');
  });

  it('shows the routing table by kind, with the back-ends in order and the shadow', async () => {
    const table: RoutingTable = [
      { kind: 'definitions', language: 'typescript', route: { backEnds: ['codegraph', 'alpha'], shadow: 'alpha' } },
      { kind: 'definitions', language: 'javascript', route: { backEnds: ['alpha'] } },
      ...ROUTING.filter((entry) => entry.kind !== 'definitions'),
    ];
    const { routing } = await mapStatus({ backEnds: { alpha: alphaWith() }, routing: table }, '/w');
    assert.deepEqual(routing.slice(0, 3), [
      { kind: 'definitions', languages: ['typescript'], back_ends: ['codegraph', 'alpha'], shadow: 'alpha' },
      { kind: 'definitions', languages: ['javascript'], back_ends: ['alpha'] },
      { kind: 'references', languages: ['typescript', 'javascript'], back_ends: ['alpha'] },
    ]);
    assert.deepEqual([...new Set(routing.map((entry) => entry.kind))], [...QUESTION_KINDS]);
    assert.deepEqual(routing.find((entry) => entry.kind === 'routes')?.back_ends, []);
  });

  it('shows a back-end that the table names and that is not there as off', async () => {
    const table: RoutingTable = [{ kind: 'impact', language: 'typescript', route: { backEnds: ['codegraph', 'alpha'] } }];
    const { back_ends } = await mapStatus({ backEnds: { alpha: alphaWith() }, routing: table }, '/w');
    assert.deepEqual(back_ends[1], { id: 'codegraph', state: 'off', version: null, tiers: [], synced: 'none', watermark: null });
  });

  it('shows a back-end that throws in `status` as failed with a code, and the rest of the answer comes', async () => {
    const cases = [
      { error: new Error('/Users/someone/project/graph.db is broken'), reason: 'internal_error' },
      { error: new NotInRepo('/Users/someone/project'), reason: 'no_index' },
      { error: new MapClosed('closed /Users/someone'), reason: 'closed' },
    ];
    for (const { error, reason } of cases) {
      const codegraph = onlyStatus(() => Promise.reject(error));
      const map = await mapStatus({ backEnds: { alpha: alphaWith(), codegraph } }, '/w');
      assert.deepEqual(map.back_ends[1], { id: 'codegraph', state: 'failed', version: null, tiers: [], synced: 'none', watermark: null, reason });
      assert.equal(map.back_ends[0]?.state, 'ready');
      assert.equal(map.routing.length > 0, true);
      assert.equal(JSON.stringify(map).includes('Users'), false, 'the text of the failure is not repeated');
    }
  });

  it('asks each back-end for its state about the worktree, and for nothing else', async () => {
    const asked: string[] = [];
    const codegraph = onlyStatus((worktree) => {
      asked.push(worktree);
      return Promise.resolve({ id: 'codegraph', state: 'not_installed' });
    });
    const { back_ends } = await mapStatus({ backEnds: { codegraph } }, '/w');
    assert.deepEqual(asked, ['/w']);
    assert.deepEqual(back_ends.at(-1), { id: 'codegraph', state: 'not_installed', version: null, tiers: [], synced: 'none', watermark: null });
  });
});

describe('a question with content that is not written, where the table names codegraph', () => {
  const table: RoutingTable = [{ kind: 'impact', language: 'typescript', route: { backEnds: ['codegraph', 'alpha'] } }];
  const asked = async (ask: () => Promise<string>): Promise<readonly Gap[]> => {
    const alpha = { ...alphaWith(), answer: undefined } as unknown as BackEnd;
    const gaps: Gap[] = [];
    await askRoute({ backEnds: { alpha }, routing: table }, 'impact', 'typescript', '/w', ask, gaps, ['a.ts']);
    return gaps;
  };

  it('says that Atlas used its own index where the alpha gave the answer', async () => {
    assert.deepEqual(await asked(() => Promise.resolve('answered')), [{ code: 'pending_answered_by_alpha', about: 'codegraph' }]);
  });

  it('does not say it where the alpha gave no answer', async () => {
    assert.deepEqual(await asked(() => Promise.reject(new Error('broken'))), [{ code: 'back_end_failed', about: 'alpha' }]);
  });
});

describe('an answer of a back-end that is behind', () => {
  /** The gaps of one question to the alpha in this state, with `handed` as the files of `pending`. */
  async function gapsOf(over: Partial<AlphaState>, handed?: readonly string[]): Promise<readonly Gap[]> {
    const alpha = { ...alphaWith(over), answer: undefined } as unknown as BackEnd;
    const gaps: Gap[] = [];
    const result = await askRoute({ backEnds: { alpha }, routing: ROUTING }, 'impact', 'typescript', '/w', () => Promise.resolve('answered'), gaps, handed);
    assert.equal(result?.answered, 'answered');
    return gaps;
  }

  it('has the gap `stale` with the number of paths that were not read', async () => {
    assert.deepEqual(await gapsOf({ unread: ['a.ts', 'b.ts'] }), [{ code: 'stale', about: '2' }]);
  });

  it('gives no number when a change could have been missed', async () => {
    assert.deepEqual(await gapsOf({ unsure: true }), [{ code: 'stale', about: '' }]);
    assert.deepEqual(await gapsOf({ unsure: true, unread: ['a.ts'] }), [{ code: 'stale', about: '' }]);
  });

  it('does not count a file whose content `pending` gives', async () => {
    assert.deepEqual(await gapsOf({ unread: ['a.ts', 'b.ts'] }, ['a.ts']), [{ code: 'stale', about: '1' }]);
    assert.deepEqual(await gapsOf({ unread: ['a.ts'] }, ['a.ts']), []);
  });

  it('has no gap when it has read the files as they are', async () => {
    assert.deepEqual(await gapsOf({}), []);
  });
});
