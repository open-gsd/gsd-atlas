/**
 * A request that waits for Indexer work holds no Governor slot meanwhile, because that work needs one. The real
 * Governor and a clock that never moves: no wait can run out, so an answer arrives only when its work could run.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import { PROTOCOL_VERSION } from '../facts/index.ts';
import type { Envelope } from '../facts/index.ts';
import { createGovernor, DEFAULT_GOVERNOR_OPTIONS } from '../governor/index.ts';
import type { Governor } from '../governor/index.ts';
import { createIndexer } from '../indexer/index.ts';
import type { IndexerDeps } from '../indexer/index.ts';
import { FakeClock, makeTempDir } from '../test-kit/index.ts';
import { makeWorld, writeFiles } from './harness.test.ts';
import type { World } from './harness.test.ts';
import { runHistory } from './history.ts';
import type { HistoryDeps } from './history.ts';

const SLOTS = DEFAULT_GOVERNOR_OPTIONS.concurrency;

interface Counted {
  readonly world: World;
  readonly clock: FakeClock;
  readonly governor: Governor;
  /** The most jobs that ran at once. */
  most(): number;
}

async function counted(t: TestContext): Promise<Counted> {
  const clock = new FakeClock(1_000_000);
  const inner = createGovernor({ clock });
  let running = 0;
  let most = 0;
  const governor: Governor = {
    run: (job, work) =>
      inner.run(job, async (signal) => {
        running += 1;
        most = Math.max(most, running);
        try {
          return await work(signal);
        } finally {
          running -= 1;
        }
      }),
    lease: (key, bytes, onEvict) => inner.lease(key, bytes, onEvict),
    status: () => inner.status(),
  };
  // The hooks keep a ledger of their sessions there.
  const state = makeTempDir();
  t.after(() => state.cleanup());
  const world = await makeWorld(t, { governor, host: { clock, stateDir: state.path } });
  const built = await world.ask('build', { repo: world.repo.dir });
  assert.equal(built.ok, true, JSON.stringify(built.diagnostics));
  return { world, clock, governor, most: () => most };
}

/** All of `work`. A hang is the failure looked for: it is named with what the Governor holds, and then let go. */
async function answered<T>(run: Counted, work: ReadonlyArray<Promise<T>>): Promise<T[]> {
  let done = 0;
  const count = (): void => {
    done += 1;
  };
  for (const each of work) each.then(count, count);
  // Far longer than the work takes on a busy machine; it only ends a run that would never end.
  const until = Date.now() + 30_000;
  while (done < work.length) {
    if (Date.now() > until) {
      const held = run.governor.status();
      // Lets the waits run out, so the test can end.
      for (let turn = 0; turn < 20 && done < work.length; turn += 1) await run.clock.advance(60_000);
      assert.fail(`no answer: ${String(held.running)} slots held, ${String(held.queued)} jobs queued behind them`);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return Promise.all(work);
}

/** One new file for each of `count` agents, each with a function of its own. */
function edited(run: Counted, count: number): string[] {
  const files = Array.from({ length: count }, (_, at) => `edit${String(at)}.toy`);
  writeFiles(run.world.repo.dir, Object.fromEntries(files.map((file, at) => [file, `fn added${String(at)} {\n}\n`])));
  return files;
}

const degraded = (reply: Envelope): readonly string[] => [
  ...(reply.degraded ?? []),
  ...((reply.data as { readonly degraded?: readonly string[] } | null)?.degraded ?? []),
];

describe('Host: a request that waits holds no slot', () => {
  for (const count of [SLOTS, SLOTS * 2]) {
    it(`${String(count)} edit hooks at once all see their file up to date`, async (t) => {
      const run = await counted(t);
      const hooks = edited(run, count).map((file, at) =>
        run.world.host.handle(
          {
            protocol: PROTOCOL_VERSION,
            kind: 'tell',
            args: { id: `edit-${String(at)}`, kind: 'before_action', action: 'edit', paths: [file], session: { surface: 'claude-code', session_id: `s${String(at)}`, caller: 'agent', worktree: run.world.repo.dir } },
          },
          { origin: 'mcp', allowBuild: false },
        ),
      );

      for (const reply of await answered(run, hooks)) {
        assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
        assert.equal(degraded(reply).includes('stale'), false, JSON.stringify(reply.data));
      }
      assert.ok(run.most() <= SLOTS, `${String(run.most())} jobs ran at once`);
    });

    it(`${String(count)} code questions that name fresh paths are all answered up to date`, async (t) => {
      const run = await counted(t);
      const repo = run.world.repo.dir;
      const asked = edited(run, count).map((file, at) => {
        const kind = (['code_find', 'code_refs', 'code_impact'] as const)[at % 3] as string;
        return run.world.ask(kind, { name: `added${String(at)}`, repo }, { fresh: [file] });
      });

      for (const reply of await answered(run, asked)) {
        assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
        assert.equal(degraded(reply).includes('fresh_timeout'), false, JSON.stringify(reply.degraded));
      }
      assert.ok(run.most() <= SLOTS, `${String(run.most())} jobs ran at once`);
    });
  }

  it('questions that wait for the start-up Reconcile leave it the slots it needs', async (t) => {
    const run = await counted(t);
    const repo = run.world.repo.dir;
    await run.world.host.close();
    edited(run, 1);
    const next = run.world.anotherHost();
    const asked = Array.from({ length: SLOTS }, () => next.handle({ protocol: PROTOCOL_VERSION, kind: 'code_find', args: { name: 'added0', repo } }));

    for (const reply of await answered(run, asked)) {
      assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
      assert.equal(degraded(reply).includes('reconciling'), false);
      assert.match(JSON.stringify(reply.data), /edit0\.toy/);
    }
    assert.ok(run.most() <= SLOTS, `${String(run.most())} jobs ran at once`);
  });
});

/** A question about `name` as the last commit had it. */
const atHead = (repo: string, name: string) => ({ protocol: PROTOCOL_VERSION, kind: 'history', args: { tool: 'find', name, at: 'HEAD', repo } });

/** Name, size and content hash of each file of `dir`. The wal-index is SQLite's cache of the log and is left out. */
const filesOf = (dir: string): string[] =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.endsWith('-shm'))
    .map((entry) => {
      const full = path.join(entry.parentPath, entry.name);
      return `${path.relative(dir, full)} ${createHash('sha256').update(fs.readFileSync(full)).digest('hex')}`;
    })
    .sort();

/** An empty directory for the throwaway stores of `history`. */
function scratch(t: TestContext): string {
  const tmp = makeTempDir();
  t.after(() => tmp.cleanup());
  return fs.realpathSync.native(tmp.path);
}

/** Commit one source file, so that there is a commit whose code a question can be about. */
async function committed(repo: World['repo']): Promise<void> {
  writeFiles(repo.dir, { 'old.toy': 'fn parse {\n}\n' });
  await repo.git(['add', 'old.toy']);
  await repo.git(['commit', '-m', 'old']);
}

describe('Host: a question about an old commit leaves the repository store alone (MAP-14)', () => {
  it('a question about an old commit during a start-up takes no writer slot', async (t) => {
    const run = await counted(t);
    const repo = run.world.repo.dir;
    await run.world.host.close();
    await committed(run.world.repo);
    edited(run, 1);
    let inside = (): void => {};
    const started = new Promise<void>((resolve) => (inside = resolve));
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const outcome: unknown[] = [];
    const tmpRoot = scratch(t);
    // The start-up holds the repository store's one writer slot until the test lets it go, then indexes.
    const indexerFactory = (deps: IndexerDeps) => {
      const real = createIndexer(deps);
      const start = real.start.bind(real);
      return Object.assign(real, {
        async start(): Promise<void> {
          const writer = deps.store.writer();
          inside();
          try {
            await gate;
          } finally {
            writer.release();
          }
          await start().then(
            () => outcome.push('indexed'),
            (error: unknown) => outcome.push(error),
          );
        },
      });
    };
    const next = run.world.anotherHost({ indexerFactory, history: { tmpRoot } });
    const live = next.handle({ protocol: PROTOCOL_VERSION, kind: 'code_find', args: { name: 'added0', repo } });
    try {
      await answered(run, [started]);
      const [old] = await answered(run, [next.handle(atHead(repo, 'parse'))]);
      assert.equal(old?.ok, true, JSON.stringify(old?.diagnostics));
      assert.match(JSON.stringify(old?.data), /old\.toy/);
      assert.deepEqual(outcome, [], 'answered while the start-up still held the slot');
    } finally {
      release();
    }
    const [reply] = await answered(run, [live]);
    assert.deepEqual(outcome, ['indexed'], 'the start-up got the writer slot');
    assert.equal(reply?.ok, true, JSON.stringify(reply?.diagnostics));
    assert.match(JSON.stringify(reply?.data), /edit0\.toy/);
  });

  it('ten questions about an old commit at once neither open nor change the repository store', async (t) => {
    const run = await counted(t);
    const repo = run.world.repo.dir;
    await run.world.host.close();
    await committed(run.world.repo);
    const store = path.join(repo, '.git', 'gsd-atlas');
    const before = filesOf(store);
    assert.ok(before.some((file) => file.startsWith('facts.db ')), before.join('\n'));
    let indexers = 0;
    const tmpRoot = scratch(t);
    const next = run.world.anotherHost({
      metrics: false,
      history: { tmpRoot },
      indexerFactory: (deps) => {
        indexers += 1;
        return createIndexer(deps);
      },
    });

    const asked = Array.from({ length: 10 }, () => next.handle(atHead(repo, 'parse')));
    for (const reply of await answered(run, asked)) {
      assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
      assert.match(JSON.stringify(reply.data), /old\.toy/);
    }
    assert.equal(indexers, 0, 'no tenant was opened, so nothing could write the store');
    assert.deepEqual(filesOf(store), before);
    assert.deepEqual(fs.readdirSync(tmpRoot), [], 'every throwaway store is gone');
  });

  it('the throwaway store is removed when reading the commit fails', async (t) => {
    const tmpRoot = scratch(t);
    let during: string[] = [];
    const deps: HistoryDeps = {
      tree: {
        resolveCommit: () => Promise.resolve('1'.repeat(40)),
        listTree: () => Promise.resolve({ entries: [{ path: 'a.toy', oid: '2'.repeat(40) }] }),
        readMany: () => Promise.resolve({ blobs: new Map([['a.toy', Buffer.from('fn parse {\n}\n')]]) }),
      } as unknown as HistoryDeps['tree'],
      modules: {
        extensions: () => ['.toy'],
        extract: () => {
          during = fs.readdirSync(tmpRoot);
          return Promise.reject(new Error('the module host failed'));
        },
      } as unknown as HistoryDeps['modules'],
      clock: new FakeClock(0),
      worktree: tmpRoot,
      tmpRoot,
    };

    await assert.rejects(runHistory(deps, atHead(tmpRoot, 'parse')), /the module host failed/);
    assert.equal(during.length, 1, 'the store was there while the commit was read');
    assert.deepEqual(fs.readdirSync(tmpRoot), []);
  });
});
