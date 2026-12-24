/**
 * `gsd-atlas check` on real repositories (GUIDE-13, RULE-06; D-10, D-11, D-13, D-14, D-24, plan 05-32): the real bin,
 * started as a process, asks the resident host of a scratch home and ends with the exit code a CI system or a commit hook
 * reads. The crashes are made by a small module given to Node with `--import`.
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

import { composeHost } from '../src/bin/compose.ts';
import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { catalogFile, defaultCacheRoot, openCatalog } from '../src/fact-store/index.ts';
import { renderBlock } from '../src/hook-adapters/block-text.ts';
import { PROTOCOL_VERSION, verdictSchema } from '../src/host-client/index.ts';
import { parseNodeApi } from '../src/sdk/index.ts';
import { createTempGitRepo, makeTempDir } from '../src/test-kit/index.ts';
import type { TempGitRepo } from '../src/test-kit/index.ts';
import { pinTestHookPort } from './test-helpers/hook-port.ts';
import { blockTestDownloads } from './test-helpers/no-downloads.ts';
import { stopResidentHost } from './test-helpers/resident-host.ts';

const BIN = path.resolve(import.meta.dirname, '..', 'src', 'bin', 'gsd-atlas.ts');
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
const PLAIN = "export const farewell = 'bye';\n";
/** One use of an experimental function of the invented module. */
const USES_IT = "import { frobnicate } from 'node:widgets';\nexport const farewell = frobnicate();\n";
const HOOK = ['check', '--staged', '--commit-hook'];

/** What the modules given with `--import` do: each breaks the command once it is running. */
const CRASHES = {
  /** A callback throws while the command waits for the host. */
  throws: `import channels from 'node:diagnostics_channel';
let done = false;
channels.subscribe('http.client.request.start', () => {
  if (done) return;
  done = true;
  setImmediate(() => { throw new Error('made-up crash'); });
});
`,
  /** A promise is rejected and nobody handles it, while the command waits for the host. */
  rejects: `import channels from 'node:diagnostics_channel';
let done = false;
channels.subscribe('http.client.request.start', () => {
  if (done) return;
  done = true;
  setImmediate(() => { void Promise.reject(new Error('made-up crash')); });
});
`,
  /** The report can not be printed, which the command itself reports as a failure. */
  unprintable: `process.stdout.write = () => { throw new Error('made-up crash'); };
`,
  /** A callback throws after the report is printed. */
  afterReport: `const write = process.stdout.write.bind(process.stdout);
let done = false;
process.stdout.write = (...args) => {
  const written = write(...args);
  if (!done && String(args[0]) !== '') {
    done = true;
    setImmediate(() => { throw new Error('made-up crash'); });
  }
  return written;
};
`,
};

interface Ran {
  readonly exit: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

interface World {
  readonly repo: TempGitRepo;
  /** The bin as a process in the repository, with no terminal. */
  run(args: readonly string[], options?: { readonly crash?: keyof typeof CRASHES; readonly env?: Record<string, string> }): Promise<Ran>;
  /** Write the files and stage them. */
  stage(files: Readonly<Record<string, string>>): Promise<void>;
  /** Write the files and commit them. */
  commit(files: Readonly<Record<string, string>>): Promise<void>;
}

/**
 * A repository with a `base` branch at its first commit and a resident host of its own. `confirmed`: a person confirmed
 * the profile and it is committed. `facts`: the invented Node data is in the catalog.
 */
async function world(t: TestContext, { confirmed = true, facts = true } = {}): Promise<World> {
  const repo = await createTempGitRepo({ runner, world: { committed: { 'package.json': PACKAGE, 'src/farewell.js': PLAIN, 'README.md': '# demo\n' } } });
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
  await repo.git(['branch', 'base']);

  for (const [name, text] of Object.entries(CRASHES)) fs.writeFileSync(path.join(scratch.path, `${name}.mjs`), text);
  const write = (files: Readonly<Record<string, string>>): void => {
    for (const [name, text] of Object.entries(files)) repo.write(name, text);
  };
  return {
    repo,
    async run(args, options = {}) {
      const preload = options.crash === undefined ? [] : ['--import', pathToFileURL(path.join(scratch.path, `${options.crash}.mjs`)).href];
      const result = await runner.run({ executable: process.execPath, args: [...preload, BIN, ...args], cwd: repo.dir, env: { ...env, ...options.env } });
      assert.equal(result.spawnError, undefined, 'the bin must start');
      return { exit: result.exitCode, stdout: Buffer.from(result.stdout).toString('utf8'), stderr: Buffer.from(result.stderr).toString('utf8') };
    },
    async stage(files) {
      write(files);
      await repo.git(['add', '--', ...Object.keys(files)]);
    },
    async commit(files) {
      write(files);
      await repo.commitAll('a change');
    },
  };
}

const linesOf = (text: string): string[] => text.split('\n').filter((line) => line !== '');
const warnings = ({ stderr }: Ran): string[] => linesOf(stderr).filter((line) => line.startsWith('gsd-atlas: warning: this commit was not checked'));

test('a break against the base exits 4 and its correction exits 0', async (t) => {
  const w = await world(t);
  await w.commit({ 'src/farewell.js': USES_IT });

  const broken = await w.run(['check', '--base', 'base']);
  assert.equal(broken.exit, 4, broken.stderr + broken.stdout);
  assert.match(broken.stdout, /^Approved way: .+$/m);
  assert.match(broken.stdout, /^Where: src\/farewell\.js \(node:widgets#frobnicate\)$/m);
  assert.match(broken.stdout, /^- .+\(source: .+; read 2026-01-01; version 24\.99\.0/m);
  assert.match(linesOf(broken.stdout).at(-1) ?? '', /^Checked \d+ rules?, \d+ not checked: 1 rule break\.$/);
  assert.deepEqual(await w.run(['check', '--base', 'base']), broken, 'the same check prints the same text');

  // The report tells the break in the words of the block that an agent's edit is refused with.
  const json = await w.run(['check', '--base', 'base', '--json']);
  assert.equal(json.exit, 4, json.stderr);
  const { data } = JSON.parse(json.stdout) as { readonly data: { readonly verdict: unknown } };
  const verdict = verdictSchema.parse(data.verdict);
  assert.ok(verdict.kind !== 'proceed');
  const block = renderBlock(verdict, { maxChars: Number.MAX_SAFE_INTEGER });
  assert.ok(broken.stdout.includes(block), `the report holds the block\n${block}\n---\n${broken.stdout}`);

  await w.commit({ 'src/farewell.js': PLAIN });
  const corrected = await w.run(['check', '--base', 'base']);
  assert.equal(corrected.exit, 0, corrected.stderr + corrected.stdout);
});

test('--staged judges what is staged, also when the working tree is clean, and the index of a commit', async (t) => {
  const w = await world(t);
  await w.stage({ 'src/farewell.js': USES_IT });
  w.repo.write('src/farewell.js', PLAIN);

  const staged = await w.run(['check', '--staged']);
  assert.equal(staged.exit, 4, staged.stderr + staged.stdout);
  assert.equal((await w.run(['check'])).exit, 0, 'the working tree is that of the last commit');
  assert.equal((await w.run(HOOK)).exit, 4, 'the commit hook stops the commit');

  // git gives a commit hook another index of the same git directory, such as for `git commit <path>`.
  const index = path.join(w.repo.dir, '.git', 'next-index');
  fs.copyFileSync(path.join(w.repo.dir, '.git', 'index'), index);
  await w.repo.git(['reset', '--quiet', '--', 'src/farewell.js']);
  assert.equal((await w.run(['check', '--staged'])).exit, 0, 'nothing is staged in the index of the worktree');
  const other = await w.run(['check', '--staged'], { env: { GIT_INDEX_FILE: '.git/next-index' } });
  assert.equal(other.exit, 4, other.stderr + other.stdout);
});

test('a shared rules folder given with --rules-dir adds its rules for this run', async (t) => {
  const w = await world(t);
  const shared = makeTempDir();
  t.after(() => shared.cleanup());
  const rule = [
    '---',
    'type: Governed Rule',
    'title: Use the team logger',
    'x-atlas-check: { kind: banned_import, specifier: invented-logger }',
    'x-atlas-approved-way: { text: Use the team module. }',
    'generated: { by: "human:owner-id", at: "2026-01-01T00:00:00Z" }',
    'verified:',
    '  - { by: "human:owner-id", at: "2026-01-01T00:00:00Z" }',
    '---',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(shared.path, 'logger.md'), rule);
  await w.commit({ 'src/log.js': "import log from 'invented-logger';\nexport const run = () => log();\n" });

  assert.equal((await w.run(['check', '--base', 'base'])).exit, 0);
  const judged = await w.run(['check', '--base', 'base', '--rules-dir', shared.path]);
  assert.equal(judged.exit, 4, judged.stderr + judged.stdout);
  assert.match(judged.stdout, /^Approved way: Use the team module\./m);
});

test('a changed rule file without a new approval exits 4, lists the approval first and offers no exception', async (t) => {
  const w = await world(t);
  const file = 'okf/atlas/rules/logger.md';
  const rule = (module: string): string =>
    [
      '---',
      'type: Governed Rule',
      'title: Use the team logger',
      `x-atlas-check: { kind: banned_import, specifier: ${module} }`,
      'x-atlas-approved-way: { text: Use the team module. }',
      'generated: { by: "human:owner-id", at: "2026-01-01T00:00:00Z" }',
      'verified:',
      '  - { by: "human:owner-id", at: "2026-01-01T00:00:00Z" }',
      '---',
      '',
    ].join('\n');
  await w.commit({ [file]: rule('invented-logger') });
  await w.repo.git(['branch', '--force', 'base']);
  await w.commit({ [file]: rule('invented-other') });

  const ran = await w.run(['check', '--base', 'base']);
  assert.equal(ran.exit, 4, ran.stderr + ran.stdout);
  const lines = linesOf(ran.stdout);
  assert.equal(lines[1], 'Approvals and exceptions in this change:', ran.stdout);
  assert.match(lines[2] ?? '', /^ {2}"okf\/atlas\/rules\/logger\.md": rule, (missing|outdated), /, ran.stdout);
  assert.match(ran.stdout, /\(atlas\/unreviewed-approval, /);
  assert.doesNotMatch(ran.stdout, /To ask for an exception/);
});

test('nothing staged and no difference to the base pass and say so, also before the first commit, which is all new', async (t) => {
  const w = await world(t);
  for (const args of [['check', '--staged'], ['check', '--base', 'base'], ['check']]) {
    const ran = await w.run(args);
    assert.equal(ran.exit, 0, `${args.join(' ')}\n${ran.stderr}`);
    assert.equal(linesOf(ran.stdout).at(-1), 'No file changed, so there was nothing to check.', args.join(' '));
  }

  await w.repo.git(['checkout', '--quiet', '--orphan', 'unborn']);
  await w.repo.git(['rm', '--quiet', '-r', '--cached', '.']);
  const empty = await w.run(['check', '--staged']);
  assert.equal(empty.exit, 0, empty.stderr + empty.stdout);
  assert.equal(linesOf(empty.stdout).at(-1), 'No file changed, so there was nothing to check.');

  await w.stage({ 'src/farewell.js': USES_IT });
  const first = await w.run(['check', '--staged']);
  assert.equal(first.exit, 4, first.stderr + first.stdout);
});

test('without a confirmed profile the check passes and says first that nothing is enforced', async (t) => {
  const w = await world(t, { confirmed: false });
  await w.commit({ 'src/farewell.js': USES_IT });
  const ran = await w.run(['check', '--base', 'base']);
  assert.equal(ran.exit, 0, ran.stderr + ran.stdout);
  assert.match(linesOf(ran.stdout)[0] ?? '', /^Nothing is enforced until a person confirms .*gsd-atlas profile confirm/);
  assert.match(ran.stdout, /^Advice, not enforced:$/m);
});

test('a change of documentation alone passes in CI and in the commit hook', async (t) => {
  const w = await world(t, { facts: false });

  // Without Node's data a change of code can not be checked: CI fails, and the commit goes ahead with a warning.
  await w.stage({ 'src/farewell.js': USES_IT });
  const hooked = await w.run(HOOK);
  assert.equal(hooked.exit, 0, hooked.stderr + hooked.stdout);
  assert.equal(warnings(hooked).length, 1, hooked.stderr);
  assert.match(warnings(hooked)[0] ?? '', /none of the \d+ rules? that apply could be checked \(.*Node's data is missing/);
  await w.repo.commitAll('a change of code');
  const unchecked = await w.run(['check', '--base', 'base']);
  assert.equal(unchecked.exit, 5, unchecked.stderr + unchecked.stdout);

  await w.repo.git(['branch', '--force', 'base']);
  await w.stage({ 'README.md': '# demo, changed\n' });
  const hook = await w.run(HOOK);
  assert.deepEqual([hook.exit, hook.stderr], [0, ''], hook.stdout);
  await w.repo.commitAll('a change of documentation');
  const ci = await w.run(['check', '--base', 'base']);
  assert.equal(ci.exit, 0, ci.stderr + ci.stdout);
  assert.equal(linesOf(ci.stdout).at(-1), 'No Atlas rule applies to the files of this change.');
});

test('a crash under --commit-hook lets the commit through', async (t) => {
  const w = await world(t);
  await w.stage({ 'src/farewell.js': USES_IT });
  // The host is running before anything crashes.
  assert.equal((await w.run(HOOK)).exit, 4);

  for (const crash of ['throws', 'rejects', 'unprintable'] as const) {
    const ran = await w.run(HOOK, { crash });
    assert.equal(ran.exit, 0, `${crash}\n${ran.stderr}`);
    assert.equal(warnings(ran).length, 1, `${crash}\n${ran.stderr}`);
    assert.match(warnings(ran)[0] ?? '', /Atlas broke off/);
  }

  const found = await w.run(HOOK, { crash: 'afterReport' });
  assert.equal(found.exit, 4, found.stderr);
  assert.match(found.stdout, /^Atlas blocked this change\.$/m);
  assert.deepEqual(warnings(found), []);

  // Without --commit-hook a crash ends as it did before: Node's own 1, or 2 where the command reports it.
  for (const [crash, exit] of [['throws', 1], ['rejects', 1], ['unprintable', 2]] as const) {
    const ran = await w.run(['check', '--staged'], { crash });
    assert.equal(ran.exit, exit, `${crash}\n${ran.stderr}`);
    assert.deepEqual(warnings(ran), [], crash);
  }
});

test('a refused command line under --commit-hook exits 1', async (t) => {
  const w = await world(t, { confirmed: false, facts: false });
  for (const crash of [undefined, 'throws'] as const) {
    const ran = await w.run([...HOOK, '--no-such-flag'], crash === undefined ? {} : { crash });
    assert.equal(ran.exit, 1, ran.stderr);
    assert.match(ran.stderr, /Usage: gsd-atlas/);
    assert.deepEqual(warnings(ran), []);
  }
});
