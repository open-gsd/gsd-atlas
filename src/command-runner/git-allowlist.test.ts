import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createSourceTree, defaultPatterns } from '../source-tree/index.ts';
import { createTempGitRepo } from '../test-kit/index.ts';
import type { TempGitRepo } from '../test-kit/index.ts';
import { LOG_FORMATS, allowAll, createRealRunner, decide, gitSpec } from './index.ts';
import type { CommandResult, CommandRunner, CommandSpec } from './index.ts';

const decoder = new TextDecoder();

/** Setup (init, add, commit) is not in the production allowlist, so it uses the allow-all rule. */
const setupRunner = createRealRunner({ decide: allowAll });

/** Loose objects under `.git/objects`: every file in a two-hex-digit directory (packs and info are not loose objects). */
function countLooseObjects(repoDir: string): number {
  const objects = path.join(repoDir, '.git', 'objects');
  let count = 0;
  for (const entry of fs.readdirSync(objects, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[0-9a-f]{2}$/.test(entry.name)) continue;
    count += fs.readdirSync(path.join(objects, entry.name)).length;
  }
  return count;
}

describe('production git rule: option allowlist against a real repository (WR-11, STO-09)', () => {
  it('no object written: a denied hash-object -w spelling starts nothing and the loose-object count is unchanged', async (t) => {
    const repo = await createTempGitRepo({ runner: setupRunner, files: { 'a.txt': 'alpha\n' } });
    t.after(() => repo.cleanup());
    const production = createRealRunner();
    const opts = { worktree: repo.dir, env: repo.envOverlay };
    const before = countLooseObjects(repo.dir);
    assert.ok(before > 0, 'the commit left loose objects to count');

    const spellings: ReadonlyArray<readonly string[]> = [
      ['hash-object', '-w', '--stdin'],
      ['hash-object', '-wt', 'blob', '--stdin'],
      ['hash-object', '-tw', 'blob', '--stdin'],
      ['hash-object', '--stdin-paths', '-w'],
    ];
    for (const sub of spellings) {
      const result = await production.run(gitSpec(sub, { ...opts, stdin: 'never written\n' }));
      assert.equal(result.ok, false, sub.join(' '));
      assert.equal(result.denied?.code, 'command_denied', sub.join(' '));
      assert.equal(result.exitCode, null, `${sub.join(' ')}: a denial starts nothing`);
    }
    assert.equal(countLooseObjects(repo.dir), before, 'the object database is untouched');
  });

  it('the allowed cat-file --batch-check runs against the same repository and reports a size for HEAD', async (t) => {
    const repo = await createTempGitRepo({ runner: setupRunner, files: { 'a.txt': 'alpha\n' } });
    t.after(() => repo.cleanup());
    const production = createRealRunner();
    const result = await production.run(gitSpec(['cat-file', '--batch-check'], { worktree: repo.dir, env: repo.envOverlay, stdin: 'HEAD\n' }));
    assert.equal(result.denied, undefined, 'cat-file --batch-check must be allowed');
    assert.equal(result.ok, true, decoder.decode(result.stderr));
    assert.match(decoder.decode(result.stdout).trim(), /^[0-9a-f]{40,64} commit [0-9]+$/);
  });
});

/**
 * A repository holding every kind of entry the ignore check meets: a tracked file, an untracked file, an ignored
 * file, a gitlink (registered through the index, so no network and no `git submodule` command) over a directory
 * that also holds a file, and an untracked nested repository.
 */
async function listingRepo(t: { after(fn: () => void): void }): Promise<TempGitRepo> {
  const repo = await createTempGitRepo({
    runner: setupRunner,
    world: { committed: { 'tracked.ts': 'export const tracked = 1;\n' }, ignored: ['ignored.log'] },
  });
  t.after(() => repo.cleanup());
  repo.write('untracked.ts', 'export const untracked = 1;\n');
  repo.write('ignored.log', 'ignored\n');
  repo.write('vendor/sub/inner.ts', 'export const inner = 1;\n');
  const head = (await repo.git(['rev-parse', 'HEAD'])).trim();
  await repo.git(['update-index', '--add', '--cacheinfo', `160000,${head},vendor/sub`]);
  const init = await setupRunner.run({ executable: 'git', args: ['init', '--quiet', 'nested'], cwd: repo.dir, env: repo.envOverlay });
  assert.equal(init.ok, true, decoder.decode(init.stderr));
  return repo;
}

interface CapturedRun {
  readonly spec: CommandSpec;
  readonly result: CommandResult;
}

/** A runner that forwards to `inner` and remembers each spec with the result it got. */
function capturing(inner: CommandRunner): CommandRunner & { readonly runs: CapturedRun[] } {
  const runs: CapturedRun[] = [];
  return {
    runs,
    run: async (spec, ctx) => {
      const result = await inner.run(spec, ctx);
      runs.push({ spec, result });
      return result;
    },
    stream: (spec, ctx) => inner.stream(spec, ctx),
  };
}

/** The `--exclude <pattern>` pairs of a scope, as one string. */
const excludes = (scope: 'all' | 'tracked'): string => defaultPatterns(scope).flatMap((p) => ['--exclude', p]).join(' ');

/** Each distinct `ls-files ...` argument list the runner saw, with its exit code, sorted. Fails on a denial. */
function shapesOf(production: { readonly runs: readonly CapturedRun[] }): Array<[string, number | null]> {
  const shapes = new Map<string, number | null>();
  for (const { spec, result } of production.runs) {
    const at = spec.args.indexOf('ls-files');
    if (at === -1) continue;
    assert.equal(result.denied, undefined, spec.args.join(' '));
    shapes.set(spec.args.slice(at).join(' '), result.exitCode);
  }
  return [...shapes].sort(([a], [b]) => (a < b ? -1 : 1));
}

const names = (stdout: Uint8Array): string[] => decoder.decode(stdout).split('\0').filter((entry) => entry !== '').sort();

describe('production git rule: the ls-files shapes of Source Tree against the installed git (plan 02-46)', () => {
  it('the ignore check listing runs under the production rule on installed git', async (t) => {
    const repo = await listingRepo(t);
    const version = await setupRunner.run({ executable: 'git', args: ['--version'] });
    t.diagnostic(decoder.decode(version.stdout).trim());

    // The exact spec real.ts builds for the listing: the fixed options, no pathspec, nothing on stdin.
    const spec = gitSpec(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { worktree: repo.dir, env: repo.envOverlay });
    const result = await createRealRunner().run(spec);
    assert.equal(result.denied, undefined, 'the production rule must accept the listing');
    assert.equal(result.exitCode, 0, `installed git rejected the listing (129 means an unknown option): ${decoder.decode(result.stderr)}`);
    // A nested repository is one `dir/` entry, the gitlink is its own path, the file inside the gitlink directory is
    // not listed, and the ignored file is absent.
    assert.deepEqual(names(result.stdout), ['nested/', 'tracked.ts', 'untracked.ts', 'vendor/sub']);
  });

  // Changed on purpose by quick task 261021-re7: the listings now carry the built-in defaults as constant
  // `--exclude <pattern>` pairs, and two more listings exist (the tracked paths the tracked defaults remove, and the
  // untracked files without the defaults, which only counts what they removed).
  it('every ls-files shape Source Tree sends is accepted by installed git', async (t) => {
    const repo = await listingRepo(t);
    const production = capturing(createRealRunner());
    const tree = createSourceTree({ runner: production, repoDir: repo.dir, envOverlay: repo.envOverlay });

    // Source Tree throws git_failed on any non-zero exit, so these calls are themselves the probe.
    await tree.snapshot(repo.dir);
    const listed = await tree.unignoredPaths(repo.dir, ['tracked.ts', 'untracked.ts', 'ignored.log']);
    assert.deepEqual([...listed].sort(), ['tracked.ts', 'untracked.ts']);

    assert.deepEqual(shapesOf(production), [
      [`ls-files -z --cached --ignored ${excludes('tracked')}`, 0],
      [`ls-files -z --cached --others --exclude-standard ${excludes('all')}`, 0],
      ['ls-files -z --others --exclude-standard', 0],
      [`ls-files -z --others --exclude-standard ${excludes('all')}`, 0],
      ['ls-files -z -s', 0],
    ]);
  });

  it('with a .atlasignore the second-stage shapes are accepted by installed git too, and git reads the file', async (t) => {
    const repo = await listingRepo(t);
    repo.write('.atlasignore', 'untracked.ts\n');
    const production = capturing(createRealRunner());
    const tree = createSourceTree({ runner: production, repoDir: repo.dir, envOverlay: repo.envOverlay });

    const snapshot = await tree.snapshot(repo.dir);
    assert.ok(!snapshot.files.has('untracked.ts'), 'git evaluated the file');
    const listed = await tree.unignoredPaths(repo.dir, ['tracked.ts', 'untracked.ts', 'ignored.log']);
    assert.deepEqual([...listed].sort(), ['tracked.ts']);

    const flag = '--exclude-per-directory=.atlasignore';
    const second = shapesOf(production).filter(([shape]) => shape.includes(flag));
    assert.deepEqual(second, [
      [`ls-files -z --cached --ignored ${flag} ${excludes('tracked')}`, 0],
      [`ls-files -z --cached --others ${flag} ${excludes('all')}`, 0],
      [`ls-files -z --others ${flag} ${excludes('all')}`, 0],
    ]);
  });
});

describe('production git rule: merge-base is one exact shape (05-03, T-05-08)', () => {
  const a = 'a'.repeat(40);
  const b = 'b'.repeat(40);
  const long = 'c'.repeat(64);
  const allowed = (sub: readonly string[]): boolean => decide(gitSpec(sub, { worktree: '/work/repo' }), {}).allowed;

  it('merge-base takes two full commit ids and nothing else', () => {
    assert.equal(allowed(['merge-base', a, b]), true);
    assert.equal(allowed(['merge-base', long, long]), true);
    const denied: ReadonlyArray<readonly string[]> = [
      ['merge-base'],
      ['merge-base', a],
      ['merge-base', a, b, a],
      ['merge-base', '--all', a, b],
      ['merge-base', a, b, '--all'],
      ['merge-base', '--is-ancestor', a, b],
      ['merge-base', '--fork-point', a],
      ['merge-base', '--octopus', a],
      ['merge-base', '--independent', a],
      ['merge-base', '--', a],
      ['merge-base', 'main', b],
      ['merge-base', a, 'HEAD'],
      ['merge-base', a.slice(0, 12), b],
      ['merge-base', a.toUpperCase(), b],
      ['merge-base', `${a}^`, b],
      ['merge-base', `${a}\n`, b],
      ['merge-base', `${a}0`, b],
    ];
    for (const sub of denied) assert.equal(allowed(sub), false, JSON.stringify(sub));
  });
});

describe('production git rule: one read goes without the hooks-path override (05-03, T-05-07)', () => {
  const a = 'a'.repeat(40);
  const hooksRead: readonly string[] = ['rev-parse', '--git-path', 'hooks'];
  const base = gitSpec(hooksRead, { worktree: '/work/repo' });
  const kept: readonly string[] = ['-c', 'core.fsmonitor=false', '-c', 'core.quotepath=off'];
  const spelled = (overrides: readonly string[], sub: readonly string[]): CommandSpec => ({ ...base, args: ['-C', '/work/repo', ...overrides, ...sub] });
  const allowed = (spec: CommandSpec): boolean => decide(spec, {}).allowed;

  it('only the hooks-path read may leave out the hooks-path override', () => {
    assert.equal(allowed(base), true);
    assert.equal(allowed(spelled(kept, hooksRead)), true);

    // Every other git command still needs the override.
    const others: ReadonlyArray<readonly string[]> = [
      ['ls-files', '-s', '-z', '--cached'],
      ['hash-object', '--stdin-paths'],
      ['cat-file', '--batch'],
      ['rev-parse', '--git-common-dir'],
      ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'],
      ['rev-list', '--max-parents=0', 'HEAD'],
      ['merge-base', a, a],
      ['config', '--name-only', '--get-regexp', '^filter\\.'],
      ['worktree', 'list', '--porcelain', '-z'],
    ];
    for (const sub of others) assert.equal(allowed(spelled(kept, sub)), false, sub.join(' '));

    // The same command with anything added, dropped or reordered is refused.
    const near: ReadonlyArray<readonly string[]> = [
      ['rev-parse', '--git-path'],
      ['rev-parse', '--git-path', 'config'],
      ['rev-parse', '--git-path', 'hooks/pre-commit'],
      ['rev-parse', '--git-path', 'hooks', 'extra'],
      ['rev-parse', '--git-path', 'hooks', '--verify'],
      ['rev-parse', '--git-path', 'hooks', '--git-path', 'hooks'],
      ['rev-parse', '--verify', '--git-path', 'hooks'],
      ['rev-parse', '--git-path=hooks'],
    ];
    for (const sub of near) assert.equal(allowed(spelled(kept, sub)), false, sub.join(' '));

    // With the override in place the answer would be the null device, and `--git-path` stays off the option set.
    assert.equal(allowed(spelled([...kept, '-c', 'core.hooksPath=/dev/null'], hooksRead)), false);
    // The two other keys are still required, and no other key may stand beside them.
    assert.equal(allowed(spelled(['-c', 'core.fsmonitor=false'], hooksRead)), false);
    assert.equal(allowed(spelled(['-c', 'core.quotepath=off'], hooksRead)), false);
    assert.equal(allowed(spelled([...kept, '-c', 'filter.x.clean='], hooksRead)), false);
    assert.equal(allowed(spelled([...kept, '-c', 'core.hooksPath=.husky'], hooksRead)), false);
    // The pinned environment is still required.
    assert.equal(allowed({ ...base, env: { ...base.env, GIT_ALLOW_PROTOCOL: 'file' } }), false);
  });
});

describe('production git rule: log is exact forms and nothing else (06-36, HIST-04)', () => {
  const id = 'a'.repeat(40);
  const long = 'c'.repeat(64);
  // Written out by value, as in the gate, so that a change of a flag or a format is made in two places on purpose.
  const FLAGS = ['--no-ext-diff', '--no-textconv', '--no-show-signature', '--encoding=UTF-8'] as const;
  const TIMELINE = '--format=%H%x00%cI%x00%s%x00';
  const WALK = '--format=%x00%H%x00%cI%x00%s';
  const COMMON: readonly string[] = [...FLAGS, TIMELINE];
  const LITERAL: Readonly<Record<string, string>> = { GIT_LITERAL_PATHSPECS: '1' };

  const log = (args: readonly string[], env: Readonly<Record<string, string>> = LITERAL): boolean =>
    decide(gitSpec(['log', ...args], { worktree: '/work/repo', env }), {}).allowed;
  const file = ({ commit = id, name = 'a.ts', count = '10', common = COMMON } = {}): string[] => [...common, '-n', count, '--root', '--follow', commit, '--', name];
  const range = ({ commit = id, token = '-L12,30:src/a.ts', count = '10', common = COMMON } = {}): string[] => [...common, '-n', count, '--no-patch', '-M', token, commit];
  const WALK_FLAGS: readonly string[] = ['--no-merges', '--no-renames', '--root', '--raw', '-z', '--no-abbrev'];
  const walk = ({ commit = id, count = undefined as string | undefined, common = [...FLAGS, WALK] as readonly string[] } = {}): string[] => [
    ...common,
    ...(count === undefined ? [] : ['-n', count]),
    ...WALK_FLAGS,
    commit,
  ];
  /** No full commit id: a name of a branch or a tag, a short id, an expression, a range, an option. */
  const NOT_IDS: readonly string[] = ['HEAD', 'main', 'v1.0', 'a'.repeat(12), 'a'.repeat(41), 'A'.repeat(40), `${id}^`, `${id}~1`, `^${id}`, `${id}..${id}`, `${id}:a.ts`, `${id}\n`, '--all', ''];
  /** The count is digits alone, at most six of them, in its own token. */
  const NOT_COUNTS: readonly string[] = ['-1', '1e3', '1000000', '', ' 5', '5 ', '+5', '0x10', '--all'];

  const assertAllowed = (cases: ReadonlyArray<readonly string[]>): void => {
    for (const args of cases) assert.equal(log(args), true, JSON.stringify(args));
  };
  const assertRefused = (cases: ReadonlyArray<readonly string[]>): void => {
    for (const args of cases) assert.equal(log(args), false, JSON.stringify(args));
  };
  /** Every way to drop, double or move one of the common flags of an allowed list, or to add an option to it. */
  const spoiled = (allowed: readonly string[]): string[][] => {
    const out: string[][] = [];
    for (let at = 0; at < COMMON.length; at += 1) {
      out.push(allowed.toSpliced(at, 1));
      out.push(allowed.toSpliced(at, 0, allowed[at] as string));
    }
    out.push(allowed.toSpliced(0, 2, allowed[1] as string, allowed[0] as string));
    for (const extra of ['--output=x', '--ext-diff', '--textconv', '--show-signature', '--all', '-p', '-M', '--']) {
      for (const at of [0, COMMON.length, allowed.length]) out.push(allowed.toSpliced(at, 0, extra));
    }
    return out;
  };

  it('the history of one file passes, with a full commit id and one path', () => {
    assertAllowed([
      file(),
      file({ commit: long }),
      file({ count: '1' }),
      file({ count: '1001' }),
      file({ count: '999999' }),
      file({ common: [...FLAGS, WALK] }),
      // A path is any text that is not empty and holds no NUL: behind `--`, and taken by its letters, it names one file.
      ...['src/[id].ts', '-x', '--', '--output=x', ':(exclude)a.ts', '*.ts', 'a b:c.ts', 'line\nbreak.ts', 'tab\there.ts', 'ü.ts'].map((name) => file({ name })),
    ]);
  });

  it('every other form of the file history is refused', () => {
    assertRefused([
      [],
      ['HEAD', '--', 'a.ts'],
      ['main', '--', 'a.ts'],
      [id, '--', 'a.ts', 'b.ts'],
      [id],
      ...NOT_IDS.map((commit) => file({ commit })),
      ...['', 'a\0b'].map((name) => file({ name })),
      [...file(), 'b.ts'],
      file().slice(0, -1),
      file().slice(0, -2),
      file().filter((token) => token !== '--follow'),
      file().flatMap((token) => (token === '--follow' ? [token, token] : [token])),
      ...NOT_COUNTS.map((count) => file({ count })),
      [...COMMON, '--root', '--follow', id, '--', 'a.ts'],
      [...COMMON, '-n10', '--root', '--follow', id, '--', 'a.ts'],
      [...COMMON, '--max-count=10', '--root', '--follow', id, '--', 'a.ts'],
      // No other format: neither one with a name of a person or a signature check, nor a named one of the settings.
      ...['--format=%an %ae', '--format=%G?', '--format=%H', `${TIMELINE}%an`, '--format=oneline', '--pretty=%H', '--oneline'].map((format) => file({ common: [...FLAGS, format] })),
      ...spoiled(file()),
    ]);
  });

  it('the history of a line range passes, with a start and an end line and one path', () => {
    assertAllowed([
      range(),
      range({ commit: long }),
      range({ count: '1001' }),
      range({ common: [...FLAGS, WALK] }),
      range({ token: '-L1,1:a.ts' }),
      range({ token: '-L5,999999999:a.ts' }),
      // Everything after the first colon that follows the two numbers is the path.
      ...['a:b.ts', ' a.ts', 'a b: c.ts', 'src/[id].ts', '-x', '/start/,/end/', '1,2:a.ts', 'line\nbreak.ts'].map((name) => range({ token: `-L12,30:${name}` })),
    ]);
  });

  it('every other form of a line range is refused', () => {
    const tokens = [
      '-L/start/,/end/:a.ts',
      '-L:name:a.ts',
      '-L30,12:a.ts',
      '-L0,3:a.ts',
      '-L3,0:a.ts',
      '-L01,3:a.ts',
      '-L1,+3:a.ts',
      '-L+1,3:a.ts',
      '-L1,-3:a.ts',
      '-L,3:a.ts',
      '-L1,:a.ts',
      '-L1:a.ts',
      '-L1,3',
      '-L1,3:',
      '-L1,3,5:a.ts',
      '-L 1,3:a.ts',
      '-L1, 3:a.ts',
      '-L1,1000000000:a.ts',
      '-L1,3:a\0b',
      '-L1,3:a.ts\0',
      '-L',
      '1,3:a.ts',
      '--line-range=1,3:a.ts',
    ];
    assertRefused([
      ...tokens.map((token) => range({ token })),
      ...NOT_IDS.map((commit) => range({ commit })),
      ...NOT_COUNTS.map((count) => range({ count })),
      range().filter((token) => token !== '--no-patch'),
      range().flatMap((token) => (token === '--no-patch' ? [token, token] : [token])),
      range().flatMap((token) => (token.startsWith('-L') ? [token, token] : [token])),
      range().flatMap((token) => (token.startsWith('-L') ? ['-L', token.slice(2)] : [token])),
      range().toSpliced(COMMON.length, 2),
      [...range(), id],
      [...range(), '--', 'src/a.ts'],
      range().slice(0, -1),
      ...spoiled(range()),
    ]);
  });

  it('the walk over past commits passes with its flags in the written order, with a limit or without', () => {
    assertAllowed([walk(), walk({ commit: long }), walk({ count: '5000' }), walk({ count: '1001' }), walk({ common: COMMON })]);
  });

  it('every other form of the walk is refused', () => {
    const extras = ['--output=x', '-p', '--patch', '-M', '-C', '--all', '--follow', '--no-patch', '--stdin', '--', '--diff-merges=on', '--remerge-diff'];
    const flagsAt = FLAGS.length + 1;
    assertRefused([
      ...WALK_FLAGS.map((flag) => walk().filter((token) => token !== flag)),
      ...WALK_FLAGS.map((flag) => walk().flatMap((token) => (token === flag ? [token, token] : [token]))),
      walk().toSpliced(flagsAt, 2, '--no-renames', '--no-merges'),
      ...extras.flatMap((extra) => [flagsAt, walk().length - 1, walk().length].map((at) => walk().toSpliced(at, 0, extra))),
      ...NOT_IDS.map((commit) => walk({ commit })),
      ...NOT_COUNTS.map((count) => walk({ count })),
      [...walk(), id],
      [...walk(), '--', 'a.ts'],
      walk().slice(0, -1),
      // The limit stands right after the format, as in the other forms, and nowhere else.
      walk().toSpliced(walk().length - 1, 0, '-n', '10'),
      walk().toSpliced(FLAGS.length, 0, '-n', '10'),
      [...walk({ count: '10' }), '-n', '10'],
      walk().toSpliced(flagsAt, 0, '-n10'),
      walk().toSpliced(flagsAt, 0, '-n'),
      ...spoiled(walk({ common: COMMON })),
    ]);
  });

  it('the walk and the file form are refused without --root and the line range without -M, or with either doubled or moved', () => {
    /** The list without `flag`, with it twice, and with it in every other place. */
    const misplaced = (allowed: readonly string[], flag: string): string[][] => {
      const home = allowed.indexOf(flag);
      assert.notEqual(home, -1, `${flag} is part of the allowed form`);
      const without = allowed.toSpliced(home, 1);
      const moved = allowed.map((_, at) => without.toSpliced(at, 0, flag)).filter((_, at) => at !== home);
      return [without, allowed.toSpliced(home, 0, flag), ...moved];
    };
    for (const allowed of [walk(), walk({ count: '10' }), file()]) assertRefused(misplaced(allowed, '--root'));
    assertRefused(misplaced(range(), '-M'));
    // No other spelling stands for either of them.
    assertRefused(['-M50%', '-M100%', '--find-renames', '--find-renames=50%', '-C', '--find-copies'].map((other) => range().map((token) => (token === '-M' ? other : token))));
    assertRefused([walk(), file()].flatMap((allowed) => ['--roo', '--root=true', '--no-root'].map((other) => allowed.map((token) => (token === '--root' ? other : token)))));
    // -M is no part of the file form, and --root no part of the line range.
    assertRefused(file().map((_, at) => file().toSpliced(at, 0, '-M')));
    assertRefused(range().map((_, at) => range().toSpliced(at, 0, '--root')));
  });

  it('every form needs GIT_LITERAL_PATHSPECS=1', () => {
    for (const args of [range(), walk(), walk({ count: '10' })]) {
      assert.equal(log(args), true, JSON.stringify(args));
      assert.equal(log(args, {}), false, JSON.stringify(args));
    }
  });

  it('the exported formats are the two the gate accepts', () => {
    assert.deepEqual({ timeline: `--format=${LOG_FORMATS.timeline}`, walk: `--format=${LOG_FORMATS.walk}` }, { timeline: TIMELINE, walk: WALK });
  });

  it('log needs GIT_LITERAL_PATHSPECS=1, so that no path is read as a pattern', () => {
    assert.equal(log(file()), true);
    assert.equal(log(file(), {}), false);
    for (const value of ['0', '', 'true', 'yes', '1 ']) assert.equal(log(file(), { GIT_LITERAL_PATHSPECS: value }), false, JSON.stringify(value));
    assert.equal(log(file(), { git_literal_pathspecs: '1' }), false);
  });
});

describe('production git rule: a path of a history question is taken by its letters (06-36, T-06-80)', () => {
  it('src/[id].ts gets its own history and no other', async (t) => {
    const repo = await createTempGitRepo({ runner: setupRunner, files: { 'src/[id].ts': 'own\n' } });
    t.after(() => repo.cleanup());
    const own = (await repo.git(['rev-parse', 'HEAD'])).trim();
    // As a pattern, `src/[id].ts` also matches this file.
    repo.write('src/i.ts', 'another\n');
    await repo.commitAll('another file');
    const tip = (await repo.git(['rev-parse', 'HEAD'])).trim();

    const common = ['--no-ext-diff', '--no-textconv', '--no-show-signature', '--encoding=UTF-8', `--format=${LOG_FORMATS.timeline}`, '-n', '10'];
    const questions: ReadonlyArray<readonly string[]> = [
      ['log', ...common, '--root', '--follow', tip, '--', 'src/[id].ts'],
      ['log', ...common, '--no-patch', '-M', '-L1,1:src/[id].ts', tip],
    ];
    for (const sub of questions) {
      const spec = gitSpec(sub, { worktree: repo.dir, env: { ...repo.envOverlay, GIT_LITERAL_PATHSPECS: '1' } });
      const result = await createRealRunner().run(spec);
      assert.equal(result.ok, true, result.denied?.message ?? decoder.decode(result.stderr));
      const ids = decoder.decode(result.stdout).split('\n').filter((line) => line !== '').map((line) => line.split('\0')[0]);
      assert.deepEqual(ids, [own], sub.join(' '));
    }

    // The control: without the variable git reads the name as a pattern and answers with the commit of the other file too.
    const loose = await repo.git(['log', '--format=%H', tip, '--', 'src/[id].ts']);
    assert.deepEqual(loose.split('\n').filter((line) => line !== '').sort(), [own, tip].sort());
  });
});

describe('production git rule: a setting of the repository does not change a history answer (06-36, HIST-04)', () => {
  /** Thirty lines, so that a file that is renamed and edited in one commit is still the same file to git. */
  const text = (...changed: number[]): string => Array.from({ length: 30 }, (_, i) => `line ${i + 1}${changed.includes(i + 1) ? ' changed' : ''}\n`).join('');

  /**
   * `old.ts` is written and edited, renamed to `new.ts` with an edit, and edited again. The last commit edits `new.ts`
   * and adds `copy.ts` as a copy of it.
   */
  async function renamedRepo(t: { after(fn: () => void): void }) {
    const repo = await createTempGitRepo({ runner: setupRunner, files: { 'old.ts': text() } });
    t.after(() => repo.cleanup());
    const commit = async (message: string): Promise<string> => {
      await repo.commitAll(message);
      return (await repo.git(['rev-parse', 'HEAD'])).trim();
    };
    const first = (await repo.git(['rev-parse', 'HEAD'])).trim();
    repo.write('old.ts', text(2));
    const edited = await commit('edited');
    repo.remove('old.ts');
    repo.write('new.ts', text(2, 29));
    const moved = await commit('moved');
    repo.write('new.ts', text(2, 3, 29));
    const after = await commit('after');
    repo.write('copy.ts', text(2, 3, 29));
    repo.write('new.ts', text(2, 3, 20, 29));
    const tip = await commit('copied');
    return { repo, first, edited, moved, after, tip };
  }

  // Written out by value, as Source Tree will send them.
  const FLAGS = ['--no-ext-diff', '--no-textconv', '--no-show-signature', '--encoding=UTF-8'];
  const WALK_FLAGS = ['--no-merges', '--no-renames', '--root', '--raw', '-z', '--no-abbrev'];
  const fileForm = (commit: string, name: string): string[] => [...FLAGS, `--format=${LOG_FORMATS.timeline}`, '-n', '10', '--root', '--follow', commit, '--', name];
  const rangeForm = (commit: string, name: string): string[] => [...FLAGS, `--format=${LOG_FORMATS.timeline}`, '-n', '10', '--no-patch', '-M', `-L1,5:${name}`, commit];
  const walkForm = (commit: string, ...limit: string[]): string[] => [...FLAGS, `--format=${LOG_FORMATS.walk}`, ...limit, ...WALK_FLAGS, commit];

  /** Runs one form through the production rule and returns what git wrote. */
  const ask = async (repo: TempGitRepo, args: readonly string[]): Promise<string> => {
    const spec = gitSpec(['log', ...args], { worktree: repo.dir, env: { ...repo.envOverlay, GIT_LITERAL_PATHSPECS: '1' } });
    const result = await createRealRunner().run(spec);
    assert.equal(result.ok, true, result.denied?.message ?? decoder.decode(result.stderr));
    return decoder.decode(result.stdout);
  };
  const ids = (output: string): Array<string | undefined> => output.split('\n').filter((line) => line !== '').map((line) => line.split('\0')[0]);
  const lines = (output: string): string[] => output.split('\n').filter((line) => line !== '');

  it('log.showRoot=false: the walk names the files of a first commit', async (t) => {
    const h = await renamedRepo(t);
    const added = 'A\0old.ts\0';
    await h.repo.setConfig('log.showRoot', 'false');
    for (const limit of [[], ['-n', '10']]) assert.ok((await ask(h.repo, walkForm(h.tip, ...limit))).includes(added), `the walk ${limit.join(' ')}`);
    // The control: without --root the setting hides the file.
    assert.ok(!(await h.repo.git(['log', '--raw', '-z', '--format=%H', h.tip])).includes(added));
  });

  it('log.showRoot=false: the history of a file reaches a first commit', async (t) => {
    const h = await renamedRepo(t);
    await h.repo.setConfig('log.showRoot', 'false');
    assert.deepEqual(ids(await ask(h.repo, fileForm(h.tip, 'new.ts'))), [h.tip, h.after, h.moved, h.edited, h.first]);
    // The control: without --root the setting hides the first commit, though that commit added the file.
    assert.deepEqual(lines(await h.repo.git(['log', '--format=%H', '--follow', h.tip, '--', 'new.ts'])), [h.tip, h.after, h.moved, h.edited]);
  });

  it('log.showRoot=false: a line range reaches a first commit', async (t) => {
    const h = await renamedRepo(t);
    await h.repo.setConfig('log.showRoot', 'false');
    assert.deepEqual(ids(await ask(h.repo, rangeForm(h.tip, 'new.ts'))), [h.after, h.edited, h.first]);
  });

  it('diff.renames=false: a line range follows its lines across a rename', async (t) => {
    const h = await renamedRepo(t);
    await h.repo.setConfig('diff.renames', 'false');
    assert.deepEqual(ids(await ask(h.repo, rangeForm(h.tip, 'new.ts'))), [h.after, h.edited, h.first]);
    // The control: without -M the range stops at the commit that renamed the file.
    assert.deepEqual(lines(await h.repo.git(['log', '--format=%H', '--no-patch', '-L1,5:new.ts', h.tip])), [h.after, h.moved]);
  });

  it('diff.renames=false: the history of a file follows a rename', async (t) => {
    const h = await renamedRepo(t);
    await h.repo.setConfig('diff.renames', 'false');
    assert.deepEqual(ids(await ask(h.repo, fileForm(h.tip, 'new.ts'))), [h.tip, h.after, h.moved, h.edited, h.first]);
  });

  it('diff.renames=copies changes no result of the three forms', async (t) => {
    const h = await renamedRepo(t);
    const questions = [fileForm(h.tip, 'new.ts'), fileForm(h.tip, 'copy.ts'), rangeForm(h.tip, 'new.ts'), rangeForm(h.tip, 'copy.ts'), walkForm(h.tip)];
    const answers = async (): Promise<string[]> => {
      const out: string[] = [];
      for (const args of questions) out.push(await ask(h.repo, args));
      return out;
    };
    const unset = await answers();
    await h.repo.setConfig('diff.renames', 'copies');
    assert.deepEqual(await answers(), unset);
  });
});
