/**
 * The store probe (WR-02, plan 02-41): a read-only, side-effect-free classification of the store a read request
 * would otherwise open. Real stores on a temp directory made by `openFactStore`; the only double is a driver whose
 * open reports a busy database.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { DbError, loadDriver, openDatabase } from '../sqlite/index.ts';
import type { DriverModule } from '../sqlite/index.ts';
import { FakeClock, makeTempDir, realPath } from '../test-kit/index.ts';
import { WriterBusy } from './errors.ts';
import { openFactStore } from './open.ts';
import type { StoreOpenOptions } from './open.ts';
import { probeStore } from './probe.ts';
import type { FactStore, Resolver, StoreDeps } from './types.ts';

const noResolver: Resolver = async function* () {
  // a resolver that resolves nothing
};

const FILE = 'facts.db';

interface Place {
  readonly dir: string;
  readonly file: string;
  readonly location: { readonly dir: string; readonly kind: 'git-common' };
}

/** A fresh store directory under a temp tree, removed (after every connection is closed) when `run` ends. */
async function inPlace(run: (place: Place) => Promise<void>): Promise<void> {
  const tmp = makeTempDir();
  try {
    const dir = path.join(realPath(tmp.path), 'store');
    fs.mkdirSync(dir);
    await run({ dir, file: path.join(dir, FILE), location: { dir, kind: 'git-common' } });
  } finally {
    tmp.cleanup();
  }
}

/** Create a real store with the given extra options, then close it (it leaves a clean database file). */
async function makeStore(place: Place, extra: Partial<StoreOpenOptions> = {}): Promise<void> {
  const deps: StoreDeps = { resolver: noResolver, clock: new FakeClock(1000), gitHas: async () => true };
  const store = await openFactStore(place.dir, deps, { repo: 'repo', ...extra });
  await store.close();
}

/** Put overlay rows straight into the file: `[worktree, dropped]`. */
async function addOverlays(place: Place, rows: ReadonlyArray<readonly [string, number]>): Promise<void> {
  const db = await openDatabase(place.file, { timeoutMs: 1000 });
  try {
    const insert = db.prepare('INSERT INTO overlays (worktree, ref, seq, dropped) VALUES (?, ?, ?, ?)');
    rows.forEach(([worktree, dropped], index) => {
      insert.run(worktree, 'HEAD', index + 1, dropped);
    });
    db.pragma('wal_checkpoint', 'TRUNCATE');
  } finally {
    db.close();
  }
}

/**
 * Every file in the directory: name, size and content hash, except the two names a read-only connection to a
 * write-ahead-log database leaves behind: the wal-index `facts.db-shm`, and an EMPTY `facts.db-wal`. Those exact
 * names, and an empty log, are the only tolerance; a log with content is a write and shows.
 */
function fingerprint(dir: string): string[] {
  const out: string[] = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const bytes = name.endsWith('-shm') ? Buffer.alloc(0) : fs.readFileSync(path.join(dir, name));
    if (name === `${FILE}-shm`) continue;
    if (name === `${FILE}-wal` && bytes.length === 0) continue;
    out.push(`${name}:${String(bytes.length)}:${createHash('sha256').update(bytes).digest('hex')}`);
  }
  return out;
}

describe('probeStore', () => {
  it('indexed: a current-schema store with a live overlay', async () => {
    await inPlace(async (place) => {
      await makeStore(place);
      await addOverlays(place, [['/work/main', 0]]);
      assert.equal(await probeStore(place.location), 'indexed');
    });
  });

  it('empty: a current-schema store with no overlay, or only dropped overlays', async () => {
    await inPlace(async (place) => {
      await makeStore(place);
      assert.equal(await probeStore(place.location), 'empty', 'created and never built');
      await addOverlays(place, [['/work/gone', 1]]);
      assert.equal(await probeStore(place.location), 'empty', 'every overlay was dropped');
      await addOverlays(place, [['/work/main', 0]]);
      assert.equal(await probeStore(place.location), 'indexed', 'one live overlay among the dropped ones');
    });
  });

  it('older schema: nothing to read, with or without an overlay', async () => {
    await inPlace(async (place) => {
      await makeStore(place, { schemaVersion: 0 });
      assert.equal(await probeStore(place.location), 'older_schema');
      await addOverlays(place, [['/work/main', 0]]);
      assert.equal(await probeStore(place.location), 'older_schema');
    });
  });

  it('newer schema: reported so the tenant can answer schema_too_new', async () => {
    await inPlace(async (place) => {
      await makeStore(place, { schemaVersion: 3 }); // one above the build's schema version 2 (plan 03-24)
      assert.equal(await probeStore(place.location), 'newer_schema');
    });
  });

  it('unreadable: a file that is not a database, a zero-byte file, and a database without a meta table', async () => {
    await inPlace(async (place) => {
      fs.writeFileSync(place.file, 'this is not a database file at all, it is just text'.repeat(40));
      assert.equal(await probeStore(place.location), 'unreadable', 'not a database');
      fs.writeFileSync(place.file, '');
      assert.equal(await probeStore(place.location), 'unreadable', 'zero bytes');
      fs.rmSync(place.file);
      const db = await openDatabase(place.file, { timeoutMs: 1000 });
      db.exec('CREATE TABLE unrelated (x INTEGER)');
      db.close();
      assert.equal(await probeStore(place.location), 'unreadable', 'no meta table');
      fs.rmSync(place.file, { force: true });
      assert.equal(await probeStore(place.location), 'unreadable', 'the file vanished');
    });
  });

  it('a store whose lease is held by a leader that is open and writing still gives indexed, without waiting', async () => {
    await inPlace(async (place) => {
      await makeStore(place);
      await addOverlays(place, [['/work/main', 0]]);
      const deps: StoreDeps = { resolver: noResolver, clock: new FakeClock(1000), gitHas: async () => true };
      const leader = await openFactStore(place.dir, deps, { repo: 'repo', lease: 'acquire' });
      try {
        assert.equal((await leader.status()).writerLeaseHeld, true);
        const started = Date.now();
        assert.equal(await probeStore(place.location), 'indexed');
        assert.ok(Date.now() - started < 2000, 'a probe never waits on the writer');
      } finally {
        await leader.close();
      }
    });
  });

  it('busy counts as indexed: an indeterminate probe never withholds a tenant', async () => {
    await inPlace(async (place) => {
      await makeStore(place);
      const real = await loadDriver('node:sqlite');
      const busy: DriverModule = {
        name: real.name,
        open() {
          throw new DbError('busy', 'database is locked', 5);
        },
      };
      assert.equal(await probeStore(place.location, { kit: { driver: busy } }), 'indexed');
      const odd: DriverModule = {
        name: real.name,
        open() {
          throw new Error('something nobody expected');
        },
      };
      assert.equal(await probeStore(place.location, { kit: { driver: odd } }), 'indexed', 'any other indeterminate error counts too');
    });
  });

  it('changes nothing: the store directory is identical before and after, and no lease or metrics file appears', async () => {
    await inPlace(async (place) => {
      await makeStore(place);
      await addOverlays(place, [['/work/main', 0]]);
      const before = fingerprint(place.dir);
      for (let round = 0; round < 3; round += 1) assert.equal(await probeStore(place.location), 'indexed');
      assert.deepEqual(fingerprint(place.dir), before);
      const names = fs.readdirSync(place.dir);
      for (const created of ['lease.db', 'lease.json', 'metrics.db']) assert.equal(names.includes(created), false, created);
    });
  });
});

/** Run one statement list on the store file through a connection of its own, and fold the write-ahead log into the file. */
async function onFile<T>(place: Place, run: (db: Awaited<ReturnType<typeof openDatabase>>) => T): Promise<T> {
  const db = await openDatabase(place.file, { timeoutMs: 1000 });
  try {
    return run(db);
  } finally {
    db.close();
  }
}

/** The values of the `built` rows of the store file. */
const builtRows = (place: Place): Promise<string[]> =>
  onFile(place, (db) =>
    db
      .prepare("SELECT value FROM meta WHERE name = 'built'")
      .all()
      .map((row) => String(row.value)),
  );

const insertBuiltRow = (place: Place): Promise<void> => onFile(place, (db) => db.exec("INSERT INTO meta (name, value) VALUES ('built', '1')"));

/** Damage the store so that `quick_check` fails while every table, `meta` among them, can still be read. */
const failQuickCheck = (place: Place): Promise<void> =>
  onFile(place, (db) => {
    db.exec('CREATE TABLE damage (x INTEGER CHECK (x > 0))');
    db.exec('PRAGMA ignore_check_constraints = ON');
    db.exec('INSERT INTO damage (x) VALUES (0)');
  });

/** Open the store of `place` with the writer lease (a second one that is open at the same time follows), on `clock`. */
function opener(place: Place): (extra?: Partial<StoreOpenOptions>, clock?: FakeClock) => Promise<FactStore> {
  return (extra = {}, clock = new FakeClock(1000)) =>
    openFactStore(place.dir, { resolver: noResolver, clock, gitHas: async () => true }, { repo: 'repo', lease: 'acquire', ...extra });
}

describe('the built mark: a store remembers that somebody built it (D-02)', () => {
  it('a built store without a live worktree is built_empty', async () => {
    await inPlace(async (place) => {
      await makeStore(place);
      assert.equal(await probeStore(place.location), 'empty', 'created and never built');
      await insertBuiltRow(place);
      assert.equal(await probeStore(place.location), 'built_empty', 'built, and no overlay');
      await addOverlays(place, [['/work/gone', 1]]);
      assert.equal(await probeStore(place.location), 'built_empty', 'every overlay was dropped');
      await addOverlays(place, [['/work/main', 0]]);
      assert.equal(await probeStore(place.location), 'indexed', 'a live overlay still says indexed');
    });
  });

  it('a store with a live overlay and no mark gets the mark when a writer opens it, and a follower never writes it', async () => {
    await inPlace(async (place) => {
      const open = opener(place);
      await makeStore(place);
      const leader = await open();
      await addOverlays(place, [['/work/main', 0]]);
      const clock = new FakeClock(1000);
      let tookOver = (): void => {};
      const taken = new Promise<void>((resolve) => {
        tookOver = resolve;
      });
      const follower = await open({ takeover: { retryMinMs: 10, retryMaxMs: 10 }, onLeaseChange: () => tookOver() }, clock);
      try {
        assert.equal((await follower.status()).writerLeaseHeld, false);
        assert.deepEqual(await builtRows(place), [], 'a follower writes nothing');
        await leader.close();
        await clock.advance(10);
        await taken;
        assert.deepEqual(await builtRows(place), ['1'], 'the follower that took over writes it');
        assert.equal((await follower.status()).built, true);
      } finally {
        await follower.close();
      }
    });
    await inPlace(async (place) => {
      await makeStore(place);
      await addOverlays(place, [['/work/main', 0]]);
      await (await opener(place)()).close();
      assert.deepEqual(await builtRows(place), ['1'], 'the next writer to open a store of an earlier Atlas writes it');
      await onFile(place, (db) => db.exec('UPDATE overlays SET dropped = 1'));
      assert.equal(await probeStore(place.location), 'built_empty');
    });
    await inPlace(async (place) => {
      await makeStore(place);
      await addOverlays(place, [['/work/gone', 1]]);
      await (await opener(place)()).close();
      assert.deepEqual(await builtRows(place), [], 'no live overlay: nothing says that somebody built it');
    });
  });

  it('markBuilt() twice leaves one row, and a follower is refused like every other write', async () => {
    await inPlace(async (place) => {
      const open = opener(place);
      const leader = await open();
      const follower = await open();
      try {
        assert.equal(typeof leader.markBuilt, 'function', 'the store can be marked');
        assert.equal((await leader.status()).built, false);
        await assert.rejects(async () => follower.markBuilt(), WriterBusy);
        assert.deepEqual(await builtRows(place), []);
        await leader.markBuilt();
        await leader.markBuilt();
        assert.deepEqual(await builtRows(place), ['1']);
        assert.equal((await leader.status()).built, true);
        assert.equal((await follower.status()).built, true, 'a follower reads it');
      } finally {
        await follower.close();
        await leader.close();
      }
    });
  });

  it('a store recreated after damage keeps the mark when the damaged file could be read', async () => {
    await inPlace(async (place) => {
      await makeStore(place);
      await insertBuiltRow(place);
      await failQuickCheck(place);
      fs.writeFileSync(path.join(place.dir, 'dirty'), '1');
      const store = await opener(place)();
      try {
        const status = await store.status();
        assert.notEqual(status.rebuiltAfterCorruption, undefined, 'the damaged file was moved aside');
        assert.equal(status.built, true);
      } finally {
        await store.close();
      }
      assert.equal(await probeStore(place.location), 'built_empty');
    });
    await inPlace(async (place) => {
      await makeStore(place);
      await insertBuiltRow(place);
      const store = await opener(place)();
      try {
        await failQuickCheck(place);
        assert.equal((await store.check()).ok, false);
        const status = await store.status();
        assert.notEqual(status.rebuiltAfterCorruption, undefined, 'check moved the damaged file aside');
        assert.equal(status.built, true);
      } finally {
        await store.close();
      }
    });
  });

  it('a store recreated from a file that could not be read is empty', async () => {
    await inPlace(async (place) => {
      await makeStore(place);
      await insertBuiltRow(place);
      fs.writeFileSync(place.file, 'this is not a database file at all, it is just text'.repeat(40));
      const store = await opener(place)();
      try {
        assert.equal((await store.status()).built, false);
      } finally {
        await store.close();
      }
      assert.equal(await probeStore(place.location), 'empty');
    });
  });
});
