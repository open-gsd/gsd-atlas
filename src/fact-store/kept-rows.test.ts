/**
 * The rows that one state of a worktree shares between calls: read once per state, and read again after anything that can
 * change them. The reads are counted, never timed.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { afterEach, describe, it, mock } from 'node:test';
import { pollUntil } from '../../scripts/test-helpers/child-lines.ts';
import type { FileFacts, ImportSite, SymbolIdentity } from '../facts/index.ts';
import { loadDriver, openDatabase } from '../sqlite/index.ts';
import { FakeClock, makeTempDir, realPath } from '../test-kit/index.ts';
import { openFactStore } from './open.ts';
import type { StoreOpenOptions } from './open.ts';
import { STORE_FILE_NAME } from './schema.ts';
import type { FactStore, Resolver, StoreDeps } from './types.ts';

const noResolver: Resolver = async function* () {
  // a resolver that resolves nothing
};

const span = { startLine: 0, startColumn: 0, endLine: 0, endColumn: 10 };
const HASH = (n: number): string => n.toString(16).padStart(40, '0');

function facts(file: string, hash: string, imports: readonly string[] = [], grammarVersion = '0.23.2'): FileFacts {
  return {
    path: file,
    contentHash: hash,
    module: 'typescript',
    grammarVersion,
    symbols: [{ name: 'run', kind: 'function', span, exported: true }],
    refSites: [],
    imports: imports.map((specifier): ImportSite => ({ path: specifier, span, style: 'es' })),
    exports: [],
    parse: { errorBytes: 0, totalBytes: 10 },
  };
}

/** The statements that read every import row of a worktree, and those that read every overlay path. */
const counts = { imports: 0, overlay: 0 };

async function countStatements(): Promise<void> {
  const driver = await loadDriver('node:sqlite');
  const open = driver.open.bind(driver);
  mock.method(driver, 'open', (...args: Parameters<typeof open>) => {
    const db = open(...args);
    return new Proxy(db, {
      get(target, key) {
        if (key === 'prepare') {
          return (sql: string) => {
            if (/JOIN imports i ON i\.file_id = o\.file_id\s+WHERE o\.worktree = \?\s+ORDER BY/.test(sql)) counts.imports += 1;
            if (sql.startsWith('SELECT path, hash, file_id FROM overlay_files WHERE worktree = ? ORDER BY')) counts.overlay += 1;
            return target.prepare(sql);
          };
        }
        const value = Reflect.get(target, key) as unknown;
        return typeof value === 'function' ? (value.bind(target) as unknown) : value;
      },
    });
  });
}

interface Rig {
  readonly clock: FakeClock;
  readonly file: string;
  open(extra?: Partial<StoreOpenOptions>): Promise<FactStore>;
}

async function withRig(run: (rig: Rig) => Promise<void>): Promise<void> {
  const tmp = makeTempDir();
  const dir = path.join(realPath(tmp.path), 'store');
  const clock = new FakeClock(1000);
  const opened: FactStore[] = [];
  const deps: StoreDeps = { clock, resolver: noResolver } as unknown as StoreDeps;
  await countStatements();
  try {
    await run({
      clock,
      file: path.join(dir, STORE_FILE_NAME),
      async open(extra = {}) {
        const store = await openFactStore(dir, deps, { repo: 'r', ...extra });
        opened.push(store);
        return store;
      },
    });
  } finally {
    for (const store of opened) await store.close();
    tmp.cleanup();
  }
}

async function commit(store: FactStore, worktree: string, file: string, hash: string, imports: readonly string[] = []): Promise<void> {
  const writer = store.writer();
  await writer.commitFile({ worktree, path: file, hash, facts: facts(file, hash, imports) });
  writer.release();
}

/** `b` imports `a`; `c` imports nothing. */
async function seed(store: FactStore, worktree = 'main'): Promise<void> {
  await commit(store, worktree, 'src/a.ts', HASH(1));
  await commit(store, worktree, 'src/b.ts', HASH(2), ['./a.ts']);
  await commit(store, worktree, 'src/c.ts', HASH(3));
}

const importers = async (store: FactStore, worktree = 'main'): Promise<string[]> =>
  (await store.at(worktree).importers('src/a.ts')).data.map((record) => record.importer);

const RUN: SymbolIdentity = { repo: 'r', path: 'src/a.ts', qualifiedName: 'run', kind: 'function' };

/** The number of times the rows were read while `work` ran. */
async function readsOf(work: () => Promise<unknown>): Promise<{ imports: number; overlay: number }> {
  counts.imports = 0;
  counts.overlay = 0;
  await work();
  return { ...counts };
}

afterEach(() => mock.restoreAll());

describe('rows that one state of a worktree shares between calls', () => {
  it('are read once for many calls', async () => {
    await withRig(async (rig) => {
      const store = await rig.open();
      await seed(store);
      const read = await readsOf(async () => {
        for (let i = 0; i < 5; i += 1) {
          await store.at('main').importers('src/a.ts');
          await store.at('main').refs(RUN);
          await store.at('main').files();
        }
      });
      assert.deepStrictEqual(read, { imports: 1, overlay: 1 });
    });
  });

  it('are read again after a commit of this process, also one that changes no path', async () => {
    await withRig(async (rig) => {
      const store = await rig.open();
      await seed(store);
      assert.deepStrictEqual(await importers(store), ['src/b.ts']);
      await commit(store, 'main', 'src/c.ts', HASH(4), ['./a.ts']);
      assert.deepStrictEqual(await importers(store), ['src/b.ts', 'src/c.ts']);
      const writer = store.writer();
      await writer.setOverlay('main', 'ref', new Map([['src/a.ts', HASH(1)], ['src/c.ts', HASH(4)]]));
      writer.release();
      assert.deepStrictEqual(await importers(store), ['src/c.ts']);
      assert.deepStrictEqual([...(await store.at('main').files()).data.keys()], ['src/a.ts', 'src/c.ts']);
    });
  });

  it('are read again after a commit of another connection, even one that leaves the sequence number', async () => {
    await withRig(async (rig) => {
      const store = await rig.open();
      await seed(store);
      assert.deepStrictEqual(await importers(store), ['src/b.ts']);
      const other = await openDatabase(rig.file, { driver: await loadDriver('node:sqlite'), timeoutMs: 1000 });
      try {
        other.prepare("DELETE FROM overlay_files WHERE worktree = 'main' AND path = 'src/b.ts'").run();
      } finally {
        other.close();
      }
      assert.deepStrictEqual(await importers(store), []);
      assert.equal((await store.at('main').files()).data.size, 2);
    });
  });

  it('are read again when another worktree rewrites a file that both hold', async () => {
    await withRig(async (rig) => {
      const store = await rig.open();
      await seed(store);
      await seed(store, 'other');
      const writer = store.writer();
      await writer.markStale({ module: 'typescript', grammarVersion: 'new' });
      writer.release();
      assert.deepStrictEqual(await importers(store), ['src/b.ts']);
      const before = (await store.at('main').files()).watermark.seq;
      // The new grammar no longer sees the import. Only the sequence number of `other` moves.
      const again = store.writer();
      await again.commitFile({ worktree: 'other', path: 'src/b.ts', hash: HASH(2), facts: facts('src/b.ts', HASH(2), [], 'new') });
      again.release();
      assert.equal((await store.at('main').files()).watermark.seq, before);
      assert.deepStrictEqual(await importers(store), []);
    });
  });

  it('are read again after a compaction', async () => {
    await withRig(async (rig) => {
      const store = await rig.open();
      await seed(store);
      await importers(store);
      await store.compact({ full: true, budgetMs: 10_000 });
      assert.deepStrictEqual(await readsOf(() => importers(store)), { imports: 1, overlay: 1 });
    });
  });

  it('are read again after a takeover of the writer lease', async () => {
    await withRig(async (rig) => {
      const leader = await rig.open({ lease: 'acquire' });
      await seed(leader);
      let held = false;
      const follower = await rig.open({ lease: 'acquire', onLeaseChange: (now) => (held = now) });
      await importers(follower);
      assert.deepStrictEqual(await readsOf(() => importers(follower)), { imports: 0, overlay: 0 });
      await leader.close();
      await pollUntil(10_000, 'the follower to take over', async () => {
        await rig.clock.advance(60_000);
        return held;
      });
      assert.deepStrictEqual(await readsOf(() => importers(follower)), { imports: 1, overlay: 1 });
    });
  });

  it('are let go on request and for the worktree that was asked longest ago', async () => {
    await withRig(async (rig) => {
      const store = await rig.open();
      for (const worktree of ['one', 'two', 'three']) await seed(store, worktree);
      await importers(store, 'one');
      store.dropKeptRows('one');
      assert.deepStrictEqual(await readsOf(() => importers(store, 'one')), { imports: 1, overlay: 1 });
      await importers(store, 'two');
      assert.deepStrictEqual(await readsOf(() => importers(store, 'one')), { imports: 0, overlay: 0 });
      await importers(store, 'three');
      // `two` was asked longest ago.
      assert.deepStrictEqual(await readsOf(() => importers(store, 'one')), { imports: 0, overlay: 0 });
      assert.deepStrictEqual(await readsOf(() => importers(store, 'two')), { imports: 1, overlay: 1 });
    });
  });
});
