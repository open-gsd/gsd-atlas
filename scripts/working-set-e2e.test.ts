/**
 * MAP-14 to MAP-17 over a real host and real git worktrees (ADR 65): a host start wakes no worktree and a question about
 * one leaves only that one awake; a folder deleted without git stops no other and is forgotten after its grace period; a
 * new worktree is indexed at its first question; and writes in a nested worktree cost the main checkout no git process.
 *
 * Times are moved only through settings the host reads (`gc.graceMs` and the tuning of its Tenants). Every wait is a
 * bounded wait for a state.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';

import { allowAll, createRealRunner, createRecordingRunner } from '../src/command-runner/index.ts';
import type { RecordingRunner } from '../src/command-runner/index.ts';
import { PROTOCOL_VERSION, systemClock } from '../src/facts/index.ts';
import type { Envelope } from '../src/facts/index.ts';
import { createGovernor } from '../src/governor/index.ts';
import { createGrammarEngine } from '../src/grammar-engine/index.ts';
import { createHost } from '../src/host/index.ts';
import type { Host, HostOptions } from '../src/host/index.ts';
import { createParcelEventSource } from '../src/indexer/index.ts';
import type { EventSource } from '../src/indexer/index.ts';
import { createTempGitRepo, makeTempDir, realPath } from '../src/test-kit/index.ts';
import type { TempGitRepo } from '../src/test-kit/index.ts';

const TOY_MODULES = path.resolve(import.meta.dirname, '..', 'test', 'fixtures', 'modules');
const runner = createRealRunner({ decide: allowAll });

/** Test-only ceiling on how long a state may take to come about on a busy machine. */
const CEILING_MS = 60_000;

const FILES: Readonly<Record<string, string>> = {
  'a.toy': 'fn main {\n  boot();\n}\nfn boot {\n}\n',
  'b.toy': 'fn helper {\n}\n',
};

/** What one host of a test is composed with, beside the fixture's own directories. */
type HostSettings = Partial<Pick<HostOptions, 'config' | 'tuning' | 'runner'>>;

interface World {
  readonly repo: TempGitRepo;
  /** The main worktree, as git spells it. */
  readonly main: string;
  /** The linked worktrees made at the start, in the order of their names. */
  readonly linked: readonly string[];
  /** Make one more linked worktree outside the repository folder; returns its root. */
  addWorktree(name: string): Promise<string>;
  /** A new host over the same repository; the one before it, if any, is closed first. */
  start(settings?: HostSettings): Promise<Host>;
  /** The worktree roots the newest host asked a file watcher for, in order. */
  watched(): readonly string[];
  ask(host: Host, kind: string, args: Record<string, unknown>): Promise<Envelope>;
}

async function makeWorld(t: TestContext, names: readonly string[] = ['wt-a', 'wt-b'], files: Readonly<Record<string, string>> = FILES): Promise<World> {
  const repo = await createTempGitRepo({ runner, world: { committed: files } });
  const tmp = makeTempDir();
  const addWorktree = async (name: string): Promise<string> => {
    const where = path.join(tmp.path, name);
    await repo.git(['worktree', 'add', '-b', name, where]);
    return realPath(where);
  };
  const linked: string[] = [];
  for (const name of names) linked.push(await addWorktree(name));
  const engine = createGrammarEngine();
  let watched: string[] = [];
  let current: Host | undefined;

  const start = async (settings: HostSettings = {}): Promise<Host> => {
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
      ...settings,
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
    repo,
    main: repo.dir,
    linked,
    addWorktree,
    start,
    watched: () => watched,
    ask: (host, kind, args) => host.handle({ protocol: PROTOCOL_VERSION, kind, args }),
  };
}

interface WorktreeState {
  readonly worktree: string;
  readonly state: string;
  readonly reason: string;
}

/** `state (reason)` of each worktree `atlas_status` lists, asked from `repo`. */
async function statesOf(world: World, host: Host, repo: string): Promise<Map<string, WorktreeState>> {
  const reply = await world.ask(host, 'atlas_status', { repo });
  assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
  return new Map((reply.data as { states: readonly WorktreeState[] }).states.map((each) => [each.worktree, each]));
}

async function build(world: World, host: Host, repo: string): Promise<void> {
  const built = await world.ask(host, 'build', { repo });
  assert.equal(built.ok, true, JSON.stringify(built.diagnostics));
}

/** The names `code_find` gives for `name` in the worktree `repo`, and the answer itself. */
async function find(world: World, host: Host, repo: string, name: string): Promise<{ readonly reply: Envelope; readonly names: readonly string[] }> {
  const reply = await world.ask(host, 'code_find', { name, repo });
  assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
  return { reply, names: (reply.data as { results: { name: string }[] }).results.map((each) => each.name) };
}

/** Ask `check` every `everyMs` until it holds. A wait for a state, with a ceiling. */
async function until(label: string, check: () => Promise<boolean>, everyMs = 50): Promise<void> {
  const deadline = Date.now() + CEILING_MS;
  while (!(await check())) {
    assert.ok(Date.now() < deadline, `timed out waiting for ${label}`);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, everyMs);
    });
  }
}

/** The git subcommand of a recorded process: the first argument after any leading -C <dir> and -c <key=value>. */
function subcommandOf({ args }: { readonly args: readonly string[] }): string | undefined {
  let at = 0;
  while (args[at] === '-C' || args[at] === '-c') at += 2;
  return args[at];
}

/** What answering a request and looking at the worktrees start. No write causes one of these. */
const NOT_FOR_A_WRITE: ReadonlySet<string | undefined> = new Set(['rev-parse', 'rev-list', 'worktree']);

const TWELVE = Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, '0'));

/** The symbol that only the linked worktree `number` has. */
const own = (number: string): string => `only_${number}`;

describe('Working Set end to end', () => {
  it('a restarted host wakes none, and one question leaves only its worktree awake', async (t) => {
    const world = await makeWorld(t);
    const [asked, other] = world.linked as readonly [string, string];
    const first = await world.start();
    for (const root of [world.main, asked, other]) await build(world, first, root);

    const host = await world.start();
    await find(world, host, asked, 'helper');
    const states = await statesOf(world, host, asked);

    assert.deepEqual(world.watched(), [asked], 'the host started a watcher for one root only');
    assert.equal(states.get(asked)?.state, 'awake');
    assert.equal(states.get(world.main)?.state, 'asleep');
    assert.equal(states.get(other)?.state, 'asleep');
    assert.equal(states.size, 3);
  });

  it('twelve worktrees: a question wakes one, a deleted folder stops no other', async (t) => {
    const world = await makeWorld(
      t,
      TWELVE.map((number) => `wt-${number}`),
    );
    const linked = new Map(TWELVE.map((number, index) => [number, world.linked[index] as string]));
    for (const [number, root] of linked) fs.writeFileSync(path.join(root, 'own.toy'), `fn ${own(number)} {\n}\n`);
    const first = await world.start();
    for (const root of [world.main, ...world.linked]) await build(world, first, root);
    const third = linked.get('03') as string;
    const fifth = linked.get('05') as string;

    // The host is replaced. Idle rounds come soon, so that it looks at the worktrees without being asked to.
    const host = await world.start({ tuning: { idleAfterMs: 100 } });
    assert.deepEqual((await find(world, host, fifth, own('05'))).names, [own('05')]);
    await until('the fifth worktree to be awake', async () => (await statesOf(world, host, fifth)).get(fifth)?.state === 'awake');
    const afterOne = await statesOf(world, host, fifth);

    assert.deepEqual(world.watched(), [fifth], 'the host started a watcher for one root only');
    assert.equal(afterOne.size, 13);
    assert.deepEqual(
      [...afterOne.values()].filter((each) => each.state === 'awake').map((each) => each.worktree),
      [fifth],
    );
    assert.equal([...afterOne.values()].filter((each) => each.state === 'asleep').length, 12);
    assert.equal(afterOne.get(world.main)?.state, 'asleep');

    // The third is awake and watched when its folder goes, without git.
    assert.deepEqual((await find(world, host, third, own('03'))).names, [own('03')]);
    fs.rmSync(third, { recursive: true, force: true });

    for (const [number, root] of linked) {
      if (number === '03') continue;
      assert.deepEqual((await find(world, host, root, own(number))).names, [own(number)], `worktree ${number}`);
    }
    assert.deepEqual((await find(world, host, world.main, 'helper')).names, ['helper']);
    // Longer than the quiet time between the looks: a request puts the next idle round off.
    await until(
      'the third worktree to be listed as gone',
      async () => (await statesOf(world, host, fifth)).get(third)?.reason === 'folder_gone',
      400,
    );
    assert.deepEqual((await statesOf(world, host, fifth)).get(third), { worktree: third, state: 'asleep', reason: 'folder_gone' });

    // The smallest grace period there is, and the folder was seen to be gone before this host started.
    const later = await world.start({ config: { gc: { graceMs: 0 } } });
    await until('the third worktree to be forgotten', async () => !(await statesOf(world, later, fifth)).has(third));
    assert.equal((await statesOf(world, later, fifth)).size, 12);
    const listed = await world.repo.git(['worktree', 'list', '--porcelain']);
    assert.ok(listed.split('\n').includes(`worktree ${third}`), 'git still names it: Atlas forgets, it removes no worktree');

    // A thirteenth worktree, made while the host runs.
    const thirteenth = await world.addWorktree('wt-13');
    fs.writeFileSync(path.join(thirteenth, 'own.toy'), `fn ${own('13')} {\n}\n`);
    const firstAnswer = await find(world, later, thirteenth, own('13'));
    // `find` has asserted that it is ok.
    assert.equal(
      firstAnswer.reply.diagnostics.some((each) => String(each.code) === 'not_indexed'),
      false,
    );
    await until('the thirteenth worktree to give its own symbol', async () => (await find(world, later, thirteenth, own('13'))).names.length === 1);
    assert.deepEqual((await find(world, later, fifth, own('13'))).names, [], 'only that worktree has it');
  });

  it('files written in a nested worktree start no git process for the main checkout', async (t) => {
    const world = await makeWorld(t, [], { ...FILES, 'c.toy': 'fn first_marker {\n}\n', 'd.toy': 'fn second_marker {\n}\n' });
    const recording: RecordingRunner = createRecordingRunner({ delegate: createRealRunner() });
    // No idle round: it would list the worktrees on its own time.
    const host = await world.start({ runner: recording, tuning: { idleAfterMs: 600_000 } });
    await build(world, host, world.main);
    const where = path.join(world.main, '.claude', 'worktrees', 'agent');
    await world.repo.git(['worktree', 'add', '-b', 'agent', where]);
    const nested = realPath(where);
    await until('the nested worktree to be indexed', async () => (await find(world, host, nested, 'helper')).names.length === 1);

    /** The git processes that read the main checkout's files. */
    const startedInMain = (): (string | undefined)[] =>
      recording.starts
        .filter((spec) => spec.args[0] === '-C' && spec.args[1] === world.main && !NOT_FOR_A_WRITE.has(subcommandOf(spec)))
        .map(subcommandOf);
    // Deleting a file starts no git process, and its symbol goes once the events before it have been taken.
    const taken = async (file: string, symbol: string): Promise<void> => {
      fs.rmSync(path.join(world.main, file));
      await until(`${file} to leave the index`, async () => (await find(world, host, world.main, symbol)).names.length === 0);
    };

    // The count sees the main checkout's processes: an edit there starts some.
    recording.reset();
    fs.writeFileSync(path.join(world.main, 'b.toy'), 'fn helper {\n}\nfn edited {\n}\n');
    await until('the edit to be indexed', async () => (await find(world, host, world.main, 'edited')).names.length === 1);
    assert.ok(startedInMain().length > 0, 'an edit in the main checkout is counted');
    // Events of the nested worktree's creation are behind once this is taken.
    await taken('c.toy', 'first_marker');

    recording.reset();
    const written = Array.from({ length: 30 }, (_, index) => `nested_${String(index)}`);
    for (const name of written) fs.writeFileSync(path.join(nested, `${name}.toy`), `fn ${name} {\n}\n`);
    await until('the nested worktree to index its files', async () => (await find(world, host, nested, 'nested_29')).names.length === 1);
    await taken('d.toy', 'second_marker');

    assert.deepEqual(startedInMain(), []);
    assert.ok(
      recording.starts.some((spec) => spec.args[1] === nested && subcommandOf(spec) === 'hash-object'),
      'the nested worktree hashed them itself',
    );
  });
});
