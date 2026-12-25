import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { allowAll, createRealRunner } from '../command-runner/index.ts';
import { createTempGitRepo, makeTempDir, realPath } from '../test-kit/index.ts';
import { createManualEventSource, gitDirNameOf } from './index.ts';
import type { EventSource, GitSourceEvent, SourceEvent } from './index.ts';
import { eventually, makeWorld, THREE_FILES, writeFiles } from './harness.test.ts';
import { createParcelEventSource } from './parcel-source.ts';
import type { WatcherApi, WatcherEvent, WatcherOptions } from './parcel-source.ts';

/** A watcher whose events are delivered by the test, and which records what it was asked. */
function scriptedWatcher(): {
  readonly api: WatcherApi;
  readonly subscribed: Array<{ readonly dir: string; readonly options: WatcherOptions | undefined }>;
  readonly unsubscribed: string[];
  readonly snapshots: string[];
  /** Every subscribe and unsubscribe, in order: `subscribe N` and `unsubscribe N`, N counting the subscriptions from 1. */
  readonly log: string[];
  /** How many subscriptions are live right now. */
  live(): number;
  deliver(dir: string, error: Error | null, events: readonly WatcherEvent[]): void;
  failSubscribe: Error | undefined;
  /** While set, `subscribe` waits for it before it registers; the failure of a held subscribe is still `failSubscribe`. */
  hold: Promise<void> | undefined;
  eventsSince: readonly WatcherEvent[];
} {
  // One entry object per subscription, so two subscriptions that share a callback function stay two subscriptions.
  type Entry = { readonly fn: (error: Error | null, events: readonly WatcherEvent[]) => unknown };
  const callbacks = new Map<string, Set<Entry>>();
  const state = {
    subscribed: [] as Array<{ readonly dir: string; readonly options: WatcherOptions | undefined }>,
    unsubscribed: [] as string[],
    snapshots: [] as string[],
    log: [] as string[],
    failSubscribe: undefined as Error | undefined,
    hold: undefined as Promise<void> | undefined,
    eventsSince: [] as readonly WatcherEvent[],
  };
  let counter = 0;
  const api: WatcherApi = {
    subscribe: async (dir, fn, options) => {
      if (state.hold !== undefined) await state.hold;
      if (state.failSubscribe !== undefined) throw state.failSubscribe;
      state.subscribed.push({ dir, options });
      counter += 1;
      const number = counter;
      state.log.push(`subscribe ${String(number)}`);
      const live = callbacks.get(dir) ?? new Set<Entry>();
      const entry: Entry = { fn };
      live.add(entry);
      callbacks.set(dir, live);
      return {
        unsubscribe: () => {
          live.delete(entry);
          state.unsubscribed.push(dir);
          state.log.push(`unsubscribe ${String(number)}`);
          return Promise.resolve();
        },
      };
    },
    writeSnapshot: (dir, snapshot) => {
      state.snapshots.push(`${dir} -> ${snapshot}`);
      fs.writeFileSync(snapshot, 'snapshot');
      return Promise.resolve(snapshot);
    },
    getEventsSince: () => Promise.resolve(state.eventsSince),
  };
  return {
    api,
    get subscribed() {
      return state.subscribed;
    },
    get unsubscribed() {
      return state.unsubscribed;
    },
    get snapshots() {
      return state.snapshots;
    },
    get log() {
      return state.log;
    },
    live: () => [...callbacks.values()].reduce((total, set) => total + set.size, 0),
    get failSubscribe() {
      return state.failSubscribe;
    },
    set failSubscribe(value) {
      state.failSubscribe = value;
    },
    get hold() {
      return state.hold;
    },
    set hold(value) {
      state.hold = value;
    },
    get eventsSince() {
      return state.eventsSince;
    },
    set eventsSince(value) {
      state.eventsSince = value;
    },
    deliver: (dir, error, events) => {
      for (const entry of [...(callbacks.get(dir) ?? [])]) entry.fn(error, events);
    },
  };
}

const eventsOf = (root: string, ...rels: string[]): WatcherEvent[] =>
  rels.map((rel, n) => ({ path: path.join(root, ...rel.split('/')), type: (['create', 'update', 'delete'] as const)[n % 3] as string }));

describe('parcel event source over a scripted watcher: what is delivered and what is ignored', () => {
  it('delivers repo-relative POSIX paths without the event type, and drops .git, node_modules and paths outside the root', async () => {
    const tmp = makeTempDir();
    try {
      const root = realPath(tmp.path);
      const watcher = scriptedWatcher();
      const source = createParcelEventSource({ watcher: () => Promise.resolve(watcher.api) });
      const seen: SourceEvent[] = [];
      const stop = await source.subscribe(root, (event) => seen.push(event));

      watcher.deliver(root, null, [
        ...eventsOf(root, 'src/a.ts', 'src/deep/b.ts', 'src/a.ts', '.git/HEAD', 'node_modules/x/index.js', 'src/node_modules/y.js', 'sub/.git/config'),
        { path: path.join(path.dirname(root), 'elsewhere', 'c.ts'), type: 'update' },
        { path: root, type: 'update' },
      ]);

      assert.deepEqual(seen, [
        { kind: 'change', path: 'src/a.ts' },
        { kind: 'change', path: 'src/deep/b.ts' },
      ]);
      await stop();
      assert.deepEqual(watcher.unsubscribed, [root]);
      watcher.deliver(root, null, eventsOf(root, 'src/late.ts'));
      assert.equal(seen.length, 2, 'nothing is delivered after unsubscribe');
    } finally {
      tmp.cleanup();
    }
  });

  it('gives both subscriptions an ignore list: .git and node_modules for a worktree, objects, logs, locks, hooks and info for the git directory', async () => {
    const tmp = makeTempDir();
    try {
      const root = realPath(tmp.path);
      fs.mkdirSync(path.join(root, 'git'));
      const watcher = scriptedWatcher();
      const source = createParcelEventSource({ watcher: () => Promise.resolve(watcher.api) });
      await source.subscribe(root, () => {});
      await source.subscribeGit(path.join(root, 'git'), () => {});

      const [files, git] = watcher.subscribed;
      for (const entry of ['.git', 'node_modules', '**/node_modules']) assert.ok(files?.options?.ignore?.includes(entry), `worktree ignores ${entry}`);
      for (const entry of ['objects', 'logs', 'hooks', 'info', '**/*.lock']) assert.ok(git?.options?.ignore?.includes(entry), `git directory ignores ${entry}`);
    } finally {
      tmp.cleanup();
    }
  });

  it('routes the watcher error argument to a problem event: overflow when the message says so, error otherwise', async () => {
    const tmp = makeTempDir();
    try {
      const root = realPath(tmp.path);
      fs.mkdirSync(path.join(root, 'git'));
      const watcher = scriptedWatcher();
      const source = createParcelEventSource({ watcher: () => Promise.resolve(watcher.api) });
      const files: SourceEvent[] = [];
      const git: GitSourceEvent[] = [];
      await source.subscribe(root, (event) => files.push(event));
      await source.subscribeGit(path.join(root, 'git'), (event) => git.push(event));

      watcher.deliver(root, new Error('Event queue overflow'), []);
      watcher.deliver(root, new Error('permission denied'), []);
      watcher.deliver(path.join(root, 'git'), new Error('events were dropped'), []);
      assert.deepEqual(files, [
        { kind: 'problem', problem: 'overflow' },
        { kind: 'problem', problem: 'error' },
      ]);
      assert.deepEqual(git, [{ kind: 'problem', problem: 'overflow' }]);
    } finally {
      tmp.cleanup();
    }
  });

  it('maps git directory events to head and worktrees, once per batch, and delivers nothing for anything else', async () => {
    const tmp = makeTempDir();
    try {
      const common = path.join(realPath(tmp.path), 'git');
      fs.mkdirSync(common);
      const watcher = scriptedWatcher();
      const source = createParcelEventSource({ watcher: () => Promise.resolve(watcher.api) });
      const seen: GitSourceEvent[] = [];
      await source.subscribeGit(common, (event) => seen.push(event));

      watcher.deliver(
        common,
        null,
        eventsOf(common, 'HEAD', 'HEAD', 'worktrees/w1/HEAD', 'worktrees/w1/gitdir', 'worktrees/w2', 'index', 'objects/ab/cd', 'refs/heads/x', 'worktrees/w1/index', 'COMMIT_EDITMSG', 'worktrees'),
      );
      assert.deepEqual(seen, [
        { kind: 'head', gitDirName: '' },
        { kind: 'head', gitDirName: 'w1' },
        { kind: 'worktrees' },
      ]);
    } finally {
      tmp.cleanup();
    }
  });

  it('refuses to watch a git directory that does not exist', async () => {
    const tmp = makeTempDir();
    try {
      const watcher = scriptedWatcher();
      const source = createParcelEventSource({ watcher: () => Promise.resolve(watcher.api) });
      await assert.rejects(source.subscribeGit(path.join(realPath(tmp.path), 'missing'), () => {}));
      assert.deepEqual(watcher.subscribed, []);
    } finally {
      tmp.cleanup();
    }
  });
});

/** Let the promises a renewal chains on run to their end. */
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 20; turn += 1) await new Promise<void>((resolve) => setImmediate(resolve));
};

/**
 * A scripted watcher on a git directory, with or without a `worktrees/` directory in it. The platform is Linux unless a
 * case says otherwise, whatever the host is, because the renewal of the `worktrees/` subscription depends on it.
 */
async function withGitWatch(
  options: { readonly worktreesDir: boolean; readonly platform?: NodeJS.Platform },
  body: (world: {
    common: string;
    worktrees: string;
    watcher: ReturnType<typeof scriptedWatcher>;
    seen: GitSourceEvent[];
    stop: () => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const tmp = makeTempDir();
  try {
    const common = path.join(realPath(tmp.path), 'git');
    const worktrees = path.join(common, 'worktrees');
    fs.mkdirSync(options.worktreesDir ? worktrees : common, { recursive: true });
    const watcher = scriptedWatcher();
    const source = createParcelEventSource({ watcher: () => Promise.resolve(watcher.api), platform: options.platform ?? 'linux' });
    const seen: GitSourceEvent[] = [];
    const stop = await source.subscribeGit(common, (event) => seen.push(event));
    await body({ common, worktrees, watcher, seen, stop });
  } finally {
    tmp.cleanup();
  }
}

describe('parcel event source: a worktree directory the native watcher missed is covered by a fresh subscription (found by plan 02-26 on Linux CI)', () => {
  // Found on Linux: `git worktree add` creates `worktrees/` and `worktrees/NAME/` back to back. When inotify sees a new
  // directory it watches that directory without scanning what is already inside, so `worktrees/NAME/` is never watched
  // and its HEAD changes are never delivered (the parcel-source test below timed out on both Node versions). A
  // subscription on `worktrees/` starts from a recursive scan, so it covers the directory the first one missed.
  it('a worktrees event opens a subscription on worktrees/ that delivers a linked worktree HEAD, and the git directory subscription stays', async () => {
    await withGitWatch({ worktreesDir: true }, async ({ common, worktrees, watcher, seen, stop }) => {
      assert.deepEqual(watcher.log, ['subscribe 1']);
      watcher.deliver(common, null, eventsOf(common, 'worktrees'));
      assert.deepEqual(seen, [{ kind: 'worktrees' }]);
      await settle();
      assert.deepEqual(watcher.log, ['subscribe 1', 'subscribe 2']);
      assert.deepEqual(
        watcher.subscribed.map((entry) => entry.dir),
        [common, worktrees],
      );
      for (const entry of ['objects', 'logs', '**/logs', 'hooks', 'info', '**/*.lock']) {
        assert.ok(watcher.subscribed[1]?.options?.ignore?.includes(entry), `the nested subscription ignores ${entry}`);
      }

      // Paths arrive absolute, whichever subscription reports them, and map the same way.
      watcher.deliver(worktrees, null, eventsOf(common, 'worktrees/w1/HEAD'));
      assert.deepEqual(seen, [{ kind: 'worktrees' }, { kind: 'head', gitDirName: 'w1' }]);
      watcher.deliver(common, null, eventsOf(common, 'HEAD'));
      assert.deepEqual(seen.at(-1), { kind: 'head', gitDirName: '' });

      await stop();
      assert.equal(watcher.live(), 0, 'stop drops both subscriptions');
      watcher.deliver(worktrees, null, eventsOf(common, 'worktrees/w1/HEAD'));
      assert.equal(seen.length, 3, 'nothing is delivered after stop');
    });
  });

  it('every worktrees event replaces the nested subscription, dropping the old one first because the watcher shares one watcher per directory', async () => {
    await withGitWatch({ worktreesDir: true }, async ({ common, watcher }) => {
      watcher.deliver(common, null, eventsOf(common, 'worktrees'));
      await settle();
      watcher.deliver(common, null, eventsOf(common, 'worktrees/w2'));
      await settle();
      assert.deepEqual(watcher.log, ['subscribe 1', 'subscribe 2', 'unsubscribe 2', 'subscribe 3']);
      assert.equal(watcher.live(), 2);
    });
  });

  it('without a worktrees directory nothing is opened and no problem is reported, and a removed directory closes the nested subscription', async () => {
    await withGitWatch({ worktreesDir: false }, async ({ common, worktrees, watcher, seen }) => {
      watcher.deliver(common, null, eventsOf(common, 'worktrees'));
      await settle();
      assert.deepEqual(watcher.log, ['subscribe 1']);
      assert.deepEqual(seen, [{ kind: 'worktrees' }]);

      fs.mkdirSync(worktrees);
      watcher.deliver(common, null, eventsOf(common, 'worktrees'));
      await settle();
      assert.deepEqual(watcher.log, ['subscribe 1', 'subscribe 2']);

      fs.rmSync(worktrees, { recursive: true });
      watcher.deliver(common, null, eventsOf(common, 'worktrees'));
      await settle();
      assert.deepEqual(watcher.log, ['subscribe 1', 'subscribe 2', 'unsubscribe 2']);
      assert.equal(watcher.live(), 1);
      assert.ok(
        seen.every((event) => event.kind === 'worktrees'),
        'no problem event',
      );
    });
  });

  it('a HEAD change alone opens nothing, and worktrees events that arrive during a renewal cost one more renewal, not one each', async () => {
    await withGitWatch({ worktreesDir: true }, async ({ common, watcher }) => {
      watcher.deliver(common, null, eventsOf(common, 'HEAD'));
      await settle();
      assert.deepEqual(watcher.log, ['subscribe 1'], 'a head event does not renew');

      let release: () => void = () => {};
      watcher.hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      for (let batch = 0; batch < 5; batch += 1) watcher.deliver(common, null, eventsOf(common, 'worktrees'));
      await settle();
      assert.deepEqual(watcher.log, ['subscribe 1'], 'the first renewal is waiting for the watcher');
      watcher.hold = undefined;
      release();
      await settle();
      assert.deepEqual(watcher.log, ['subscribe 1', 'subscribe 2', 'unsubscribe 2', 'subscribe 3']);
      assert.equal(watcher.live(), 2);
    });
  });

  it('a renewal that fails is reported as a problem so the Indexer reconciles, and the git directory subscription keeps serving', async () => {
    await withGitWatch({ worktreesDir: true }, async ({ common, watcher, seen }) => {
      watcher.failSubscribe = new Error('no inotify watches left');
      watcher.deliver(common, null, eventsOf(common, 'worktrees'));
      await settle();
      assert.deepEqual(seen, [{ kind: 'worktrees' }, { kind: 'problem', problem: 'error' }]);
      assert.equal(watcher.live(), 1);
      watcher.failSubscribe = undefined;
      watcher.deliver(common, null, eventsOf(common, 'HEAD'));
      assert.deepEqual(seen.at(-1), { kind: 'head', gitDirName: '' });
    });
  });

  it('stop while a renewal is waiting leaves no subscription open and no event delivered afterwards', async () => {
    await withGitWatch({ worktreesDir: true }, async ({ common, worktrees, watcher, seen, stop }) => {
      let release: () => void = () => {};
      watcher.hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      watcher.deliver(common, null, eventsOf(common, 'worktrees'));
      await settle();
      const stopping = stop();
      watcher.hold = undefined;
      release();
      await stopping;
      await settle();
      assert.equal(watcher.live(), 0);
      watcher.deliver(common, null, eventsOf(common, 'HEAD'));
      watcher.deliver(worktrees, null, eventsOf(common, 'worktrees/w1/HEAD'));
      assert.deepEqual(seen, [{ kind: 'worktrees' }]);
    });
  });

  it('Linux, Windows and the other platforms renew the worktrees/ subscription on a worktrees event', async () => {
    for (const platform of ['linux', 'win32', 'freebsd'] as const) {
      await withGitWatch({ worktreesDir: true, platform }, async ({ common, worktrees, watcher }) => {
        watcher.deliver(common, null, eventsOf(common, 'worktrees'));
        await settle();
        assert.deepEqual(watcher.log, ['subscribe 1', 'subscribe 2'], platform);
        assert.equal(watcher.subscribed[1]?.dir, worktrees, platform);
      });
    }
  });

  // macOS: FSEvents is recursive in the operating system, so the git directory subscription alone sees a directory created
  // later together with its contents, and `worktrees/` (which git deletes with the last linked worktree) is never a watched
  // root. @parcel/watcher's FSEvents backend releases a stream twice when its watched directory is deleted while it is
  // unsubscribed (found by plan 02-26: parcel-source.test.ts died with SIGTRAP one run in six with 40 running at once).
  it('on macOS a worktrees event opens no second subscription, and a linked worktree HEAD still arrives through the git directory one', async () => {
    await withGitWatch({ worktreesDir: true, platform: 'darwin' }, async ({ common, watcher, seen, stop }) => {
      for (const rel of ['worktrees', 'worktrees/w1', 'worktrees/w1/gitdir']) watcher.deliver(common, null, eventsOf(common, rel));
      await settle();
      assert.deepEqual(watcher.log, ['subscribe 1'], 'nothing is opened or renewed');

      watcher.deliver(common, null, eventsOf(common, 'worktrees/w1/HEAD'));
      assert.deepEqual(seen.at(-1), { kind: 'head', gitDirName: 'w1' });

      await stop();
      assert.deepEqual(watcher.log, ['subscribe 1', 'unsubscribe 1']);
      assert.equal(watcher.live(), 0);
    });
  });
});

/** `withGitWatch` on a git directory whose main worktree has a HEAD, so that there is something to compare with. */
async function withHeadWatch(
  platform: NodeJS.Platform,
  body: (world: {
    common: string;
    worktrees: string;
    watcher: ReturnType<typeof scriptedWatcher>;
    seen: GitSourceEvent[];
    /** Write `worktrees/NAME/HEAD` (`''`: the main HEAD), making the directory when needed. */
    checkout: (name: string, branch: string) => void;
    /** A batch of the git directory watch that carries no HEAD event, as after a lost one. */
    batch: () => void;
  }) => Promise<void>,
  /** What the handler does with an event, besides recording it. */
  react: (event: GitSourceEvent, checkout: (name: string, branch: string) => void) => void = () => {},
): Promise<void> {
  const tmp = makeTempDir();
  try {
    const common = path.join(realPath(tmp.path), 'git');
    const worktrees = path.join(common, 'worktrees');
    fs.mkdirSync(common);
    const checkout = (name: string, branch: string): void => {
      const dir = name === '' ? common : path.join(worktrees, name);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'HEAD'), `ref: refs/heads/${branch}\n`);
    };
    checkout('', 'main');
    const watcher = scriptedWatcher();
    const source = createParcelEventSource({ watcher: () => Promise.resolve(watcher.api), platform });
    const seen: GitSourceEvent[] = [];
    const stop = await source.subscribeGit(common, (event) => {
      seen.push(event);
      react(event, checkout);
    });
    const batch = (): void => watcher.deliver(common, null, eventsOf(common, 'index'));
    await body({ common, worktrees, watcher, seen, checkout, batch });
    await stop();
  } finally {
    tmp.cleanup();
  }
}

/** Keep every subscription the watcher is asked for waiting until the returned function is called. */
function holdSubscribe(watcher: ReturnType<typeof scriptedWatcher>): () => void {
  let release: () => void = () => {};
  watcher.hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  return () => {
    watcher.hold = undefined;
    release();
  };
}

const MAIN_HEAD: GitSourceEvent = { kind: 'head', gitDirName: '' };
const SIDE_HEAD: GitSourceEvent = { kind: 'head', gitDirName: 'side' };
const WORKTREES: GitSourceEvent = { kind: 'worktrees' };

describe('parcel event source when the watcher loses an event', () => {
  // @parcel/watcher can lose an event that arrives while it hands over an earlier batch (its issues 265 and 272).
  it('reports a switched HEAD from a batch that arrived beside it, once per batch, and passes on its own event when that follows', async () => {
    await withHeadWatch('darwin', async ({ common, watcher, seen, checkout, batch }) => {
      batch();
      assert.deepEqual(seen, []);
      checkout('', 'topic');
      batch();
      batch();
      assert.deepEqual(seen, [MAIN_HEAD]);
      watcher.deliver(common, null, eventsOf(common, 'HEAD'));
      assert.deepEqual(seen, [MAIN_HEAD, MAIN_HEAD]);

      seen.length = 0;
      checkout('', 'other');
      watcher.deliver(common, null, eventsOf(common, 'HEAD', 'index'));
      assert.deepEqual(seen, [MAIN_HEAD], 'the event and the look in one batch');
    });
  });

  it('passes on a HEAD event although the text is that of the last look: a Reconcile may have read another branch in between', async () => {
    await withHeadWatch('darwin', async ({ common, watcher, seen, checkout }) => {
      checkout('', 'topic');
      checkout('', 'main');
      watcher.deliver(common, null, eventsOf(common, 'HEAD'));
      assert.deepEqual(seen, [MAIN_HEAD]);
    });
  });

  it('reports a switch of a symlink HEAD (core.preferSymlinkRefs) between two branches at one commit', async (t) => {
    const repo = await createTempGitRepo({
      runner: createRealRunner({ decide: allowAll }),
      world: { committed: { 'a.txt': 'one\n' } },
    });
    t.after(() => repo.cleanup());
    await repo.setConfig('core.preferSymlinkRefs', 'true');
    await repo.git(['checkout', '--quiet', '-b', 'first']);
    const common = realPath(path.join(repo.dir, '.git'));
    if (!fs.lstatSync(path.join(common, 'HEAD')).isSymbolicLink()) {
      t.skip('this git or system does not make HEAD a symlink');
      return;
    }
    const watcher = scriptedWatcher();
    const source = createParcelEventSource({ watcher: () => Promise.resolve(watcher.api), platform: 'darwin' });
    const seen: GitSourceEvent[] = [];
    const stop = await source.subscribeGit(common, (event) => seen.push(event));

    await repo.git(['checkout', '--quiet', '-b', 'second']);
    watcher.deliver(common, null, eventsOf(common, 'index'));

    assert.deepEqual(seen, [MAIN_HEAD]);
    await stop();
  });

  it('reads at most 4096 bytes of a HEAD', async () => {
    await withHeadWatch('darwin', async ({ common, seen, batch }) => {
      const head = path.join(common, 'HEAD');
      const long = `ref: refs/heads/main\n${' '.repeat(4096)}`;
      fs.writeFileSync(head, `${long}a`);
      batch();
      seen.length = 0;
      fs.writeFileSync(head, `${long}b`);
      batch();
      assert.deepEqual(seen, []);
    });
  });

  it('does not block on a FIFO where a HEAD should be', { skip: process.platform === 'win32' }, async (t) => {
    const tmp = makeTempDir();
    t.after(() => tmp.cleanup());
    const common = realPath(tmp.path);
    const side = path.join(common, 'worktrees', 'side');
    fs.mkdirSync(side, { recursive: true });
    fs.writeFileSync(path.join(common, 'HEAD'), 'ref: refs/heads/main\n');
    const runner = createRealRunner({ decide: allowAll });
    assert.ok((await runner.run({ executable: 'mkfifo', args: [path.join(side, 'HEAD')] })).ok);
    // In a process of its own: a blocked read stops every timer of this one, so only the runner's limit can end it.
    const script = [
      `import { createParcelEventSource } from ${JSON.stringify(new URL('./parcel-source.ts', import.meta.url).href)};`,
      'const api = { subscribe: async () => ({ unsubscribe: async () => {} }) };',
      'const source = createParcelEventSource({ watcher: async () => api });',
      `await (await source.subscribeGit(${JSON.stringify(common)}, () => {}))();`,
    ].join('\n');
    const result = await runner.run({ executable: process.execPath, args: ['--input-type=module', '-e', script], timeoutMs: 15000 });
    assert.equal(result.timedOut, false, 'the look blocked on the FIFO');
    assert.ok(result.ok, new TextDecoder().decode(result.stderr));
  });

  it('reports a linked worktree that moved, its gitdir naming another directory, and renews once', async () => {
    await withHeadWatch('linux', async ({ worktrees, watcher, seen, checkout, batch }) => {
      const gitdir = path.join(worktrees, 'side', 'gitdir');
      checkout('side', 'side');
      fs.writeFileSync(gitdir, '/one/.git\n');
      batch();
      await settle();
      seen.length = 0;
      watcher.log.length = 0;

      fs.writeFileSync(gitdir, '/two/.git\n');
      batch();
      await settle();
      assert.deepEqual(seen, [WORKTREES]);
      assert.deepEqual(watcher.log, ['unsubscribe 2', 'subscribe 3']);

      // One that cannot be read for a moment is no change.
      fs.rmSync(gitdir);
      batch();
      fs.writeFileSync(gitdir, '/two/.git\n');
      batch();
      await settle();
      assert.deepEqual(seen, [WORKTREES]);
    });
  });

  it('looks before it reports an error, so a switch made while the problem is handled is still found', async () => {
    let switched = false;
    await withHeadWatch(
      'darwin',
      async ({ common, watcher, seen, batch }) => {
        watcher.deliver(common, new Error('events were dropped'), []);
        batch();
        assert.deepEqual(seen, [{ kind: 'problem', problem: 'overflow' }, MAIN_HEAD]);
      },
      (event, checkout) => {
        if (event.kind !== 'problem' || switched) return;
        switched = true;
        checkout('', 'later');
      },
    );
  });

  it('reports an added and a removed linked worktree and its switched HEAD from a batch', async () => {
    await withHeadWatch('darwin', async ({ worktrees, seen, checkout, batch }) => {
      checkout('side', 'side');
      batch();
      assert.deepEqual(seen, [SIDE_HEAD, WORKTREES]);

      seen.length = 0;
      checkout('side', 'side-two');
      batch();
      assert.deepEqual(seen, [SIDE_HEAD]);

      seen.length = 0;
      fs.rmSync(worktrees, { recursive: true });
      batch();
      batch();
      assert.deepEqual(seen, [WORKTREES]);

      seen.length = 0;
      checkout('side', 'side-two');
      batch();
      assert.deepEqual(seen, [SIDE_HEAD, WORKTREES], 'a removed worktree is forgotten, so one of the same name is new');
    });
  });

  it('a switch made while the watch was starting is reported by the first batch', async () => {
    const tmp = makeTempDir();
    try {
      const common = realPath(tmp.path);
      fs.writeFileSync(path.join(common, 'HEAD'), 'ref: refs/heads/main\n');
      const watcher = scriptedWatcher();
      const release = holdSubscribe(watcher);
      const source = createParcelEventSource({ watcher: () => Promise.resolve(watcher.api), platform: 'darwin' });
      const seen: GitSourceEvent[] = [];
      const starting = source.subscribeGit(common, (event) => seen.push(event));
      await settle();
      fs.writeFileSync(path.join(common, 'HEAD'), 'ref: refs/heads/topic\n');
      release();
      const stop = await starting;
      watcher.deliver(common, null, eventsOf(common, 'index'));
      assert.deepEqual(seen, [MAIN_HEAD]);
      await stop();
    } finally {
      tmp.cleanup();
    }
  });

  it('a HEAD that cannot be read at one look, missing or still empty, is compared at a later one', async () => {
    await withHeadWatch('darwin', async ({ common, seen, checkout, batch }) => {
      const head = path.join(common, 'HEAD');
      for (const [away, branch] of [
        [() => fs.rmSync(head), 'topic'],
        [() => fs.writeFileSync(head, ''), 'other'],
      ] as const) {
        seen.length = 0;
        away();
        batch();
        assert.deepEqual(seen, []);
        checkout('', branch);
        batch();
        assert.deepEqual(seen, [MAIN_HEAD], branch);
      }

      // Read again with the text it had: nothing changed.
      seen.length = 0;
      fs.rmSync(head);
      batch();
      checkout('', 'other');
      batch();
      assert.deepEqual(seen, []);
    });
  });

  it('the own event of a HEAD that cannot be read is delivered', async () => {
    await withHeadWatch('darwin', async ({ common, watcher, seen }) => {
      fs.rmSync(path.join(common, 'HEAD'));
      watcher.deliver(common, null, eventsOf(common, 'HEAD'));
      assert.deepEqual(seen, [MAIN_HEAD]);
    });
  });

  it('a new linked worktree whose HEAD is written before the renewal ends is reported after it', async () => {
    await withHeadWatch('linux', async ({ common, worktrees, watcher, seen, checkout }) => {
      const release = holdSubscribe(watcher);
      fs.mkdirSync(path.join(worktrees, 'side'), { recursive: true });
      watcher.deliver(common, null, eventsOf(common, 'worktrees'));
      await settle();
      assert.deepEqual(seen, [WORKTREES]);
      checkout('side', 'side');
      release();
      await settle();
      assert.deepEqual(seen, [WORKTREES, SIDE_HEAD]);
    });
  });

  it('a linked worktree HEAD that changes before the renewal ends is reported after it, and a worktree added then costs one more renewal', async () => {
    await withHeadWatch('linux', async ({ common, watcher, seen, checkout }) => {
      checkout('side', 'side');
      const release = holdSubscribe(watcher);
      watcher.deliver(common, null, eventsOf(common, 'worktrees'));
      await settle();
      seen.length = 0;
      checkout('side', 'side-two');
      checkout('late', 'late');
      release();
      await settle();
      assert.deepEqual(seen, [{ kind: 'head', gitDirName: 'late' }, SIDE_HEAD, WORKTREES]);
      assert.deepEqual(watcher.log, ['subscribe 1', 'subscribe 2', 'unsubscribe 2', 'subscribe 3']);
    });
  });

  it('an added worktree found from a batch renews the worktrees/ subscription', async () => {
    await withHeadWatch('linux', async ({ watcher, checkout, batch }) => {
      checkout('side', 'side');
      batch();
      await settle();
      assert.deepEqual(watcher.log, ['subscribe 1', 'subscribe 2']);
    });
  });

  it('an error batch reports the problem and what the look found, and renews for a worktree added unseen', async () => {
    await withHeadWatch('linux', async ({ common, watcher, seen, checkout, batch }) => {
      const overflow = { kind: 'problem', problem: 'overflow' } as const;
      checkout('', 'topic');
      watcher.deliver(common, new Error('events were dropped'), []);
      batch();
      assert.deepEqual(seen, [overflow, MAIN_HEAD]);

      seen.length = 0;
      checkout('side', 'side');
      watcher.deliver(common, new Error('events were dropped'), []);
      await settle();
      assert.deepEqual(seen, [overflow, SIDE_HEAD, WORKTREES]);
      assert.deepEqual(watcher.log, ['subscribe 1', 'subscribe 2']);
    });
  });
});

describe('parcel event source when the native watcher cannot start', () => {
  it('watchMode becomes reconcile-only when subscribe throws, and the Indexer still starts and stays fresh through Reconcile', async (t) => {
    const watcher = scriptedWatcher();
    watcher.failSubscribe = new Error('no inotify watches left');
    const source = createParcelEventSource({ watcher: () => Promise.resolve(watcher.api) });
    assert.equal(source.watchMode(), 'native');
    const world = await makeWorld(t, { files: THREE_FILES, source });

    await world.indexer.start();

    assert.equal(source.watchMode(), 'reconcile-only');
    assert.equal(world.indexer.status().watchMode, 'reconcile-only');
    assert.equal(world.indexer.status().lastReconcile?.changed, 3, 'the start-up Reconcile still indexed the files');
    writeFiles(world.dir, { 'b.toy': 'fn helper {\n}\nfn without_a_watcher {\n}\n' });
    await world.indexer.reconcile(world.dir);
    assert.equal((await world.reader.find('without_a_watcher')).data.length, 1);
  });

  it('watchMode is reconcile-only when the watcher package cannot be loaded', async () => {
    const source = createParcelEventSource({ watcher: () => Promise.reject(new Error('no prebuilt binary for this platform')) });
    await assert.rejects(source.subscribe(process.cwd(), () => {}), /no prebuilt binary/);
    assert.equal(source.watchMode(), 'reconcile-only');
  });
});

describe('start-up hints: an optional hint to index recently changed paths first, never an error', () => {
  it('writes a snapshot when the Indexer stops and asks for events since it when it starts; the hinted path is indexed', async (t) => {
    const snapshotDir = makeTempDir();
    t.after(() => snapshotDir.cleanup());
    const watcher = scriptedWatcher();
    const source = createParcelEventSource({ watcher: () => Promise.resolve(watcher.api), snapshotDir: snapshotDir.path });
    const world = await makeWorld(t, { files: THREE_FILES, source });
    await world.indexer.start();
    await world.indexer.stop();
    assert.equal(watcher.snapshots.length, 1);
    assert.ok(watcher.snapshots[0]?.startsWith(`${world.dir} -> `), 'the snapshot is of the worktree root');

    writeFiles(world.dir, { 'b.toy': 'fn helper {\n}\nfn offline_edit {\n}\n' });
    watcher.eventsSince = eventsOf(world.dir, 'b.toy');
    const second = world.another();
    await second.start();
    assert.equal((await world.reader.find('offline_edit')).data.length, 1, 'Reconcile and the hint agree on the end state');
  });

  it('ignores every failure of the hints: the end state is still the working tree', async (t) => {
    const manual = createManualEventSource();
    const calls: string[] = [];
    const failing: EventSource = {
      ...manual.source,
      writeSnapshot: () => {
        calls.push('write');
        return Promise.reject(new Error('snapshot failed'));
      },
      eventsSince: () => {
        calls.push('since');
        return Promise.reject(new Error('the call lagged and failed'));
      },
    };
    const world = await makeWorld(t, { files: THREE_FILES, source: failing });
    await world.indexer.start();
    await world.indexer.stop();
    writeFiles(world.dir, { 'a.toy': 'fn main {\n}\nfn after_failed_hint {\n}\n' });
    const second = world.another();
    await second.start();

    assert.deepEqual(calls, ['since', 'write', 'since']);
    assert.equal((await world.reader.find('after_failed_hint')).data.length, 1);
  });
});

/** Wait for `check` on events a real watcher delivers; the operating system decides how soon. */
const arrived = (check: () => boolean, what: string): Promise<void> => eventually(() => Promise.resolve(check()), what, 15000);

describe('parcel event source over the real watcher', () => {
  it('delivers a change for a created, modified, renamed-over and deleted file, never for .git or node_modules, and stops on unsubscribe', async (t) => {
    const tmp = makeTempDir();
    const root = realPath(tmp.path);
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.mkdirSync(path.join(root, '.git', 'objects'), { recursive: true });
    fs.mkdirSync(path.join(root, 'node_modules', 'pkg'), { recursive: true });
    const source = createParcelEventSource();
    assert.equal(source.watchMode(), 'native');
    const seen: SourceEvent[] = [];
    const subscribed = await source.subscribe(root, (event) => seen.push(event));
    // A failed assertion must still release the native watcher: on Windows a watcher that is left running holds the
    // directory and keeps the test process alive until the job times out (found by plan 02-26 on Windows CI).
    let stopped = false;
    const stop = async (): Promise<void> => {
      if (stopped) return;
      stopped = true;
      await subscribed();
    };
    t.after(async () => {
      await stop();
      tmp.cleanup();
    });
    const paths = (): string[] => seen.flatMap((event) => (event.kind === 'change' ? [event.path] : []));
    const reset = (): void => {
      seen.length = 0;
    };

    // Events are an accelerator, not a promise about the instant `subscribe` resolves: on Windows CI the first write after
    // it was sometimes never reported. Write a probe until the watcher has reported one, then start the real sequence.
    let probes = 0;
    await arrived(() => {
      fs.writeFileSync(path.join(root, 'src', 'probe.ts'), `export const probe = ${String((probes += 1))};\n`);
      return paths().includes('src/probe.ts');
    }, 'the watcher to report a probe file');
    reset();

    fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'export const a = 1;\n');
    await arrived(() => paths().includes('src/a.ts'), 'a created file');
    reset();
    fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'export const a = 2;\n');
    await arrived(() => paths().includes('src/a.ts'), 'a modified file');
    reset();
    fs.writeFileSync(path.join(root, 'src', 'a.ts.tmp'), 'export const a = 3;\n');
    fs.renameSync(path.join(root, 'src', 'a.ts.tmp'), path.join(root, 'src', 'a.ts'));
    await arrived(() => paths().includes('src/a.ts'), 'a file renamed over another');
    reset();
    fs.rmSync(path.join(root, 'src', 'a.ts'));
    await arrived(() => paths().includes('src/a.ts'), 'a deleted file');

    fs.writeFileSync(path.join(root, '.git', 'objects', 'x'), 'noise');
    fs.writeFileSync(path.join(root, 'node_modules', 'pkg', 'index.js'), 'noise');
    fs.writeFileSync(path.join(root, 'src', 'sentinel.ts'), 'export const s = 1;\n');
    await arrived(() => paths().includes('src/sentinel.ts'), 'the sentinel file');
    assert.ok(
      paths().every((each) => !each.split('/').some((segment) => segment === '.git' || segment === 'node_modules')),
      `no path under .git or node_modules: ${paths().join(', ')}`,
    );
    assert.ok(seen.every((event) => Object.keys(event).sort().join() === 'kind,path'), 'an event carries no type');

    await stop();
    reset();
    fs.writeFileSync(path.join(root, 'src', 'after.ts'), 'export const z = 1;\n');
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.deepEqual(seen, [], 'nothing is delivered after unsubscribe');
  });

  it('delivers head for a checkout in the main and in a linked worktree, worktrees for git worktree add, and nothing for object writes', async (t) => {
    const repo = await createTempGitRepo({
      runner: createRealRunner({ decide: allowAll }),
      world: { committed: { 'a.txt': 'one\n' } },
    });
    // The watch is stopped BEFORE the repository is deleted: on macOS, @parcel/watcher releases a stream twice when the
    // directory it watches is deleted at about the time it is unsubscribed, and the process dies later with SIGTRAP in
    // whatever runs next (found by plan 02-26: this test took the whole file down one run in six with 40 running at once).
    let stopWatching: (() => Promise<void>) | undefined;
    t.after(async () => {
      await stopWatching?.();
      repo.cleanup();
    });
    const common = realPath(path.join(repo.dir, '.git'));
    const source = createParcelEventSource();
    const seen: GitSourceEvent[] = [];
    stopWatching = await source.subscribeGit(common, (event) => seen.push(event));
    const has = (wanted: GitSourceEvent): boolean => seen.some((event) => JSON.stringify(event) === JSON.stringify(wanted));

    await repo.git(['checkout', '--quiet', '-b', 'topic']);
    await arrived(() => has({ kind: 'head', gitDirName: '' }), 'HEAD of the main worktree');

    const linked = path.join(path.dirname(repo.dir), 'linked-wt');
    await repo.git(['worktree', 'add', '--quiet', '-b', 'side', linked]);
    await arrived(() => has({ kind: 'worktrees' }), 'a worktree to be added');
    const name = gitDirNameOf(linked, common);
    assert.ok(name !== null && name !== '');
    await repo.git(['-C', linked, 'checkout', '--quiet', '-b', 'side-two']);
    await arrived(() => has({ kind: 'head', gitDirName: name }), 'HEAD of the linked worktree');

    // Let the operating system finish reporting the checkouts above before the quiet period is measured.
    await new Promise((resolve) => setTimeout(resolve, 700));
    seen.length = 0;
    repo.write('b.txt', 'two\n');
    await repo.git(['add', 'b.txt']);
    await repo.git(['commit', '--quiet', '--no-verify', '-m', 'noise']);
    await new Promise((resolve) => setTimeout(resolve, 700));
    assert.deepEqual(seen, [], 'objects, index, refs, logs and lock files produce no event');
  });

  it('after a stop that writes a snapshot, an offline edit is indexed by the next start (the end state is the working tree)', async (t) => {
    const snapshotDir = makeTempDir();
    t.after(() => snapshotDir.cleanup());
    const source = createParcelEventSource({ snapshotDir: snapshotDir.path });
    const world = await makeWorld(t, { files: THREE_FILES, source });
    await world.indexer.start();
    assert.equal(world.indexer.status().watchMode, 'native');
    await world.indexer.stop();
    assert.equal(fs.readdirSync(snapshotDir.path).length, 1, 'one snapshot file for the one worktree');

    writeFiles(world.dir, { 'c.toy': 'type Widget {\n}\nfn made_while_stopped {\n}\n' });
    const second = world.another();
    await second.start();
    assert.equal((await world.reader.find('made_while_stopped')).data.length, 1);
    await second.stop();
  });
});
