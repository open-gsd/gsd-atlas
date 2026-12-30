/**
 * A walk over reads that are all done at once must still let the event loop turn, so that the signal of its question can
 * fire and no other work waits for the whole walk. The clock and the signal are the test's own.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Reader, RefRecord, SymbolRecord } from '../fact-store/index.ts';
import type { SymbolIdentity } from '../facts/index.ts';
import { createBreather } from './breathe.ts';
import { walkDependents } from './impact.ts';

const span = { startLine: 0, startColumn: 0, endLine: 0, endColumn: 1 };
const watermark = { seq: 1, stalePaths: [] };
const CALLERS = 40;

const identity = (name: string): SymbolIdentity => ({ repo: 'r', path: `src/${name}.ts`, qualifiedName: name, kind: 'function' });
const record = (id: SymbolIdentity): SymbolRecord =>
  ({ identity: id, source_path: id.path, span, debug: `sym/${id.qualifiedName}`, confidence: 'EXTRACTED' }) as unknown as SymbolRecord;
const use = (caller: SymbolIdentity): RefRecord =>
  ({ source_path: caller.path, span, debug: `ref/${caller.qualifiedName}`, confidence: 'INFERRED', tier: 'grammar', kind: 'call', enclosing: caller }) as unknown as RefRecord;

/** `seed` has `CALLERS` callers, so the second hop asks for each of them. Every read takes `readMs` of the clock. */
function rig(readMs: number): { reader: Reader; asked: () => number; now: () => number } {
  let time = 0;
  let asked = 0;
  const callers = Array.from({ length: CALLERS }, (_, i) => identity(`caller${String(i).padStart(2, '0')}`));
  const done = <T>(data: T) => {
    time += readMs;
    return Promise.resolve({ data, watermark });
  };
  const reader = {
    refs: (id: SymbolIdentity) => {
      asked += 1;
      return done(id.qualifiedName === 'seed' ? callers.map(use) : []);
    },
    relations: () => done([]),
    importers: () => done([]),
    symbol: (id: SymbolIdentity) => done(record(id)),
  } as unknown as Reader;
  return { reader, asked: () => asked, now: () => time };
}

const walk = (reader: Reader, now: () => number, signal: AbortSignal) =>
  walkDependents(reader, record(identity('seed')), watermark, {
    depth: 2,
    cap: 100,
    timeoutMs: 1000,
    hint: null,
    signal,
    breathe: createBreather(now),
  });

describe('a walk and the time of its question', () => {
  it('stops inside a hop when the signal fires, though every read is done at once', async () => {
    const { reader, asked, now } = rig(10);
    const late = new AbortController();
    setImmediate(() => late.abort());
    const found = await walk(reader, now, late.signal);
    assert.ok(asked() < 10, `${String(asked())} symbols were asked for`);
    assert.deepStrictEqual(found.cappedHops, [2]);
    assert.equal(found.items.length, CALLERS, 'what the first hop found is given');
  });

  it('lets other work run every few reads and is not cut by that', async () => {
    const { reader, asked, now } = rig(10);
    let turns = 0;
    let walking = true;
    const turn = () => {
      turns += 1;
      if (walking) setImmediate(turn);
    };
    setImmediate(turn);
    const found = await walk(reader, now, new AbortController().signal);
    walking = false;
    assert.equal(asked(), CALLERS + 1);
    assert.deepStrictEqual(found.cappedHops, []);
    assert.ok(turns >= CALLERS / 4, `the event loop turned ${String(turns)} times`);
  });
});
