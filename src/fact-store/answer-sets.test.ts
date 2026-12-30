import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { allowAll, createRealRunner } from '../command-runner/index.ts';
import { openDatabase } from '../sqlite/index.ts';
import type { Db, DriverName } from '../sqlite/index.ts';
import { FakeClock, makeTempDir } from '../test-kit/index.ts';
import { SET_RELATIONS_TO, answerSetHash, collectAnswerSets, mergeIntoSet, readSet } from './answer-sets.ts';
import type { AnswerRows, CollectParts, SetEdge, SetKey, SetRelation } from './answer-sets.ts';
import { createSchema } from './schema.ts';

const DRIVERS: readonly DriverName[] = ['node:sqlite', 'better-sqlite3'];
const FUZZY = { trigram: false, contentlessDelete: false };

const site = (file: string, line: number, name = 'run') => ({
  path: file,
  span: { startLine: line, startColumn: 2, endLine: line, endColumn: 5 },
  name,
});
const symbol = (file: string, qualifiedName: string, kind = 'function') => ({ path: file, qualifiedName, kind });
const edge = (file: string, line: number, target = 'run', resolver = 'scripted'): SetEdge => ({
  site: site(file, line),
  target: symbol('src/lib.ts', target),
  resolver,
});
const extendsBase = (file: string, from: string): SetRelation => ({
  from: symbol(file, from, 'class'),
  to: symbol('src/base.ts', 'Base', 'class'),
  relation: 'extends',
  resolver: 'scripted',
});

/** Two call sites of one file: one with an edge, both asked. */
const rowsOf = (file: string): AnswerRows => ({ edges: [edge(file, 3)], asked: [site(file, 3), site(file, 6)] });
const keyOf = (snapshot: string, file = 'src/use.ts', contextId = 1): SetKey => ({ snapshot, contextId, path: file });

async function memory(driver: DriverName): Promise<Db> {
  const db = await openDatabase(':memory:', { driver });
  db.transaction(() => createSchema(db, FUZZY));
  return db;
}

async function withDb(driver: DriverName, run: (db: Db) => void): Promise<void> {
  const db = await memory(driver);
  try {
    run(db);
  } finally {
    db.close();
  }
}

/** Rows of a table; a table the schema does not have holds none. */
function count(db: Db, table: string): number {
  const exists = db.prepare("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
  return exists === undefined ? 0 : Number(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n);
}

const sizes = (db: Db): Record<string, number> =>
  Object.fromEntries(['answer_sets', 'answer_set_edges', 'answer_set_asked', 'answer_set_relations', 'snapshot_answer_sets'].map((table) => [table, count(db, table)]));

const setOf = (db: Db, key: SetKey): number | undefined => {
  const row = db.prepare('SELECT set_id FROM snapshot_answer_sets WHERE snapshot = ? AND context_id = ? AND file_path = ?').get(key.snapshot, key.contextId, key.path);
  return row === undefined ? undefined : Number(row.set_id);
};

describe('answerSetHash', () => {
  const rows: AnswerRows = {
    edges: [edge('src/use.ts', 3), edge('src/use.ts', 6, 'walk')],
    asked: [site('src/use.ts', 3), site('src/use.ts', 6)],
    relations: [extendsBase('src/use.ts', 'A'), extendsBase('src/use.ts', 'B')],
    relationFiles: ['src/use.ts'],
  };

  it('is the same for rows in any order, and for a row that is there twice', () => {
    const turned: AnswerRows = {
      relationFiles: ['src/use.ts'],
      relations: [...(rows.relations ?? [])].reverse(),
      asked: [...(rows.asked ?? []), site('src/use.ts', 3)].reverse(),
      edges: [...(rows.edges ?? [])].reverse(),
    };
    assert.match(answerSetHash(rows), /^[0-9a-f]{64}$/);
    assert.equal(answerSetHash(turned), answerSetHash(rows));
  });

  it('differs when one span, one target, one resolver or one asked mark differs', () => {
    const [first, second] = rows.edges as [SetEdge, SetEdge];
    const others: ReadonlyArray<readonly [string, AnswerRows]> = [
      ['a span', { ...rows, edges: [{ ...first, site: site('src/use.ts', 4) }, second] }],
      ['a target', { ...rows, edges: [{ ...first, target: symbol('src/lib.ts', 'walk') }, second] }],
      ['a discriminator', { ...rows, edges: [{ ...first, target: { ...first.target, discriminator: '1' } }, second] }],
      ['a resolver', { ...rows, edges: [{ ...first, resolver: 'other' }, second] }],
      ['an asked mark', { ...rows, asked: [site('src/use.ts', 3)] }],
      ['a relation', { ...rows, relations: [extendsBase('src/use.ts', 'A')] }],
      ['the relation mark', { ...rows, relationFiles: [] }],
    ];
    const hashes = new Set([answerSetHash(rows)]);
    for (const [label, other] of others) {
      assert.ok(!hashes.has(answerSetHash(other)), label);
      hashes.add(answerSetHash(other));
    }
  });

  it('takes names of different normal form as different names, and no name can pass for two fields', () => {
    const asked = (name: string): AnswerRows => ({ asked: [site('src/use.ts', 3, name)] });
    assert.notEqual(answerSetHash(asked('caf\u00e9')), answerSetHash(asked('cafe\u0301')));
    const target = (file: string, qualifiedName: string): AnswerRows => ({ edges: [{ ...edge('src/use.ts', 3), target: symbol(file, qualifiedName) }] });
    assert.notEqual(answerSetHash(target('a', 'b\u0000c')), answerSetHash(target('a\u0000b', 'c')));
    assert.notEqual(answerSetHash(target('a', 'b","c')), answerSetHash(target('a","b', 'c')));
  });
});

for (const driver of DRIVERS) {
  describe(`answer sets (${driver})`, () => {
    it('equal sets are stored once', async () => {
      await withDb(driver, (db) => {
        mergeIntoSet(db, keyOf('one'), rowsOf('src/use.ts'));
        mergeIntoSet(db, keyOf('two'), rowsOf('src/use.ts'));
        assert.deepStrictEqual(sizes(db), { answer_sets: 1, answer_set_edges: 1, answer_set_asked: 2, answer_set_relations: 0, snapshot_answer_sets: 2 });
        assert.equal(setOf(db, keyOf('one')), setOf(db, keyOf('two')));
        assert.deepStrictEqual(readSet(db, keyOf('two')), { edges: [edge('src/use.ts', 3)], asked: rowsOf('src/use.ts').asked, relations: [], relationFiles: [] });
        assert.deepStrictEqual(readSet(db, keyOf('three')), { edges: [], asked: [], relations: [], relationFiles: [] });
      });
    });

    it('writing the same set twice leaves one row set', async () => {
      await withDb(driver, (db) => {
        mergeIntoSet(db, keyOf('one'), rowsOf('src/use.ts'));
        const before = setOf(db, keyOf('one'));
        mergeIntoSet(db, keyOf('one'), rowsOf('src/use.ts'));
        assert.deepStrictEqual(sizes(db), { answer_sets: 1, answer_set_edges: 1, answer_set_asked: 2, answer_set_relations: 0, snapshot_answer_sets: 1 });
        assert.equal(setOf(db, keyOf('one')), before);
      });
    });

    it('two files with equal answers and different paths have different sets', async () => {
      await withDb(driver, (db) => {
        mergeIntoSet(db, keyOf('one', 'src/use.ts'), rowsOf('src/use.ts'));
        mergeIntoSet(db, keyOf('one', 'src/copy.ts'), rowsOf('src/copy.ts'));
        assert.equal(count(db, 'answer_sets'), 2);
        assert.notEqual(setOf(db, keyOf('one', 'src/use.ts')), setOf(db, keyOf('one', 'src/copy.ts')));
        assert.equal(readSet(db, keyOf('one', 'src/copy.ts')).edges[0]?.site.path, 'src/copy.ts');
      });
    });

    it('a file whose sites all have no answer has a set with asked marks and no edge', async () => {
      await withDb(driver, (db) => {
        mergeIntoSet(db, keyOf('one'), { asked: [site('src/use.ts', 3)] });
        assert.deepStrictEqual(sizes(db), { answer_sets: 1, answer_set_edges: 0, answer_set_asked: 1, answer_set_relations: 0, snapshot_answer_sets: 1 });
        mergeIntoSet(db, keyOf('one', 'src/none.ts'), {});
        assert.equal(count(db, 'snapshot_answer_sets'), 1, 'nothing asked and nothing answered is no set');
      });
    });

    it('merging one more asked site makes a new set and leaves the old one for the snapshots that use it', async () => {
      await withDb(driver, (db) => {
        mergeIntoSet(db, keyOf('one'), rowsOf('src/use.ts'));
        mergeIntoSet(db, keyOf('two'), rowsOf('src/use.ts'));
        const shared = setOf(db, keyOf('one'));
        mergeIntoSet(db, keyOf('two'), { asked: [site('src/use.ts', 9)] });
        assert.equal(setOf(db, keyOf('one')), shared);
        assert.notEqual(setOf(db, keyOf('two')), shared);
        assert.equal(readSet(db, keyOf('one')).asked.length, 2, 'the shared set was not changed');
        assert.equal(readSet(db, keyOf('two')).asked.length, 3);
        assert.equal(readSet(db, keyOf('two')).edges.length, 1, 'what the set held is in the new one');
        assert.equal(count(db, 'answer_sets'), 2);
      });
    });

    it('a set that no snapshot points at after a merge is not kept', async () => {
      await withDb(driver, (db) => {
        mergeIntoSet(db, keyOf('one'), rowsOf('src/use.ts'));
        mergeIntoSet(db, keyOf('one'), { asked: [site('src/use.ts', 9)] });
        assert.deepStrictEqual(sizes(db), { answer_sets: 1, answer_set_edges: 1, answer_set_asked: 3, answer_set_relations: 0, snapshot_answer_sets: 1 });
      });
    });

    it('a merge keeps the answer a set already has for the same site and target', async () => {
      await withDb(driver, (db) => {
        mergeIntoSet(db, keyOf('one'), { edges: [edge('src/use.ts', 3)] });
        mergeIntoSet(db, keyOf('one'), { edges: [edge('src/use.ts', 3, 'run', 'other')] });
        assert.deepStrictEqual(readSet(db, keyOf('one')).edges, [edge('src/use.ts', 3)]);
      });
    });

    it('each context of one snapshot has its own pointer', async () => {
      await withDb(driver, (db) => {
        mergeIntoSet(db, keyOf('one', 'src/use.ts', 1), rowsOf('src/use.ts'));
        mergeIntoSet(db, keyOf('one', 'src/use.ts', 2), { asked: [site('src/use.ts', 3)] });
        assert.equal(readSet(db, keyOf('one', 'src/use.ts', 1)).edges.length, 1);
        assert.equal(readSet(db, keyOf('one', 'src/use.ts', 2)).edges.length, 0);
        assert.equal(count(db, 'snapshot_answer_sets'), 2);
      });
    });

    it('refuses a row of another file, and writes nothing', async () => {
      await withDb(driver, (db) => {
        const foreign: readonly AnswerRows[] = [
          { edges: [edge('src/other.ts', 3)] },
          { asked: [site('src/other.ts', 3)] },
          { relations: [extendsBase('src/other.ts', 'A')] },
          { relationFiles: ['src/other.ts'] },
        ];
        for (const rows of foreign) assert.throws(() => mergeIntoSet(db, keyOf('one'), rows), /another file/);
        assert.equal(count(db, 'answer_sets'), 0);
        assert.equal(count(db, 'snapshot_answer_sets'), 0);
      });
    });

    it('an interrupted write leaves the previous set', async () => {
      await withDb(driver, (db) => {
        mergeIntoSet(db, keyOf('one'), rowsOf('src/use.ts'));
        const before = { sizes: sizes(db), set: setOf(db, keyOf('one')), rows: readSet(db, keyOf('one')) };
        // The same connection, with a failure between the writing of the set and the pointing at it.
        const failing: Db = {
          ...db,
          exec: (sql) => db.exec(sql),
          transaction: (fn) => db.transaction(fn),
          savepoint: (name, fn) => db.savepoint(name, fn),
          prepare: (sql) => {
            if (sql.includes('INTO snapshot_answer_sets')) throw new Error('interrupted');
            return db.prepare(sql);
          },
        };
        assert.throws(() => mergeIntoSet(failing, keyOf('one'), { asked: [site('src/use.ts', 9)] }), /interrupted/);
        assert.deepStrictEqual({ sizes: sizes(db), set: setOf(db, keyOf('one')), rows: readSet(db, keyOf('one')) }, before);
        assert.throws(() => db.transaction(() => mergeIntoSet(failing, keyOf('two'), rowsOf('src/use.ts'))), /interrupted/);
        assert.deepStrictEqual(sizes(db), before.sizes, 'inside the transaction of a caller too');
      });
    });

    it('relations belong to the set of the file of their from symbol, and are found by their target through an index', async () => {
      await withDb(driver, (db) => {
        mergeIntoSet(db, keyOf('one', 'src/a.ts'), { relations: [extendsBase('src/a.ts', 'A')], relationFiles: ['src/a.ts'] });
        mergeIntoSet(db, keyOf('one', 'src/b.ts'), { relations: [extendsBase('src/b.ts', 'B')], relationFiles: ['src/b.ts'] });
        mergeIntoSet(db, keyOf('two', 'src/b.ts'), { relations: [extendsBase('src/b.ts', 'B')], relationFiles: ['src/b.ts'] });
        assert.equal(count(db, 'answer_sets'), 2);
        assert.deepStrictEqual(readSet(db, keyOf('one', 'src/a.ts')), {
          edges: [],
          asked: [],
          relations: [extendsBase('src/a.ts', 'A')],
          relationFiles: ['src/a.ts'],
        });
        const found = db.prepare(SET_RELATIONS_TO).all('src/base.ts', 'Base', 'class', '', 'one', 1);
        assert.deepStrictEqual(
          found.map((row) => [row.from_path, row.from_qualified_name, row.relation]).sort(),
          [['src/a.ts', 'A', 'extends'], ['src/b.ts', 'B', 'extends']],
        );
        const plan = db.prepare(`EXPLAIN QUERY PLAN ${SET_RELATIONS_TO}`).all('src/base.ts', 'Base', 'class', '', 'one', 1);
        assert.match(plan.map((row) => String(row.detail)).join('\n'), /answer_set_relations_by_to[\s\S]*snapshot_answer_sets_by_set/);
      });
    });

    it('a writer that is killed between a set and its pointer leaves the previous set', async () => {
      const tmp = makeTempDir();
      const file = path.join(tmp.path, 'facts.db');
      try {
        const db = await openDatabase(file, { driver });
        db.transaction(() => createSchema(db, FUZZY));
        mergeIntoSet(db, keyOf('one'), rowsOf('src/use.ts'));
        const before = { sizes: sizes(db), set: setOf(db, keyOf('one')), rows: readSet(db, keyOf('one')) };
        db.close();

        const sqlite = new URL('../sqlite/index.ts', import.meta.url).href;
        const sets = new URL('./answer-sets.ts', import.meta.url).href;
        const code = `
          import { openDatabase } from ${JSON.stringify(sqlite)};
          import { mergeIntoSet } from ${JSON.stringify(sets)};
          const db = await openDatabase(${JSON.stringify(file)}, { driver: ${JSON.stringify(driver)} });
          const dying = { ...db, exec: (sql) => db.exec(sql), savepoint: (name, fn) => db.savepoint(name, fn), prepare: (sql) => {
            if (sql.includes('INTO snapshot_answer_sets')) { process.kill(process.pid, 'SIGKILL'); for (;;) {} }
            return db.prepare(sql);
          } };
          db.transaction(() => mergeIntoSet(dying, ${JSON.stringify(keyOf('one'))}, { asked: ${JSON.stringify([site('src/use.ts', 9)])} }));
          process.stdout.write('survived');
        `;
        const runner = createRealRunner({ decide: allowAll });
        const run = runner.stream({ executable: process.execPath, args: ['--input-type=module', '--eval', code] });
        let output = '';
        for await (const chunk of run.stdout) output += String(chunk);
        const result = await run.result;
        assert.equal(output, '', 'the child died inside the merge');
        assert.equal(JSON.stringify(result).includes('SIGKILL'), true, JSON.stringify(result));

        const after = await openDatabase(file, { driver });
        try {
          assert.equal(after.pragma('quick_check'), 'ok');
          assert.deepStrictEqual({ sizes: sizes(after), set: setOf(after, keyOf('one')), rows: readSet(after, keyOf('one')) }, before);
        } finally {
          after.close();
        }
      } finally {
        tmp.cleanup();
      }
    });
  });
}

/** What collection needs of a store, over a database in memory or in a file. */
const partsOf = (db: Db, chunkSize = 100, clock = new FakeClock(1000)): CollectParts => ({ writeDb: db, deps: { clock }, settings: { chunkSize } });

/** A set whose only pointer is gone, as when its snapshot went. */
function unused(db: Db, key: SetKey, rows: AnswerRows): void {
  mergeIntoSet(db, key, rows);
  db.prepare('DELETE FROM snapshot_answer_sets WHERE snapshot = ? AND context_id = ? AND file_path = ?').run(key.snapshot, key.contextId, key.path);
}

/** The same connection, with `before` run as a statement that starts with `start` is made. */
const watching = (db: Db, start: string, before: () => void): Db => ({
  ...db,
  exec: (sql) => db.exec(sql),
  transaction: (fn) => db.transaction(fn),
  savepoint: (name, fn) => db.savepoint(name, fn),
  prepare: (sql) => {
    if (sql.startsWith(start)) before();
    return db.prepare(sql);
  },
});

/** A file with an edge, two asked marks and a relation: rows in all three tables of a set. */
const fullRows = (file: string): AnswerRows => ({ ...rowsOf(file), relations: [extendsBase(file, 'A')], relationFiles: [file] });

for (const driver of DRIVERS) {
  describe(`collection of unused answer sets (${driver})`, () => {
    it('a set no pointer of any context names goes with all its rows, and a set in use stays whole', async () => {
      await withDb(driver, (db) => {
        mergeIntoSet(db, keyOf('one', 'src/use.ts', 1), fullRows('src/use.ts'));
        mergeIntoSet(db, keyOf('one', 'src/use.ts', 2), fullRows('src/use.ts'));
        unused(db, keyOf('gone', 'src/old.ts'), fullRows('src/old.ts'));
        db.prepare('DELETE FROM snapshot_answer_sets WHERE context_id = 1').run();

        assert.deepStrictEqual(collectAnswerSets(partsOf(db), 60_000), { removed: 1, complete: true });
        assert.deepStrictEqual(sizes(db), { answer_sets: 1, answer_set_edges: 1, answer_set_asked: 2, answer_set_relations: 1, snapshot_answer_sets: 1 });
        assert.deepStrictEqual(readSet(db, keyOf('one', 'src/use.ts', 2)), {
          edges: [edge('src/use.ts', 3)],
          asked: rowsOf('src/use.ts').asked,
          relations: [extendsBase('src/use.ts', 'A')],
          relationFiles: ['src/use.ts'],
        });
      });
    });

    it('a set that is taken into use during collection is kept', async () => {
      await withDb(driver, (db) => {
        unused(db, keyOf('gone', 'src/use.ts'), fullRows('src/use.ts'));
        unused(db, keyOf('gone', 'src/old.ts'), fullRows('src/old.ts'));
        let asked = false;
        // Between the look for unused sets and their deletion, a question of a new snapshot points at one of them.
        const raced = watching(db, 'DELETE FROM answer_set_edges', () => {
          if (asked) return;
          asked = true;
          mergeIntoSet(db, keyOf('new', 'src/use.ts'), fullRows('src/use.ts'));
        });

        assert.deepStrictEqual(collectAnswerSets(partsOf(raced), 60_000), { removed: 1, complete: true });
        assert.ok(asked, 'the question ran during the collection');
        assert.deepStrictEqual(sizes(db), { answer_sets: 1, answer_set_edges: 1, answer_set_asked: 2, answer_set_relations: 1, snapshot_answer_sets: 1 });
        assert.equal(readSet(db, keyOf('new', 'src/use.ts')).edges.length, 1);
      });
    });

    it('a slice ends within its budget, the next call goes on and a second full pass removes nothing', async () => {
      await withDb(driver, (db) => {
        for (let index = 0; index < 5; index += 1) unused(db, keyOf('gone', `src/f${index}.ts`), rowsOf(`src/f${index}.ts`));
        let now = 0;
        // Each set takes 6 ms of a budget of 10: two chunks of one set in each call.
        const slow = watching(db, 'DELETE FROM answer_sets', () => {
          now += 6;
        });
        const parts: CollectParts = { writeDb: slow, deps: { clock: { now: () => now } }, settings: { chunkSize: 1 } };

        assert.deepStrictEqual(collectAnswerSets(parts, 10), { removed: 2, complete: false });
        assert.deepStrictEqual(collectAnswerSets(parts, 10), { removed: 2, complete: false });
        assert.deepStrictEqual(collectAnswerSets(parts, 10), { removed: 1, complete: true });
        assert.deepStrictEqual(collectAnswerSets(parts, 10), { removed: 0, complete: true });
        assert.equal(sizes(db).answer_sets, 0);

        unused(db, keyOf('gone', 'src/last.ts'), rowsOf('src/last.ts'));
        unused(db, keyOf('gone', 'src/more.ts'), rowsOf('src/more.ts'));
        assert.equal(collectAnswerSets(partsOf(db, 1), 0).removed, 1, 'a budget of zero still does one chunk');
      });
    });

    it('a writer that is killed in the middle of a slice leaves every set whole', async () => {
      const tmp = makeTempDir();
      const file = path.join(tmp.path, 'facts.db');
      try {
        const db = await openDatabase(file, { driver });
        db.transaction(() => createSchema(db, FUZZY));
        mergeIntoSet(db, keyOf('one', 'src/use.ts'), fullRows('src/use.ts'));
        unused(db, keyOf('gone', 'src/old.ts'), fullRows('src/old.ts'));
        unused(db, keyOf('gone', 'src/older.ts'), fullRows('src/older.ts'));
        const before = sizes(db);
        db.close();

        const sqlite = new URL('../sqlite/index.ts', import.meta.url).href;
        const sets = new URL('./answer-sets.ts', import.meta.url).href;
        const code = `
          import { openDatabase } from ${JSON.stringify(sqlite)};
          import { collectAnswerSets } from ${JSON.stringify(sets)};
          const db = await openDatabase(${JSON.stringify(file)}, { driver: ${JSON.stringify(driver)} });
          let deleted = 0;
          const dying = { ...db, exec: (sql) => db.exec(sql), transaction: (fn) => db.transaction(fn), prepare: (sql) => {
            const statement = db.prepare(sql);
            if (!sql.startsWith('DELETE FROM answer_sets')) return statement;
            // The rows of two sets and one of the two set rows are deleted when the process dies.
            return { run: (...args) => {
              deleted += 1;
              if (deleted === 2) { process.kill(process.pid, 'SIGKILL'); for (;;) {} }
              return statement.run(...args);
            } };
          } };
          collectAnswerSets({ writeDb: dying, deps: { clock: { now: () => 0 } }, settings: { chunkSize: 100 } }, 1000);
          process.stdout.write('survived');
        `;
        const runner = createRealRunner({ decide: allowAll });
        const run = runner.stream({ executable: process.execPath, args: ['--input-type=module', '--eval', code] });
        let output = '';
        for await (const chunk of run.stdout) output += String(chunk);
        const result = await run.result;
        assert.equal(output, '', 'the child died inside the slice');
        assert.equal(JSON.stringify(result).includes('SIGKILL'), true, JSON.stringify(result));

        const after = await openDatabase(file, { driver });
        try {
          assert.equal(after.pragma('quick_check'), 'ok');
          assert.deepStrictEqual(sizes(after), before);
          assert.deepStrictEqual(collectAnswerSets(partsOf(after), 60_000), { removed: 2, complete: true });
          assert.equal(sizes(after).answer_sets, 1);
        } finally {
          after.close();
        }
      } finally {
        tmp.cleanup();
      }
    });
  });
}
