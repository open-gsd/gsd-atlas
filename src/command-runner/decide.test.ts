import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { allowAll, commandHash, createRealRunner, decide } from './index.ts';
import type { BuiltinShape, CommandSpec, Decision, UserPermissions } from './index.ts';

/** A bare git spec: no overrides, no environment. Only `--version` may run like this. */
const git = (...args: string[]): CommandSpec => ({ executable: 'git', args, builtinId: 'git' });

// Literals on purpose, not imported from git-spec.ts: the gate must not trust the builder, and the test
// proves the two agree (git-spec.test.ts loops decide over gitSpec's output).
const NULL_DEVICE = process.platform === 'win32' ? 'NUL' : '/dev/null';
const SAFE_OVERRIDES: readonly string[] = [
  '-c', 'core.fsmonitor=false',
  '-c', `core.hooksPath=${NULL_DEVICE}`,
  '-c', 'core.quotepath=off',
];
const PINNED_ENV: Readonly<Record<string, string>> = {
  GIT_OPTIONAL_LOCKS: '0',
  GIT_TERMINAL_PROMPT: '0',
  GIT_NO_LAZY_FETCH: '1',
  GIT_ALLOW_PROTOCOL: 'none',
};

/** A git spec shaped like gitSpec's output: `-C`, the three overrides, then `args`, with the pinned environment. */
const safeGit = (...args: string[]): CommandSpec => ({
  executable: 'git',
  args: ['-C', '/some/repo', ...SAFE_OVERRIDES, ...args],
  builtinId: 'git',
  env: { ...PINNED_ENV },
});
/** The same shape with one override pair dropped. */
const withoutOverride = (key: string, ...args: string[]): CommandSpec => {
  const kept: string[] = [];
  for (let i = 0; i < SAFE_OVERRIDES.length; i += 2) {
    if (!(SAFE_OVERRIDES[i + 1] as string).startsWith(`${key}=`)) kept.push('-c', SAFE_OVERRIDES[i + 1] as string);
  }
  return { executable: 'git', args: ['-C', '/some/repo', ...kept, ...args], builtinId: 'git', env: { ...PINNED_ENV } };
};
/** The same shape with one environment variable removed (`value` undefined) or changed. */
const withEnv = (name: string, value: string | undefined, ...args: string[]): CommandSpec => {
  const env: Record<string, string> = { ...PINNED_ENV };
  if (value === undefined) delete env[name];
  else env[name] = value;
  return { ...safeGit(...args), env };
};

function assertDenied(d: Decision, label = 'expected a denial'): asserts d is Extract<Decision, { allowed: false }> {
  assert.equal(d.allowed, false, label);
}

describe('decide: first-party git built-in', () => {
  it('allows git --version', () => {
    assert.deepEqual(decide(git('--version')), { allowed: true, via: 'builtin', builtinId: 'git' });
  });

  it('allows git without a declared builtinId when the spec matches exactly', () => {
    const d = decide({ executable: 'git', args: ['--version'] });
    assert.deepEqual(d, { allowed: true, via: 'builtin', builtinId: 'git' });
  });

  it('allows -C <dir> and the allowlisted -c keys before an allowed subcommand', () => {
    const d = decide(safeGit('ls-files', '-z'));
    assert.deepEqual(d, { allowed: true, via: 'builtin', builtinId: 'git' });
  });

  it('denies the old partial -c form (a deliberate tightening): -C <dir> -c core.fsmonitor=false -c core.quotepath=off ls-files', () => {
    const partial: CommandSpec = {
      executable: 'git',
      args: ['-C', '/some/repo', '-c', 'core.fsmonitor=false', '-c', 'core.quotepath=off', 'ls-files', '-z'],
      builtinId: 'git',
      env: { ...PINNED_ENV },
    };
    assertDenied(decide(partial));
  });

  it('allows the hooksPath null device and empty filter neutralisation', () => {
    const d = decide(
      safeGit(
        '-c', 'filter.evil.clean=',
        '-c', 'filter.evil.smudge=',
        '-c', 'filter.evil.process=',
        '-c', 'filter.evil.required=false',
        'hash-object', '--stdin-paths',
      ),
    );
    assert.equal(d.allowed, true);
  });

  it('allows every listed read-only subcommand', () => {
    for (const sub of ['ls-files', 'hash-object', 'cat-file', 'rev-parse', 'rev-list', 'check-attr']) {
      assert.equal(decide(safeGit(sub)).allowed, true, sub);
    }
  });

  it('allows config only in the read form --name-only --get-regexp <pattern>', () => {
    assert.equal(decide(safeGit('config', '--name-only', '--get-regexp', '^filter\\.')).allowed, true);
  });

  it('allows ls-tree with its ordinary read arguments (command-runner amendment 2026-10-16)', () => {
    for (const rest of [['-r', '-z', 'HEAD'], ['-r', '-z', '--full-tree', 'HEAD'], ['-r', '-z', '--name-only', 'HEAD'], []]) {
      assert.deepEqual(decide(safeGit('ls-tree', ...rest)), { allowed: true, via: 'builtin', builtinId: 'git' }, rest.join(' '));
    }
  });

  it('allows every option Source Tree and gitSpec send, per subcommand (WR-11)', () => {
    const shapes: ReadonlyArray<readonly string[]> = [
      ['ls-files', '-z', '-s'],
      ['ls-files', '-z', '--others', '--exclude-standard'],
      ['ls-files', '-z', '--others', '--exclude-standard', '--exclude', 'node_modules/', '--exclude', '*.min.js'],
      ['ls-files', '-z', '--cached', '--ignored', '--exclude', 'coverage/'],
      ['ls-files', '-z', '--others', '--exclude-per-directory=.atlasignore', '--exclude', 'dist/'],
      ['hash-object', '--stdin-paths'],
      ['check-attr', '-z', '--stdin', 'filter', 'text', 'eol'],
      ['check-attr', '-a', 'a.txt'],
      ['cat-file', '-e', 'a'.repeat(40)],
      ['cat-file', 'blob', 'HEAD:a.txt'],
      ['cat-file', '--batch'],
      ['cat-file', '--batch-check'],
      ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'],
      ['rev-parse', '--git-common-dir'],
      ['ls-tree', '-r', '-z', '--full-tree', 'HEAD'],
      ['rev-list', '--max-parents=0', 'HEAD'],
    ];
    for (const shape of shapes) assert.equal(decide(safeGit(...shape)).allowed, true, shape.join(' '));
  });

  it('ls-files --cached is allowed (plan 02-46: the one pathspec-free listing of the ignore check)', () => {
    // Byte for byte the argv real.ts hands to gitSpec: no pathspec, nothing after the fixed options.
    assert.deepEqual(decide(safeGit('ls-files', '-z', '--cached', '--others', '--exclude-standard')), {
      allowed: true,
      via: 'builtin',
      builtinId: 'git',
    });
  });

  it('allows worktree only in the exact read form list --porcelain -z (command-runner amendment 2026-10-16)', () => {
    assert.deepEqual(decide(safeGit('worktree', 'list', '--porcelain', '-z')), { allowed: true, via: 'builtin', builtinId: 'git' });
  });

  it('allows git --version with no overrides and no environment', () => {
    assert.equal(decide({ executable: 'git', args: ['--version'], builtinId: 'git', env: {} }).allowed, true);
  });
});

describe('decide: git denials', () => {
  const denied: Array<[string, CommandSpec]> = [
    ['status is not an allowed subcommand', safeGit('status')],
    ['push is not an allowed subcommand', safeGit('push', 'origin', 'main')],
    ['config --global is not the read form', safeGit('config', '--global', 'user.name', 'x')],
    ['config writes are not the read form', safeGit('config', 'core.editor', 'vim')],
    ['config --get-regexp without --name-only is not the read form', safeGit('config', '--get-regexp', 'x')],
    ['config with trailing arguments is not the read form', safeGit('config', '--name-only', '--get-regexp', 'x', 'y')],
    ['alias via -c alias.x=!sh', safeGit('-c', 'alias.x=!sh', 'ls-files')],
    ['core.sshCommand via -c', safeGit('-c', 'core.sshCommand=x', 'ls-files')],
    ['core.fsmonitor set to a script path', safeGit('-c', 'core.fsmonitor=/tmp/evil', 'ls-files')],
    ['core.hooksPath pointing at a directory', safeGit('-c', 'core.hooksPath=/tmp/hooks', 'ls-files')],
    ['a filter clean command that is not empty', safeGit('-c', 'filter.x.clean=sh -c evil', 'hash-object')],
    ['a -c without key=value', safeGit('-c', 'core.fsmonitor', 'ls-files')],
    ['a -c with a missing argument', safeGit('-c')],
    ['a -C with a missing argument', safeGit('-C')],
    ['an attached -c form', safeGit('-ccore.fsmonitor=false', 'ls-files')],
    ['--exec-path as a global option', safeGit('--exec-path=/tmp/x', 'ls-files')],
    ['--git-dir as a global option', safeGit('--git-dir=/tmp/x', 'ls-files')],
    ['--version with extra arguments', git('--version', 'x')],
    ['-C then --version', git('-C', '/r', '--version')],
    ['no subcommand at all', git()],
    ['cat-file --textconv runs repo-configured drivers', safeGit('cat-file', '--textconv', 'HEAD:a')],
    ['cat-file --filters runs repo-configured drivers', safeGit('cat-file', '--filters', 'HEAD:a')],
    ['hash-object -w writes to the object database', safeGit('hash-object', '-w', 'a')],
    ['--help opens a pager', safeGit('rev-parse', '--help')],
    ['ls-tree --help opens a pager', safeGit('ls-tree', '--help')],
    ['worktree add creates a worktree', safeGit('worktree', 'add', 'x')],
    ['worktree add with a branch creates a worktree', safeGit('worktree', 'add', '-b', 'b', 'x')],
    ['worktree remove deletes a worktree', safeGit('worktree', 'remove', 'x')],
    ['worktree prune writes to the repository', safeGit('worktree', 'prune')],
    ['worktree lock writes to the repository', safeGit('worktree', 'lock', 'x')],
    ['worktree list without --porcelain is not the read form', safeGit('worktree', 'list')],
    ['worktree list --porcelain without -z is not the read form', safeGit('worktree', 'list', '--porcelain')],
    ['worktree list -z --porcelain is not the read form (order is fixed)', safeGit('worktree', 'list', '-z', '--porcelain')],
    ['worktree list --porcelain -z with an extra argument', safeGit('worktree', 'list', '--porcelain', '-z', 'extra')],
    ['worktree with no arguments', safeGit('worktree')],
    ['worktree list with a different second word', safeGit('worktree', 'lis', '--porcelain', '-z')],
  ];
  const allowlistDenied: Array<[string, CommandSpec]> = [
    ['bundled short option: hash-object -wt blob x', safeGit('hash-object', '-wt', 'blob', 'x')],
    ['bundled short option: hash-object -tw blob x', safeGit('hash-object', '-tw', 'blob', 'x')],
    ['hash-object -w --stdin-paths', safeGit('hash-object', '-w', '--stdin-paths')],
    ['hash-object --stdin-paths -w (late write option)', safeGit('hash-object', '--stdin-paths', '-w')],
    ['abbreviated long option: cat-file --textc x', safeGit('cat-file', '--textc', 'x')],
    ['abbreviated long option: cat-file --filt x', safeGit('cat-file', '--filt', 'x')],
    ['cat-file --textconv x', safeGit('cat-file', '--textconv', 'x')],
    ['cat-file --filters x', safeGit('cat-file', '--filters', 'x')],
    ['ls-files --help', safeGit('ls-files', '--help')],
    // Changed on purpose by quick task 261021-re7: `--ignored` is now one of the three added ls-files tokens, so the neighbour here is `--deleted`.
    ['an extra option on an allowed shape: ls-files --deleted', safeGit('ls-files', '-z', '--others', '--exclude-standard', '--deleted')],
    ['rev-list --max-parents=1 (value outside the set)', safeGit('rev-list', '--max-parents=1', 'HEAD')],
    ['rev-list --max-parents without the value', safeGit('rev-list', '--max-parents', 'HEAD')],
    ['an extra rev-parse option: --show-toplevel', safeGit('rev-parse', '--git-common-dir', '--show-toplevel')],
    ['option of another subcommand: ls-tree --stdin-paths', safeGit('ls-tree', '--stdin-paths')],
    ['option of another subcommand: cat-file --git-common-dir', safeGit('cat-file', '--git-common-dir')],
    ['-- after an allowed option', safeGit('ls-tree', '-r', 'HEAD', '--', 'src')],
    ['-- as the first argument', safeGit('cat-file', '--', '-e')],
    ['a lone dash', safeGit('cat-file', '-')],
  ];
  for (const [name, spec] of allowlistDenied) {
    it(`denies ${name}`, () => {
      assertDenied(decide(spec));
    });
  }

  it('ls-files short forms and pathspec options are denied', () => {
    const listing = ['-z', '--cached', '--others', '--exclude-standard'];
    const cases: Array<[string, CommandSpec]> = [
      ['-c in place of --cached', safeGit('ls-files', '-z', '-c', '--others', '--exclude-standard')],
      ['-o in place of --others', safeGit('ls-files', '-z', '--cached', '-o', '--exclude-standard')],
      ['the bundled short form -co', safeGit('ls-files', '-z', '-co', '--exclude-standard')],
      ['the bundled short form -zco', safeGit('ls-files', '-zco', '--exclude-standard')],
      ['--pathspec-from-file=-', safeGit('ls-files', ...listing, '--pathspec-from-file=-')],
      ['--pathspec-from-file=somefile', safeGit('ls-files', ...listing, '--pathspec-from-file=somefile')],
      ['--pathspec-file-nul', safeGit('ls-files', ...listing, '--pathspec-file-nul')],
      ['-- after the listing options', safeGit('ls-files', ...listing, '--', 'src/a.ts')],
      ['-- before the listing options', safeGit('ls-files', '--', ...listing)],
      ['a lone -- as the only argument', safeGit('ls-files', '--')],
      ['the neighbouring option --directory', safeGit('ls-files', ...listing, '--directory')],
      ['the neighbouring option --recurse-submodules', safeGit('ls-files', ...listing, '--recurse-submodules')],
      ['the neighbouring option --modified', safeGit('ls-files', ...listing, '--modified')],
      ['the neighbouring option --deleted', safeGit('ls-files', ...listing, '--deleted')],
      ['the neighbouring option --error-unmatch', safeGit('ls-files', ...listing, '--error-unmatch')],
      ['the neighbouring option --format=%(path)', safeGit('ls-files', ...listing, '--format=%(path)')],
      ['an abbreviated long option --cache', safeGit('ls-files', '-z', '--cache', '--others', '--exclude-standard')],
    ];
    for (const [name, spec] of cases) assert.equal(decide(spec).allowed, false, name);
    // The global pathspec options, both before the three required overrides and after them.
    for (const option of ['--literal-pathspecs', '--glob-pathspecs', '--noglob-pathspecs', '--icase-pathspecs']) {
      const lead: CommandSpec = {
        executable: 'git',
        args: ['-C', '/some/repo', option, ...SAFE_OVERRIDES, 'ls-files', ...listing],
        builtinId: 'git',
        env: { ...PINNED_ENV },
      };
      assert.equal(decide(lead).allowed, false, `${option} before the overrides`);
      assert.equal(decide(safeGit(option, 'ls-files', ...listing)).allowed, false, `${option} after the overrides`);
    }
  });

  it('--cached is an ls-files option only: hash-object, check-attr, rev-parse and cat-file deny it', () => {
    for (const rest of [['hash-object', '--cached'], ['check-attr', '--cached', 'a.txt'], ['rev-parse', '--cached'], ['cat-file', '--cached', 'x']]) {
      assertDenied(decide(safeGit(...rest)));
    }
  });

  it('denies a bundled short option, an abbreviated long option and an option of another subcommand with the denial diagnostic', () => {
    for (const rest of [['hash-object', '-wt', 'blob', 'x'], ['cat-file', '--textc', 'x'], ['ls-tree', '--stdin-paths']]) {
      const d = decide(safeGit(...rest));
      assertDenied(d);
      assert.equal(d.diagnostic.code, 'command_denied');
    }
  });

  for (const [name, spec] of denied) {
    it(`denies ${name}`, () => {
      assertDenied(decide(spec));
    });
  }

  const missingOverride: Array<[string, CommandSpec]> = [
    ['core.fsmonitor override is missing', withoutOverride('core.fsmonitor', 'ls-files')],
    ['core.hooksPath override is missing', withoutOverride('core.hooksPath', 'ls-files')],
    ['core.quotepath override is missing', withoutOverride('core.quotepath', 'ls-files')],
    ['core.fsmonitor override is missing from an ls-tree', withoutOverride('core.fsmonitor', 'ls-tree', '-r', 'HEAD')],
    ['core.hooksPath override is missing from an ls-tree', withoutOverride('core.hooksPath', 'ls-tree', '-r', 'HEAD')],
    ['core.quotepath override is missing from an ls-tree', withoutOverride('core.quotepath', 'ls-tree', '-r', 'HEAD')],
    ['core.fsmonitor override is missing from a worktree list', withoutOverride('core.fsmonitor', 'worktree', 'list', '--porcelain', '-z')],
    ['core.hooksPath override is missing from a worktree list', withoutOverride('core.hooksPath', 'worktree', 'list', '--porcelain', '-z')],
    ['core.quotepath override is missing from a worktree list', withoutOverride('core.quotepath', 'worktree', 'list', '--porcelain', '-z')],
  ];
  for (const [name, spec] of missingOverride) {
    it(`denies a spec when the ${name}`, () => {
      assertDenied(decide(spec));
    });
  }

  const badEnv: Array<[string, CommandSpec]> = [
    ['GIT_OPTIONAL_LOCKS is missing', withEnv('GIT_OPTIONAL_LOCKS', undefined, 'ls-files')],
    ['GIT_OPTIONAL_LOCKS is not 0', withEnv('GIT_OPTIONAL_LOCKS', '1', 'ls-files')],
    ['GIT_TERMINAL_PROMPT is missing', withEnv('GIT_TERMINAL_PROMPT', undefined, 'ls-files')],
    ['GIT_TERMINAL_PROMPT is not 0', withEnv('GIT_TERMINAL_PROMPT', '1', 'ls-files')],
    ['GIT_NO_LAZY_FETCH is missing', withEnv('GIT_NO_LAZY_FETCH', undefined, 'cat-file', '-e', 'a')],
    ['GIT_NO_LAZY_FETCH is not 1', withEnv('GIT_NO_LAZY_FETCH', '0', 'cat-file', '-e', 'a')],
    ['GIT_ALLOW_PROTOCOL is missing', withEnv('GIT_ALLOW_PROTOCOL', undefined, 'cat-file', '-e', 'a')],
    ['GIT_ALLOW_PROTOCOL is file', withEnv('GIT_ALLOW_PROTOCOL', 'file', 'cat-file', '-e', 'a')],
    ['GIT_ALLOW_PROTOCOL is ssh', withEnv('GIT_ALLOW_PROTOCOL', 'ssh', 'cat-file', '-e', 'a')],
    ['GIT_OPTIONAL_LOCKS is missing from an ls-tree', withEnv('GIT_OPTIONAL_LOCKS', undefined, 'ls-tree', '-r', 'HEAD')],
    ['GIT_NO_LAZY_FETCH is missing from an ls-tree', withEnv('GIT_NO_LAZY_FETCH', undefined, 'ls-tree', '-r', 'HEAD')],
    ['GIT_ALLOW_PROTOCOL is file on an ls-tree', withEnv('GIT_ALLOW_PROTOCOL', 'file', 'ls-tree', '-r', 'HEAD')],
    ['GIT_OPTIONAL_LOCKS is missing from a worktree list', withEnv('GIT_OPTIONAL_LOCKS', undefined, 'worktree', 'list', '--porcelain', '-z')],
    ['GIT_TERMINAL_PROMPT is not 0 on a worktree list', withEnv('GIT_TERMINAL_PROMPT', '1', 'worktree', 'list', '--porcelain', '-z')],
    ['GIT_NO_LAZY_FETCH is missing from a worktree list', withEnv('GIT_NO_LAZY_FETCH', undefined, 'worktree', 'list', '--porcelain', '-z')],
    ['GIT_ALLOW_PROTOCOL is ssh on a worktree list', withEnv('GIT_ALLOW_PROTOCOL', 'ssh', 'worktree', 'list', '--porcelain', '-z')],
  ];
  for (const [name, spec] of badEnv) {
    it(`denies a spec when ${name}`, () => {
      assertDenied(decide(spec));
    });
  }

  it('denies a spec with no env at all, even with every override present', () => {
    const { env: _env, ...noEnv } = safeGit('ls-files');
    assertDenied(decide(noEnv));
  });

  it('denies an ls-tree and a worktree list with no env at all, even with every override present', () => {
    for (const sub of [['ls-tree', '-r', 'HEAD'], ['worktree', 'list', '--porcelain', '-z']]) {
      const { env: _env, ...noEnv } = safeGit(...sub);
      assertDenied(decide(noEnv));
    }
  });

  it('denies a missing-override or missing-env spec with code command_denied, starting nothing, naming permissions.commands', () => {
    for (const spec of [withoutOverride('core.hooksPath', 'ls-files'), withEnv('GIT_NO_LAZY_FETCH', undefined, 'ls-files')]) {
      const d = decide(spec);
      assertDenied(d);
      assert.equal(d.diagnostic.code, 'command_denied');
      assert.ok(d.diagnostic.message.includes('permissions.commands'), d.diagnostic.message);
      assert.ok(d.diagnostic.message.includes('was not started'), d.diagnostic.message);
    }
  });

  it('denies a non-git executable', () => {
    assertDenied(decide({ executable: 'sh', args: ['-c', 'id'] }));
  });

  it('denies a denied builtinId mismatch: builtinId git with an executable that is not git', () => {
    const d = decide({ executable: 'sh', args: ['--version'], builtinId: 'git' });
    assertDenied(d);
  });

  it('denies an absolute path to git as a built-in (the built-in is the bare name git)', () => {
    assertDenied(decide({ executable: '/tmp/git', args: ['--version'], builtinId: 'git' }));
  });

  it('denies an unknown builtinId even when the arguments look harmless', () => {
    assertDenied(decide({ executable: 'git', args: ['--version'], builtinId: 'svn' }));
  });

  it('denial message names the command and the permissions.commands key', () => {
    const d = decide(git('status', '--short'));
    assertDenied(d);
    assert.equal(d.diagnostic.code, 'command_denied');
    assert.equal(d.diagnostic.severity, 'error');
    assert.ok(d.diagnostic.message.includes('git status --short'), d.diagnostic.message);
    assert.ok(d.diagnostic.message.includes('permissions.commands'), d.diagnostic.message);
    assert.ok(d.diagnostic.message.includes('~/.config/gsd-atlas/config.json'), d.diagnostic.message);
    assert.ok(d.diagnostic.message.includes('was not started'), d.diagnostic.message);
  });
});

/** A safe git spec whose env also carries the given GIT_CONFIG_* variables (verbatim, so malformed shapes can be built). */
const withChannel = (channel: Record<string, string>, ...args: string[]): CommandSpec => ({
  ...safeGit(...args),
  env: { ...PINNED_ENV, ...channel },
});
/** A well-formed channel for `entries` [key, value]. */
const channelOf = (entries: ReadonlyArray<readonly [string, string]>): Record<string, string> => {
  const out: Record<string, string> = { GIT_CONFIG_COUNT: String(entries.length) };
  entries.forEach(([k, v], i) => {
    out[`GIT_CONFIG_KEY_${String(i)}`] = k;
    out[`GIT_CONFIG_VALUE_${String(i)}`] = v;
  });
  return out;
};
const driverEntries = (name: string): Array<readonly [string, string]> => [
  [`filter.${name}.clean`, ''],
  [`filter.${name}.smudge`, ''],
  [`filter.${name}.process`, ''],
  [`filter.${name}.required`, 'false'],
];

describe('decide: the GIT_CONFIG_COUNT/KEY_n/VALUE_n env channel (CR-02, T-01-48)', () => {
  it('allows a neutralisation overlay for names containing "=", ".", spaces, a quote, and the empty name', () => {
    for (const name of ['evil', 'a=b', 'a=b=c', 'my.driver', 'Mixed Case', 'x"y', '']) {
      const d = decide(withChannel(channelOf(driverEntries(name)), 'hash-object', '--stdin-paths'));
      assert.equal(d.allowed, true, JSON.stringify(name));
    }
  });

  it('allows names the shared rule carries: 1024 code units, a non-ASCII letter, an emoji, a tab, a leading and a trailing space', () => {
    for (const name of ['x'.repeat(1024), 'café', '\u{1F600}', 'a\tb', ' lead', 'trail ']) {
      for (const sub of [['hash-object', '--stdin-paths'], ['ls-files'], ['config', '--name-only', '--get-regexp', '^filter\\.']]) {
        const d = decide(withChannel(channelOf(driverEntries(name)), ...sub));
        assert.equal(d.allowed, true, `${JSON.stringify(name).slice(0, 30)} ${sub[0] as string}`);
      }
    }
  });

  it('denies names the shared rule refuses (U+FFFD, an unpaired surrogate, 1025 code units) for hash-object, ls-files and the config read (WR-01)', () => {
    for (const name of ['a�b', 'a\uD800b', 'a\uDC00b', 'x'.repeat(1025)]) {
      for (const sub of [['hash-object', '--stdin-paths'], ['ls-files'], ['config', '--name-only', '--get-regexp', '^filter\\.']]) {
        const d = decide(withChannel(channelOf(driverEntries(name)), ...sub));
        assertDenied(d);
        assert.equal(d.diagnostic.code, 'command_denied');
        assert.ok(d.diagnostic.message.includes('permissions.commands'), d.diagnostic.message);
      }
    }
  });

  it('allows required=false and required empty, and several drivers at once', () => {
    assert.equal(decide(withChannel(channelOf([['filter.x.required', '']]), 'ls-files')).allowed, true);
    assert.equal(decide(withChannel(channelOf([...driverEntries('a'), ...driverEntries('b=c')]), 'ls-files')).allowed, true);
  });

  it('allows GIT_CONFIG_COUNT 0, and no GIT_CONFIG_* entry at all', () => {
    assert.equal(decide(withChannel({ GIT_CONFIG_COUNT: '0' }, 'ls-files')).allowed, true);
    assert.equal(decide(safeGit('ls-files')).allowed, true);
  });

  it('does not touch GIT_CONFIG_GLOBAL, GIT_CONFIG_SYSTEM and GIT_CONFIG_NOSYSTEM', () => {
    const env = { ...channelOf(driverEntries('x')), GIT_CONFIG_GLOBAL: '/e', GIT_CONFIG_SYSTEM: '/e', GIT_CONFIG_NOSYSTEM: '1' };
    assert.equal(decide(withChannel(env, 'ls-files')).allowed, true);
  });

  const good = channelOf([['filter.x.clean', '']]);
  const bad: Array<[string, Record<string, string>]> = [
    ["GIT_CONFIG_COUNT '01'", { ...good, GIT_CONFIG_COUNT: '01' }],
    ["GIT_CONFIG_COUNT '+1'", { ...good, GIT_CONFIG_COUNT: '+1' }],
    ["GIT_CONFIG_COUNT '-1'", { ...good, GIT_CONFIG_COUNT: '-1' }],
    ["GIT_CONFIG_COUNT '1e1'", { ...good, GIT_CONFIG_COUNT: '1e1' }],
    ["GIT_CONFIG_COUNT ' 2'", { ...good, GIT_CONFIG_COUNT: ' 2' }],
    ["GIT_CONFIG_COUNT ''", { ...good, GIT_CONFIG_COUNT: '' }],
    ['GIT_CONFIG_COUNT non-numeric', { ...good, GIT_CONFIG_COUNT: 'many' }],
    ['GIT_CONFIG_COUNT larger than the entries present', { ...good, GIT_CONFIG_COUNT: '2' }],
    ['a huge GIT_CONFIG_COUNT with no entries', { GIT_CONFIG_COUNT: '99999999999999999999' }],
    ['a stray GIT_CONFIG_KEY_5 and GIT_CONFIG_VALUE_5 with count 1', { ...good, GIT_CONFIG_KEY_5: 'filter.y.clean', GIT_CONFIG_VALUE_5: '' }],
    ['GIT_CONFIG_KEY_0 without GIT_CONFIG_VALUE_0', { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'filter.x.clean' }],
    ['GIT_CONFIG_VALUE_0 without GIT_CONFIG_KEY_0', { GIT_CONFIG_COUNT: '1', GIT_CONFIG_VALUE_0: '' }],
    ['GIT_CONFIG_KEY_ and GIT_CONFIG_VALUE_ entries without GIT_CONFIG_COUNT', { GIT_CONFIG_KEY_0: 'filter.x.clean', GIT_CONFIG_VALUE_0: '' }],
    ['core.sshCommand through GIT_CONFIG_KEY_0', channelOf([['core.sshCommand', '']])],
    ['alias.x through GIT_CONFIG_KEY_0', channelOf([['alias.x', '!sh']])],
    ['core.fsmonitor through GIT_CONFIG_KEY_0', channelOf([['core.fsmonitor', 'false']])],
    ['core.hooksPath through GIT_CONFIG_KEY_0', channelOf([['core.hooksPath', '/dev/null']])],
    ['an unknown filter variable filter.x.foo', channelOf([['filter.x.foo', '']])],
    ['a non-empty filter.x.clean value (sh -c evil)', channelOf([['filter.x.clean', 'sh -c evil']])],
    ['filter.x.required with value true', channelOf([['filter.x.required', 'true']])],
    ['a driver name containing a newline', channelOf([['filter.a\nb.clean', '']])],
    ['a driver name containing a carriage return', channelOf([['filter.a\rb.clean', '']])],
    ['a driver name containing NUL', channelOf([['filter.a\0b.clean', '']])],
    ['GIT_CONFIG_PARAMETERS present', { ...good, GIT_CONFIG_PARAMETERS: "'core.sshcommand=evil'" }],
    ['GIT_CONFIG_PARAMETERS present alone', { GIT_CONFIG_PARAMETERS: "'core.sshcommand=evil'" }],
    ['a lower-case git_config_count', { ...good, git_config_count: '1' }],
    ['a lower-case git_config_key_0', { ...good, git_config_key_0: 'core.sshCommand' }],
    ['an upper-case-index variant GIT_CONFIG_KEY_00', { ...good, GIT_CONFIG_KEY_00: 'core.sshCommand', GIT_CONFIG_VALUE_00: '' }],
  ];
  for (const [name, channel] of bad) {
    it(`denies ${name}`, () => {
      const d = decide(withChannel(channel, 'hash-object', '--stdin-paths'));
      assertDenied(d);
      assert.equal(d.diagnostic.code, 'command_denied');
      assert.ok(d.diagnostic.message.includes('permissions.commands'), d.diagnostic.message);
    });
  }

  it('applies the channel check to every git built-in subcommand, including config', () => {
    for (const sub of [['ls-files'], ['cat-file', '-e', 'a'], ['config', '--name-only', '--get-regexp', '^filter\\.']]) {
      assertDenied(decide(withChannel(channelOf([['core.sshCommand', '']]), ...sub)));
    }
  });

  it('does not stall on a huge declared count', () => {
    const started = Date.now();
    assertDenied(decide(withChannel({ GIT_CONFIG_COUNT: '9'.repeat(400) }, 'ls-files')));
    assert.ok(Date.now() - started < 1000);
  });
});

describe('decide: user permissions', () => {
  const tool = process.execPath;
  const user: UserPermissions = { allow: [{ repo: '/repo/a', executable: tool }] };
  const spec: CommandSpec = { executable: tool, args: ['-e', '1'] };

  it('allows exactly that executable for that repo', () => {
    assert.deepEqual(decide(spec, { repo: '/repo/a' }, user), { allowed: true, via: 'user' });
  });

  it('denies it for another repo', () => {
    assertDenied(decide(spec, { repo: '/repo/b' }, user));
  });

  it('denies it when the context names no repo', () => {
    assertDenied(decide(spec, {}, user));
    assertDenied(decide(spec, undefined, user));
  });

  it('denies a different executable for the same repo', () => {
    assertDenied(decide({ executable: '/bin/other', args: [] }, { repo: '/repo/a' }, user));
  });

  it('nothing outside the built-ins is allowed when no user argument is given', () => {
    assertDenied(decide(spec, { repo: '/repo/a' }));
    assertDenied(decide(spec, { repo: '/repo/a' }, { allow: [] }));
  });

  it('honours argsPrefix', () => {
    const scoped: UserPermissions = { allow: [{ repo: '/repo/a', executable: tool, argsPrefix: ['-e'] }] };
    assert.equal(decide(spec, { repo: '/repo/a' }, scoped).allowed, true);
    assertDenied(decide({ executable: tool, args: ['--inspect'] }, { repo: '/repo/a' }, scoped));
    assertDenied(decide({ executable: tool, args: [] }, { repo: '/repo/a' }, scoped));
  });

  it('a user entry does not widen the git built-in', () => {
    const d = decide(safeGit('push'), { repo: '/repo/a' }, user);
    assertDenied(d);
  });

  it('has no parameter through which repo data can grant permission', () => {
    // decide takes (spec, ctx, user). Anything repo-supplied that rides along on spec or ctx is ignored.
    const sneaky = { executable: tool, args: [], permissions: { commands: [tool] } } as unknown as CommandSpec;
    assertDenied(decide(sneaky, { repo: '/repo/a', permissions: { commands: [tool] } } as never));
    assert.equal(decide.length <= 3, true);
  });
});

describe('decide: exact-argv approvals by command hash (D-15)', () => {
  const tool = process.execPath;
  const repo = path.resolve(os.tmpdir(), 'ga-approval-repo');
  const other = path.resolve(os.tmpdir(), 'ga-approval-other');
  const spec: CommandSpec = { executable: tool, args: ['-e', 'process.stdout.write("ok")'] };
  const hash = commandHash(spec, repo) as string;
  const hashed = (extra: Record<string, unknown> = {}): UserPermissions => ({
    allow: [{ repo, executable: tool, sha256: hash, ...extra }],
  });

  it('allows the exact command the hash was computed for', () => {
    assert.deepEqual(decide(spec, { repo }, hashed()), { allowed: true, via: 'user' });
  });

  it('denies a changed argument, an added argument and a changed executable', () => {
    assertDenied(decide({ ...spec, args: ['-e', 'process.stdout.write("no")'] }, { repo }, hashed()));
    assertDenied(decide({ ...spec, args: [...spec.args, '--extra'] }, { repo }, hashed()));
    assertDenied(decide({ executable: '/bin/other', args: [...spec.args] }, { repo }, hashed()));
  });

  it('denies the same command from a different directory inside the repository', () => {
    assertDenied(decide({ ...spec, cwd: path.join(repo, 'sub') }, { repo }, hashed()));
  });

  it('treats an undefined cwd and the repository root alike', () => {
    assert.equal(decide({ ...spec, cwd: repo }, { repo }, hashed()).allowed, true);
  });

  it('denies a cwd outside the repository, which has no valid hash', () => {
    assertDenied(decide({ ...spec, cwd: path.resolve(os.tmpdir(), 'elsewhere') }, { repo }, hashed()));
  });

  it('denies the entry under a different repository in the run context', () => {
    assertDenied(decide(spec, { repo: other }, hashed()));
  });

  it('compares the repository path literally: an alias of the real path does not match (approval is tied to one location)', () => {
    const alias = path.resolve(os.tmpdir(), 'ga-approval-alias');
    assertDenied(decide(spec, { repo: alias }, hashed()));
  });

  it('an entry without sha256 still matches by executable (and prefix) as before', () => {
    const plain: UserPermissions = { allow: [{ repo, executable: tool }] };
    assert.equal(decide(spec, { repo }, plain).allowed, true);
    assert.equal(decide({ ...spec, cwd: path.join(repo, 'sub') }, { repo }, plain).allowed, true);
    const prefixed: UserPermissions = { allow: [{ repo, executable: tool, argsPrefix: ['-e'] }] };
    assert.equal(decide(spec, { repo }, prefixed).allowed, true);
  });

  it('an entry with both argsPrefix and sha256 requires both', () => {
    assert.equal(decide(spec, { repo }, hashed({ argsPrefix: ['-e'] })).allowed, true);
    assertDenied(decide(spec, { repo }, hashed({ argsPrefix: ['--inspect'] })));
    // the prefix matches, the hash does not
    assertDenied(decide({ ...spec, args: ['-e', 'other'] }, { repo }, hashed({ argsPrefix: ['-e'] })));
  });

  it('the hash can only narrow: it never allows what the unhashed entry denies', () => {
    const wrongExecutable: UserPermissions = { allow: [{ repo, executable: '/bin/other', sha256: hash }] };
    assertDenied(decide(spec, { repo }, wrongExecutable));
    const wrongHash: UserPermissions = { allow: [{ repo, executable: tool, sha256: 'a'.repeat(64) }] };
    assertDenied(decide(spec, { repo }, wrongHash));
  });

  it('a hashed entry for git allows exactly that argv and nothing wider', () => {
    const gitHash = commandHash({ executable: 'git', args: ['push'] }, repo) as string;
    const user: UserPermissions = { allow: [{ repo, executable: 'git', sha256: gitHash }] };
    // Allowed only because the user approved this exact argv; the built-in table is unchanged.
    assert.equal(decide({ executable: 'git', args: ['push'] }, { repo }, user).allowed, true);
    assertDenied(decide({ executable: 'git', args: ['push', '--force'] }, { repo }, user));
  });

  it('decide.ts reads no file: it imports no fs module and uses commandHash', () => {
    const text = fs.readFileSync(new URL('./decide.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(text, /from\s+['"](?:node:)?fs(?:\/promises)?['"]/);
    assert.doesNotMatch(text, /require\(\s*['"](?:node:)?fs/);
    assert.ok(text.includes('commandHash'));
    const hashText = fs.readFileSync(new URL('./hash.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(hashText, /from\s+['"](?:node:)?fs(?:\/promises)?['"]/);
  });
});

describe('real runner: an approval binds to one exact command (D-15)', () => {
  const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
  const tool = process.execPath;
  const repo = path.resolve(os.tmpdir(), 'ga-approval-repo');
  const spec: CommandSpec = { executable: tool, args: ['-e', 'process.stdout.write("ok")'] };
  const sha256 = commandHash(spec, repo) as string;
  const runner = createRealRunner({ user: { allow: [{ repo, executable: tool, sha256 }] } });

  it('runs exactly the approved command and returns its output', async () => {
    const result = await runner.run(spec, { repo });
    assert.equal(result.ok, true, JSON.stringify(result.denied ?? result.spawnError));
    assert.equal(text(result.stdout), 'ok');
  });

  it('denies one changed argument and starts nothing', async () => {
    const result = await runner.run({ ...spec, args: ['-e', 'process.stdout.write("changed")'] }, { repo });
    assert.equal(result.ok, false);
    assert.equal(result.denied?.code, 'command_denied');
    assert.equal(result.exitCode, null);
    assert.equal(text(result.stdout), '');
  });

  it('denies the same command from a sub-directory', async () => {
    const result = await runner.run({ ...spec, cwd: path.join(repo, 'sub') }, { repo });
    assert.equal(result.denied?.code, 'command_denied');
  });

  it('denies the same entry under a different run-context repository', async () => {
    const result = await runner.run(spec, { repo: path.resolve(os.tmpdir(), 'ga-approval-other') });
    assert.equal(result.denied?.code, 'command_denied');
  });
});

describe('decide: the injected built-in shape table (plan 03-19)', () => {
  const shape: BuiltinShape = {
    id: 'typescript-resolver',
    executable: process.execPath,
    args: [{ literal: '--flag' }],
    env: {},
  };
  const claimed: CommandSpec = { executable: process.execPath, args: ['--flag'], builtinId: 'typescript-resolver' };

  it('a shape is consulted only when the spec claims its id', () => {
    assert.equal(decide(claimed, {}, undefined, [shape]).allowed, true);
    assert.equal(decide({ ...claimed, builtinId: undefined }, {}, undefined, [shape]).allowed, false);
  });

  it('without a table the decision is the one it was before: only git and user permissions allow', () => {
    assert.equal(decide(claimed, {}).allowed, false);
    assert.equal(decide(claimed, {}, undefined, []).allowed, false);
    assert.equal(decide(git('--version')).allowed, true);
  });

  it('a shape is checked after the git built-in and never widens it', () => {
    const gitLike: BuiltinShape = { id: 'git', executable: 'git', args: [{ literal: 'push' }], env: {} };
    assert.equal(decide({ executable: 'git', args: ['push'], builtinId: 'git' }, {}, undefined, [gitLike]).allowed, false);
  });

  it('the table is not remembered between calls', () => {
    assert.equal(decide(claimed, {}, undefined, [shape]).allowed, true);
    assert.equal(decide(claimed, {}).allowed, false);
  });
});

describe('allowAll (test-only)', () => {
  it('allows anything', () => {
    assert.equal(allowAll({ executable: 'whatever', args: [] }, {}).allowed, true);
  });
});

describe('decide: the three ls-files tokens of the index exclusions (quick task 261021-re7, command-runner amendment 2026-10-21)', () => {
  const PER_DIRECTORY = '--exclude-per-directory=.atlasignore';

  it('allows exactly the listing shapes Source Tree sends, defaults as repeated --exclude <pattern> pairs', () => {
    const shapes: ReadonlyArray<readonly string[]> = [
      ['ls-files', '-z', '--others', '--exclude-standard', '--exclude', 'node_modules/', '--exclude', '*.min.js', '--exclude', '.yarn/cache/'],
      ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--exclude', 'dist/'],
      ['ls-files', '-z', '--cached', '--ignored', '--exclude', 'coverage/', '--exclude', '*.egg-info/'],
      ['ls-files', '-z', '--others', PER_DIRECTORY, '--exclude', 'node_modules/'],
      ['ls-files', '-z', '--cached', '--others', PER_DIRECTORY, '--exclude', 'node_modules/'],
      ['ls-files', '-z', '--cached', '--ignored', PER_DIRECTORY, '--exclude', 'coverage/'],
    ];
    for (const shape of shapes) assert.equal(decide(safeGit(...shape)).allowed, true, shape.join(' '));
  });

  it('denies every neighbouring spelling of the three tokens', () => {
    const base = ['ls-files', '-z', '--others'];
    const cases: Array<[string, readonly string[]]> = [
      ['--exclude=<pattern> as one token', [...base, '--exclude=node_modules/']],
      ['-x <pattern>', [...base, '-x', 'node_modules/']],
      ['-x with an attached pattern', [...base, '-xnode_modules/']],
      ['-i for --ignored', ['ls-files', '-z', '--cached', '-i', '--exclude', 'dist/']],
      ['--exclude-from', [...base, '--exclude-from', 'rules.txt']],
      ['--exclude-from=<file>', [...base, '--exclude-from=rules.txt']],
      ['-X <file>', [...base, '-X', 'rules.txt']],
      ['--exclude-per-directory as two tokens', [...base, '--exclude-per-directory', '.atlasignore']],
      ['--exclude-per-directory with another file name', [...base, '--exclude-per-directory=.gitignore']],
      ['--exclude-per-directory with a path', [...base, '--exclude-per-directory=sub/.atlasignore']],
      ['--exclude-per-directory with a parent path', [...base, '--exclude-per-directory=../.atlasignore']],
      ['--exclude-per-directory with a different case', [...base, '--exclude-per-directory=.Atlasignore']],
      ['--exclude-per-directory with a trailing space', [...base, '--exclude-per-directory=.atlasignore ']],
      ['--exclude-per-directory with an empty value', [...base, '--exclude-per-directory=']],
      ['--exclude with no value', [...base, '--exclude']],
      ['--exclude with an empty value', [...base, '--exclude', '']],
      ['--exclude whose value starts with a dash', [...base, '--exclude', '-x']],
      ['--exclude whose value is another allowed option', [...base, '--exclude', '--exclude-standard']],
      ['--exclude whose value is --others', ['ls-files', '-z', '--exclude', '--others']],
      ['--exclude followed by the option --', [...base, '--exclude', '--']],
      ['an abbreviated --exclude-per', [...base, '--exclude-per=.atlasignore']],
      ['an abbreviated --ignore', ['ls-files', '-z', '--cached', '--ignore', '--exclude', 'dist/']],
    ];
    for (const [name, rest] of cases) assertDenied(decide(safeGit(...rest)), name);
  });

  it('denies the three tokens on every other subcommand', () => {
    for (const sub of ['ls-tree', 'hash-object', 'cat-file', 'rev-parse', 'rev-list', 'check-attr']) {
      for (const rest of [['--exclude', 'dist/'], ['--ignored'], [PER_DIRECTORY]]) {
        assertDenied(decide(safeGit(sub, ...rest)), `${sub} ${rest.join(' ')}`);
      }
    }
  });

  it('a pathspec stays impossible beside the new tokens', () => {
    for (const rest of [
      ['ls-files', '-z', '--others', '--exclude', 'dist/', '--', 'src'],
      ['ls-files', '-z', '--others', '--exclude', 'dist/', '--pathspec-from-file=-'],
    ]) {
      assertDenied(decide(safeGit(...rest)), rest.join(' '));
    }
  });
});

describe('decide: the one variable listing (ADR amendment 2026-12-25)', () => {
  it('allows var -l with the overrides and the pinned environment', () => {
    assert.equal(decide(safeGit('var', '-l')).allowed, true);
  });

  it('denies every other form of var, and var -l without an override or a pinned variable', () => {
    for (const args of [['var'], ['var', 'GIT_EDITOR'], ['var', '-l', 'GIT_EDITOR'], ['var', '--list'], ['var', '-l', '-l'], ['var', '-h']]) {
      assertDenied(decide(safeGit(...args)), args.join(' '));
    }
    assertDenied(decide(withoutOverride('core.fsmonitor', 'var', '-l')));
    assertDenied(decide(withEnv('GIT_NO_LAZY_FETCH', undefined, 'var', '-l')));
  });
});
