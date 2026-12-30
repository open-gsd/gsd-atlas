/**
 * MAP-14 over a real host and real git worktrees (ADR 65 section 1): a host start wakes no worktree, and a question
 * about one leaves only that one awake.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';

import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { PROTOCOL_VERSION, systemClock } from '../src/facts/index.ts';
import type { Envelope } from '../src/facts/index.ts';
import { createGovernor } from '../src/governor/index.ts';
import { createGrammarEngine } from '../src/grammar-engine/index.ts';
import { createHost } from '../src/host/index.ts';
import type { Host } from '../src/host/index.ts';
import { createParcelEventSource } from '../src/indexer/index.ts';
import type { EventSource } from '../src/indexer/index.ts';
import { createTempGitRepo, makeTempDir, realPath } from '../src/test-kit/index.ts';

const TOY_MODULES = path.resolve(import.meta.dirname, '..', 'test', 'fixtures', 'modules');
const runner = createRealRunner({ decide: allowAll });

const FILES: Readonly<Record<string, string>> = {
  'a.toy': 'fn main {\n  boot();\n}\nfn boot {\n}\n',
  'b.toy': 'fn helper {\n}\n',
};

interface World {
  /** The main worktree and two linked ones, as git spells them. */
  readonly roots: readonly [string, string, string];
  /** A new host over the same repository; the one before it, if any, is closed first. */
  start(): Promise<Host>;
  /** The worktree roots the newest host asked a file watcher for, in order. */
  watched(): readonly string[];
  ask(host: Host, kind: string, args: Record<string, unknown>): Promise<Envelope>;
}

async function makeWorld(t: TestContext): Promise<World> {
  const repo = await createTempGitRepo({ runner, world: { committed: FILES } });
  const tmp = makeTempDir();
  const roots: string[] = [repo.dir];
  for (const name of ['wt-a', 'wt-b']) {
    const where = path.join(tmp.path, name);
    await repo.git(['worktree', 'add', '-b', name, where]);
    roots.push(realPath(where));
  }
  const engine = createGrammarEngine();
  let watched: string[] = [];
  let current: Host | undefined;

  const start = async (): Promise<Host> => {
    await current?.close();
    watched = [];
    const real = createParcelEventSource();
    const source: EventSource = {
      ...real,
      subscribe: (root, handler) => {
        watched.push(root);
        return real.subscribe(root, handler);
      },
    };
    current = createHost({
      roots: { repoRoot: repo.dir, userDir: path.join(tmp.path, 'user'), builtinDir: TOY_MODULES, npmRoots: [] },
      engine,
      runner: createRealRunner(),
      gitEnv: repo.envOverlay,
      governor: createGovernor({ clock: systemClock }),
      clock: systemClock,
      cwd: repo.dir,
      userDir: path.join(tmp.path, 'user'),
      cacheRoot: path.join(tmp.path, 'cache'),
      config: {},
      eventSource: () => source,
    });
    return current;
  };

  t.after(async () => {
    // Every watch ends before its directory is removed.
    await current?.close();
    await engine.dispose();
    tmp.cleanup();
    repo.cleanup();
  });

  return {
    roots: roots as unknown as World['roots'],
    start,
    watched: () => watched,
    ask: (host, kind, args) => host.handle({ protocol: PROTOCOL_VERSION, kind, args }),
  };
}

interface States {
  readonly states: ReadonlyArray<{ readonly worktree: string; readonly state: string; readonly reason: string }>;
}

describe('Working Set end to end', () => {
  it('a restarted host wakes none, and one question leaves only its worktree awake', async (t) => {
    const world = await makeWorld(t);
    const [main, asked, other] = world.roots;
    const first = await world.start();
    for (const root of world.roots) {
      const built = await world.ask(first, 'build', { repo: root });
      assert.equal(built.ok, true, JSON.stringify(built.diagnostics));
    }

    const host = await world.start();
    const found = await world.ask(host, 'code_find', { name: 'helper', repo: asked });
    assert.equal(found.ok, true, JSON.stringify(found.diagnostics));
    const health = await world.ask(host, 'atlas_status', { repo: asked });
    assert.equal(health.ok, true, JSON.stringify(health.diagnostics));

    assert.deepEqual(world.watched(), [asked], 'the host started a watcher for one root only');
    const states = new Map((health.data as States).states.map((each) => [each.worktree, each.state]));
    assert.equal(states.get(asked), 'awake');
    assert.equal(states.get(main), 'asleep');
    assert.equal(states.get(other), 'asleep');
    assert.equal(states.size, 3);
  });
});
