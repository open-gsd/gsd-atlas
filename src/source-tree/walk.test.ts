/**
 * The walk over past commits (HIST-04), against real git repositories in a temporary folder and against a runner that the
 * test controls. The cases the real and the fake tree share are in `contract.ts`.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import v8 from 'node:v8';
import vm from 'node:vm';
import { DEFAULT_MAX_STDOUT_BYTES, allowAll, bufferedStdoutBytes, createRealRunner } from '../command-runner/index.ts';
import type { CommandResult, CommandRunner, CommandSpec, CommandStream } from '../command-runner/index.ts';
import { createTempGitRepo } from '../test-kit/index.ts';
import type { TempGitRepo } from '../test-kit/index.ts';
import { createSourceTree } from './index.ts';
import type { SourceTree, WalkQuestion, WalkedCommit } from './index.ts';

/** No case may wait without an end. */
const BOUND = { timeout: 60_000 } as const;

const setupRunner = createRealRunner({ decide: allowAll });
const decoder = new TextDecoder();
const encoder = new TextEncoder();

type After = { after(fn: () => void): void };

const blobId = (content: string): string => {
  const body = Buffer.from(content);
  return createHash('sha1').update(`blob ${String(body.length)}\0`).update(body).digest('hex');
};

async function repository(t: After): Promise<TempGitRepo> {
  const repo = await createTempGitRepo({ runner: setupRunner });
  t.after(() => repo.cleanup());
  return repo;
}

const treeOf = (repo: TempGitRepo, runner: CommandRunner = createRealRunner()): SourceTree =>
  createSourceTree({ runner, repoDir: repo.dir, envOverlay: repo.envOverlay });

const head = async (repo: TempGitRepo, rev = 'HEAD'): Promise<string> => (await repo.git(['rev-parse', rev])).trim();

async function commit(repo: TempGitRepo, message: string): Promise<void> {
  await repo.git(['add', '-A']);
  await repo.git(['commit', '--quiet', '--no-verify', '--allow-empty', '--allow-empty-message', '-m', message]);
}

const walkOf = (tree: SourceTree, worktree: string, question: WalkQuestion): AsyncIterable<WalkedCommit> => tree.walk(worktree, question);

async function collect(walk: AsyncIterable<WalkedCommit>): Promise<WalkedCommit[]> {
  const found: WalkedCommit[] = [];
  for await (const one of walk) found.push(one);
  return found;
}

/** One commit of the walk as one line of text for each file. */
const filesOf = (one: WalkedCommit | undefined): string[] =>
  (one?.files ?? []).map((file) => `${file.status} ${file.path} ${file.before ?? '-'} ${file.after ?? '-'}`);

/** The production runner, keeping what each streamed history run printed and how it ended. */
interface Watched {
  readonly spec: CommandSpec;
  readonly printed: Uint8Array[];
  readonly result: Promise<CommandResult>;
  /** The bytes git printed that the walk has not taken. */
  readonly unread: () => number;
}

function watching(): CommandRunner & { readonly walks: Watched[] } {
  const inner = createRealRunner();
  const walks: Watched[] = [];
  return {
    walks,
    run: (spec, ctx) => inner.run(spec, ctx),
    stream(spec, ctx) {
      const stream = inner.stream(spec, ctx);
      const printed: Uint8Array[] = [];
      walks.push({ spec, printed, result: stream.result, unread: () => bufferedStdoutBytes(stream) ?? Number.NaN });
      return {
        result: stream.result,
        kill: () => stream.kill(),
        stdout: (async function* () {
          for await (const chunk of stream.stdout) {
            printed.push(chunk);
            yield chunk;
          }
        })(),
      };
    },
  };
}

const ended = (overrides: Partial<CommandResult> = {}): CommandResult => ({
  ok: true,
  exitCode: 0,
  signal: null,
  stdout: new Uint8Array(0),
  stderr: new Uint8Array(0),
  truncated: false,
  timedOut: false,
  diagnostics: [],
  ...overrides,
});

/** A runner whose streamed output comes from `chunks`, one for each time the reader asks for more. */
function streaming(chunks: () => Iterable<string | Uint8Array>, result: CommandResult = ended()) {
  const state = { asked: 0, kills: 0, specs: [] as CommandSpec[] };
  const runner: CommandRunner = {
    run: () => Promise.resolve(ended()),
    stream(spec): CommandStream {
      state.specs.push(spec);
      let killed = false;
      return {
        stdout: (async function* () {
          for (const chunk of chunks()) {
            if (killed) return;
            state.asked += 1;
            yield typeof chunk === 'string' ? encoder.encode(chunk) : chunk;
          }
        })(),
        result: Promise.resolve(result),
        kill: () => {
          killed = true;
          state.kills += 1;
        },
      };
    },
  };
  return { runner, state };
}

const stubTree = (runner: CommandRunner): SourceTree => createSourceTree({ runner, repoDir: '/stub' });

const idOf = (n: number): string => n.toString(16).padStart(40, '0');
const header = (n: number, subject = `commit ${String(n)}`): string => `\0${idOf(n)}\x002026-01-01T00:00:00Z\0${subject}\0`;
const rawEntry = (first: boolean, rel: string): string => `${first ? '\n' : ''}:100644 100644 ${idOf(1)} ${idOf(2)} M\0${rel}\0`;

describe('the walk over past commits', () => {
  it('gives each commit that is not a merge once, newest first', BOUND, async (t) => {
    const repo = await repository(t);
    repo.write('a.ts', 'a\n');
    await commit(repo, 'first');
    await repo.git(['checkout', '--quiet', '-b', 'side']);
    repo.write('side.ts', 'side\n');
    await commit(repo, 'on the side');
    await repo.git(['checkout', '--quiet', 'main']);
    repo.write('a.ts', 'a again\n');
    await commit(repo, 'on main');
    await repo.git(['merge', '--quiet', '--no-ff', '-m', 'the merge', 'side']);
    const found = await collect(walkOf(treeOf(repo), repo.dir, { commit: await head(repo) }));
    assert.deepEqual(found.map((one) => one.subject).sort(), ['first', 'on main', 'on the side']);
    assert.equal(new Set(found.map((one) => one.id)).size, 3);
    assert.equal(found.at(-1)?.subject, 'first');
    for (const one of found) assert.match(one.date, /^2026-01-01T00:00:00(Z|\+00:00)$/);
  });

  it('tells added, changed and deleted files by their blobs, a rename as both, and a first commit as all added', BOUND, async (t) => {
    const repo = await repository(t);
    repo.write('keep.ts', 'one\n');
    repo.write('gone.ts', 'gone\n');
    repo.write('old name.ts', 'the same content\n');
    await commit(repo, 'first');
    repo.write('keep.ts', 'two\n');
    repo.remove('gone.ts');
    await repo.git(['mv', 'old name.ts', 'new name.ts']);
    await commit(repo, 'second');
    const [second, first] = await collect(walkOf(treeOf(repo), repo.dir, { commit: await head(repo) }));
    assert.deepEqual(filesOf(second), [
      `D gone.ts ${blobId('gone\n')} -`,
      `M keep.ts ${blobId('one\n')} ${blobId('two\n')}`,
      `A new name.ts - ${blobId('the same content\n')}`,
      `D old name.ts ${blobId('the same content\n')} -`,
    ]);
    assert.deepEqual(filesOf(first), [
      `A gone.ts - ${blobId('gone\n')}`,
      `A keep.ts - ${blobId('one\n')}`,
      `A old name.ts - ${blobId('the same content\n')}`,
    ]);
  });

  it('gives a commit without files and a commit without a message, in the middle and at both ends', BOUND, async (t) => {
    const repo = await repository(t);
    await commit(repo, 'an empty first commit');
    await commit(repo, '');
    repo.write('a.ts', 'a\n');
    await commit(repo, 'a file');
    await commit(repo, '');
    const found = await collect(walkOf(treeOf(repo), repo.dir, { commit: await head(repo) }));
    assert.deepEqual(found.map((one) => [one.subject, one.files.length]), [['', 0], ['a file', 1], ['', 0], ['an empty first commit', 0]]);
    const newest = await collect(walkOf(treeOf(repo), repo.dir, { commit: await head(repo), limit: 1 }));
    assert.deepEqual(newest.map((one) => one.id), [await head(repo)]);
  });

  it('a path with a line break or a tab arrives unchanged', BOUND, async (t) => {
    const repo = await repository(t);
    const paths = ['a\nb.ts', 'c\td.ts', 'é "quoted".ts', '\uFEFFmarked.ts', ':100644 looks like a record.ts'];
    const oid = (await repo.git(['hash-object', '-w', '--stdin'], 'odd\n')).trim();
    for (const rel of paths) await repo.git(['update-index', '--add', '--cacheinfo', `100644,${oid},${rel}`]);
    await repo.git(['commit', '--quiet', '--no-verify', '-m', 'odd names']);
    const [only] = await collect(walkOf(treeOf(repo), repo.dir, { commit: await head(repo) }));
    assert.deepEqual(only?.files.map((file) => file.path).sort(), [...paths].sort());
    assert.ok(only?.files.every((file) => file.status === 'A' && file.before === null && file.after === oid));
  });

  it('reads the same commits however the output is cut into parts', BOUND, async () => {
    const whole = encoder.encode(header(3) + rawEntry(true, 'é/漢.ts') + rawEntry(false, 'b.ts') + header(2, '') + header(1));
    const stub = streaming(() => Array.from(whole, (_byte, at) => whole.subarray(at, at + 1)));
    const found = await collect(walkOf(stubTree(stub.runner), '/stub', { commit: idOf(3) }));
    assert.deepEqual(found.map((one) => [one.subject, one.files.map((file) => file.path)]), [['commit 3', ['é/漢.ts', 'b.ts']], ['', []], ['commit 1', []]]);
    assert.ok((stub.state.specs[0]?.maxStdoutBytes ?? 0) > DEFAULT_MAX_STDOUT_BYTES, 'a long history is not cut at the default cap');
  });

  it('reading ends early when the caller stops, and the process is gone then', BOUND, async (t) => {
    const endless = streaming(function* () {
      for (let n = 1; ; n += 1) yield header(n);
    });
    for await (const one of walkOf(stubTree(endless.runner), '/stub', { commit: idOf(1) })) {
      assert.equal(one.id, idOf(1));
      break;
    }
    assert.ok(endless.state.kills >= 1);
    assert.ok(endless.state.asked <= 3, `read ${String(endless.state.asked)} parts for one commit`);

    const repo = await repository(t);
    for (const n of [1, 2, 3]) {
      repo.write('a.ts', `${String(n)}\n`);
      await commit(repo, `commit ${String(n)}`);
    }
    const runner = watching();
    for await (const one of walkOf(treeOf(repo, runner), repo.dir, { commit: await head(repo) })) {
      assert.equal(one.subject, 'commit 3');
      break;
    }
    let settled = false;
    void runner.walks[0]?.result.then(() => {
      settled = true;
    });
    await Promise.resolve();
    assert.equal(settled, true, 'the run had ended when the loop was left');
  });

  it('a walk whose look is over ends in an error, and its git is ended', BOUND, async (t) => {
    const repo = await repository(t);
    for (const n of [1, 2, 3]) {
      repo.write('a.ts', `${String(n)}\n`);
      await commit(repo, `commit ${String(n)}`);
    }
    const look = new AbortController();
    const tree = treeOf(repo).during({ signal: look.signal });
    const at = await head(repo);
    const seen: string[] = [];
    await assert.rejects(
      async () => {
        for await (const one of walkOf(tree, repo.dir, { commit: at })) {
          seen.push(one.subject);
          look.abort();
        }
      },
      { name: 'SourceTreeError', code: 'git_failed' },
    );
    assert.deepEqual(seen, ['commit 3']);
    const endless = streaming(function* () {
      for (let n = 1; ; n += 1) yield header(n);
    });
    await assert.rejects(collect(walkOf(stubTree(endless.runner).during({ signal: look.signal }), '/stub', { commit: idOf(1) })), { code: 'git_failed' });
    assert.equal(endless.state.specs.length, 0, 'a look that is over starts nothing');

    const later = new AbortController();
    await assert.rejects(
      async () => {
        for await (const _one of walkOf(stubTree(endless.runner).during({ signal: later.signal }), '/stub', { commit: idOf(1) })) later.abort();
      },
      { code: 'git_failed' },
    );
    assert.equal(endless.state.kills, 1, 'the run that was going is ended');
  });

  it('a cut output ends in an error and not in a commit with half its files', BOUND, async () => {
    const two = header(2) + rawEntry(true, 'b.ts');
    const one = header(1) + rawEntry(true, 'a.ts');
    const cuts: ReadonlyArray<readonly [string, string, CommandResult]> = [
      ['git was killed between two files', two + one, ended({ ok: false, exitCode: null, signal: 'SIGKILL' })],
      ['git failed in the middle of a path', two + one + ':100644 100644', ended({ ok: false, exitCode: 128 })],
      ['a path without its end', two + one.slice(0, -1), ended()],
      ['a record without its path', two + one.slice(0, one.indexOf('a.ts')), ended()],
      ['a header that stops after the date', two + `\0${idOf(1)}\x002026-01-01T00:00:00Z\0`, ended()],
      ['a text that is no record', two + header(1) + 'nonsense\0', ended()],
    ];
    for (const [label, output, result] of cuts) {
      const stub = streaming(() => [output], result);
      const seen: WalkedCommit[] = [];
      await assert.rejects(
        async () => {
          for await (const found of walkOf(stubTree(stub.runner), '/stub', { commit: idOf(2) })) seen.push(found);
        },
        { name: 'SourceTreeError' },
        label,
      );
      assert.ok(seen.length <= 1, label);
      for (const found of seen) assert.deepEqual([found.id, found.files.length], [idOf(2), 1], `${label}: only a whole commit`);
    }
  });

  it('memory does not grow with the number of commits', BOUND, async (t) => {
    const commits = 5_000;
    const made = function* (): Generator<string> {
      for (let n = commits; n >= 1; n -= 1) {
        yield header(n, `${String(n)} ${'s'.repeat(2_000)}`) + Array.from({ length: 20 }, (_, f) => rawEntry(f === 0, `dir/${String(n)}/${String(f)}.ts`)).join('');
      }
    };
    // A collection is asked for before each measure, so the numbers do not depend on when the collector runs by itself.
    v8.setFlagsFromString('--expose-gc');
    const collectGarbage = vm.runInNewContext('gc') as () => void;
    const used = (): number => {
      collectGarbage();
      // The heap and the byte buffers, so that kept parts of the output would be seen too.
      const { heapUsed, arrayBuffers } = process.memoryUsage();
      return heapUsed + arrayBuffers;
    };
    const MiB = 1024 * 1024;
    /** How much more is held after the last commit than after the 500th, and the most that was read ahead. */
    const walkThrough = async (keep: WalkedCommit[] | null): Promise<{ grown: number; ahead: number }> => {
      const stub = streaming(made);
      let seen = 0;
      let early = 0;
      let late = 0;
      let ahead = 0;
      for await (const one of walkOf(stubTree(stub.runner), '/stub', { commit: idOf(commits) })) {
        seen += 1;
        keep?.push(one);
        ahead = Math.max(ahead, stub.state.asked - seen);
        if (seen === 500) early = used();
        if (seen === commits) late = used();
      }
      assert.equal(seen, commits);
      return { grown: late - early, ahead };
    };
    const walked = await walkThrough(null);
    assert.ok(walked.ahead <= 1, `${String(walked.ahead)} commits were read before they were asked for`);
    assert.ok(walked.grown < 8 * MiB, `the walk grew by ${(walked.grown / MiB).toFixed(1)} MiB`);
    // The measure does see commits that are kept.
    const held: WalkedCommit[] = [];
    const kept = (await walkThrough(held)).grown;
    t.diagnostic(`grew by ${(walked.grown / MiB).toFixed(1)} MiB; ${(kept / MiB).toFixed(1)} MiB with every commit kept`);
    assert.ok(kept > 16 * MiB);
    assert.equal(held.length, commits);
  });

  it('a reader that is slower than git keeps what waits bounded', BOUND, async (t) => {
    const repo = await repository(t);
    const data = (text: string): string => `data ${String(Buffer.byteLength(text))}\n${text}\n`;
    const commits = 2_000;
    let stream = '';
    for (let n = 1; n <= commits; n += 1) {
      stream += `commit refs/heads/main\ncommitter Test Author <test@example.invalid> ${String(1_767_225_600 + n)} +0000\n`;
      stream += `${data(`${String(n)} ${'s'.repeat(4_000)}`)}M 100644 inline f.txt\n${data(`${String(n)}\n`)}`;
    }
    await repo.git(['fast-import', '--quiet'], stream);
    const at = await head(repo);
    const MiB = 1024 * 1024;
    const bound = MiB + 64 * 1024;
    const runner = watching();
    let seen = 0;
    let most = 0;
    for await (const one of walkOf(treeOf(repo, runner), repo.dir, { commit: at })) {
      const watched = runner.walks[0] as Watched;
      if (seen === 0) {
        assert.ok(one.subject.startsWith(`${String(commits)} `));
        // The reader stays at the first commit while the same history is read once more from its start to its end.
        while (watched.unread() <= MiB) await new Promise((resolve) => setTimeout(resolve, 5));
        assert.equal((await collect(walkOf(treeOf(repo), repo.dir, { commit: at }))).length, commits);
      }
      most = Math.max(most, watched.unread());
      seen += 1;
    }
    assert.equal(seen, commits);
    t.diagnostic(`most unread bytes of ${String(Buffer.concat(runner.walks[0]?.printed ?? []).length)} printed: ${String(most)}`);
    assert.ok(most <= bound, `${String(most)} bytes waited for the reader`);
    assert.equal((await runner.walks[0]?.result)?.ok, true);

    // Leaving the walk while git waits for its reader ends git too.
    for await (const one of walkOf(treeOf(repo, runner), repo.dir, { commit: at })) {
      assert.equal(one.id, at);
      while ((runner.walks[1] as Watched).unread() <= MiB) await new Promise((resolve) => setTimeout(resolve, 5));
      break;
    }
    assert.equal((await runner.walks[1]?.result)?.ok, false);
  });

  it('reads a history of 6,000 commits whole', BOUND, async (t) => {
    const repo = await repository(t);
    const data = (text: string): string => `data ${String(Buffer.byteLength(text))}\n${text}\n`;
    let stream = '';
    for (let n = 1; n <= 6_000; n += 1) {
      stream += `commit refs/heads/main\ncommitter Test Author <test@example.invalid> ${String(1_767_225_600 + n)} +0000\n`;
      stream += `${data(`commit ${String(n)}`)}M 100644 inline f.txt\n${data(`${String(n)}\n`)}`;
    }
    await repo.git(['fast-import', '--quiet'], stream);
    let seen = 0;
    let last: WalkedCommit | undefined;
    for await (const one of walkOf(treeOf(repo), repo.dir, { commit: await head(repo) })) {
      assert.equal(one.subject, `commit ${String(6_000 - seen)}`);
      assert.equal(one.files.length, 1);
      seen += 1;
      last = one;
    }
    assert.equal(seen, 6_000);
    assert.deepEqual(filesOf(last), [`A f.txt - ${blobId('1\n')}`]);
  });

  it('reads no name of a person, and works with 64-character ids', BOUND, async (t) => {
    const repo = await repository(t);
    fs.rmSync(path.join(repo.dir, '.git'), { recursive: true, force: true });
    await repo.git(['init', '--quiet', '--object-format=sha256', '--initial-branch=main', '.']);
    repo.write('a.ts', 'a\n');
    await commit(repo, 'first');
    assert.match(await repo.git(['log', '-1', '--format=%an %ae']), /Atlas Test atlas@example\.invalid/);
    const runner = watching();
    const [only] = await collect(walkOf(treeOf(repo, runner), repo.dir, { commit: await head(repo) }));
    assert.equal(only?.id.length, 64);
    assert.equal(only.files[0]?.after?.length, 64);
    const printed = decoder.decode(Buffer.concat(runner.walks[0]?.printed ?? []));
    assert.ok(printed.includes(only.id), 'the output is the one that was searched');
    assert.doesNotMatch(printed, /Atlas Test|atlas@example/);
  });
});
