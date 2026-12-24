/**
 * The flow over a fresh clone (D-41, plan 05-44), run here on small local repositories with the synthetic catalog of the
 * test world, so it needs no network. The repositories, the module, its functions and every source line are invented.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { createTempGitRepo, makeTempDir } from '../src/test-kit/index.ts';
import { DEFAULT_REPO, STEPS, cloneAddress, runFlow } from './gsd-core-flow.ts';
import type { FlowResult } from './gsd-core-flow.ts';
import { PACKAGE } from './test-helpers/rule-world.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const runner = createRealRunner({ decide: allowAll });

/** One old use of an experimental function, and one use above the floor under a guard Atlas does not read. */
const FILES = {
  'package.json': PACKAGE,
  'src/greet.js': "export const greeting = 'hi';\n",
  'src/old.js': "import { frobnicate } from 'node:widgets';\nexport const held = frobnicate();\n",
  'src/tried.js': "import * as widgets from 'node:widgets';\nexport function late() {\n  try {\n    return widgets.newer();\n  } catch {\n    return null;\n  }\n}\n",
};

async function localRepo(t: TestContext, files: Readonly<Record<string, string>>): Promise<string> {
  const repo = await createTempGitRepo({ runner, world: { committed: files } });
  t.after(() => repo.cleanup());
  return repo.dir;
}

/** The script on `args`, with the synthetic catalog; its lines, and no folder left unless it is asked to keep one. */
async function flow(t: TestContext, args: readonly string[]): Promise<FlowResult & { readonly lines: readonly string[] }> {
  const lines: string[] = [];
  const io = { out: (line: string) => void lines.push(line), err: (line: string) => void lines.push(line) };
  const result = await runFlow(args, io, { facts: 'synthetic' });
  t.after(() => {
    if (result.folder !== null) fs.rmSync(result.folder, { recursive: true, force: true });
  });
  return { ...result, lines };
}

test('every step passes on a small local repository, and the findings of its files are counted', async (t) => {
  const source = await localRepo(t, FILES);
  const head = fs.readFileSync(path.join(source, 'src', 'old.js'), 'utf8');

  const ran = await flow(t, ['--repo', source, '--keep']);

  const said = ran.lines.join('\n');
  assert.equal(ran.exitCode, 0, said);
  for (const step of STEPS) assert.ok(ran.lines.some((line) => line.startsWith(`step ${step}: passed`)), `${step}\n${said}`);
  assert.equal(ran.lines.filter((line) => line.startsWith('step ')).length, STEPS.length, said);
  assert.ok(ran.lines.includes('findings atlas/experimental-api: breaks 1, advice 0'), said);
  assert.ok(ran.lines.includes('findings atlas/api-availability: breaks 0, advice 1'), said);
  assert.ok(ran.lines.includes('unread guards: 1'), said);

  // Everything the flow made is below one new temporary folder, and the source was not written to.
  assert.ok(ran.folder !== null, said);
  assert.ok(ran.folder.startsWith(`${fs.realpathSync(os.tmpdir())}${path.sep}`), ran.folder);
  for (const made of ['clone/.git', 'home', 'world/cache', 'world/state', 'world/user']) {
    assert.ok(fs.existsSync(path.join(ran.folder, made)), `${made}\n${said}`);
  }
  assert.equal(fs.readFileSync(path.join(source, 'src', 'old.js'), 'utf8'), head);
  const status = await runner.run({ executable: 'git', args: ['status', '--porcelain'], cwd: path.join(ran.folder, 'clone') });
  assert.equal(Buffer.from(status.stdout).toString('utf8'), '', 'every step leaves the clone as it found it');
});

test('a step that fails makes the script exit non-zero, the others still run, and its folder is removed', async (t) => {
  // Atlas writes no git hook where husky is found, so the commit step has nothing to commit through.
  const source = await localRepo(t, { ...FILES, '.husky/pre-commit': 'exit 0\n' });

  const ran = await flow(t, ['--repo', source]);

  const said = ran.lines.join('\n');
  assert.equal(ran.exitCode, 1, said);
  assert.ok(ran.lines.some((line) => line.startsWith('step commit: failed')), said);
  assert.ok(ran.lines.some((line) => line.startsWith('step existing-code: passed')), said);
  assert.ok(ran.folder !== null, said);
  assert.equal(fs.existsSync(ran.folder), false, ran.folder);
});

test('a repository that can not be cloned ends the flow and leaves no folder', async (t) => {
  const nowhere = makeTempDir();
  t.after(() => nowhere.cleanup());

  const ran = await flow(t, ['--repo', nowhere.path]);

  const said = ran.lines.join('\n');
  assert.equal(ran.exitCode, 1, said);
  assert.ok(ran.lines.some((line) => line.startsWith('step clone: failed')), said);
  assert.ok(ran.lines.some((line) => line.startsWith('step judge-clone: skipped')), said);
  assert.ok(ran.folder !== null, said);
  assert.equal(fs.existsSync(ran.folder), false, ran.folder);
});

test('a local path outside the temporary folder is refused before anything is made', async (t) => {
  const inside = makeTempDir();
  t.after(() => inside.cleanup());
  const link = path.join(inside.path, 'link');
  fs.symlinkSync(ROOT, link);

  for (const address of [ROOT, `file://${ROOT}`, link, '.', '-u', 'ext::sh -c true', os.tmpdir()]) {
    assert.throws(() => cloneAddress(address), /temporary folder/, address);
    const ran = await flow(t, ['--repo', address]);
    assert.equal(ran.exitCode, 1, address);
    assert.equal(ran.folder, null, address);
  }
  assert.equal(cloneAddress(DEFAULT_REPO), DEFAULT_REPO);
  assert.equal(cloneAddress(inside.path), fs.realpathSync(inside.path));
});

test('the arguments are those of the usage line', async (t) => {
  for (const args of [['--nope'], ['--repo'], ['extra']]) {
    const ran = await flow(t, args);
    assert.equal(ran.exitCode, 1, args.join(' '));
    assert.equal(ran.folder, null, args.join(' '));
    assert.ok(ran.lines.some((line) => line.startsWith('usage: ')), ran.lines.join('\n'));
  }
});
