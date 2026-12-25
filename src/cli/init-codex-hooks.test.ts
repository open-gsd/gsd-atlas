import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';

import { HOOK_COMMAND_TIMEOUT_MS, hostPaths } from '../host-client/index.ts';
import type { Envelope, HostClient } from '../host-client/index.ts';
import { makeTempDir, realPath } from '../test-kit/index.ts';
import type { TempDir } from '../test-kit/index.ts';
import { CODEX_HOOK_EVENTS, codexHooksFile, removeCodexHooks, renderCodexHooks } from './init-codex-hooks.ts';
import type { UserFile } from './init-files.ts';
import { runCli } from './index.ts';

const NODE = '/opt/node/bin/node';
const ENTRY = '/opt/gsd-atlas/dist/bin/gsd-atlas.js';
const LAUNCH = { nodePath: NODE, cliEntry: ENTRY };
const EVENTS = ['PreToolUse', 'PostToolUse', 'Stop', 'SessionStart', 'PreCompact'];

const command = (word: string, node = NODE, entry = ENTRY): string => `'${node}' '${entry}' hook codex ${word}`;

/** The entries Atlas writes for `node` and `entry`, one group for each event. */
function atlasHooks(node = NODE, entry = ENTRY): Record<string, unknown[]> {
  const group = (word: string, timeout: number, matcher?: string) => [
    { ...(matcher === undefined ? {} : { matcher }), hooks: [{ type: 'command', command: command(word, node, entry), timeout }] },
  ];
  return {
    PreToolUse: group('pre-tool-use', 5, 'apply_patch|Edit|Write|Bash'),
    PostToolUse: group('post-tool-use', 10, 'Bash'),
    Stop: group('stop', 10),
    SessionStart: group('session-start', 10),
    PreCompact: group('pre-compact', 10),
  };
}

const userFile = (text: string): UserFile => ({ text, bom: false, eol: '\n', digest: '' });
const fileOf = (value: unknown): UserFile => userFile(`${JSON.stringify(value, null, 2)}\n`);

function textOf(result: { readonly kind: string; readonly text?: string; readonly reason?: string }): string {
  assert.equal(result.kind, 'ok', result.reason);
  return result.text as string;
}

/** Hooks of the person: a group on an event Atlas uses, an event it does not use, and a key of its own. */
const STRANGER = {
  description: 'mine',
  hooks: {
    PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: '/usr/local/bin/policy', timeout: 30 }] }],
    UserPromptSubmit: [{ hooks: [{ type: 'command', command: '/usr/local/bin/notes' }] }],
    Stop: [],
  },
};

describe('the file Codex reads a person\'s hooks from', () => {
  it('is hooks.json in ~/.codex, or in CODEX_HOME when that is set', () => {
    assert.deepEqual(codexHooksFile({ env: {}, home: '/home/p' }), { file: path.join('/home/p', '.codex', 'hooks.json') });
    assert.deepEqual(codexHooksFile({ env: { CODEX_HOME: '' }, home: '/home/p' }), { file: path.join('/home/p', '.codex', 'hooks.json') });
    assert.deepEqual(codexHooksFile({ env: { CODEX_HOME: '/srv/codex' }, home: '/home/p' }), { file: path.join('/srv/codex', 'hooks.json') });
  });

  it('refuses a relative CODEX_HOME and says so', () => {
    const found = codexHooksFile({ env: { CODEX_HOME: 'codex' }, home: '/home/p' });

    assert.ok('refused' in found);
    assert.match(found.refused, /CODEX_HOME must be an absolute path/);
    assert.equal(found.given, 'codex');
  });
});

describe('Atlas\'s entries in hooks.json', () => {
  it('a new file holds the five entries and nothing else', () => {
    assert.deepEqual(JSON.parse(textOf(renderCodexHooks(null, LAUNCH))), { hooks: atlasHooks() });
  });

  it('each timeout is above the time the command gives the host, with a second for Node to start', () => {
    assert.deepEqual(CODEX_HOOK_EVENTS.map((each) => each.event), EVENTS);
    for (const each of CODEX_HOOK_EVENTS) assert.ok(each.timeout > Math.ceil(HOOK_COMMAND_TIMEOUT_MS / 1000), each.event);
  });

  it('a stranger\'s hooks stay as they are', () => {
    const installed = textOf(renderCodexHooks(fileOf(STRANGER), LAUNCH));
    const root = JSON.parse(installed) as { description: string; hooks: Record<string, unknown[]> };
    const atlas = atlasHooks();

    assert.equal(root.description, 'mine');
    assert.deepEqual(root.hooks['PreToolUse'], [...STRANGER.hooks.PreToolUse, ...(atlas['PreToolUse'] as unknown[])]);
    assert.deepEqual(root.hooks['UserPromptSubmit'], STRANGER.hooks.UserPromptSubmit);
    assert.deepEqual(root.hooks['Stop'], atlas['Stop']);

    const again = renderCodexHooks(userFile(installed), LAUNCH);
    assert.equal(again.kind === 'ok' && again.changed, false);
    assert.equal(textOf(again), installed);

    const removed = removeCodexHooks(userFile(installed), fileOf(STRANGER).text);
    assert.equal(textOf(removed), fileOf(STRANGER).text);
    assert.equal(removed.kind === 'ok' && removed.onlyAtlas, false);
  });

  it('entries of another install path are replaced where they are, and removed', () => {
    const elsewhere = atlasHooks('/old place/node', '/old place/dist/bin/gsd-atlas.ts');
    const later = { hooks: [{ type: 'command', command: '/usr/local/bin/later' }] };
    const before = fileOf({ hooks: { ...elsewhere, Stop: [...(elsewhere['Stop'] as unknown[]), later] } });

    const installed = JSON.parse(textOf(renderCodexHooks(before, LAUNCH))) as { hooks: Record<string, unknown[]> };
    assert.deepEqual(installed.hooks, { ...atlasHooks(), Stop: [...(atlasHooks()['Stop'] as unknown[]), later] });

    assert.deepEqual(JSON.parse(textOf(removeCodexHooks(before))), { hooks: { Stop: [later] } });
  });

  it('removes its own hook from a group that also holds another, and from an event it no longer uses', () => {
    const other = { type: 'command', command: '/usr/local/bin/other' };
    const mine = { type: 'command', command: command('stop'), timeout: 10 };

    const removed = removeCodexHooks(fileOf({ hooks: { PostToolUseFailure: [{ hooks: [other, mine] }] } }));

    assert.deepEqual(JSON.parse(textOf(removed)), { hooks: { PostToolUseFailure: [{ hooks: [other] }] } });
  });

  it('recognises only the command of a gsd-atlas entry file with hook codex', () => {
    const others = [
      command('stop', NODE, '/opt/other/bin/other.js'),
      `'${NODE}' '${ENTRY}' hook session-start`,
      command('unknown-word'),
      `${command('stop')} && true`,
      `${NODE} ${ENTRY} hook codex stop`,
    ];
    const text = fileOf({ hooks: { Stop: [{ hooks: others.map((each) => ({ type: 'command', command: each })) }] } });

    const removed = removeCodexHooks(text);

    assert.equal(removed.kind === 'ok' && removed.changed, false);
    assert.equal(textOf(removed), text.text);
  });

  it('says that nothing but Atlas\'s entries was in the file, unless the person had the file before', () => {
    const installed = userFile(textOf(renderCodexHooks(null, LAUNCH)));
    const only = (result: ReturnType<typeof removeCodexHooks>): boolean => result.kind === 'ok' && result.onlyAtlas;

    assert.equal(only(removeCodexHooks(installed)), true);
    assert.equal(only(removeCodexHooks(installed, '{ "hooks": {} }\n')), false);
    assert.equal(only(removeCodexHooks(fileOf({ description: 'mine', hooks: atlasHooks() }))), false);
    assert.equal(only(removeCodexHooks(fileOf({ hooks: {} }))), false);
  });

  it('keeps the indentation and the line ending of the file', () => {
    const text = '{\r\n\t"hooks": {}\r\n}\r\n';

    const installed = textOf(renderCodexHooks({ text, bom: false, eol: '\r\n', digest: '' }, LAUNCH));

    assert.match(installed, /\r\n\t"hooks": \{\r\n\t\t"PreToolUse"/);
    assert.doesNotMatch(installed, /(?<!\r)\n/);
  });

  it('refuses what it cannot read', () => {
    for (const text of ['{ not json', '[]', '{ "hooks": [] }', '{ "hooks": { "Stop": {} } }']) {
      assert.equal(renderCodexHooks(userFile(text), LAUNCH).kind, 'refused', text);
      assert.equal(removeCodexHooks(userFile(text)).kind, 'refused', text);
    }
  });
});

interface FileResult {
  readonly agent: string;
  readonly file: string;
  readonly action: string;
  readonly change: string;
  readonly reason?: string;
}

interface Outcome {
  readonly code: number;
  readonly stderr: string;
  readonly hosts: ReadonlyArray<{ readonly agent: string; readonly action: string; readonly reason?: string }>;
  /** The results for hooks.json files, without those of the skills. */
  readonly hooks: readonly FileResult[];
}

interface Rig {
  readonly home: string;
  /** A repository with a `.codex` folder of its own, where every run works. */
  readonly repo: string;
  readonly hooksFile: string;
  readonly config: string;
  run(argv: readonly string[], options?: { readonly env?: Record<string, string>; readonly platform?: NodeJS.Platform }): Promise<Outcome>;
}

const rigs: TempDir[] = [];

afterEach(() => {
  for (const tmp of rigs.splice(0)) tmp.cleanup();
});

const client: HostClient = {
  async handle(): Promise<Envelope> {
    throw new Error('init must not contact the host');
  },
};

/** A home with a Codex folder, and `init` with what the bin supplies. */
function makeRig(codexFolder = true): Rig {
  const tmp = makeTempDir();
  rigs.push(tmp);
  const base = realPath(tmp.path);
  const home = path.join(base, 'home');
  const repo = path.join(base, 'work');
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.codex'));
  if (codexFolder) fs.mkdirSync(path.join(home, '.codex'));
  return {
    home,
    repo,
    hooksFile: path.join(home, '.codex', 'hooks.json'),
    config: path.join(home, '.codex', 'config.toml'),
    async run(argv, options = {}) {
      const stdout: string[] = [];
      const stderr: string[] = [];
      const code = await runCli(argv, {
        client,
        version: () => '9.9.9',
        stdout: { write: (text: string) => stdout.push(text) },
        stderr: { write: (text: string) => stderr.push(text) },
        init: {
          home,
          cwd: repo,
          platform: options.platform ?? 'darwin',
          env: options.env ?? {},
          mcp: { command: NODE, args: [path.join(path.dirname(ENTRY), 'gsd-atlas-mcp.js')] },
          claude: () => ({
            skillsDir: path.resolve(import.meta.dirname, '..', '..', 'skills'),
            cliEntry: ENTRY,
            userDir: path.join(base, 'user'),
            hostPaths: hostPaths({ cacheRoot: path.join(base, 'cache'), majorVersion: 0, platform: process.platform, tmpDir: '/tmp' }),
          }),
        },
      });
      const { data } = JSON.parse(stdout.join('')) as { data: { hosts: Outcome['hosts']; files: readonly FileResult[] } };
      return { code, stderr: stderr.join(''), hosts: data.hosts, hooks: data.files.filter((each) => path.basename(each.file) === 'hooks.json') };
    },
  };
}

const INSTALL = ['init', '--agent', 'codex'];
const REMOVE = ['init', '--agent', 'codex', '--remove'];
const listing = (dir: string): string[] => fs.readdirSync(dir, { recursive: true }).map(String).sort();
const readHooks = (file: string): unknown => JSON.parse(fs.readFileSync(file, 'utf8'));
const actions = (out: Outcome): string[] => out.hooks.map((each) => each.action);

describe('gsd-atlas init and the hooks of Codex', () => {
  it('the trust step is printed', async () => {
    const rig = makeRig();

    const out = await rig.run(INSTALL);

    assert.equal(out.code, 0, out.stderr);
    assert.deepEqual(readHooks(rig.hooksFile), { hooks: atlasHooks() });
    assert.deepEqual(out.hooks, [{ agent: 'codex', file: rig.hooksFile, action: 'created', change: 'installed the Atlas hooks' }]);
    assert.match(out.stderr, /gsd-atlas: init codex: open Codex, run \/hooks and trust the Atlas entries; they do nothing before that\n/);
    assert.doesNotMatch(out.stderr, /both/);
    // Atlas writes no trust record anywhere: config.toml holds the MCP entry only.
    assert.doesNotMatch(fs.readFileSync(rig.config, 'utf8'), /hooks|trust/);
    assert.deepEqual(listing(rig.repo), ['.codex', '.git'], 'nothing is written in the repository');

    const bytes = fs.readFileSync(rig.hooksFile);
    const again = await rig.run(INSTALL);
    assert.deepEqual(actions(again), ['unchanged']);
    assert.deepEqual(fs.readFileSync(rig.hooksFile), bytes);
    assert.match(again.stderr, /run \/hooks/);
  });

  it('says that both places apply when config.toml holds hooks of its own', async () => {
    for (const theirs of ['[[hooks.Stop]]\n[[hooks.Stop.hooks]]\ntype = "command"\ncommand = "x"\n', '[hooks]\nStop = []\n', 'hooks.PreToolUse = []\n']) {
      const rig = makeRig();
      fs.writeFileSync(rig.config, theirs);

      const out = await rig.run(INSTALL);

      assert.equal(out.code, 0, out.stderr);
      assert.ok(out.stderr.includes(`gsd-atlas: init codex: ${rig.config} holds hooks of its own, so Codex applies both those and ${rig.hooksFile}\n`), theirs);
    }
  });

  it('does not count the trust records Codex keeps in config.toml as hooks', async () => {
    const rig = makeRig();
    fs.writeFileSync(rig.config, '[hooks.state."/x/hooks.json:stop:0:0"]\ntrusted_hash = "sha256:0"\n\n[features]\nhooks = true\n');

    const out = await rig.run(INSTALL);

    assert.equal(out.code, 0, out.stderr);
    assert.doesNotMatch(out.stderr, /both/);
  });

  it('writes to CODEX_HOME when that is set, and refuses a relative one', async () => {
    const rig = makeRig();
    const codexHome = path.join(path.dirname(rig.home), 'codex-home');
    fs.mkdirSync(codexHome);

    const out = await rig.run(INSTALL, { env: { CODEX_HOME: codexHome } });

    assert.equal(out.code, 0, out.stderr);
    assert.deepEqual(readHooks(path.join(codexHome, 'hooks.json')), { hooks: atlasHooks() });
    assert.ok(!fs.existsSync(rig.hooksFile));

    const other = makeRig();
    const refused = await other.run(INSTALL, { env: { CODEX_HOME: '.codex' } });
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /CODEX_HOME must be an absolute path/);
    assert.deepEqual(refused.hosts, [{ agent: 'codex', file: other.config, action: 'skipped', reason: 'another_codex_file_refused' }]);
    assert.ok(!fs.existsSync(other.config));
    assert.ok(!fs.existsSync(other.hooksFile));
    assert.deepEqual(listing(other.repo), ['.codex', '.git']);
  });

  it('puts the MCP entry in the folder CODEX_HOME names, beside the hooks', async () => {
    const rig = makeRig(false);
    const codexHome = path.join(path.dirname(rig.home), 'codex-home');
    fs.mkdirSync(codexHome);
    const env = { CODEX_HOME: codexHome };
    const config = path.join(codexHome, 'config.toml');

    const out = await rig.run(INSTALL, { env });

    assert.equal(out.code, 0, out.stderr);
    assert.deepEqual(out.hosts, [{ agent: 'codex', file: config, action: 'created' }]);
    assert.match(fs.readFileSync(config, 'utf8'), /^\[mcp_servers\.gsd-atlas\]$/m);
    assert.ok(!fs.existsSync(rig.config));

    const removed = await rig.run(REMOVE, { env });
    assert.deepEqual(removed.hosts, [{ agent: 'codex', file: config, action: 'removed' }]);
    assert.doesNotMatch(fs.readFileSync(config, 'utf8'), /gsd-atlas/);
  });

  it('--remove with CODEX_HOME also takes out the entry an earlier version wrote to ~/.codex', async () => {
    const rig = makeRig();
    const theirs = 'model = "o3"\n';
    fs.writeFileSync(rig.config, theirs);
    await rig.run(INSTALL);
    const codexHome = path.join(path.dirname(rig.home), 'codex-home');
    fs.mkdirSync(codexHome);

    const removed = await rig.run(REMOVE, { env: { CODEX_HOME: codexHome } });

    assert.equal(removed.code, 0, removed.stderr);
    assert.deepEqual(removed.hosts, [
      { agent: 'codex', file: path.join(codexHome, 'config.toml'), action: 'skipped', reason: 'not_registered' },
      { agent: 'codex', file: rig.config, action: 'removed' },
    ]);
    assert.equal(fs.readFileSync(rig.config, 'utf8'), theirs);
  });

  it('writes no MCP entry into a repository that CODEX_HOME names', { skip: process.platform === 'win32' }, async () => {
    const rig = makeRig();
    const out = await rig.run(INSTALL, { env: { CODEX_HOME: path.join(rig.repo, '.codex') }, platform: 'win32' });
    assert.equal(out.code, 2);
    assert.match(out.stderr, /in the \.codex folder of the repository/);
    assert.deepEqual(listing(rig.repo), ['.codex', '.git']);
  });

  it('a dry run prints the file and writes nothing', async () => {
    const rig = makeRig();

    const out = await rig.run([...INSTALL, '--dry-run']);

    assert.equal(out.code, 0, out.stderr);
    assert.deepEqual(actions(out), ['created']);
    assert.ok(out.stderr.includes(`gsd-atlas: init codex: ${rig.hooksFile} would hold:\n{\n  "hooks": {\n    "PreToolUse": [\n`), out.stderr);
    assert.ok(out.stderr.includes(command('pre-compact').replaceAll('"', '\\"')));
    assert.doesNotMatch(out.stderr, /run \/hooks/);
    assert.deepEqual(listing(rig.home), ['.codex']);
  });

  it('leaves a hooks.json it cannot read alone and names it', async () => {
    const rig = makeRig();
    fs.writeFileSync(rig.hooksFile, '{ not json');

    for (const argv of [INSTALL, REMOVE]) {
      const out = await rig.run(argv);

      assert.equal(out.code, 2);
      assert.ok(out.stderr.includes(`gsd-atlas: init codex: refused ${rig.hooksFile}: the file is not valid JSON`), out.stderr);
      assert.equal(fs.readFileSync(rig.hooksFile, 'utf8'), '{ not json');
      assert.ok(!fs.existsSync(rig.config), 'a refused file leaves all of Codex as it was');
    }
  });

  it('--remove takes a file Atlas created away, and leaves the person\'s file as it was', async () => {
    const created = makeRig();
    await created.run(INSTALL);
    const removed = await created.run(REMOVE);
    assert.equal(removed.code, 0, removed.stderr);
    assert.deepEqual(actions(removed), ['removed']);
    assert.ok(!fs.existsSync(created.hooksFile));
    assert.ok(!fs.existsSync(`${created.hooksFile}.gsd-atlas-backup`));
    assert.doesNotMatch(removed.stderr, /run \/hooks/);

    const theirs = makeRig();
    const original = `${JSON.stringify(STRANGER, null, 4)}\n`;
    fs.writeFileSync(theirs.hooksFile, original);
    await theirs.run(INSTALL);
    await theirs.run(INSTALL);
    await theirs.run(REMOVE);
    assert.equal(fs.readFileSync(theirs.hooksFile, 'utf8'), original);
    assert.equal(fs.readFileSync(`${theirs.hooksFile}.gsd-atlas-backup`, 'utf8'), original);

    const empty = makeRig();
    fs.writeFileSync(empty.hooksFile, '{\n  "hooks": {}\n}\n');
    await empty.run(INSTALL);
    await empty.run(REMOVE);
    assert.equal(fs.readFileSync(empty.hooksFile, 'utf8'), '{\n  "hooks": {}\n}\n');
  });

  it('a dry run of --remove keeps the file', async () => {
    const rig = makeRig();
    await rig.run(INSTALL);
    const bytes = fs.readFileSync(rig.hooksFile);

    const out = await rig.run([...REMOVE, '--dry-run']);

    assert.deepEqual(actions(out), ['removed']);
    assert.deepEqual(fs.readFileSync(rig.hooksFile), bytes);
  });

  it('never writes to a repository\'s Codex folder, named or linked', { skip: process.platform === 'win32' }, async () => {
    const named = makeRig();
    const out = await named.run(INSTALL, { env: { CODEX_HOME: path.join(named.repo, '.codex') } });
    assert.equal(out.code, 2);
    assert.match(out.stderr, /hooks_in_repository/);
    assert.deepEqual(listing(named.repo), ['.codex', '.git']);

    const linked = makeRig();
    const target = path.join(linked.repo, '.codex', 'hooks.json');
    fs.writeFileSync(target, '{}\n');
    fs.symlinkSync(target, linked.hooksFile);
    const refused = await linked.run(INSTALL);
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /hooks_in_repository/);
    assert.equal(fs.readFileSync(target, 'utf8'), '{}\n');
  });

  it('writes the person\'s own Codex folder when the home folder is a repository', async () => {
    const rig = makeRig();
    fs.mkdirSync(path.join(rig.home, '.git'));

    const out = await rig.run(INSTALL);

    assert.equal(out.code, 0, out.stderr);
    assert.ok(fs.existsSync(rig.hooksFile));
  });

  it('writes no hooks where there is no Codex folder, and says so for a CODEX_HOME that is not one', async () => {
    const absent = makeRig(false);
    const none = await absent.run(INSTALL);
    assert.equal(none.code, 0);
    assert.deepEqual(none.hooks, []);
    assert.doesNotMatch(none.stderr, /hooks/);
    assert.deepEqual(listing(absent.home), []);

    const codexHome = path.join(absent.home, 'nowhere');
    const named = await absent.run(INSTALL, { env: { CODEX_HOME: codexHome } });
    assert.ok(named.stderr.includes(`gsd-atlas: init codex: the hooks were not installed, because ${codexHome} is not a folder\n`), named.stderr);
  });

  it('writes no hooks on Windows, where no host can serve them', async () => {
    const rig = makeRig();

    const out = await rig.run(INSTALL, { platform: 'win32' });

    assert.equal(out.code, 0, out.stderr);
    assert.deepEqual(out.hooks.map((each) => [each.action, each.reason]), [['skipped', 'unsupported_platform']]);
    assert.ok(!fs.existsSync(rig.hooksFile));
    assert.doesNotMatch(out.stderr, /run \/hooks/);
  });
});
