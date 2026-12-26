/**
 * A request that waits for Indexer work holds no Governor slot meanwhile, because that work needs one. The real
 * Governor and a clock that never moves: no wait can run out, so an answer arrives only when its work could run.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import { PROTOCOL_VERSION } from '../facts/index.ts';
import type { Envelope } from '../facts/index.ts';
import { createGovernor, DEFAULT_GOVERNOR_OPTIONS } from '../governor/index.ts';
import type { Governor } from '../governor/index.ts';
import { FakeClock, makeTempDir } from '../test-kit/index.ts';
import { makeWorld, writeFiles } from './harness.test.ts';
import type { World } from './harness.test.ts';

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
