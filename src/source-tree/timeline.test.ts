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
import { createSourceTree } from './index.ts';
import type { SourceTree } from './index.ts';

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

function ask(tree: SourceTree, worktree: string, question: Parameters<SourceTree['timeline']>[1]): ReturnType<SourceTree['timeline']> {
  assert.equal(typeof (tree as Partial<SourceTree>).timeline, 'function', 'Source Tree has a timeline');
  return tree.timeline(worktree, question);
}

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
    assert.equal(runner.logs.length, 1);
    await ask(tree, repo.dir, { ...question, commit: await head(repo, 'HEAD~1'), path: 'old.ts' });
    assert.equal(runner.logs.length, 2);
    await ask(tree, repo.dir, { ...question, span: { start: 1, end: 1 } });
    await ask(tree, repo.dir, { ...question, limit: 1 });
    assert.equal(runner.logs.length, 4, 'another span or limit is another question');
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
    const index = (await import('./index.ts')) as { readonly TIMELINE_LIMITS?: unknown };
    assert.deepEqual(index.TIMELINE_LIMITS, { commits: 1000, waitMs: 2000, kept: 500 });
  });

  it('two equal questions at once start git once', BOUND, async (t) => {
    const repo = await renamed(t);
    const runner = watching();
    const tree = treeOf(repo, runner);
    const question = { commit: await head(repo), path: 'new.ts', limit: 10 };
    const [a, b] = await Promise.all([ask(tree, repo.dir, question), ask(tree, repo.dir, question)]);
    assert.equal(runner.logs.length, 1);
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
    assert.equal(runner.logs.length, 2, 'the next question starts git again');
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
    assert.equal(runner.logs.length, 1);
    assert.equal((await runner.logs[0]?.result)?.stopped, undefined);
  });

  it('no name of a person is read', BOUND, async (t) => {
    const repo = await renamed(t);
    // The names are there to be found: git prints them when asked.
    assert.match(await repo.git(['log', '-1', '--format=%an %ae %cn %ce']), /Atlas Test atlas@example\.invalid/);
    const runner = watching();
    const tree = treeOf(repo, runner);
    const at = await head(repo);
    await ask(tree, repo.dir, { commit: at, path: 'new.ts', limit: 10 });
    await ask(tree, repo.dir, { commit: at, path: 'new.ts', span: { start: 1, end: 3 }, limit: 10 });
    assert.equal(runner.logs.length, 2);
    for (const { result } of runner.logs) {
      const printed = decoder.decode((await result).stdout);
      assert.ok(printed.includes(at));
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
