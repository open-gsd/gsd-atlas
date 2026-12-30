/**
 * The growth script (ADR 65, first step): what each more worktree adds to the store, by table. Over a real fixture
 * repository in TypeScript, so that the store holds compiler answers.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { TestContext } from 'node:test';

import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { openDatabase } from '../src/sqlite/index.ts';
import { createTempGitRepo, makeTempDir } from '../src/test-kit/index.ts';
import type { TempGitRepo } from '../src/test-kit/index.ts';
import { ANSWER_TABLES, measureGrowth, measureStore } from './store-growth.ts';
import type { GrowthReport, GrowthStep } from './store-growth.ts';

const runner = createRealRunner({ decide: allowAll });

const FILES: Readonly<Record<string, string>> = {
  'tsconfig.json': JSON.stringify({ compilerOptions: { module: 'nodenext', moduleResolution: 'nodenext', strict: true, target: 'es2022' }, include: ['src'] }),
  'src/lib.cts': 'export function compute(n: number): number {\n  return n + 1;\n}\n',
  'src/user.cts': "import { compute } from './lib.cjs';\nexport function run(): number {\n  return compute(1) + compute(2);\n}\n",
};

/** The tables one equal worktree may add rows to: its overlay, its file list and the record of its last use. */
const PER_WORKTREE = ['overlays', 'overlay_files', 'worktree_use'];
/** The files of the fixture that are indexed: its file list in the store. The configuration file is not one. */
const INDEXED = Object.keys(FILES).filter((name) => name.startsWith('src/')).length;

/** Every entry below `dir` with its size and time of change, so that a write anywhere in it shows. */
function snapshot(dir: string): string[] {
  return fs
    .readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .sort()
    .map((name) => {
      const stat = fs.lstatSync(path.join(dir, name));
      return `${name} ${stat.isDirectory() ? 'dir' : String(stat.size)} ${String(stat.mtimeMs)}`;
    });
}

const rowsOf = (step: GrowthStep, table: string): number => step.tables[table]?.rows ?? 0;
const answerRows = (step: GrowthStep): number => ANSWER_TABLES.reduce((sum, table) => sum + rowsOf(step, table), 0);

/** A new fixture repository and an empty folder for the script's temporary one; both removed after `t` or the suite. */
async function fixture(cleanUp: (run: () => void) => void): Promise<{ readonly repo: TempGitRepo; readonly tmpDir: string }> {
  const repo = await createTempGitRepo({ runner, world: { committed: FILES } });
  const tmp = makeTempDir();
  cleanUp(() => {
    repo.cleanup();
    tmp.cleanup();
  });
  return { repo, tmpDir: tmp.path };
}

const afterTest =
  (t: TestContext) =>
  (run: () => void): void => {
    t.after(run);
  };

describe('store growth for each worktree', () => {
  const cleanups: Array<() => void> = [];
  let report: GrowthReport;
  let sourceBefore: string[];
  let repo: TempGitRepo;
  let tmpDir: string;

  before(async () => {
    ({ repo, tmpDir } = await fixture((run) => cleanups.push(run)));
    sourceBefore = snapshot(repo.dir);
    report = await measureGrowth({ source: repo.dir, counts: [1, 2, 3], tmpDir });
  });
  after(() => {
    for (const run of cleanups) run();
  });

  it('has for each step the bytes and rows of each table and the whole file size', async () => {
    assert.deepEqual(
      report.steps.map((step) => step.worktrees),
      [1, 2, 3],
    );
    assert.equal(report.commit, (await repo.git(['rev-parse', 'HEAD'])).trim());
    for (const step of report.steps) {
      assert.equal(step.sizes, 'dbstat');
      assert.ok(step.fileBytes > 0);
      assert.equal(step.unfinished, 0, 'every compiler pass ended');
      for (const table of ['files', 'symbols', 'overlays', 'overlay_files', 'answer_set_edges', 'answer_set_asked']) {
        assert.ok((step.tables[table]?.bytes ?? 0) > 0, `bytes of ${table}`);
        assert.ok(rowsOf(step, table) > 0, `rows of ${table}`);
      }
      assert.equal(rowsOf(step, 'overlays'), step.worktrees);
      assert.equal(rowsOf(step, 'overlay_files'), step.worktrees * INDEXED);
    }
    assert.equal(report.steps[0]?.added, null);
    assert.equal(report.steps[2]?.added?.worktrees, 1);
  });

  it('shows the compiler answers of one changed line apart: equal answers add a pointer and no row', () => {
    const [one, two] = report.steps as [GrowthStep, GrowthStep];
    assert.ok(rowsOf(one, 'answer_set_asked') > 0);
    for (const table of ['answer_sets', 'answer_set_asked', 'answer_set_edges']) assert.equal(rowsOf(two, table), rowsOf(one, table), table);
    assert.equal(rowsOf(two, 'snapshot_answer_sets'), 2 * rowsOf(one, 'snapshot_answer_sets'), 'the changed line is a comment, so each file points at the set it had');
    assert.equal(two.added?.compilerAnswers.rows, answerRows(two) - answerRows(one));
    assert.ok((two.added?.compilerAnswers.bytes ?? 0) >= 0);
    const all = Object.keys(two.tables).reduce((sum, table) => sum + rowsOf(two, table) - rowsOf(one, table), 0);
    assert.equal(two.added?.rest.rows, all - (two.added?.compilerAnswers.rows ?? 0));
  });

  it('reads the named repository and writes only below a new temporary folder, which it removes', () => {
    assert.deepEqual(snapshot(repo.dir), sourceBefore);
    assert.deepEqual(fs.readdirSync(tmpDir), []);
  });

  it('an equal worktree adds only its file list', async (t) => {
    const same = await fixture(afterTest(t));
    const equal = await measureGrowth({ source: same.repo.dir, counts: [1, 2], change: 'none', tmpDir: same.tmpDir });
    const [one, two] = equal.steps as [GrowthStep, GrowthStep];

    assert.ok(answerRows(one) > 0, 'there are compiler answers to add to');
    const grown = Object.keys(two.tables).filter((table) => rowsOf(two, table) !== rowsOf(one, table));
    assert.deepEqual(
      grown.filter((table) => !PER_WORKTREE.includes(table)),
      [],
    );
    assert.equal(rowsOf(two, 'overlays') - rowsOf(one, 'overlays'), 1);
    assert.equal(rowsOf(two, 'overlay_files') - rowsOf(one, 'overlay_files'), INDEXED);
    assert.equal(two.added?.compilerAnswers.rows, 0);
  });

  it('takes the sizes from page counts where there is no dbstat, and says so', async (t) => {
    const tmp = makeTempDir();
    t.after(() => tmp.cleanup());
    const file = path.join(tmp.path, 'facts.db');
    const db = await openDatabase(file);
    db.exec("CREATE TABLE names (name TEXT); INSERT INTO names VALUES ('a'), ('b')");
    db.close();

    const measured = await measureStore(file, { dbstat: false });
    assert.equal(measured.sizes, 'pages');
    assert.equal(measured.fileBytes, fs.statSync(file).size);
    assert.deepEqual(measured.tables, { names: { rows: 2, bytes: null } });
  });

  it('refuses a source that is neither a folder nor an https address', async () => {
    await assert.rejects(measureGrowth({ source: 'ext::sh -c true', counts: [1] }), /neither a folder nor an https address/);
  });
});
