import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';

import type { HostClient } from '../host-client/index.ts';
import { makeTempDir, realPath } from '../test-kit/index.ts';
import type { TempDir } from '../test-kit/index.ts';
import { runCli } from './index.ts';

// The layout under test is the one published documentation gives for Claude Agent in Xcode. No test here, and nothing
// else in this repository, has run against a real Xcode. Every path is under a temporary home.

const NODE = '/opt/node/bin/node';
const ENTRY = '/opt/gsd-atlas/dist/bin/gsd-atlas-mcp.js';
const SKILLS = path.resolve(import.meta.dirname, '..', '..', 'skills');
const OURS = { type: 'stdio', command: NODE, args: [ENTRY] };
const NAMED = ['init', '--agent', 'xcode-claude'];
const BACKUP = '.gsd-atlas-backup';
const FOREIGN = { numStartups: 3, mcpServers: { other: { type: 'stdio', command: 'other', args: ['--x'] } } };

interface Envelope {
  readonly data: {
    readonly hosts: ReadonlyArray<{ readonly agent: string; readonly file: string; readonly action: string; readonly reason?: string }>;
    readonly files: readonly unknown[];
  };
}

const temps: TempDir[] = [];
afterEach(() => {
  for (const temp of temps.splice(0)) temp.cleanup();
});

const client: HostClient = {
  async handle() {
    throw new Error('init must not contact the host');
  },
};

function world() {
  const temp = makeTempDir();
  temps.push(temp);
  const base = realPath(temp.path);
  const home = path.join(base, 'home');
  const cwd = path.join(base, 'work');
  fs.mkdirSync(home);
  fs.mkdirSync(cwd);
  const assistant = path.join(home, 'Library', 'Developer', 'Xcode', 'CodingAssistant');
  const folder = path.join(assistant, 'ClaudeAgentConfig');
  const file = path.join(folder, '.claude.json');

  return {
    home,
    assistant,
    folder,
    file,
    /** The folder as it was listed on a Mac: the file, `backups/`, `sessions/` and a skill of someone else. */
    seed(value: unknown = { mcpServers: {} }): Buffer {
      for (const name of ['backups', 'sessions', 'their-skill']) fs.mkdirSync(path.join(folder, name), { recursive: true });
      fs.writeFileSync(file, typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`);
      return fs.readFileSync(file);
    },
    async run(argv: readonly string[], command: string = NODE) {
      const stdout: string[] = [];
      const stderr: string[] = [];
      const code = await runCli(argv, {
        client,
        version: () => '9.9.9',
        stdout: { write: (text: string) => stdout.push(text) },
        stderr: { write: (text: string) => stderr.push(text) },
        init: { home, cwd, platform: 'darwin', env: {}, mcp: { command, args: [ENTRY] }, skillsSource: SKILLS },
      });
      // A usage error prints no envelope, so that the exit code is what a test reports.
      const envelope = (stdout.length === 0 ? { data: { hosts: [], files: [] } } : JSON.parse(stdout.join(''))) as Envelope;
      return { code, envelope, stderr: stderr.join('') };
    },
  };
}

const listing = (dir: string): string[] => fs.readdirSync(dir, { recursive: true }).map(String).sort();
const json = (file: string): unknown => JSON.parse(fs.readFileSync(file, 'utf8'));
const xcodeLines = (stderr: string): string[] => stderr.split('\n').filter((line) => /xcode/i.test(line));

describe('gsd-atlas init and Claude Agent in Xcode', () => {
  it('xcode targets install in the reported layout', async () => {
    const at = world();
    const original = at.seed();
    const before = listing(at.home);

    const done = await at.run(NAMED);

    assert.equal(done.code, 0, done.stderr);
    assert.deepEqual(done.envelope.data.hosts, [{ agent: 'xcode-claude', file: at.file, action: 'updated' }]);
    assert.deepEqual(done.envelope.data.files, [], 'no skills and no hooks');
    assert.deepEqual(json(at.file), { mcpServers: { 'gsd-atlas': OURS } });
    assert.deepEqual(fs.readFileSync(`${at.file}${BACKUP}`), original);
    assert.deepEqual(listing(at.home), [...before, path.relative(at.home, `${at.file}${BACKUP}`)].sort(), 'only the backup is new');
    assert.match(done.stderr, /restart Xcode/);
    assert.match(done.stderr, /published documentation and has not been tested in Xcode/);

    const installed = fs.readFileSync(at.file);
    const again = await at.run(NAMED);
    assert.equal(again.envelope.data.hosts[0]!.action, 'unchanged');
    assert.deepEqual(fs.readFileSync(at.file), installed);
    assert.doesNotMatch(again.stderr, /restart/);

    const removed = await at.run([...NAMED, '--remove']);
    assert.equal(removed.code, 0, removed.stderr);
    assert.equal(removed.envelope.data.hosts[0]!.action, 'removed');
    assert.deepEqual(json(at.file), { mcpServers: {} });
    assert.match(removed.stderr, /restart Xcode/);
  });

  it('no Xcode folder, nothing written', async () => {
    const at = world();
    // A CodingAssistant folder with only the Codex one in it is not Claude Agent's.
    fs.mkdirSync(path.join(at.assistant, 'codex'), { recursive: true });
    const before = listing(at.home);

    for (const argv of [NAMED, [...NAMED, '--remove']]) {
      const done = await at.run(argv);
      assert.equal(done.code, 0, done.stderr);
      assert.deepEqual(done.envelope.data.hosts, [{ agent: 'xcode-claude', file: at.file, action: 'skipped', reason: 'not_detected' }]);
      assert.doesNotMatch(done.stderr, /restart|tested in Xcode/);
    }
    for (const argv of [['init'], ['init', '--remove']]) {
      assert.deepEqual(xcodeLines((await at.run(argv)).stderr), [], argv.join(' '));
    }
    assert.deepEqual(listing(at.home), before);
  });

  it('a plain init and a plain --remove leave the Xcode file byte-identical', async () => {
    const at = world();
    const original = at.seed(FOREIGN);
    const before = listing(at.home);

    const plain = await at.run(['init']);

    assert.equal(plain.code, 0, plain.stderr);
    assert.deepEqual(plain.envelope.data.hosts.map((host) => host.agent), ['claude', 'cursor', 'codex']);
    assert.equal(xcodeLines(plain.stderr).length, 1, plain.stderr);
    assert.match(plain.stderr, /gsd-atlas init --agent xcode-claude/);
    assert.doesNotMatch(plain.stderr, /restart|reload/i);
    assert.deepEqual(xcodeLines((await at.run(['init', '--remove'])).stderr), [], 'no entry, nothing to say');
    assert.deepEqual(fs.readFileSync(at.file), original);
    assert.deepEqual(listing(at.home), before);

    await at.run(NAMED);
    const installed = fs.readFileSync(at.file);
    assert.deepEqual(xcodeLines((await at.run(['init'])).stderr), [], 'the entry is current');

    const stale = await at.run(['init'], '/opt/other/bin/node');
    assert.match(stale.stderr, /does not update/);
    assert.match(stale.stderr, /gsd-atlas init --agent xcode-claude/);

    for (const argv of [['init', '--remove'], ['init', '--remove', '--dry-run']]) {
      const removing = await at.run(argv);
      assert.equal(removing.code, 0, removing.stderr);
      assert.equal(xcodeLines(removing.stderr).length, 1, removing.stderr);
      assert.match(removing.stderr, /still holds the gsd-atlas entry/);
      assert.match(removing.stderr, /gsd-atlas init --agent xcode-claude --remove/);
      assert.deepEqual(fs.readFileSync(at.file), installed);
    }
  });

  it('a plain --remove says when the Xcode file cannot be checked', async () => {
    const at = world();
    const original = at.seed('{ not json');

    const removing = await at.run(['init', '--remove']);

    assert.equal(removing.code, 0, removing.stderr);
    assert.match(removing.stderr, /could not check .*\.claude\.json/);
    assert.deepEqual(fs.readFileSync(at.file), original);
  });

  it('foreign entries are kept through install and --remove', async () => {
    const at = world();
    at.seed(FOREIGN);

    await at.run(NAMED);
    assert.deepEqual(json(at.file), { ...FOREIGN, mcpServers: { ...FOREIGN.mcpServers, 'gsd-atlas': OURS } });

    await at.run([...NAMED, '--remove']);
    assert.deepEqual(json(at.file), FOREIGN);
  });

  it('creates .claude.json where only the folder exists', async () => {
    const at = world();
    fs.mkdirSync(at.folder, { recursive: true });

    const done = await at.run(NAMED);

    assert.equal(done.envelope.data.hosts[0]!.action, 'created');
    assert.deepEqual(json(at.file), { mcpServers: { 'gsd-atlas': OURS } });
    assert.deepEqual(fs.readdirSync(at.folder), ['.claude.json']);
  });

  it('a dry run reports and writes nothing', async () => {
    const at = world();
    const original = at.seed(FOREIGN);
    const before = listing(at.home);

    const done = await at.run([...NAMED, '--dry-run']);

    assert.equal(done.envelope.data.hosts[0]!.action, 'updated');
    assert.match(done.stderr, /has not been tested in Xcode/);
    assert.doesNotMatch(done.stderr, /restart/);
    assert.deepEqual(fs.readFileSync(at.file), original);
    assert.deepEqual(listing(at.home), before);
  });

  it('refuses a file that does not parse and leaves it as it is', async () => {
    const at = world();
    const original = at.seed('{ not json');

    const done = await at.run(NAMED);

    assert.equal(done.code, 2);
    assert.equal(done.envelope.data.hosts[0]!.action, 'refused');
    assert.deepEqual(fs.readFileSync(at.file), original);
  });
});
