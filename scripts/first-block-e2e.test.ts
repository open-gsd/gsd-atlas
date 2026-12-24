/**
 * The first block and its passing retry (GUIDE-05, RULE-01, SDK-01; plan 05-01): a Claude Code `Write` that adds an
 * experimental Node API is denied by the resident host's hook route with the rule, the approved way and a cited fact.
 * The other half (RULE-06; plan 05-45) is every case in which it must not be: what is unconfirmed, missing or unreadable
 * goes ahead, one event is judged once, and a judgement that fails or never ends holds nothing else up.
 *
 * The host is composed in this test process, so its Command Runner can be recorded and the runs of its Grammar Engine
 * counted, slowed, held or failed. The Node API data is synthetic: the module, its functions, the version and the address
 * are invented. Every test has its own HOME, XDG and user directories and its own free port, and stops its host in cleanup.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

import { PACKAGE_ROOT, readVersion, residentHostPaths } from '../src/bin/compose.ts';
import { serveResidentHost } from '../src/bin/gsd-atlas-host.ts';
import { allowAll, createRealRunner, createRecordingRunner } from '../src/command-runner/index.ts';
import type { RecordingRunner } from '../src/command-runner/index.ts';
import { catalogFile, defaultCacheRoot, openCatalog } from '../src/fact-store/index.ts';
import { createGrammarEngine } from '../src/grammar-engine/index.ts';
import type { GrammarEngine, GrammarRunResult } from '../src/grammar-engine/index.ts';
import { claudeHookOutputSchema, toTellEvent } from '../src/hook-adapters/index.ts';
import { PROTOCOL_VERSION, createSocketHostClient } from '../src/host-client/index.ts';
import type { Envelope, HostClient } from '../src/host-client/index.ts';
import { readToken } from '../src/host-transport/index.ts';
import type { HostPaths } from '../src/host-transport/index.ts';
import { defaultStateDir } from '../src/host/index.ts';
import { projectFs } from '../src/host/profile.ts';
import { resolveRepository } from '../src/host/route.ts';
import { composeRulebook, keptFacts } from '../src/host/rulebook.ts';
import { readProfileStatus } from '../src/rulebook/index.ts';
import { parseNodeApi } from '../src/sdk/index.ts';
import { createSourceTree } from '../src/source-tree/index.ts';
import { openDatabase } from '../src/sqlite/index.ts';
import { createTempGitRepo, makeTempDir } from '../src/test-kit/index.ts';

const FIXTURES = path.resolve(import.meta.dirname, '..', 'src', 'hook-adapters', '__fixtures__', 'claude-code');

const NODE_VERSION = '24.99.0';
/** Holds neither the version nor the key, so that each is looked for by itself. */
const SOURCE_URL = 'https://docs.example.invalid/api/widgets.json';
const DOCUMENT = {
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

/** One line's document of the same invented module, with the given functions. */
const lineDocument = (methods: readonly object[]) => ({
  type: 'module',
  source: 'doc/api/widgets.md',
  modules: [{ type: 'module', name: 'widgets', textRaw: 'Widgets', methods }],
});
const fn = (name: string, added: readonly string[], stability = 2, stabilityText?: string) => ({
  type: 'method',
  name,
  textRaw: `\`widgets.${name}()\``,
  stability,
  ...(stabilityText === undefined ? {} : { stabilityText }),
  meta: { added },
});

/** Three invented Node lines. `rotate` reaches lines 22 and 23 late, and `oil` was back-ported to all of line 22. */
const THREE_LINES = [
  { version: '22.99.0', rotate: ['v22.12.0'], oil: ['v22.0.0'] },
  { version: '23.99.0', rotate: ['v23.4.0', 'v22.12.0'], oil: ['v23.0.0', 'v22.0.0'] },
  { version: '24.99.0', rotate: ['v24.0.0', 'v23.4.0', 'v22.12.0'], oil: ['v23.0.0', 'v22.0.0'] },
].map(({ version, rotate, oil }) => ({
  version,
  document: lineDocument([
    fn('rotate', rotate),
    fn('oil', oil),
    fn('spinOld', ['v22.0.0'], 0, 'Deprecated: Use `widgets.spinNew()` instead.'),
    fn('spinNew', ['v22.0.0']),
    fn('rust', ['v22.0.0'], 0, 'Deprecated.'),
    // Line 23 names only an older line, so it had `wax` from its start. For `tar` it names no version at all.
    fn('wax', version.startsWith('24.') ? ['v24.0.0', 'v22.0.0'] : ['v22.0.0']),
    fn('tar', version.startsWith('23.') ? [] : ['v24.0.0']),
  ]),
}));
/** A project that promises every one of those lines. */
const WIDE = { engines: '>=22.0.0', lines: THREE_LINES };
const NS = "import * as widgets from 'node:widgets';\n";

/** An invented function of `util` that is deprecated, as every line has said since long ago, with `note` on it. */
const gone = (name: string, note: string) => ({
  type: 'method',
  name,
  textRaw: `\`util.${name}(object)\``,
  stability: 0,
  stabilityText: `Deprecated: ${note}`,
  meta: { added: ['v0.6.0'] },
});
/** The second note names two built-ins; the first of them is the replacement. */
const REPLACED = [
  gone('isCogList', 'Use `Array.isArray()` instead.'),
  gone('isJam', 'Use `Error.isError()` instead. Use `Array.isArray()` for lists.'),
];

/**
 * A function of a part of a module, below the property that exports the part. The name is real, since the gap was found
 * with it, and Atlas states the version numbers: line 22 has it from 22.16.0, line 23 not at all, line 24 from 24.0.0.
 */
const PARTS = [
  { version: '22.99.0', added: ['v22.16.0'] },
  { version: '23.99.0', added: undefined },
  { version: '24.99.0', added: ['v24.0.0'] },
].map(({ version, added }) => ({
  version,
  document: {
    type: 'module',
    source: 'doc/api/util.md',
    modules: [
      {
        type: 'module',
        name: 'util',
        textRaw: 'Util',
        methods: REPLACED,
        properties: [
          {
            type: 'property',
            name: 'types',
            textRaw: '`util.types`',
            methods: added === undefined ? [] : [{ textRaw: '`util.types.isFloat16Array()`', meta: { added } }],
          },
        ],
      },
    ],
  },
}));
/** The three ways code reaches that function: by the object, by the module and by the part's own module. */
const PART_WRITES = [
  "import { types } from 'node:util';\ntypes.isFloat16Array(1);\n",
  "import util from 'node:util';\nutil.types.isFloat16Array(1);\n",
  "import { isFloat16Array } from 'node:util/types';\nisFloat16Array(1);\n",
];

const PLAIN = "export const farewell = 'bye';\n";
const WITH_IMPORT = "import { frobnicate } from 'node:widgets';\nexport const farewell = frobnicate();\n";
const ANY_WAY = 'Use a stable API, or ask a person to allow this one by name.';
/** How long a slowed run takes: long enough for a second call to arrive, and well under the wait for a shared judgement. */
const SLOW_MS = 300;
/** `SHARED_JUDGEMENT_MS`: how long a call waits for another's judgement of the same event. */
const SHARED_MS = 1000;

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

/** The runs of the grammar engine the host judges with: how many there were, and how the next ones answer. */
interface Parses {
  count: number;
  run(real: () => Promise<GrammarRunResult>): Promise<GrammarRunResult>;
}

const counted =
  (parses: Parses) =>
  (built: GrammarEngine): GrammarEngine => ({
    async load(input) {
      const grammar = await built.load(input);
      return {
        name: grammar.name,
        abi: grammar.abi,
        run: (source) => {
          parses.count += 1;
          return parses.run(() => grammar.run(source));
        },
        dispose: () => grammar.dispose(),
      };
    },
    dispose: () => built.dispose(),
  });

interface World {
  readonly repo: string;
  readonly paths: HostPaths;
  readonly port: number;
  readonly recorder: RecordingRunner;
  readonly client: HostClient;
  readonly parses: Parses;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly envOverlay: Readonly<Record<string, string>>;
  readonly home: string;
  readonly userDir: string;
  readonly catalog: string;
  /** Close the host and serve again from the same directories, as after a restart. */
  restart(): Promise<void>;
}

interface WorldOptions {
  /** False: the profile is left unconfirmed. */
  readonly confirm?: boolean;
  /** False: the catalog holds no Node data. */
  readonly facts?: boolean;
  /** The project's `engines.node` range. */
  readonly engines?: string;
  /** The Node floor a person writes into the profile when confirming it. */
  readonly floor?: string;
  /** The Node documents in the catalog. */
  readonly lines?: readonly { readonly version: string; readonly document: object }[];
  /** More files of the repository's one commit. */
  readonly committed?: Readonly<Record<string, string>>;
  /** The files of a shared folder, which the user's settings then name. */
  readonly shared?: Readonly<Record<string, string>>;
}

const ask = (client: HostClient, kind: string, args: unknown): Promise<Envelope> => client.handle({ protocol: PROTOCOL_VERSION, kind, args });

/** A repository with a confirmed profile, the synthetic Node API data in the catalog, and a resident host serving them. */
async function world(t: TestContext, options: WorldOptions = {}): Promise<World> {
  const { confirm = true, facts = true, engines = '>=24.0.0', floor, lines = [{ version: NODE_VERSION, document: DOCUMENT }] } = options;
  const repo = await createTempGitRepo({
    runner: createRealRunner({ decide: allowAll }),
    world: {
      committed: {
        'package.json': `${JSON.stringify({ name: 'demo', type: 'module', engines: { node: engines } })}\n`,
        'src/greet.ts': "export const greeting = 'hi';\n",
        ...options.committed,
      },
    },
  });
  const user = makeTempDir();
  const home = repo.envOverlay['HOME'] as string;
  const port = await freePort();
  const sharedDir = path.join(user.path, 'team-rules');
  for (const [name, text] of Object.entries(options.shared ?? {})) {
    fs.mkdirSync(path.dirname(path.join(sharedDir, name)), { recursive: true });
    fs.writeFileSync(path.join(sharedDir, name), text);
  }
  const rules = options.shared === undefined ? {} : { rules: { sharedDir } };
  fs.writeFileSync(path.join(user.path, 'config.json'), JSON.stringify({ host: { hookPort: port }, ...rules }));
  const env = {
    ...process.env,
    ...repo.envOverlay,
    XDG_STATE_HOME: path.join(home, '.local', 'state'),
    GSD_ATLAS_USER_DIR: user.path,
    GSD_ATLAS_STATE_DIR: undefined,
    GSD_ATLAS_STORE_DIR: undefined,
  };

  const parses: Parses = { count: 0, run: (real) => real() };
  let recorder: RecordingRunner | undefined;
  const serve = async () => {
    const started = await serveResidentHost({
      env,
      home,
      cwd: repo.dir,
      stderr: { write: () => true },
      wrapRunner: (built) => (recorder = createRecordingRunner({ delegate: built })),
      wrapEngine: counted(parses),
      onStopped: () => {},
    });
    assert.ok(started.role === 'serving', `the host serves: ${started.role}`);
    return started;
  };
  let host = await serve();
  t.after(async () => {
    await host.stop();
    user.cleanup();
    repo.cleanup();
  });
  assert.ok(recorder !== undefined, 'the composed runner was handed to the test');
  const paths = residentHostPaths(env, home);
  const client = createSocketHostClient({
    paths,
    origin: 'cli',
    build: readVersion(),
    cwd: repo.dir,
    launch: () => Promise.reject(new Error('the host is already serving')),
  });

  if (confirm) {
    const chosen = floor === undefined ? { repo: repo.dir } : { repo: repo.dir, edits: { node_floor: floor } };
    const preview = await ask(client, 'profile_preview', chosen);
    assert.equal(preview.ok, true, JSON.stringify(preview.diagnostics));
    const { sha256 } = preview.data as { readonly sha256: string };
    const confirmed = await ask(client, 'profile_confirm', { ...chosen, sha256, human_id: 'reviewer' });
    assert.equal(confirmed.ok, true, JSON.stringify(confirmed.diagnostics));
  }

  const file = catalogFile(defaultCacheRoot(env, home));
  if (facts) {
    const catalog = await openCatalog({ file });
    for (const { version, document } of lines) {
      const parsed = parseNodeApi(document, { version, sourceUrl: SOURCE_URL, readAt: '2026-12-23T00:00:00.000Z' });
      assert.ok(!('error' in parsed), JSON.stringify(parsed));
      catalog.replaceSdk(parsed.sdk, parsed.symbols);
    }
    catalog.close();
  }

  // The session's first event resolves the repository, which asks git. Judging the hook calls after it starts nothing.
  const greet = async (): Promise<void> => {
    const event = toTellEvent('SessionStart', payload({ repo: repo.dir }, 'session-start-startup.json'));
    assert.ok(event !== undefined);
    assert.equal((await ask(client, 'tell', event)).ok, true);
    recorder?.reset();
  };
  const made: World = {
    repo: repo.dir,
    paths,
    port,
    /** That of the host serving now. */
    get recorder() {
      assert.ok(recorder !== undefined);
      return recorder;
    },
    client,
    parses,
    env,
    envOverlay: repo.envOverlay,
    home,
    userDir: user.path,
    catalog: file,
    async restart() {
      await host.stop();
      host = await serve();
      await greet();
    },
  };
  await greet();
  return made;
}

/** A fixture payload moved from its made-up directory into the test's repository. */
function payload(made: Pick<World, 'repo'>, fixture: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES, fixture), 'utf8').replaceAll('/work/demo', made.repo)) as Record<string, unknown>;
}

interface Output {
  readonly permissionDecision?: string;
  readonly permissionDecisionReason?: string;
  readonly additionalContext?: string;
}

let calls = 0;
/** Each tool call has its own id; with a repeated one the stored verdict answers. */
const nextId = (): string => `toolu_demo_write_${String((calls += 1))}`;

/** The Write fixture made the call of `tool` with `input`, as the tool call `id`. */
function toolBody(made: World, tool: string, input: Record<string, unknown>, id: string): Record<string, unknown> {
  const body = payload(made, 'pre-tool-use-write.json');
  body['tool_name'] = tool;
  body['tool_input'] = input;
  body['tool_use_id'] = id;
  return body;
}

/** The Write fixture, with `content` for `file`, as the tool call `id`. */
const writeBody = (made: World, content: string, id: string, file: string): Record<string, unknown> =>
  toolBody(made, 'Write', { file_path: path.join(made.repo, file), content }, id);

/** Post a payload to the hook route and give back the body of the answer. */
async function send(made: World, body: Record<string, unknown>): Promise<string> {
  const reply = await fetch(`http://127.0.0.1:${String(made.port)}/hooks/claude-code/pre-tool-use`, {
    method: 'POST',
    headers: { authorization: `Bearer ${readToken(made.paths.hookToken) ?? ''}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  assert.equal(reply.status, 200);
  return reply.text();
}

/** Post a Write to the hook route and give back the body of the answer. */
const post = (made: World, content: string, { id = nextId(), file = 'src/farewell.ts' } = {}): Promise<string> =>
  send(made, writeBody(made, content, id, file));

/** What an answer says. Every answer is checked never to allow. */
function outputOf(body: string): Output {
  if (body === '') return {};
  const { hookSpecificOutput } = claudeHookOutputSchema.parse(JSON.parse(body));
  const output = hookSpecificOutput as Output;
  assert.notEqual(output.permissionDecision, 'allow');
  return output;
}

async function write(made: World, content: string, file = 'src/farewell.ts'): Promise<Output> {
  return outputOf(await post(made, content, { file }));
}

/** What `judgeEvent` of the same composition says about a Write, asked by the test. */
async function judgedBy(made: World, content: string, file = 'src/farewell.ts') {
  const runner = createRealRunner({ decide: allowAll });
  const repo = await resolveRepository({ repo: made.repo }, made.repo, (repoDir) =>
    createSourceTree({ runner, repoDir, envOverlay: made.envOverlay }),
  );
  assert.ok(repo !== null);
  const engine = createGrammarEngine();
  const roots = { repoRoot: made.repo, userDir: made.userDir, builtinDir: path.join(PACKAGE_ROOT, 'modules'), npmRoots: [] };
  const rulebook = composeRulebook({ engine, roots, catalogFile: made.catalog });
  try {
    const event = toTellEvent('PreToolUse', writeBody(made, content, nextId(), file));
    assert.ok(event !== undefined);
    const judged = await rulebook.judgeEvent(repo, event, await readProfileStatus({ fs: projectFs(repo), root: '' }));
    assert.ok(judged !== undefined);
    return judged;
  } finally {
    await rulebook.close();
    await engine.dispose();
  }
}

/** Every Node family left unchecked for one reason, by rule id. */
const notChecked = (reason: string) =>
  ['atlas/api-availability', 'atlas/deprecated-api', 'atlas/experimental-api'].map((rule_id) => ({ rule_id, reason }));
/** No world here installs a compiler, so the part of the deprecated rule that reads its declarations is left unchecked. */
const NO_COMPILER = { rule_id: 'atlas/deprecated-api', reason: 'typescript_facts_missing' };

/** How many verdicts the session ledger holds for the tool call `id`. */
async function verdictsOf(made: World, id: string): Promise<number> {
  const event = toTellEvent('PreToolUse', writeBody(made, PLAIN, id, 'src/farewell.ts'));
  assert.ok(event !== undefined);
  const file = path.join(defaultStateDir(made.env, made.home), 'guide', 'ledger.db');
  const db = await openDatabase(file, { readOnly: true, timeoutMs: 5000 });
  try {
    return db.prepare('SELECT verdict FROM verdicts WHERE id = ?').all(event.id).length;
  } finally {
    db.close();
  }
}

test('a Write that adds an experimental API is denied', async (t) => {
  const made = await world(t);
  const output = await write(made, WITH_IMPORT);
  assert.equal(output.permissionDecision, 'deny');
  assert.ok(output.permissionDecisionReason?.includes('atlas/experimental-api'), output.permissionDecisionReason);
  assert.ok(output.permissionDecisionReason?.includes(ANY_WAY), output.permissionDecisionReason);
  // A JavaScript file is judged with its own grammar.
  assert.equal((await write(made, WITH_IMPORT, 'scripts/build.mjs')).permissionDecision, 'deny');
  assert.deepEqual(made.recorder.starts, []);
});

test('the deny cites the fact with its version and source', async (t) => {
  const made = await world(t);
  const reason = (await write(made, WITH_IMPORT)).permissionDecisionReason ?? '';
  for (const part of ['node:widgets#frobnicate', '1.1', NODE_VERSION, SOURCE_URL]) assert.ok(reason.includes(part), `${part} is in: ${reason}`);
  assert.deepEqual(made.recorder.starts, []);
});

test('the compliant retry passes', async (t) => {
  const made = await world(t);
  assert.equal((await write(made, WITH_IMPORT)).permissionDecision, 'deny');
  assert.equal((await write(made, PLAIN)).permissionDecision, undefined);
  // A stable API of the same module, and an import of types only, are no use of an experimental API.
  assert.equal((await write(made, "import { polish } from 'node:widgets';\npolish();\n")).permissionDecision, undefined);
  for (const typesOnly of ["import type { frobnicate } from 'node:widgets';\n", "import { type frobnicate } from 'node:widgets';\n"]) {
    assert.equal((await write(made, typesOnly)).permissionDecision, undefined, typesOnly);
  }
  assert.deepEqual(made.recorder.starts, []);
});

test('an import the file already holds does not block', async (t) => {
  const made = await world(t);
  fs.mkdirSync(path.join(made.repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(made.repo, 'src', 'farewell.ts'), WITH_IMPORT);
  assert.equal((await write(made, `${WITH_IMPORT}export const more = 1;\n`)).permissionDecision, undefined);
  // The same content for a file that does not hold it yet is still denied.
  assert.equal((await write(made, `${WITH_IMPORT}export const more = 1;\n`, 'src/other.ts')).permissionDecision, 'deny');
  assert.deepEqual(made.recorder.starts, []);
});

test('an unconfirmed profile advises only', async (t) => {
  const made = await world(t, { confirm: false });
  const output = await write(made, WITH_IMPORT);
  assert.equal(output.permissionDecision, undefined);
  assert.ok(output.additionalContext?.includes('advising only'), output.additionalContext);
  // What was found is advice.
  const judged = await judgedBy(made, WITH_IMPORT);
  assert.deepEqual([judged.breaks.length, judged.advice.length], [0, 1]);
  assert.deepEqual(made.recorder.starts, []);
});

test('missing facts never block', async (t) => {
  const made = await world(t, { facts: false });
  assert.equal((await write(made, WITH_IMPORT)).permissionDecision, undefined);
  const judged = await judgedBy(made, WITH_IMPORT);
  assert.deepEqual(judged.unchecked, notChecked('sdk_facts_missing'));
  assert.deepEqual([judged.breaks, judged.advice, judged.checked], [[], [], []]);
  assert.deepEqual(made.recorder.starts, []);
});

test('a broken catalog never blocks', async (t) => {
  const made = await world(t);
  const whole = fs.readFileSync(made.catalog);
  for (const leftover of ['-wal', '-shm']) fs.rmSync(`${made.catalog}${leftover}`, { force: true });
  fs.writeFileSync(made.catalog, 'this is not a database\n'.repeat(200));
  assert.equal((await write(made, WITH_IMPORT)).permissionDecision, undefined);
  // The host goes on answering.
  assert.equal((await write(made, WITH_IMPORT)).permissionDecision, undefined);
  const judged = await judgedBy(made, WITH_IMPORT);
  assert.deepEqual(judged.unchecked, notChecked('catalog_unavailable'));
  assert.deepEqual([judged.breaks, judged.advice, judged.checked], [[], [], []]);
  // The failed open was not remembered: the next call opens the file that is there now.
  fs.writeFileSync(made.catalog, whole);
  assert.equal((await write(made, WITH_IMPORT)).permissionDecision, 'deny');
  assert.deepEqual(made.recorder.starts, []);
});

test('content that does not parse never blocks', async (t) => {
  const made = await world(t);
  const unclosed = "import { frobnicate from 'node:widgets';\nexport const farewell = frobnicate(;\n";
  assert.equal((await write(made, unclosed)).permissionDecision, undefined);
  const judged = await judgedBy(made, unclosed);
  const [availability, deprecated, experimental] = notChecked('parse_failed');
  assert.deepEqual(judged.unchecked, [availability, deprecated, NO_COMPILER, experimental]);
  assert.deepEqual([judged.breaks, judged.advice, judged.checked], [[], [], []]);
  assert.deepEqual(made.recorder.starts, []);
});

test('a replayed event is judged once', async (t) => {
  const made = await world(t);
  const id = nextId();
  const first = await post(made, WITH_IMPORT, { id });
  assert.equal(outputOf(first).permissionDecision, 'deny');
  assert.equal(made.parses.count, 1);
  assert.equal(await post(made, WITH_IMPORT, { id }), first);
  assert.equal(made.parses.count, 1);
  assert.deepEqual(made.recorder.starts, []);
});

test('one event sent twice at the same time is judged once', async (t) => {
  const made = await world(t);
  made.parses.run = async (real) => {
    await delay(SLOW_MS);
    return real();
  };
  await post(made, WITH_IMPORT);
  const alone = made.parses.count;
  const id = nextId();
  const [first, second] = await Promise.all([post(made, WITH_IMPORT, { id }), post(made, WITH_IMPORT, { id })]);
  assert.equal(second, first);
  assert.equal(outputOf(first).permissionDecision, 'deny');
  assert.equal(made.parses.count - alone, alone);
  assert.equal(await verdictsOf(made, id), 1);
  assert.deepEqual(made.recorder.starts, []);
});

test('a failed judgement is not kept', async (t) => {
  const made = await world(t);
  made.parses.run = async () => {
    await delay(SLOW_MS);
    throw new Error('an invented failure of the engine');
  };
  const id = nextId();
  const both = await Promise.all([post(made, WITH_IMPORT, { id }), post(made, WITH_IMPORT, { id })]);
  for (const body of both) assert.equal(outputOf(body).permissionDecision, undefined);
  assert.equal(await verdictsOf(made, id), 0);
  const failed = made.parses.count;
  made.parses.run = (real) => real();
  assert.equal(outputOf(await post(made, WITH_IMPORT, { id })).permissionDecision, 'deny');
  assert.equal(made.parses.count, failed + 1);
  assert.equal(await verdictsOf(made, id), 1);
  assert.deepEqual(made.recorder.starts, []);
});

test('a judgement that never ends holds up no other call', async (t) => {
  const made = await world(t);
  let release!: (result: GrammarRunResult) => void;
  const held = new Promise<GrammarRunResult>((resolve) => {
    release = resolve;
  });
  made.parses.run = (real) => (made.parses.count === 1 ? held : real());
  const id = nextId();
  const first = post(made, WITH_IMPORT, { id });
  let second: string;
  try {
    while (made.parses.count === 0) await delay(10);
    const began = performance.now();
    second = await post(made, WITH_IMPORT, { id });
    const waited = performance.now() - began;
    // It waited for the running judgement before it judged for itself.
    assert.ok(waited >= SHARED_MS / 2, `waited ${String(waited)} ms`);
    assert.equal(outputOf(second).permissionDecision, 'deny');
    assert.equal(made.parses.count, 2);
    assert.equal(await verdictsOf(made, id), 1);
    assert.equal(await post(made, WITH_IMPORT, { id }), second);
  } finally {
    // The held run ends at last, and finds nothing.
    release({ hadBom: false, captures: [], errorBytes: 0, totalBytes: 0, missingNodes: 0 });
  }
  // The first verdict stored for the event is the one that counts, for the call that judged it too.
  assert.equal(await first, second);
  assert.equal(await verdictsOf(made, id), 1);
  assert.deepEqual(made.recorder.starts, []);
});

test('two calls at the same time each get their own verdict', async (t) => {
  const made = await world(t);
  made.parses.run = async (real) => {
    await delay(SLOW_MS);
    return real();
  };
  const [denied, passed] = [nextId(), nextId()];
  const [breaking, clean] = await Promise.all([
    post(made, WITH_IMPORT, { id: denied }),
    post(made, PLAIN, { id: passed, file: 'src/other.ts' }),
  ]);
  assert.equal(outputOf(breaking).permissionDecision, 'deny');
  assert.equal(outputOf(clean).permissionDecision, undefined);
  assert.equal(await verdictsOf(made, denied), 1);
  assert.equal(await verdictsOf(made, passed), 1);
  assert.deepEqual(made.recorder.starts, []);
});

const KEY = 'node:widgets#frobnicate';
/** An experimental import and an unrelated line, as a file may hold them. */
const HELD = `${WITH_IMPORT}export const more = 1;\n`;

function put(made: World, file: string, content: string): string {
  const full = path.join(made.repo, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
  return full;
}

/** What an answer to the call of `tool` with `input` says. */
const call = async (made: World, tool: string, input: Record<string, unknown>): Promise<Output> =>
  outputOf(await send(made, toolBody(made, tool, input, nextId())));

const editOf = (made: World, file: string, old_string: string, new_string: string): Promise<Output> =>
  call(made, 'Edit', { file_path: path.join(made.repo, file), old_string, new_string });

const times = (text: string, part: string): number => text.split(part).length - 1;

test('an Edit is judged on the whole file', async (t) => {
  const made = await world(t);
  put(made, 'src/plain.ts', PLAIN);
  put(made, 'src/held.ts', HELD);

  const added = await editOf(made, 'src/plain.ts', PLAIN, WITH_IMPORT);
  assert.equal(added.permissionDecision, 'deny');
  const reason = added.permissionDecisionReason ?? '';
  assert.ok(reason.includes(`Where: src/plain.ts (${KEY})`), reason);
  // The compliant retry passes, and so does another line of a file that holds the import already (D-02).
  assert.equal((await editOf(made, 'src/plain.ts', "'bye'", "'goodbye'")).permissionDecision, undefined);
  assert.equal((await editOf(made, 'src/held.ts', 'more = 1', 'more = 2')).permissionDecision, undefined);
  // A second use of what the file already holds is one more.
  const second = await editOf(made, 'src/held.ts', 'export const more = 1;', "import { frobnicate as again } from 'node:widgets';\nexport const more = again();");
  assert.equal(second.permissionDecision, 'deny');
  assert.deepEqual(made.recorder.starts, []);
});

test('a move that also adds a use is denied', async (t) => {
  const made = await world(t);
  put(made, 'src/held.ts', HELD);

  const moving = async (added: string) => {
    const runner = createRealRunner({ decide: allowAll });
    const repo = await resolveRepository({ repo: made.repo }, made.repo, (repoDir) =>
      createSourceTree({ runner, repoDir, envOverlay: made.envOverlay }),
    );
    assert.ok(repo !== null);
    const engine = createGrammarEngine();
    const roots = { repoRoot: made.repo, userDir: made.userDir, builtinDir: path.join(PACKAGE_ROOT, 'modules'), npmRoots: [] };
    const rulebook = composeRulebook({ engine, roots, catalogFile: made.catalog });
    try {
      const event = toTellEvent('PreToolUse', writeBody(made, PLAIN, nextId(), 'src/held.ts'));
      assert.ok(event !== undefined);
      const changes = [
        { path: path.join(made.repo, 'src/held.ts'), operation: 'move' as const, to: path.join(made.repo, 'src/moved.ts') },
        { path: path.join(made.repo, 'src/moved.ts'), operation: 'edit' as const, edits: [{ old_text: 'export const more = 1;', new_text: added }] },
      ];
      const judged = await rulebook.judgeEvent(repo, { ...event, changes }, await readProfileStatus({ fs: projectFs(repo), root: '' }));
      assert.ok(judged !== undefined);
      return judged.breaks.map((each) => each.target);
    } finally {
      await rulebook.close();
      await engine.dispose();
    }
  };
  assert.deepEqual(await moving('export const more = 2;'), []);
  assert.deepEqual(await moving("import { frobnicate as again } from 'node:widgets';\nexport const more = again();"), ['src/moved.ts']);
});

test('an Edit that does not fit the file is not judged', async (t) => {
  const made = await world(t);
  put(made, 'src/held.ts', HELD);

  assert.equal((await editOf(made, 'src/held.ts', 'no such text', WITH_IMPORT)).permissionDecision, undefined);
  assert.equal((await editOf(made, 'src/absent.ts', PLAIN, WITH_IMPORT)).permissionDecision, undefined);
  assert.equal(made.parses.count, 0);
  assert.deepEqual(made.recorder.starts, []);
});

test('a MultiEdit is denied once for all of its edits', async (t) => {
  const made = await world(t);
  const file_path = put(made, 'src/plain.ts', `${PLAIN}export const more = 1;\n`);
  const breaking = { old_string: PLAIN, new_string: WITH_IMPORT };
  const harmless = { old_string: 'more = 1', new_string: 'more = 2' };

  const output = await call(made, 'MultiEdit', { file_path, edits: [breaking, harmless] });
  assert.equal(output.permissionDecision, 'deny');
  assert.equal(times(output.permissionDecisionReason ?? '', 'Approved way:'), 1, output.permissionDecisionReason);
  assert.equal((await call(made, 'MultiEdit', { file_path, edits: [harmless] })).permissionDecision, undefined);
  // An Edit that creates a file is judged, and so are the edits that follow in the same call.
  const created = path.join(made.repo, 'src', 'created.ts');
  assert.equal((await call(made, 'Edit', { file_path: created, old_string: '', new_string: WITH_IMPORT })).permissionDecision, 'deny');
  const two = [{ old_string: '', new_string: PLAIN }, breaking];
  assert.equal((await call(made, 'MultiEdit', { file_path: path.join(made.repo, 'src', 'two.ts'), edits: two })).permissionDecision, 'deny');
  assert.deepEqual(made.recorder.starts, []);
});

test("Xcode's write tools are judged like file edits", async (t) => {
  const made = await world(t);
  const filePath = put(made, 'src/plain.ts', PLAIN);
  put(made, 'src/held.ts', HELD);

  assert.equal((await call(made, 'mcp__xcode__XcodeWrite', { filePath, content: WITH_IMPORT })).permissionDecision, 'deny');
  assert.equal((await call(made, 'mcp__xcode__XcodeWrite', { filePath, content: PLAIN })).permissionDecision, undefined);
  const update = { filePath, oldString: PLAIN, newString: WITH_IMPORT };
  assert.equal((await call(made, 'mcp__plugin_demo_xcode__XcodeUpdate', update)).permissionDecision, 'deny');
  assert.equal((await call(made, 'mcp__xcode__XcodeUpdate', { ...update, newString: "export const farewell = 'so long';\n" })).permissionDecision, undefined);
  // A move takes the uses a file holds with it and adds none; a removal adds none either.
  assert.equal((await call(made, 'mcp__xcode__XcodeMV', { sourcePath: 'src/held.ts', destinationPath: 'src/moved.ts' })).permissionDecision, undefined);
  assert.equal((await call(made, 'mcp__xcode__XcodeRM', { path: 'src/held.ts' })).permissionDecision, undefined);
  assert.deepEqual(made.recorder.starts, []);
});

test('a read is never blocked', async (t) => {
  const made = await world(t);
  const file_path = put(made, 'src/held.ts', HELD);

  for (const [tool, input] of [['Read', { file_path }], ['mcp__xcode__XcodeRead', { filePath: file_path }]] as const) {
    assert.equal(await send(made, toolBody(made, tool, input, nextId())), '', tool);
  }
  assert.equal(made.parses.count, 0);
  assert.deepEqual(made.recorder.starts, []);
});

test('a path outside the worktree is neither read nor judged', async (t) => {
  const made = await world(t);
  const outside = makeTempDir();
  t.after(() => outside.cleanup());
  const file = path.join(outside.path, 'outside.ts');
  fs.writeFileSync(file, PLAIN);

  assert.equal((await call(made, 'Write', { file_path: file, content: WITH_IMPORT })).permissionDecision, undefined);
  assert.equal((await call(made, 'Edit', { file_path: file, old_string: PLAIN, new_string: WITH_IMPORT })).permissionDecision, undefined);
  assert.equal((await call(made, 'mcp__xcode__XcodeMV', { sourcePath: file, destinationPath: 'src/in.ts' })).permissionDecision, undefined);
  assert.equal(made.parses.count, 0);
  assert.deepEqual(made.recorder.starts, []);
});

test('a file too large to read is not judged and says so', async (t) => {
  const made = await world(t);
  const file_path = put(made, 'src/large.ts', `${PLAIN}${'// filler\n'.repeat(250_000)}`);

  const output = await call(made, 'Write', { file_path, content: WITH_IMPORT });
  assert.equal(output.permissionDecision, undefined);
  assert.ok(output.additionalContext?.includes('Not checked: atlas/experimental-api (file_too_large).'), output.additionalContext);
  const judged = await judgedBy(made, WITH_IMPORT, 'src/large.ts');
  assert.deepEqual(judged.unchecked, notChecked('file_too_large'));
  assert.deepEqual([judged.breaks, judged.advice, judged.checked], [[], [], []]);
  assert.deepEqual(made.recorder.starts, []);
});

test('the third attempt escalates after a restart', async (t) => {
  const made = await world(t);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const reason = (await write(made, WITH_IMPORT)).permissionDecisionReason ?? '';
    assert.ok(reason.startsWith('Atlas blocked this change.\n'), reason);
  }
  assert.deepEqual(made.recorder.starts, []);
  await made.restart();

  const third = await write(made, WITH_IMPORT);
  assert.equal(third.permissionDecision, 'deny');
  const reason = third.permissionDecisionReason ?? '';
  assert.ok(reason.startsWith('Stop this change.'), reason);
  assert.ok(reason.endsWith(`\ngsd-atlas rules allow atlas/experimental-api '${KEY}'`), reason);
  assert.deepEqual(made.recorder.starts, []);
});

test('an API above the floor names the versions that lack it', async (t) => {
  const made = await world(t, WIDE);
  const output = await write(made, `${NS}widgets.rotate();\n`);
  assert.equal(output.permissionDecision, 'deny');
  const reason = output.permissionDecisionReason ?? '';
  for (const part of ['atlas/api-availability', 'node:widgets#rotate', '>=22.0.0 <22.12.0, >=23.0.0 <23.4.0']) {
    assert.ok(reason.includes(part), `${part} is in: ${reason}`);
  }
  assert.deepEqual(made.recorder.starts, []);
});

test("a function of a module's part is denied through both of its names", async (t) => {
  const made = await world(t, { engines: '>=22.0.0', lines: PARTS });
  // One file each: a third denial of one rule in one file escalates.
  for (const [index, code] of PART_WRITES.entries()) {
    const output = await write(made, code, `src/part-${String(index)}.ts`);
    assert.equal(output.permissionDecision, 'deny', code);
    const reason = output.permissionDecisionReason ?? '';
    for (const part of ['atlas/api-availability', 'node:util/types#isFloat16Array', '>=22.0.0 <22.16.0, 23.x']) {
      assert.ok(reason.includes(part), `${part} is in: ${reason}`);
    }
  }
  const guarded = "import util from 'node:util';\nif (typeof util.types.isFloat16Array === 'function') util.types.isFloat16Array(1);\n";
  assert.equal((await write(made, guarded, 'src/guarded.ts')).permissionDecision, undefined);
  assert.deepEqual(made.recorder.starts, []);
});

test("a function of a module's part passes on a range that has it everywhere", async (t) => {
  const made = await world(t, { engines: '>=24.0.0', lines: PARTS });
  for (const [index, code] of PART_WRITES.entries()) {
    const output = await write(made, code, `src/part-${String(index)}.ts`);
    assert.equal(output.permissionDecision, undefined, code);
    assert.ok(!JSON.stringify(output).includes('isFloat16Array'), JSON.stringify(output));
  }
  assert.deepEqual(made.recorder.starts, []);
});

test('a guarded use passes', async (t) => {
  const made = await world(t, WIDE);
  const guarded = [
    "if (typeof widgets.rotate === 'function') widgets.rotate();\n",
    "import semver from 'semver';\nif (semver.gte(process.versions.node, '24.0.0')) widgets.rotate();\n",
  ];
  for (const code of guarded) assert.equal((await write(made, `${NS}${code}`)).permissionDecision, undefined, code);
  assert.deepEqual(made.recorder.starts, []);
});

test('a floor a person raised narrows the range that must have an API', async (t) => {
  const made = await world(t, { ...WIDE, floor: '24.0.0' });
  assert.equal((await write(made, `${NS}widgets.rotate();\n`)).permissionDecision, undefined);
});

test('a back-ported API that every line of the range has passes', async (t) => {
  const made = await world(t, WIDE);
  const code = `${NS}widgets.oil();\n`;
  assert.equal((await write(made, code)).permissionDecision, undefined);
  const judged = await judgedBy(made, code);
  assert.deepEqual([judged.breaks, judged.advice, judged.unchecked], [[], [], [NO_COMPILER]]);
  assert.deepEqual(judged.checked, ['atlas/api-availability', 'atlas/deprecated-api', 'atlas/experimental-api']);
});

test('a deprecated API with a replacement is denied, and the retry with the replacement passes', async (t) => {
  const made = await world(t, WIDE);
  const denied = await write(made, `${NS}widgets.spinOld();\n`);
  assert.equal(denied.permissionDecision, 'deny');
  assert.ok(denied.permissionDecisionReason?.includes('Use node:widgets#spinNew instead.'), denied.permissionDecisionReason);
  assert.equal((await write(made, `${NS}widgets.spinNew();\n`)).permissionDecision, undefined);
  assert.deepEqual(made.recorder.starts, []);
});

test('a deprecated API without a replacement is context only', async (t) => {
  const made = await world(t, WIDE);
  const output = await write(made, `${NS}widgets.rust();\n`);
  assert.equal(output.permissionDecision, undefined);
  assert.ok(output.additionalContext?.includes('node:widgets#rust'), output.additionalContext);
  assert.deepEqual(made.recorder.starts, []);
});

test('facts are read from the catalog once per range, and again after it changed', async (t) => {
  const made = await world(t, WIDE);
  const catalog = await openCatalog({ file: made.catalog });
  t.after(() => catalog.close());
  let reads = 0;
  const read: Pick<typeof catalog, 'sdks' | 'modules' | 'symbolAcross'> = {
    sdks: (platform) => catalog.sdks(platform),
    modules: (platform) => catalog.modules(platform),
    symbolAcross: (platform, key) => {
      reads += 1;
      return catalog.symbolAcross(platform, key);
    },
  };
  const facts = keptFacts();
  const asked = (engines: string): number => {
    const before = reads;
    assert.ok(facts(read, engines).api(KEY.replace('frobnicate', 'rotate')) !== null);
    return reads - before;
  };
  assert.ok(asked('>=22.0.0') > 0);
  assert.equal(asked('>=22.0.0'), 0);
  assert.ok(asked('>=24.0.0') > 0);
  assert.equal(asked('>=22.0.0'), 0);
  // The catalog is written again with another line: what was kept is read again.
  const newer = parseNodeApi(THREE_LINES[2]?.document ?? {}, { version: '25.0.0', sourceUrl: SOURCE_URL, readAt: '2026-12-23T00:00:00.000Z' });
  assert.ok(!('error' in newer), JSON.stringify(newer));
  catalog.replaceSdk(newer.sdk, newer.symbols);
  assert.ok(asked('>=22.0.0') > 0);
});

test('a line that names an older version, or none, is not reported as lacking the API', async (t) => {
  const made = await world(t, WIDE);
  const judged = await judgedBy(made, `${NS}widgets.wax();\nwidgets.tar();\n`);
  assert.deepEqual([judged.breaks, judged.advice, judged.unchecked], [[], [], [NO_COMPILER]]);
});

/** A hand-written rule file that a person approved (D-25). Every module and name in these is invented. */
const approvedByHand = (keys: string, body = ''): string =>
  `---\n${keys}generated: { by: "human:reviewer", at: "2026-01-01T00:00:00Z" }\nverified:\n  - { by: "human:reviewer", at: "2026-01-01T00:00:00Z" }\n---\n${body}`;
const bans = (title: string, specifier: string, way: string): string =>
  approvedByHand(`type: Governed Rule\ntitle: ${title}\nx-atlas-check: { kind: banned_import, specifier: ${specifier} }\nx-atlas-approved-way: { text: ${way} }\n`);
const excepts = (rule: string, api: string): string => approvedByHand(`type: Rule Exception\nx-atlas-exception: { rule: ${rule}, api: "${api}" }\n`, 'Kept until the rewrite.\n');

const LOGGER_FILE = 'okf/atlas/rules/logger.md';
const LOGGER = bans('Use the team logger', 'invented-logger', 'Use the team module.');
const CLOCK = bans('Use the team clock', 'invented-clock', 'Ask the team clock for the time.');
const WITH_LOGGER = "import { log } from 'invented-logger';\nlog();\n";
const WITH_CLOCK = "import { now } from 'invented-clock';\nnow();\n";

test('an approved repository rule denies a write with its own approved way, and an unapproved edit of it changes nothing', async (t) => {
  const made = await world(t, { committed: { [LOGGER_FILE]: LOGGER } });
  const denied = await write(made, WITH_LOGGER);
  assert.equal(denied.permissionDecision, 'deny');
  for (const part of ['repo/logger', 'Use the team module.']) assert.ok(denied.permissionDecisionReason?.includes(part), denied.permissionDecisionReason);

  put(made, LOGGER_FILE, bans('Use any logger', 'invented-other', 'Do as you like.'));
  const still = await write(made, WITH_LOGGER, 'src/other.ts');
  assert.equal(still.permissionDecision, 'deny');
  assert.ok(still.permissionDecisionReason?.includes('Use the team module.'), still.permissionDecisionReason);
  fs.rmSync(path.join(made.repo, LOGGER_FILE));
  assert.equal((await write(made, WITH_LOGGER, 'src/third.ts')).permissionDecision, 'deny');
  assert.deepEqual(made.recorder.starts, []);
});

test('a shared rule denies the same way and names its bundle', async (t) => {
  const made = await world(t, { shared: { 'clock.md': CLOCK } });
  const denied = await write(made, WITH_CLOCK);
  assert.equal(denied.permissionDecision, 'deny');
  const reason = denied.permissionDecisionReason ?? '';
  for (const part of ['shared/clock', 'Ask the team clock for the time.', 'shared bundle team-rules']) assert.ok(reason.includes(part), reason);
  assert.ok(!reason.includes('gsd-atlas rules allow'), reason);
  assert.deepEqual(made.recorder.starts, []);
});

test('a shared rule cannot be opened by the repository', async (t) => {
  const made = await world(t, {
    shared: { 'clock.md': CLOCK },
    committed: { 'okf/atlas/exceptions/clock.md': excepts('shared/clock', 'invented-clock') },
  });
  assert.equal((await write(made, WITH_CLOCK)).permissionDecision, 'deny');
  assert.deepEqual(made.recorder.starts, []);
});

test('an approved exception lets the use pass', async (t) => {
  const made = await world(t, { committed: { [LOGGER_FILE]: LOGGER } });
  assert.equal((await write(made, WITH_IMPORT)).permissionDecision, 'deny');
  assert.equal((await write(made, WITH_LOGGER)).permissionDecision, 'deny');
  // Seen at the next call, without a restart.
  put(made, 'okf/atlas/exceptions/frobnicate.md', excepts('atlas/experimental-api', KEY));
  put(made, 'okf/atlas/exceptions/logger.md', excepts('repo/logger', 'invented-logger'));
  assert.equal((await write(made, WITH_IMPORT, 'src/other.ts')).permissionDecision, undefined);
  assert.equal((await write(made, WITH_LOGGER, 'src/other.ts')).permissionDecision, undefined);
  assert.deepEqual(made.recorder.starts, []);
});

test('a file too large to read lists the hand-written rules as not checked too', async (t) => {
  const made = await world(t, { committed: { [LOGGER_FILE]: LOGGER } });
  const file_path = put(made, 'src/large.ts', `${PLAIN}${'// filler\n'.repeat(250_000)}`);
  const output = await call(made, 'Write', { file_path, content: WITH_LOGGER });
  assert.equal(output.permissionDecision, undefined);
  assert.ok(output.additionalContext?.includes('repo/logger (file_too_large)'), output.additionalContext);
});

interface Listed {
  readonly rules: ReadonlyArray<{ readonly id: string; readonly enforced: boolean; readonly status: string; readonly approval: { readonly state: string; readonly by?: string } }>;
  readonly exceptions: ReadonlyArray<{ readonly id: string; readonly rule: string }>;
  readonly bundle: { readonly repository: { readonly unreadable: ReadonlyArray<{ readonly path: string }> }; readonly shared: { readonly rules: number } | null };
  readonly failures: ReadonlyArray<{ readonly source: string }>;
}

test('rules_list names every rule for every origin, and writes nothing', async (t) => {
  const made = await world(t, {
    shared: { 'clock.md': CLOCK },
    committed: {
      [LOGGER_FILE]: LOGGER,
      'okf/atlas/rules/broken.md': '---\ntype: Governed Rule\n---\n',
      'okf/atlas/exceptions/logger.md': excepts('repo/logger', 'invented-logger'),
    },
  });
  put(made, 'okf/atlas/rules/zone.md', bans('Use the team zone', 'invented-zone', 'Use the team module.'));
  const agent = createSocketHostClient({ paths: made.paths, origin: 'mcp', build: readVersion(), cwd: made.repo, launch: () => Promise.reject(new Error('the host is already serving')) });
  for (const client of [made.client, agent]) {
    const reply = await ask(client, 'rules_list', { repo: made.repo });
    assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
    assert.equal(reply.schema, 'gsd-atlas.rules/1');
    const data = reply.data as Listed;
    assert.deepEqual(
      data.rules.map(({ id }) => id).filter((id) => !id.startsWith('atlas/')),
      ['repo/logger', 'repo/zone', 'shared/clock'],
    );
    assert.ok(data.rules.some(({ id }) => id === 'atlas/experimental-api'));
    const logger = data.rules.find(({ id }) => id === 'repo/logger');
    assert.deepEqual([logger?.status, logger?.enforced, logger?.approval.state, logger?.approval.by], ['stable', true, 'approved', 'human:reviewer']);
    assert.deepEqual(data.exceptions.map(({ id, rule }) => [id, rule]), [['repo/logger', 'repo/logger']]);
    assert.deepEqual(data.bundle.repository.unreadable.map(({ path: file }) => file), ['okf/atlas/rules/broken.md']);
    assert.equal(data.bundle.shared?.rules, 1);
    assert.deepEqual(data.failures, []);
  }
  // The rule added since the session began was listed and was not copied to the catalog.
  const catalog = await openCatalog({ file: made.catalog });
  try {
    const rows = catalog.rules(['shared']).map(({ id }) => id);
    assert.deepEqual(rows, ['clock']);
    const repo = await resolveRepository({ repo: made.repo }, made.repo, (repoDir) =>
      createSourceTree({ runner: createRealRunner({ decide: allowAll }), repoDir, envOverlay: made.envOverlay }),
    );
    assert.ok(repo !== null);
    assert.deepEqual(catalog.rules([`repo:${repo.identity.storeId}`]).map(({ id }) => id), ['logger']);
  } finally {
    catalog.close();
  }
  assert.equal((await ask(made.client, 'rules_nothing', {})).ok, false);
});

test('with 200 rule files the set is loaded when the profile is read, and judging starts nothing', async (t) => {
  const committed: Record<string, string> = {};
  for (let at = 0; at < 200; at += 1) committed[`okf/atlas/rules/banned-${String(at)}.md`] = bans(`Rule ${String(at)}`, `invented-${String(at)}`, 'Use the team module.');
  const made = await world(t, { committed });
  const denied = await write(made, "import { log } from 'invented-199';\nlog();\n");
  assert.equal(denied.permissionDecision, 'deny');
  assert.ok(denied.permissionDecisionReason?.includes('repo/banned-199'), denied.permissionDecisionReason);
  assert.deepEqual(made.recorder.starts, []);
});

test('no edit starts the linter', async (t) => {
  const check = 'x-atlas-check: { kind: required_lint_rule, linter_rule: no-eval }\nx-atlas-approved-way: { text: Call the parser. }\n';
  const made = await world(t, {
    committed: {
      'okf/atlas/rules/no-eval.md': approvedByHand(`type: Governed Rule\ntitle: No eval\n${check}`),
      'eslint.config.js': "export default [{ rules: { 'no-eval': 'error' } }];\n",
    },
  });
  const content = 'export const run = (text) => eval(text);\n';
  const output = await write(made, content, 'src/run.js');
  assert.equal(output.permissionDecision, undefined);
  // T-05-63: the rule was seen and left to the full lane, and the host started nothing for it.
  assert.ok(output.additionalContext?.includes('Not judged by the edit hook: repo/no-eval.'), output.additionalContext);
  assert.deepEqual(made.recorder.starts, []);
});

test('a deprecated function is denied in favour of the JavaScript built-in its note names', async (t) => {
  const LIST = "import util from 'node:util';\nutil.isCogList([]);\n";
  const JAM = "import util from 'node:util';\nutil.isJam(1);\n";
  // `Error.isError` is there from Node 24.0.0 on.
  const low = await world(t, { engines: '>=22.0.0', lines: PARTS, committed: { 'src/older.ts': LIST } });

  const denied = await write(low, LIST);
  assert.equal(denied.permissionDecision, 'deny', JSON.stringify(denied));
  assert.match(denied.permissionDecisionReason ?? '', /atlas\/deprecated-api/);
  assert.match(denied.permissionDecisionReason ?? '', /Use global#Array\.isArray instead\./);

  // A use that was there before the change does not hold it up (D-02).
  const kept = await write(low, `${LIST}export const more = 1;\n`, 'src/older.ts');
  assert.equal(kept.permissionDecision, undefined, JSON.stringify(kept));

  const advised = await write(low, JAM);
  assert.equal(advised.permissionDecision, undefined, JSON.stringify(advised));
  assert.match(advised.additionalContext ?? '', /atlas\/deprecated-api/);
  assert.doesNotMatch(advised.additionalContext ?? '', /Error\.isError|Array\.isArray/);

  const high = await world(t, { engines: '>=24.0.0', lines: PARTS });
  const named = await write(high, JAM);
  assert.equal(named.permissionDecision, 'deny', JSON.stringify(named));
  assert.match(named.permissionDecisionReason ?? '', /Use global#Error\.isError instead\./);
});
