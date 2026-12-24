/**
 * `git-hook install` in the Host (GUIDE-13; D-09, D-14, D-52; plan 05-36), on real temporary repositories: what a
 * repository already has is never touched, the script is written only where there is no hook, and the script does with
 * each way the check can end what a commit needs. The stand-ins for Atlas are invented.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it, test } from 'node:test';
import type { TestContext } from 'node:test';
import { parse } from 'yaml';

import { allowAll, createRealRunner } from '../command-runner/index.ts';
import { PROTOCOL_VERSION } from '../facts/index.ts';
import type { Envelope } from '../facts/index.ts';
import { createGrammarEngine } from '../grammar-engine/index.ts';
import { createTempGitRepo, makeTempDir } from '../test-kit/index.ts';
import type { TempGitRepo } from '../test-kit/index.ts';
import { COMMIT_HOOK_ARGS, hookEntryFor, hookScript } from './git-hook.ts';
import type { GitHookData, HookFound } from './git-hook.ts';
import { createHost } from './host.ts';
import type { HostOrigin } from './types.ts';

const BUILTIN = path.resolve(import.meta.dirname, '..', '..', 'modules');
const engine = createGrammarEngine();
after(() => engine.dispose());
const runner = createRealRunner({ decide: allowAll });

const PATHS = { node: '/opt/made-up/bin/node', entry: '/opt/made-up/atlas/bin/gsd-atlas.js' };
const GUARDED =
  'if gsd-atlas --version >/dev/null 2>&1; then gsd-atlas check --staged --commit-hook || case $? in 1|4) exit 1;; *) echo "gsd-atlas broke off, so this commit was not checked" >&2;; esac; else echo "gsd-atlas is missing or does not start here, so this commit was not checked" >&2; fi';

interface World {
  readonly repo: TempGitRepo;
  install(options?: { readonly from?: string; readonly paths?: typeof PATHS; readonly origin?: HostOrigin }): Promise<Envelope>;
  /** `install`, which must answer. */
  installed(options?: Parameters<World['install']>[0]): Promise<GitHookData>;
}

async function world(t: TestContext, committed: Readonly<Record<string, string>> = { 'README.md': '# demo\n' }): Promise<World> {
  const repo = await createTempGitRepo({ runner, world: { committed } });
  const scratch = makeTempDir();
  const host = createHost({
    roots: { repoRoot: repo.dir, userDir: path.join(scratch.path, 'user'), builtinDir: BUILTIN, npmRoots: [] },
    engine,
    gitEnv: repo.envOverlay,
    cacheRoot: path.join(scratch.path, 'cache'),
  });
  t.after(async () => {
    await host.close();
    scratch.cleanup();
    repo.cleanup();
  });
  const install: World['install'] = ({ from = repo.dir, paths = PATHS, origin = 'cli' } = {}) =>
    host.handle({ protocol: PROTOCOL_VERSION, kind: 'git_hook_install', args: { repo: from, ...paths } }, { origin, allowBuild: false });
  return {
    repo,
    install,
    async installed(options) {
      const reply = await install(options);
      assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
      assert.equal(reply.schema, 'gsd-atlas.git-hook/1');
      return reply.data as GitHookData;
    },
  };
}

/** Every file and link below `dir`, with what it holds and whether it can be run. */
function everything(dir: string, prefix = ''): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const entry of fs.readdirSync(path.join(dir, prefix), { withFileTypes: true })) {
    const name = path.join(prefix, entry.name);
    const file = path.join(dir, name);
    if (entry.isSymbolicLink()) out[name] = `link ${fs.readlinkSync(file)}`;
    else if (entry.isDirectory()) Object.assign(out, { [`${name}/`]: 'folder' }, everything(dir, name));
    else out[name] = `${String(fs.statSync(file).mode & 0o111)} ${fs.readFileSync(file, 'latin1')}`;
  }
  return out;
}

const hookOf = (repo: TempGitRepo): string => path.join(repo.dir, '.git', 'hooks', 'pre-commit');

/** Install and expect that nothing anywhere in the repository changed. */
async function refusedFor(w: World, found: HookFound, file: string): Promise<GitHookData> {
  const before = everything(w.repo.dir);
  const data = await w.installed();
  assert.deepEqual(everything(w.repo.dir), before, `nothing is written for ${found}`);
  assert.deepEqual([data.installed, data.found, data.path], [false, found, file]);
  assert.equal(data.line, hookEntryFor(found, PATHS));
  return data;
}

test('a fresh repository gets the hook, and a missing hooks folder is created', async (t) => {
  const w = await world(t);
  const data = await w.installed();
  assert.deepEqual([data.installed, data.found, data.path, data.line], [true, undefined, hookOf(w.repo), GUARDED]);
  assert.equal(fs.readFileSync(hookOf(w.repo), 'utf8'), hookScript(PATHS));
  assert.notEqual(fs.statSync(hookOf(w.repo)).mode & 0o100, 0, 'git runs only a hook that can be run');

  fs.rmSync(path.dirname(hookOf(w.repo)), { recursive: true });
  assert.equal((await w.installed()).installed, true);
  assert.equal(fs.readFileSync(hookOf(w.repo), 'utf8'), hookScript(PATHS));
});

test('installing again updates the script of Atlas and changes nothing where it is the same', async (t) => {
  const w = await world(t);
  await w.installed();
  const written = fs.statSync(hookOf(w.repo), { bigint: true });
  assert.equal((await w.installed()).installed, true);
  assert.equal(fs.statSync(hookOf(w.repo), { bigint: true }).mtimeNs, written.mtimeNs, 'the same script is not written again');

  const moved = { node: "/opt/made up/it's $here/node", entry: '/opt/made-up/next/gsd-atlas.js' };
  assert.equal((await w.installed({ paths: moved })).installed, true);
  assert.equal(fs.readFileSync(hookOf(w.repo), 'utf8'), hookScript(moved));
  assert.deepEqual(fs.readdirSync(path.dirname(hookOf(w.repo))).filter((name) => name.startsWith('pre-commit')), ['pre-commit', 'pre-commit.sample'].filter((name) => fs.existsSync(path.join(path.dirname(hookOf(w.repo)), name))));

  // Switched off with chmod, then asked for again.
  fs.chmodSync(hookOf(w.repo), 0o644);
  assert.equal((await w.installed({ paths: moved })).installed, true);
  assert.notEqual(fs.statSync(hookOf(w.repo)).mode & 0o100, 0);
});

describe('an existing hook is left as it is', () => {
  const cases: ReadonlyArray<readonly [string, (hook: string) => void]> = [
    ['a script of the person', (hook) => fs.writeFileSync(hook, '#!/bin/sh\necho mine\n', { mode: 0o755 })],
    ['an empty file that can not be run', (hook) => fs.writeFileSync(hook, '')],
    ['a program', (hook) => fs.writeFileSync(hook, Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 255]), { mode: 0o755 })],
    ['the script of Atlas with a line of the person', (hook) => fs.writeFileSync(hook, `${hookScript(PATHS)}echo mine\n`, { mode: 0o755 })],
    ['the script of Atlas with a changed path line', (hook) => fs.writeFileSync(hook, hookScript(PATHS).replace('\nentry=', "\necho mine\nentry="), { mode: 0o755 })],
    ['a link that leads nowhere', (hook) => fs.symlinkSync('../../no-such-file', hook)],
    ['a link to the script of Atlas', (hook) => (fs.writeFileSync(`${hook}.real`, hookScript(PATHS), { mode: 0o755 }), fs.symlinkSync('pre-commit.real', hook))],
    ['a folder', (hook) => fs.mkdirSync(hook)],
  ];
  for (const [name, make] of cases) {
    it(name, async (t) => {
      const w = await world(t);
      make(hookOf(w.repo));
      await refusedFor(w, 'pre_commit', hookOf(w.repo));
    });
  }

  it('a configured hooks path', async (t) => {
    const w = await world(t);
    await w.repo.setConfig('core.hooksPath', 'githooks');
    await refusedFor(w, 'hooks_path', path.join(w.repo.dir, 'githooks', 'pre-commit'));
    assert.equal(fs.existsSync(path.join(w.repo.dir, 'githooks')), false);
    await w.repo.setConfig('core.hooksPath', '/dev/null');
    await refusedFor(w, 'hooks_path', path.join('/dev/null', 'pre-commit'));
  });

  it('a hooks folder that is a link, which other repositories may share', async (t) => {
    const w = await world(t);
    const shared = makeTempDir();
    t.after(() => shared.cleanup());
    const hooks = path.dirname(hookOf(w.repo));
    fs.rmSync(hooks, { recursive: true });
    fs.symlinkSync(shared.path, hooks);
    await refusedFor(w, 'hooks_path', path.join(fs.realpathSync.native(shared.path), 'pre-commit'));
    assert.deepEqual(fs.readdirSync(shared.path), []);
  });
});

describe('a hook manager is recognised', () => {
  const lefthook = ['', '.', '.config/'].flatMap((where) => ['yml', 'yaml', 'toml', 'json', 'jsonc'].map((ext) => `${where}lefthook.${ext}`));
  const cases: ReadonlyArray<readonly [HookFound, string, Readonly<Record<string, string>>]> = [
    ['husky', '.husky/pre-commit', { '.husky/pre-commit': 'npm test\n' }],
    ['husky', '.husky/pre-commit', { '.husky/commit-msg': 'exit 0\n' }],
    ['pre_commit_config', '.pre-commit-config.yaml', { '.pre-commit-config.yaml': 'repos: []\n' }],
    ...lefthook.map((name): [HookFound, string, Record<string, string>] => ['lefthook', name, { [name]: '' }]),
  ];
  for (const [found, file, files] of cases) {
    it(`${found} by ${Object.keys(files).join()}`, async (t) => {
      const w = await world(t, files);
      await refusedFor(w, found, path.join(w.repo.dir, ...file.split('/')));
    });
  }

  it('husky before the hooks path that it set', async (t) => {
    const w = await world(t, { '.husky/pre-commit': 'npm test\n' });
    await w.repo.setConfig('core.hooksPath', '.husky/_');
    await refusedFor(w, 'husky', path.join(w.repo.dir, '.husky', 'pre-commit'));
  });

  it('lefthook and the pre-commit framework before their own hook file', async (t) => {
    for (const [found, file] of [['lefthook', 'lefthook.yml'], ['pre_commit_config', '.pre-commit-config.yaml']] as const) {
      const w = await world(t, { [file]: 'x: 1\n' });
      fs.writeFileSync(hookOf(w.repo), '#!/bin/sh\n# written by the manager\n', { mode: 0o755 });
      await refusedFor(w, found, path.join(w.repo.dir, file));
    }
  });
});

test('the text for each hook manager holds the guarded line', () => {
  assert.equal(hookEntryFor('husky', PATHS), GUARDED);
  assert.doesNotMatch(GUARDED, /['{}:]/, 'so that it can stand in single quotes, in lefthook and in YAML');

  const lefthook = parse(hookEntryFor('lefthook', PATHS)) as Record<string, unknown>;
  assert.deepEqual(lefthook, { 'pre-commit': { commands: { 'gsd-atlas': { run: GUARDED } } } });

  const framework = parse(hookEntryFor('pre_commit_config', PATHS)) as unknown;
  assert.deepEqual(framework, [
    {
      repo: 'local',
      hooks: [
        { id: 'gsd-atlas', name: 'gsd-atlas', language: 'system', entry: `sh -c '${GUARDED}'`, always_run: true, pass_filenames: false, verbose: true },
      ],
    },
  ]);

  const mine = hookEntryFor('pre_commit', PATHS).split('\n');
  const configured = hookEntryFor('hooks_path', PATHS).split('\n');
  for (const lines of [mine, configured]) {
    assert.deepEqual(lines.filter((line) => !line.startsWith('#')), [GUARDED], 'the whole text can be pasted into a shell hook');
    assert.match(lines[0] ?? '', /before any line that ends the script.*sh -c.*exit code/);
  }
  const absolute = `'${PATHS.node}' '${PATHS.entry}'`;
  assert.ok(mine.includes(`# ${GUARDED.replaceAll('gsd-atlas --version', `${absolute} --version`).replaceAll('gsd-atlas check', `${absolute} check`)}`), mine.join('\n'));

  for (const found of ['husky', 'lefthook', 'pre_commit_config', 'hooks_path'] as const) {
    const text = hookEntryFor(found, PATHS);
    assert.ok(!text.includes(PATHS.node) && !text.includes(PATHS.entry), `${found} is a file a team shares`);
  }
});

test('a linked worktree writes to the common hooks folder', async (t) => {
  const w = await world(t);
  const other = makeTempDir();
  t.after(() => other.cleanup());
  const linked = path.join(other.path, 'linked');
  await w.repo.git(['worktree', 'add', '--quiet', '-b', 'side', linked]);
  const data = await w.installed({ from: linked });
  assert.deepEqual([data.installed, data.path], [true, hookOf(w.repo)]);
  assert.equal(fs.readFileSync(hookOf(w.repo), 'utf8'), hookScript(PATHS));
});

test('an agent cannot install a hook', async (t) => {
  const w = await world(t);
  const before = everything(w.repo.dir);
  for (const origin of ['mcp', 'hook'] as const) {
    const reply = await w.install({ origin });
    assert.equal(reply.ok, false);
    assert.equal(reply.diagnostics[0]?.code, 'not_permitted', origin);
  }
  assert.deepEqual(everything(w.repo.dir), before);
});

test('a folder that is no repository and a path that is not absolute are refused', async (t) => {
  const w = await world(t);
  const elsewhere = makeTempDir();
  t.after(() => elsewhere.cleanup());
  assert.equal((await w.install({ from: elsewhere.path })).diagnostics[0]?.code, 'not_a_repo');
  assert.equal((await w.install({ paths: { node: 'node', entry: PATHS.entry } })).diagnostics[0]?.code, 'invalid_args');
  assert.equal(fs.existsSync(hookOf(w.repo)), false);
});

/**
 * The script run with `sh`, as git runs it, with a stand-in for Atlas. The stand-in notes each command line it got and
 * then does `behaviour`. Node and the stand-in lie in folders whose names a shell would take apart.
 */
async function ran(t: TestContext, behaviour: string, broken: { readonly node?: boolean; readonly entry?: boolean } = {}) {
  const tmp = makeTempDir();
  t.after(() => tmp.cleanup());
  const folder = path.join(tmp.path, `a person's $HOME "x" \`y\``);
  fs.mkdirSync(folder);
  const node = path.join(folder, 'node');
  const entry = path.join(folder, 'atlas stand-in.mjs');
  const log = path.join(tmp.path, 'log');
  if (broken.node !== true) fs.symlinkSync(process.execPath, node);
  if (broken.entry !== true) {
    fs.writeFileSync(entry, `import fs from 'node:fs';\nfs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + '\\n');\n${behaviour}\n`);
  }
  const hook = path.join(tmp.path, 'pre-commit');
  fs.writeFileSync(hook, hookScript({ node, entry }));
  const result = await runner.run({ executable: 'sh', args: [hook], cwd: tmp.path });
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter((line) => line !== '') : [];
  return { exit: result.exitCode, stderr: Buffer.from(result.stderr).toString('utf8'), calls: calls.map((line) => JSON.parse(line) as string[]) };
}

const WARNING = /^gsd-atlas: warning: this commit was not checked: /m;

test('the script passes the commit hook words, and ends with 0 and 4 as the check does', async (t) => {
  assert.deepEqual(COMMIT_HOOK_ARGS, ['check', '--staged', '--commit-hook']);
  for (const exit of [0, 4]) {
    const result = await ran(t, `process.exit(${String(exit)});`);
    assert.deepEqual([result.exit, result.stderr, result.calls], [exit, '', [[...COMMIT_HOOK_ARGS]]]);
  }
});

test('words that Atlas refuses stop the commit and name the way out', async (t) => {
  const result = await ran(t, `process.exit(process.argv[2] === '--version' ? 0 : 1);`);
  assert.equal(result.exit, 1, result.stderr);
  assert.match(result.stderr, /commit is stopped/);
  assert.match(result.stderr, /gsd-atlas git-hook install/);
  assert.match(result.stderr, /commit(ting)? again/);
  assert.doesNotMatch(result.stderr, WARNING);
  assert.deepEqual(result.calls, [[...COMMIT_HOOK_ARGS], ['--version']]);
});

test('an Atlas whose modules do not load lets the commit through', async (t) => {
  const result = await ran(t, `await import('./no-such-module.mjs');`);
  assert.equal(result.exit, 0, result.stderr);
  assert.match(result.stderr, WARNING);

  // Node itself ends with 1 where a module that is named at the top is missing, before anything of the entry runs.
  const early = await ran(t, `import './no-such-module.mjs';`);
  assert.deepEqual([early.exit, early.calls], [0, []], early.stderr);
  assert.match(early.stderr, WARNING);
});

test('any other end of the check lets the commit through with a warning', async (t) => {
  for (const behaviour of ['process.exit(2);', 'process.exit(3);', 'process.exit(5);', 'process.exit(77);', "process.kill(process.pid, 'SIGKILL');"]) {
    const result = await ran(t, behaviour);
    assert.equal(result.exit, 0, `${behaviour}\n${result.stderr}`);
    assert.match(result.stderr, WARNING, behaviour);
  }
});

test('a removed Node or entry lets the commit through and names the command that renews the hook', async (t) => {
  for (const broken of [{ node: true }, { entry: true }]) {
    const result = await ran(t, 'process.exit(4);', broken);
    assert.deepEqual([result.exit, result.calls], [0, []], result.stderr);
    assert.match(result.stderr, WARNING);
    assert.match(result.stderr, /gsd-atlas git-hook install/);
  }
});

test('the script carries the marker line and nothing of a repository', () => {
  const script = hookScript(PATHS);
  assert.match(script, /^#!\/bin\/sh\n# gsd-atlas pre-commit\n/);
  assert.ok(script.includes(`\nnode='${PATHS.node}'\nentry='${PATHS.entry}'\n`), script);
});
