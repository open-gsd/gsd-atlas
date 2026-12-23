import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';

import { hostPaths } from '../host-client/index.ts';
import type { HostClient } from '../host-client/index.ts';
import { makeTempDir, realPath } from '../test-kit/index.ts';
import type { TempDir } from '../test-kit/index.ts';
import { runCli } from './index.ts';
import { installSkills, removeSkills } from './init-skills.ts';

const SKILLS = path.resolve(import.meta.dirname, '..', '..', 'skills');
const NAMES = ['gsd-atlas', 'gsd-atlas-module-author'];

const temps: TempDir[] = [];
afterEach(() => {
  for (const temp of temps.splice(0)) temp.cleanup();
});

/** A home with `.claude/`, and a working directory that is a git repository. */
function world(): { readonly home: string; readonly repo: string; readonly skills: string } {
  const temp = makeTempDir();
  temps.push(temp);
  const base = realPath(temp.path);
  const home = path.join(base, 'home');
  const repo = path.join(base, 'repo');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'a.txt'), 'text\n');
  return { home, repo, skills: path.join(home, '.claude', 'skills') };
}

const listing = (dir: string): string[] => fs.readdirSync(dir, { recursive: true }).map(String).sort();

const client: HostClient = {
  async handle() {
    throw new Error('init must not contact the host');
  },
};

async function init(home: string, cwd: string, argv: readonly string[]): Promise<{ readonly code: number; readonly stdout: string }> {
  const stdout: string[] = [];
  const code = await runCli(argv, {
    client,
    version: () => '9.9.9',
    stdout: { write: (text: string) => stdout.push(text) },
    stderr: { write: () => true },
    init: {
      home,
      cwd,
      platform: process.platform,
      env: {},
      mcp: { command: process.execPath, args: [path.join(home, 'gsd-atlas-mcp.js')] },
      claude: () => ({
        skillsDir: SKILLS,
        cliEntry: path.join(home, 'gsd-atlas.js'),
        userDir: path.join(home, '..', 'user'),
        hostPaths: hostPaths({ cacheRoot: path.join(home, '..', 'cache'), majorVersion: 0, platform: process.platform, tmpDir: '/tmp' }),
        pickPort: async () => 21000,
      }),
    },
  });
  return { code, stdout: stdout.join('') };
}

describe('gsd-atlas init and the skills of Claude Code', () => {
  it('skills installed at user scope, repository untouched', async () => {
    const { home, repo, skills } = world();
    const before = listing(repo);

    const done = await init(home, repo, ['init', '--agent', 'claude']);

    assert.equal(done.code, 0, done.stdout);
    for (const name of NAMES) {
      assert.ok(fs.existsSync(path.join(skills, name, 'SKILL.md')), `${name} is installed`);
      assert.deepEqual(fs.readFileSync(path.join(skills, name, 'SKILL.md')), fs.readFileSync(path.join(SKILLS, name, 'SKILL.md')));
    }
    assert.deepEqual(listing(repo), before);
  });

  it('keeps a third-party skill folder and changes nothing on a second run', async () => {
    const { home, skills } = world();
    fs.mkdirSync(path.join(skills, 'other'), { recursive: true });
    fs.writeFileSync(path.join(skills, 'other', 'SKILL.md'), 'theirs\n');

    const first = await installSkills({ home, target: 'claude', sourceDir: SKILLS });
    const second = await installSkills({ home, target: 'claude', sourceDir: SKILLS });

    assert.deepEqual(first.map((each) => each.action), ['created', 'created']);
    assert.deepEqual(second.map((each) => each.action), ['unchanged', 'unchanged']);
    assert.equal(fs.readFileSync(path.join(skills, 'other', 'SKILL.md'), 'utf8'), 'theirs\n');
    assert.deepEqual(fs.readdirSync(skills).sort(), [...NAMES, 'other'].sort(), 'no temporary folder remains');
  });

  it('replaces an Atlas folder that differs, extra files included', async () => {
    const { home, skills } = world();
    await installSkills({ home, target: 'claude', sourceDir: SKILLS });
    fs.writeFileSync(path.join(skills, 'gsd-atlas', 'SKILL.md'), 'edited\n');
    fs.writeFileSync(path.join(skills, 'gsd-atlas', 'left-over.md'), 'old\n');

    const again = await installSkills({ home, target: 'claude', sourceDir: SKILLS });

    assert.deepEqual(again.map((each) => each.action), ['updated', 'unchanged']);
    assert.deepEqual(fs.readdirSync(path.join(skills, 'gsd-atlas')), ['SKILL.md']);
    assert.deepEqual(fs.readdirSync(skills).sort(), NAMES);
  });

  it('a dry run reports and writes nothing', async () => {
    const { home, skills } = world();

    const planned = await installSkills({ home, target: 'claude', sourceDir: SKILLS, dryRun: true });

    assert.deepEqual(planned.map((each) => each.action), ['created', 'created']);
    assert.ok(!fs.existsSync(skills));
  });

  it('leaves a skill folder that is a link, and what it points at', { skip: process.platform === 'win32' }, async () => {
    const { home, skills } = world();
    const own = path.join(home, 'my-clone');
    fs.mkdirSync(own, { recursive: true });
    fs.writeFileSync(path.join(own, 'SKILL.md'), 'being written\n');
    fs.mkdirSync(skills, { recursive: true });
    fs.symlinkSync(own, path.join(skills, 'gsd-atlas'));

    const installed = await installSkills({ home, target: 'claude', sourceDir: SKILLS });
    const removed = await removeSkills({ home, target: 'claude' });

    assert.deepEqual(installed.map((each) => each.action), ['skipped', 'created']);
    assert.deepEqual(removed.map((each) => each.action), ['skipped', 'removed']);
    assert.ok(fs.lstatSync(path.join(skills, 'gsd-atlas')).isSymbolicLink());
    assert.equal(fs.readFileSync(path.join(own, 'SKILL.md'), 'utf8'), 'being written\n');
  });

  it('--remove deletes only the two Atlas skill folders', async () => {
    const { home, repo, skills } = world();
    fs.mkdirSync(path.join(skills, 'other'), { recursive: true });
    fs.writeFileSync(path.join(skills, 'other', 'SKILL.md'), 'theirs\n');
    await init(home, repo, ['init', '--agent', 'claude']);
    assert.deepEqual(fs.readdirSync(skills).sort(), [...NAMES, 'other'].sort());

    const done = await init(home, repo, ['init', '--agent', 'claude', '--remove']);

    assert.equal(done.code, 0, done.stdout);
    assert.deepEqual(fs.readdirSync(skills), ['other']);
    assert.deepEqual(listing(repo), ['.git', 'a.txt']);
  });
});
