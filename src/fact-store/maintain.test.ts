/**
 * Compaction, the integrity check, the combined `maintain` task and the refresh of stale files (STO-05, STO-10,
 * plan 02-18). Real SQLite in a temp directory, a fake clock and a fake `gitHas`, through the public FactStore
 * interface; the only internals used are the lifecycle test hooks and read-only connections that read counters.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import type { FileFacts, Span, SymbolIdentity } from '../facts/index.ts';
import { generatedFacts, generatedHash, generatedPath } from '../../scripts/test-helpers/store-facts.ts';
import { pollUntil } from '../../scripts/test-helpers/child-lines.ts';
import { openDatabase } from '../sqlite/index.ts';
import type { DriverName } from '../sqlite/index.ts';
import { FakeClock, makeTempDir, realPath } from '../test-kit/index.ts';
import { overlaySnapshotId } from './cache.ts';
import { UnknownWorktree, WriterBusy } from './errors.ts';
import { COMPACT_SLICE_LIMITS, lifecycleTestHooks, resetLifecycleTestHooks } from './lifecycle.ts';
import { IDLE_MAINTENANCE, maintainStore } from './maintain.ts';
import type { MaintainTasks } from './maintain.ts';
import { openFactStore } from './open.ts';
import type { StoreOpenOptions } from './open.ts';
import { QUARANTINE_MARK, markDirty } from './recovery.ts';
import { STORE_FILE_NAME } from './schema.ts';
import type {
  CheckResult,
  FactStore,
  MaintenanceOptions,
  MaintenanceResult,
  Resolver,
  StoreDeps,
  StoreMaintainOptions,
  Writer,
} from './types.ts';

const noResolver: Resolver = async function* () {
  // a resolver that resolves nothing
};

const PAGE = 4096;

// IN-08: a hook one test set must not reach the stores of the next one, however that test ended.
afterEach(() => {
  resetLifecycleTestHooks();
});

interface Rig {
  readonly clock: FakeClock;
  readonly dir: string;
  readonly file: string;
  open(extra?: Partial<StoreOpenOptions>): Promise<FactStore>;
  /** A pragma's first value, read through a second, read-only connection. */
  pragma(name: 'freelist_count' | 'page_count' | 'quick_check'): Promise<unknown>;
  /** The column `n` of the first row of `sql`, read through a second, read-only connection. */
  scalar(sql: string): Promise<unknown>;
}

async function withRig(driver: DriverName, run: (rig: Rig) => Promise<void>): Promise<void> {
  const tmp = makeTempDir();
  const clock = new FakeClock(1000);
  const dir = path.join(realPath(tmp.path), 'store');
  const file = path.join(dir, STORE_FILE_NAME);
  const opened: FactStore[] = [];
  const rig: Rig = {
    clock,
    dir,
    file,
    async open(extra = {}) {
      const deps: StoreDeps = { resolver: noResolver, clock, gitHas: async () => true };
      const store = await openFactStore(dir, deps, { driver, repo: 'repo', version: '9.9.9', ...extra });
      opened.push(store);
      return store;
    },
    async pragma(name) {
      const db = await openDatabase(file, { readOnly: true, driver });
      try {
        return db.pragma(name);
      } finally {
        db.close();
      }
    },
    async scalar(sql) {
      const db = await openDatabase(file, { readOnly: true, driver });
      try {
        return db.prepare(sql).get()?.n;
      } finally {
        db.close();
      }
    },
  };
  try {
    await run(rig);
  } finally {
    resetLifecycleTestHooks();
    for (const store of opened) await store.close();
    tmp.cleanup();
  }
}

/** Commit generated files `0` to `count - 1` into worktree `main`. */
async function seed(writer: Writer, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await writer.commitFile({ worktree: 'main', path: generatedPath(index), hash: generatedHash(index), facts: generatedFacts(index) });
  }
}

/** Recommit files `0` to `count - 1` under new hashes, which retires the versions `seed` wrote. */
async function reseed(writer: Writer, count: number, offset: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    const hash = generatedHash(offset + index);
    await writer.commitFile({ worktree: 'main', path: generatedPath(index), hash, facts: { ...generatedFacts(index), contentHash: hash } });
  }
}

function overwrite(file: string, start: number, length: number): void {
  const fd = fs.openSync(file, 'r+');
  try {
    fs.writeSync(fd, Buffer.alloc(length, 0xff), 0, length, start);
  } finally {
    fs.closeSync(fd);
  }
}

const span = (line: number): Span => ({ startLine: line, startColumn: 0, endLine: line + 1, endColumn: 1 });

function named(filePath: string, hash: string, grammarVersion: string, names: readonly string[]): FileFacts {
  return {
    path: filePath,
    contentHash: hash,
    module: 'typescript',
    grammarVersion,
    symbols: names.map((name, index) => ({ name, kind: 'function', span: span(index * 2), exported: true })),
    refSites: [],
    imports: [],
    exports: [],
    parse: { errorBytes: 0, totalBytes: 100 },
  };
}

/** A store with `count` live files whose first versions were all collected, leaving free pages behind. */
async function withFreePages(rig: Rig, store: FactStore, count: number, replaced: number): Promise<void> {
  const writer = store.writer();
  await seed(writer, count);
  await reseed(writer, replaced, count);
  writer.release();
  const collected = await store.collect({ budgetMs: 60_000 });
  assert.equal(collected.processed, replaced);
  assert.equal(collected.complete, true);
}

/**
 * Seed `files` files, then edit random ones under new hashes (a seeded counter, so every run is the same). The live
 * versions stay scattered through every table, so collecting the old ones empties few pages and leaves most of the
 * others about half empty inside. Nothing is collected here.
 */
async function scatteredEdits(store: FactStore, files: number, edits: number): Promise<void> {
  const writer = store.writer();
  await seed(writer, files);
  const versions = new Array<number>(files).fill(0);
  let state = 7;
  for (let edit = 0; edit < edits; edit += 1) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    const index = state % files;
    versions[index] = (versions[index] ?? 0) + 1;
    const hash = generatedHash(1000 + (versions[index] ?? 0) * files + index);
    await writer.commitFile({ worktree: 'main', path: generatedPath(index), hash, facts: { ...generatedFacts(index), contentHash: hash } });
  }
  writer.release();
}

/** Fraction of the file that is empty space inside b-tree pages, read through a second connection. */
async function unusedFraction(rig: Rig): Promise<number> {
  const unused = Number(await rig.scalar('SELECT sum(unused) AS n FROM dbstat'));
  return unused / (Number(await rig.pragma('page_count')) * PAGE);
}

/** The size of a fresh store holding `count` live files, built beside the rig's store. */
async function freshSize(rig: Rig, driver: DriverName, count: number, offset: number): Promise<number> {
  const deps: StoreDeps = { resolver: noResolver, clock: rig.clock, gitHas: async () => true };
  const fresh = await openFactStore(path.join(path.dirname(rig.dir), 'fresh'), deps, { driver, repo: 'repo', version: '9.9.9' });
  try {
    const writer = fresh.writer();
    for (let index = 0; index < count; index += 1) {
      const hash = generatedHash(offset + index);
      await writer.commitFile({ worktree: 'main', path: generatedPath(index), hash, facts: { ...generatedFacts(index), contentHash: hash } });
    }
    writer.release();
    await fresh.compact({ budgetMs: 60_000 });
    return (await fresh.status()).sizeBytes;
  } finally {
    await fresh.close();
  }
}

for (const driver of ['node:sqlite', 'better-sqlite3'] as const satisfies readonly DriverName[]) {
  describe(`compact (${driver})`, () => {
    it('slice limits: free pages are returned in bounded, growing slices, the WAL is truncated and the file shrinks', async () => {
      await withRig(driver, async (rig) => {
        const store = await rig.open();
        await withFreePages(rig, store, 400, 400);
        const free = Number(await rig.pragma('freelist_count'));
        const pages = Number(await rig.pragma('page_count'));
        assert.ok(free > COMPACT_SLICE_LIMITS.firstPages, `the setup must leave more free pages than one first slice (${free})`);
        assert.ok(free * 4 > pages, 'and a large part of the file');
        const sizeBefore = (await store.status()).sizeBytes;

        // Structure only: no wall-clock time is asserted here (the measured bound is in the gate scripts).
        const slices: number[] = [];
        lifecycleTestHooks.onSlice = (slice) => slices.push(slice.pages);
        const result = await store.compact({ budgetMs: 60_000 });

        assert.equal(result.complete, true);
        assert.equal(result.processed, free, 'the pages returned equal the free pages counted before');
        assert.ok(slices.length > 1, `more than one slice (${slices.length})`);
        assert.equal(slices[0], COMPACT_SLICE_LIMITS.firstPages, 'the first slice asks for the first-slice size');
        slices.forEach((asked, index) => {
          assert.ok(asked <= COMPACT_SLICE_LIMITS.maxPages, `slice ${index} asks for at most ${COMPACT_SLICE_LIMITS.maxPages} pages`);
          const previous = slices[index - 1];
          if (previous !== undefined) {
            assert.ok(asked <= previous * COMPACT_SLICE_LIMITS.maxGrowth, `slice ${index} grows by at most ${COMPACT_SLICE_LIMITS.maxGrowth} times`);
          }
        });
        assert.equal(Number(await rig.pragma('freelist_count')), 0);
        assert.ok((await store.status()).sizeBytes < sizeBefore, 'the file got smaller');
        const wal = `${rig.file}-wal`;
        assert.equal(fs.existsSync(wal) ? fs.statSync(wal).size : 0, 0, 'the WAL was checkpointed and truncated');
      });
    });

    it('checkpoint: a finished run asks for TRUNCATE with a zero busy timeout, an unfinished run for PASSIVE, and the timeout is restored', async () => {
      await withRig(driver, async (rig) => {
        const store = await rig.open();
        await withFreePages(rig, store, 400, 400);
        const seen: Array<{ mode: string; busyTimeoutMs: number; previousBusyTimeoutMs: number }> = [];
        lifecycleTestHooks.onCheckpoint = (checkpoint) => seen.push({ ...checkpoint });

        const unfinished = await store.compact({ budgetMs: 0 });
        assert.equal(unfinished.complete, false);
        assert.deepStrictEqual(seen.map((entry) => [entry.mode, entry.busyTimeoutMs]), [['PASSIVE', 0]]);

        const finished = await store.compact({ budgetMs: 60_000 });
        assert.equal(finished.complete, true);
        assert.deepStrictEqual(seen.map((entry) => [entry.mode, entry.busyTimeoutMs]), [['PASSIVE', 0], ['TRUNCATE', 0]]);
        assert.deepStrictEqual(
          seen.map((entry) => entry.previousBusyTimeoutMs),
          [5000, 5000],
          'the connection had the store busy timeout before each call and has it again after the first',
        );
      });
    });

    it('checkpoint: the busy timeout is restored when the checkpoint step throws', async () => {
      await withRig(driver, async (rig) => {
        const store = await rig.open();
        lifecycleTestHooks.onCheckpoint = () => {
          throw new Error('checkpoint failed on purpose');
        };
        await assert.rejects(store.compact({ budgetMs: 1000 }), /checkpoint failed on purpose/);
        const seen: number[] = [];
        lifecycleTestHooks.onCheckpoint = (checkpoint) => seen.push(checkpoint.previousBusyTimeoutMs);
        await store.compact({ budgetMs: 1000 });
        assert.deepStrictEqual(seen, [5000], 'the throw did not leave the timeout at zero');
      });
    });

    it('checkpoint: a reader holding a snapshot does not hold the compaction, the log drains once it ends', async () => {
      await withRig(driver, async (rig) => {
        const store = await rig.open();
        await withFreePages(rig, store, 400, 400);
        const reader = await openDatabase(rig.file, { readOnly: true, driver });
        const wal = `${rig.file}-wal`;
        try {
          reader.exec('BEGIN');
          reader.prepare('SELECT count(*) AS n FROM files').get(); // the snapshot starts here
          const during = await store.compact({ budgetMs: 60_000 });
          assert.equal(during.complete, true, 'the call returned instead of waiting for the reader');
          assert.ok(fs.existsSync(wal) && fs.statSync(wal).size > 0, 'the log could not be truncated under the reader');
        } finally {
          reader.exec('COMMIT');
          reader.close();
        }
        await store.compact({ budgetMs: 60_000 });
        assert.equal(fs.existsSync(wal) ? fs.statSync(wal).size : 0, 0, 'with the reader gone the next run truncates it');
      });
    });

    it('slice: a budget of zero performs one slice, reports incomplete while pages remain, and later calls finish', async () => {
      await withRig(driver, async (rig) => {
        const store = await rig.open();
        await withFreePages(rig, store, 400, 400);
        const free = Number(await rig.pragma('freelist_count'));
        assert.ok(free > 64);

        let slices = 0;
        lifecycleTestHooks.onSlice = () => {
          slices += 1;
        };
        const first = await store.compact({ budgetMs: 0 });
        assert.equal(slices, 1, 'exactly one slice');
        assert.equal(first.complete, false);
        assert.ok(first.processed > 0 && first.processed < free);
        // `optimize` may write planner statistics, which take a few of the free pages for themselves.
        const remaining = Number(await rig.pragma('freelist_count'));
        assert.ok(remaining > 0 && remaining <= free - first.processed && remaining >= free - first.processed - 8);

        let guard = 0;
        let total = first.processed;
        for (let result = first; !result.complete && guard < 1000; guard += 1) {
          result = await store.compact({ budgetMs: 0 });
          total += result.processed;
        }
        assert.ok(total <= free && total >= free - 8, `resumable: the calls together return the free pages (${total} of ${free})`);
        assert.equal(Number(await rig.pragma('freelist_count')), 0);
        const again = await store.compact({ budgetMs: 0 });
        assert.deepStrictEqual({ complete: again.complete, processed: again.processed }, { complete: true, processed: 0 }, 'idempotent');
      });
    });

    it('full vacuum: runs only on request and only when more than a quarter of the file is free', async () => {
      await withRig(driver, async (rig) => {
        const store = await rig.open();
        await withFreePages(rig, store, 400, 400);
        const vacuums: number[] = [];
        lifecycleTestHooks.onVacuum = () => vacuums.push(1);

        // Without `full` the incremental slices do the work and VACUUM never runs.
        const free = Number(await rig.pragma('freelist_count'));
        const plain = await store.compact({ budgetMs: 60_000 });
        assert.equal(plain.processed, free);
        assert.equal(vacuums.length, 0, 'no full VACUUM without the request');

        // More than a quarter free and `full`: one VACUUM, and it leaves no free page.
        const writer = store.writer();
        await reseed(writer, 400, 2000);
        writer.release();
        await store.collect({ budgetMs: 60_000 });
        const heavyFree = Number(await rig.pragma('freelist_count'));
        const heavyPages = Number(await rig.pragma('page_count'));
        assert.ok(heavyFree * 4 > heavyPages, 'the setup must free more than a quarter of the file');
        const full = await store.compact({ budgetMs: 60_000, full: true });
        assert.equal(vacuums.length, 1);
        assert.equal(full.complete, true);
        assert.ok(full.processed >= heavyFree, 'processed counts the pages the file gave back, the free ones and the space packed out of used ones');
        assert.equal(Number(await rig.pragma('freelist_count')), 0);
      });
    });

    it('full vacuum: with a quarter or less of the file free the request does not run VACUUM', async () => {
      await withRig(driver, async (rig) => {
        const store = await rig.open();
        await withFreePages(rig, store, 400, 20);
        const free = Number(await rig.pragma('freelist_count'));
        const pages = Number(await rig.pragma('page_count'));
        assert.ok(free > 0 && free * 4 <= pages, `the setup must free a little (${free} of ${pages})`);
        let vacuums = 0;
        lifecycleTestHooks.onVacuum = () => {
          vacuums += 1;
        };
        const result = await store.compact({ budgetMs: 60_000, full: true });
        assert.equal(vacuums, 0);
        assert.equal(result.processed, free, 'the pages still go, in slices');
      });
    });

    it('full vacuum: a file whose pages are mostly empty inside, with no free page, is vacuumed on request and never without it', async () => {
      await withRig(driver, async (rig) => {
        const store = await rig.open();
        const writer = store.writer();
        await seed(writer, 300);
        // Edit random files under new hashes (a seeded counter, so the run is the same every time). The live
        // versions stay scattered through every table, so collecting the old ones empties few pages and leaves
        // most of the others about half empty.
        const versions = new Array<number>(300).fill(0);
        let state = 7;
        for (let edit = 0; edit < 1500; edit += 1) {
          state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
          const index = state % 300;
          versions[index] = (versions[index] ?? 0) + 1;
          const hash = generatedHash(1000 + (versions[index] ?? 0) * 300 + index);
          await writer.commitFile({ worktree: 'main', path: generatedPath(index), hash, facts: { ...generatedFacts(index), contentHash: hash } });
        }
        writer.release();
        const collected = await store.collect({ budgetMs: 60_000 });
        assert.equal(collected.processed, 1500);
        await store.compact({ budgetMs: 60_000 });
        assert.equal(Number(await rig.pragma('freelist_count')), 0, 'the setup leaves no free page');
        const pagesBefore = Number(await rig.pragma('page_count'));

        let vacuums = 0;
        lifecycleTestHooks.onVacuum = () => {
          vacuums += 1;
        };
        const plain = await store.compact({ budgetMs: 60_000 });
        assert.equal(vacuums, 0, 'never without the request');
        assert.equal(plain.processed, 0);
        assert.equal(Number(await rig.pragma('page_count')), pagesBefore);

        const full = await store.compact({ budgetMs: 60_000, full: true });
        assert.equal(vacuums, 1, 'a file over a third empty inside is vacuumed when asked');
        assert.equal(full.complete, true);
        assert.ok(full.processed > 0, 'processed counts the pages the vacuum gave back');
        const pagesAfter = Number(await rig.pragma('page_count'));
        assert.ok(pagesAfter < pagesBefore * 0.8, `the file shrank from ${pagesBefore} to ${pagesAfter} pages`);
        assert.equal((await store.at('main').find('sym0')).data.length, 300, 'every live file is still there');

        const again = await store.compact({ budgetMs: 60_000, full: true });
        assert.equal(vacuums, 1, 'idempotent: a packed file is not vacuumed again');
        assert.equal(again.processed, 0);
      });
    });

    it('compact on a store with nothing to free processes nothing, and a follower may not compact', async () => {
      await withRig(driver, async (rig) => {
        const leader = await rig.open({ lease: 'acquire' });
        const follower = await rig.open({ lease: 'acquire' });
        const result = await leader.compact({ budgetMs: 1000 });
        assert.deepStrictEqual({ complete: result.complete, processed: result.processed }, { complete: true, processed: 0 });
        await assert.rejects(follower.compact({ budgetMs: 1000 }), WriterBusy);
      });
    });
  });

  describe(`check (${driver})`, () => {
    it('a healthy store checks out with no problems', async () => {
      await withRig(driver, async (rig) => {
        const store = await rig.open();
        const writer = store.writer();
        await seed(writer, 5);
        writer.release();
        assert.deepStrictEqual(await store.check(), { ok: true, problems: [] });
        assert.equal((await store.status()).rebuiltAfterCorruption, undefined);
      });
    });

    it('check corrupt: overwritten pages fail the check, the files are moved aside, the store is recreated and reads say rebuilding', async () => {
      await withRig(driver, async (rig) => {
        let store = await rig.open();
        const writer = store.writer();
        await seed(writer, 120);
        writer.release();
        await store.close();

        // The root page of the reference table holds fact rows, not the schema, and neither the open nor `status`
        // reads it, so the store opens and only a check can find the damage.
        const root = Number(await rig.scalar("SELECT rootpage AS n FROM sqlite_master WHERE name = 'refs'"));
        assert.ok(root > 1);
        overwrite(rig.file, (root - 1) * PAGE, PAGE);

        const damaged = await openDatabase(rig.file, { readOnly: true, driver: driver });
        let verdict: unknown;
        try {
          verdict = damaged.pragma('quick_check');
        } catch {
          verdict = 'threw';
        } finally {
          damaged.close();
        }
        assert.notEqual(verdict, 'ok', 'the overwritten range must fail quick_check');

        store = await rig.open();
        assert.equal((await store.status()).rebuiltAfterCorruption, undefined, 'the open itself did not notice');

        await rig.clock.advance(5000);
        const result = await store.check();
        assert.equal(result.ok, false);
        assert.ok(result.problems.length >= 1);
        assert.ok(result.problems.every((line) => line.length > 0));

        const status = await store.status();
        assert.ok(status.rebuiltAfterCorruption !== undefined);
        assert.match(path.basename(status.rebuiltAfterCorruption.movedTo), /^facts\.db\.corrupt-/);
        assert.equal(fs.existsSync(status.rebuiltAfterCorruption.movedTo), true, 'the damaged file is kept as evidence');
        assert.ok(fs.readdirSync(rig.dir).some((name) => name.includes(QUARANTINE_MARK)));
        assert.deepStrictEqual(status.worktrees, []);
        await assert.rejects(store.at('main').find('sym0'), UnknownWorktree);

        const fresh = store.writer();
        await fresh.commitFile({ worktree: 'main', path: generatedPath(0), hash: generatedHash(0), facts: generatedFacts(0) });
        assert.equal((await store.at('main').find('sym0')).degraded?.includes('rebuilding'), true);
        await fresh.setOverlay('main', 'refs/heads/main', new Map([[generatedPath(0), generatedHash(0)]]));
        const after = await store.at('main').find('sym0');
        assert.equal(after.data.length, 1);
        assert.equal(after.degraded?.includes('rebuilding') ?? false, false);
        fresh.release();
        assert.deepStrictEqual(await store.check(), { ok: true, problems: [] }, 'the rebuilt store is healthy');
      });
    });

    it('a follower may not check', async () => {
      await withRig(driver, async (rig) => {
        await rig.open({ lease: 'acquire' });
        const follower = await rig.open({ lease: 'acquire' });
        await assert.rejects(follower.check(), WriterBusy);
      });
    });
  });

  describe(`maintain (${driver})`, () => {
    it('budget: a generous budget collects, compacts and checks in that order and reports complete', async () => {
      await withRig(driver, async (rig) => {
        const store = await rig.open({ chunkSize: 50 });
        const writer = store.writer();
        await seed(writer, 120);
        await reseed(writer, 120, 120);
        writer.release();

        const order: string[] = [];
        lifecycleTestHooks.onTask = (name) => order.push(name);
        const result = await store.maintain(60_000);
        assert.deepStrictEqual(order, ['collect', 'compact', 'check']);
        assert.equal(result.complete, true);
        assert.ok(result.processed >= 120, 'at least the collected files are counted');
        assert.equal(Number(await rig.pragma('freelist_count')), 0, 'compact ran after collect freed the pages');
        assert.equal((await store.at('main').find('sym0')).data.length, 120);
      });
    });

    it('budget: a tiny budget does at least one chunk of collect, reports incomplete, and later calls finish', async () => {
      await withRig(driver, async (rig) => {
        const store = await rig.open({ chunkSize: 50 });
        const writer = store.writer();
        await seed(writer, 120);
        await reseed(writer, 120, 120);
        writer.release();

        const first = await store.maintain(1);
        assert.equal(first.complete, false);
        assert.ok(first.processed >= 50, 'one chunk of collect at least');
        let calls = 0;
        let result = first;
        while (!result.complete && calls < 50) {
          result = await store.maintain(1);
          calls += 1;
        }
        assert.equal(result.complete, true);
        assert.equal(Number(await rig.pragma('freelist_count')), 0);
        const again = await store.maintain(1);
        assert.equal(again.complete, true);
        assert.equal(again.processed, 0, 'idempotent once everything is done');
      });
    });

    it('WriterBusy: maintain throws while an in-process writer is out or another process holds the lease, and frees the slot when it ends', async () => {
      await withRig(driver, async (rig) => {
        const leader = await rig.open({ lease: 'acquire' });
        const follower = await rig.open({ lease: 'acquire' });
        const writer = leader.writer();
        await assert.rejects(leader.maintain(1000), WriterBusy, 'the in-process slot is taken');
        writer.release();
        await assert.rejects(follower.maintain(1000), WriterBusy, 'another holder has the lease');

        const done = await leader.maintain(1000);
        assert.equal(done.complete, true);
        const again = leader.writer(); // maintain gave the slot back
        again.release();
      });
    });

    it('maintain gives the slot back when a task fails', async () => {
      await withRig(driver, async (rig) => {
        const store = await rig.open();
        lifecycleTestHooks.onTask = (name) => {
          if (name === 'compact') throw new Error('compact failed on purpose');
        };
        await assert.rejects(store.maintain(1000), /compact failed on purpose/);
        lifecycleTestHooks.onTask = undefined;
        store.writer().release();
      });
    });

    it('maintain rejects a budget that is not a finite number of milliseconds, zero or more', async () => {
      await withRig(driver, async (rig) => {
        const store = await rig.open();
        await assert.rejects(store.maintain(-1), RangeError);
        await assert.rejects(store.maintain(Number.NaN), RangeError);
        await assert.rejects(store.maintain(Number.POSITIVE_INFINITY), RangeError);
        await assert.rejects(store.maintain(1, { full: 'yes' } as unknown as StoreMaintainOptions), RangeError);
        await assert.rejects(store.maintain(1, null as unknown as StoreMaintainOptions), RangeError);
        for (const checkIntervalMs of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
          await assert.rejects(store.maintain(1, { checkIntervalMs }), RangeError);
          await assert.rejects(store.check({ checkIntervalMs }), RangeError);
        }
        assert.equal((await store.maintain(1, {})).complete, true, 'an empty options object is the default upkeep');
      });
    });
  });

  describe(`check interval (${driver})`, () => {
    const HOUR = 3_600_000;
    const DAY = 24 * HOUR;

    /** Count the integrity checks that really ran. */
    function countChecks(): { count: number } {
      const seen = { count: 0 };
      lifecycleTestHooks.onTask = (name) => {
        if (name === 'check') seen.count += 1;
      };
      return seen;
    }

    /** One upkeep run with the idle policy. */
    const upkeep = async (store: FactStore): Promise<void> => {
      assert.equal((await store.maintain(60_000, IDLE_MAINTENANCE)).complete, true);
    };

    it('the check runs once in its interval', async () => {
      await withRig(driver, async (rig) => {
        const store = await rig.open();
        const checks = countChecks();
        await upkeep(store);
        await rig.clock.advance(HOUR);
        await upkeep(store);
        assert.equal(checks.count, 1, 'two runs within one day check once');
        await rig.clock.advance(DAY - HOUR - 1);
        await upkeep(store);
        assert.equal(checks.count, 1);
        await rig.clock.advance(1);
        await upkeep(store);
        assert.equal(checks.count, 2, 'the run after a day checks again');
      });
    });

    it('after a crash the next run checks, whatever the time is', async () => {
      await withRig(driver, async (rig) => {
        let store = await rig.open();
        const checks = countChecks();
        await upkeep(store);
        await store.close();
        store = await rig.open();
        await upkeep(store);
        assert.equal(checks.count, 1, 'a clean close and open keeps the time of the last check');
        await store.close();

        markDirty(rig.dir); // what a killed writer leaves behind
        store = await rig.open();
        await upkeep(store);
        assert.equal(checks.count, 2);
        await upkeep(store);
        assert.equal(checks.count, 2, 'and the interval holds again from that check');
      });
    });

    it('after a takeover from a leader that died the next run checks', async () => {
      await withRig(driver, async (rig) => {
        const leader = await rig.open({ lease: 'acquire' });
        const changes: boolean[] = [];
        const follower = await rig.open({
          lease: 'acquire',
          takeover: { retryMinMs: 100, retryMaxMs: 100, random: () => 0 },
          onLeaseChange: (held) => changes.push(held),
        });
        const checks = countChecks();
        await upkeep(leader);
        await upkeep(leader);
        assert.equal(checks.count, 1);
        await leader.close();
        markDirty(rig.dir);

        await rig.clock.advance(100);
        await pollUntil(10_000, 'the takeover', () => changes.length > 0);
        await upkeep(follower);
        assert.equal(checks.count, 2);
      });
    });

    it('`check` runs at once and sets the time of the last check', async () => {
      await withRig(driver, async (rig) => {
        const store = await rig.open();
        const checks = countChecks();
        await upkeep(store);
        await rig.clock.advance(23 * HOUR);
        assert.deepStrictEqual(await store.check(), { ok: true, problems: [] });
        assert.equal(checks.count, 2, 'a check that was asked for does not wait for the interval');
        await rig.clock.advance(2 * HOUR);
        await upkeep(store);
        assert.equal(checks.count, 2, 'two hours after the check that was asked for, none is due');
        await rig.clock.advance(22 * HOUR);
        await upkeep(store);
        assert.equal(checks.count, 3);
      });
    });

    it('a clock that went back does not put the check off', async () => {
      await withRig(driver, async (rig) => {
        await rig.clock.advance(10 * DAY);
        const store = await rig.open();
        const checks = countChecks();
        await upkeep(store);
        await store.close();

        const deps: StoreDeps = { resolver: noResolver, clock: new FakeClock(1000), gitHas: async () => true };
        const earlier = await openFactStore(rig.dir, deps, { driver, repo: 'repo', version: '9.9.9' });
        try {
          await upkeep(earlier);
          assert.equal(checks.count, 2, 'a last check in the future counts as none');
          await upkeep(earlier);
          assert.equal(checks.count, 2);
        } finally {
          await earlier.close();
        }
      });
    });
  });

  describe(`idle policy (${driver})`, () => {
    /** Count full VACUUMs. */
    function countVacuums(): { count: number } {
      const seen = { count: 0 };
      lifecycleTestHooks.onVacuum = () => {
        seen.count += 1;
      };
      return seen;
    }

    it('idle policy: fragmentation is vacuumed once on the idle request, never without it, and the second call does nothing', async () => {
      await withRig(driver, async (rig) => {
        const store = await rig.open();
        await scatteredEdits(store, 300, 1500);
        await store.maintain(60_000); // collect and compact, no request
        assert.equal(Number(await rig.pragma('freelist_count')), 0, 'the setup leaves no free page');
        assert.ok((await unusedFraction(rig)) > 1 / 3, 'and a file more than a third empty inside');
        const pagesBefore = Number(await rig.pragma('page_count'));

        const vacuums = countVacuums();
        await store.maintain(60_000);
        assert.equal(vacuums.count, 0, 'no VACUUM without the option');
        assert.equal(Number(await rig.pragma('page_count')), pagesBefore, 'and the size is unchanged');

        const idle = await store.maintain(60_000, IDLE_MAINTENANCE);
        assert.equal(vacuums.count, 1, 'exactly one VACUUM on the idle request');
        assert.equal(idle.complete, true);
        assert.ok(Number(await rig.pragma('page_count')) < pagesBefore * 0.8, 'the page count dropped');
        assert.ok((await unusedFraction(rig)) < 1 / 3, 'and the empty space inside pages is below a third');
        assert.equal((await store.at('main').find('sym0')).data.length, 300, 'every live file is still there');

        const again = await store.maintain(60_000, IDLE_MAINTENANCE);
        assert.equal(vacuums.count, 1, 'idempotent: the second call does not vacuum');
        assert.equal(again.processed, 0);
      });
    });

    it('idle policy: more than a quarter of the file free ends in one VACUUM at or below the fresh-equivalent size', async () => {
      await withRig(driver, async (rig) => {
        const store = await rig.open();
        await withFreePages(rig, store, 400, 400);
        assert.ok(Number(await rig.pragma('freelist_count')) * 4 > Number(await rig.pragma('page_count')));
        const vacuums = countVacuums();
        const result = await store.maintain(60_000, IDLE_MAINTENANCE);
        assert.equal(result.complete, true);
        assert.equal(vacuums.count, 1, 'the pre-check subsumes the incremental slices');
        assert.equal(Number(await rig.pragma('freelist_count')), 0);
        const fresh = await freshSize(rig, driver, 400, 400);
        assert.ok((await store.status()).sizeBytes <= fresh, `the store is at or below a fresh build (${fresh})`);
      });
    });

    it('collect not finished: a VACUUM never runs before the retired rows are gone', async () => {
      await withRig(driver, async (rig) => {
        const store = await rig.open({ chunkSize: 5 });
        await withFreePages(rig, store, 400, 400);
        const writer = store.writer();
        await reseed(writer, 20, 5000); // 20 more retired versions: four chunks of work for collect
        writer.release();
        assert.ok(Number(await rig.pragma('freelist_count')) * 4 > Number(await rig.pragma('page_count')), 'the threshold is crossed');

        const vacuums = countVacuums();
        const first = await store.maintain(0, IDLE_MAINTENANCE);
        assert.equal(first.complete, false);
        assert.equal(vacuums.count, 0, 'collect has not finished, so nothing is vacuumed');

        const later = await store.maintain(60_000, IDLE_MAINTENANCE);
        assert.equal(later.complete, true);
        assert.equal(vacuums.count, 1, 'a later call that finishes collect vacuums');
        assert.equal(Number(await rig.pragma('freelist_count')), 0);
      });
    });

    it('second chance: free pages returned first can push the rest over the empty-space threshold in the same call', async () => {
      await withRig(driver, async (rig) => {
        const store = await rig.open();
        // Sized so that the two preconditions below hold. The tables and indexes of the answer sets (plan 06-10) start empty,
        // and at 600 files their nine pages alone took this store past a third empty inside.
        await scatteredEdits(store, 660, 594);
        await store.collect({ budgetMs: 60_000 });
        const free = Number(await rig.pragma('freelist_count'));
        const pages = Number(await rig.pragma('page_count'));
        assert.ok(free * 4 <= pages && free * 5 > pages, `the setup leaves about 20 percent free (${free} of ${pages})`);
        assert.ok((await unusedFraction(rig)) <= 1 / 3, 'and not yet a third empty inside');

        const vacuums = countVacuums();
        const result = await store.maintain(60_000, IDLE_MAINTENANCE);
        assert.equal(result.complete, true);
        assert.equal(vacuums.count, 1, 'vacuumed in the same call');
        assert.equal(Number(await rig.pragma('freelist_count')), 0);
        assert.ok((await unusedFraction(rig)) < 1 / 3);
      });
    });

    it('direct compact with full keeps its meaning: a VACUUM only when the file is worth it', async () => {
      await withRig(driver, async (rig) => {
        const store = await rig.open();
        await withFreePages(rig, store, 400, 20); // a little free, not worth a VACUUM
        const vacuums = countVacuums();
        await store.compact({ budgetMs: 60_000, full: true });
        assert.equal(vacuums.count, 0);
      });
    });

    it('no dbstat: the idle request vacuums after a collect that deleted files, and only then', async () => {
      await withRig(driver, async (rig) => {
        lifecycleTestHooks.noDbstat = true;
        const store = await rig.open();
        await scatteredEdits(store, 600, 540);
        const vacuums = countVacuums();
        const first = await store.maintain(60_000, IDLE_MAINTENANCE);
        assert.equal(first.complete, true);
        assert.equal(vacuums.count, 1, 'the collect deleted files in this call');
        assert.equal(Number(await rig.pragma('freelist_count')), 0);

        await store.maintain(60_000, IDLE_MAINTENANCE);
        assert.equal(vacuums.count, 1, 'a call that deletes nothing does not vacuum');
      });
    });

    it('no dbstat: a direct full compaction follows the free-page rule only', async () => {
      await withRig(driver, async (rig) => {
        lifecycleTestHooks.noDbstat = true;
        const store = await rig.open();
        await scatteredEdits(store, 600, 540);
        await store.collect({ budgetMs: 60_000 });
        const free = Number(await rig.pragma('freelist_count'));
        assert.ok(free > 0 && free * 4 <= Number(await rig.pragma('page_count')));
        const vacuums = countVacuums();
        const result = await store.compact({ budgetMs: 60_000, full: true });
        assert.equal(vacuums.count, 0);
        assert.equal(result.processed, free);
      });
    });
  });

  describe(`refresh of stale files (${driver})`, () => {
    it('refresh: a stale file keeps serving, and committing the same hash with new facts replaces them and clears the flag', async () => {
      await withRig(driver, async (rig) => {
        const store = await rig.open();
        const writer = store.writer();
        const hash = generatedHash(7);
        await writer.commitFile({ worktree: 'main', path: 'a.ts', hash, facts: named('a.ts', hash, '0.23.2', ['oldName']) });
        assert.equal(await writer.markStale({ module: 'typescript', grammarVersion: '9.9.9' }), 1);

        const stale = await store.at('main').find('oldName');
        assert.equal(stale.data.length, 1, 'the old facts keep serving');
        assert.equal(stale.degraded?.includes('stale'), true);
        assert.deepStrictEqual(stale.watermark.stalePaths, ['a.ts']);

        const refreshed = await writer.commitFile({ worktree: 'main', path: 'a.ts', hash, facts: named('a.ts', hash, '9.9.9', ['newName']) });
        assert.equal(refreshed.status, 'committed');
        const current = await store.at('main').find('newName');
        assert.equal(current.data.length, 1);
        assert.equal((await store.at('main').find('oldName')).data.length, 0, 'the old symbol is gone');
        assert.deepStrictEqual(current.watermark.stalePaths, []);
        assert.equal(current.degraded?.includes('stale') ?? false, false);

        const repeat = await writer.commitFile({ worktree: 'main', path: 'a.ts', hash, facts: named('a.ts', hash, '9.9.9', ['newName']) });
        assert.equal(repeat.status, 'unchanged');
        writer.release();
      });
    });
  });
}

describe('maintainStore splits one budget between the tasks', () => {
  function tasks(spent: { collect: number; compact: number }, seen: { collect?: number; compact?: number }, complete = true): MaintainTasks {
    const result = (processed: number, spentMs: number, done: boolean): MaintenanceResult => ({ complete: done, spentMs, processed });
    return {
      async collect(options: MaintenanceOptions) {
        seen.collect = options.budgetMs;
        return result(3, spent.collect, complete);
      },
      async compact(options: MaintenanceOptions) {
        seen.compact = options.budgetMs;
        return result(5, spent.compact, true);
      },
      async check(): Promise<CheckResult> {
        return { ok: true, problems: [] };
      },
    };
  }

  it('collect gets half, compact a third and what collect left unused, and the totals add up', async () => {
    const clock = new FakeClock(0);
    const seen: { collect?: number; compact?: number } = {};
    const result = await maintainStore(tasks({ collect: 40, compact: 10 }, seen), clock, 300);
    assert.equal(seen.collect, 150);
    assert.equal(seen.compact, 100 + (150 - 40));
    assert.deepStrictEqual(result, { complete: true, spentMs: 0, processed: 8 });
  });

  it('time collect overspent is not carried backwards, and an unfinished collect makes the run incomplete', async () => {
    const clock = new FakeClock(0);
    const seen: { collect?: number; compact?: number } = {};
    const result = await maintainStore(tasks({ collect: 400, compact: 0 }, seen, false), clock, 300);
    assert.equal(seen.compact, 100);
    assert.equal(result.complete, false);
  });

  it('a failed check counts its problems and still completes', async () => {
    const clock = new FakeClock(0);
    const failing: MaintainTasks = {
      ...tasks({ collect: 0, compact: 0 }, {}),
      async check() {
        return { ok: false, problems: ['row 3 missing from index', 'page 9 is not a btree page'] };
      },
    };
    const result = await maintainStore(failing, clock, 100);
    assert.equal(result.complete, true);
    assert.equal(result.processed, 3 + 5 + 2);
  });
});

describe('test hygiene (IN-08)', () => {
  it('no lifecycle hook is set when the last test of the file starts', () => {
    assert.deepStrictEqual(Object.values(lifecycleTestHooks).filter((hook) => hook !== undefined), []);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Plan 06-11: the upkeep removes the compiler's answers that no snapshot uses (MAP-18).
// ---------------------------------------------------------------------------------------------------------

const RUN: SymbolIdentity = { repo: 'repo', path: 'src/lib.ts', qualifiedName: 'run', kind: 'function' };
const blob = (n: number): string => n.toString(16).padStart(40, '0');

/** A resolver that binds every site to `run`, and counts its calls. */
function bindingRun(): { readonly resolver: Resolver; readonly calls: () => number } {
  let calls = 0;
  const resolver: Resolver = async function* (sites) {
    calls += 1;
    for (const site of sites) yield { site, target: RUN, confidence: 'EXTRACTED', resolver: 'scripted' };
  };
  return { resolver, calls: () => calls };
}

/** A file that imports `run` and calls it once, on line `line`. */
async function commitCaller(writer: Writer, worktree: string, file: string, n: number, line: number): Promise<void> {
  await writer.commitFile({
    worktree,
    path: file,
    hash: blob(n),
    facts: {
      ...named(file, blob(n), '0.23.2', ['main']),
      imports: [{ path: './lib', span: span(0), style: 'es', bindings: [{ imported: 'run', local: 'run' }] }],
      refSites: [{ name: 'run', span: span(line), kind: 'call', enclosing: 0, importPath: './lib' }],
    },
  });
}

/**
 * `main` calls `run` in src/use.ts; `other` holds the same file and one more, src/extra.ts. The compiler has answered
 * both, so the two share the set of src/use.ts and only `other` has one for src/extra.ts.
 */
async function twoAnswered(store: FactStore): Promise<void> {
  const writer = store.writer();
  for (const worktree of ['main', 'other']) {
    await writer.commitFile({ worktree, path: 'src/lib.ts', hash: blob(1), facts: named('src/lib.ts', blob(1), '0.23.2', ['run']) });
    await commitCaller(writer, worktree, 'src/use.ts', 2, 3);
  }
  await commitCaller(writer, 'other', 'src/extra.ts', 3, 5);
  writer.release();
  for (const worktree of ['main', 'other']) assert.equal((await store.resolve(worktree, { budgetMs: 60_000 })).complete, true);
}

/** The sets, the rows that belong to them and the pointers, as counts. */
async function stored(rig: Rig): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const table of ['answer_sets', 'answer_set_edges', 'answer_set_asked', 'snapshot_answer_sets']) {
    out[table] = await rig.scalar(`SELECT count(*) AS n FROM ${table}`);
  }
  return out;
}

const counts = (sets: number, pointers: number): Record<string, unknown> => ({
  answer_sets: sets,
  answer_set_edges: sets,
  answer_set_asked: sets,
  snapshot_answer_sets: pointers,
});

const references = async (store: FactStore, worktree: string): Promise<string> => JSON.stringify(await store.at(worktree).refs(RUN));

for (const driver of ['node:sqlite', 'better-sqlite3'] as const satisfies readonly DriverName[]) {
  describe(`unused answer sets (${driver})`, () => {
    const answered = async (
      run: (rig: Rig, store: FactStore, calls: () => number) => Promise<void>,
      extra: Partial<StoreOpenOptions> = {},
    ): Promise<void> => {
      const { resolver, calls } = bindingRun();
      await withRig(driver, async (rig) => {
        const deps: StoreDeps = { resolver, clock: rig.clock, gitHas: async () => true };
        const store = await openFactStore(rig.dir, deps, { driver, repo: 'repo', version: '9.9.9', ...extra });
        try {
          await twoAnswered(store);
          await run(rig, store, calls);
        } finally {
          await store.close();
        }
      });
    };

    it('a forgotten worktree: its pointers go, then the sets only it used; a set another snapshot uses stays', async () => {
      await answered(async (rig, store, calls) => {
        assert.deepStrictEqual(await stored(rig), counts(2, 3));
        const before = await references(store, 'main');
        const asked = calls();

        await store.forgetWorktree('other');
        assert.deepStrictEqual(await stored(rig), counts(2, 1), 'the pointers of the forgotten worktree are gone');

        const result = await store.maintain(60_000);
        assert.equal(result.complete, true);
        assert.deepStrictEqual(await stored(rig), counts(1, 1));
        assert.equal(await references(store, 'main'), before);
        assert.equal(calls(), asked, 'the set in use still answers');
      });
    });

    it('the pointers and sets of a snapshot no overlay has any more go, with no question in between', async () => {
      await answered(async (rig, store) => {
        const writer = store.writer();
        await commitCaller(writer, 'other', 'src/extra.ts', 4, 7);
        writer.release();

        const result = await store.collect({ budgetMs: 60_000 });
        assert.equal(result.complete, true);
        assert.equal(result.processed, 2, 'the old version of src/extra.ts and its set');
        assert.deepStrictEqual(await stored(rig), counts(1, 1), 'the set of src/use.ts stays for main');
      });
    });

    it('with a budget of zero the sets go one piece at a time, and complete covers them', async () => {
      await answered(async (rig, store) => {
        await store.forgetWorktree('other');
        await store.forgetWorktree('main');
        assert.deepStrictEqual(await stored(rig), counts(2, 0));

        const seen: unknown[] = [];
        let complete = false;
        for (let call = 0; call < 20 && !complete; call += 1) {
          complete = (await store.maintain(0)).complete;
          seen.push(await rig.scalar('SELECT count(*) AS n FROM answer_sets'));
        }
        assert.ok(complete);
        assert.deepStrictEqual([...new Set(seen)], [2, 1, 0]);
        assert.deepStrictEqual(await stored(rig), counts(0, 0));
        const again = await store.collect({ budgetMs: 60_000 });
        assert.deepStrictEqual({ complete: again.complete, processed: again.processed }, { complete: true, processed: 0 });
      }, { chunkSize: 1 });
    });

    it('a store with only the earlier tables: their rows of a gone snapshot go, those of a live one stay', async () => {
      const { resolver } = bindingRun();
      await withRig(driver, async (rig) => {
        const deps: StoreDeps = { resolver, clock: rig.clock, gitHas: async () => true };
        const options = { driver, repo: 'repo', version: '9.9.9' } as const;
        const first = await openFactStore(rig.dir, deps, options);
        await twoAnswered(first);
        await first.close();
        const tamper = await openDatabase(rig.file, { driver });
        for (const table of ['answer_sets', 'answer_set_edges', 'answer_set_asked', 'answer_set_relations', 'snapshot_answer_sets']) {
          tamper.exec(`DROP TABLE ${table}`);
        }
        const overlay = new Map<string, Map<string, string>>();
        for (const row of tamper.prepare('SELECT worktree, path, hash FROM overlay_files').all()) {
          const files = overlay.get(String(row.worktree)) ?? new Map<string, string>();
          overlay.set(String(row.worktree), files.set(String(row.path), String(row.hash)));
        }
        const live = overlaySnapshotId(overlay.get('main') ?? new Map());
        for (const snapshot of [live, 'a-gone-snapshot']) {
          tamper.prepare('INSERT INTO resolved_asked VALUES (?, 1, ?, 3, 0, 4, 1, ?)').run(snapshot, 'src/use.ts', 'run');
        }
        tamper.close();

        const store = await rig.open();
        const result = await store.collect({ budgetMs: 60_000 });
        assert.equal(result.complete, true);
        assert.equal(await rig.scalar(`SELECT count(*) AS n FROM resolved_asked WHERE snapshot = '${live}'`), 1);
        assert.equal(await rig.scalar('SELECT count(*) AS n FROM resolved_asked'), 1);
      });
    });

    it('a follower reads the same answers while the leader collects', async () => {
      await answered(async (rig, store, calls) => {
        const deps: StoreDeps = { resolver: noResolver, clock: rig.clock, gitHas: async () => true };
        const follower = await openFactStore(rig.dir, deps, { driver, repo: 'repo', version: '9.9.9', lease: 'acquire' });
        const reader = await openDatabase(rig.file, { readOnly: true, driver });
        const sets = (): number => Number(reader.prepare('SELECT count(*) AS n FROM answer_sets').get()?.n);
        try {
          await assert.rejects(follower.collect({ budgetMs: 1000 }), WriterBusy, 'the follower does not hold the lease');
          await store.forgetWorktree('other');
          const before = await references(follower, 'main');
          const asked = calls();

          reader.exec('BEGIN');
          assert.equal(sets(), 2); // the read transaction starts here
          assert.equal((await store.collect({ budgetMs: 60_000 })).processed, 2, 'the retired file and its set');
          assert.equal(sets(), 2, 'a read under way sees the store as it was');
          assert.equal(await references(follower, 'main'), before);
          reader.exec('COMMIT');

          assert.equal(sets(), 1);
          assert.equal(await references(follower, 'main'), before);
          assert.equal(calls(), asked);
        } finally {
          reader.close();
          await follower.close();
        }
      }, { lease: 'acquire' });
    });
  });
}
