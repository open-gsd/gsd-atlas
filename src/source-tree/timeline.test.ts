/**
 * The commits of a file and of a line range (HIST-04), against real git repositories in a temporary folder. The cases the
 * real and the fake tree share are in `contract.ts`; what is here needs real git, or a runner that the test controls.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { allowAll, createRealRunner, createRecordingRunner } from '../command-runner/index.ts';
import type { CommandResult, CommandRunner, CommandSpec, ScriptedResult } from '../command-runner/index.ts';
import { createTempGitRepo } from '../test-kit/index.ts';
import type { TempGitRepo } from '../test-kit/index.ts';
import { TIMELINE_LIMITS, createSourceTree } from './index.ts';
import type { SourceTree, Timeline, TimelineQuestion } from './index.ts';

/** No case may wait without an end. */
const BOUND = { timeout: 60_000 } as const;

const setupRunner = createRealRunner({ decide: allowAll });
const decoder = new TextDecoder();

type After = { after(fn: () => void): void };

const isLog = (spec: { readonly args: readonly string[] }): boolean => spec.args.includes('log');

interface Run {
  readonly spec: CommandSpec;
  readonly result: Promise<CommandResult>;
}

/** The production runner, remembering each run. `held`, when given, is waited for before a history question runs. */
function watching(held?: Promise<void>): CommandRunner & { readonly logs: Run[] } {
  const inner = createRealRunner();
  const logs: Run[] = [];
  return {
    logs,
    run(spec, ctx) {
      if (!isLog(spec)) return inner.run(spec, ctx);
      // A call whose signal is raised while it waits goes on at once: the runner then starts nothing and says `stopped`.
      const stopped = new Promise<void>((resolve) => ctx?.signal?.addEventListener('abort', () => resolve(), { once: true }));
      const result = held === undefined ? inner.run(spec, ctx) : Promise.race([held, stopped]).then(() => inner.run(spec, ctx));
      logs.push({ spec, result });
      return result;
    },
    stream: (spec, ctx) => inner.stream(spec, ctx),
  };
}

const gate = (): { readonly held: Promise<void>; open(): void } => {
  let open = (): void => {};
  const held = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { held, open };
};

async function repository(t: After, files: Readonly<Record<string, string>> = {}): Promise<TempGitRepo> {
  const repo = await createTempGitRepo({ runner: setupRunner, files });
  t.after(() => repo.cleanup());
  return repo;
}

const treeOf = (repo: TempGitRepo, runner: CommandRunner): SourceTree =>
  createSourceTree({ runner, repoDir: repo.dir, envOverlay: repo.envOverlay });

const head = async (repo: TempGitRepo, rev = 'HEAD'): Promise<string> => (await repo.git(['rev-parse', rev])).trim();

async function commit(repo: TempGitRepo, message: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [rel, content] of Object.entries(files)) repo.write(rel, content);
  await repo.git(['add', '-A']);
  await repo.git(['commit', '--quiet', '--no-verify', '--allow-empty-message', '-m', message]);
}

const ask = (tree: SourceTree, worktree: string, question: TimelineQuestion): Promise<Timeline> => tree.timeline(worktree, question);

const subjects = (timeline: { readonly commits: ReadonlyArray<{ readonly subject: string }> }): string[] =>
  timeline.commits.map((found) => found.subject);

/** A file with three commits, the last of which renames it. */
async function renamed(t: After): Promise<TempGitRepo> {
  const repo = await repository(t);
  await commit(repo, 'add the file', { 'old.ts': 'one\ntwo\nthree\n' });
  await commit(repo, 'change the file', { 'old.ts': 'one\nTWO\nthree\n' });
  await repo.git(['mv', 'old.ts', 'new.ts']);
  await repo.git(['commit', '--quiet', '--no-verify', '-m', 'rename the file']);
  return repo;
}

describe('the timeline of a file', () => {
  it('a rename is followed', BOUND, async (t) => {
    const repo = await renamed(t);
    const tree = treeOf(repo, watching());
    const found = await ask(tree, repo.dir, { commit: await head(repo), path: 'new.ts', limit: 10 });
    assert.deepEqual(subjects(found), ['rename the file', 'change the file', 'add the file']);
    assert.deepEqual(
      found.commits.map((one) => one.id),
      [await head(repo), await head(repo, 'HEAD~1'), await head(repo, 'HEAD~2')],
    );
    for (const one of found.commits) assert.match(one.date, /^2026-01-01T00:00:00(Z|\+00:00)$/);
    assert.equal(found.ended, true);
  });

  it('a limit of 2 gives the newest two and says that the history did not end', BOUND, async (t) => {
    const repo = await renamed(t);
    const tree = treeOf(repo, watching());
    const two = await ask(tree, repo.dir, { commit: await head(repo), path: 'new.ts', limit: 2 });
    assert.deepEqual(subjects(two), ['rename the file', 'change the file']);
    assert.equal(two.ended, false);
    const three = await ask(tree, repo.dir, { commit: await head(repo), path: 'new.ts', limit: 3 });
    assert.equal(three.commits.length, 3);
    assert.equal(three.ended, true, 'the first commit of the repository is in the list, and nothing is before it');
  });

  it('a line range follows its lines through edits above it', BOUND, async (t) => {
    const repo = await repository(t);
    await commit(repo, 'add', { 'a.ts': 'one\ntwo\nthree\n' });
    await commit(repo, 'change the middle', { 'a.ts': 'one\nTWO\nthree\n' });
    await commit(repo, 'add lines above', { 'a.ts': 'zero\nzero\none\nTWO\nthree\n' });
    const tree = treeOf(repo, watching());
    const found = await ask(tree, repo.dir, { commit: await head(repo), path: 'a.ts', span: { start: 4, end: 4 }, limit: 10 });
    assert.deepEqual(subjects(found), ['change the middle', 'add']);
    assert.equal(found.ended, true);
  });

  it('a subject with a tab, a quote and non-ASCII letters arrives unchanged, and a commit without a message has none', BOUND, async (t) => {
    const repo = await repository(t);
    const odd = 'a\ttab, a "quote", ü, é and 漢字 %H';
    await commit(repo, odd, { 'a.ts': '1\n' });
    await commit(repo, '', { 'a.ts': '2\n' });
    const tree = treeOf(repo, watching());
    const found = await ask(tree, repo.dir, { commit: await head(repo), path: 'a.ts', limit: 10 });
    assert.deepEqual(subjects(found), ['', odd]);
    const range = await ask(tree, repo.dir, { commit: await head(repo), path: 'a.ts', span: { start: 1, end: 1 }, limit: 10 });
    assert.deepEqual(subjects(range), ['', odd]);
  });

  it('a path is taken by its letters: src/[id].ts has its own commits only', BOUND, async (t) => {
    const repo = await repository(t);
    await commit(repo, 'the bracket file', { 'src/[id].ts': 'bracket\n' });
    await commit(repo, 'the letter file', { 'src/i.ts': 'letter\n' });
    const tree = treeOf(repo, watching());
    const at = await head(repo);
    assert.deepEqual(subjects(await ask(tree, repo.dir, { commit: at, path: 'src/[id].ts', limit: 10 })), ['the bracket file']);
    assert.deepEqual(subjects(await ask(tree, repo.dir, { commit: at, path: 'src/[id].ts', span: { start: 1, end: 1 }, limit: 10 })), ['the bracket file']);
  });

  it('a path that never existed gives an empty list, and a real failure does not', BOUND, async (t) => {
    const repo = await repository(t);
    await commit(repo, 'add', { 'dir/a.ts': 'one\n', 'b.ts': 'b\n' });
    const tree = treeOf(repo, watching());
    const at = await head(repo);
    const empty = { commits: [], ended: true };
    for (const rel of ['none.ts', 'dir/none.ts', 'none/at/all.ts', 'a\nbreak.ts']) {
      assert.deepEqual(await ask(tree, repo.dir, { commit: at, path: rel, limit: 10 }), empty, JSON.stringify(rel));
      assert.deepEqual(await ask(tree, repo.dir, { commit: at, path: rel, span: { start: 1, end: 2 }, limit: 10 }), empty, JSON.stringify(rel));
    }
    // git answers 128 for each of these too; none of them is "there is no such file".
    await assert.rejects(ask(tree, repo.dir, { commit: at, path: 'b.ts', span: { start: 50, end: 60 }, limit: 10 }), { code: 'git_failed' });
    await assert.rejects(ask(tree, repo.dir, { commit: at, path: 'dir', span: { start: 1, end: 1 }, limit: 10 }), { code: 'git_failed' });
  });

  it('a git that fails or takes longer than the wait throws, and nothing is kept', BOUND, async (t) => {
    const repo = await repository(t, { 'a.ts': 'one\n' });
    const at = await head(repo);
    const question = { commit: at, path: 'a.ts', limit: 10 };
    const failures: ReadonlyArray<readonly [string, ScriptedResult]> = [
      ['a time-out', { timedOut: true, exitCode: null }],
      ['an exit code', { exitCode: 1, stderr: 'fatal: something\n' }],
      ['an output over its cap', { truncated: true, exitCode: null }],
      ['a record that is not whole', { stdout: `${at}\x002026-01-01T00:00:00Z\x00half` }],
      ['a text that is no record', { stdout: 'nonsense\x00' }],
    ];
    for (const [label, result] of failures) {
      const stub = createRecordingRunner({ respond: (spec) => (isLog(spec) ? result : undefined) });
      const tree = treeOf(repo, stub);
      await assert.rejects(ask(tree, repo.dir, question), { name: 'SourceTreeError', code: 'git_failed' }, label);
      await assert.rejects(ask(tree, repo.dir, question), { code: 'git_failed' }, label);
      assert.equal(stub.starts.filter(isLog).length, 2, `${label}: the second question starts git again`);
      assert.equal(stub.starts.find(isLog)?.timeoutMs, 2000);
    }
  });

  it('the same question again starts no process, and the same path at another commit does', BOUND, async (t) => {
    const repo = await renamed(t);
    const runner = watching();
    const tree = treeOf(repo, runner);
    const question = { commit: await head(repo), path: 'new.ts', limit: 10 };
    const first = await ask(tree, repo.dir, question);
    assert.deepEqual(await ask(tree, repo.dir, { ...question }), first);
    // A view for a look shares what is kept.
    assert.deepEqual(await ask(tree.during({ signal: new AbortController().signal }), repo.dir, question), first);
    // A file that was moved takes two: its list, and the look at how far back it goes.
    assert.equal(runner.logs.length, 2);
    await ask(tree, repo.dir, { ...question, commit: await head(repo, 'HEAD~1'), path: 'old.ts' });
    assert.equal(runner.logs.length, 3);
    await ask(tree, repo.dir, { ...question, span: { start: 1, end: 1 } });
    await ask(tree, repo.dir, { ...question, limit: 1 });
    assert.equal(runner.logs.length, 6, 'another span or limit is another question');
  });

  it('keeps 500 answers, and the one used longest ago goes first', BOUND, async (t) => {
    const repo = await repository(t, { 'a.ts': 'one\n' });
    const stub = createRecordingRunner();
    const tree = treeOf(repo, stub);
    const at = await head(repo);
    const file = (n: number): Promise<unknown> => ask(tree, repo.dir, { commit: at, path: `f${String(n)}.ts`, limit: 10 });
    for (let n = 0; n < 500; n += 1) await file(n);
    await file(0);
    assert.equal(stub.starts.length, 500);
    await file(500);
    await file(0);
    assert.equal(stub.starts.length, 501, 'f0 was used after f1, so f1 is the one that went');
    await file(1);
    assert.equal(stub.starts.length, 502);
    assert.deepEqual(TIMELINE_LIMITS, { commits: 1000, waitMs: 2000, kept: 500 });
  });

  it('two equal questions at once start git once', BOUND, async (t) => {
    const repo = await renamed(t);
    const runner = watching();
    const tree = treeOf(repo, runner);
    const question = { commit: await head(repo), path: 'new.ts', limit: 10 };
    const [a, b] = await Promise.all([ask(tree, repo.dir, question), ask(tree, repo.dir, question)]);
    assert.equal(runner.logs.length, 2);
    assert.deepEqual(a, b);
    assert.equal(a.commits.length, 3);
  });

  it('a stopped question leaves nothing half kept', BOUND, async (t) => {
    const repo = await renamed(t);
    const runner = watching();
    const tree = treeOf(repo, runner);
    const question = { commit: await head(repo), path: 'new.ts', limit: 10 };
    const look = new AbortController();
    const asked = ask(tree.during({ signal: look.signal }), repo.dir, question);
    look.abort();
    await assert.rejects(asked, { name: 'SourceTreeError', code: 'git_failed' });
    assert.equal((await runner.logs[0]?.result)?.stopped, true, 'its git was ended');
    const whole = await ask(tree, repo.dir, question);
    assert.equal(runner.logs.length, 3, 'the next question starts git again');
    assert.equal(whole.commits.length, 3);
    assert.equal(whole.ended, true);
    // A look that is over is answered with nothing, not even from what is kept.
    await assert.rejects(ask(tree.during({ signal: look.signal }), repo.dir, question), { code: 'git_failed' });
  });

  it('the stop of one caller does not end the git that another caller waits for', BOUND, async (t) => {
    const repo = await renamed(t);
    const { held, open } = gate();
    const runner = watching(held);
    const tree = treeOf(repo, runner);
    const question = { commit: await head(repo), path: 'new.ts', limit: 10 };
    const first = new AbortController();
    const second = new AbortController();
    const a = ask(tree.during({ signal: first.signal }), repo.dir, question);
    const b = ask(tree.during({ signal: second.signal }), repo.dir, question);
    first.abort();
    await assert.rejects(a, { code: 'git_failed' });
    open();
    assert.equal((await b).commits.length, 3);
    assert.equal(runner.logs.length, 2);
    assert.equal((await runner.logs[0]?.result)?.stopped, undefined);
  });

  it('no name of a person is read', BOUND, async (t) => {
    const repo = await renamed(t);
    // The names are there to be found: git prints them when asked.
    assert.match(await repo.git(['log', '-1', '--format=%an %ae %cn %ce']), /Atlas Test atlas@example\.invalid/);
    const runner = watching();
    const tree = treeOf(repo, runner);
    const at = await head(repo);
    const changed = await head(repo, 'HEAD~1');
    await ask(tree, repo.dir, { commit: at, path: 'new.ts', limit: 10 });
    await ask(tree, repo.dir, { commit: at, path: 'new.ts', span: { start: 1, end: 3 }, limit: 10 });
    assert.equal(runner.logs.length, 3);
    for (const { result } of runner.logs) {
      const printed = decoder.decode((await result).stdout);
      assert.ok(printed.includes(changed), 'the output is the one that was searched');
      assert.doesNotMatch(printed, /Atlas Test|atlas@example/);
    }
  });

  it('a replaced object does not change what a commit id shows', BOUND, async (t) => {
    const repo = await repository(t);
    await commit(repo, 'the commit itself', { 'a.ts': 'one\n' });
    const at = await head(repo);
    const other = (await repo.git(['commit-tree', `${at}^{tree}`, '-m', 'a stand-in'])).trim();
    await repo.git(['replace', at, other]);
    assert.match(await repo.git(['log', '-1', '--format=%s', at]), /a stand-in/);
    const found = await ask(treeOf(repo, watching()), repo.dir, { commit: at, path: 'a.ts', limit: 10 });
    assert.deepEqual(subjects(found), ['the commit itself']);
  });

  it('a repository with 64-character ids works', BOUND, async (t) => {
    const repo = await repository(t);
    fs.rmSync(path.join(repo.dir, '.git'), { recursive: true, force: true });
    await repo.git(['init', '--quiet', '--object-format=sha256', '--initial-branch=main', '.']);
    await commit(repo, 'add', { 'a.ts': 'one\n' });
    await commit(repo, 'change', { 'a.ts': 'two\n' });
    const tree = treeOf(repo, watching());
    const at = await head(repo);
    assert.equal(at.length, 64);
    for (const span of [undefined, { start: 1, end: 1 }]) {
      const found = await ask(tree, repo.dir, { commit: at, path: 'a.ts', limit: 10, ...(span === undefined ? {} : { span }) });
      assert.deepEqual(subjects(found), ['change', 'add']);
      assert.equal(found.commits[0]?.id, at);
    }
  });
});

/** A file of twenty lines of its own, long enough for git to find a near-equal one. */
const body = (name: string, changed: readonly number[] = []): string =>
  Array.from({ length: 20 }, (_, n) => `${name} line ${String(n)}${changed.includes(n) ? ', changed' : ''}\n`).join('');

async function move(repo: TempGitRepo, from: string, to: string, message: string, content?: string): Promise<void> {
  await repo.git(['mv', from, to]);
  await commit(repo, message, content === undefined ? {} : { [to]: content });
}

/** `a.ts` with two commits, then `b.ts` added as a nearly equal copy of it, and one change of `b.ts`. */
async function copied(t: After, copy: string = body('a', [1, 2])): Promise<TempGitRepo> {
  const repo = await repository(t);
  await commit(repo, 'A', { 'a.ts': body('a') });
  await commit(repo, 'B', { 'a.ts': body('a', [1]) });
  await commit(repo, 'C', { 'b.ts': copy });
  await commit(repo, 'D', { 'b.ts': body('a', [1, 2, 3]) });
  return repo;
}

const past = async (repo: TempGitRepo, rel: string, more: Partial<TimelineQuestion> = {}): Promise<[string[], boolean]> => {
  const found = await ask(treeOf(repo, watching()), repo.dir, { commit: await head(repo), path: rel, limit: 10, ...more });
  return [subjects(found), found.ended];
};

describe('a file that began as a copy', () => {
  it('has the commits from the one that added it, for a nearly equal copy and for an equal one', BOUND, async (t) => {
    const near = await copied(t);
    assert.match(await near.git(['log', '--follow', '--format=%s', '--', 'b.ts']), /A/, 'git itself follows the copy');
    assert.deepEqual(await past(near, 'b.ts'), [['D', 'C'], true]);
    assert.deepEqual(await past(near, 'a.ts'), [['B', 'A'], true]);
    const equal = await copied(t, body('a', [1]));
    assert.deepEqual(await past(equal, 'b.ts'), [['D', 'C'], true]);
  });

  it('keeps to its limit, and says that it ended where the limit reaches the copy', BOUND, async (t) => {
    const repo = await copied(t);
    assert.deepEqual(await past(repo, 'b.ts', { limit: 1 }), [['D'], false]);
    assert.deepEqual(await past(repo, 'b.ts', { limit: 2 }), [['D', 'C'], true]);
    assert.deepEqual(await past(repo, 'b.ts', { limit: 3 }), [['D', 'C'], true]);
  });

  it('ends at the copy also after moves of the copy, and after a commit removed it', BOUND, async (t) => {
    const repo = await copied(t);
    await move(repo, 'b.ts', 'c.ts', 'E');
    assert.deepEqual(await past(repo, 'c.ts'), [['E', 'D', 'C'], true]);
    await move(repo, 'c.ts', 'd.ts', 'F', body('a', [1, 2, 3, 4]));
    assert.deepEqual(await past(repo, 'd.ts'), [['F', 'E', 'D', 'C'], true]);
    await repo.git(['rm', '--quiet', 'd.ts']);
    await commit(repo, 'G', {});
    assert.deepEqual(await past(repo, 'd.ts'), [['G', 'F', 'E', 'D', 'C'], true]);
  });

  it('is told from a move where the same commit removes a file that is not like it', BOUND, async (t) => {
    const repo = await repository(t);
    await commit(repo, 'A', { 'a.ts': body('a'), 'gone.ts': body('gone') });
    await commit(repo, 'B', { 'a.ts': body('a', [1]), 'gone.ts': body('gone', [1]) });
    await repo.git(['rm', '--quiet', 'gone.ts']);
    await commit(repo, 'C', { 'b.ts': body('a', [1, 2]) });
    assert.deepEqual(await past(repo, 'b.ts'), [['C'], true]);
  });

  it('ends at its commit where that removes a similar file and git takes the history of one that stays', BOUND, async (t) => {
    const repo = await repository(t);
    await commit(repo, 'A', { 'a.ts': body('a') });
    await commit(repo, 'X', { 'x.ts': body('a', [10, 11, 12, 13]) });
    await commit(repo, 'B', { 'a.ts': body('a', [1]) });
    await repo.git(['rm', '--quiet', 'x.ts']);
    await commit(repo, 'C', { 'b.ts': body('a', [1]) });
    assert.deepEqual(await past(repo, 'b.ts'), [['C'], true]);
  });

  it('a line range does not follow the copy', BOUND, async (t) => {
    const repo = await copied(t);
    assert.deepEqual(await past(repo, 'b.ts', { span: { start: 1, end: 20 } }), [['D', 'C'], true]);
  });

  it('a copy of a binary file ends too, and a move of one is followed', BOUND, async (t) => {
    const binary = (n: number): string => `\0\u0001${body('bin', [n])}`;
    const repo = await repository(t);
    await commit(repo, 'A', { 'a.bin': binary(1) });
    await commit(repo, 'B', { 'b.bin': binary(1) });
    assert.deepEqual(await past(repo, 'b.bin'), [['B'], true]);
    await move(repo, 'a.bin', 'c.bin', 'C', binary(2));
    assert.deepEqual(await past(repo, 'c.bin'), [['C', 'A'], true]);
  });

  it('ends at the copy on a branch that was merged', BOUND, async (t) => {
    const repo = await copied(t);
    await repo.git(['checkout', '--quiet', '-b', 'topic']);
    await commit(repo, 'topic', { 'b.ts': body('a', [1, 2, 3, 15]) });
    await repo.git(['checkout', '--quiet', 'main']);
    await commit(repo, 'main', { 'b.ts': body('a', [1, 2, 3, 5]) });
    await repo.git(['merge', '--quiet', '--no-ff', '-m', 'merge', 'topic']);
    const [found, ended] = await past(repo, 'b.ts');
    assert.deepEqual([[...found].sort(), ended], [['C', 'D', 'main', 'topic'], true]);
  });

  it('ends at the copy in a shallow clone that holds it, and at the edge in one that does not', BOUND, async (t) => {
    const repo = await copied(t);
    for (const [depth, expected] of [['3', ['D', 'C']], ['1', ['D']]] as const) {
      const clone = path.join(path.dirname(repo.dir), `shallow-${depth}`);
      await repo.git(['clone', '--quiet', '--depth', depth, `file://${repo.dir}`, clone]);
      const tree = createSourceTree({ runner: watching(), repoDir: clone, envOverlay: repo.envOverlay });
      const found = await ask(tree, clone, { commit: await head(repo), path: 'b.ts', limit: 10 });
      assert.deepEqual(subjects(found), expected);
    }
  });
});

describe('a file that was moved', () => {
  it('is followed through several moves, with changed content too', BOUND, async (t) => {
    const repo = await repository(t);
    await commit(repo, 'A', { 'a.ts': body('a') });
    await move(repo, 'a.ts', 'b.ts', 'B', body('a', [1, 2]));
    await commit(repo, 'C', { 'b.ts': body('a', [1, 2, 3]) });
    await move(repo, 'b.ts', 'c.ts', 'D');
    assert.deepEqual(await past(repo, 'c.ts'), [['D', 'C', 'B', 'A'], true]);
  });

  it('is followed where the same commit also leaves a second nearly equal file, for each of the two', BOUND, async (t) => {
    const repo = await repository(t);
    await commit(repo, 'A', { 'a.ts': body('a') });
    await commit(repo, 'B', { 'a.ts': body('a', [1]) });
    await repo.git(['rm', '--quiet', 'a.ts']);
    await commit(repo, 'C', { 'b.ts': body('a', [1, 2]), 'c.ts': body('a', [1, 3]) });
    assert.deepEqual(await past(repo, 'b.ts'), [['C', 'B', 'A'], true]);
    assert.deepEqual(await past(repo, 'c.ts'), [['C', 'B', 'A'], true]);
  });

  it('keeps its past where every line it has was added after its first ones', BOUND, async (t) => {
    const repo = await repository(t);
    await commit(repo, 'A', { 'a.ts': body('stub') });
    await commit(repo, 'B', { 'a.ts': `${body('stub')}${body('own')}${body('more')}` });
    await commit(repo, 'C', { 'a.ts': `${body('own')}${body('more')}` });
    await move(repo, 'a.ts', 'b.ts', 'D');
    assert.deepEqual(await past(repo, 'b.ts'), [['D', 'C', 'B', 'A'], true]);
  });
});

describe('what a second look costs', () => {
  const argsOf = (runner: { readonly logs: readonly Run[] }): string[] => runner.logs.map((run) => (run.spec.args.includes('--follow') ? 'follow' : 'range'));

  it('one log for a file that no commit of the list lacks, and two where one does', BOUND, async (t) => {
    const repo = await copied(t);
    for (const [rel, expected] of [['a.ts', ['follow']], ['b.ts', ['follow', 'range']]] as const) {
      const runner = watching();
      const tree = treeOf(repo, runner);
      const question = { commit: await head(repo), path: rel, limit: 10 };
      const first = await ask(tree, repo.dir, question);
      assert.deepEqual(await ask(tree, repo.dir, question), first);
      assert.deepEqual(argsOf(runner), expected);
    }
  });

});

/** The runs that the second look makes after the list. */
type Step = 'the check of the commits' | 'the read' | 'the log of the range' | 'the walk';

/**
 * The production runner, with `step` run by `instead` while `broken()` says so. The check of the commits is the first
 * `--batch-check`, the one that names them with the path; the read is the one after it.
 */
function breaking(step: Step, broken: () => boolean, instead: (run: () => Promise<CommandResult>) => Promise<CommandResult>): CommandRunner {
  const inner = createRealRunner();
  const late = createRecordingRunner({ respond: () => ({ timedOut: true, exitCode: null }) });
  const stepOf = (spec: CommandSpec): Step | undefined => {
    if (spec.args.includes('--no-patch')) return 'the log of the range';
    if (spec.args.includes('--raw')) return 'the walk';
    if (!spec.args.includes('--batch-check')) return undefined;
    return String(spec.stdin).includes('^{commit}') ? 'the read' : 'the check of the commits';
  };
  return {
    run: (spec, ctx) => (broken() && stepOf(spec) === step ? instead(() => inner.run(spec, ctx)) : inner.run(spec, ctx)),
    stream: (spec, ctx) => (broken() && stepOf(spec) === step ? late.stream(spec, ctx) : inner.stream(spec, ctx)),
  };
}

const lateRun = (): Promise<CommandResult> => createRecordingRunner({ respond: () => ({ timedOut: true, exitCode: null }) }).run({ executable: 'git', args: [], cwd: '.' });

/** `copied` and then a move of the copy, so that the second look needs every one of its runs. */
async function copiedAndMoved(t: After): Promise<TempGitRepo> {
  const repo = await copied(t);
  await move(repo, 'b.ts', 'c.ts', 'E');
  return repo;
}

describe('a second look that does not finish', () => {
  for (const [step, certain] of [
    // Where the path begins is not known without the check: only the newest commit is certainly of this file.
    ['the check of the commits', ['E']],
    ['the read', ['E']],
    ['the log of the range', ['E']],
    ['the walk', ['E']],
  ] as const) {
    it(`gives what is certain where ${step} fails, says that it is cut, and asks again the next time`, BOUND, async (t) => {
      const repo = await copiedAndMoved(t);
      let broken = true;
      const tree = treeOf(repo, breaking(step, () => broken, lateRun));
      const question = { commit: await head(repo), path: 'c.ts', limit: 10 };
      const cut = await ask(tree, repo.dir, question);
      assert.deepEqual([subjects(cut), cut.ended], [[...certain], false]);
      broken = false;
      const whole = await ask(tree, repo.dir, question);
      assert.deepEqual([subjects(whole), whole.ended], [['E', 'D', 'C'], true]);
    });
  }

  it('gives the list up to the commit where the path begins, not less', BOUND, async (t) => {
    const repo = await copied(t);
    const question = { commit: await head(repo), path: 'b.ts', limit: 10 };
    for (const step of ['the read', 'the log of the range'] as const) {
      const found = await ask(treeOf(repo, breaking(step, () => true, lateRun)), repo.dir, question);
      assert.deepEqual([subjects(found), found.ended], [['D', 'C'], false], step);
    }
    const one = await ask(treeOf(repo, breaking('the read', () => true, lateRun)), repo.dir, { ...question, limit: 1 });
    assert.deepEqual([subjects(one), one.ended], [['D'], false]);
  });

  for (const step of ['the check of the commits', 'the read', 'the log of the range', 'the walk'] as const) {
    it(`a look that is over during ${step} is still over, and nothing is kept`, BOUND, async (t) => {
      const repo = await copiedAndMoved(t);
      const look = new AbortController();
      let broken = true;
      const inner = breaking(step, () => broken, (run) => {
        look.abort();
        return run();
      });
      // The walk is a stream: the look ends as it starts.
      const runner: CommandRunner = {
        run: inner.run,
        stream: (spec, ctx) => {
          if (broken && step === 'the walk') look.abort();
          return createRealRunner().stream(spec, ctx);
        },
      };
      const tree = treeOf(repo, runner);
      const question = { commit: await head(repo), path: 'c.ts', limit: 10 };
      await assert.rejects(ask(tree.during({ signal: look.signal }), repo.dir, question), { code: 'git_failed', message: /the look at the working tree is over/ });
      broken = false;
      const whole = await ask(tree, repo.dir, question);
      assert.deepEqual([subjects(whole), whole.ended], [['E', 'D', 'C'], true]);
    });
  }
});

describe('where the second look can not be made', () => {
  it('a file over the read cap is given up to where its path begins, as a list that did not end', BOUND, async (t) => {
    const big = Array.from({ length: 60_000 }, (_, n) => `line ${String(n)} of a file that is larger than Atlas reads\n`).join('');
    assert.ok(big.length > 2 * 1024 * 1024);
    const repo = await repository(t);
    await commit(repo, 'A', { 'a.ts': big });
    await commit(repo, 'C', { 'b.ts': `${big}one more\n` });
    await commit(repo, 'D', { 'b.ts': `${big}two more\n` });
    assert.deepEqual(await past(repo, 'b.ts'), [['D', 'C'], false]);
    assert.deepEqual(await past(repo, 'a.ts'), [['A'], true]);
  });

  it('a path with a line break gives its newest commit, as a list that did not end', BOUND, async (t) => {
    const repo = await repository(t);
    await commit(repo, 'A', { 'a.ts': body('a') });
    await commit(repo, 'C', { 'b\n.ts': body('a', [1]) });
    await commit(repo, 'D', { 'b\n.ts': body('a', [1, 2]) });
    assert.deepEqual(await past(repo, 'b\n.ts'), [['D'], false]);
    assert.deepEqual(await past(repo, 'a.ts'), [['A'], true]);
  });
});
