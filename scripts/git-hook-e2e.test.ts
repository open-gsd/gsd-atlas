/**
 * The git pre-commit hook on real commits (GUIDE-13; D-09, D-14, D-52, plan 05-36): the real bin installs it or prints
 * the text to add, git runs it, and each commit ends as the person would see it. Every repository, home and settings
 * folder is temporary, and each hook manager is stood in for by what it does with the printed text.
 *
 * The Node API data is synthetic: the module, its function, the version and the address are invented. The download of
 * Node's data is turned off in every test's settings, so nothing here uses the network.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';

import { composeHost } from '../src/bin/compose.ts';
import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { catalogFile, defaultCacheRoot, openCatalog } from '../src/fact-store/index.ts';
import { PROTOCOL_VERSION } from '../src/host-client/index.ts';
import { hookEntryFor, hookScript } from '../src/host/git-hook.ts';
import { parseNodeApi } from '../src/sdk/index.ts';
import { createTempGitRepo, makeTempDir } from '../src/test-kit/index.ts';
import type { TempGitRepo } from '../src/test-kit/index.ts';
import { pinTestHookPort } from './test-helpers/hook-port.ts';
import { blockTestDownloads } from './test-helpers/no-downloads.ts';
import { stopResidentHost } from './test-helpers/resident-host.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const BIN = path.join(ROOT, 'src', 'bin', 'gsd-atlas.ts');
const runner = createRealRunner({ decide: allowAll });

const DOCUMENT = {
  type: 'module',
  source: 'doc/api/widgets.md',
  modules: [
    {
      type: 'module',
      name: 'widgets',
      textRaw: 'Widgets',
      methods: [{ type: 'method', name: 'frobnicate', textRaw: '`widgets.frobnicate()`', stability: 1.1, meta: { added: ['v24.0.0'] } }],
    },
  ],
};
const PACKAGE = `${JSON.stringify({ name: 'demo', type: 'module', engines: { node: '>=24.0.0' } })}\n`;
const FILE = 'src/farewell.js';
const OTHER = 'src/greeting.js';
/** One use of an experimental function of the invented module. */
const USES_IT = "import { frobnicate } from 'node:widgets';\nexport const farewell = frobnicate();\n";
let changes = 0;
/** A clean file that differs from every one before it, so that there is always something to commit. */
const clean = (): string => `export const farewell = 'bye ${String((changes += 1))}';\n`;

/** The script of this version with the places for its two paths. It stays on people's machines after an upgrade (D-38). */
const INSTALLED = `#!/bin/sh
# gsd-atlas pre-commit
# Written by "gsd-atlas git-hook install", which also renews it. Delete this file to stop the check at each commit.
node=@NODE@
entry=@ENTRY@
warn() {
  printf '%s\\n' "gsd-atlas: warning: this commit was not checked: $1" >&2
}
if [ ! -x "$node" ] || [ ! -f "$entry" ]; then
  warn 'Node or Atlas is no longer where this hook looks for it; run "gsd-atlas git-hook install" to renew the hook'
  exit 0
fi
"$node" "$entry" check --staged --commit-hook
status=$?
case $status in
  0 | 4) exit "$status" ;;
  1)
    # A command line that Atlas refuses, or an Atlas that could not be loaded. --version loads the same modules.
    if "$node" "$entry" --version >/dev/null 2>&1; then
      printf '%s\\n' 'gsd-atlas: the commit is stopped: Atlas runs and refuses the words of this hook. Run "gsd-atlas git-hook install" to renew the hook, then commit again. If Atlas only failed to load this once, committing again is enough.' >&2
      exit 1
    fi
    warn 'Atlas does not start; repair or reinstall it, then run "gsd-atlas git-hook install"'
    ;;
  *) warn "the check broke off (exit $status)" ;;
esac
exit 0
`;
/** The line of this version that people put in hook files of their own. */
const SHARED =
  'if gsd-atlas --version >/dev/null 2>&1; then gsd-atlas check --staged --commit-hook || case $? in 1|4) exit 1;; *) echo "gsd-atlas broke off, so this commit was not checked" >&2;; esac; else echo "gsd-atlas is missing or does not start here, so this commit was not checked" >&2; fi';

const quoted = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`;

/** A module given to Node with `--import` that throws once the command waits for the host. */
const CRASH = `import channels from 'node:diagnostics_channel';
let done = false;
channels.subscribe('http.client.request.start', () => {
  if (done) return;
  done = true;
  setImmediate(() => { throw new Error('made-up crash'); });
});
`;

interface Ran {
  readonly exit: number | null;
  /** stdout and stderr together: git sends what a hook prints to stderr. */
  readonly output: string;
}

interface Commit {
  readonly cwd?: string;
  readonly args?: readonly string[];
  readonly env?: Record<string, string>;
}

interface World {
  readonly repo: TempGitRepo;
  readonly env: Record<string, string>;
  /** A folder of this test, outside the repository. */
  readonly scratch: string;
  readonly hook: string;
  /** `gsd-atlas git-hook install` in the repository; answers with what it printed. */
  install(): Promise<string>;
  /** Write the files and stage them. */
  stage(files: Readonly<Record<string, string>>, cwd?: string): Promise<void>;
  /** `git commit`, hooks and all. */
  commit(options?: Commit): Promise<Ran>;
  /** `stage`, then `commit`. */
  change(files: Readonly<Record<string, string>>, options?: Commit): Promise<Ran>;
}

/**
 * A repository with a resident host of its own. `confirmed`: a person confirmed the profile and it is committed.
 * `facts`: the invented Node data is in the catalog.
 */
async function world(t: TestContext, { confirmed = true, facts = true } = {}): Promise<World> {
  const repo = await createTempGitRepo({ runner, world: { committed: { 'package.json': PACKAGE, [FILE]: clean(), [OTHER]: clean(), 'README.md': '# demo\n' } } });
  const user = makeTempDir();
  const scratch = makeTempDir();
  const home = repo.envOverlay['HOME'] as string;
  const env: Record<string, string> = { ...repo.envOverlay, XDG_STATE_HOME: path.join(home, '.local', 'state'), GSD_ATLAS_USER_DIR: user.path };
  pinTestHookPort(env);
  blockTestDownloads(user.path);
  t.after(async () => {
    await stopResidentHost(env);
    scratch.cleanup();
    user.cleanup();
    repo.cleanup();
  });

  if (confirmed) {
    const own = composeHost({ env: { ...process.env, ...env }, home, cwd: repo.dir, origin: 'cli', stderr: { write: () => true } });
    const ask = (kind: string, args: unknown) => own.client.handle({ protocol: PROTOCOL_VERSION, kind, args });
    const preview = await ask('profile_preview', { repo: repo.dir });
    assert.equal(preview.ok, true, JSON.stringify(preview.diagnostics));
    const { sha256 } = preview.data as { readonly sha256: string };
    const written = await ask('profile_confirm', { repo: repo.dir, sha256, human_id: 'reviewer' });
    assert.equal(written.ok, true, JSON.stringify(written.diagnostics));
    await own.dispose();
    await repo.commitAll('confirm the profile');
  }
  if (facts) {
    const parsed = parseNodeApi(DOCUMENT, { version: '24.99.0', sourceUrl: 'https://docs.example.invalid/api/widgets.json', readAt: '2026-01-01T00:00:00.000Z' });
    assert.ok(!('error' in parsed), JSON.stringify(parsed));
    const catalog = await openCatalog({ file: catalogFile(defaultCacheRoot({ ...process.env, ...env }, home)) });
    catalog.replaceSdk(parsed.sdk, parsed.symbols);
    catalog.close();
  }

  const run = async (executable: string, args: readonly string[], cwd: string, extra: Record<string, string> = {}) => {
    const result = await runner.run({ executable, args: [...args], cwd, env: { ...env, ...extra } });
    assert.equal(result.spawnError, undefined, `${executable} must start`);
    const stdout = Buffer.from(result.stdout).toString('utf8');
    return { exit: result.exitCode, stdout, output: stdout + Buffer.from(result.stderr).toString('utf8') };
  };
  const stage: World['stage'] = async (files, cwd = repo.dir) => {
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(cwd, ...name.split('/')), text);
    const staged = await run('git', ['add', '--', ...Object.keys(files)], cwd);
    assert.equal(staged.exit, 0, staged.output);
  };
  const commit: World['commit'] = async ({ cwd = repo.dir, args = [], env: extra = {} } = {}) => {
    const { exit, output } = await run('git', ['commit', '-q', '-m', 'a change', ...args], cwd, extra);
    return { exit, output };
  };
  return {
    repo,
    env,
    scratch: scratch.path,
    hook: path.join(repo.dir, '.git', 'hooks', 'pre-commit'),
    async install() {
      const installed = await run(process.execPath, [BIN, 'git-hook', 'install'], repo.dir);
      assert.equal(installed.exit, 0, installed.output);
      return installed.stdout;
    },
    stage,
    commit,
    async change(files, options = {}) {
      await stage(files, options.cwd);
      return commit(options);
    },
  };
}

/** The commit was stopped for the break, and says the approved way. */
function stopped(ran: Ran): void {
  assert.equal(ran.exit, 1, ran.output);
  assert.match(ran.output, /^Approved way: .+$/m);
  assert.match(ran.output, /^Where: src\/farewell\.js \(node:widgets#frobnicate\)$/m);
}

/**
 * The commit was made, and was judged. The report may still list a single rule that had no data, such as the one that
 * reads TypeScript's declarations, which this repository has not installed.
 */
function passed(ran: Ran): void {
  assert.equal(ran.exit, 0, ran.output);
  assert.doesNotMatch(ran.output, /this commit was not checked/);
}

/** The commit was made, and says that it was not checked. */
function warned(ran: Ran): void {
  assert.equal(ran.exit, 0, ran.output);
  assert.match(ran.output, /this commit was not checked/);
}

test('the first commit starts the host', async (t) => {
  const w = await world(t);
  assert.match(await w.install(), /^Installed the pre-commit hook at .+\nTo remove it, delete that file\.\n$/);
  // The install was answered by a host; none runs when the commit is made.
  await stopResidentHost(w.env);

  stopped(await w.change({ [FILE]: USES_IT }));
  passed(await w.change({ [FILE]: clean() }));
});

test('commit -a is judged on what it commits', async (t) => {
  const w = await world(t);
  await w.install();

  w.repo.write(FILE, USES_IT);
  stopped(await w.commit({ args: ['-a'] }));

  // `commit <path>`: the break is in the path that is named, and then in one that is not.
  stopped(await w.commit({ args: [FILE] }));
  w.repo.write(OTHER, clean());
  passed(await w.commit({ args: [OTHER] }));

  w.repo.write(FILE, clean());
  passed(await w.commit({ args: ['-a'] }));
});

test('a commit from a subfolder or a linked worktree is judged on that worktree', async (t) => {
  const w = await world(t);
  await w.install();

  stopped(await w.change({ 'farewell.js': USES_IT }, { cwd: path.join(w.repo.dir, 'src') }));
  await w.stage({ [FILE]: clean() });

  const linked = path.join(w.scratch, 'linked');
  await w.repo.git(['worktree', 'add', '--quiet', '-b', 'side', linked]);
  stopped(await w.change({ [FILE]: USES_IT }, { cwd: linked }));
  // The break waits in the linked worktree; the main one has none.
  passed(await w.commit());
});

test('a commit of documentation alone has no warning', async (t) => {
  const w = await world(t);
  await w.install();
  const ran = await w.change({ 'README.md': '# demo\n\nMore.\n' });
  passed(ran);
  assert.doesNotMatch(ran.output, /not checked/i);
});

test('a commit that no rule could check goes ahead with a visible warning', async (t) => {
  const w = await world(t, { facts: false });
  await w.install();
  const ran = await w.change({ [FILE]: USES_IT });
  warned(ran);
  assert.match(ran.output, /^gsd-atlas: warning: this commit was not checked: \S.+$/m);
});

test('a repository with no confirmed profile commits, and says that nothing is enforced', async (t) => {
  const w = await world(t, { confirmed: false });
  await w.install();
  const ran = await w.change({ [FILE]: USES_IT });
  assert.equal(ran.exit, 0, ran.output);
  assert.match(ran.output, /gsd-atlas profile confirm/);
});

test('a removed Atlas lets the commit through with a warning', async (t) => {
  const w = await world(t);
  await w.install();
  const gone = path.join(w.scratch, 'gone');
  for (const paths of [{ node: process.execPath, entry: gone }, { node: gone, entry: BIN }]) {
    fs.writeFileSync(w.hook, hookScript(paths));
    const ran = await w.change({ [FILE]: `${USES_IT}// ${clean()}` });
    warned(ran);
    assert.match(ran.output, /gsd-atlas git-hook install/);
  }

  // Modules that do not load: Node itself ends with 1, for every command line.
  const broken = path.join(w.scratch, 'broken.mjs');
  fs.writeFileSync(broken, "import './no-such-module.mjs';\n");
  fs.writeFileSync(w.hook, hookScript({ node: process.execPath, entry: broken }));
  warned(await w.change({ [FILE]: `${USES_IT}// ${clean()}` }));
});

test('a host that cannot start lets the commit through with a warning', async (t) => {
  const w = await world(t);
  await w.install();
  await stopResidentHost(w.env);
  // A file where the folder of the host's socket and lease would be.
  const file = path.join(w.scratch, 'not-a-folder');
  fs.writeFileSync(file, '');
  warned(await w.change({ [FILE]: USES_IT }, { env: { XDG_CACHE_HOME: file } }));
});

test('a crash during the check lets the commit through', async (t) => {
  const w = await world(t);
  await w.install();
  const module = path.join(w.scratch, 'crash.mjs');
  fs.writeFileSync(module, CRASH);
  const env = { NODE_OPTIONS: `--import=${pathToFileURL(module).href}` };

  warned(await w.change({ [FILE]: clean() }, { env }));
  warned(await w.change({ [FILE]: USES_IT }, { env }));
});

test('the hook installed by this version still works', async (t) => {
  const w = await world(t);
  // The paths as this test knows them, in the text as it was written: what a person's repository keeps over an upgrade.
  const kept = INSTALLED.replace('@NODE@', () => quoted(process.execPath)).replace('@ENTRY@', () => quoted(BIN));
  fs.writeFileSync(w.hook, kept, { mode: 0o755 });
  stopped(await w.change({ [FILE]: USES_IT }));
  passed(await w.change({ [FILE]: clean() }));

  assert.equal(hookScript({ node: process.execPath, entry: BIN }), kept, 'a changed script must keep the old one renewable');
  assert.equal(hookEntryFor('husky', { node: process.execPath, entry: BIN }), SHARED);
});

test('the command line reference holds the text for each hook manager', () => {
  const reference = fs.readFileSync(path.join(ROOT, 'docs', 'reference', 'cli.md'), 'utf8');
  for (const found of ['husky', 'lefthook', 'pre_commit_config'] as const) {
    assert.ok(reference.includes(`\n${hookEntryFor(found, { node: '/n', entry: '/e' })}\n\`\`\``), found);
  }
});

/** The text that `git-hook install` printed for a person to add. */
function printed(stdout: string): string {
  const at = stdout.indexOf('\n\n');
  assert.ok(at !== -1 && stdout.includes('nothing was changed'), stdout);
  return stdout.slice(at + 2);
}

/**
 * One repository set up in turn as husky, lefthook, the pre-commit framework and a shell hook of its own leave it. The
 * printed text is put in the file of each, and the git hook stands in for the manager: it does with the text what the
 * manager does.
 */
async function shared(t: TestContext) {
  const w = await world(t);
  const at = (name: string): string => path.join(w.repo.dir, ...name.split('/'));
  const gitHook = (lines: string): void => fs.writeFileSync(w.hook, `#!/bin/sh\n${lines}\n`, { mode: 0o755 });

  const managers: ReadonlyArray<readonly [string, () => Promise<void>]> = [
    [
      'husky',
      async () => {
        w.repo.write('.husky/pre-commit', 'true\n');
        fs.appendFileSync(at('.husky/pre-commit'), printed(await w.install()));
        // husky runs the file of the repository with `sh -e`.
        gitHook('exec sh -e .husky/pre-commit');
      },
    ],
    [
      'lefthook',
      async () => {
        w.repo.write('lefthook.yml', '');
        fs.appendFileSync(at('lefthook.yml'), printed(await w.install()));
        const config = parse(fs.readFileSync(at('lefthook.yml'), 'utf8')) as { 'pre-commit': { commands: { 'gsd-atlas': { run: string } } } };
        // lefthook gives `run` to `sh -c`.
        gitHook(`exec sh -c ${quoted(config['pre-commit'].commands['gsd-atlas'].run)}`);
      },
    ],
    [
      'the pre-commit framework',
      async () => {
        w.repo.write('.pre-commit-config.yaml', 'repos:\n');
        fs.appendFileSync(at('.pre-commit-config.yaml'), printed(await w.install()));
        const config = parse(fs.readFileSync(at('.pre-commit-config.yaml'), 'utf8')) as { repos: ReadonlyArray<{ hooks: ReadonlyArray<{ entry: string }> }> };
        // The framework splits `entry` into words and starts it without a shell.
        const words = [...(config.repos[0]?.hooks[0]?.entry ?? '').matchAll(/'([^']*)'|(\S+)/g)].map((word) => word[1] ?? word[2] ?? '');
        assert.equal(words.length, 3, words.join('\n'));
        const start = path.join(w.scratch, 'start.cjs');
        fs.writeFileSync(
          start,
          `const [command, ...args] = ${JSON.stringify(words)};\nconst ran = require('node:child_process').spawnSync(command, args, { stdio: 'inherit' });\nprocess.exit(ran.status ?? 1);\n`,
        );
        gitHook(`exec ${quoted(process.execPath)} ${quoted(start)}`);
      },
    ],
    [
      'a shell hook of its own',
      async () => {
        gitHook('echo mine');
        fs.appendFileSync(w.hook, printed(await w.install()));
      },
    ],
  ];

  // PATH without any gsd-atlas, and a folder that holds one.
  const without = (process.env['PATH'] ?? '').split(path.delimiter).filter((folder) => folder !== '' && !fs.existsSync(path.join(folder, 'gsd-atlas')));
  const command = (folder: string, entry: string): string => {
    const bin = path.join(w.scratch, folder);
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'gsd-atlas'), `#!/bin/sh\nexec ${quoted(process.execPath)} ${quoted(entry)} "$@"\n`, { mode: 0o755 });
    return [bin, ...without].join(path.delimiter);
  };
  const broken = path.join(w.scratch, 'broken.mjs');
  fs.writeFileSync(broken, "import './no-such-module.mjs';\n");

  return {
    w,
    managers,
    withAtlas: command('bin', BIN),
    brokenAtlas: command('broken-bin', broken),
    withoutAtlas: without.join(path.delimiter),
    /** Take away what the last manager left, and commit the files as clean. */
    async reset(): Promise<void> {
      for (const name of ['.husky', 'lefthook.yml', '.pre-commit-config.yaml']) fs.rmSync(at(name), { recursive: true, force: true });
      fs.rmSync(w.hook, { force: true });
      w.repo.write(FILE, clean());
      await w.repo.commitAll('start over');
    },
  };
}

test('a shared hook with Atlas stops a break', async (t) => {
  const s = await shared(t);
  const env = { PATH: s.withAtlas };
  for (const [name, setUp] of s.managers) {
    await t.test(name, async () => {
      await setUp();
      stopped(await s.w.change({ [FILE]: USES_IT }, { env }));
      passed(await s.w.change({ [FILE]: clean() }, { env }));
      await s.reset();
    });
  }
});

test('a shared hook without Atlas lets the commit through with a warning', async (t) => {
  const s = await shared(t);
  for (const PATH of [s.withoutAtlas, s.brokenAtlas]) {
    const found = await runner.run({ executable: 'sh', args: ['-c', 'gsd-atlas --version'], cwd: s.w.repo.dir, env: { ...s.w.env, PATH } });
    assert.notEqual(found.exitCode, 0, 'no working gsd-atlas is on this path');
  }
  for (const [name, setUp] of s.managers) {
    await t.test(name, async () => {
      for (const PATH of [s.withoutAtlas, s.brokenAtlas]) {
        await setUp();
        const ran = await s.w.change({ [FILE]: USES_IT }, { env: { PATH } });
        warned(ran);
        assert.match(ran.output, /gsd-atlas is missing or does not start here/);
        await s.reset();
      }
    });
  }
});
