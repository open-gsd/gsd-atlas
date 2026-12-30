/**
 * The diff check end to end (GUIDE-09; plan 05-30): the payloads Claude Code sends around edits, shell commands and Stop,
 * posted over the real hook port of a resident host to the addresses that `gsd-atlas init` installs. The test does to
 * the files what each payload describes, as the agent's tool would.
 *
 * The Node API data is synthetic: the module, its functions, the version and the address are invented. Every test has its
 * own repository, HOME, XDG and user directories and its own free port, and stops its host in cleanup.
 */
import assert from 'node:assert/strict';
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
import { claudeHookOutputSchema, claudeStopOutputSchema, toTellEvent } from '../src/hook-adapters/index.ts';
import { PROTOCOL_VERSION, createSocketHostClient } from '../src/host-client/index.ts';
import type { Envelope, HostClient } from '../src/host-client/index.ts';
import { readToken } from '../src/host-transport/index.ts';
import { parseNodeApi } from '../src/sdk/index.ts';
import { createTempGitRepo, makeTempDir } from '../src/test-kit/index.ts';
import { blockTestDownloads } from './test-helpers/no-downloads.ts';

const FIXTURES = path.resolve(import.meta.dirname, '..', 'src', 'hook-adapters', '__fixtures__', 'claude-code');

const NODE_VERSION = '24.99.0';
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
  // An experimental global that is not one of Node's own.
  classes: [{ type: 'class', name: 'Sprocket', textRaw: 'Class: `Sprocket`', source: 'doc/api/globals.md', stability: 1, meta: { added: ['v24.0.0'] } }],
};

const PLAIN = "export const farewell = 'bye';\n";
const BROKEN = "import { frobnicate } from 'node:widgets';\nexport const farewell = frobnicate();\n";
const GREETING = "export const greeting = 'hi';\n";
/** What a text says of a change that is in the file already (D-27). */
const ALREADY_WRITTEN = /This change is in the file\./;
/** The first words of an escalation (D-19). */
const ESCALATION = /Stop this change\./;
const NOT_OWN = 'Not from this session:';
const LATER = 'The commit check and CI check these files.';

interface Hook {
  readonly url: string;
  readonly headers: Record<string, string>;
}
interface Group {
  readonly matcher?: string;
  readonly hooks: readonly Hook[];
}

interface World {
  readonly repo: string;
  /** The `hooks` table `init` writes for this host. */
  readonly installed: Record<string, readonly Group[]>;
  /** Close the host and serve again from the same directories, as after a restart. */
  restart(): Promise<void>;
  /** A person lowers a built-in rule here to advice, and commits that. */
  lower(rule: string): Promise<void>;
}

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

const ask = (client: HostClient, kind: string, args: unknown): Promise<Envelope> => client.handle({ protocol: PROTOCOL_VERSION, kind, args });

const fixture = (made: World, name: string): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(path.join(FIXTURES, name), 'utf8').replaceAll('/work/demo', made.repo)) as Record<string, unknown>;

/** Claude Code reads a matcher of names and separators as a list, and anything else as an unanchored pattern. */
const matches = (matcher: string, tool: string): boolean =>
  /^[\w\-, |]+$/.test(matcher) ? matcher.split(/[|,]/).some((name) => name.trim() === tool) : new RegExp(matcher).test(tool);

/** Post a payload to the entry `init` installed for its event and tool, and give back the body of the answer. */
async function hook(made: World, payload: Record<string, unknown>): Promise<string> {
  const event = String(payload['hook_event_name']);
  const tool = payload['tool_name'];
  const group = made.installed[event]?.find((each) => each.matcher === undefined || matches(each.matcher, String(tool)));
  const entry = group?.hooks[0];
  assert.ok(entry !== undefined, `init installs a hook for ${event} ${String(tool ?? '')}`);
  const reply = await fetch(entry.url, {
    method: 'POST',
    headers: { ...entry.headers, 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20_000),
  });
  assert.equal(reply.status, 200);
  const body = await reply.text();
  if (body !== '') (event === 'Stop' ? claudeStopOutputSchema : claudeHookOutputSchema).parse(JSON.parse(body));
  return body;
}

let calls = 0;
/** Each tool call has its own id; with a repeated one the stored verdict answers. */
const nextId = (): string => `toolu_demo_${String((calls += 1))}`;

/** The PreToolUse of an edit by `tool`, in the session `session`. */
function beforeEdit(made: World, tool: string, input: Record<string, unknown>, session?: string): Promise<string> {
  const payload = { ...fixture(made, 'pre-tool-use-write.json'), tool_name: tool, tool_input: input, tool_use_id: nextId() };
  return hook(made, session === undefined ? payload : { ...payload, session_id: session });
}

const written = (made: World, file: string, content: string, session?: string): Promise<string> =>
  beforeEdit(made, 'Write', { file_path: path.join(made.repo, file), content }, session);

/**
 * The edit hook let the change through. The repository has no TypeScript installed, so the answer may name the rules it
 * could not check, and says nothing else.
 */
function passes(body: string): void {
  if (body === '') return;
  const { hookSpecificOutput } = claudeHookOutputSchema.parse(JSON.parse(body));
  const { additionalContext, ...rest } = hookSpecificOutput;
  assert.deepEqual(rest, { hookEventName: 'PreToolUse' });
  for (const line of String(additionalContext).split('\n')) assert.match(line, /^Atlas did not check /);
}

const put = (made: World, file: string, content: string): void => fs.writeFileSync(path.join(made.repo, file), content);
const held = (made: World, file: string): string => fs.readFileSync(path.join(made.repo, file), 'utf8');

/** The two events of one shell command around what it does, and the text the second one gets beside its result. */
async function command(made: World, run: () => void = () => {}): Promise<string> {
  const after = fixture(made, 'post-tool-use-bash.json');
  after['tool_use_id'] = nextId();
  const { tool_response: _response, ...before } = after;
  assert.equal(await hook(made, { ...before, hook_event_name: 'PreToolUse' }), '', 'a command is never refused');
  run();
  const body = await hook(made, after);
  if (body === '') return '';
  return String(claudeHookOutputSchema.parse(JSON.parse(body)).hookSpecificOutput.additionalContext);
}

async function atStop(made: World): Promise<{ readonly decision?: string; readonly reason?: string; readonly systemMessage?: string }> {
  const body = await hook(made, fixture(made, 'stop.json'));
  return body === '' ? {} : claudeStopOutputSchema.parse(JSON.parse(body));
}

/**
 * A denied write of another session: its answer says that the grammars and the facts are loaded. It changes no file. Until
 * they are, a write goes ahead unchecked, so it is asked again.
 */
async function loaded(made: World): Promise<void> {
  let body = '';
  for (let attempt = 0; attempt < 50 && !body.includes('"permissionDecision":"deny"'); attempt += 1) {
    body = await written(made, 'src/warm-up.ts', BROKEN, 'session-warm-up');
  }
  assert.match(body, /"permissionDecision":"deny"/);
}

/**
 * A repository with a confirmed profile, the synthetic Node API data in the catalog, and a resident host serving them.
 * `more` adds that many committed files, a hundred to a directory.
 */
async function world(t: TestContext, more = 0): Promise<World> {
  const repo = await createTempGitRepo({ runner: createRealRunner({ decide: allowAll }) });
  repo.write('package.json', `${JSON.stringify({ name: 'demo', type: 'module', engines: { node: '>=24.0.0' } })}\n`);
  repo.write('src/greet.ts', GREETING);
  repo.write('src/old.ts', "export const old = 'kept';\n");
  repo.write('src/gone.ts', "export const gone = 'soon';\n");
  for (let at = 0; at < more; at += 1) repo.write(`src/more/d${String(Math.floor(at / 100))}/f${String(at)}.ts`, `export const n = ${String(at)};\n`);
  await repo.commitAll('the project');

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

  const catalog = await openCatalog({ file: catalogFile(defaultCacheRoot(env, home)) });
  const parsed = parseNodeApi(DOCUMENT, { version: NODE_VERSION, sourceUrl: 'https://docs.example.invalid/api/widgets.json', readAt: '2026-12-23T00:00:00.000Z' });
  assert.ok(!('error' in parsed), JSON.stringify(parsed));
  catalog.replaceSdk(parsed.sdk, parsed.symbols);
  catalog.close();

  const serve = async () => {
    // A case changes files the moment its command is let go. No case here is about how long a command waits, so it waits
    // for the whole look, and a busy machine does not decide one.
    const started = await serveResidentHost({ env, home, cwd: repo.dir, stderr: { write: () => true }, onStopped: () => {}, diffBeforeWaitMs: 60_000 });
    assert.ok(started.role === 'serving', `the host serves: ${started.role}`);
    return started;
  };
  let host = await serve();
  t.after(async () => {
    await host.stop();
    user.cleanup();
    repo.cleanup();
  });

  const paths = residentHostPaths(env, home);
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

  const settings = renderClaudeHooks(null, {
    port,
    tokenDelivery: 'literal',
    token: readToken(paths.hookToken) ?? '',
    nodePath: process.execPath,
    cliEntry: '/opt/gsd-atlas/dist/bin/gsd-atlas.js',
    timeouts: HOOK_TIMEOUTS_S,
  });
  assert.equal(settings.kind, 'ok');

  const made: World = {
    repo: repo.dir,
    installed: (JSON.parse(settings.kind === 'ok' ? settings.text : '{}') as { hooks: World['installed'] }).hooks,
    async restart() {
      await host.stop();
      host = await serve();
      await loaded(made);
    },
    async lower(rule) {
      const change = { repo: repo.dir, change: { op: 'lower', rule, reason: 'Advice while the rewrite runs.' } };
      const previewed = await ask(client, 'rules_preview', change);
      assert.equal(previewed.ok, true, JSON.stringify(previewed.diagnostics));
      const applied = await ask(client, 'rules_apply', { ...change, sha256: (previewed.data as { readonly sha256: string }).sha256, human_id: 'reviewer' });
      assert.equal(applied.ok, true, JSON.stringify(applied.diagnostics));
      await repo.commitAll('lower a rule');
    },
  };
  // The session's first event, which its command hook tells over the socket.
  const start = toTellEvent('SessionStart', fixture(made, 'session-start-startup.json'));
  assert.ok(start !== undefined);
  assert.equal((await ask(client, 'tell', start)).ok, true);
  await loaded(made);
  return made;
}

test('the same change through a shell escalates', async (t) => {
  const made = await world(t);
  assert.match(await written(made, 'src/farewell.ts', BROKEN), /"permissionDecision":"deny"/);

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

test('what a command added and a rule only advises on is told after it, once', async (t) => {
  const made = await world(t);
  await made.lower('atlas/experimental-api');

  const told = await command(made, () => put(made, 'src/farewell.ts', BROKEN));
  assert.match(told, /^Atlas only recommends: atlas\/experimental-api for node:widgets#frobnicate in src\/farewell\.ts: /m);
  assert.doesNotMatch(told, ALREADY_WRITTEN);

  const again = await command(made, () => put(made, 'src/farewell.ts', `${BROKEN}// again\n`));
  assert.doesNotMatch(again, /Atlas only recommends:/);
  assert.equal((await atStop(made)).decision, undefined);
});

test('a shell write of a new break is redirected as written, and a corrected file holds nothing', async (t) => {
  const made = await world(t);
  const told = await command(made, () => put(made, 'src/farewell.ts', BROKEN));
  assert.match(told, ALREADY_WRITTEN);
  assert.match(told, /Approved way:/);
  assert.doesNotMatch(told, ESCALATION);

  // The correction is the agent's own, through an edit that is let through.
  const file_path = path.join(made.repo, 'src/farewell.ts');
  passes(await beforeEdit(made, 'Write', { file_path, content: PLAIN }));
  put(made, 'src/farewell.ts', PLAIN);
  assert.deepEqual(await atStop(made), {});
});

test("the agent's own allowed edits are not foreign at Stop", async (t) => {
  const made = await world(t);
  passes(await written(made, 'src/farewell.ts', PLAIN));
  put(made, 'src/farewell.ts', PLAIN);
  const file_path = path.join(made.repo, 'src/greet.ts');
  passes(await beforeEdit(made, 'Edit', { file_path, old_string: "'hi'", new_string: "'hello'" }));
  put(made, 'src/greet.ts', GREETING.replace("'hi'", "'hello'"));

  assert.equal(await command(made), '');
  assert.deepEqual(await atStop(made), {});

  put(made, 'src/greet.ts', GREETING.replace("'hi'", "'hey'"));
  assert.deepEqual(await atStop(made), { systemMessage: `${NOT_OWN} src/greet.ts\n${LATER}` });
});

test('an allowed Xcode write is not foreign at Stop', async (t) => {
  const made = await world(t);
  const at = (file: string): string => path.join(made.repo, file);

  passes(await beforeEdit(made, 'mcp__xcode__XcodeWrite', { filePath: at('src/made.ts'), content: PLAIN }));
  put(made, 'src/made.ts', PLAIN);
  passes(await beforeEdit(made, 'mcp__xcode__XcodeUpdate', { filePath: at('src/greet.ts'), oldString: "'hi'", newString: "'hello'" }));
  put(made, 'src/greet.ts', GREETING.replace("'hi'", "'hello'"));
  passes(await beforeEdit(made, 'mcp__xcode__XcodeMV', { sourcePath: at('src/old.ts'), destinationPath: at('src/moved.ts') }));
  fs.renameSync(at('src/old.ts'), at('src/moved.ts'));
  passes(await beforeEdit(made, 'mcp__xcode__XcodeRM', { filePath: at('src/gone.ts') }));
  fs.rmSync(at('src/gone.ts'));

  assert.equal(await command(made), '');
  assert.deepEqual(await atStop(made), {});

  put(made, 'src/moved.ts', "export const old = 'changed';\n");
  assert.deepEqual(await atStop(made), { systemMessage: `${NOT_OWN} src/moved.ts\n${LATER}` });
});

test('a file changed before the command is named as not from this session', async (t) => {
  const made = await world(t);
  put(made, 'src/other.ts', PLAIN);
  assert.equal(await command(made), `${NOT_OWN} src/other.ts`);
  // Each file is said once.
  assert.deepEqual(await atStop(made), {});
});

test('a break written after the last command does not hold at Stop', async (t) => {
  const made = await world(t);
  assert.equal(await command(made), '');
  put(made, 'src/late.ts', BROKEN);

  assert.deepEqual(await atStop(made), { systemMessage: `${NOT_OWN} src/late.ts\n${LATER}` });
  assert.deepEqual(await atStop(made), {});
});

test('Stop still holds after a restart', async (t) => {
  const made = await world(t);
  assert.match(await command(made, () => put(made, 'src/farewell.ts', BROKEN)), ALREADY_WRITTEN);

  await made.restart();

  const first = await atStop(made);
  assert.equal(first.decision, 'block');
  assert.match(String(first.reason), ALREADY_WRITTEN);
});

test('a global that browsers have too holds after a command only in a file that loads a Node module, and is advised elsewhere', async (t) => {
  const made = await world(t);
  const BARE = 'new Sprocket();\n';
  const NODE = `import 'node:fs';\n${BARE}`;

  const page = await command(made, () => put(made, 'src/page.ts', BARE));
  assert.match(page, /^Atlas only recommends: .*global#Sprocket in src\/page\.ts: /m);
  assert.doesNotMatch(page, ALREADY_WRITTEN);
  assert.deepEqual(await atStop(made), {});

  // The use was counted before, so loading a Node module later makes it no new one.
  assert.doesNotMatch(await command(made, () => put(made, 'src/page.ts', NODE)), /Sprocket/);
  assert.deepEqual(await atStop(made), {});

  const told = await command(made, () => put(made, 'src/server.ts', NODE));
  assert.match(told, ALREADY_WRITTEN);
  assert.match(told, /global#Sprocket/);
  const first = await atStop(made);
  assert.equal(first.decision, 'block');
  assert.match(String(first.reason), /global#Sprocket/);

  assert.doesNotMatch(await command(made, () => put(made, 'src/server.ts', BARE)), ALREADY_WRITTEN);
  assert.deepEqual(await atStop(made), {});

  // The edit hook says the same of the same two texts.
  const advised = await written(made, 'src/view.ts', BARE);
  assert.doesNotMatch(advised, /permissionDecision/);
  assert.match(advised, /global#Sprocket in src\/view\.ts: .*Browsers also have this global\./);
  assert.match(await written(made, 'src/worker.ts', NODE), /"permissionDecision":"deny"/);
});

/** As many files, and as much in them, as an install that is not committed leaves in a project (plan 05-68). */
const UNCOMMITTED = 384;
const UNCOMMITTED_BYTES = 12 * 1024 * 1024;
/**
 * The first of the files that the test asks for, counted from the one a look gets to last. A look that has all its answers
 * kept still spends its time on listing the files, and on a busy machine it does not get over every one of them.
 */
const FAR = UNCOMMITTED / 4;
/** More commands than the looks need to get as far as that, also on a busy machine. */
const COMMANDS_AT_MOST = 40;

/** Code of one file that uses nothing a rule is about, and that no other file has. */
function generated(file: number): string {
  let text = '';
  for (let line = 0; text.length < UNCOMMITTED_BYTES / UNCOMMITTED; line += 1) {
    text += `export function made${String(file)}x${String(line)}(value: number): number {\n  return value + ${String(line)};\n}\n`;
  }
  return text;
}

test('with hundreds of uncommitted files a break is told from the first command on, and soon far into them', async (t) => {
  const made = await world(t);
  fs.mkdirSync(path.join(made.repo, 'installed'));
  const files = Array.from({ length: UNCOMMITTED }, (_, at) => `installed/part${String(at).padStart(3, '0')}.ts`);
  // Written one second apart, the first one longest ago: a look gets to it last.
  for (const [at, file] of files.entries()) {
    put(made, file, generated(at));
    fs.utimesSync(path.join(made.repo, file), 1_000_000 + at, 1_000_000 + at);
  }

  assert.match(await command(made, () => put(made, 'src/farewell.ts', BROKEN)), ALREADY_WRITTEN, 'the first command');

  const addUse = (file: string) => (): void => fs.appendFileSync(path.join(made.repo, file), BROKEN);
  // Until the looks have got to them, the files a command changes are unchecked, and each command gets further.
  let at = 0;
  while (at < COMMANDS_AT_MOST && !ALREADY_WRITTEN.test(await command(made, addUse(files[FAR + at] as string)))) at += 1;
  assert.ok(at < COMMANDS_AT_MOST, 'a use added far into the files is told after some commands');

  // The files a look gets to before that one are known too.
  for (const file of [files[UNCOMMITTED / 2], files[UNCOMMITTED - 1]] as string[]) {
    const told = await command(made, addUse(file));
    assert.match(told, ALREADY_WRITTEN, file);
    assert.match(told, new RegExp(file.replace('.', '\\.')), file);
    assert.doesNotMatch(told, /look_unfinished/, file);
  }
});

/** More commands than the looks need to be complete once in a repository of 20,000 files. */
const FEW_COMMANDS = 10;

test('in a repository of 20,000 files a command that changes nothing brings no line, and a break it writes is told', async (t) => {
  const made = await world(t, 20_000);
  // A first look may not get through the tree. It keeps what it hashed, so a few commands finish it.
  let told = 'none yet';
  for (let at = 0; at < FEW_COMMANDS && told !== ''; at += 1) told = await command(made);
  assert.equal(told, '', 'the looks are complete within a few commands');

  // Listing this many files takes a good part of the time a look has, so on a busy machine any one look can run out of
  // it, also after complete ones. It says so then, and the next command is looked at anew.
  let broken = 'look_unfinished';
  for (let at = 0; at < FEW_COMMANDS && !ALREADY_WRITTEN.test(broken); at += 1) {
    assert.match(broken, /look_unfinished/, 'a break that is not told is never passed over in silence');
    broken = await command(made, () => put(made, `src/farewell${String(at)}.ts`, BROKEN));
  }
  assert.match(broken, ALREADY_WRITTEN);
  assert.match(broken, /widgets/);

  // Commands that change nothing bring no break, and their looks get through the tree as well.
  let quiet = 'look_unfinished';
  for (let at = 0; at < FEW_COMMANDS && quiet.includes('look_unfinished'); at += 1) {
    quiet = await command(made);
    assert.doesNotMatch(quiet, ALREADY_WRITTEN);
  }
  assert.doesNotMatch(quiet, /look_unfinished/);
});
