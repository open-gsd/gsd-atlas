/**
 * The diff check on a fake and on one real source tree. The rules are stood in for by one invented API, `widgets`: every
 * call of `widgets.frobnicate` is one use, a text holding `UNREADABLE` is one the rules cannot read, and in a text holding
 * `PAGE` a use only advises.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { createRealRunner, resolveExecutable } from '../command-runner/index.ts';
import type { CommandRunner } from '../command-runner/index.ts';
import { openLedger } from '../guide/index.ts';
import type { JudgedBreak, Ledger } from '../guide/index.ts';
import { createFakeSourceTree, createKeptHashes, createSourceTree } from '../source-tree/index.ts';
import type { KeptHashes, SourceTree } from '../source-tree/index.ts';
import { createTempGitRepo, FakeClock, makeTempDir } from '../test-kit/index.ts';
import { createDiffCheck, DIFF_CHECK_DEADLINE_MS } from './diff-check.ts';
import type { DiffCheck, DiffRepo, DiffResult, FileFindings } from './diff-check.ts';
import { setupRunner } from './harness.test.ts';
import { createKeptAnswers } from './kept-answers.ts';

const RULE = 'atlas/experimental-api';
const KEY = 'node:widgets#frobnicate';
const CALL = 'widgets.frobnicate();\n';
const HEAD = "import widgets from 'node:widgets';\n";
const calls = (times: number): string => HEAD + CALL.repeat(times);
/** A text whose uses only advise, as those of a global that browsers have too do where no Node module is loaded (D-54). */
const PAGE = '// for a browser\n';
const page = (times: number): string => PAGE + CALL.repeat(times);

const use = (target: string): JudgedBreak => ({
  rule: {
    id: RULE,
    title: 'No experimental API',
    source: 'a built-in rule of gsd-atlas',
    status: 'stable',
    enforced_as: 'exact_fact',
    applies_to: ['node'],
    verified_by: 'gsd-atlas',
  },
  approved_way: { text: 'call widgets.tidy instead' },
  facts: [],
  target,
  key: KEY,
});

const findingsOf = (_repo: DiffRepo, file: string | null, content: string | null): Promise<FileFindings> =>
  Promise.resolve(
    file === null || content === null || content.includes('UNREADABLE')
      ? { findings: null, unchecked: [{ rule_id: RULE, reason: 'parse_failed' }] }
      : {
          findings: Array.from(content.split(CALL.trim()).slice(1), () => ({ ...use(file), ...(content.includes(PAGE) ? { advice_only: true as const } : {}) })),
          unchecked: [],
        },
  );

async function ledgerIn(t: TestContext): Promise<{ readonly ledger: Ledger; readonly dir: string }> {
  const dir = makeTempDir();
  t.after(() => dir.cleanup());
  const ledger = dir.adopt(await openLedger({ file: path.join(dir.path, 'ledger.db'), clock: new FakeClock() }));
  return { ledger, dir: dir.path };
}

type Rules = (repo: DiffRepo, file: string | null, content: string | null) => Promise<FileFindings>;

/** A diff check over `repo` with these rules, and what a test does to and asks of it in the session `s1`. */
async function checking(
  t: TestContext,
  repo: DiffRepo,
  clock = new FakeClock(),
  rules: Rules = findingsOf,
  hashes?: KeptHashes,
  expecting?: (repo: DiffRepo, files: readonly string[], changed: number) => void,
  times?: ReturnType<typeof timed>['times'],
) {
  const { ledger, dir } = await ledgerIn(t);
  const check: DiffCheck<DiffRepo> = createDiffCheck({
    sourceTree: (at) => at.tree,
    ledgerOf: () => Promise.resolve(ledger),
    findingsOf: rules,
    clock,
    deadlineMs: DIFF_CHECK_DEADLINE_MS,
    ...(hashes === undefined ? {} : { hashes }),
    ...(expecting === undefined ? {} : { expecting }),
    ...(times === undefined ? {} : { times }),
  });
  const session = { session_id: 's1' };
  return {
    check,
    ledger,
    dir,
    /** A command, up to the end of the look before it: it rejects as that look does. */
    before: async (id = 'c1') => (await check.before(repo, session, id))?.rest,
    /** A command, up to the moment the check lets it run. */
    begin: (id = 'c1') => check.before(repo, session, id),
    after: (id = 'c1') => check.after(repo, session, id),
    atStop: () => check.atStop(repo, session),
    /** An event of a command while the check is off. Without arguments, the end of one that no case looks at. */
    unwatched: (id = 'off', moment: 'before' | 'after' = 'after') => check.unwatched(repo, session, id, moment),
    letThrough: (files: readonly { readonly path: string; readonly text: string | null }[]) => check.letThrough(repo, session, files),
    /** Keeps what a command broke open, as the Guide does. */
    keep: (result: Pick<DiffResult, 'breaks'>) =>
      ledger.setOpenBreaks(
        repo.worktree,
        's1',
        result.breaks.map((broken) => ({ rule: broken.rule.id, target: broken.target ?? '', key: broken.key ?? '', baseline: broken.baseline ?? 0 })),
      ),
  };
}

/** The working files of a fake tree, with the times a file system would give them: each write is later than all before. */
function timed() {
  let now = 0;
  const tick = (): number => (now += 1_000);
  const changedAt = new Map<string, number>();
  const working = new Proxy({} as Record<string, string | null>, {
    set: (files, file: string, text: string | null) => {
      changedAt.set(file, tick());
      files[file] = text;
      return true;
    },
  });
  return { working, changedAt, times: { now: tick, changedAt: (_worktree: string, file: string) => Promise.resolve(changedAt.get(file)) } };
}

/** A fake tree whose working files a test changes as it goes: a text writes a file, null deletes a committed one. */
async function faked(t: TestContext, committed: Record<string, string>, ignored: readonly string[] = [], rules: Rules = findingsOf, clock = new FakeClock()) {
  const working: Record<string, string | null> = {};
  const tree = createFakeSourceTree({ committed, working, ignored });
  const asked: string[] = [];
  const watched: SourceTree = {
    ...tree,
    during: () => watched,
    readBlobs: (ids) => {
      asked.push(...ids);
      return tree.readBlobs(ids);
    },
  };
  return { ...(await checking(t, { tree: watched, worktree: '/fake' }, clock, rules)), working, asked };
}

const paths = (files: readonly { readonly path: string }[]): string[] => files.map((file) => file.path);
const brokenIn = (breaks: readonly JudgedBreak[]): (string | undefined)[] => breaks.map((broken) => broken.target);

test('a clean file changed by the command is one change with its committed text', async (t) => {
  const world = await faked(t, { 'src/a.ts': calls(0), 'src/b.ts': calls(0) });
  await world.before();
  world.working['src/a.ts'] = calls(1);
  const result = await world.after();
  assert.deepEqual(result.changes, [{ path: 'src/a.ts', before: calls(0), after: calls(1) }]);
  assert.deepEqual(brokenIn(result.breaks), ['src/a.ts']);
  assert.deepEqual([result.breaks[0]?.moment, result.breaks[0]?.baseline], ['after', 0]);
  assert.deepEqual(result.elsewhere, []);
});

test('a use that only advises is counted and never told as a break', async (t) => {
  const world = await faked(t, { 'src/a.ts': calls(0) });
  await world.before();
  world.working['src/a.ts'] = page(1);
  const written = await world.after();
  assert.deepEqual(written.breaks, []);
  world.keep(written);
  assert.deepEqual((await world.atStop()).open, []);

  // The file now loads a Node module, so the use loses the mark. It was counted before, so it is not new.
  await world.before('c2');
  world.working['src/a.ts'] = calls(1);
  assert.deepEqual((await world.after('c2')).breaks, []);

  await world.before('c3');
  world.working['src/a.ts'] = calls(2);
  const more = await world.after('c3');
  assert.deepEqual(brokenIn(more.breaks), ['src/a.ts']);
  assert.equal(more.breaks[0]?.baseline, 1);
});

test('an open break whose use only advises now is resolved', async (t) => {
  const world = await faked(t, { 'src/a.ts': calls(0) });
  await world.before();
  world.working['src/a.ts'] = calls(1);
  world.keep(await world.after());
  assert.deepEqual(brokenIn((await world.atStop()).open), ['src/a.ts']);
  world.working['src/a.ts'] = page(1);
  const now = await world.atStop();
  assert.deepEqual(now.open, []);
  assert.deepEqual(
    now.resolved.map((broken) => broken.target),
    ['src/a.ts'],
  );
});

test('a dirty file is held only to what was added', async (t) => {
  const world = await faked(t, { 'src/a.ts': calls(0), 'src/b.ts': calls(0) });
  world.working['src/a.ts'] = calls(1);
  world.working['src/b.ts'] = calls(2);
  await world.before();
  world.working['src/a.ts'] = calls(2);
  world.working['src/b.ts'] = `${calls(2)}// touched\n`;
  const result = await world.after();
  assert.deepEqual(brokenIn(result.breaks), ['src/a.ts']);
  assert.equal(result.breaks[0]?.baseline, 1);
  assert.deepEqual(
    result.changes.map(({ before }) => before),
    [null, null],
    'the old text of a file that was already changed is not kept',
  );
  assert.deepEqual(world.asked, [], 'and it is not read from git');
});

test('an added use that is gone again holds nothing, though an old one is left', async (t) => {
  const world = await faked(t, { 'src/a.ts': calls(0) });
  world.working['src/a.ts'] = calls(1);
  await world.before();
  world.working['src/a.ts'] = calls(2);
  world.keep(await world.after());
  assert.deepEqual(brokenIn((await world.atStop()).open), ['src/a.ts']);
  world.working['src/a.ts'] = `${calls(1)}// corrected\n`;
  assert.deepEqual((await world.atStop()).open, []);
});

test('a file changed before the command and left alone is not a change of it', async (t) => {
  const world = await faked(t, { 'src/a.ts': calls(0), 'src/b.ts': calls(0) });
  world.working['src/b.ts'] = calls(1);
  await world.before();
  world.working['src/a.ts'] = `${calls(0)}// mine\n`;
  const result = await world.after();
  assert.deepEqual(paths(result.changes), ['src/a.ts']);
  assert.deepEqual(result.breaks, []);
  assert.deepEqual(result.elsewhere, [{ path: 'src/b.ts' }]);
});

test('a new file has no old text, and everything it uses is new', async (t) => {
  const world = await faked(t, { 'src/a.ts': calls(0) });
  await world.before();
  world.working['src/new.ts'] = calls(1);
  const result = await world.after();
  assert.deepEqual(result.changes, [{ path: 'src/new.ts', before: null, after: calls(1) }]);
  assert.deepEqual(brokenIn(result.breaks), ['src/new.ts']);
});

test('a deleted file brings no break', async (t) => {
  const world = await faked(t, { 'src/a.ts': calls(1) });
  await world.before();
  world.working['src/a.ts'] = null;
  const result = await world.after();
  assert.deepEqual(result.changes, [{ path: 'src/a.ts', before: calls(1), after: null }]);
  assert.deepEqual(result.breaks, []);
});

test('a renamed file with its old break brings none, and one that gains a use brings one', async (t) => {
  const world = await faked(t, { 'src/a.ts': calls(1), 'src/c.ts': calls(1) });
  await world.before();
  world.working['src/a.ts'] = null;
  world.working['src/b.ts'] = calls(1);
  assert.deepEqual((await world.after()).breaks, []);

  await world.before('c2');
  world.working['src/c.ts'] = null;
  world.working['src/d.ts'] = calls(2);
  const moved = await world.after('c2');
  assert.deepEqual(brokenIn(moved.breaks), ['src/d.ts']);
  assert.equal(moved.breaks[0]?.baseline, 1, 'the use that moved in is not one the command wrote');
});

test('a file the rules cannot read, before or after, holds nothing', async (t) => {
  const world = await faked(t, { 'src/a.ts': calls(0), 'src/b.ts': calls(0) });
  world.working['src/a.ts'] = `${calls(0)}UNREADABLE\n`;
  await world.before();
  world.working['src/a.ts'] = calls(1);
  world.working['src/b.ts'] = `${calls(1)}UNREADABLE\n`;
  const result = await world.after();
  assert.deepEqual(result.breaks, []);
  assert.deepEqual(paths(result.changes), ['src/a.ts', 'src/b.ts']);
});

test('without a record nothing is held against the session', async (t) => {
  const world = await faked(t, { 'src/a.ts': calls(0) });
  world.working['src/a.ts'] = calls(1);
  const result = await world.after('never recorded');
  assert.deepEqual(result.changes, []);
  assert.deepEqual(result.breaks, []);
  assert.deepEqual(result.elsewhere, [{ path: 'src/a.ts' }]);
});

test('a record is taken once, and two commands that overlap each keep their own', async (t) => {
  const world = await faked(t, { 'src/a.ts': calls(0), 'src/b.ts': calls(0) });
  await world.before('first');
  world.working['src/a.ts'] = calls(1);
  await world.before('second');
  world.working['src/b.ts'] = calls(1);
  assert.deepEqual(brokenIn((await world.after('second')).breaks), ['src/b.ts']);
  assert.deepEqual(brokenIn((await world.after('first')).breaks), ['src/a.ts', 'src/b.ts']);
  const again = await world.after('first');
  assert.deepEqual([again.changes, again.breaks], [[], []]);
});

test('a listing over the deadline before a command leaves a note, and the look after says it did not check', async (t) => {
  const committed = { 'src/a.ts': calls(0) };
  const working: Record<string, string> = {};
  const tree = createFakeSourceTree({ committed, working });
  let listed = (): void => undefined;
  const listing = new Promise<void>((resolve) => {
    listed = resolve;
  });
  let held = true;
  const slow: SourceTree = {
    ...tree,
    during: () => slow,
    snapshot: async (worktree) => {
      if (held) await listing;
      return tree.snapshot(worktree);
    },
  };
  const clock = new FakeClock();
  // The diff check tells `expecting` when a look has read the files.
  let filesRead = 0;
  const world = await checking(t, { tree: slow, worktree: '/fake' }, clock, findingsOf, undefined, () => {
    filesRead += 1;
  });
  let ended = false;
  const recording = assert.rejects(
    world.before().finally(() => {
      ended = true;
    }),
    /deadline/,
  );
  // The clock moves only once the deadline is armed.
  while (clock.pending() === 0 && !ended) await new Promise((resolve) => setImmediate(resolve));
  await clock.advance(DIFF_CHECK_DEADLINE_MS);
  await recording;
  // The listing ends after the command ran: it must not be kept as what was there before.
  working['src/a.ts'] = calls(1);
  held = false;
  listed();
  await until(() => filesRead > 0, 'the late listing did not end');
  const result = await world.after();
  assert.deepEqual([result.changes, result.breaks, result.elsewhere], [[], [], []], 'the file is not called another\'s');
  assert.deepEqual(result.unchecked, [{ rule_id: RULE, reason: 'look_unfinished' }]);
  assert.deepEqual((await world.atStop()).elsewhere, []);
  assert.deepEqual(world.ledger.snapshots('/fake', 's1', '/ran', 'c1'), []);
});

/**
 * Waits for `done`, and fails with `what` when it does not come. The work of a look that passed its deadline goes on with
 * nobody to await it, and it asks the file system, so no number of turns of the event loop says that it has ended.
 */
async function until(done: () => boolean, what: string): Promise<void> {
  const end = Date.now() + 10_000;
  while (!done()) {
    if (Date.now() > end) assert.fail(what);
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/**
 * Waits until the clock has moved on from the last change of `file`. A command that ends now then ended later than that by
 * more than a file system's time may be behind the clock.
 */
async function changedEarlier(file: string): Promise<void> {
  const { ctimeMs } = fs.statSync(file);
  await until(() => Date.now() > ctimeMs + 50, 'the clock did not move on');
}

/** How many records hold what a look read after their command. After noting it, a late look writes nothing more. */
const readAfterCommand = (ledger: Ledger): number =>
  ledger.snapshots('/fake', 's1', '/ran').filter(({ snapshot }) => Object.hasOwn(snapshot, '/left')).length;

/** A world whose listing can be held, so that one look passes its deadline. */
async function stalling(t: TestContext, rules: Rules = findingsOf) {
  const committed = { 'src/a.ts': calls(0), 'src/b.ts': calls(0) };
  const { working, changedAt, times } = timed();
  const tree = createFakeSourceTree({ committed, working });
  let held: Promise<void> | undefined;
  let release = (): void => undefined;
  let listed = 0;
  // As a real tree does: once the deadline of a look has ended its git processes, its listing gives nothing.
  const during = (signal?: AbortSignal): SourceTree => ({
    ...tree,
    during: (run) => during(run.signal),
    snapshot: async (worktree) => {
      await held;
      listed += 1;
      signal?.throwIfAborted();
      return tree.snapshot(worktree);
    },
  });
  const clock = new FakeClock();
  const world = await checking(t, { tree: during(), worktree: '/fake' }, clock, rules, undefined, undefined, times);
  return {
    ...world,
    working,
    changedAt,
    /**
     * Runs `look`, one after a command, past its deadline. The listing it waits for ends only afterwards, and the look
     * notes nothing of it.
     */
    async late(look: () => Promise<unknown>): Promise<void> {
      held = new Promise((resolve) => {
        release = resolve;
      });
      let ended = false;
      const failing = assert.rejects(
        look().finally(() => {
          ended = true;
        }),
        /deadline/,
      );
      while (clock.pending() === 0 && !ended) await new Promise((resolve) => setImmediate(resolve));
      await clock.advance(DIFF_CHECK_DEADLINE_MS);
      await failing;
      const before = listed;
      release();
      held = undefined;
      await until(() => listed > before, 'the late listing did not end');
      assert.equal(readAfterCommand(world.ledger), 0, 'an aborted look notes nothing');
    },
  };
}

test('a look after a command that passes its deadline is finished by Stop', async (t) => {
  const world = await stalling(t);
  await world.before();
  world.working['src/a.ts'] = calls(1);
  await world.late(() => world.after());
  // Written by somebody else after the command ended: who wrote it is not known.
  world.working['src/b.ts'] = calls(1);
  const stop = await world.atStop();
  assert.deepEqual(brokenIn(stop.open), ['src/a.ts']);
  assert.equal(stop.open[0]?.moment, 'stop');
  assert.deepEqual(stop.elsewhere, [{ path: 'src/b.ts' }]);
  assert.deepEqual(stop.unchecked, UNFINISHED);
  assert.deepEqual(world.ledger.snapshots('/fake', 's1', '/ran', 'c1'), [], 'a finished record is removed');
});

test('a look after a command that passes its deadline is finished by the next look', async (t) => {
  const world = await stalling(t);
  await world.before('c1');
  world.working['src/a.ts'] = calls(1);
  await world.late(() => world.after('c1'));
  await world.before('c2');
  world.working['src/b.ts'] = `${calls(0)}// the second command\n`;
  const result = await world.after('c2');
  assert.deepEqual(brokenIn(result.breaks), ['src/a.ts']);
  assert.deepEqual(paths(result.changes), ['src/b.ts']);
  assert.deepEqual(result.elsewhere, []);
  assert.deepEqual(world.ledger.snapshots('/fake', 's1', '/ran', 'c1'), []);
});

test("a late look's record counts the command's own files, and says nothing was missed", async (t) => {
  const world = await stalling(t);
  await world.before();
  world.working['src/a.ts'] = calls(1);
  world.working['src/new.ts'] = calls(1);
  await world.late(() => world.after());
  const stop = await world.atStop();
  assert.deepEqual([brokenIn(stop.open), stop.elsewhere, stop.unchecked], [['src/a.ts', 'src/new.ts'], [], []]);
});

test("somebody else's file, written after a command whose look was late, is held against nobody", async (t) => {
  const world = await stalling(t);
  await world.before();
  await world.late(() => world.after());
  world.working['src/b.ts'] = calls(1);
  const stop = await world.atStop();
  assert.deepEqual([stop.open, stop.elsewhere, stop.unchecked], [[], [{ path: 'src/b.ts' }], UNFINISHED]);
});

test('a file that the session edited after such a command counts as its own', async (t) => {
  const world = await stalling(t);
  await world.before();
  world.working['src/a.ts'] = calls(1);
  await world.late(() => world.after());
  await world.letThrough([{ path: 'src/a.ts', text: `${calls(1)}// edited\n` }]);
  world.working['src/a.ts'] = `${calls(1)}// edited\n`;
  const stop = await world.atStop();
  assert.deepEqual([brokenIn(stop.open), stop.unchecked], [['src/a.ts'], []]);
});

test('a file that was deleted before the end of such a command is its own, and one deleted later is nobody\'s', async (t) => {
  const world = await stalling(t);
  await world.before();
  world.working['src/a.ts'] = null;
  await world.late(() => world.after());
  assert.deepEqual((await world.atStop()).unchecked, []);

  await world.before('c2');
  await world.late(() => world.after('c2'));
  world.working['src/b.ts'] = null;
  const stop = await world.atStop();
  assert.deepEqual([stop.open, stop.elsewhere, stop.unchecked], [[], [{ path: 'src/b.ts' }], UNFINISHED]);
});

test('a use that may have moved out of a file that somebody changed later is not told as new', async (t) => {
  const world = await stalling(t);
  world.working['src/b.ts'] = calls(1);
  await world.before();
  world.working['src/a.ts'] = calls(1);
  await world.late(() => world.after());
  world.working['src/b.ts'] = calls(0);
  const stop = await world.atStop();
  assert.deepEqual([stop.open, stop.unchecked], [[], UNFINISHED]);
});

test('a use that a later change left in its file takes no break from the command', async (t) => {
  const world = await stalling(t);
  world.working['src/b.ts'] = calls(1);
  await world.before();
  world.working['src/a.ts'] = calls(1);
  await world.late(() => world.after());
  world.working['src/b.ts'] = `${calls(1)}// later\n`;
  const stop = await world.atStop();
  assert.deepEqual([brokenIn(stop.open), stop.unchecked], [['src/a.ts'], UNFINISHED]);
});

test('a change the file system may not tell from a later one, or a clock that went back, counts for nobody', async (t) => {
  const world = await stalling(t);
  await world.before();
  world.working['src/a.ts'] = calls(1);
  await world.late(() => world.after());
  const [record] = world.ledger.snapshots('/fake', 's1', '/ran', 'c1');
  const ended = Number(record?.snapshot['/ran']?.hash);
  // Within what a file system may be behind the clock.
  world.changedAt.set('src/a.ts', ended - 10);
  const close = await world.atStop();
  assert.deepEqual([close.open, close.unchecked], [[], UNFINISHED]);

  await world.before('c2');
  world.working['src/b.ts'] = calls(1);
  await world.late(() => world.after('c2'));
  const [next] = world.ledger.snapshots('/fake', 's1', '/ran', 'c2');
  assert.ok(next);
  // The end lies ahead of the clock: the clock went back since.
  world.ledger.putSnapshot('/fake', 's1', 'c2', { ...next.snapshot, '/ran': { hash: String(Number.MAX_SAFE_INTEGER), breaks: null } });
  const back = await world.atStop();
  assert.deepEqual([back.open, back.unchecked], [[], UNFINISHED]);
});

test('a record that does not hold when its command ended counts nothing', async (t) => {
  const world = await stalling(t);
  await world.before();
  world.working['src/a.ts'] = calls(1);
  await world.late(() => world.after());
  const [record] = world.ledger.snapshots('/fake', 's1', '/ran', 'c1');
  assert.ok(record);
  // As an older Atlas wrote it.
  world.ledger.putSnapshot('/fake', 's1', 'c1', { ...record.snapshot, '/ran': { hash: null, breaks: null } });
  const stop = await world.atStop();
  assert.deepEqual([stop.open, stop.elsewhere, stop.unchecked], [[], [{ path: 'src/a.ts' }], UNFINISHED]);
});

test('a second command after a late one is not held to what somebody wrote in between', async (t) => {
  const world = await stalling(t);
  await world.before('c1');
  world.working['src/a.ts'] = calls(1);
  await world.late(() => world.after('c1'));
  world.working['src/b.ts'] = calls(1);
  await world.before('c2');
  const result = await world.after('c2');
  assert.deepEqual([brokenIn(result.breaks), result.elsewhere, result.unchecked], [['src/a.ts'], [{ path: 'src/b.ts' }], UNFINISHED]);
});

test('nor is it at Stop, where the second look read the files and did not finish', async (t) => {
  let broken = false;
  const world = await stalling(t, (repo, file, content) => (broken ? Promise.reject(new Error('no rules')) : findingsOf(repo, file, content)));
  await world.before('c1');
  world.working['src/a.ts'] = calls(1);
  await world.late(() => world.after('c1'));
  world.working['src/b.ts'] = calls(1);
  await world.before('c2');
  broken = true;
  await assert.rejects(world.after('c2'), /no rules/);
  broken = false;
  const stop = await world.atStop();
  assert.deepEqual([brokenIn(stop.open), stop.unchecked], [['src/a.ts'], UNFINISHED]);
});

test('a look reads each record of a command once, however many it has to finish', async (t) => {
  const world = await stalling(t);
  const late = ['c1', 'c2', 'c3'];
  for (const id of late) {
    await world.before(id);
    world.working[`src/${id}.ts`] = calls(1);
    await world.late(() => world.after(id));
  }
  await world.before('c4');
  // A record lists every file of the tree. Read again and again, a few of them take so much of the next look's time that
  // it does not finish either.
  const reads = t.mock.method(world.ledger, 'snapshots').mock;
  const result = await world.after('c4');
  assert.deepEqual(brokenIn(result.breaks).sort(), ['src/c1.ts', 'src/c2.ts', 'src/c3.ts']);
  assert.deepEqual(reads.calls.flatMap(({ result: read }) => (read ?? []).map((each) => each.commandId)), [...late, 'c4']);
});

test('the note of unwatched commands asks the source tree nothing and is kept once', async (t) => {
  const untouchable = new Proxy({} as SourceTree, {
    get: (_target, name) => () => {
      throw new Error(`the source tree was asked: ${String(name)}`);
    },
  });
  const world = await checking(t, { tree: untouchable, worktree: '/fake' });
  await world.unwatched();
  await world.unwatched();
  assert.equal(world.ledger.snapshots('/fake', 's1', '/unwatched').length, 1);
});

test('what was written while the check was off is counted against nobody, and the next look ends the note', async (t) => {
  const world = await faked(t, { 'src/a.ts': calls(0), 'src/b.ts': calls(0) });
  await world.unwatched();
  world.working['src/a.ts'] = calls(1);
  await world.before();
  const result = await world.after();
  assert.deepEqual([result.changes, result.breaks, result.elsewhere, result.unchecked], [[], [], [], []]);
  assert.deepEqual(world.ledger.snapshots('/fake', 's1', '/unwatched'), []);
  world.working['src/b.ts'] = calls(1);
  assert.deepEqual((await world.atStop()).elsewhere, [{ path: 'src/b.ts' }]);
});

test('a command without a record of its own, looked at with the note there, names nothing', async (t) => {
  const world = await faked(t, { 'src/a.ts': calls(0) });
  await world.unwatched();
  world.working['src/a.ts'] = calls(1);
  const result = await world.after('never recorded');
  assert.deepEqual([result.changes, result.breaks, result.elsewhere, result.unchecked], [[], [], [], []]);
});

for (const order of ['the record, then the note', 'the note, then the record']) {
  test(`an unfinished record and the note hold Stop for the session's own file only (${order})`, async (t) => {
    const world = await stalling(t);
    if (order === 'the note, then the record') await world.unwatched();
    await world.before();
    world.working['src/a.ts'] = calls(1);
    await world.late(() => world.after());
    if (order === 'the record, then the note') await world.unwatched();
    // Written by somebody else after the command ended.
    world.working['src/b.ts'] = calls(1);
    const stop = await world.atStop();
    // Where commands ran unwatched after the late look, the record counts nothing.
    assert.deepEqual(brokenIn(stop.open), order === 'the note, then the record' ? ['src/a.ts'] : []);
    assert.deepEqual(stop.elsewhere, []);
    assert.deepEqual(stop.unchecked, UNFINISHED);
  });
}

const notesOf = (world: { readonly ledger: Ledger }): string[] => world.ledger.snapshots('/fake', 's1', '/unwatched').map((each) => each.commandId);

test('a command that began unwatched says at its end that its rules were not checked, and the next one is checked', async (t) => {
  const world = await faked(t, { 'src/a.ts': calls(0), 'src/b.ts': calls(0) });
  await world.unwatched('c1', 'before');
  world.working['src/a.ts'] = calls(1);
  const result = await world.after('c1');
  assert.deepEqual([result.changes, result.breaks, result.elsewhere, result.unchecked], [[], [], [], UNFINISHED]);
  assert.deepEqual(notesOf(world), []);
  await world.before('c2');
  world.working['src/b.ts'] = calls(1);
  const next = await world.after('c2');
  assert.deepEqual([brokenIn(next.breaks), next.unchecked], [['src/b.ts'], []]);
});

for (const first of ['the first of the two', 'a short command that began after it']) {
  test(`a command still running when ${first} ends the session's note names nothing at its own end`, async (t) => {
    const world = await faked(t, { 'src/a.ts': calls(0), 'src/b.ts': calls(0) });
    if (first === 'the first of the two') await world.unwatched('early', 'before');
    else await world.unwatched();
    await world.unwatched('running', 'before');
    if (first === 'the first of the two') await world.after('early');
    else {
      await world.before('short');
      assert.deepEqual((await world.after('short')).unchecked, [], "another command's note adds no line");
    }
    world.working['src/b.ts'] = calls(1);
    const result = await world.after('running');
    assert.deepEqual([result.breaks, result.elsewhere, result.unchecked], [[], [], UNFINISHED]);
    assert.deepEqual(notesOf(world), []);
  });
}

test("a command's own note is taken away at its end where that is unwatched too", async (t) => {
  const world = await faked(t, { 'src/a.ts': calls(0) });
  await world.unwatched('c1', 'before');
  assert.deepEqual(notesOf(world).sort(), ['/unwatched', 'c1']);
  await world.unwatched('c1', 'after');
  assert.deepEqual(notesOf(world), ['/unwatched']);
});

test("the session's note is written anew at every unwatched event, so that it says when the last one was", async (t) => {
  const { ledger } = await ledgerIn(t);
  const written: string[] = [];
  const counting: Ledger = {
    ...ledger,
    putSnapshot: (repository, sessionId, commandId, snapshot) => {
      written.push(commandId);
      ledger.putSnapshot(repository, sessionId, commandId, snapshot);
    },
  };
  const check = createDiffCheck<DiffRepo>({ sourceTree: (at) => at.tree, ledgerOf: () => Promise.resolve(counting), findingsOf });
  const repo = { tree: createFakeSourceTree({ committed: {}, working: {} }), worktree: '/fake' };
  await check.unwatched(repo, { session_id: 's1' }, 'c1', 'before');
  await check.unwatched(repo, { session_id: 's1' }, 'c1', 'after');
  await check.unwatched(repo, { session_id: 's1' }, 'c2', 'before');
  assert.deepEqual(written.filter((id) => id === '/unwatched'), ['/unwatched', '/unwatched', '/unwatched']);
});

/** A world whose listing can be made to fail, so that a look ends before it has the files. */
async function failing(t: TestContext) {
  const { working, times } = timed();
  const tree = createFakeSourceTree({ committed: { 'src/a.ts': calls(0), 'src/b.ts': calls(0) }, working });
  let broken = false;
  const flaky: SourceTree = {
    ...tree,
    during: () => flaky,
    snapshot: (worktree) => (broken ? Promise.reject(new Error('no listing')) : tree.snapshot(worktree)),
  };
  const world = await checking(t, { tree: flaky, worktree: '/fake' }, undefined, undefined, undefined, undefined, times);
  return {
    ...world,
    working,
    /** A command whose look after it gets no listing, so that its record stays with nothing noted of what it left. */
    async unlisted(id: string, run: () => void = () => undefined): Promise<void> {
      await world.before(id);
      run();
      broken = true;
      await assert.rejects(world.after(id), /no listing/);
      broken = false;
    },
  };
}

test('an unfinished record with nothing noted counts nothing once commands ran unwatched', async (t) => {
  const world = await failing(t);
  await world.unlisted('c1');
  await world.unwatched('c2', 'before');
  await world.unwatched('c2', 'after');
  world.working['src/b.ts'] = calls(1);
  const stop = await world.atStop();
  assert.deepEqual([stop.open, stop.elsewhere, stop.unchecked], [[], [], UNFINISHED]);
});

test('a command that ran after an unwatched one, with the note still there, is held to what it broke', async (t) => {
  const world = await failing(t);
  await world.unwatched('c0', 'before');
  await world.unwatched('c0', 'after');
  await world.unlisted('c1', () => {
    world.working['src/a.ts'] = calls(1);
  });
  await world.before('c2');
  assert.deepEqual(brokenIn((await world.after('c2')).breaks), ['src/a.ts']);
});

test('a command that began unwatched and ends late leaves what a later, checked one broke to be counted', async (t) => {
  const world = await failing(t);
  await world.unwatched('long', 'before');
  await world.before('c1');
  await world.after('c1');
  await world.unlisted('c2', () => {
    world.working['src/a.ts'] = calls(1);
  });
  assert.deepEqual(brokenIn((await world.after('long')).breaks), ['src/a.ts']);
});

test('such a record is not filled in by a look that does not finish either', async (t) => {
  const world = await stalling(t);
  await world.before('c1');
  await world.late(() => world.after('c1'));
  await world.unwatched();
  world.working['src/b.ts'] = calls(1);
  await world.before('c2');
  await world.late(() => world.after('c2'));
  assert.deepEqual((await world.atStop()).open, []);
});

test('a rule that cannot tell of a file is not counted for it, and the others are', async (t) => {
  const OTHER = 'atlas/api-availability';
  const second = (target: string): JudgedBreak => ({ ...use(target), rule: { ...use(target).rule, id: OTHER } });
  const world = await faked(t, { 'src/a.ts': calls(0) });
  const { ledger } = await ledgerIn(t);
  let factsMissing = true;
  const check = createDiffCheck<DiffRepo>({
    sourceTree: () => createFakeSourceTree({ committed: { 'src/a.ts': calls(0) }, working: world.working }),
    ledgerOf: () => Promise.resolve(ledger),
    findingsOf: (_repo, file, content) => {
      const times = (content ?? '').split(CALL.trim()).length - 1;
      const of = (each: (target: string) => JudgedBreak) => Array.from({ length: times }, () => each(file ?? ''));
      const unchecked = factsMissing ? [{ rule_id: OTHER, reason: 'sdk_facts_missing' as const }] : [];
      return Promise.resolve({ findings: [...of(use), ...(factsMissing ? [] : of(second))], unchecked });
    },
    clock: new FakeClock(),
  });
  const repo = { tree: createFakeSourceTree({ committed: {}, working: {} }), worktree: '/fake' };
  const session = { session_id: 's1' };
  world.working['src/a.ts'] = calls(1);
  await check.before(repo, session, 'c1');
  factsMissing = false;
  world.working['src/a.ts'] = calls(2);
  const result = await check.after(repo, session, 'c1');
  assert.deepEqual(
    result.breaks.map((broken) => broken.rule.id),
    [RULE],
    'what the rule without facts counted before is not known, so it holds nothing',
  );
  assert.deepEqual(result.unchecked, [{ rule_id: OTHER, reason: 'sdk_facts_missing' }]);
});

const TWO_SOURCES = 'atlas/deprecated-api';
const MARKED = 'lib#widget';
const WIDGET = 'widget();\n';

/**
 * A rule with facts from two sources under one id: the key of a Node module, which it always finds, and `lib#widget`,
 * which it finds only while the second source is there. While it is not, the rule is listed as unchecked.
 */
function twoSources() {
  let there = false;
  const rules: Rules = (_repo, file, content) => {
    const unchecked = there ? [] : [{ rule_id: TWO_SOURCES, reason: 'typescript_facts_missing' as const }];
    if (file === null || content === null) return Promise.resolve({ findings: null, unchecked });
    const of = (call: string, key: string) =>
      content
        .split(call.trim())
        .slice(1)
        .map(() => ({ ...use(file), rule: { ...use(file).rule, id: TWO_SOURCES }, key }));
    return Promise.resolve({
      findings: [...of(CALL, KEY), ...(there ? of(WIDGET, MARKED) : [])],
      unchecked,
      decides: (rule, key, missing) => key === KEY || !missing.some((each) => each.rule_id === rule),
    });
  };
  return {
    rules,
    second: (present: boolean): void => {
      there = present;
    },
  };
}

const keysOf = (breaks: readonly { readonly key?: string }[]): (string | undefined)[] => breaks.map((broken) => broken.key);

test('a rule with one source of facts missing is counted for what the other one decides', async (t) => {
  const source = twoSources();
  const world = await faked(t, { 'src/a.ts': calls(0) }, [], source.rules);

  await world.before();
  world.working['src/a.ts'] = calls(1) + WIDGET;
  const added = await world.after();
  assert.deepEqual(keysOf(added.breaks), [KEY]);
  assert.deepEqual(added.unchecked, [{ rule_id: TWO_SOURCES, reason: 'typescript_facts_missing' }]);
  world.keep(added);
  assert.deepEqual(keysOf((await world.atStop()).open), [KEY]);

  // The second source comes between the two looks of the next command: what it alone finds was there all along.
  await world.before('c2');
  source.second(true);
  world.working['src/a.ts'] = calls(2) + WIDGET;
  const more = await world.after('c2');
  assert.deepEqual(keysOf(more.breaks), [KEY]);
  world.keep(more);

  source.second(false);
  world.working['src/a.ts'] = `${calls(0)}// mended\n`;
  const mended = await world.atStop();
  assert.deepEqual([mended.open, mended.unread], [[], []]);
  assert.deepEqual(keysOf(mended.resolved), [KEY]);

  // What only the second source can tell of is neither open nor gone without it.
  source.second(true);
  await world.before('c3');
  world.working['src/a.ts'] = calls(0) + WIDGET;
  const marked = await world.after('c3');
  assert.deepEqual(keysOf(marked.breaks), [MARKED]);
  world.keep(marked);
  source.second(false);
  const unseen = await world.atStop();
  assert.deepEqual([unseen.open, unseen.resolved, keysOf(unseen.unread)], [[], [], [MARKED]]);
});

test('a use that moves while a source of facts is missing is not new', async (t) => {
  const source = twoSources();
  const world = await faked(t, { 'src/a.ts': calls(1), 'src/c.ts': calls(0) }, [], source.rules);
  // Out of a file that was clean before the command.
  await world.before();
  world.working['src/a.ts'] = null;
  world.working['src/b.ts'] = calls(1);
  assert.deepEqual((await world.after()).breaks, []);

  // Out of a file that was already changed, whose uses the record holds, into one that is new.
  world.working['src/c.ts'] = calls(1);
  await world.before('c2');
  world.working['src/c.ts'] = null;
  world.working['src/d.ts'] = calls(1);
  assert.deepEqual((await world.after('c2')).breaks, []);
});

test('Stop holds only for an open break that is still in its file', async (t) => {
  const world = await faked(t, { 'src/a.ts': calls(0) });
  await world.before();
  world.working['src/a.ts'] = calls(1);
  world.keep(await world.after());
  const still = await world.atStop();
  assert.deepEqual(brokenIn(still.open), ['src/a.ts']);
  assert.equal(still.open[0]?.moment, 'stop');
  assert.deepEqual(still.elsewhere, []);
  world.working['src/a.ts'] = `${calls(0)}// corrected\n`;
  assert.deepEqual((await world.atStop()).open, []);
});

test('a break of a bundle that cannot be read is neither gone nor new', async (t) => {
  const SHARED = 'shared/no-widgets';
  let readable = true;
  // As the judge lists a shared folder that cannot be read: under the bundle's name, with no finding of its rules.
  const rules: Rules = (_repo, file, content) => {
    const unchecked = readable ? [] : [{ rule_id: 'shared', reason: 'shared_rules_unreadable' as const }];
    if (file === null || content === null) return Promise.resolve({ findings: null, unchecked });
    const uses = readable ? content.split(CALL.trim()).slice(1) : [];
    return Promise.resolve({
      findings: uses.map(() => ({ ...use(file), rule: { ...use(file).rule, id: SHARED } })),
      unchecked,
      decides: (rule, _key, missing) => !missing.some((each) => each.rule_id === rule),
    });
  };
  const world = await faked(t, { 'src/a.ts': calls(0) }, [], rules);
  await world.before();
  world.working['src/a.ts'] = calls(1);
  const added = await world.after();
  assert.deepEqual(brokenIn(added.breaks), ['src/a.ts']);
  world.keep(added);
  assert.deepEqual(brokenIn((await world.atStop()).open), ['src/a.ts']);

  readable = false;
  const blind = await world.atStop();
  assert.deepEqual([blind.open.length, blind.unread.length, blind.resolved.length], [0, 1, 0]);

  // The folder is back by the look after the command: what it finds now was there before.
  await world.before('c2');
  world.working['src/a.ts'] = `${calls(1)}// touched\n`;
  readable = true;
  assert.deepEqual((await world.after('c2')).breaks, []);

  // So it is when the use has moved meanwhile, into a file the look before knew nothing of.
  readable = false;
  await world.before('c3');
  world.working['src/a.ts'] = null;
  world.working['src/b.ts'] = calls(1);
  readable = true;
  assert.deepEqual((await world.after('c3')).breaks, []);

  // A use of a folder that stays unread is still not found, and one that was readable before is new as ever.
  await world.before('c4');
  world.working['src/b.ts'] = calls(2);
  assert.deepEqual(brokenIn((await world.after('c4')).breaks), ['src/b.ts']);
});

/**
 * A shared rule as the judge sees it while another file of its folder (`bad`) or its own one (`gone`) is malformed: the
 * folder is listed, and the rules that loaded are named. A text holding `BROKEN` does not parse for it.
 */
function inBundle() {
  const SHARED = 'shared/no-widgets';
  const state = { bad: false, gone: false };
  const rules: Rules = (_repo, file, content) => {
    const listed = state.bad || state.gone;
    const unchecked = listed ? [{ rule_id: 'shared', reason: 'shared_rules_unreadable' as const }] : [];
    const loaded = listed ? { loaded: state.gone ? [] : [SHARED] } : {};
    if (file === null || content === null) return Promise.resolve({ findings: null, unchecked, ...loaded });
    const broken = content.includes('BROKEN');
    const uses = state.gone || broken ? [] : content.split(CALL.trim()).slice(1);
    return Promise.resolve({
      findings: uses.map(() => ({ ...use(file), rule: { ...use(file).rule, id: SHARED } })),
      unchecked: broken ? [...unchecked, { rule_id: SHARED, reason: 'parse_failed' as const }] : unchecked,
      ...loaded,
      decides: (rule, _key, missing) => !missing.some((each) => each.rule_id === rule),
    });
  };
  return { rules, state };
}

test('a rule that stayed loaded beside a malformed rule file is held in every file of a command that repairs it', async (t) => {
  const { rules, state } = inBundle();
  const world = await faked(t, { 'src/a.ts': calls(0), 'src/b.ts': calls(0) }, [], rules);
  world.working['src/a.ts'] = `${calls(0)}// mine\n`;
  state.bad = true;
  await world.before();
  state.bad = false;
  world.working['src/a.ts'] = calls(1);
  world.working['src/b.ts'] = calls(1);
  world.working['src/new.ts'] = calls(1);
  assert.deepEqual(brokenIn((await world.after()).breaks), ['src/a.ts', 'src/b.ts', 'src/new.ts']);
});

test('a mended break of a loaded rule is over, whatever else of its folder is malformed', async (t) => {
  const { rules, state } = inBundle();
  const world = await faked(t, { 'src/a.ts': calls(0) }, [], rules);
  await world.before();
  world.working['src/a.ts'] = calls(1);
  world.keep(await world.after());
  state.bad = true;
  world.working['src/a.ts'] = `${calls(0)}// mended\n`;
  const stop = await world.atStop();
  assert.deepEqual([stop.open, stop.unread, stop.resolved.map((broken) => broken.target)], [[], [], ['src/a.ts']]);
});

test('a source of facts that arrives while a use moves between files makes it not new, and only then', async (t) => {
  const source = twoSources();
  const world = await faked(t, { 'src/a.ts': calls(0), 'src/c.ts': calls(0) }, [], source.rules);
  world.working['src/a.ts'] = calls(0) + WIDGET;
  await world.before();
  source.second(true);
  world.working['src/a.ts'] = null;
  world.working['src/b.ts'] = calls(0) + WIDGET;
  assert.deepEqual((await world.after()).breaks, []);

  // The command leaves the changed file alone, so what was not counted in it silences no other.
  source.second(false);
  world.working['src/c.ts'] = `${calls(0)}// mine\n`;
  await world.before('c2');
  source.second(true);
  world.working['src/d.ts'] = calls(0) + WIDGET;
  assert.deepEqual(brokenIn((await world.after('c2')).breaks), ['src/d.ts']);
});

test('a file that no longer parses silences no new use in another file', async (t) => {
  const { rules } = inBundle();
  const world = await faked(t, { 'src/a.ts': calls(0) }, [], rules);
  world.working['src/a.ts'] = calls(1);
  await world.before();
  world.working['src/a.ts'] = `${calls(1)}// BROKEN\n`;
  world.working['src/b.ts'] = calls(1);
  assert.deepEqual(brokenIn((await world.after()).breaks), ['src/b.ts']);
});

test('Stop does not hold for a break somebody else wrote', async (t) => {
  const world = await faked(t, { 'src/a.ts': calls(0), 'src/b.ts': calls(0) });
  await world.before();
  world.working['src/a.ts'] = `${calls(0)}// mine\n`;
  world.keep(await world.after());
  world.working['src/b.ts'] = calls(1);
  world.working['src/a.ts'] = calls(1);
  const stop = await world.atStop();
  assert.deepEqual(stop.open, []);
  assert.deepEqual(stop.elsewhere, [{ path: 'src/a.ts' }, { path: 'src/b.ts' }]);
});

test('a record without its event after holds nothing at Stop', async (t) => {
  const world = await faked(t, { 'src/a.ts': calls(0) });
  await world.before();
  world.working['src/a.ts'] = calls(1);
  const stop = await world.atStop();
  assert.deepEqual([stop.open, stop.elsewhere], [[], [{ path: 'src/a.ts' }]]);
});

test('what a command and a let-through edit wrote is the session\'s own until somebody changes it', async (t) => {
  const world = await faked(t, { 'src/a.ts': calls(0), 'src/b.ts': calls(0), 'src/gone.ts': calls(0) });
  await world.before();
  world.working['src/a.ts'] = `${calls(0)}// by the command\n`;
  await world.after();
  await world.letThrough([
    { path: 'src/b.ts', text: `${calls(0)}// by an edit\n` },
    { path: 'src/gone.ts', text: null },
  ]);
  world.working['src/b.ts'] = `${calls(0)}// by an edit\n`;
  world.working['src/gone.ts'] = null;
  assert.deepEqual((await world.atStop()).elsewhere, []);
  world.working['src/a.ts'] = `${calls(0)}// by a test run\n`;
  world.working['src/b.ts'] = `${calls(0)}// by a test run\n`;
  assert.deepEqual((await world.atStop()).elsewhere, [{ path: 'src/a.ts' }, { path: 'src/b.ts' }]);
});

test('a change of another program is listed once', async (t) => {
  const world = await faked(t, { 'src/a.ts': calls(0), 'notes.md': 'old\n' }, ['build/']);
  world.working['notes.md'] = 'new\n';
  world.working['build/out.ts'] = calls(1);
  assert.deepEqual((await world.atStop()).elsewhere, [{ path: 'notes.md' }], 'an ignored file is left out');
  assert.deepEqual((await world.atStop()).elsewhere, []);
  await world.before();
  assert.deepEqual((await world.after()).elsewhere, []);
  world.working['notes.md'] = 'newer\n';
  assert.deepEqual((await world.atStop()).elsewhere, [{ path: 'notes.md' }]);
});

test('no source text is stored', async (t) => {
  const marker = 'marker-that-only-the-source-holds';
  const world = await faked(t, { 'src/a.ts': `// ${marker} committed\n` });
  world.working['src/b.ts'] = `${calls(1)}// ${marker} dirty\n`;
  await world.before();
  world.working['src/a.ts'] = `${calls(1)}// ${marker} after\n`;
  world.keep(await world.after());
  await world.before('c2');
  await world.letThrough([{ path: 'src/c.ts', text: `// ${marker} let through\n` }]);
  await world.atStop();
  const stored = Buffer.concat(fs.readdirSync(world.dir).map((name) => fs.readFileSync(path.join(world.dir, name))));
  assert.equal(stored.includes('src/a.ts'), true, 'the ledger was read');
  assert.equal(stored.includes(marker), false);
});

test('on a real source tree, a command is held to what it wrote in its own worktree', async (t) => {
  const runner = setupRunner;
  const repo = await createTempGitRepo({ runner, files: { 'src/a.ts': calls(0), 'src/b.ts': calls(1), 'src/c.ts': calls(0) } });
  t.after(() => repo.cleanup());
  const linked = path.join(path.dirname(repo.dir), 'linked');
  await repo.git(['worktree', 'add', '--quiet', '-b', 'side', linked]);
  const write = (file: string, text: string): void => fs.writeFileSync(path.join(linked, file), text);
  // The linked worktree has a commit of its own: what it holds is clean there.
  write('src/c.ts', `${calls(0)}// on the side branch\n`);
  await repo.git(['-C', linked, 'commit', '--quiet', '--no-verify', '-am', 'side']);

  const tree = createSourceTree({ runner, repoDir: repo.dir, envOverlay: repo.envOverlay });
  const world = await checking(t, { tree, worktree: fs.realpathSync.native(linked) });
  await world.before();
  write('src/a.ts', calls(1));
  write('src/new.ts', calls(1));
  fs.rmSync(path.join(linked, 'src/b.ts'));
  const result = await world.after();
  assert.deepEqual(paths(result.changes), ['src/a.ts', 'src/b.ts', 'src/new.ts']);
  assert.equal(result.changes[0]?.before, calls(0));
  assert.deepEqual(result.changes[1], { path: 'src/b.ts', before: calls(1), after: null });
  // One use moved out with the deleted file, so only one of the two that came in is new.
  assert.equal(result.breaks.length, 2);
  assert.deepEqual(result.elsewhere, []);

  // A command that commits, or brings commits in, leaves clean files, which commit and CI judge.
  await world.before('commit');
  write('src/c.ts', calls(3));
  await repo.git(['-C', linked, 'commit', '--quiet', '--no-verify', '-m', 'more', '--', 'src/c.ts']);
  const committed = await world.after('commit');
  assert.deepEqual([committed.breaks, committed.elsewhere], [[], []]);
});

/** Rules that take `ms` of the test's clock for each text they judge, and the files they were asked about. */
function slowRules(clock: FakeClock) {
  const judged: string[] = [];
  const state = { ms: 20 };
  const rules: Rules = async (repo, file, content) => {
    if (file !== null && content !== null) {
      judged.push(file);
      await clock.advance(state.ms);
    }
    return findingsOf(repo, file, content);
  };
  return { rules, judged, state };
}

/** More uncommitted files than one look can judge, as an install that is not committed leaves them (plan 05-68). */
const MANY = 400;
const numbered = (at: number): string => `src/f${String(at).padStart(3, '0')}.ts`;
/** The first file and the last one: a look judges the first and does not get to the last. */
const FIRST = numbered(0);
const LAST = numbered(MANY - 1);

/** `MANY` uncommitted files without a use, except the last one, which has one. */
async function crowded(t: TestContext) {
  const clock = new FakeClock();
  const slow = slowRules(clock);
  const committed = Object.fromEntries(Array.from({ length: MANY }, (_, at) => [numbered(at), calls(0)]));
  const world = await faked(t, committed, [], slow.rules, clock);
  for (let at = 0; at < MANY; at += 1) world.working[numbered(at)] = `${calls(at === MANY - 1 ? 1 : 0)}// changed ${String(at)}\n`;
  return { ...world, ...slow };
}

const UNFINISHED = [{ rule_id: RULE, reason: 'look_unfinished' }];

/**
 * Lets what still runs after a deadline run on as far as it would. Turns are enough here: the next judging throws once
 * the deadline has passed, and until then the fake tree and the ledger ask no file system and start no process.
 */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 100; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}

test('with many uncommitted files a break of the first command is told, and nothing is unchecked', async (t) => {
  const world = await crowded(t);
  await world.before();
  assert.ok(world.judged.length > 0 && world.judged.length < MANY, `the look got to some files: ${String(world.judged.length)}`);
  assert.ok(!world.judged.includes(LAST));
  world.working['src/new.ts'] = calls(1);
  const result = await world.after();
  assert.deepEqual(brokenIn(result.breaks), ['src/new.ts']);
  assert.deepEqual(result.unchecked, []);
});

test('with many uncommitted files a command that changes no code says nothing is unchecked', async (t) => {
  const world = await crowded(t);
  await world.before();
  const none = await world.after();
  assert.deepEqual([none.changes, none.breaks, none.unchecked], [[], [], []]);
  await world.before('c2');
  world.working['notes.md'] = 'new\n';
  const notes = await world.after('c2');
  assert.deepEqual([paths(notes.changes), notes.breaks, notes.unchecked], [['notes.md'], [], []]);
});

test('a file that the look did not get to costs that file its check and no other one', async (t) => {
  const world = await crowded(t);
  const unreached = numbered(MANY - 2);
  await world.before();
  world.working[unreached] = calls(1);
  const missed = await world.after();
  assert.deepEqual([missed.breaks, missed.unchecked], [[], UNFINISHED]);
  await world.before('c2');
  world.working[FIRST] = calls(1);
  const told = await world.after('c2');
  assert.deepEqual([brokenIn(told.breaks), told.unchecked], [[FIRST], []]);
});

for (const [name, move] of [
  ['deletes it and writes a new file', { from: null, to: 'src/new.ts' }],
  ['takes the use out and writes a new file', { from: calls(0), to: 'src/new.ts' }],
  ['takes the use out and writes a file that was reached', { from: calls(0), to: FIRST }],
] as const) {
  test(`a use of a file that the look did not get to is not told as new when the command ${name}`, async (t) => {
    const world = await crowded(t);
    await world.before();
    world.working[LAST] = move.from;
    world.working[move.to] = calls(1);
    const result = await world.after();
    assert.deepEqual(result.breaks, []);
    assert.deepEqual(result.unchecked, UNFINISHED);
  });
}

test('a use moved from a file that was not reached is not told by Stop either', async (t) => {
  const world = await crowded(t);
  await world.before();
  world.working[LAST] = calls(0);
  world.working['src/new.ts'] = calls(1);
  world.state.ms = 2_000;
  await assert.rejects(world.after(), /deadline/);
  await settle();
  world.state.ms = 0;
  // Somebody else writes the file again, so Stop counts only the other one.
  world.working[LAST] = `${calls(0)}// by somebody else\n`;
  assert.deepEqual((await world.atStop()).open, []);
});

test('two commands that overlap take no use of a file that was not reached as their own', async (t) => {
  const world = await crowded(t);
  await world.before('first');
  await world.before('second');
  world.working[LAST] = null;
  world.working['src/new.ts'] = calls(1);
  assert.deepEqual((await world.after('second')).breaks, []);
  assert.deepEqual((await world.after('first')).breaks, []);
});

test('after its time is over a look judges no further file', async (t) => {
  const world = await crowded(t);
  world.state.ms = 2_000;
  await world.before().catch(() => undefined);
  await settle();
  assert.equal(world.judged.length, 1, 'before a command');

  // What was had of the files is kept: a break the command writes is still told.
  world.state.ms = 0;
  world.working['src/new.ts'] = calls(1);
  assert.deepEqual(brokenIn((await world.after()).breaks), ['src/new.ts']);

  await world.before('c2');
  for (const file of ['src/one.ts', 'src/two.ts', 'src/three.ts']) world.working[file] = calls(1);
  world.state.ms = 2_000;
  const judged = world.judged.length;
  await assert.rejects(world.after('c2'), /deadline/);
  await settle();
  assert.equal(world.judged.length, judged + 1, 'after a command');
});

test('a file with the content of a committed one is not judged before a command', async (t) => {
  const clock = new FakeClock();
  const slow = slowRules(clock);
  const world = await faked(t, { 'src/a.ts': calls(1) }, [], slow.rules, clock);
  world.working['src/a.ts'] = null;
  world.working['src/b.ts'] = calls(1);
  await world.before();
  assert.deepEqual(slow.judged, []);
  world.working['src/b.ts'] = null;
  world.working['src/c.ts'] = calls(1);
  assert.deepEqual((await world.after()).breaks, []);
});

test('an uncommitted file that a command renames keeps its old uses', async (t) => {
  const world = await faked(t, { 'src/a.ts': calls(0) });
  world.working['src/new.ts'] = calls(1);
  await world.before();
  delete world.working['src/new.ts'];
  world.working['src/renamed.ts'] = calls(1);
  assert.deepEqual((await world.after()).breaks, []);

  await world.before('c2');
  delete world.working['src/renamed.ts'];
  world.working['src/again.ts'] = calls(2);
  assert.deepEqual(brokenIn((await world.after('c2')).breaks), ['src/again.ts']);
});

test('the files the session changed are judged first', async (t) => {
  const world = await crowded(t);
  const [edited, run] = [numbered(MANY - 3), numbered(MANY - 2)];
  await world.letThrough([{ path: edited, text: `${calls(0)}// edited\n` }]);
  await world.before();
  assert.equal(world.judged[0], edited);
  world.working[run] = `${calls(0)}// by the command\n`;
  await world.after();
  world.judged.length = 0;
  await world.before('c2');
  assert.deepEqual(new Set(world.judged.slice(0, 2)), new Set([edited, run]));
});

test('of the other files the one that was changed last is judged first', async (t) => {
  const repo = await createTempGitRepo({ runner: setupRunner, files: { 'src/a.ts': calls(0) } });
  t.after(() => repo.cleanup());
  const worktree = fs.realpathSync.native(repo.dir);
  for (const [file, seconds] of [['src/old.ts', 1_000], ['src/new.ts', 3_000], ['src/middle.ts', 2_000]] as const) {
    fs.writeFileSync(path.join(worktree, file), `// ${file}\n`);
    fs.utimesSync(path.join(worktree, file), seconds, seconds);
  }
  const slow = slowRules(new FakeClock());
  slow.state.ms = 0;
  const tree = createSourceTree({ runner: setupRunner, repoDir: repo.dir, envOverlay: repo.envOverlay });
  const world = await checking(t, { tree, worktree }, new FakeClock(), slow.rules);
  await world.before();
  assert.deepEqual(slow.judged, ['src/new.ts', 'src/middle.ts', 'src/old.ts']);
});

/** A real repository with a use in the uncommitted `src/u.ts`, and what a command does to it. */
async function onDisk(t: TestContext, files: Record<string, string> = {}, clock = new FakeClock(), rules: Rules = findingsOf) {
  const repo = await createTempGitRepo({ runner: setupRunner, files: { 'src/a.ts': calls(0), ...files } });
  t.after(() => repo.cleanup());
  const worktree = fs.realpathSync.native(repo.dir);
  const tree = createSourceTree({ runner: setupRunner, repoDir: repo.dir, envOverlay: repo.envOverlay });
  const write = (file: string, text: string): void => fs.writeFileSync(path.join(worktree, file), text);
  const git = (...args: string[]) => repo.git(args);
  return {
    ...(await checking(t, { tree, worktree }, clock, rules)),
    worktree,
    write,
    git,
    remove: (file: string) => fs.rmSync(path.join(worktree, file)),
    move: (from: string, to: string) => fs.renameSync(path.join(worktree, from), path.join(worktree, to)),
    commit: (...of: string[]) => git('commit', '--quiet', '--no-verify', '-m', 'kept', '--', ...of),
  };
}

const HELD = `${calls(1)}// held\n`;

for (const [name, tracked, committedPaths] of [
  ['git never had', false, ['src/v.ts']],
  ['was tracked, and the commit takes it away', true, ['src/u.ts', 'src/v.ts']],
  ['was tracked, and HEAD keeps the old text of', true, ['src/v.ts']],
] as const) {
  test(`a use written beside a committed rename of an uncommitted file that ${name} is told`, async (t) => {
    const world = await onDisk(t, tracked ? { 'src/u.ts': calls(0) } : {});
    world.write('src/u.ts', HELD);
    await world.before();
    world.move('src/u.ts', 'src/v.ts');
    await world.git('add', 'src/v.ts');
    await world.commit(...committedPaths);
    world.write('src/w.ts', calls(1));
    const result = await world.after();
    assert.deepEqual([brokenIn(result.breaks), result.unchecked], [['src/w.ts'], []]);
  });
}

test('a committed rename of an uncommitted file alone tells nothing', async (t) => {
  const world = await onDisk(t);
  world.write('src/u.ts', HELD);
  await world.before();
  world.move('src/u.ts', 'src/v.ts');
  await world.git('add', 'src/v.ts');
  await world.commit('src/v.ts');
  const result = await world.after();
  assert.deepEqual([result.breaks, result.unchecked], [[], []]);
});

test('a use moved out of a removed uncommitted file is not new, though a file of the same content is committed', async (t) => {
  const world = await onDisk(t);
  world.write('src/u.ts', HELD);
  world.write('src/t.ts', HELD);
  await world.before();
  await world.git('add', 'src/t.ts');
  await world.commit('src/t.ts');
  world.remove('src/u.ts');
  world.write('src/w.ts', calls(1));
  assert.deepEqual((await world.after()).breaks, []);
});

test('a use written beside a committed rename of a file that was not reached is told', async (t) => {
  const clock = new FakeClock();
  const slow = slowRules(clock);
  const world = await onDisk(t, {}, clock, slow.rules);
  world.write('src/u.ts', HELD);
  world.write('src/last.ts', '// written last, so judged first\n');
  fs.utimesSync(path.join(world.worktree, 'src/u.ts'), 1_000, 1_000);
  slow.state.ms = DIFF_CHECK_DEADLINE_MS * 0.9;
  await world.before();
  assert.deepEqual(slow.judged, ['src/last.ts']);
  slow.state.ms = 0;
  world.move('src/u.ts', 'src/v.ts');
  await world.git('add', 'src/v.ts');
  await world.commit('src/v.ts');
  world.write('src/w.ts', calls(1));
  const result = await world.after();
  assert.deepEqual([brokenIn(result.breaks), result.unchecked], [['src/w.ts'], []]);
});

/** The processes that are still there one second after `pids` were to be ended. */
async function left(pids: readonly number[]): Promise<readonly number[]> {
  const alive = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const until = Date.now() + 1_000;
  while (pids.some(alive) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 10));
  return pids.filter(alive);
}

/**
 * A repository read through a `git` that stands in front of the real one. While a subcommand is stalled, its runs write
 * down their process ids and never end of their own.
 */
async function stalledGit(t: TestContext, files: Record<string, string>) {
  const repo = await createTempGitRepo({ runner: setupRunner, files });
  const bin = makeTempDir();
  const found = resolveExecutable('git', { platform: process.platform, env: process.env });
  assert.ok(found.ok);
  const written = path.join(bin.path, 'pids');
  const stalled = path.join(bin.path, 'stalled');
  const script = [
    '#!/bin/sh',
    `if [ -f '${stalled}' ]; then`,
    `  read sub < '${stalled}'`,
    `  for arg in "$@"; do if [ "$arg" = "$sub" ]; then echo $$ >> '${written}'; exec sleep 30; fi; done`,
    'fi',
    `exec '${found.path}' "$@"`,
  ];
  fs.writeFileSync(path.join(bin.path, 'git'), `${script.join('\n')}\n`, { mode: 0o755 });
  const pids = (): number[] => (fs.existsSync(written) ? fs.readFileSync(written, 'utf8').split('\n').filter(Boolean).map(Number) : []);
  t.after(() => {
    for (const pid of pids()) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // Gone, as it is meant to be.
      }
    }
    bin.cleanup();
    repo.cleanup();
  });
  const runner = createRealRunner({ env: { ...process.env, PATH: `${bin.path}${path.delimiter}${process.env['PATH'] ?? ''}` } });
  const tree = createSourceTree({ runner, repoDir: repo.dir, envOverlay: repo.envOverlay });
  const clock = new FakeClock();
  const at: DiffRepo = { tree, worktree: fs.realpathSync.native(repo.dir) };
  const world = await checking(t, at, clock);
  return {
    ...world,
    at,
    repo,
    pids,
    stall(sub: string | null): void {
      if (sub === null) fs.rmSync(stalled, { force: true });
      else fs.writeFileSync(stalled, `${sub}\n`);
      fs.rmSync(written, { force: true });
    },
    /** Lets `looks` pass their deadline once `starts` stalled runs of git are under way, and gives their process ids. */
    async late(looks: () => readonly Promise<unknown>[], starts = 1): Promise<readonly number[]> {
      let ended = false;
      const failing = looks().map((look) =>
        assert.rejects(
          look.finally(() => {
            ended = true;
          }),
          /deadline/,
        ),
      );
      while (!ended && pids().length < starts) await new Promise((resolve) => setTimeout(resolve, 10));
      await clock.advance(DIFF_CHECK_DEADLINE_MS);
      await Promise.all(failing);
      return pids();
    },
  };
}

/** The stand-in for git is a shell script. */
const NEEDS_SHELL = { skip: process.platform === 'win32' && 'the stand-in for git is a shell script' };

for (const sub of ['hash-object', 'ls-files', 'worktree', 'ls-tree']) {
  test(`a look that passes its time leaves no git process of ${sub}: before a command, after it and at Stop`, NEEDS_SHELL, async (t) => {
    const world = await stalledGit(t, { 'src/a.ts': calls(0) });
    const change = (times: number): void => world.repo.write('src/a.ts', calls(times));

    world.stall(sub);
    const before = await world.late(() => [world.before('late')]);
    assert.ok(before.length > 0, 'the look got as far as the stalled git');
    assert.deepEqual(await left(before), [], 'before a command');

    world.stall(null);
    await world.before();
    change(1);
    await changedEarlier(path.join(world.at.worktree, 'src/a.ts'));
    world.stall(sub);
    const after = await world.late(() => [world.after()]);
    assert.ok(after.length > 0);
    assert.deepEqual(await left(after), [], 'after a command');

    const stop = await world.late(() => [world.atStop()]);
    assert.ok(stop.length > 0);
    assert.deepEqual(await left(stop), [], 'at Stop');

    // With git answering again, the look that was not finished is.
    world.stall(null);
    assert.deepEqual(brokenIn((await world.atStop()).open), ['src/a.ts']);
  });
}

test('twenty looks at once in one repository leave no git process', NEEDS_SHELL, async (t) => {
  const world = await stalledGit(t, { 'src/a.ts': calls(0) });
  world.stall('hash-object');
  // Each of its own session: commands of one session that begin at once share one look.
  const looks = Array.from({ length: 20 }, (_, at) => () => world.check.before(world.at, { session_id: `s${String(at)}` }, 'c1').then(({ rest }) => rest));
  const pids = await world.late(() => looks.map((look) => look()), 20);
  assert.equal(pids.length, 20);
  assert.deepEqual(await left(pids), []);
});

test('in a large repository the looks are complete within a few commands, and a break a command writes is told', async (t) => {
  const FILES = 1_200;
  const filler = Object.fromEntries(Array.from({ length: FILES }, (_, i) => [`src/more/f${String(i).padStart(4, '0')}.ts`, `export const n = ${String(i)};\n`]));
  const repo = await createTempGitRepo({ runner: setupRunner, files: { 'src/a.ts': calls(0), ...filler } });
  t.after(() => repo.cleanup());
  const clock = new FakeClock();
  const real = createRealRunner();
  let asked = 0;
  // Every file git hashes takes 2 ms of the look's time, so one pass over the tree is longer than a look may take.
  const runner: CommandRunner = {
    async run(spec, ctx) {
      if (spec.args.includes('hash-object')) {
        const files = String(spec.stdin).split('\n').length - 1;
        asked += files;
        await clock.advance(2 * files);
      }
      return real.run(spec, ctx);
    },
    stream: (spec, ctx) => real.stream(spec, ctx),
  };
  const tree = createSourceTree({ runner, repoDir: repo.dir, envOverlay: repo.envOverlay });
  const hashes = createKeptHashes({ now: () => Date.now() + 60_000 });
  const world = await checking(t, { tree, worktree: repo.dir }, clock, findingsOf, hashes);

  await assert.rejects(world.before('c1'), /deadline/);
  await world.before('c2');
  repo.write('src/a.ts', calls(1));
  assert.deepEqual(brokenIn((await world.after('c2')).breaks), ['src/a.ts']);

  // A command that changes nothing has git hash nothing but the one file that is not committed.
  await world.before('c3');
  asked = 0;
  assert.deepEqual((await world.after('c3')).breaks, []);
  assert.ok(asked <= 1, `${String(asked)} files hashed`);
});

/**
 * git that never gets to the end of hashing a file of `stuck`: it prints the ids of the files before it, and the time the
 * run was given is over. `tried` is every one of them a hash run was asked for.
 */
function stuckGit(clock: FakeClock) {
  const real = createRealRunner();
  const stuck = new Set<string>();
  const tried: string[] = [];
  const runner: CommandRunner = {
    async run(spec, ctx) {
      if (!spec.args.includes('hash-object')) return real.run(spec, ctx);
      const asked = String(spec.stdin).split('\n').filter(Boolean);
      const at = asked.findIndex((file) => stuck.has(file));
      if (at === -1) return real.run(spec, ctx);
      tried.push(...asked.filter((file) => stuck.has(file)));
      const done = at === 0 ? new Uint8Array() : (await real.run({ ...spec, stdin: `${asked.slice(0, at).join('\n')}\n` }, ctx)).stdout;
      // A run that was given all the time a look has, or more, ends with the look.
      await clock.advance(Math.min(spec.timeoutMs ?? DIFF_CHECK_DEADLINE_MS, DIFF_CHECK_DEADLINE_MS));
      return { ok: false, exitCode: null, signal: 'SIGKILL', stdout: done, stderr: new Uint8Array(), truncated: false, timedOut: true, diagnostics: [] };
    },
    stream: (spec, ctx) => real.stream(spec, ctx),
  };
  return { runner, stuck, tried };
}

/** The largest file of the tree, with `times` uses. */
const large = (times: number): string => `${calls(times)}${'// filler\n'.repeat(200)}`;

/** A real repository whose git can be made to stick at a file, looked at with kept hashes. */
async function sticking(t: TestContext) {
  const repo = await createTempGitRepo({ runner: setupRunner, files: { 'src/a.ts': calls(0), 'src/b.ts': calls(0), 'src/slow.ts': large(1) } });
  t.after(() => repo.cleanup());
  const clock = new FakeClock();
  const git = stuckGit(clock);
  const worktree = fs.realpathSync.native(repo.dir);
  const tree = createSourceTree({ runner: git.runner, repoDir: repo.dir, envOverlay: repo.envOverlay });
  // Every file written here is old to the memory, and to what the check reads of a file's stamp.
  const hashes = createKeptHashes({ now: () => Date.now() + 60_000 });
  return {
    ...(await checking(t, { tree, worktree }, clock, findingsOf, hashes)),
    stuck: git.stuck,
    tried: git.tried,
    write: (file: string, text: string): void => fs.writeFileSync(path.join(worktree, file), text),
  };
}

test('one slow file leaves only itself unchecked', async (t) => {
  const world = await sticking(t);
  world.stuck.add('src/slow.ts');
  await assert.doesNotReject(world.before());
  world.write('src/a.ts', calls(1));
  const result = await world.after();
  assert.deepEqual([brokenIn(result.breaks), result.unchecked, paths(result.changes)], [['src/a.ts'], [], ['src/a.ts']]);

  world.tried.length = 0;
  await world.before('c2');
  assert.ok(world.tried.includes('src/slow.ts'), 'the next look tries it again');

  // A file the command writes that can not be hashed is unchecked, and holds up nothing else.
  world.stuck.add('src/new.ts');
  world.write('src/new.ts', large(1));
  world.write('src/b.ts', calls(1));
  const next = await world.after('c2');
  assert.deepEqual([brokenIn(next.breaks), next.unchecked, next.elsewhere], [['src/b.ts'], UNFINISHED, []]);
});

test('a slow file that the command changed is unchecked, and no use of another file is told as new', async (t) => {
  const world = await sticking(t);
  world.stuck.add('src/slow.ts');
  await assert.doesNotReject(world.before());
  world.write('src/slow.ts', large(0));
  world.write('src/a.ts', calls(1));
  const result = await world.after();
  assert.deepEqual([result.breaks, result.unchecked], [[], UNFINISHED]);
});

test('a use is not new in a file that could not be hashed before the command', async (t) => {
  const world = await sticking(t);
  world.stuck.add('src/slow.ts');
  await assert.doesNotReject(world.before());
  world.stuck.clear();
  const unchanged = await world.after();
  assert.deepEqual([unchanged.breaks, unchanged.unchecked, unchanged.changes], [[], [], []]);

  world.stuck.add('src/slow.ts');
  world.write('src/slow.ts', large(2));
  await world.before('c2');
  world.write('src/slow.ts', large(3));
  world.stuck.clear();
  const changed = await world.after('c2');
  assert.deepEqual([changed.breaks, changed.unchecked, changed.changes], [[], UNFINISHED, []]);
});

test('a file hashed before the command and not after it is unchecked, and may have given a use away', async (t) => {
  const world = await sticking(t);
  await world.before();
  world.stuck.add('src/slow.ts');
  world.write('src/slow.ts', large(0));
  world.write('src/a.ts', calls(1));
  let result: DiffResult | undefined;
  await assert.doesNotReject(async () => {
    result = await world.after();
  });
  assert.deepEqual([result?.breaks, result?.unchecked], [[], UNFINISHED]);
});

test('9,000 uncommitted files keep their answers', async (t) => {
  const FILES = 9_000;
  const answers = createKeptAnswers<FileFindings>();
  let judged = 0;
  const rules: Rules = async (repo, file, content) => {
    if (file === null || content === null) return findingsOf(repo, file, content);
    const key = JSON.stringify([file, content]);
    let held = answers.get(key);
    if (held === undefined) {
      judged += 1;
      held = await findingsOf(repo, file, content);
      answers.set(key, held, { worktree: repo.worktree, file });
    }
    return held;
  };
  const names = Array.from({ length: FILES }, (_, at) => `src/f${String(at).padStart(4, '0')}.ts`);
  const working: Record<string, string> = Object.fromEntries(names.map((name) => [name, `${calls(0)}// changed\n`]));
  const tree = createFakeSourceTree({ committed: Object.fromEntries(names.map((name) => [name, calls(0)])), working, ignored: [] });
  const watched: SourceTree = { ...tree, during: () => watched };
  const world = await checking(t, { tree: watched, worktree: '/fake' }, new FakeClock(), rules, undefined, (repo, files, changed) =>
    answers.expect(repo.worktree, files, changed),
  );
  await world.before();
  assert.equal(judged, FILES);
  await world.before('c2');
  assert.equal(judged - FILES, 0, 'none is pushed out by a file of the same look');
});

/** What a command waits for the look before it at most, and what a listing takes in the cases below, on their clock. */
const WAIT_MS = 300;
const LISTING_MS = 900;

/**
 * A real repository looked at on the test's clock. Its next listing takes `hold.listing` of it, and the next text judged
 * takes `hold.judging`; neither is set unless a case sets it. `files` are written and not committed.
 */
async function held(t: TestContext, committed: Record<string, string>, files: Record<string, string> = {}) {
  const repo = await createTempGitRepo({ runner: setupRunner, files: committed });
  t.after(() => repo.cleanup());
  const worktree = fs.realpathSync.native(repo.dir);
  const clock = new FakeClock();
  const hold: { listing?: number | undefined; judging?: number | undefined } = {};
  let listings = 0;
  let waiting = (): void => undefined;
  const wait = (ms: number): Promise<void> => {
    const slept = clock.sleep(ms);
    waiting();
    return slept;
  };
  /** Settles once a look waits for what `hold` says. */
  let reached = Promise.resolve();
  const arm = (): void => {
    reached = new Promise((resolve) => {
      waiting = resolve;
    });
  };
  const wrap = (inner: SourceTree): SourceTree => ({
    ...inner,
    during: (run) => wrap(inner.during(run)),
    snapshot: async (at) => {
      listings += 1;
      const ms = hold.listing;
      hold.listing = undefined;
      if (ms !== undefined) await wait(ms);
      return inner.snapshot(at);
    },
  });
  const rules: Rules = async (at, file, content) => {
    const ms = file !== null && content !== null ? hold.judging : undefined;
    if (ms !== undefined) {
      hold.judging = undefined;
      await wait(ms);
    }
    return findingsOf(at, file, content);
  };
  const write = (file: string, text: string): void => fs.writeFileSync(path.join(worktree, file), text);
  // Written one after the other, so a look judges the last one first: it goes by the time each was written.
  for (const [at, [file, text]] of Object.entries(files).entries()) {
    write(file, text);
    fs.utimesSync(path.join(worktree, file), 1_000 + at, 1_000 + at);
  }
  const tree = wrap(createSourceTree({ runner: setupRunner, repoDir: repo.dir, envOverlay: repo.envOverlay }));
  const world = await checking(t, { tree, worktree }, clock, rules);
  // What was written above is older than any command, also by the file system's coarse time.
  await new Promise((resolve) => setTimeout(resolve, 100));
  return {
    ...world,
    worktree,
    clock,
    hold,
    listings: () => listings,
    arm,
    reached: () => reached,
    write,
    remove: (file: string) => fs.rmSync(path.join(worktree, file)),
    /** A command that is let go after `WAIT_MS`, while its look waits for what `hold` says. */
    async start(id = 'c1') {
      let let_go = false;
      arm();
      const starting = world.begin(id).then((started) => {
        let_go = true;
        return started;
      });
      await reached;
      await clock.advance(WAIT_MS);
      await until(() => let_go, 'the command starts while the look goes on');
      return starting;
    },
    record: (id = 'c1') => world.ledger.snapshots(worktree, 's1', '/ran', id).find((each) => each.commandId === id)?.snapshot ?? {},
  };
}

/** Ends the held part of a look, and gives what `look` then comes to. */
async function onceHeld<T>(world: { readonly clock: FakeClock }, look: Promise<T>): Promise<T> {
  let ended = false;
  const ending = look.finally(() => {
    ended = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(ended, false, 'it waits for the look before the command');
  await world.clock.advance(LISTING_MS - WAIT_MS);
  return ending;
}

const TWO = { 'src/a.ts': calls(0), 'src/b.ts': calls(1) };

test('a command starts after 300 ms while the look goes on', async (t) => {
  const world = await held(t, TWO);
  world.hold.listing = LISTING_MS;
  const started = await world.start();
  assert.deepEqual(Object.keys(world.record()), ['/unread'], 'a note says that a look is under way');
  let done = false;
  const rest = started.rest.then(() => {
    done = true;
  });
  await world.clock.advance(LISTING_MS - WAIT_MS - 1);
  assert.equal(done, false);
  await world.clock.advance(1);
  await rest;
  assert.deepEqual(Object.keys(world.record()).filter((key) => !key.startsWith('/')).sort(), ['src/a.ts', 'src/b.ts']);
  assert.equal(Object.hasOwn(world.record(), '/unread'), false);
});

test('a command that ends before the look before it waits for it, and a file not reached by then is unchecked', async (t) => {
  const world = await held(t, TWO);
  world.hold.listing = LISTING_MS;
  await world.start();
  world.write('src/a.ts', calls(1));
  const result = await onceHeld(world, world.after());
  assert.deepEqual([result.breaks, result.unchecked, result.changes, result.elsewhere], [[], UNFINISHED, [], []]);
  const stop = await world.atStop();
  assert.deepEqual([stop.open, stop.elsewhere], [[], []]);
});

test('a file that a command removed before the look listed it is unchecked, not unchanged', async (t) => {
  const world = await held(t, TWO);
  world.hold.listing = LISTING_MS;
  await world.start();
  world.remove('src/b.ts');
  const result = await onceHeld(world, world.after());
  assert.deepEqual([result.breaks, result.unchecked, result.elsewhere], [[], UNFINISHED, []]);
});

test('a file the look read before the command started keeps the hash it had then', async (t) => {
  const world = await held(t, TWO, { 'src/u.ts': `${calls(1)}// not committed\n` });
  world.hold.judging = LISTING_MS;
  await world.start();
  world.write('src/a.ts', calls(1));
  const result = await onceHeld(world, world.after());
  assert.deepEqual([brokenIn(result.breaks), result.unchecked, paths(result.changes)], [['src/a.ts'], [], ['src/a.ts']]);
});

test('a file that the command changed before the look judged it is unchecked, not unchanged', async (t) => {
  const world = await held(t, TWO, { 'src/later.ts': `${calls(1)}// later\n`, 'src/first.ts': `${calls(1)}// first\n` });
  world.hold.judging = LISTING_MS;
  await world.start();
  world.write('src/later.ts', calls(2));
  const result = await onceHeld(world, world.after());
  assert.deepEqual([result.breaks, result.unchecked], [[], UNFINISHED]);
});

test('two commands at once share one look when no file changed between their starts', async (t) => {
  const world = await held(t, TWO);
  world.hold.listing = LISTING_MS;
  world.arm();
  const both = [world.begin('c1'), world.begin('c2')];
  await world.reached();
  await world.clock.advance(WAIT_MS);
  let let_go = false;
  const all = Promise.all(both).then((each) => {
    let_go = true;
    return each;
  });
  await until(() => let_go, 'both commands start while the look goes on');
  const started = await all;
  await world.clock.advance(LISTING_MS - WAIT_MS);
  await Promise.all(started.map((each) => each.rest));
  assert.equal(world.listings(), 1);
  assert.deepEqual(world.record('c2'), world.record('c1'));
  assert.ok(Object.hasOwn(world.record('c1'), 'src/a.ts'));
});

test('a command that begins after an edit of the session or after another command started looks for itself', async (t) => {
  const world = await held(t, TWO);
  world.hold.listing = LISTING_MS;
  world.arm();
  const first = world.begin('c1');
  await world.reached();
  await world.letThrough([{ path: 'src/a.ts', text: calls(1) }]);
  world.write('src/a.ts', calls(1));
  await (await world.begin('c2')).rest;
  assert.equal(world.listings(), 2, 'a file changed between their starts');
  await world.clock.advance(WAIT_MS);
  await first;

  world.hold.listing = LISTING_MS;
  await world.start('c3');
  await (await world.begin('c4')).rest;
  assert.equal(world.listings(), 4, 'the third command may have changed a file');
});

test('at Stop a look before a command that never ended counts as one that did not finish', async (t) => {
  const world = await held(t, TWO);
  world.hold.listing = 1_000_000;
  const started = await world.start();
  await world.clock.advance(DIFF_CHECK_DEADLINE_MS - WAIT_MS);
  await assert.rejects(started.rest, /deadline/);
  world.write('src/a.ts', calls(1));
  world.hold.listing = 1_000_000;
  world.arm();
  const after = assert.rejects(world.after(), /deadline/);
  await world.reached();
  await world.clock.advance(DIFF_CHECK_DEADLINE_MS);
  await after;
  const stop = await world.atStop();
  assert.deepEqual([stop.open, stop.unchecked, stop.elsewhere], [[], UNFINISHED, []]);
});

test("with real git, a late look's command is held to its own files and not to what somebody wrote later", async (t) => {
  const world = await held(t, { ...TWO, 'src/gone.ts': calls(0) });
  await world.before();
  world.write('src/a.ts', calls(1));
  world.remove('src/gone.ts');
  await changedEarlier(path.join(world.worktree, 'src'));
  world.hold.listing = 1_000_000;
  world.arm();
  const late = assert.rejects(world.after(), /deadline/);
  await world.reached();
  await world.clock.advance(DIFF_CHECK_DEADLINE_MS);
  await late;
  // Into a file that is there, so that the folder says nothing new of the deleted one.
  world.write('src/b.ts', calls(2));
  const stop = await world.atStop();
  assert.deepEqual([brokenIn(stop.open), stop.elsewhere, stop.unchecked], [['src/a.ts'], [{ path: 'src/b.ts' }], UNFINISHED]);
});

/** A file as some repositories hold it, with both line endings. */
const MIXED = 'export const a = 1;\r\nexport const b = 2;\n';

test("mixed line endings in a fresh clone are nobody's change", async (t) => {
  const source = await createTempGitRepo({ runner: setupRunner, files: { 'src/mixed.ts': MIXED } });
  t.after(() => source.cleanup());
  const clone = path.join(path.dirname(source.dir), 'clone');
  await source.git(['clone', '--quiet', '-c', 'core.autocrlf=true', source.dir, clone]);
  const file = path.join(clone, 'src/mixed.ts');
  assert.equal(fs.readFileSync(file, 'utf8'), MIXED, 'the checkout left it as it was committed');
  const tree = createSourceTree({ runner: setupRunner, repoDir: clone, envOverlay: source.envOverlay });
  const world = await checking(t, { tree, worktree: fs.realpathSync.native(clone) });
  assert.deepEqual((await world.atStop()).elsewhere, []);
  await world.before();
  const unchanged = await world.after();
  assert.deepEqual([unchanged.changes, unchanged.elsewhere, unchanged.unchecked], [[], [], []]);

  await world.before('c2');
  fs.appendFileSync(file, 'export const c = 3;\r\n');
  const changed = await world.after('c2');
  assert.deepEqual([paths(changed.changes), changed.changes[0]?.before, changed.elsewhere], [['src/mixed.ts'], MIXED, []]);

  // By another program, once no command runs.
  fs.writeFileSync(file, `${MIXED}export const d = 4;\r\n`);
  assert.deepEqual((await world.atStop()).elsewhere, [{ path: 'src/mixed.ts' }]);
});

test('a use that only advises and that a command added is advice, and only once', async (t) => {
  const world = await faked(t, { 'src/a.ts': page(0), 'src/b.ts': calls(0) });
  await world.before();
  world.working['src/a.ts'] = page(1);
  const first = await world.after();
  assert.deepEqual([first.breaks, brokenIn(first.advice), first.advice[0]?.moment], [[], ['src/a.ts'], 'after']);

  await world.before('c2');
  world.working['src/a.ts'] = `${page(1)}// again\n`;
  const same = await world.after('c2');
  assert.deepEqual([same.breaks, same.advice], [[], []]);

  await world.before('c3');
  world.working['src/a.ts'] = page(2);
  world.working['src/b.ts'] = calls(1);
  const both = await world.after('c3');
  assert.deepEqual([brokenIn(both.breaks), brokenIn(both.advice)], [['src/b.ts'], ['src/a.ts']]);
});

test('a use that only advises is not told as new where it may come from a file that was not reached', async (t) => {
  const world = await crowded(t);
  await world.before();
  world.working[LAST] = null;
  world.working['src/new.ts'] = page(1);
  const result = await world.after();
  assert.deepEqual([result.advice, result.unchecked], [[], UNFINISHED]);
});
