/**
 * The Codex path end to end (INTG-01, D-33; plan 05-34): `gsd-atlas hook codex <event>` is run as a process, as Codex
 * runs it, with the payload on standard input, against a resident host this test serves. The test does to the files what
 * each patch or command describes, as Codex's tool would. No Codex is started.
 *
 * The Node API data is synthetic: the module, its function, the version and the address are invented. Every test has its
 * own repository, HOME, XDG and user directories and its own free port, and stops its host in cleanup.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { readVersion, residentHostPaths } from '../src/bin/compose.ts';
import { serveResidentHost } from '../src/bin/gsd-atlas-host.ts';
import { HOOK_TIMEOUTS_S, renderClaudeHooks } from '../src/cli/init-hooks.ts';
import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { catalogFile, defaultCacheRoot, openCatalog } from '../src/fact-store/index.ts';
import { claudeHookOutputSchema, codexHookOutputSchema, toTellEvent } from '../src/hook-adapters/index.ts';
import { PROTOCOL_VERSION, createSocketHostClient, verdictSchema } from '../src/host-client/index.ts';
import type { Envelope, HostClient } from '../src/host-client/index.ts';
import { readToken } from '../src/host-transport/index.ts';
import { parseNodeApi } from '../src/sdk/index.ts';
import { createTempGitRepo, makeTempDir } from '../src/test-kit/index.ts';
import { blockTestDownloads } from './test-helpers/no-downloads.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'src', 'bin', 'gsd-atlas.ts');
const fixtures = (host: string): string => path.join(ROOT, 'src', 'hook-adapters', '__fixtures__', host);
const SKIP = process.platform === 'win32' ? 'the host has no socket on Windows yet' : false;
/** Test-only ceiling on how long one hook command may run on a busy machine before the test kills it. */
const CEILING_MS = 60_000;

const NODE_VERSION = '24.99.0';
const DATA_URL = 'https://docs.example.invalid/api/widgets.json';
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

const PLAIN = "export const farewell = 'bye';\n";
const BROKEN = "import { frobnicate } from 'node:widgets';\nexport const farewell = frobnicate();\n";
const GREETING = "export const greeting = 'hi';\n";
const OLD = "export const old = 'kept';\n";

/** A patch that adds `file` with `content`. */
const adding = (file: string, content: string): string =>
  ['*** Begin Patch', `*** Add File: ${file}`, ...content.trimEnd().split('\n').map((line) => `+${line}`), '*** End Patch'].join('\n');
const BREAK_PATCH = adding('src/farewell.ts', BROKEN);
/** An update, an added file and a move. */
const THREE_FILES = [
  '*** Begin Patch',
  '*** Update File: src/greet.ts',
  '@@',
  "-export const greeting = 'hi';",
  "+export const greeting = 'hello';",
  '*** Add File: src/added.ts',
  '+export const added = 1;',
  '*** Update File: src/old.ts',
  '*** Move to: src/moved.ts',
  '@@',
  "-export const old = 'kept';",
  "+export const old = 'moved';",
  '*** End Patch',
].join('\n');

/** What a text says of a change that is in the file already (D-27). */
const ALREADY_WRITTEN = /This change is in the file\./;
/** The first words of an escalation (D-19). */
const ESCALATION = /Stop this change\./;
const NOT_OWN = 'Not from this session:';
const LATER = 'The commit check and CI check these files.';

interface World {
  readonly repo: string;
  /** Run `gsd-atlas hook codex <word>` with `payload` on standard input and give back what it printed. */
  codex(word: string, payload: Record<string, unknown>): Promise<string>;
  /** Post a Claude Code PreToolUse payload to the address `init` installs, and give back the body of the answer. */
  claude(payload: Record<string, unknown>): Promise<string>;
}

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

const ask = (client: HostClient, kind: string, args: unknown): Promise<Envelope> => client.handle({ protocol: PROTOCOL_VERSION, kind, args });

/** A fixture payload moved from its made-up directory into the test's repository. */
const fixture = (repo: string, host: string, name: string): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(path.join(fixtures(host), name), 'utf8').replaceAll('/work/demo', repo)) as Record<string, unknown>;

/** A repository with a confirmed profile, the synthetic Node API data in the catalog, and a resident host serving them. */
async function world(t: TestContext): Promise<World> {
  const repo = await createTempGitRepo({ runner: createRealRunner({ decide: allowAll }) });
  repo.write('package.json', `${JSON.stringify({ name: 'demo', type: 'module', engines: { node: '>=24.0.0' } })}\n`);
  repo.write('src/greet.ts', GREETING);
  repo.write('src/old.ts', OLD);
  await repo.commitAll('the project');

  const tmp = makeTempDir();
  const home = repo.envOverlay['HOME'] as string;
  const userDir = path.join(tmp.path, 'user');
  const env: Record<string, string | undefined> = {
    ...process.env,
    ...repo.envOverlay,
    XDG_CACHE_HOME: path.join(tmp.path, 'c'),
    XDG_CONFIG_HOME: path.join(tmp.path, 'g'),
    XDG_DATA_HOME: path.join(tmp.path, 'd'),
    XDG_STATE_HOME: path.join(tmp.path, 's'),
    XDG_RUNTIME_DIR: path.join(tmp.path, 'r'),
    GSD_ATLAS_USER_DIR: userDir,
    GSD_ATLAS_STATE_DIR: undefined,
    GSD_ATLAS_STORE_DIR: undefined,
  };
  const port = await freePort();
  fs.mkdirSync(userDir, { recursive: true });
  fs.writeFileSync(path.join(userDir, 'config.json'), JSON.stringify({ host: { hookPort: port } }));
  blockTestDownloads(userDir);

  const catalog = await openCatalog({ file: catalogFile(defaultCacheRoot(env, home)) });
  const parsed = parseNodeApi(DOCUMENT, { version: NODE_VERSION, sourceUrl: DATA_URL, readAt: '2026-12-23T00:00:00.000Z' });
  assert.ok(!('error' in parsed), JSON.stringify(parsed));
  catalog.replaceSdk(parsed.sdk, parsed.symbols);
  catalog.close();

  // A case changes files the moment its command is let go. No case here is about how long a command waits, so it waits
  // for the whole look, and a busy machine does not decide one.
  const host = await serveResidentHost({ env, home, cwd: repo.dir, stderr: { write: () => true }, onStopped: () => {}, diffBeforeWaitMs: 60_000 });
  assert.ok(host.role === 'serving', `the host serves: ${host.role}`);
  const paths = residentHostPaths(env, home);
  t.after(async () => {
    await host.stop();
    fs.rmSync(path.dirname(paths.socket), { recursive: true, force: true });
    tmp.cleanup();
    repo.cleanup();
  });

  const client = createSocketHostClient({
    paths,
    origin: 'cli',
    build: readVersion(),
    cwd: repo.dir,
    launch: () => Promise.reject(new Error('the host is already serving')),
  });
  const preview = await ask(client, 'profile_preview', { repo: repo.dir });
  assert.equal(preview.ok, true, JSON.stringify(preview.diagnostics));
  const { sha256 } = preview.data as { readonly sha256: string };
  const confirmed = await ask(client, 'profile_confirm', { repo: repo.dir, sha256, human_id: 'reviewer' });
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed.diagnostics));
  // What the confirmation wrote is the project's, not a change of a session.
  await repo.commitAll('confirm the profile');

  // A denied write of another session says that the grammars and the facts are loaded. It changes no file.
  let warm = '';
  for (let attempt = 0; attempt < 50 && warm !== 'redirect' && warm !== 'escalate'; attempt += 1) {
    const write = toTellEvent('PreToolUse', {
      ...fixture(repo.dir, 'claude-code', 'pre-tool-use-write.json'),
      session_id: 'session-warm-up',
      tool_use_id: `toolu_demo_warm_${String(attempt)}`,
      tool_input: { file_path: path.join(repo.dir, 'src', 'warm-up.ts'), content: BROKEN },
    });
    const reply = await ask(client, 'tell', write);
    warm = verdictSchema.parse(reply.data).kind;
  }
  assert.equal(warm, 'redirect');

  const settings = renderClaudeHooks(null, {
    port,
    tokenDelivery: 'literal',
    token: readToken(paths.hookToken) ?? '',
    nodePath: process.execPath,
    cliEntry: '/opt/gsd-atlas/dist/bin/gsd-atlas.js',
    timeouts: HOOK_TIMEOUTS_S,
  });
  assert.equal(settings.kind, 'ok');
  const installed = (JSON.parse(settings.kind === 'ok' ? settings.text : '{}') as { hooks: Record<string, { matcher?: string; hooks: { url: string; headers: Record<string, string> }[] }[]> }).hooks;

  const made: World = {
    repo: repo.dir,
    codex: (word, payload) =>
      new Promise((resolve, reject) => {
        // Asynchronous, so that the host in this process can answer.
        const child = spawn(process.execPath, [CLI, 'hook', 'codex', word], { cwd: repo.dir, env, timeout: CEILING_MS });
        const out: Buffer[] = [];
        const err: Buffer[] = [];
        child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
        child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
        child.on('error', reject);
        child.on('close', (code) => {
          try {
            assert.equal(code, 0);
            assert.equal(Buffer.concat(err).toString('utf8'), '', 'no warning');
            const stdout = Buffer.concat(out).toString('utf8');
            if (stdout !== '') codexHookOutputSchema.parse(JSON.parse(stdout));
            resolve(stdout);
          } catch (error) {
            reject(error as Error);
          }
        });
        child.stdin.end(JSON.stringify(payload));
      }),
    async claude(payload) {
      const entry = installed['PreToolUse']?.find((group) => new RegExp(group.matcher ?? '').test(String(payload['tool_name'])))?.hooks[0];
      assert.ok(entry !== undefined, 'init installs a hook for the tool');
      const reply = await fetch(entry.url, {
        method: 'POST',
        headers: { ...entry.headers, 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(20_000),
      });
      assert.equal(reply.status, 200);
      return reply.text();
    },
  };
  // The session's first event.
  const { turn_id: _turn, tool_name: _tool, tool_input: _input, tool_use_id: _use, ...session } = fixture(repo.dir, 'codex', 'pre-tool-use-apply-patch.json');
  assert.match(await made.codex('session-start', { ...session, hook_event_name: 'SessionStart', source: 'startup' }), /additionalContext/);
  return made;
}

let calls = 0;
/** Each tool call has its own id; with a repeated one the stored verdict answers. */
const nextId = (): string => `call_demo_${String((calls += 1))}`;

/** The PreToolUse of a patch. */
const patching = (made: World, command: string): Promise<string> =>
  made.codex('pre-tool-use', {
    ...fixture(made.repo, 'codex', 'pre-tool-use-apply-patch.json'),
    tool_input: { command },
    tool_use_id: nextId(),
  });

/** The deny of a PreToolUse answer. */
function deniedBy(stdout: string): string {
  assert.notEqual(stdout, '', 'the change is denied');
  const { hookSpecificOutput } = claudeHookOutputSchema.parse(JSON.parse(stdout));
  assert.equal((hookSpecificOutput as { permissionDecision?: string }).permissionDecision, 'deny', stdout);
  return String((hookSpecificOutput as { permissionDecisionReason?: string }).permissionDecisionReason);
}

/**
 * The change was let through. The repository has no TypeScript installed, so the answer may name the rules it could not
 * check, and says nothing else.
 */
function passes(stdout: string): void {
  if (stdout === '') return;
  const { hookSpecificOutput } = claudeHookOutputSchema.parse(JSON.parse(stdout));
  const { additionalContext, ...rest } = hookSpecificOutput as { additionalContext?: string };
  assert.deepEqual(rest, { hookEventName: 'PreToolUse' });
  for (const line of String(additionalContext).split('\n')) assert.match(line, /^Atlas did not check /);
}

/** The two events of one shell command around what it does, and the text the second one gets beside its result. */
async function command(made: World, run: () => void = () => {}): Promise<string> {
  const after = { ...fixture(made.repo, 'codex', 'post-tool-use-bash.json'), tool_use_id: nextId() } as Record<string, unknown>;
  const { tool_response: _response, ...before } = after;
  assert.equal(await made.codex('pre-tool-use', { ...before, hook_event_name: 'PreToolUse' }), '', 'a command is never refused');
  run();
  const stdout = await made.codex('post-tool-use', after);
  if (stdout === '') return '';
  return String((claudeHookOutputSchema.parse(JSON.parse(stdout)).hookSpecificOutput as { additionalContext?: string }).additionalContext);
}

async function atStop(made: World): Promise<{ readonly decision?: string; readonly reason?: string; readonly systemMessage?: string }> {
  const stdout = await made.codex('stop', fixture(made.repo, 'codex', 'stop.json'));
  return stdout === '' ? {} : (JSON.parse(stdout) as { decision?: string; reason?: string; systemMessage?: string });
}

const put = (made: World, file: string, content: string): void => fs.writeFileSync(path.join(made.repo, file), content);
const held = (made: World, file: string): string => fs.readFileSync(path.join(made.repo, file), 'utf8');

/** A Claude Code Write of the break, by a session of its own. */
const claudeWrite = (made: World): Promise<string> =>
  made.claude({
    ...fixture(made.repo, 'claude-code', 'pre-tool-use-write.json'),
    session_id: 'session-claude-1',
    tool_use_id: nextId(),
    tool_input: { file_path: path.join(made.repo, 'src', 'farewell.ts'), content: BROKEN },
  });

test('the same change gets the same verdict in both agent hosts', { skip: SKIP }, async (t) => {
  const made = await world(t);
  const codex = await patching(made, BREAK_PATCH);
  const claude = await claudeWrite(made);

  const reason = deniedBy(codex);
  for (const expected of ['Approved way:', 'atlas/experimental-api', 'node:widgets#frobnicate', '1.1', NODE_VERSION, DATA_URL]) {
    assert.ok(reason.includes(expected), `${expected} is in: ${reason}`);
  }
  assert.equal(reason, deniedBy(claude));

  // The correction of the denied patch passes.
  passes(await patching(made, adding('src/farewell.ts', PLAIN)));
});

test('a patch in a shell command is denied before it runs', { skip: SKIP }, async (t) => {
  const made = await world(t);
  const payload = {
    ...fixture(made.repo, 'codex', 'pre-tool-use-apply-patch.json'),
    tool_name: 'Bash',
    tool_use_id: nextId(),
    tool_input: { command: `apply_patch <<'EOF'\n${BREAK_PATCH}\nEOF` },
  };
  assert.match(deniedBy(await made.codex('pre-tool-use', payload)), /atlas\/experimental-api/);
});

test('an allowed patch run through the shell is not foreign after it or at Stop', { skip: SKIP }, async (t) => {
  const made = await world(t);
  const after = {
    ...fixture(made.repo, 'codex', 'post-tool-use-bash.json'),
    tool_use_id: nextId(),
    tool_input: { command: `apply_patch <<'EOF'\n${adding('src/added.ts', 'export const added = 1;\n')}\nEOF` },
  } as Record<string, unknown>;
  const { tool_response: _response, ...before } = after;
  passes(await made.codex('pre-tool-use', { ...before, hook_event_name: 'PreToolUse' }));
  put(made, 'src/added.ts', 'export const added = 1;\n');

  assert.equal(await made.codex('post-tool-use', after), '');
  assert.deepEqual(await atStop(made), {});
});

test('the denied change written by a command escalates, and Stop holds once', { skip: SKIP }, async (t) => {
  const made = await world(t);
  deniedBy(await patching(made, BREAK_PATCH));

  const told = await command(made, () => put(made, 'src/farewell.ts', BROKEN));
  assert.match(told, ALREADY_WRITTEN);
  assert.match(told, ESCALATION);
  assert.match(told, /widgets/);

  const first = await atStop(made);
  assert.equal(first.decision, 'block');
  assert.match(String(first.reason), ALREADY_WRITTEN);

  const second = await atStop(made);
  assert.equal(second.decision, undefined, 'the session can end');
  assert.match(String(second.systemMessage), ESCALATION);
  // Atlas changes no file.
  assert.equal(held(made, 'src/farewell.ts'), BROKEN);
});

test('an allowed patch is not foreign at Stop', { skip: SKIP }, async (t) => {
  const made = await world(t);
  passes(await patching(made, THREE_FILES));
  put(made, 'src/greet.ts', GREETING.replace("'hi'", "'hello'"));
  put(made, 'src/added.ts', 'export const added = 1;\n');
  fs.rmSync(path.join(made.repo, 'src', 'old.ts'));
  put(made, 'src/moved.ts', OLD.replace("'kept'", "'moved'"));

  assert.equal(await command(made), '');
  assert.deepEqual(await atStop(made), {});

  // A change that is not the patch's is named, so the files above were looked at.
  put(made, 'src/moved.ts', OLD.replace("'kept'", "'changed'"));
  assert.deepEqual(await atStop(made), { systemMessage: `${NOT_OWN} src/moved.ts\n${LATER}` });
});

test('a foreign change does not hold a Codex session at Stop', { skip: SKIP }, async (t) => {
  const made = await world(t);
  assert.equal(await command(made), '');
  put(made, 'src/late.ts', BROKEN);

  assert.deepEqual(await atStop(made), { systemMessage: `${NOT_OWN} src/late.ts\n${LATER}` });
  assert.deepEqual(await atStop(made), {});
});

test('a session of each agent host keeps its own count', { skip: SKIP }, async (t) => {
  const made = await world(t);
  assert.doesNotMatch(deniedBy(await claudeWrite(made)), ESCALATION);
  assert.doesNotMatch(deniedBy(await claudeWrite(made)), ESCALATION);
  assert.match(deniedBy(await claudeWrite(made)), ESCALATION);

  assert.doesNotMatch(deniedBy(await patching(made, BREAK_PATCH)), ESCALATION);
  assert.doesNotMatch(deniedBy(await patching(made, BREAK_PATCH)), ESCALATION);
  assert.match(deniedBy(await patching(made, BREAK_PATCH)), ESCALATION);
});
