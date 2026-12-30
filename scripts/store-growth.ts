/**
 * What each more worktree adds to the store (ADR 65, first step), by table.
 *
 *   node scripts/store-growth.ts <repository folder or https address> <number of worktrees> [--json]
 *
 * The named repository is cloned into a new temporary folder, with hooks off and no git configuration of the machine, and
 * is never written to. Everything else stays below that folder too: the linked worktrees, the store, the user folder. The
 * clone's own checkout counts as the first worktree; each further one differs from it by one line of one source file.
 * Every worktree is built and its compiler pass is run to the end, then the Host is closed and the store file is read.
 * The store is measured at 1, 2, 4, 8 and so on worktrees, and at the number asked for. No idle upkeep runs meanwhile.
 *
 * A measurement is one run on one machine. It is not a target and not a limit.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

import { composeHost } from '../src/bin/compose.ts';
import type { Composed } from '../src/bin/compose.ts';
import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { STORE_FILE_NAME } from '../src/fact-store/schema.ts';
import { PROTOCOL_VERSION } from '../src/facts/index.ts';
import type { Envelope } from '../src/facts/index.ts';
import { openDatabase } from '../src/sqlite/index.ts';
import type { Db } from '../src/sqlite/index.ts';

/**
 * The tables that hold what the compiler answered, shown apart from the rest: the answer sets of plan 06-10, their rows and
 * pointers, the contexts, and the four tables that earlier builds wrote the rows to for each snapshot.
 */
export const ANSWER_TABLES: readonly string[] = [
  'resolution_contexts',
  'answer_sets',
  'answer_set_edges',
  'answer_set_asked',
  'answer_set_relations',
  'snapshot_answer_sets',
  'resolved_edges',
  'resolved_asked',
  'resolved_relations',
  'relations_asked',
];

export interface Amount {
  readonly rows: number;
  /** Null where SQLite has no `dbstat`: then only the size of the whole file is known. */
  readonly bytes: number | null;
}

export interface StoreSizes {
  /** `dbstat`: bytes by table, indexes counted with their table. `pages`: the whole file from its page count only. */
  readonly sizes: 'dbstat' | 'pages';
  readonly fileBytes: number;
  readonly tables: Readonly<Record<string, Amount>>;
}

export interface GrowthStep extends StoreSizes {
  /** How many worktrees the store holds, the clone's own checkout included. */
  readonly worktrees: number;
  /** How many of the worktrees built for this step have a compiler pass that did not reach its end. */
  readonly unfinished: number;
  /** What came on top of the step before; null for the first one. */
  readonly added: { readonly worktrees: number; readonly fileBytes: number; readonly compilerAnswers: Amount; readonly rest: Amount } | null;
}

export interface GrowthOptions {
  /** A repository folder, or an https address. It is cloned; nothing is written in it. */
  readonly source: string;
  /** The numbers of worktrees to measure at, ascending. */
  readonly counts: readonly number[];
  /** What a linked worktree differs by: one line (the default), or nothing. */
  readonly change?: 'line' | 'none';
  /** Where the temporary folder is made. Default: the system's. */
  readonly tmpDir?: string;
  /** Told after each worktree is built. */
  readonly progress?: (line: string) => void;
}

export interface GrowthReport {
  readonly source: string;
  readonly commit: string;
  /** The file that each linked worktree has one more line in, or null. */
  readonly changed: string | null;
  readonly steps: readonly GrowthStep[];
}

/** A clone of a large repository over a slow line. */
const GIT_TIMEOUT_MS = 600_000;
/** Longer than any measurement: no idle round compacts or collects between two steps. */
const NO_IDLE_MS = 2_000_000_000;
/** TypeScript and JavaScript sources, without declaration files. */
const SOURCE_FILE = /(?<!\.d)\.[cm]?[jt]sx?$/;

/** Bytes by table from `dbstat`, or undefined where this SQLite has none. */
function bytesByTable(db: Db): ReadonlyMap<string, number> | undefined {
  try {
    const rows = db
      .prepare('SELECT s.tbl_name AS name, SUM(d.pgsize) AS bytes FROM dbstat AS d JOIN sqlite_schema AS s ON s.name = d.name GROUP BY s.tbl_name')
      .all() as unknown as ReadonlyArray<{ name: string; bytes: number }>;
    return new Map(rows.map((row) => [row.name, Number(row.bytes)]));
  } catch {
    return undefined;
  }
}

/** Rows and bytes of each table of a closed store file. `dbstat: false` reads it as where there is no `dbstat`. */
export async function measureStore(file: string, options: { readonly dbstat?: boolean } = {}): Promise<StoreSizes> {
  const db = await openDatabase(file, { readOnly: true });
  try {
    const bytes = options.dbstat === false ? undefined : bytesByTable(db);
    const declared = db.prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'table' ORDER BY name").all() as unknown as ReadonlyArray<{
      name: string;
      sql: string;
    }>;
    const tables: Record<string, Amount> = {};
    for (const { name, sql } of declared) {
      // A virtual table has no pages of its own: what it holds is in its shadow tables.
      if (sql.startsWith('CREATE VIRTUAL')) continue;
      const { n } = db.prepare(`SELECT COUNT(*) AS n FROM "${name.replaceAll('"', '""')}"`).get() as unknown as { n: number };
      tables[name] = { rows: Number(n), bytes: bytes === undefined ? null : (bytes.get(name) ?? 0) };
    }
    const pragma = (name: 'page_count' | 'page_size'): number => Number(db.pragma(name));
    if (bytes === undefined) return { sizes: 'pages', fileBytes: pragma('page_count') * pragma('page_size'), tables };
    return { sizes: 'dbstat', fileBytes: fs.statSync(file).size, tables };
  } finally {
    db.close();
  }
}

function checkedSource(source: string): string {
  if (source.startsWith('https://')) return source;
  const folder = path.resolve(source);
  if (fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory() === true) return folder;
  throw new Error(`store growth: the source is neither a folder nor an https address: ${source}`);
}

function checkedCounts(counts: readonly number[]): readonly number[] {
  const ascending = counts.every((count, index) => Number.isInteger(count) && count > (counts[index - 1] ?? 0));
  if (counts.length === 0 || !ascending) throw new Error(`store growth: the numbers of worktrees must be whole and ascending, got ${counts.join(', ')}`);
  return counts;
}

/** The one store file below `dir`. */
function storeFile(dir: string): string {
  const found = fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((name) => path.basename(name) === STORE_FILE_NAME);
  const [only] = found;
  if (only === undefined || found.length !== 1) throw new Error(`store growth: expected one store file, found ${String(found.length)}`);
  return path.join(dir, only);
}

function total(sizes: StoreSizes, answers: boolean): Amount {
  const chosen = Object.entries(sizes.tables).filter(([name]) => ANSWER_TABLES.includes(name) === answers);
  return {
    rows: chosen.reduce((sum, [, table]) => sum + table.rows, 0),
    bytes: sizes.sizes === 'pages' ? null : chosen.reduce((sum, [, table]) => sum + (table.bytes ?? 0), 0),
  };
}

const difference = (now: Amount, before: Amount): Amount => ({
  rows: now.rows - before.rows,
  bytes: now.bytes === null || before.bytes === null ? null : now.bytes - before.bytes,
});

export async function measureGrowth(options: GrowthOptions): Promise<GrowthReport> {
  const source = checkedSource(options.source);
  const counts = checkedCounts(options.counts);
  const root = fs.realpathSync(fs.mkdtempSync(path.join(options.tmpDir ?? os.tmpdir(), 'gsd-atlas-growth-')));
  let composed: Composed | undefined;
  try {
    const home = path.join(root, 'home');
    const template = path.join(root, 'template');
    const gitConfig = path.join(root, 'gitconfig');
    const clone = path.join(root, 'clone');
    fs.mkdirSync(home);
    fs.mkdirSync(template);
    fs.writeFileSync(gitConfig, '');
    // Nothing of the person's own setup: no configuration, no store, no resident host.
    const env: Readonly<Record<string, string>> = {
      PATH: process.env['PATH'] ?? '',
      HOME: home,
      USERPROFILE: home,
      XDG_CACHE_HOME: path.join(root, 'cache'),
      XDG_CONFIG_HOME: path.join(root, 'config'),
      XDG_STATE_HOME: path.join(root, 'state'),
      GSD_ATLAS_USER_DIR: path.join(root, 'user'),
      GIT_CONFIG_GLOBAL: gitConfig,
      GIT_CONFIG_SYSTEM: gitConfig,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_ALLOW_PROTOCOL: 'file:https',
    };
    // T-06-21: this script's own git calls run no hook. No configuration names a filter, so none runs.
    const runner = createRealRunner({ decide: allowAll, env: {} });
    const git = async (cwd: string, args: readonly string[]): Promise<string> => {
      const result = await runner.run({
        executable: 'git',
        args: ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args],
        cwd,
        env,
        timeoutMs: GIT_TIMEOUT_MS,
        maxStdoutBytes: 64 * 1024 * 1024,
      });
      if (!result.ok) throw new Error(`store growth: git ${args.join(' ')} failed: ${new TextDecoder().decode(result.stderr).trim()}`);
      return new TextDecoder().decode(result.stdout);
    };

    await git(root, ['clone', '--quiet', '--no-local', '--no-recurse-submodules', `--template=${template}`, '--', source, clone]);
    const commit = (await git(clone, ['rev-parse', 'HEAD'])).trim();

    let changed: string | null = null;
    if ((options.change ?? 'line') === 'line') {
      const tracked = (await git(clone, ['ls-files', '-z'])).split('\0').filter((file) => file !== '');
      // A link could lead out of the temporary folder, so only a regular file is written to.
      const sources = tracked.filter((file) => SOURCE_FILE.test(file) && fs.lstatSync(path.join(clone, file)).isFile()).sort();
      const chosen = sources.find((file) => file.startsWith('src/')) ?? sources[0];
      if (chosen === undefined) throw new Error('store growth: the repository tracks no TypeScript or JavaScript file to change');
      changed = chosen;
    }

    const ask = async (kind: string, args: Record<string, unknown>): Promise<Envelope> => {
      const reply = await (composed as Composed).host.handle({ protocol: PROTOCOL_VERSION, kind, args });
      if (!reply.ok) throw new Error(`store growth: ${kind} failed: ${reply.diagnostics.map((each) => `${each.code}: ${each.message}`).join('; ')}`);
      return reply;
    };
    /** Build one worktree and run its compiler pass to the end. False when the pass did not reach it. */
    const build = async (worktree: string): Promise<boolean> => {
      await ask('build', { repo: worktree });
      const reply = await ask('maintain', { repo: worktree, task: 'resolve' });
      return (reply.data as { tasks: { resolve: { complete: boolean } } }).tasks.resolve.complete;
    };

    const steps: GrowthStep[] = [];
    let built = 0;
    for (const count of counts) {
      composed = composeHost({ cwd: clone, env, home, stderr: process.stderr, tuning: { idleAfterMs: NO_IDLE_MS } });
      let unfinished = 0;
      while (built < count) {
        const worktree = built === 0 ? clone : path.join(root, `wt-${String(built + 1)}`);
        if (built > 0) {
          await git(clone, ['worktree', 'add', '--quiet', '--detach', worktree, commit]);
          if (changed !== null) fs.appendFileSync(path.join(worktree, changed), `\n// store growth: worktree ${String(built + 1)}\n`);
        }
        if (!(await build(worktree))) unfinished += 1;
        built += 1;
        options.progress?.(`built worktree ${String(built)} of ${String(counts.at(-1))}`);
      }
      // Closing writes the log back into the store file.
      await composed.dispose();
      composed = undefined;

      const sizes = await measureStore(storeFile(root));
      const before = steps.at(-1);
      const added =
        before === undefined
          ? null
          : {
              worktrees: count - before.worktrees,
              fileBytes: sizes.fileBytes - before.fileBytes,
              compilerAnswers: difference(total(sizes, true), total(before, true)),
              rest: difference(total(sizes, false), total(before, false)),
            };
      steps.push({ worktrees: count, unfinished, added, ...sizes });
    }
    return { source: options.source, commit, changed, steps };
  } finally {
    await composed?.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

/** 1, 2, 4 and so on below `most`, then `most`. */
function countsUpTo(most: number): number[] {
  const counts: number[] = [];
  for (let count = 1; count < most; count *= 2) counts.push(count);
  return [...counts, most];
}

const amountText = ({ rows, bytes }: Amount): string => `${String(rows)} rows${bytes === null ? '' : `, ${String(bytes)} bytes`}`;

/** The report as text: one line for each step, then one for each table. */
function reportText({ source, commit, changed, steps }: GrowthReport): string {
  const lines = [
    `source: ${source}`,
    `commit: ${commit}`,
    `each linked worktree: ${changed === null ? 'equal to the clone' : `one more line in ${changed}`}`,
    `system: ${os.type()} ${os.release()} ${process.arch}, Node ${process.version}`,
    `sizes: ${steps[0]?.sizes ?? 'none'}. One run on one machine, not a target or a limit.`,
    '',
  ];
  for (const { worktrees, fileBytes, unfinished, added } of steps) {
    const passes = unfinished === 0 ? '' : `; ${String(unfinished)} compiler passes did not reach their end`;
    lines.push(`${String(worktrees)} worktrees: ${String(fileBytes)} bytes${passes}`);
    if (added === null) continue;
    lines.push(
      `  added for each worktree: ${String(Math.round(added.fileBytes / added.worktrees))} bytes of the file`,
      `    compiler answers: ${amountText(added.compilerAnswers)} for all ${String(added.worktrees)}`,
      `    everything else: ${amountText(added.rest)} for all ${String(added.worktrees)}`,
    );
  }
  lines.push('', `table (${steps.map((step) => String(step.worktrees)).join(' / ')} worktrees)`);
  for (const name of Object.keys(steps.at(-1)?.tables ?? {})) {
    const rows = steps.map((step) => String(step.tables[name]?.rows ?? 0)).join(' / ');
    const bytes = steps.map((step) => String(step.tables[name]?.bytes ?? '?')).join(' / ');
    lines.push(`${name}: rows ${rows}; bytes ${bytes}`);
  }
  return `${lines.join('\n')}\n`;
}

async function main(argv: readonly string[]): Promise<number> {
  const { values, positionals } = parseArgs({ args: [...argv], options: { json: { type: 'boolean' } }, allowPositionals: true });
  const [source, most] = positionals;
  if (source === undefined || positionals.length !== 2 || !/^[1-9]\d*$/.test(most ?? '')) {
    process.stderr.write('usage: node scripts/store-growth.ts <repository folder or https address> <number of worktrees> [--json]\n');
    return 2;
  }
  const report = await measureGrowth({ source, counts: countsUpTo(Number(most)), progress: (line) => process.stderr.write(`${line}\n`) });
  process.stdout.write(values.json === true ? `${JSON.stringify(report, null, 2)}\n` : reportText(report));
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
