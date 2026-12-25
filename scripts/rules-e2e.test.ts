/**
 * From a block to an allowed use (RULE-12, RULE-13, RULE-15): a Claude Code `Write` is denied by the resident host's hook
 * route, a person runs a `gsd-atlas rules` command at a scripted terminal, and the same `Write` is judged again. The
 * commands run over both routes the CLI has: the socket to the resident host, and the host composed in the command's own
 * process, which is the route on Windows.
 *
 * The Node API data is synthetic: the module, its function, the version and the address are invented. Every test has its
 * own HOME, XDG and user directories and its own free port, stops its host in cleanup, and downloads nothing.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { composeHost, readVersion, residentHostPaths } from '../src/bin/compose.ts';
import { serveResidentHost } from '../src/bin/gsd-atlas-host.ts';
import { runCli } from '../src/cli/index.ts';
import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { catalogFile, defaultCacheRoot, openCatalog } from '../src/fact-store/index.ts';
import { claudeHookOutputSchema, toTellEvent } from '../src/hook-adapters/index.ts';
import { PROTOCOL_VERSION, createSocketHostClient } from '../src/host-client/index.ts';
import type { HostClient } from '../src/host-client/index.ts';
import { readToken } from '../src/host-transport/index.ts';
import { parseNodeApi } from '../src/sdk/index.ts';
import { createTempGitRepo, makeTempDir } from '../src/test-kit/index.ts';
import { blockTestDownloads } from './test-helpers/no-downloads.ts';

const FIXTURES = path.resolve(import.meta.dirname, '..', 'src', 'hook-adapters', '__fixtures__', 'claude-code');
const RULE = 'atlas/experimental-api';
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
const USES_IT = "import { frobnicate } from 'node:widgets';\nexport const farewell = frobnicate();\n";
const DRAFT = 'okf/atlas/drafts/lowered/experimental-api.md';
const DRAFT_TEXT = [
  '---',
  'type: Rule Lowering',
  'title: Advise only, for now',
  'status: draft',
  'generated: { by: "agent:test-agent", at: "2026-01-01T00:00:00Z" }',
  `x-atlas-lowering: { rule: ${RULE} }`,
  '---',
  '',
  'The team wants advice while the rewrite runs.',
  '',
].join('\n');

interface Output {
  readonly permissionDecision?: string;
  readonly permissionDecisionReason?: string;
  readonly additionalContext?: string;
}

interface Ran {
  readonly exit: number;
  readonly stdout: string;
  readonly stderr: string;
}

interface World {
  readonly repo: string;
  /** The client the command line uses where a resident host runs. */
  readonly resident: HostClient;
  /** What an agent's server is to that host. */
  readonly agent: HostClient;
  /** A host composed in the command's own process. */
  inProcess(): HostClient;
  /** Post a `Write` of `content` to the hook route. */
  write(content: string): Promise<Output>;
  /** Run one command at a terminal where a person types `answers` in order. */
  command(argv: readonly string[], answers?: readonly string[], client?: HostClient): Promise<Ran>;
}

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

let calls = 0;

/** A repository with a confirmed profile, the synthetic Node data in the catalog, and a resident host serving both. */
async function world(t: TestContext): Promise<World> {
  const repo = await createTempGitRepo({
    runner: createRealRunner({ decide: allowAll }),
    world: {
      committed: {
        'package.json': `${JSON.stringify({ name: 'demo', type: 'module', engines: { node: '>=24.0.0' } })}\n`,
        'src/greet.ts': "export const greeting = 'hi';\n",
      },
    },
  });
  const user = makeTempDir();
  const home = repo.envOverlay['HOME'] as string;
  const port = await freePort();
  fs.writeFileSync(path.join(user.path, 'config.json'), JSON.stringify({ host: { hookPort: port } }));
  blockTestDownloads(user.path);
  const env = {
    ...process.env,
    ...repo.envOverlay,
    XDG_STATE_HOME: path.join(home, '.local', 'state'),
    GSD_ATLAS_USER_DIR: user.path,
    GSD_ATLAS_STATE_DIR: undefined,
    GSD_ATLAS_STORE_DIR: undefined,
  };
  const host = await serveResidentHost({ env, home, cwd: repo.dir, stderr: { write: () => true }, onStopped: () => {} });
  assert.ok(host.role === 'serving', `the host serves: ${host.role}`);
  const composed: Array<ReturnType<typeof composeHost>> = [];
  t.after(async () => {
    for (const each of composed) await each.dispose();
    await host.stop();
    user.cleanup();
    repo.cleanup();
  });

  const paths = residentHostPaths(env, home);
  const socket = (origin: 'cli' | 'mcp'): HostClient =>
    createSocketHostClient({ paths, origin, build: readVersion(), cwd: repo.dir, launch: () => Promise.reject(new Error('the host is already serving')) });
  const resident = socket('cli');
  const ask = (kind: string, args: unknown) => resident.handle({ protocol: PROTOCOL_VERSION, kind, args });

  const preview = await ask('profile_preview', { repo: repo.dir });
  assert.equal(preview.ok, true, JSON.stringify(preview.diagnostics));
  const { sha256 } = preview.data as { readonly sha256: string };
  const confirmed = await ask('profile_confirm', { repo: repo.dir, sha256, human_id: 'reviewer' });
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed.diagnostics));

  const parsed = parseNodeApi(DOCUMENT, { version: '24.99.0', sourceUrl: 'https://docs.example.invalid/api/widgets.json', readAt: '2026-01-01T00:00:00.000Z' });
  assert.ok(!('error' in parsed), JSON.stringify(parsed));
  const catalog = await openCatalog({ file: catalogFile(defaultCacheRoot(env, home)) });
  catalog.replaceSdk(parsed.sdk, parsed.symbols);
  catalog.close();

  /** A fixture payload moved from its made-up directory into the test's repository. */
  const payload = (fixture: string): Record<string, unknown> =>
    JSON.parse(fs.readFileSync(path.join(FIXTURES, fixture), 'utf8').replaceAll('/work/demo', repo.dir)) as Record<string, unknown>;
  // The session's first event resolves the repository.
  const greeting = toTellEvent('SessionStart', payload('session-start-startup.json'));
  assert.ok(greeting !== undefined);
  assert.equal((await ask('tell', greeting)).ok, true);

  return {
    repo: repo.dir,
    resident,
    agent: socket('mcp'),
    inProcess() {
      const own = composeHost({ env, home, cwd: repo.dir, origin: 'cli', stderr: { write: () => true } });
      composed.push(own);
      return own.client;
    },
    async write(content) {
      const body = payload('pre-tool-use-write.json');
      body['tool_input'] = { file_path: path.join(repo.dir, 'src', 'farewell.ts'), content };
      // Each call has its own id; with a repeated one the stored verdict answers.
      body['tool_use_id'] = `toolu_demo_rules_${String((calls += 1))}`;
      const reply = await fetch(`http://127.0.0.1:${String(port)}/hooks/claude-code/pre-tool-use`, {
        method: 'POST',
        headers: { authorization: `Bearer ${readToken(paths.hookToken) ?? ''}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
      assert.equal(reply.status, 200);
      const text = await reply.text();
      return text === '' ? {} : (claudeHookOutputSchema.parse(JSON.parse(text)).hookSpecificOutput as Output);
    },
    async command(argv, answers = [], client = resident) {
      const stdout: string[] = [];
      const stderr: string[] = [];
      const typed = [...answers];
      const exit = await runCli(argv, {
        client,
        version: readVersion,
        stdout: { write: (text) => stdout.push(text) },
        stderr: { write: (text) => stderr.push(text) },
        cwd: repo.dir,
        isTTY: true,
        stdoutIsTTY: true,
        prompt: () => Promise.resolve(typed.shift() ?? ''),
      });
      return { exit, stdout: stdout.join(''), stderr: stderr.join('') };
    },
  };
}

/** The words of a command as a POSIX shell reads them, for single quotes and bare words. */
const words = (line: string): string[] => [...line.matchAll(/'([^']*)'|[^\s']+/g)].map((match) => match[1] ?? match[0]);

/** The names of the files under `dir` of the repository, or none. */
const filesIn = (repo: string, dir: string): string[] => (fs.existsSync(path.join(repo, dir)) ? fs.readdirSync(path.join(repo, dir)) : []);

test('the command from the message allows the use', async (t) => {
  const made = await world(t);
  // The message names the command once the same change was sent back twice before.
  for (const _attempt of [1, 2]) assert.equal((await made.write(USES_IT)).permissionDecision, 'deny');
  const denied = await made.write(USES_IT);
  assert.equal(denied.permissionDecision, 'deny');
  const reason = denied.permissionDecisionReason ?? '';
  const printed = /gsd-atlas rules allow \S+ '[^']*'/.exec(reason)?.[0];
  assert.ok(printed !== undefined, `the deny names the command: ${reason}`);
  const [program, ...argv] = words(printed);
  assert.equal(program, 'gsd-atlas');

  // An agent's own server can not do what the command does.
  const refused = await made.agent.handle({
    protocol: PROTOCOL_VERSION,
    kind: 'rules_apply',
    args: { repo: made.repo, change: { op: 'lower', rule: RULE, reason: 'mine' }, sha256: 'a'.repeat(64), human_id: 'reviewer' },
  });
  assert.equal(refused.diagnostics[0]?.code, 'not_permitted', JSON.stringify(refused));
  assert.deepEqual(filesIn(made.repo, 'okf/atlas/lowered'), []);

  const ran = await made.command(argv, ['Kept until the rewrite.', 'reviewer']);
  assert.equal(ran.exit, 0, ran.stderr);
  const [file, ...more] = filesIn(made.repo, 'okf/atlas/exceptions');
  assert.ok(file !== undefined && more.length === 0, ran.stderr);
  const written = fs.readFileSync(path.join(made.repo, 'okf/atlas/exceptions', file), 'utf8');
  for (const part of ['Kept until the rewrite.', 'human:reviewer', 'fact-sha256: ']) assert.ok(written.includes(part), written);

  assert.equal((await made.write(USES_IT)).permissionDecision, undefined);

  const listed = await made.command(['rules']);
  assert.equal(listed.exit, 0, listed.stderr);
  for (const part of [RULE, `${RULE} allows "node:widgets#frobnicate"`, '"Kept until the rewrite."', '"human:reviewer"']) {
    assert.ok(listed.stdout.includes(part), listed.stdout);
  }
  // The download is turned off in this test's settings, and the command says which setting that is.
  const refreshed = await made.command(['rules', 'refresh']);
  assert.equal(refreshed.exit, 0, refreshed.stderr);
  assert.match(refreshed.stdout, /turned off \(providers\.disabled: nodejs-api-data\)/);
});

test('rules lower turns a deny into a pass with advice', async (t) => {
  const made = await world(t);
  assert.equal((await made.write(USES_IT)).permissionDecision, 'deny');

  const ran = await made.command(['rules', 'lower', RULE, '--reason', 'Advice is enough here.'], ['reviewer'], made.inProcess());
  assert.equal(ran.exit, 0, ran.stderr);
  assert.deepEqual(filesIn(made.repo, 'okf/atlas/lowered'), ['experimental-api.md']);

  // The resident host sees the file the other process wrote.
  const passed = await made.write(USES_IT);
  assert.equal(passed.permissionDecision, undefined);
  assert.ok(passed.additionalContext?.includes(RULE), JSON.stringify(passed));
});

test('a draft changes nothing until rules approve ran on it', async (t) => {
  const made = await world(t);
  fs.mkdirSync(path.dirname(path.join(made.repo, DRAFT)), { recursive: true });
  fs.writeFileSync(path.join(made.repo, DRAFT), DRAFT_TEXT);

  assert.equal((await made.write(USES_IT)).permissionDecision, 'deny');
  const listed = await made.command(['rules']);
  assert.ok(listed.stdout.includes(DRAFT), listed.stdout);

  const ran = await made.command(['rules', 'approve', DRAFT], ['reviewer']);
  assert.equal(ran.exit, 0, ran.stderr);
  assert.equal(fs.existsSync(path.join(made.repo, DRAFT)), false);
  assert.deepEqual(filesIn(made.repo, 'okf/atlas/lowered'), ['experimental-api.md']);

  const passed = await made.write(USES_IT);
  assert.equal(passed.permissionDecision, undefined);
  assert.ok(passed.additionalContext?.includes(RULE), JSON.stringify(passed));
});
