/**
 * Whether the ESLint config files on the way from a checked file to the root are those of the last commit (D-51;
 * plan 05-31), on real temporary git repositories. Every file and line is invented.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { allowAll, createRealRunner } from '../command-runner/index.ts';
import type { LintPort } from '../rulebook/index.ts';
import { createSourceTree } from '../source-tree/index.ts';
import type { SourceTree } from '../source-tree/index.ts';
import { createTempGitRepo } from '../test-kit/index.ts';
import type { TempGitRepo } from '../test-kit/index.ts';
import { ESLINT_CONFIG_FILES, eslintConfigState, guardLinterPort } from './linter-config.ts';

const setup = createRealRunner({ decide: allowAll });
const CONFIG = 'export default [\n  { rules: {} },\n];\n';
const OTHER = 'export default [\n  { rules: {} },\n]; // changed\n';
const COMMITTED: Readonly<Record<string, string>> = { 'eslint.config.js': CONFIG, 'src/deep/a.js': 'export const a = 1;\n', 'lib/b.js': 'export const b = 1;\n' };
const FILES = ['src/deep/a.js'];

interface World {
  readonly repo: TempGitRepo;
  readonly tree: SourceTree;
  state(files?: readonly string[], tree?: SourceTree): Promise<string>;
}

async function world(t: TestContext, committed: Readonly<Record<string, string>> = COMMITTED, ignored: readonly string[] = []): Promise<World> {
  const repo = await createTempGitRepo({ runner: setup, world: { committed, ignored } });
  t.after(() => repo.cleanup());
  const tree = createSourceTree({ runner: createRealRunner(), repoDir: repo.dir, envOverlay: repo.envOverlay });
  return { repo, tree, state: (files = FILES, used = tree) => eslintConfigState({ sourceTree: used, repoDir: repo.dir, files }) };
}

test('the committed config is equal', async (t) => {
  assert.equal(await (await world(t)).state(), 'committed');
});

test('a config that was changed, added or removed differs', async (t) => {
  const changes: Readonly<Record<string, (repo: TempGitRepo) => Promise<void> | void>> = {
    'changed on disk': (repo) => repo.write('eslint.config.js', OTHER),
    'changed and staged': async (repo) => {
      repo.write('eslint.config.js', OTHER);
      await repo.git(['add', '--', 'eslint.config.js']);
    },
    'staged alone': async (repo) => {
      repo.write('eslint.config.js', OTHER);
      await repo.git(['add', '--', 'eslint.config.js']);
      repo.write('eslint.config.js', CONFIG);
    },
    'added and untracked': (repo) => repo.write('src/eslint.config.mjs', CONFIG),
    'added and staged': async (repo) => {
      repo.write('src/deep/eslint.config.ts', CONFIG);
      await repo.git(['add', '--', 'src/deep/eslint.config.ts']);
    },
    'removed from disk': (repo) => repo.remove('eslint.config.js'),
    'removed and staged': async (repo) => {
      await repo.git(['rm', '--quiet', '--', 'eslint.config.js']);
    },
  };
  for (const [name, change] of Object.entries(changes)) {
    const made = await world(t);
    await change(made.repo);
    assert.equal(await made.state(), 'differs', name);
  }
  const ignored = await world(t, COMMITTED, ['src/eslint.config.js']);
  ignored.repo.write('src/eslint.config.js', CONFIG);
  assert.equal(await ignored.state(), 'differs', 'added and ignored by git');
});

test('only the folders from a checked file to the root count', async (t) => {
  const made = await world(t);
  made.repo.write('lib/eslint.config.js', OTHER);
  assert.equal(await made.state(), 'committed');
  assert.equal(await made.state(['src/deep/a.js', 'lib/b.js']), 'differs');
});

test('the bytes decide, and only the line ends are ignored', async (t) => {
  const made = await world(t);
  const file = path.join(made.repo.dir, 'eslint.config.js');
  made.repo.write('eslint.config.js', CONFIG.replaceAll('\n', '\r\n'));
  assert.equal(await made.state(), 'committed');
  // The same size and the same time stamp, and another byte.
  const stamp = new Date('2026-01-01T00:00:00Z');
  made.repo.write('eslint.config.js', CONFIG.replace('rules', 'ruleZ'));
  fs.utimesSync(file, stamp, stamp);
  assert.equal(await made.state(), 'differs');
});

test('a comparison that fails counts as changed', async (t) => {
  const made = await world(t);
  const failing = (method: 'resolveCommit' | 'listTree' | 'listStaged' | 'readBlobs'): SourceTree => ({
    ...made.tree,
    [method]: () => Promise.reject(new Error('git was cut')),
  });
  for (const method of ['resolveCommit', 'listTree', 'listStaged', 'readBlobs'] as const) {
    assert.equal(await made.state(FILES, failing(method)), 'differs', method);
  }

  made.repo.write('eslint.config.js', `${CONFIG}//${'x'.repeat(2 * 1024 * 1024)}\n`);
  assert.equal(await made.state(), 'differs', 'too large');
  made.repo.remove('eslint.config.js');
  fs.symlinkSync('lib/b.js', path.join(made.repo.dir, 'eslint.config.js'));
  assert.equal(await made.state(), 'differs', 'a link');
  made.repo.remove('eslint.config.js');
  made.repo.write('eslint.config.js/kept', 'x');
  assert.equal(await made.state(), 'differs', 'a folder');

  const linked = await world(t);
  fs.symlinkSync('eslint.config.js', path.join(linked.repo.dir, 'eslint.config.cjs'));
  await linked.repo.commitAll('a committed link');
  assert.equal(await linked.state(), 'differs', 'a committed link');

  const conflicted = await world(t);
  await conflicted.repo.git(['switch', '--quiet', '-c', 'other']);
  conflicted.repo.write('eslint.config.js', OTHER);
  await conflicted.repo.commitAll('theirs');
  await conflicted.repo.git(['switch', '--quiet', 'main']);
  conflicted.repo.write('eslint.config.js', CONFIG.replace('rules', 'ruleZ'));
  await conflicted.repo.commitAll('ours');
  await assert.rejects(conflicted.repo.git(['merge', 'other']));
  assert.equal(await conflicted.state(), 'differs', 'conflicted');

  const fresh = await world(t, {});
  fresh.repo.write('eslint.config.js', CONFIG);
  fresh.repo.write('src/a.js', 'export const a = 1;\n');
  await fresh.repo.git(['add', '--', '.']);
  assert.equal(await fresh.state(['src/a.js']), 'differs', 'no commit yet');
});

test('a repository without an ESLint config says so to everyone', async (t) => {
  const made = await world(t, { 'src/deep/a.js': 'export const a = 1;\n' });
  assert.equal(await made.state(), 'none');
  // A config above the repository changes nothing about it.
  fs.writeFileSync(path.join(made.repo.dir, '..', 'eslint.config.js'), CONFIG);
  assert.equal(await made.state(), 'none');

  // One of the two checked files has a config above it, the other has none.
  made.repo.write('lib/eslint.config.js', CONFIG);
  assert.equal(await made.state(['src/deep/a.js', 'lib/b.js']), 'none');
  assert.equal(await made.state(['lib/b.js']), 'differs');

  const fresh = await world(t, {});
  fresh.repo.write('src/a.js', 'export const a = 1;\n');
  assert.equal(await fresh.state(['src/a.js']), 'none', 'no commit and no config');

  let started = 0;
  const port: LintPort = () => {
    started += 1;
    return Promise.resolve({ ok: true, files: [] });
  };
  for (const askedThrough of ['ask', 'command'] as const) {
    const guarded = guardLinterPort(port, { askedThrough, sourceTree: fresh.tree, repoDir: fresh.repo.dir });
    assert.deepEqual(await guarded({ rules: [{ id: 'no-eval' }], files: [{ path: 'src/a.js', content: '' }] }), { ok: false, reason: 'linter_config_error' });
  }
  assert.equal(started, 0);
});

test('the names are those of the installed ESLint', () => {
  const source = fs.readFileSync(path.resolve(import.meta.dirname, '..', '..', 'node_modules', 'eslint', 'lib', 'config', 'config-loader.js'), 'utf8');
  const list = /const FLAT_CONFIG_FILENAMES = \[([^\]]*)\]/.exec(source)?.[1];
  assert.ok(list !== undefined, 'the installed ESLint names its config files');
  assert.deepEqual([...ESLINT_CONFIG_FILES], [...list.matchAll(/"([^"]+)"|'([^']+)'/g)].map((match) => match[1] ?? match[2]));
});
