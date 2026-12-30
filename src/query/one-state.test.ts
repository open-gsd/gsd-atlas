import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Reader } from '../fact-store/index.ts';
import { createBreather } from './breathe.ts';
import { fromOneState } from './one-state.ts';

/** A reader whose answers carry the watermarks of `seqs`, one per call, the last one for every call after them. */
function readerAt(...seqs: number[]): Reader {
  return { symbol: () => Promise.resolve({ data: null, watermark: { seq: seqs.length > 1 ? seqs.shift()! : seqs[0]!, stalePaths: [] } }) } as unknown as Reader;
}

/** Two reads with a slice of time between them, as a loop of a question has; says whether the event loop turned. */
async function work(reader: Reader): Promise<{ seqs: number[]; turned: boolean }> {
  let time = 0;
  const breathe = createBreather(() => time);
  let turned = false;
  setImmediate(() => (turned = true));
  const first = await reader.symbol({} as never);
  time += 1000;
  await breathe();
  const second = await reader.symbol({} as never);
  return { seqs: [first.watermark.seq, second.watermark.seq], turned };
}

test('a question whose reads are of one state is done once', async () => {
  let runs = 0;
  const found = await fromOneState(readerAt(1), (reader) => ((runs += 1), work(reader)));
  assert.deepEqual(found, { seqs: [1, 1], turned: true });
  assert.equal(runs, 1);
});

test('a question that a commit came into is done again, with no turn of the event loop', async () => {
  let runs = 0;
  const found = await fromOneState(readerAt(1, 2), (reader) => ((runs += 1), work(reader)));
  assert.deepEqual(found, { seqs: [2, 2], turned: false });
  assert.equal(runs, 2);
});
