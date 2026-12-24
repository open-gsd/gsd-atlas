// The resident host's Guide (plan 04-10): `tell` and `ask` reach one Guide in the Host, with the repository's real
// profile status, the alpha Query behind `how` and `impact`, and the session ledger under the state directory.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { allowAll, createRealRunner } from '../command-runner/index.ts';
import { catalogFile, openCatalog } from '../fact-store/index.ts';
import { PROTOCOL_VERSION, okEnvelope, systemClock } from '../facts/index.ts';
import type { Envelope } from '../facts/index.ts';
import { INTENTS } from '../guide/index.ts';
import { createSocketHostClient, hostPaths } from '../host-client/index.ts';
import { serveHostSocket } from '../host-transport/index.ts';
import type { ProjectFs } from '../project-model/index.ts';
import { confirmProfile, createRepositoryWriter, previewConfirm } from '../rulebook/index.ts';
import { parseNodeApi } from '../sdk/index.ts';
import { createSourceTree } from '../source-tree/index.ts';
import { createTempGitRepo, makeTempDir } from '../test-kit/index.ts';
import { composeGuide } from './guide.ts';
import { makeWorld, THREE_FILES, writeFiles } from './harness.test.ts';
import type { World, WorldOptions } from './harness.test.ts';
import type { HostOrigin } from './index.ts';
import type { Resolved } from './route.ts';

// ---------------------------------------------------------------------------------------------
// Helpers

const PROFILE_FIXTURE = path.join(import.meta.dirname, '..', 'project-model', '__fixtures__', 'profile', 'core-like');
const NOW = Date.parse('2026-12-22T12:00:00.000Z');

/** The toy files the code tools read, beside the project files a profile is proposed from. */
const FILES: Readonly<Record<string, string>> = {
  ...THREE_FILES,
  ...Object.fromEntries(
    ['package.json', 'tsconfig.json', 'tsconfig.build.json', '.nvmrc'].map((name) => [name, fs.readFileSync(path.join(PROFILE_FIXTURE, name), 'utf8')]),
  ),
};

interface GuideWorld {
  readonly world: World;
  readonly stateDir: string;
}

async function guideWorld(t: TestContext, options: WorldOptions = {}): Promise<GuideWorld> {
  const state = makeTempDir();
  const world = await makeWorld(t, { files: FILES, ...options, host: { stateDir: state.path, ...options.host } });
  t.after(() => state.cleanup());
  return { world, stateDir: state.path };
}

/** One request with the origin it came from, as the socket and the hook route hand it to the Host. */
function send(world: World, kind: string, args: unknown, origin: HostOrigin = 'mcp'): Promise<Envelope> {
  return world.host.handle({ protocol: PROTOCOL_VERSION, kind, args }, { origin, allowBuild: false });
}

const sessionIn = (worktree: string) => ({ surface: 'claude-code', session_id: 'session-1', caller: 'agent', worktree }) as const;

const beforeEdit = (id: string, worktree: string, paths: readonly string[] = ['a.toy']) => ({
  id,
  kind: 'before_action',
  action: 'edit',
  paths,
  session: sessionIn(worktree),
});

interface VerdictData {
  readonly kind: string;
  readonly degraded?: readonly string[];
  readonly profile: { readonly status: string; readonly advising_only: boolean };
}

const verdictOf = (reply: Envelope): VerdictData => {
  assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
  return reply.data as VerdictData;
};

/** Confirm the proposed profile as a person at the CLI would, with the Rulebook's own helpers. */
async function confirmIn(root: string): Promise<void> {
  const tree = createSourceTree({ runner: createRealRunner(), repoDir: root });
  const project: ProjectFs = {
    readText: (file) => tree.readText(root, file),
    async exists(files) {
      const found = new Set<string>();
      for (const file of files) if ((await tree.readText(root, file)).kind === 'ok') found.add(file);
      return found;
    },
  };
  const preview = await previewConfirm({ fs: project, root: '', edits: {} });
  assert.ok(preview.ok, 'the preview is made');
  const written = await confirmProfile({
    fs: project,
    writer: createRepositoryWriter(root),
    root: '',
    edits: {},
    previewSha256: preview.sha256,
    humanId: 'reviewer',
    origin: 'cli',
    clock: { now: () => NOW },
    version: '0.0.0-test',
  });
  assert.ok(written.ok, 'the profile is confirmed');
}

/** The Host served on a socket in a temporary directory, and a client whose directory is the repository. */
async function socketClient(t: TestContext, world: World) {
  const tmp = makeTempDir();
  const paths = hostPaths({ cacheRoot: tmp.path, majorVersion: 0, platform: process.platform, tmpDir: '/tmp' });
  const server = await serveHostSocket({
    paths,
    build: 'test',
    protocol: PROTOCOL_VERSION,
    handle: (given, origin) => world.host.handle(given, { origin, allowBuild: false }),
    onDrain: () => {},
  });
  t.after(async () => {
    await server.close();
    if (path.dirname(paths.socket) !== paths.dir) fs.rmSync(path.dirname(paths.socket), { recursive: true, force: true });
    tmp.cleanup();
  });
  return createSocketHostClient({
    paths,
    origin: 'mcp',
    build: 'test',
    cwd: world.repo.dir,
    launch: () => Promise.reject(new Error('the host is already serving')),
  });
}

// ---------------------------------------------------------------------------------------------
// tell

test("tell reports the repository's profile status", async (t) => {
  const { world } = await guideWorld(t);
  const dir = world.repo.dir;

  const first = await send(world, 'tell', beforeEdit('event-1', dir));
  const before = verdictOf(first);
  assert.equal(before.kind, 'proceed');
  assert.deepEqual(before.profile, { status: 'unconfirmed', advising_only: true });
  assert.deepEqual(before.degraded, ['no_rules', 'profile_unconfirmed']);

  await confirmIn(dir);

  const after = verdictOf(await send(world, 'tell', beforeEdit('event-2', dir)));
  assert.deepEqual(after.profile, { status: 'confirmed', advising_only: false });
  assert.deepEqual(after.degraded, ['no_rules']);
  // ADR 31 decision 13: the first event was decided; its verdict does not change.
  assert.deepEqual(await send(world, 'tell', beforeEdit('event-1', dir)), first);
});

test('the session context calls a tool not built exactly when the Host answers its question with not_built', async (t) => {
  const { world } = await guideWorld(t);
  const dir = world.repo.dir;
  const built: string[] = [];
  const notBuilt: string[] = [];
  for (const intent of INTENTS) {
    const reply = await send(world, 'ask', { intent, worktree: dir });
    assert.equal(reply.ok, true, intent);
    (reply.degraded?.includes('not_built') === true ? notBuilt : built).push(`atlas_${intent}`);
  }

  const told = await send(world, 'tell', { id: 'start-1', kind: 'session_start', session: sessionIn(dir) });
  const lines = (told.data as { readonly context: string }).context.split('\n');
  assert.deepEqual(
    lines.filter((line) => /^(Atlas tools|Not built yet):/.test(line)),
    [`Atlas tools: ${built.join(', ')}`, ...(notBuilt.length === 0 ? [] : [`Not built yet: ${notBuilt.join(', ')}`])],
  );
});

test('an id is one event per repository, whichever way the session names its directory', async (t) => {
  const { world } = await guideWorld(t);
  const dir = world.repo.dir;
  const other = await createTempGitRepo({ runner: createRealRunner({ decide: allowAll }), world: { committed: { 'a.toy': 'fn a {\n}\n' } } });
  const links = makeTempDir();
  t.after(() => {
    links.cleanup();
    other.cleanup();
  });
  writeFiles(dir, { 'sub/d.toy': 'fn deep {\n}\n' });
  const link = path.join(links.path, 'link');
  fs.symlinkSync(dir, link, 'dir');

  await confirmIn(dir);
  const decided = await send(world, 'tell', beforeEdit('1', dir));
  assert.equal(verdictOf(decided).profile.status, 'confirmed');
  // Nobody confirmed the other repository, so the confirmed one's verdict must not answer for it.
  assert.deepEqual(verdictOf(await send(world, 'tell', beforeEdit('1', other.dir))).profile, { status: 'unconfirmed', advising_only: true });

  fs.rmSync(path.join(dir, 'okf'), { recursive: true });
  for (const same of [path.join(dir, 'sub'), link, dir]) assert.deepEqual(await send(world, 'tell', beforeEdit('1', same)), decided, same);
  assert.equal(verdictOf(await send(world, 'tell', beforeEdit('2', dir))).profile.status, 'unconfirmed');
});

test('tell accepts a session that works in a subdirectory of the repository', async (t) => {
  const { world } = await guideWorld(t);
  writeFiles(world.repo.dir, { 'sub/d.toy': 'fn deep {\n}\n' });
  await confirmIn(world.repo.dir);

  const verdict = verdictOf(await send(world, 'tell', beforeEdit('event-sub', path.join(world.repo.dir, 'sub'), ['d.toy'])));
  assert.equal(verdict.profile.status, 'confirmed');
});

test("tell brings the event's paths up to date before it answers", async (t) => {
  const { world } = await guideWorld(t);
  const dir = world.repo.dir;
  assert.equal((await world.ask('build', { repo: dir })).ok, true);
  writeFiles(dir, { 'sub/later.toy': 'fn arrived {\n}\n' });

  // The path is named from the session's own directory, a subdirectory here.
  const verdict = verdictOf(await send(world, 'tell', beforeEdit('event-fresh', path.join(dir, 'sub'), ['later.toy'])));
  assert.equal(verdict.degraded?.includes('stale'), false);

  const found = await world.ask('code_find', { name: 'arrived', repo: dir });
  assert.match(JSON.stringify(found.data), /sub\/later\.toy/);
});

test('tell for a worktree that is not a repository is refused', async (t) => {
  const { world } = await guideWorld(t);
  const outside = makeTempDir();
  t.after(() => outside.cleanup());

  for (const worktree of [outside.path, 'relative/directory']) {
    const reply = await send(world, 'tell', beforeEdit('event-outside', worktree));
    assert.equal(reply.ok, false);
    assert.deepEqual(
      reply.diagnostics.map((entry) => entry.code),
      ['unknown_worktree'],
    );
  }
});

test('the session ledger is kept under the state directory', async (t) => {
  const { world, stateDir } = await guideWorld(t);
  await send(world, 'tell', beforeEdit('event-1', world.repo.dir));
  assert.equal(fs.existsSync(path.join(stateDir, 'guide', 'ledger.db')), true);
});

test('tell over the socket gives the same verdict', async (t) => {
  const { world } = await guideWorld(t);
  const dir = world.repo.dir;
  const client = await socketClient(t, world);

  const overSocket = await client.handle({ protocol: PROTOCOL_VERSION, kind: 'tell', args: beforeEdit('event-socket', dir) });
  assert.equal(verdictOf(overSocket).profile.status, 'unconfirmed');
  // The replay through the Host directly and a new event with the same facts read the same.
  const direct = await send(world, 'tell', beforeEdit('event-socket', dir));
  assert.equal(JSON.stringify(overSocket), JSON.stringify(direct));
  const fresh = await send(world, 'tell', beforeEdit('event-direct', dir));
  assert.equal(JSON.stringify(overSocket), JSON.stringify(fresh));
});

// ---------------------------------------------------------------------------------------------
// ask

interface AnswerData {
  readonly rules: readonly unknown[];
  readonly result: unknown;
  readonly profile: { readonly status: string };
}

/** A world whose toy repository is indexed, so the code tools have facts. */
async function indexed(t: TestContext): Promise<GuideWorld> {
  const made = await guideWorld(t);
  assert.equal((await made.world.ask('build', { repo: made.world.repo.dir })).ok, true);
  return made;
}

const askIn = (world: World, args: Record<string, unknown>): Promise<Envelope> => send(world, 'ask', { worktree: world.repo.dir, ...args });

const answerOf = (reply: Envelope): AnswerData => {
  assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
  assert.equal(reply.schema, 'gsd-atlas.answer/1');
  return reply.data as AnswerData;
};

/** The reply with its per-response nonce and ids removed, so two answers to one question compare equal. */
function comparable(reply: Envelope): unknown {
  const text = JSON.stringify({ citations: reply.citations, watermark: reply.watermark, untrusted_text: reply.untrusted_text });
  return JSON.parse(reply.untrusted_text === undefined ? text : text.replaceAll(reply.untrusted_text.nonce, 'NONCE'));
}

test('ask how answers with the Query context of the named symbol', async (t) => {
  const { world } = await indexed(t);

  const reply = await askIn(world, { intent: 'how', symbols: ['boot'] });
  const context = await world.ask('code_context', { name: 'boot', repo: world.repo.dir });
  const answer = answerOf(reply);
  assert.deepEqual(answer.result, context.data);
  assert.deepEqual(answer.rules, []);
  assert.equal(answer.profile.status, 'unconfirmed');
  assert.equal(reply.tier, 'grammar');
  assert.equal(typeof reply.untrusted_text?.nonce, 'string');
  assert.equal((reply.citations?.length ?? 0) > 0, true);
  assert.deepEqual(comparable(reply), comparable(context));
});

test('ask how cuts to the budget and pages with the cursor', async (t) => {
  const { world } = await indexed(t);

  const first = await askIn(world, { intent: 'how', symbols: ['boot'], budget_tokens: 50 });
  answerOf(first);
  assert.equal(first.truncated, true);
  assert.equal(typeof first.more, 'string');

  const next = await askIn(world, { intent: 'how', symbols: ['boot'], budget_tokens: 50, cursor: first.more });
  answerOf(next);
  assert.notDeepEqual(next.citations?.map((citation) => citation.debug), first.citations?.map((citation) => citation.debug));
});

test('ask how finds near matches when no definition has the name', async (t) => {
  const { world } = await indexed(t);

  const reply = await askIn(world, { intent: 'how', symbols: ['Wid'] });
  assert.match(JSON.stringify(answerOf(reply).result), /"name":"Widget"/);
});

test('ask answers several symbols with ids that stay apart under one nonce', async (t) => {
  const { world } = await indexed(t);

  const reply = await askIn(world, { intent: 'how', symbols: ['boot', 'helper'] });
  const result = answerOf(reply).result as { symbols: readonly unknown[] };
  assert.equal(result.symbols.length, 2);
  const ids = (reply.citations ?? []).map((citation) => citation.id);
  assert.equal(new Set(ids).size, ids.length);
  const entries = reply.untrusted_text?.entries ?? [];
  assert.equal(new Set(entries.map((entry) => entry.ref)).size, entries.length);
  const nonce = reply.untrusted_text?.nonce as string;
  for (const entry of entries) assert.equal(entry.text.startsWith(`BEGIN-UNTRUSTED-${nonce}\n`), true);
  for (const citation of reply.citations ?? []) assert.equal(entries.some((entry) => entry.ref === citation.text_ref), true);
  // Every id a result names is one of the citations.
  for (const [, id] of JSON.stringify(result).matchAll(/"citation":"([^"]+)"/g)) assert.equal(ids.includes(id as string), true, id);
});

test('ask names the tier of the code tools, and the weakest one of several symbols', async (t) => {
  const { world, stateDir } = await guideWorld(t);
  const tiers: Readonly<Record<string, string>> = { resolved: 'precise', compiled: 'precise', matched: 'grammar' };
  const guide = composeGuide({
    stateDir: path.join(stateDir, 'other'),
    clock: systemClock,
    cwd: world.repo.dir,
    query: ({ args }) => {
      const tier = tiers[(args as { name: string }).name];
      return Promise.resolve(okEnvelope('query/1', { results: [{}] }, [], tier === undefined ? {} : { tier }));
    },
    resolveRepo: () => Promise.resolve({ worktree: world.repo.dir, identity: { rootCommit: null } } as unknown as Resolved),
    freshness: () => Promise.resolve('fresh'),
  });
  t.after(() => guide.close());

  const tierOf = async (intent: string, ...symbols: string[]): Promise<string | undefined> => {
    const reply = await guide.ask({ protocol: PROTOCOL_VERSION, kind: 'ask', args: { intent, symbols } }, { origin: 'mcp', allowBuild: false });
    answerOf(reply);
    return reply.tier;
  };
  for (const intent of ['how', 'impact']) {
    assert.equal(await tierOf(intent, 'resolved'), 'precise', intent);
    assert.equal(await tierOf(intent, 'resolved', 'compiled'), 'precise', intent);
    assert.equal(await tierOf(intent, 'resolved', 'matched'), 'grammar', intent);
    assert.equal(await tierOf(intent, 'resolved', 'untold'), 'grammar', intent);
  }
});

test('ask impact answers with the Query impact of the named symbol', async (t) => {
  const { world } = await indexed(t);

  const reply = await askIn(world, { intent: 'impact', symbols: ['boot'] });
  const impact = await world.ask('code_impact', { name: 'boot', repo: world.repo.dir });
  assert.deepEqual(answerOf(reply).result, impact.data);
  assert.deepEqual(comparable(reply), comparable(impact));
});

test('ask with no symbol says to name one', async (t) => {
  const { world } = await indexed(t);

  for (const intent of ['how', 'impact']) {
    const reply = await askIn(world, { intent, paths: ['a.toy'] });
    assert.equal(answerOf(reply).result, null);
    assert.deepEqual(reply.degraded, ['no_rules']);
    assert.equal(reply.tier, 'none');
    assert.equal(reply.hints?.length, 1);
  }
});

test('ask passes a refusal of the code tools on and refuses what is not a question', async (t) => {
  const { world } = await guideWorld(t);

  const unindexed = await askIn(world, { intent: 'how', symbols: ['boot'] });
  assert.equal(unindexed.ok, false);
  assert.equal(unindexed.data, null);
  assert.deepEqual(
    unindexed.diagnostics.map((entry) => entry.code),
    ['not_indexed'],
  );
  const invalid = await askIn(world, { intent: 'nothing' });
  assert.deepEqual(
    invalid.diagnostics.map((entry) => entry.code),
    ['bad_request'],
  );
});

/** Each file's bytes, for the files that hold facts and verdicts; the shared-memory index beside them is SQLite's own. */
function bytesOf(files: readonly string[]): ReadonlyArray<readonly [string, string]> {
  return files.filter((file) => fs.existsSync(file)).map((file) => [file, fs.readFileSync(file).toString('base64')] as const);
}

test('ask leaves the store and the ledger untouched', async (t) => {
  const { world, stateDir } = await indexed(t);
  const store = path.join(world.repo.dir, '.git', 'gsd-atlas', 'facts.db');
  const ledger = path.join(stateDir, 'guide', 'ledger.db');
  const files = [store, `${store}-wal`, ledger, `${ledger}-wal`];
  await send(world, 'tell', beforeEdit('event-1', world.repo.dir));
  answerOf(await askIn(world, { intent: 'how', symbols: ['boot'] }));
  const before = bytesOf(files);
  assert.equal(before.some(([file]) => file === store), true, 'the store is where the test looks for it');
  assert.equal(before.some(([file]) => file === ledger), true, 'the ledger is where the test looks for it');

  const session = sessionIn(world.repo.dir);
  for (const args of [
    { intent: 'how', symbols: ['boot'], session },
    { intent: 'impact', symbols: ['boot'], session },
    { intent: 'how', symbols: ['boot', 'helper'], session },
    { intent: 'how', symbols: ['Wid'], session },
    { intent: 'history', question: 'why', session },
  ]) {
    answerOf(await askIn(world, args));
  }
  assert.deepEqual(bytesOf(files), before);
});

test('ask over the socket needs no worktree of its own', async (t) => {
  const { world } = await indexed(t);
  const client = await socketClient(t, world);

  const reply = await client.handle({ protocol: PROTOCOL_VERSION, kind: 'ask', args: { intent: 'how', symbols: ['boot'] } });
  assert.match(JSON.stringify(answerOf(reply).result), /"name":"boot"/);
});

// ---------------------------------------------------------------------------------------------
// The diff check: after a command and at Stop, over a real repository and synthetic Node API data.

const BUILTIN_MODULES = path.join(import.meta.dirname, '..', '..', 'modules');
/** An invented module of an invented Node line: `frobnicate` is experimental, `polish` is stable. */
const WIDGETS = {
  type: 'module',
  source: 'doc/api/widgets.md',
  modules: [
    {
      type: 'module',
      name: 'widgets',
      textRaw: 'Widgets',
      methods: [
        { type: 'method', name: 'frobnicate', textRaw: '`widgets.frobnicate()`', stability: 1.1, meta: { added: ['v24.0.0'] } },
        { type: 'method', name: 'polish', textRaw: '`widgets.polish()`', stability: 2 },
      ],
    },
  ],
};
const PLAIN = "export const farewell = 'bye';\n";
/** Each call is a use of its own: a named import would be the one use, however often it is called. */
const used = (times: number): string => "import * as widgets from 'node:widgets';\n" + 'widgets.frobnicate();\n'.repeat(times);

const SOURCES: Readonly<Record<string, string>> = {
  'package.json': `${JSON.stringify({ name: 'demo', type: 'module', engines: { node: '>=24.0.0' } })}\n`,
  'src/a.ts': PLAIN,
  'src/b.ts': PLAIN,
  'src/c.ts': PLAIN,
  'notes.md': 'notes\n',
};

interface Told {
  readonly kind: string;
  readonly path?: string;
  readonly already_written?: boolean;
  readonly escalation?: { readonly because: string };
  readonly elsewhere?: readonly { readonly path: string }[];
  readonly degraded?: readonly string[];
}

async function diffWorld(t: TestContext, { confirm = true }: { readonly confirm?: boolean } = {}) {
  const dirs = makeTempDir();
  t.after(() => dirs.cleanup());
  const cacheRoot = path.join(dirs.path, 'cache');
  const userDir = path.join(dirs.path, 'user');
  const { world } = await guideWorld(t, {
    files: SOURCES,
    host: { cacheRoot, userDir, roots: { repoRoot: userDir, userDir, builtinDir: BUILTIN_MODULES, npmRoots: [] } },
  });
  const root = world.repo.dir;
  const catalog = await openCatalog({ file: catalogFile(cacheRoot) });
  const parsed = parseNodeApi(WIDGETS, { version: '24.99.0', sourceUrl: 'https://docs.example.invalid/api/widgets.json', readAt: '2026-12-23T00:00:00.000Z' });
  assert.ok(!('error' in parsed), JSON.stringify(parsed));
  catalog.replaceSdk(parsed.sdk, parsed.symbols);
  catalog.close();
  if (confirm) await confirmIn(root);

  const session = (agent?: string) => ({ ...sessionIn(root), ...(agent === undefined ? {} : { agent_id: agent }) });
  const tell = async (event: object): Promise<Told> => {
    const reply = await send(world, 'tell', event);
    assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
    return reply.data as Told;
  };
  return {
    root,
    tell,
    write: (file: string, text: string) => writeFiles(root, { [file]: text }),
    read: (file: string) => fs.readFileSync(path.join(root, file), 'utf8'),
    /** A command of the agent, run between its two events. */
    async command(id: string, run: () => void, agent?: string): Promise<Told> {
      const before = await tell({ id, kind: 'before_action', action: 'command', session: session(agent) });
      assert.equal(before.kind, 'proceed', 'nothing is blocked before a command');
      run();
      return tell({ id, kind: 'after_action', action: 'command', session: session(agent) });
    },
    stop: (id: string, agent?: string) => tell({ id, kind: 'stop', session: session(agent) }),
    edit: (id: string, file: string, content: string) =>
      tell({ id, kind: 'before_action', action: 'write', paths: [file], proposed_content: content, session: session() }),
    change: (id: string, changes: readonly object[]) =>
      tell({ id, kind: 'before_action', action: 'edit', changes, session: session() }),
  };
}

const elsewhereOf = (told: Told): string[] => (told.elsewhere ?? []).map((each) => each.path);

test('a shell write of a denied change escalates', async (t) => {
  const world = await diffWorld(t);
  assert.equal((await world.edit('e1', 'src/a.ts', used(1))).kind, 'redirect');
  assert.equal(world.read('src/a.ts'), PLAIN);
  const after = await world.command('c1', () => world.write('src/a.ts', used(1)));
  assert.deepEqual([after.kind, after.escalation?.because, after.already_written, after.path], ['escalate', 'another_way', true, 'src/a.ts']);
  assert.equal(world.read('src/a.ts'), used(1), 'Atlas changes no file');
});

test('a command that writes a break is told it is written, and a corrected file ends it', async (t) => {
  const world = await diffWorld(t);
  const after = await world.command('c1', () => world.write('src/b.ts', used(1)));
  assert.deepEqual([after.kind, after.already_written, after.path], ['redirect', true, 'src/b.ts']);
  world.write('src/b.ts', PLAIN);
  const stop = await world.stop('s1');
  assert.deepEqual([stop.kind, stop.elsewhere], ['proceed', undefined]);
});

test('an added use that is corrected again holds nothing, though an old one is left', async (t) => {
  const world = await diffWorld(t);
  world.write('src/a.ts', used(1));
  const after = await world.command('c1', () => world.write('src/a.ts', used(2)));
  assert.equal(after.kind, 'redirect');
  assert.equal((await world.stop('s1')).kind, 'redirect', 'the added use holds the session');
  world.write('src/a.ts', used(1));
  assert.equal((await world.stop('s2')).kind, 'proceed');
});

test('two equal stops are decided twice', async (t) => {
  const world = await diffWorld(t);
  await world.command('c1', () => world.write('src/a.ts', used(1)));
  assert.equal((await world.stop('s1')).kind, 'redirect');
  const again = await world.stop('s1');
  assert.deepEqual([again.kind, again.escalation?.because], ['escalate', 'still_open_at_stop']);
});

test('a subagent of the session shares its open breaks', async (t) => {
  const world = await diffWorld(t);
  await world.command('c1', () => world.write('src/a.ts', used(1)), 'helper');
  assert.equal((await world.stop('s1')).kind, 'redirect');
  assert.equal((await world.stop('s2', 'helper')).kind, 'escalate');
});

test('a break written after the last command does not hold the session', async (t) => {
  const world = await diffWorld(t);
  assert.equal((await world.command('c1', () => world.write('src/a.ts', `${PLAIN}// mine\n`))).kind, 'proceed');
  world.write('src/b.ts', used(1));
  const stop = await world.stop('s1');
  assert.deepEqual([stop.kind, elsewhereOf(stop)], ['proceed', ['src/b.ts']]);
});

for (const confirm of [true, false]) {
  test(`an edit that Atlas let pass is not foreign at Stop (${confirm ? 'confirmed' : 'unconfirmed'} profile)`, async (t) => {
    const world = await diffWorld(t, { confirm });
    const one = `${PLAIN}// one\n`;
    assert.equal((await world.edit('e1', 'src/a.ts', one)).kind, 'proceed');
    world.write('src/a.ts', one);
    assert.equal((await world.edit('e2', 'src/new.ts', PLAIN)).kind, 'proceed');
    world.write('src/new.ts', PLAIN);
    assert.equal((await world.edit('e3', 'notes.md', 'more notes\n')).kind, 'proceed');
    world.write('notes.md', 'more notes\n');
    await world.command('c1', () => undefined);
    const changes = [
      { path: 'src/b.ts', operation: 'edit', edits: [{ old_text: 'bye', new_text: 'ciao' }] },
      { path: 'src/a.ts', operation: 'move', to: 'src/moved.ts' },
      { path: 'src/c.ts', operation: 'delete' },
    ];
    assert.equal((await world.change('e4', changes)).kind, 'proceed');
    world.write('src/b.ts', PLAIN.replace('bye', 'ciao'));
    fs.renameSync(path.join(world.root, 'src/a.ts'), path.join(world.root, 'src/moved.ts'));
    fs.rmSync(path.join(world.root, 'src/c.ts'));
    const stop = await world.stop('s1');
    // Confirming wrote the profile, which this session did not.
    assert.deepEqual(
      elsewhereOf(stop).filter((file) => !file.startsWith('okf/')),
      [],
    );
    assert.equal(stop.kind, 'proceed');
    world.write('src/b.ts', `${PLAIN}// by a test run\n`);
    assert.deepEqual(elsewhereOf(await world.stop('s2')), ['src/b.ts']);
  });
}

test('a denied edit is not the session\'s own', async (t) => {
  const world = await diffWorld(t);
  assert.equal((await world.edit('e1', 'src/a.ts', used(1))).kind, 'redirect');
  world.write('src/a.ts', used(1));
  const stop = await world.stop('s1');
  assert.deepEqual([stop.kind, elsewhereOf(stop).includes('src/a.ts')], ['proceed', true]);
});
