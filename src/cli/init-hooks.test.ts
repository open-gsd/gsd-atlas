import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';

import { HOOK_COMMAND_TIMEOUT_MS, HOOK_TOKEN_FILE, hostPaths } from '../host-client/index.ts';
import type { HostClient, HostPaths } from '../host-client/index.ts';
import { makeTempDir, realPath } from '../test-kit/index.ts';
import type { TempDir } from '../test-kit/index.ts';
import type { UserFile } from './init-files.ts';
import { ATLAS_HOOK_EVENTS, renderClaudeHooks } from './init-hooks.ts';
import type { TokenDelivery } from './init-hooks.ts';
import { runCli } from './index.ts';
import type { ClaudeInstall } from './init.ts';

const NODE = '/opt/node/bin/node';
const ENTRY = '/opt/gsd-atlas/dist/bin/gsd-atlas.js';
const TOKEN = 'a'.repeat(64);
const TIMEOUTS = { PreToolUse: 2, PostToolUse: 5, PostToolUseFailure: 5, Stop: 5, SessionStart: 5, PreCompact: 5 };
const urlOf = (name: string, port = 21000): string => `http://127.0.0.1:${String(port)}/hooks/claude-code/${name}`;
const PRE_URL = urlOf('pre-tool-use');
const EDIT_MATCHER = 'Write|Edit|MultiEdit|Bash';
const XCODE_MATCHER = 'mcp__.*__Xcode(Write|Update|MV|RM)';
/** The events Atlas has a hook on. */
const EVENTS = ['PostToolUse', 'PostToolUseFailure', 'PreCompact', 'PreToolUse', 'SessionStart', 'Stop'];

interface Hook {
  readonly type: string;
  readonly command?: string;
  readonly url?: string;
  readonly headers?: Record<string, string>;
  readonly allowedEnvVars?: string[];
  readonly timeout?: number;
}
interface Group {
  readonly matcher?: string;
  readonly hooks: Hook[];
}
interface Settings {
  readonly hooks?: Record<string, Group[]>;
  readonly [key: string]: unknown;
}

const values = {
  port: 21000,
  tokenDelivery: 'literal' as TokenDelivery,
  token: TOKEN,
  nodePath: NODE,
  cliEntry: ENTRY,
  timeouts: TIMEOUTS,
};

const fileOf = (text: string): UserFile => ({ text, bom: false, eol: '\n', digest: createHash('sha256').update(text).digest('hex') });
const json = (value: unknown): UserFile => fileOf(`${JSON.stringify(value, null, 2)}\n`);

function rendered(existing: UserFile | null, options: Parameters<typeof renderClaudeHooks>[1] = values): { readonly settings: Settings; readonly text: string; readonly changed: boolean } {
  const result = renderClaudeHooks(existing, options);
  assert.equal(result.kind, 'ok', result.kind === 'refused' ? result.reason : '');
  const ok = result as Extract<typeof result, { kind: 'ok' }>;
  return { settings: JSON.parse(ok.text) as Settings, text: ok.text, changed: ok.changed };
}

/** Atlas's hooks in `settings`, by event. */
function atlasHooks(settings: Settings): Record<string, Array<{ readonly matcher?: string; readonly hook: Hook }>> {
  const found: Record<string, Array<{ matcher?: string; hook: Hook }>> = {};
  for (const [event, groups] of Object.entries(settings.hooks ?? {})) {
    for (const group of groups) {
      for (const hook of group.hooks ?? []) {
        const own = /\/hooks\/claude-code\/(pre-tool-use|post-tool-use|post-tool-use-failure|stop)$/.test(hook.url ?? '') && hook.headers?.['Authorization'] !== 'Bearer theirs';
        const command = /gsd-atlas\.js' hook (session-start|pre-compact)$/.test(hook.command ?? '');
        if (own || command) (found[event] ??= []).push({ ...(group.matcher === undefined ? {} : { matcher: group.matcher }), hook });
      }
    }
  }
  return found;
}

/** What a person and gsd-core already have in the file. */
const FOREIGN = {
  permissions: { allow: ['Bash(ls:*)'], deny: [] },
  env: { FOO: 'bar' },
  hooks: {
    SessionStart: [{ hooks: [{ type: 'command', command: 'node "/opt/gsd-core/hooks/session-start.js"' }] }],
    PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo guard' }] }],
    Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }],
  },
};

describe('renderClaudeHooks', () => {
  it('renders the entries of the five events and the Xcode tools, each with a timeout', () => {
    assert.deepEqual([...new Set(ATLAS_HOOK_EVENTS.map((each) => each.event))].sort(), EVENTS);
    const { settings, changed } = rendered(null);
    assert.equal(changed, true);
    const http = (name: string, timeout: number) => [{ type: 'http', url: urlOf(name), headers: { Authorization: `Bearer ${TOKEN}` }, timeout }];
    assert.deepEqual(settings, {
      hooks: {
        PreToolUse: [
          { matcher: EDIT_MATCHER, hooks: http('pre-tool-use', 2) },
          { matcher: XCODE_MATCHER, hooks: http('pre-tool-use', 2) },
        ],
        PostToolUse: [{ matcher: 'Bash', hooks: http('post-tool-use', 5) }],
        PostToolUseFailure: [{ matcher: 'Bash', hooks: http('post-tool-use-failure', 5) }],
        Stop: [{ hooks: http('stop', 5) }],
        SessionStart: [{ hooks: [{ type: 'command', command: `'${NODE}' '${ENTRY}' hook session-start`, timeout: 5 }] }],
        PreCompact: [{ hooks: [{ type: 'command', command: `'${NODE}' '${ENTRY}' hook pre-compact`, timeout: 5 }] }],
      },
    });
  });

  it('matches the write tools of Xcode under any server name, and no other tool', () => {
    // Claude Code reads a matcher of other characters than letters, digits and separators as an unanchored pattern.
    const matcher = new RegExp(XCODE_MATCHER);
    for (const tool of ['Write', 'Update', 'MV', 'RM']) assert.match(`mcp__xcode-tools__Xcode${tool}`, matcher);
    for (const tool of ['mcp__xcode__XcodeRead', 'mcp__xcode__XcodeBuild', 'Write', 'Bash']) assert.doesNotMatch(tool, matcher);
  });

  it('every installed event is recognised on removal', () => {
    // Hooks of others on the same events and matchers, one of them on the loopback address under another path.
    const theirs = (text: string) => ({ type: 'command', command: `echo ${text}` });
    const elsewhere = { type: 'http', url: 'http://127.0.0.1:21000/hooks/other-tool/stop', headers: { Authorization: `Bearer ${TOKEN}` } };
    const unknown = { type: 'http', url: urlOf('subagent-stop'), headers: { Authorization: `Bearer ${TOKEN}` } };
    const others = {
      hooks: {
        PreToolUse: [{ matcher: EDIT_MATCHER, hooks: [theirs('pre')] }],
        PostToolUse: [{ matcher: 'Bash', hooks: [theirs('post'), elsewhere] }],
        PostToolUseFailure: [{ matcher: 'Bash', hooks: [theirs('failure')] }],
        Stop: [{ hooks: [theirs('stop'), elsewhere, unknown] }],
      },
    };
    for (const port of [21000, 31999]) {
      const added = rendered(json(others), { ...values, port });
      const installed = Object.values(added.settings.hooks ?? {}).flat().flatMap((group) => group.hooks);
      assert.equal(installed.length, 7 + 7, 'seven of Atlas beside seven of others');
      const removed = rendered(fileOf(added.text), { remove: true });
      assert.deepEqual(removed.settings, others);
    }
    assert.deepEqual(rendered(fileOf(rendered(null, { ...values, port: 31999 }).text), { remove: true }).settings, {});
  });

  it('entries of the version before are replaced', () => {
    // As the version before this one wrote them.
    const before = `{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Write|Edit|MultiEdit",
        "hooks": [
          {
            "type": "http",
            "url": "http://127.0.0.1:21000/hooks/claude-code/pre-tool-use",
            "headers": { "Authorization": "Bearer ${TOKEN}" },
            "timeout": 2
          }
        ]
      }
    ],
    "SessionStart": [{ "hooks": [{ "type": "command", "command": "'${NODE}' '${ENTRY}' hook session-start", "timeout": 5 }] }],
    "PreCompact": [{ "hooks": [{ "type": "command", "command": "'${NODE}' '${ENTRY}' hook pre-compact", "timeout": 5 }] }]
  }
}
`;
    const after = rendered(fileOf(before));
    assert.equal(after.changed, true);
    assert.deepEqual(after.settings, rendered(null).settings);
    assert.deepEqual(after.settings.hooks?.['PreToolUse']?.map((group) => group.matcher), [EDIT_MATCHER, XCODE_MATCHER]);
    assert.equal(rendered(fileOf(after.text)).changed, false);
    assert.deepEqual(rendered(fileOf(before), { remove: true }).settings, {});
  });

  it('names the variable and no token when the person exports the token', () => {
    const { settings, text } = rendered(null, { ...values, tokenDelivery: 'env' });
    const hook = settings.hooks?.['PreToolUse']?.[0]?.hooks[0];
    assert.deepEqual(hook?.headers, { Authorization: 'Bearer $GSD_ATLAS_HOOK_TOKEN' });
    assert.deepEqual(hook?.allowedEnvVars, ['GSD_ATLAS_HOOK_TOKEN']);
    assert.ok(!text.includes(TOKEN));
  });

  it('gsd-core entries are kept', () => {
    const { settings } = rendered(json(FOREIGN));

    assert.deepEqual(settings['permissions'], FOREIGN.permissions);
    assert.deepEqual(settings['env'], FOREIGN.env);
    assert.deepEqual(settings.hooks?.['Stop']?.[0], FOREIGN.hooks.Stop[0]);
    assert.deepEqual(settings.hooks?.['Stop']?.length, 2);
    assert.deepEqual(settings.hooks?.['SessionStart']?.[0], FOREIGN.hooks.SessionStart[0]);
    assert.deepEqual(settings.hooks?.['PreToolUse']?.[0], FOREIGN.hooks.PreToolUse[0]);
    assert.deepEqual(settings.hooks?.['SessionStart']?.length, 2);
    assert.deepEqual(settings.hooks?.['PreToolUse']?.length, 3);
    assert.deepEqual(Object.keys(atlasHooks(settings)).sort(), EVENTS);
  });

  it('no Atlas hook has a key that makes a failed call block', () => {
    const fresh = rendered(null);
    const merged = rendered(json(FOREIGN));
    const byVariable = rendered(json(FOREIGN), { ...values, tokenDelivery: 'env' });
    const rotated = rendered(fileOf(merged.text), { ...values, token: 'b'.repeat(64), port: 22000 });
    for (const { settings } of [fresh, merged, byVariable, rotated]) {
      const found = Object.values(atlasHooks(settings)).flat();
      assert.equal(found.length, 7);
      const harmless = new Set(['type', 'url', 'headers', 'allowedEnvVars', 'timeout', 'command']);
      for (const { hook } of found) assert.deepEqual(Object.keys(hook).filter((key) => !harmless.has(key)), [], JSON.stringify(hook));
    }
  });

  it('command hook timeouts sit above the command bound', () => {
    const { settings } = rendered(null);
    for (const event of ['SessionStart', 'PreCompact']) {
      const timeout = settings.hooks?.[event]?.[0]?.hooks[0]?.timeout ?? 0;
      assert.ok(timeout * 1000 >= HOOK_COMMAND_TIMEOUT_MS + 1000, `${event}: ${String(timeout)}`);
    }
    const smallest = Math.ceil(HOOK_COMMAND_TIMEOUT_MS / 1000) + 1;
    for (const event of ['SessionStart', 'PreCompact']) {
      const result = renderClaudeHooks(json(FOREIGN), { ...values, timeouts: { ...TIMEOUTS, [event]: HOOK_COMMAND_TIMEOUT_MS / 1000 } });
      assert.equal(result.kind, 'refused');
      const reason = result.kind === 'refused' ? result.reason : '';
      assert.match(reason, /^hook_timeout_below_command_bound:/);
      assert.ok(reason.includes(`${String(smallest)} seconds`), reason);
      assert.equal(renderClaudeHooks(null, { ...values, timeouts: { ...TIMEOUTS, [event]: smallest } }).kind, 'ok');
    }
  });

  it('changes nothing the second time, and replaces its own entries when the port, the token or a path changes', () => {
    const first = rendered(json(FOREIGN));
    const second = rendered(fileOf(first.text));
    assert.equal(second.changed, false);
    assert.equal(second.text, first.text);

    const moved = rendered(fileOf(first.text), { ...values, port: 22000, token: 'b'.repeat(64), cliEntry: "/opt/it's here/gsd-atlas.js" });
    assert.equal(moved.changed, true);
    assert.equal(moved.settings.hooks?.['PreToolUse']?.length, 3);
    assert.equal(moved.settings.hooks?.['Stop']?.length, 2);
    assert.equal(moved.settings.hooks?.['SessionStart']?.length, 2);
    assert.equal(moved.settings.hooks?.['PreCompact']?.length, 1);
    assert.equal(moved.settings.hooks?.['PreToolUse']?.[1]?.hooks[0]?.url, urlOf('pre-tool-use', 22000));
    assert.equal(moved.settings.hooks?.['Stop']?.[1]?.hooks[0]?.url, urlOf('stop', 22000));
    assert.equal(moved.settings.hooks?.['SessionStart']?.[1]?.hooks[0]?.command, `'${NODE}' '/opt/it'\\''s here/gsd-atlas.js' hook session-start`);
    assert.equal(rendered(fileOf(moved.text), { ...values, port: 22000, token: 'b'.repeat(64), cliEntry: "/opt/it's here/gsd-atlas.js" }).changed, false);
  });

  it('keeps a hook the person added to the group of an Atlas hook', () => {
    const first = rendered(null);
    const settings = first.settings as { hooks: Record<string, Group[]> };
    settings.hooks['PreToolUse']![0]!.hooks.push({ type: 'command', command: 'echo mine' });
    const again = rendered(json(settings), { ...values, port: 22000 });
    assert.deepEqual(again.settings.hooks?.['PreToolUse']?.map((group) => group.hooks.map((hook) => hook.command ?? hook.url)), [
      ['echo mine'],
      [urlOf('pre-tool-use', 22000)],
      [urlOf('pre-tool-use', 22000)],
    ]);
  });

  it('leaves look-alikes that are not Atlas', () => {
    const others = {
      hooks: {
        PreToolUse: [{ hooks: [{ type: 'http', url: PRE_URL, headers: { Authorization: 'Bearer theirs' } }] }],
        SessionStart: [{ hooks: [{ type: 'command', command: 'wrapper.sh && node /x/gsd-atlas.js hook session-start' }] }],
        PreCompact: [{ hooks: [{ type: 'command', command: 'my-tool hook pre-compact' }] }],
      },
    };
    const added = rendered(json(others));
    for (const event of ['PreToolUse', 'SessionStart', 'PreCompact']) {
      assert.deepEqual(added.settings.hooks?.[event]?.[0], others.hooks[event as keyof typeof others.hooks][0]);
      assert.equal(added.settings.hooks?.[event]?.length, event === 'PreToolUse' ? 3 : 2);
    }
    assert.deepEqual(rendered(fileOf(added.text), { remove: true }).settings, others);
  });

  it('remove takes out only the Atlas entries', () => {
    const added = rendered(json(FOREIGN));
    const removed = rendered(fileOf(added.text), { remove: true, original: json(FOREIGN).text });
    assert.equal(removed.changed, true);
    assert.deepEqual(removed.settings, FOREIGN);
    assert.equal(rendered(json(FOREIGN), { remove: true }).changed, false);
  });

  it('remove drops an empty event array only when Atlas created it', () => {
    const own = { hooks: { PreCompact: [] as Group[] }, theme: 'dark' };
    const added = rendered(json(own));
    assert.deepEqual(rendered(fileOf(added.text), { remove: true, original: json(own).text }).settings, own);
    assert.deepEqual(rendered(fileOf(rendered(null).text), { remove: true }).settings, {});
    assert.deepEqual(rendered(fileOf(rendered(json({ theme: 'dark' })).text), { remove: true, original: json({ theme: 'dark' }).text }).settings, { theme: 'dark' });
  });

  it('refuses a file that does not parse, and hooks of another shape', () => {
    for (const text of ['{ "hooks": ', '[]', '{"hooks": []}', '{"hooks": {"PreToolUse": {}}}', '{"hooks": {"Stop": {}}}']) {
      for (const options of [values, { remove: true } as const]) {
        assert.equal(renderClaudeHooks(fileOf(text), options).kind, 'refused', text);
      }
    }
  });
});

// ---------------------------------------------------------------- through `gsd-atlas init`

const temps: TempDir[] = [];
afterEach(() => {
  for (const temp of temps.splice(0)) temp.cleanup();
});

interface World {
  readonly base: string;
  readonly home: string;
  readonly cwd: string;
  readonly userDir: string;
  readonly paths: HostPaths;
  readonly settings: string;
  run(argv: readonly string[], install?: Partial<ClaudeInstall>, platform?: NodeJS.Platform, node?: string): Promise<Ran>;
}

interface Ran {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly files: ReadonlyArray<{ readonly file: string; readonly action: string; readonly change: string; readonly reason?: string }>;
}

const client: HostClient = {
  async handle() {
    throw new Error('init must not contact the host');
  },
};

function world(): World {
  const temp = makeTempDir();
  temps.push(temp);
  const base = realPath(temp.path);
  const home = path.join(base, 'home');
  const cwd = path.join(base, 'repo');
  const userDir = path.join(base, 'user');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.mkdirSync(path.join(cwd, '.git'), { recursive: true });
  const paths = hostPaths({ cacheRoot: path.join(base, 'cache'), majorVersion: 0, platform: process.platform, tmpDir: '/tmp' });
  return {
    base,
    home,
    cwd,
    userDir,
    paths,
    settings: path.join(home, '.claude', 'settings.json'),
    async run(argv, install = {}, platform = process.platform, node = NODE) {
      const stdout: string[] = [];
      const stderr: string[] = [];
      const code = await runCli(argv, {
        client,
        version: () => '9.9.9',
        stdout: { write: (text: string) => stdout.push(text) },
        stderr: { write: (text: string) => stderr.push(text) },
        init: {
          home,
          cwd,
          platform,
          env: {},
          mcp: { command: node, args: ['/opt/gsd-atlas/dist/bin/gsd-atlas-mcp.js'] },
          claude: () => ({
            skillsDir: path.resolve(import.meta.dirname, '..', '..', 'skills'),
            cliEntry: ENTRY,
            userDir,
            hostPaths: paths,
            pickPort: async () => 21000,
            ...install,
          }),
        },
      });
      const out = stdout.join('');
      const files = out === '' ? [] : (JSON.parse(out) as { data: { files: Ran['files'] } }).data.files;
      return { code, stdout: out, stderr: stderr.join(''), files };
    },
  };
}

const readJson = (file: string): Settings => JSON.parse(fs.readFileSync(file, 'utf8')) as Settings;
const tokenIn = (file: string): string => fs.readFileSync(file, 'utf8').trim();
const headerToken = (file: string): string => (readJson(file).hooks?.['PreToolUse']?.at(-1)?.hooks[0]?.headers?.['Authorization'] ?? '').replace('Bearer ', '');
const listing = (dir: string): string[] => fs.readdirSync(dir, { recursive: true }).map(String).sort();
/** Every file below `dir` that holds `text`. */
const holding = (dir: string, text: string): string[] =>
  listing(dir).filter((name) => fs.statSync(path.join(dir, name)).isFile() && fs.readFileSync(path.join(dir, name), 'utf8').includes(text));

describe('gsd-atlas init and ~/.claude/settings.json', { skip: process.platform === 'win32' }, () => {
  it('writes the hooks with the hook-only token, in a file only its owner reads, and nothing under the working directory', async () => {
    const at = world();
    const before = listing(at.cwd);

    const done = await at.run(['init', '--agent', 'claude']);

    assert.equal(done.code, 0, done.stderr);
    const token = tokenIn(path.join(at.paths.dir, HOOK_TOKEN_FILE));
    assert.equal(headerToken(at.settings), token);
    assert.notEqual(token, tokenIn(path.join(at.paths.dir, 'client.token')));
    assert.equal(fs.statSync(at.settings).mode & 0o777, 0o600);
    assert.deepEqual(listing(at.cwd), before);
    assert.ok(!`${done.stdout}${done.stderr}`.includes(token), 'the token is not printed');
    assert.ok(done.files.some((each) => each.file === at.settings && each.action === 'created'));
    assert.ok(!fs.existsSync(path.join(at.paths.dir, 'host.json')), 'no host was started');
  });

  it('takes read access from others when it puts the token into a file that had it', async () => {
    const at = world();
    fs.writeFileSync(at.settings, '{}\n', { mode: 0o644 });
    fs.chmodSync(at.settings, 0o644);

    await at.run(['init', '--agent', 'claude']);

    assert.equal(fs.statSync(at.settings).mode & 0o777, 0o600);
  });

  it('a second run is a no-op', async () => {
    const at = world();
    await at.run(['init', '--agent', 'claude']);
    const bytes = fs.readFileSync(at.settings);

    const again = await at.run(['init', '--agent', 'claude']);

    assert.equal(again.code, 0);
    assert.deepEqual([...new Set(again.files.map((each) => each.action))], ['unchanged']);
    assert.deepEqual(fs.readFileSync(at.settings), bytes);
  });

  it('replaces the older Node path in both command hooks and the MCP entry, keeps one of each, and removes entries that hold it', async () => {
    const older = '/opt/cellar/24.16.0/bin/node';
    const stable = '/opt/prefix/bin/node';
    const at = world();
    const claudeJson = path.join(at.home, '.claude.json');
    fs.writeFileSync(at.settings, `${JSON.stringify(FOREIGN, null, 2)}\n`);
    fs.writeFileSync(claudeJson, '{}\n');
    await at.run(['init', '--agent', 'claude'], {}, process.platform, older);

    const again = await at.run(['init', '--agent', 'claude'], {}, process.platform, stable);

    assert.equal(again.code, 0, again.stderr);
    assert.ok(again.files.some((each) => each.file === at.settings && each.action === 'updated'), again.stdout);
    const hooks = atlasHooks(readJson(at.settings));
    for (const [event, name] of [['SessionStart', 'session-start'], ['PreCompact', 'pre-compact']] as const) {
      assert.deepEqual(hooks[event]?.map((each) => each.hook.command), [`'${stable}' '${ENTRY}' hook ${name}`]);
    }
    assert.equal(hooks['PreToolUse']?.length, 2);
    assert.ok(!fs.readFileSync(at.settings, 'utf8').includes(older));
    assert.equal((JSON.parse(fs.readFileSync(claudeJson, 'utf8')) as { mcpServers: Record<string, { command: string }> }).mcpServers['gsd-atlas']?.command, stable);

    const next = await at.run(['init', '--agent', 'claude'], {}, process.platform, stable);
    assert.deepEqual([...new Set(next.files.map((each) => each.action))], ['unchanged']);

    await at.run(['init', '--agent', 'claude'], {}, process.platform, older);
    const removed = await at.run(['init', '--agent', 'claude', '--remove'], {}, process.platform, stable);
    assert.equal(removed.code, 0, removed.stderr);
    assert.deepEqual(readJson(at.settings), FOREIGN);
    assert.deepEqual(JSON.parse(fs.readFileSync(claudeJson, 'utf8')), { mcpServers: {} });
  });

  it('--rotate-hook-token changes the token file and the header together, and no backup ever holds a token', async () => {
    const at = world();
    fs.writeFileSync(at.settings, `${JSON.stringify(FOREIGN, null, 2)}\n`);
    await at.run(['init', '--agent', 'claude']);
    const tokenFile = path.join(at.paths.dir, HOOK_TOKEN_FILE);
    const old = tokenIn(tokenFile);

    const done = await at.run(['init', '--agent', 'claude', '--rotate-hook-token']);

    assert.equal(done.code, 0, done.stderr);
    const next = tokenIn(tokenFile);
    assert.notEqual(next, old);
    assert.equal(headerToken(at.settings), next);
    assert.deepEqual(holding(at.home, old), []);
    assert.deepEqual(holding(at.home, next), [path.join('.claude', 'settings.json')]);

    await at.run(['init', '--agent', 'claude', '--remove']);
    assert.deepEqual(holding(at.home, next), []);
    assert.deepEqual(readJson(at.settings), FOREIGN);
  });

  it('with the variable delivery prints the export line, and rotation changes the token file only', async () => {
    const at = world();
    const install = { tokenDelivery: 'env' } as const;
    const done = await at.run(['init', '--agent', 'claude'], install);
    const tokenFile = path.join(at.paths.dir, HOOK_TOKEN_FILE);
    assert.ok(done.stderr.includes(`export GSD_ATLAS_HOOK_TOKEN="$(cat '${tokenFile}')"`), done.stderr);
    assert.ok(!`${done.stdout}${done.stderr}`.includes(tokenIn(tokenFile)));
    const bytes = fs.readFileSync(at.settings);
    const old = tokenIn(tokenFile);

    const rotated = await at.run(['init', '--agent', 'claude', '--rotate-hook-token'], install);

    assert.notEqual(tokenIn(tokenFile), old);
    assert.deepEqual(fs.readFileSync(at.settings), bytes);
    assert.ok(rotated.stderr.includes('export GSD_ATLAS_HOOK_TOKEN='));
  });

  it('refuses a settings.json that does not parse, and writes nothing of Claude Code', async () => {
    const at = world();
    fs.writeFileSync(at.settings, '{ "hooks": ');
    fs.writeFileSync(path.join(at.home, '.claude.json'), '{}\n');

    const done = await at.run(['init', '--agent', 'claude']);

    assert.equal(done.code, 2);
    assert.match(done.stderr, /refused .*settings\.json: the file is not valid JSON/);
    assert.equal(fs.readFileSync(at.settings, 'utf8'), '{ "hooks": ');
    assert.equal(fs.readFileSync(path.join(at.home, '.claude.json'), 'utf8'), '{}\n');
    assert.deepEqual(listing(at.home), ['.claude', '.claude.json', path.join('.claude', 'settings.json')]);
    assert.ok(!fs.existsSync(at.userDir), 'no port was saved');
    assert.ok(!fs.existsSync(at.paths.dir), 'no token was made');
  });

  it('refuses a user configuration Atlas would ignore, and writes nothing of Claude Code', async () => {
    const at = world();
    fs.mkdirSync(at.userDir);
    fs.writeFileSync(path.join(at.userDir, 'config.json'), '{ not json');

    const done = await at.run(['init', '--agent', 'claude']);

    assert.equal(done.code, 2);
    assert.match(done.stderr, /config\.json/);
    assert.deepEqual(listing(at.home), ['.claude']);
    assert.equal(fs.readFileSync(path.join(at.userDir, 'config.json'), 'utf8'), '{ not json');
  });

  it('refuses a user directory that is not absolute', async () => {
    const at = world();
    const done = await at.run(['init', '--agent', 'claude'], { userDir: 'relative' });
    assert.equal(done.code, 2);
    assert.match(done.stderr, /absolute/);
    assert.deepEqual(listing(at.home), ['.claude']);
  });

  it('installs nothing for Claude Code where ~/.claude is missing', async () => {
    const at = world();
    fs.rmdirSync(path.join(at.home, '.claude'));
    fs.writeFileSync(path.join(at.home, '.claude.json'), '{}\n');

    const done = await at.run(['init', '--agent', 'claude', '--rotate-hook-token']);

    assert.equal(done.code, 0);
    assert.deepEqual(done.files, []);
    assert.match(done.stderr, /hooks were not installed/);
    assert.ok(!fs.existsSync(path.join(at.home, '.claude')));
    assert.ok(!fs.existsSync(at.paths.dir));
  });

  it('a dry run reports the files and writes none of them', async () => {
    const at = world();
    const done = await at.run(['init', '--agent', 'claude', '--dry-run', '--rotate-hook-token'], {
      pickPort: async () => assert.fail('a dry run chooses no port'),
    });

    assert.equal(done.code, 0, done.stderr);
    assert.ok(done.files.some((each) => each.file === at.settings && each.action === 'created'));
    assert.deepEqual(listing(at.base).filter((name) => !name.startsWith('repo') && !name.startsWith('home')), []);
    assert.deepEqual(listing(at.home), ['.claude']);
  });

  it('does not write the token through a link that leads into a repository', async () => {
    const at = world();
    const kept = path.join(at.cwd, 'dotfiles', 'settings.json');
    fs.mkdirSync(path.dirname(kept));
    fs.writeFileSync(kept, '{}\n');
    fs.symlinkSync(kept, at.settings);
    const before = listing(at.cwd);

    const done = await at.run(['init', '--agent', 'claude']);

    assert.equal(done.code, 2);
    assert.match(done.stderr, /settings_in_repository/);
    assert.equal(fs.readFileSync(kept, 'utf8'), '{}\n');
    assert.deepEqual(listing(at.cwd), before);

    // With the variable delivery no token is written, so the link is followed.
    const byVariable = await at.run(['init', '--agent', 'claude'], { tokenDelivery: 'env' });
    assert.equal(byVariable.code, 0, byVariable.stderr);
    assert.ok(!fs.readFileSync(kept, 'utf8').includes(tokenIn(path.join(at.paths.dir, HOOK_TOKEN_FILE))));
  });

  it('installs the skills and no hooks on Windows, where no resident host serves them', async () => {
    const at = world();
    const done = await at.run(['init', '--agent', 'claude'], {}, 'win32');

    assert.ok(done.files.some((each) => each.file === at.settings && each.action === 'skipped' && each.reason === 'unsupported_platform'), done.stdout);
    assert.ok(!fs.existsSync(at.settings));
    assert.ok(!fs.existsSync(at.userDir));
    assert.ok(!fs.existsSync(at.paths.dir));
  });

  it('says that the hooks are rejected when the token was replaced and the settings were then refused', { skip: process.getuid?.() === 0 }, async () => {
    const at = world();
    await at.run(['init', '--agent', 'claude']);
    const folder = path.dirname(at.settings);
    fs.chmodSync(folder, 0o500);
    // Restored here: the temporary folder is removed before a hook of this test would run.
    const done = await at.run(['init', '--agent', 'claude', '--rotate-hook-token']).finally(() => fs.chmodSync(folder, 0o700));

    assert.equal(done.code, 2);
    assert.match(done.stderr, /refused .*settings\.json: .*the hook token was already replaced.*run init again/);
  });

  it('warns that the token may be committed when the settings are inside a repository themselves', async () => {
    const at = world();
    fs.mkdirSync(path.join(at.home, '.git'));

    const done = await at.run(['init', '--agent', 'claude']);

    assert.equal(done.code, 0, done.stderr);
    assert.ok(done.stderr.includes(`holds the hook token and is inside the repository at ${at.home}`), done.stderr);
    assert.ok(!done.stderr.includes(tokenIn(path.join(at.paths.dir, HOOK_TOKEN_FILE))));
    const byVariable = await at.run(['init', '--agent', 'claude'], { tokenDelivery: 'env' });
    assert.doesNotMatch(byVariable.stderr, /may be committed|inside the repository/);
  });
});
