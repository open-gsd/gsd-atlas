import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import { allowAll, createRealRunner, createRecordingRunner } from '../command-runner/index.ts';
import type { CommandResult, CommandRunner, CommandSpec, RecordedSpec, RecordingRunner } from '../command-runner/index.ts';
import { createTempGitRepo } from '../test-kit/index.ts';
import type { TempGitRepo, TempGitRepoOptions } from '../test-kit/index.ts';
import { createKeptHashes, createSourceTree, SOURCE_TREE_CODES } from './index.ts';
import type { KeptHashes, SnapshotResult, SourceTree } from './index.ts';
import { stampOf } from './real.ts';

const setupRunner = createRealRunner({ decide: allowAll });

/** A memory to which every file written in this test is old. */
const later = (): KeptHashes => createKeptHashes({ now: () => Date.now() + 60_000 });

interface World {
  readonly repo: TempGitRepo;
  readonly recording: RecordingRunner;
  /** The tree that keeps nothing: what every answer is compared with. */
  readonly tree: SourceTree;
  /** One look through `kept`. */
  look(kept: KeptHashes, signal?: AbortSignal): Promise<SnapshotResult>;
  /** The paths git was asked to hash since the last call of this, one list per `hash-object` run. */
  hashed(): string[][];
}

const isHash = (spec: RecordedSpec): boolean => spec.args.includes('hash-object');

async function world(t: TestContext, options: Omit<TempGitRepoOptions, 'runner'>, delegate: CommandRunner = createRealRunner()): Promise<World> {
  const repo = await createTempGitRepo({ runner: setupRunner, ...options });
  t.after(() => repo.cleanup());
  const recording = createRecordingRunner({ delegate });
  const tree = createSourceTree({ runner: recording, repoDir: repo.dir, envOverlay: repo.envOverlay });
  return {
    repo,
    recording,
    tree,
    look: (kept, signal = new AbortController().signal) => tree.during({ signal, kept }).snapshot(repo.dir),
    hashed() {
      const runs = recording.starts.filter(isHash).map((spec) => String(spec.stdin).split('\n').filter((line) => line !== ''));
      recording.reset();
      return runs;
    },
  };
}

/** The look through `kept` says what the tree that keeps nothing says; gives the paths the look had hashed. */
async function agrees(made: World, kept: KeptHashes): Promise<string[]> {
  made.recording.reset();
  const got = await made.look(kept);
  const hashed = made.hashed().flat().sort();
  assert.deepEqual(got, await made.tree.snapshot(made.repo.dir));
  made.recording.reset();
  return hashed;
}

describe('a hash kept from one look to the next (plan 05-69)', () => {
  it('is not worked out again for a file that is unchanged, and is the answer of a call that keeps nothing', async (t) => {
    const made = await world(t, { files: { 'a.ts': 'a\n', 'dir/b.ts': 'b\n', 'gone.ts': 'g\n' } });
    made.repo.write('new.ts', 'n\n');
    fs.rmSync(path.join(made.repo.dir, 'gone.ts'));
    const kept = later();
    assert.deepEqual(await agrees(made, kept), ['a.ts', 'dir/b.ts', 'new.ts']);
    assert.deepEqual(await agrees(made, kept), []);
    assert.equal(kept.size, 3);
  });

  it('serves hashPaths as well as snapshot', async (t) => {
    const made = await world(t, { files: { 'a.ts': 'a\n' } });
    const kept = later();
    await made.look(kept);
    made.hashed();
    const view = made.tree.during({ signal: new AbortController().signal, kept });
    const got = await view.hashPaths(made.repo.dir, ['a.ts']);
    assert.deepEqual(made.hashed(), []);
    assert.deepEqual(got, await made.tree.hashPaths(made.repo.dir, ['a.ts']));
  });

  const CHANGES: ReadonlyArray<readonly [string, (file: string) => void]> = [
    ['other text of the same length with the modification time set back', (file) => {
      const before = fs.statSync(file);
      fs.writeFileSync(file, 'b = 2\n');
      fs.utimesSync(file, before.atime, before.mtime);
    }],
    ['a file of the same length and time put in its place by a rename', (file) => {
      const before = fs.statSync(file);
      fs.writeFileSync(`${file}.next`, 'b = 2\n');
      fs.utimesSync(`${file}.next`, before.atime, before.mtime);
      fs.renameSync(`${file}.next`, file);
    }],
  ];

  for (const [name, change] of CHANGES) {
    it(`is worked out again for ${name}`, async (t) => {
      const made = await world(t, { files: { 'a.ts': 'a = 1\n', 'other.ts': 'o\n' } });
      const kept = later();
      const before = await made.look(kept);
      change(path.join(made.repo.dir, 'a.ts'));
      assert.deepEqual(await agrees(made, kept), ['a.ts']);
      assert.notEqual((await made.look(kept)).files.get('a.ts'), before.files.get('a.ts'));
    });
  }

  it('is not kept for a file changed just before it was read, which a second change could leave looking the same', async (t) => {
    const made = await world(t, { files: { 'a.ts': 'a\n' } });
    const kept = createKeptHashes();
    assert.deepEqual(await agrees(made, kept), ['a.ts']);
    assert.deepEqual(await agrees(made, kept), ['a.ts']);
    assert.equal(kept.size, 0);
  });

  const STAMPS: ReadonlyArray<readonly [string, bigint, bigint, boolean]> = [
    ['FAT counts in 2 s and copies the modification time', 1_700_000_002_000_000_000n, 1_700_000_002_000_000_000n, true],
    ['exFAT counts in 10 ms and copies the modification time', 1_700_000_001_230_000_000n, 1_700_000_001_230_000_000n, true],
    ['a new file on APFS or ext4 has equal times that are not whole', 1_700_000_001_233_999_967n, 1_700_000_001_233_999_967n, false],
    ['a whole modification time was set on a file with a change time of its own', 1_700_000_000_000_000_000n, 1_700_000_001_233_999_967n, false],
    ['two whole times differ', 1_700_000_000_000_000_000n, 1_700_000_002_000_000_000n, false],
  ];

  for (const [name, mtimeNs, ctimeNs, unsure] of STAMPS) {
    it(`${unsure ? 'is not' : 'is'} kept when ${name}`, () => {
      const stats = { size: 6n, mtimeNs, ctimeNs, ino: 7n, dev: 1n } as fs.BigIntStats;
      assert.equal(stampOf(stats, 1_800_000_000_000).unsure, unsure);
    });
  }

  it('stays when a branch or a remote is configured, as by a push -u or a checkout --track', async (t) => {
    const made = await world(t, { files: { 'a.ts': 'a\n' } });
    const kept = later();
    await made.look(kept);
    await made.repo.git(['config', 'remote.origin.url', 'https://example.invalid/r.git']);
    await made.repo.git(['config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*']);
    await made.repo.git(['config', 'branch.main.remote', 'origin']);
    await made.repo.git(['config', 'branch.a=b.merge', 'refs/heads/a=b']);
    assert.deepEqual(await agrees(made, kept), []);
    await made.repo.git(['checkout', '-b', 'topic', '--track', 'main']);
    assert.deepEqual(await agrees(made, kept), []);
  });

  it('is worked out again when a line of a value with line breaks, which looks like a branch setting, changes', async (t) => {
    const made = await world(t, { files: { 'a.ts': 'a\n' } });
    await made.repo.git(['config', 'filter.upper.clean', 'cat\nbranch.x.remote=one']);
    const kept = later();
    await made.look(kept);
    assert.deepEqual(await agrees(made, kept), []);
    await made.repo.git(['config', 'filter.upper.clean', 'cat\nbranch.x.remote=two']);
    assert.deepEqual(await agrees(made, kept), ['a.ts']);
  });

  const CRLF = 'one\r\ntwo\r\n';
  const SETTINGS: ReadonlyArray<readonly [string, (repo: TempGitRepo) => Promise<void> | void, readonly string[]]> = [
    ['a line-ending setting of the repository', async (repo) => void (await repo.git(['config', 'core.autocrlf', 'true'])), ['a.txt', 'sub/c.txt', 'top.txt']],
    ['an attribute file at the root', (repo) => repo.write('.gitattributes', '*.txt text eol=lf\n'), ['.gitattributes', 'a.txt', 'sub/c.txt', 'top.txt']],
    ['an attribute file of one directory', (repo) => repo.write('sub/.gitattributes', '*.txt text eol=lf\n'), ['sub/.gitattributes', 'sub/c.txt']],
    ["the repository's own attribute file under .git", (repo) => {
      fs.mkdirSync(path.join(repo.dir, '.git', 'info'), { recursive: true });
      fs.writeFileSync(path.join(repo.dir, '.git', 'info', 'attributes'), '*.txt text eol=lf\n');
    }, ['a.txt', 'sub/c.txt', 'top.txt']],
    ["the user's attribute file", async (repo) => {
      const file = path.join(repo.envOverlay['HOME'] as string, 'attributes-of-the-user');
      fs.writeFileSync(file, '*.txt text eol=lf\n');
      await repo.git(['config', 'core.attributesFile', file]);
    }, ['a.txt', 'sub/c.txt', 'top.txt']],
    ['a filter', async (repo) => void (await repo.git(['config', 'filter.upper.clean', 'tr a-z A-Z'])), ['a.txt', 'sub/c.txt', 'top.txt']],
  ];

  for (const [name, set, again] of SETTINGS) {
    it(`is worked out again when ${name} changes`, async (t) => {
      const made = await world(t, { files: { 'a.txt': CRLF, 'sub/c.txt': CRLF, 'top.txt': 'top\n' } });
      const kept = later();
      await made.look(kept);
      await set(made.repo);
      assert.deepEqual(await agrees(made, kept), [...again]);
      assert.deepEqual(await agrees(made, kept), []);
    });
  }

  it('is worked out again when an attribute file is edited or removed', async (t) => {
    const made = await world(t, { files: { 'sub/a.txt': CRLF, 'sub/.gitattributes': '*.txt text eol=lf\n', 'top.txt': 'top\n' } });
    const kept = later();
    await made.look(kept);
    made.repo.write('sub/.gitattributes', '*.txt -text\n');
    assert.deepEqual(await agrees(made, kept), ['sub/.gitattributes', 'sub/a.txt']);
    fs.rmSync(path.join(made.repo.dir, 'sub', '.gitattributes'));
    assert.deepEqual(await agrees(made, kept), ['sub/a.txt']);
  });

  it('is not kept at all when git reads attributes from a tree', async (t) => {
    const made = await world(t, { files: { 'a.ts': 'a\n' } });
    await made.repo.git(['config', 'attr.tree', 'HEAD']);
    const kept = later();
    assert.deepEqual(await agrees(made, kept), ['a.ts']);
    assert.deepEqual(await agrees(made, kept), ['a.ts']);
    assert.equal(kept.size, 0);
  });

  it('equals, after filters, attributes, line endings and links, the hashes of a call that keeps nothing', async (t) => {
    const made = await world(t, {
      files: { '.gitattributes': '*.txt text eol=lf\n*.f filter=upper\n*.id ident\n', 'a.txt': CRLF, 'b.f': 'lower\n', 'c.id': '$Id: 0123 $\n', 'sub/d.txt': CRLF },
    });
    await made.repo.git(['config', 'filter.upper.clean', 'tr a-z A-Z']);
    if (process.platform !== 'win32') fs.symlinkSync('a.txt', path.join(made.repo.dir, 'link'));
    const kept = later();
    await agrees(made, kept);
    assert.deepEqual(await agrees(made, kept), []);
  });

  it('runs nothing that the configuration it reads names', async (t) => {
    const made = await world(t, { files: { 'a.ts': 'a\n' } });
    const ran = path.join(made.repo.envOverlay['HOME'] as string, 'ran');
    const touch = `touch '${ran.replaceAll('\\', '/')}'`;
    for (const key of ['pager.var', 'core.pager', 'core.editor', 'sequence.editor', 'core.fsmonitor', 'core.sshCommand', 'alias.var']) {
      await made.repo.git(['config', key, key === 'alias.var' ? `!${touch}` : touch]);
    }
    const kept = later();
    await made.look(kept);
    assert.deepEqual(made.hashed(), [['a.ts']]);
    assert.equal(fs.existsSync(ran), false);
    // The memory was used, so the listing did run.
    await made.look(kept);
    assert.deepEqual(made.hashed(), []);
  });

  it('goes on, in a look that was stopped, from the batches that were finished', async (t) => {
    const FILES = 1200;
    const real = createRealRunner();
    const over = new AbortController();
    let batches = 0;
    // The look ends as git is asked for its second batch.
    const delegate: CommandRunner = {
      run: (spec, ctx) => {
        if (spec.args.includes('hash-object') && (batches += 1) === 2) over.abort();
        return real.run(spec, ctx);
      },
      stream: (spec, ctx) => real.stream(spec, ctx),
    };
    const files = Object.fromEntries(Array.from({ length: FILES }, (_, i) => [`src/f${String(i).padStart(4, '0')}.ts`, `export const n = ${String(i)};\n`]));
    const made = await world(t, { files }, delegate);
    const kept = later();

    await assert.rejects(made.look(kept, over.signal), /is over/);
    const first = kept.size;
    assert.ok(first > 0 && first < FILES, `${String(first)} of ${String(FILES)} kept`);
    made.recording.reset();

    const rest = await agrees(made, kept);
    assert.equal(rest.length, FILES - first);
    assert.deepEqual(await agrees(made, kept), []);
  });
});

/**
 * git as it was before 2.42: `var -l` does not name the attribute files outside the worktree, and nothing that is newer
 * is taken. With `refuses`, git answers no run of those subcommands either.
 */
function olderGit(refuses: readonly string[] = []): CommandRunner {
  const real = createRealRunner();
  const failed = (spec: CommandSpec): CommandResult => ({
    ok: false,
    exitCode: 129,
    signal: null,
    stdout: new Uint8Array(),
    stderr: new TextEncoder().encode(`error: unknown option (${spec.args.join(' ')})`),
    truncated: false,
    timedOut: false,
    diagnostics: [],
  });
  return {
    run: async (spec, ctx) => {
      if (spec.args.some((arg) => arg.startsWith('--source') || arg.startsWith('--attr-source')) || refuses.some((sub) => spec.args.includes(sub))) return failed(spec);
      const result = await real.run(spec, ctx);
      if (!spec.args.includes('var')) return result;
      const listed = new TextDecoder().decode(result.stdout).split('\n');
      return { ...result, stdout: new TextEncoder().encode(listed.filter((line) => !line.startsWith('GIT_ATTR_')).join('\n')) };
    },
    stream: (spec, ctx) => real.stream(spec, ctx),
  };
}

describe('hashes are kept with a git older than 2.42 too (plan 06-12)', () => {
  const CRLF = 'one\r\ntwo\r\n';

  it('git 2.34 keeps hashes too', async (t) => {
    const FILES = 3_000;
    const files = Object.fromEntries(Array.from({ length: FILES }, (_, i) => [`src/f${String(i).padStart(4, '0')}.ts`, `export const n = ${String(i)};\n`]));
    const made = await world(t, { files }, olderGit());
    const kept = later();
    assert.equal((await agrees(made, kept)).length, FILES);
    assert.deepEqual(await agrees(made, kept), []);
    assert.equal(kept.size, FILES);
  });

  const OUTSIDE: ReadonlyArray<readonly [string, (repo: TempGitRepo) => Promise<void> | void, readonly string[]]> = [
    ["the user's attribute file that core.attributesFile names", async (repo) => {
      const file = path.join(repo.envOverlay['HOME'] as string, 'attributes-of-the-user');
      fs.writeFileSync(file, '*.txt text eol=lf\n');
      await repo.git(['config', 'core.attributesFile', file]);
    }, ['a.txt', 'sub/c.txt', 'top.txt']],
    ["the repository's own attribute file under .git", (repo) => {
      fs.mkdirSync(path.join(repo.dir, '.git', 'info'), { recursive: true });
      fs.writeFileSync(path.join(repo.dir, '.git', 'info', 'attributes'), '*.txt text eol=lf\n');
    }, ['a.txt', 'sub/c.txt', 'top.txt']],
    ['an attribute file of one directory', (repo) => repo.write('sub/.gitattributes', '*.txt text eol=lf\n'), ['sub/.gitattributes', 'sub/c.txt']],
    ['a filter driver', async (repo) => void (await repo.git(['config', 'filter.upper.clean', 'tr a-z A-Z'])), ['a.txt', 'sub/c.txt', 'top.txt']],
  ];

  for (const [version, runner] of [['git 2.34', () => olderGit()], ['the git that is here', () => createRealRunner()]] as const) {
    for (const [name, set, again] of OUTSIDE) {
      it(`${version}: a change of ${name} has the files it is about hashed again`, async (t) => {
        const made = await world(t, { files: { 'a.txt': CRLF, 'sub/c.txt': CRLF, 'top.txt': 'top\n' } }, runner());
        const kept = later();
        await made.look(kept);
        await set(made.repo);
        assert.deepEqual(await agrees(made, kept), [...again]);
        assert.deepEqual(await agrees(made, kept), []);
      });
    }

    it(`${version}: an edit of the user's attribute file that stands where git looks for it has the files hashed again`, async (t) => {
      const made = await world(t, { files: { 'a.txt': CRLF, 'b.ts': 'b\n' } }, runner());
      const file = path.join(made.repo.envOverlay['XDG_CONFIG_HOME'] as string, 'git', 'attributes');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const kept = later();
      const before = await made.look(kept);
      fs.writeFileSync(file, '*.txt text eol=lf\n');
      const view = made.tree.during({ signal: new AbortController().signal, kept });
      assert.notEqual((await view.snapshot(made.repo.dir)).files.get('a.txt'), before.files.get('a.txt'));
    });

    it(`${version}: a file written just now is hashed again`, async (t) => {
      const made = await world(t, { files: { 'a.ts': 'a\n' } }, runner());
      const kept = createKeptHashes();
      assert.deepEqual(await agrees(made, kept), ['a.ts']);
      assert.deepEqual(await agrees(made, kept), ['a.ts']);
      assert.equal(kept.size, 0);
    });
  }

  it('hashes everything, and says so in the result, when neither way tells what the attributes are', async (t) => {
    const made = await world(t, { files: { 'a.ts': 'a\n', 'b.ts': 'b\n' } }, olderGit(['check-attr']));
    const kept = later();
    const said = (result: SnapshotResult): number => result.diagnostics.filter(({ code }) => code === SOURCE_TREE_CODES.hashesNotKept).length;
    for (const look of [1, 2]) {
      made.recording.reset();
      const got = await made.look(kept);
      assert.deepEqual(made.hashed().flat().sort(), ['a.ts', 'b.ts'], `look ${String(look)}`);
      const plain = await createSourceTree({ runner: setupRunner, repoDir: made.repo.dir, envOverlay: made.repo.envOverlay }).snapshot(made.repo.dir);
      assert.deepEqual(got.files, plain.files);
      assert.equal(said(got), 1, `look ${String(look)}`);
      assert.equal(said(plain), 0);
    }
    assert.equal(kept.size, 0);
  });
});

describe('a file that can not be hashed in its time (plan 06-12)', () => {
  /** git that sticks at `stuck`: a hash run that names it prints the ids of the files before it, and its time is over. */
  function stickingGit(stuck: ReadonlySet<string>): CommandRunner {
    const real = createRealRunner();
    return {
      run: async (spec, ctx) => {
        const asked = spec.args.includes('hash-object') ? String(spec.stdin).split('\n').filter(Boolean) : [];
        const at = asked.findIndex((file) => stuck.has(file));
        if (at === -1) return real.run(spec, ctx);
        const done = at === 0 ? new Uint8Array() : (await real.run({ ...spec, stdin: `${asked.slice(0, at).join('\n')}\n` }, ctx)).stdout;
        return { ok: false, exitCode: null, signal: 'SIGKILL', stdout: done, stderr: new Uint8Array(), truncated: false, timedOut: true, diagnostics: [] };
      },
      stream: (spec, ctx) => real.stream(spec, ctx),
    };
  }

  const PLACES: ReadonlyArray<readonly [string, string]> = [
    ['the largest file', 'x'.repeat(400)],
    ['the smallest file', ''],
  ];

  for (const [name, text] of PLACES) {
    it(`leaves out ${name} alone, and the next look tries it again`, async (t) => {
      const stuck = new Set(['slow.ts']);
      const made = await world(t, { files: { 'a.ts': 'a = 1\n', 'b.ts': 'b = 22\n', 'slow.ts': text } }, stickingGit(stuck));
      const kept = later();
      const view = () => made.tree.during({ signal: new AbortController().signal, kept, timeLeft: () => 1_000 });

      let first: SnapshotResult | undefined;
      await assert.doesNotReject(async () => {
        first = await view().snapshot(made.repo.dir);
      });
      assert.deepEqual([[...(first?.files.keys() ?? [])], first?.slowPaths], [['a.ts', 'b.ts'], ['slow.ts']]);

      made.recording.reset();
      const paths = await view().hashPaths(made.repo.dir, ['a.ts', 'slow.ts']);
      assert.deepEqual([[...paths.files.keys()], paths.slowPaths], [['a.ts'], ['slow.ts']]);
      assert.deepEqual(made.hashed(), [['slow.ts']], 'it alone is asked for again');

      stuck.clear();
      const last = await view().snapshot(made.repo.dir);
      assert.deepEqual([[...last.files.keys()], last.slowPaths], [['a.ts', 'b.ts', 'slow.ts'], undefined]);
      assert.deepEqual(last, await made.tree.snapshot(made.repo.dir));
    });
  }
});

describe('what is kept is bounded (plan 05-69)', () => {
  it('holds every file of a listing that is larger than the limit, and drops those that are gone first (plan 06-12)', () => {
    const kept = createKeptHashes({ maxEntries: 2 });
    const slot = kept.of('/w', 'b');
    slot.prune(['a', 'b', 'c']);
    for (const rel of ['a', 'b', 'c']) slot.set(rel, 's', '', 'h');
    assert.equal(kept.size, 3);
    slot.prune(['c', 'd']);
    slot.set('d', 's', '', 'h');
    assert.deepEqual(['a', 'b', 'c', 'd'].map((rel) => slot.get(rel, 's', '')), [undefined, undefined, 'h', 'h']);
  });

  it('never has a limit below 8,192 entries (plan 06-12)', async () => {
    const { KEPT_HASHES_MAX } = await import('./index.ts');
    assert.ok(KEPT_HASHES_MAX(0) >= 8_192);
    assert.equal(KEPT_HASHES_MAX(1_000_000), 1_000_000);
  });

  it('forgets what another basis worked out', () => {
    const kept = createKeptHashes();
    kept.of('/w', 'one').set('a', 's', '', 'h');
    assert.equal(kept.of('/w', 'one').get('a', 's', ''), 'h');
    assert.equal(kept.of('/w', 'one').get('a', 't', ''), undefined);
    assert.equal(kept.of('/w', 'one').get('a', 's', 'attributes'), undefined);
    assert.equal(kept.of('/w', 'two').get('a', 's', ''), undefined);
    assert.equal(kept.size, 0);
  });

  it('holds no more than its limit, and gives up other worktrees for the one in use', () => {
    const kept = createKeptHashes({ maxEntries: 2 });
    kept.of('/old', 'b').set('a', 's', '', 'h');
    const slot = kept.of('/w', 'b');
    for (const rel of ['a', 'b', 'c']) slot.set(rel, 's', '', 'h');
    assert.equal(kept.size, 2);
    assert.equal(kept.of('/old', 'b').get('a', 's', ''), undefined);
    assert.equal(slot.get('b', 's', ''), 'h');
    assert.equal(slot.get('c', 's', ''), undefined);
    slot.prune(['b', 'c']);
    slot.set('c', 's', '', 'h');
    assert.equal(slot.get('c', 's', ''), 'h');
    assert.equal(slot.get('a', 's', ''), undefined);
  });

  it('keeps the worktrees used last, and none that was not used for a long time', () => {
    let at = 0;
    const kept = createKeptHashes({ maxWorktrees: 2, idleMs: 100, now: () => at });
    for (const worktree of ['/a', '/b', '/c']) kept.of(worktree, 'b').set('f', 's', '', 'h');
    assert.equal(kept.size, 2);
    assert.equal(kept.of('/c', 'b').get('f', 's', ''), 'h');
    at = 200;
    kept.of('/d', 'b');
    assert.equal(kept.size, 0);
  });
});
