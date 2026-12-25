/**
 * The catalog on both SQLite drivers: the conformance suite of `contract.ts`, and the cases that need the file itself
 * (its schema version, a damaged row, a second process).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Worker } from 'node:worker_threads';

import { loadDriver, openDatabase } from '../../sqlite/index.ts';
import type { Db, DriverName } from '../../sqlite/index.ts';
import { makeTempDir } from '../../test-kit/index.ts';
import { SchemaTooNew } from '../errors.ts';
import { catalogContract, sdkRecord, symbolRow } from './contract.ts';
import { openCatalog } from './store.ts';
import type { Catalog } from './types.ts';

const NEW_TABLES = ['rule_families', 'rules', 'memory_links', 'sources'];

/** A worker that holds the write lock inside `replaceSdk` for a while, through the catalog's own interface. */
const SLOW_WRITER = `
const { parentPort, workerData } = require('node:worker_threads');
import(workerData.storeUrl).then(async ({ openCatalog }) => {
  const catalog = await openCatalog({ file: workerData.file, driver: workerData.driver });
  const row = Object.defineProperty({ ...workerData.row }, 'declaration', {
    get() {
      parentPort.postMessage('holding');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
      return 'from the worker';
    },
  });
  catalog.replaceSdk(workerData.sdk, [row]);
  catalog.close();
});
`;

interface Rig {
  readonly file: string;
  open(driver?: Parameters<typeof openCatalog>[0]['driver']): Promise<Catalog>;
  /** A writable connection on the file, to look at it or to damage it. */
  raw(): Promise<Db>;
}

async function withRig(driver: DriverName, run: (rig: Rig) => Promise<void>): Promise<void> {
  const tmp = makeTempDir();
  const file = path.join(tmp.path, 'catalog.db');
  const opened: { close(): void }[] = [];
  const kept = <T extends { close(): void }>(value: T): T => {
    opened.push(value);
    return value;
  };
  try {
    await run({
      file,
      open: async (chosen = driver) => kept(await openCatalog({ file, driver: chosen })),
      raw: async () => kept(await openDatabase(file, { driver, timeoutMs: 0 })),
    });
  } finally {
    for (const value of opened) value.close();
    tmp.cleanup();
  }
}

const tables = (db: Db): string[] =>
  db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all()
    .map((row) => String(row.name));

for (const driver of ['node:sqlite', 'better-sqlite3'] as const satisfies readonly DriverName[]) {
  describe(`the SDK catalog (${driver})`, () => {
    catalogContract((file) => openCatalog({ file, driver }));

    it('refuses a file with a newer schema and does not change it', async () => {
      await withRig(driver, async (rig) => {
        const catalog = await rig.open();
        catalog.replaceSdk(sdkRecord(), [symbolRow()]);
        catalog.close();
        const db = await rig.raw();
        db.exec('CREATE TABLE from_the_future (x TEXT)');
        db.pragma('user_version', 99);
        db.close();
        const before = fs.readFileSync(rig.file);

        await assert.rejects(openCatalog({ file: rig.file, driver }), SchemaTooNew);
        assert.deepStrictEqual(fs.readFileSync(rig.file), before);
      });
    });

    it('refuses a file that is not a database', async () => {
      await withRig(driver, async (rig) => {
        fs.writeFileSync(rig.file, 'this is not a database, only some text that is long enough'.repeat(20));
        await assert.rejects(openCatalog({ file: rig.file, driver }));
      });
    });

    it('adds the missing tables to a file of an earlier build and keeps its rows', async () => {
      await withRig(driver, async (rig) => {
        const catalog = await rig.open();
        catalog.replaceSdk(sdkRecord(), [symbolRow()]);
        catalog.close();
        const db = await rig.raw();
        for (const table of NEW_TABLES) db.exec(`DROP TABLE IF EXISTS ${table}`);
        db.close();

        const upgraded = await rig.open();
        assert.deepStrictEqual(upgraded.symbol(sdkRecord().id, 'node:widgets#frobnicate'), symbolRow());
        upgraded.replaceRules('builtin', []);
        const after = await rig.raw();
        assert.deepStrictEqual(
          NEW_TABLES.filter((table) => !tables(after).includes(table)),
          [],
        );
      });
    });

    it('adds the parser version to a file of an earlier build, which can go on writing it', async () => {
      await withRig(driver, async (rig) => {
        const catalog = await rig.open();
        catalog.replaceSdk(sdkRecord(), [symbolRow()]);
        catalog.close();
        const db = await rig.raw();
        db.exec('ALTER TABLE sdks DROP COLUMN parser');

        const upgraded = await rig.open();
        assert.deepStrictEqual(upgraded.sdks('widgetos'), [sdkRecord()]);
        // What an earlier build writes names its columns, and no parser.
        db.exec(
          `INSERT INTO sdks (id, platform, version, source_url, read_at, content_sha256) VALUES ('widgetos:8.0.0', 'widgetos', '8.0.0', 'x:', 'then', 'f')`,
        );
        assert.equal(upgraded.sdks('widgetos')[0]?.parser, undefined);
        upgraded.replaceSdk(sdkRecord({ parser: 3 }), [symbolRow()]);
        assert.deepStrictEqual(upgraded.sdks('widgetos')[1], sdkRecord({ parser: 3 }));
        assert.equal(upgraded.symbolCount(sdkRecord().id, 'method'), 1);
        assert.equal(upgraded.symbolCount(sdkRecord().id, 'class'), 0);
      });
    });

    it('opens a complete file without waiting for a writer', async () => {
      await withRig(driver, async (rig) => {
        (await rig.open()).replaceSdk(sdkRecord(), [symbolRow()]);
        const writer = await rig.raw();
        writer.exec('BEGIN IMMEDIATE');
        try {
          const started = performance.now();
          const reader = await rig.open();
          assert.deepStrictEqual(reader.symbolAcross('widgetos', 'node:widgets#frobnicate'), [{ sdk: sdkRecord(), symbol: symbolRow() }]);
          assert.deepStrictEqual(reader.rules(['shared', 'builtin']), []);
          // The busy wait is five seconds; anything near it means the open or a read took the write lock.
          assert.ok(performance.now() - started < 4000);
        } finally {
          writer.exec('ROLLBACK');
        }
      });
    });

    it('reads a damaged row as absent', async () => {
      await withRig(driver, async (rig) => {
        const catalog = await rig.open();
        const rule = {
          scope: 'shared' as const,
          class: 'authored' as const,
          status: 'stable' as const,
          check: null,
          approvedWay: null,
          source: 'somewhere',
          verifiedBy: null,
          verifiedAt: null,
          contentSha256: 'd'.repeat(64),
          stale: false,
        };
        catalog.replaceRules('shared', ['bad-check', 'bad-way', 'bad-class', 'bad-status', 'sound'].map((id) => ({ ...rule, id })));
        const family = { title: 'Invented', platforms: ['widgetos'], approvedWay: null, class: 'exact_fact' as const };
        catalog.putFamilies(['bad-platforms', 'sound'].map((id) => ({ ...family, id })));
        const db = await rig.raw();
        db.exec(`UPDATE rules SET rule_check = '{"no":"kind"}' WHERE id = 'bad-check'`);
        db.exec(`UPDATE rules SET approved_way = 'not json' WHERE id = 'bad-way'`);
        db.exec(`UPDATE rules SET class = 'guessed' WHERE id = 'bad-class'`);
        db.exec(`UPDATE rules SET status = 'final' WHERE id = 'bad-status'`);
        db.exec(`UPDATE rule_families SET platforms = '"widgetos"' WHERE id = 'bad-platforms'`);

        assert.deepStrictEqual(catalog.rules(['shared']), [{ ...rule, id: 'sound' }]);
        assert.deepStrictEqual(catalog.families(), [{ ...family, id: 'sound' }]);
      });
    });

    it('reads a symbol and its versions from one moment, although another connection writes between', async () => {
      await withRig(driver, async (rig) => {
        const writer = await rig.open();
        writer.replaceSdk(sdkRecord(), [symbolRow()]);
        const real = await loadDriver(driver);
        let interrupt: (() => void) | undefined;
        const reader = await rig.open({
          name: real.name,
          open: (file, options) => {
            const db = real.open(file, options);
            return {
              ...db,
              prepare(sql) {
                const statement = db.prepare(sql);
                if (!/FROM sdk_availability/.test(sql) || !/^\s*SELECT/.test(sql)) return statement;
                return {
                  ...statement,
                  all(...params) {
                    const write = interrupt;
                    interrupt = undefined;
                    write?.();
                    return statement.all(...params);
                  },
                };
              },
            };
          },
        });
        const change = (): void => writer.replaceSdk(sdkRecord({ etag: '"two"' }), [symbolRow({ declaration: 'new', added: ['9.9.9'] })]);

        interrupt = change;
        assert.deepStrictEqual(reader.symbol(sdkRecord().id, 'node:widgets#frobnicate'), symbolRow());
        assert.equal(interrupt, undefined);
        assert.equal(reader.symbol(sdkRecord().id, 'node:widgets#frobnicate')?.declaration, 'new');

        writer.replaceSdk(sdkRecord(), [symbolRow()]);
        interrupt = change;
        assert.deepStrictEqual(reader.symbolAcross('widgetos', 'node:widgets#frobnicate'), [{ sdk: sdkRecord(), symbol: symbolRow() }]);
        assert.equal(interrupt, undefined);
      });
    });

    it('a second writer waits for the first', async () => {
      await withRig(driver, async (rig) => {
        const catalog = await rig.open();
        const theirs = sdkRecord({ id: 'widgetos:8.0.0', version: '8.0.0' });
        const worker = new Worker(SLOW_WRITER, {
          eval: true,
          workerData: { storeUrl: new URL('./store.ts', import.meta.url).href, file: rig.file, driver, sdk: theirs, row: symbolRow() },
        });
        const exited = new Promise<number>((resolve, reject) => {
          worker.once('error', reject);
          worker.once('exit', resolve);
        });
        await new Promise<void>((resolve, reject) => {
          worker.once('message', () => resolve());
          worker.once('error', reject);
        });

        // The worker is inside its transaction. This write blocks until that one commits, and then happens.
        catalog.replaceSdk(sdkRecord(), [symbolRow()]);
        assert.equal(await exited, 0);
        assert.deepStrictEqual(catalog.sdks('widgetos'), [theirs, sdkRecord()]);
        assert.equal(catalog.symbol(theirs.id, 'node:widgets#frobnicate')?.declaration, 'from the worker');
        assert.deepStrictEqual(catalog.symbol(sdkRecord().id, 'node:widgets#frobnicate'), symbolRow());
      });
    });
  });
}
