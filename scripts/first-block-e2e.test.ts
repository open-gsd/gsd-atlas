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
import { composeRulebook } from '../src/host/rulebook.ts';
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
        { type: 'method', name: 'frobnicate', textRaw: '`widgets.frobnicate()`', stability: 1.1, meta: { added: ['v24.3.0'] } },
        { type: 'method', name: 'polish', textRaw: '`widgets.polish()`', stability: 2 },
      ],
    },
  ],
};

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
}

interface WorldOptions {
  /** False: the profile is left unconfirmed. */
  readonly confirm?: boolean;
  /** False: the catalog holds no Node data. */
  readonly facts?: boolean;
}

const ask = (client: HostClient, kind: string, args: unknown): Promise<Envelope> => client.handle({ protocol: PROTOCOL_VERSION, kind, args });

/** A repository with a confirmed profile, the synthetic Node API data in the catalog, and a resident host serving them. */
async function world(t: TestContext, { confirm = true, facts = true }: WorldOptions = {}): Promise<World> {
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
  t.after(async () => {
    await started.stop();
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
    const preview = await ask(client, 'profile_preview', { repo: repo.dir });
    assert.equal(preview.ok, true, JSON.stringify(preview.diagnostics));
    const { sha256 } = preview.data as { readonly sha256: string };
    const confirmed = await ask(client, 'profile_confirm', { repo: repo.dir, sha256, human_id: 'reviewer' });
    assert.equal(confirmed.ok, true, JSON.stringify(confirmed.diagnostics));
  }

  const file = catalogFile(defaultCacheRoot(env, home));
  if (facts) {
    const parsed = parseNodeApi(DOCUMENT, { version: NODE_VERSION, sourceUrl: SOURCE_URL, readAt: '2026-12-23T00:00:00.000Z' });
    assert.ok(!('error' in parsed), JSON.stringify(parsed));
    const catalog = await openCatalog({ file });
    catalog.replaceSdk(parsed.sdk, parsed.symbols);
    catalog.close();
  }

  const made: World = {
    repo: repo.dir,
    paths,
    port,
    recorder,
    client,
    parses,
    env,
    envOverlay: repo.envOverlay,
    home,
    userDir: user.path,
    catalog: file,
  };
  // The session's first event resolves the repository, which asks git. Judging the hook calls after it starts nothing.
  const event = toTellEvent('SessionStart', payload(made, 'session-start-startup.json'));
  assert.ok(event !== undefined);
  assert.equal((await ask(client, 'tell', event)).ok, true);
  recorder.reset();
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

/** The Write fixture, with `content` for `file`, as the tool call `id`. */
function writeBody(made: World, content: string, id: string, file: string): Record<string, unknown> {
  const body = payload(made, 'pre-tool-use-write.json');
  body['tool_input'] = { file_path: path.join(made.repo, file), content };
  body['tool_use_id'] = id;
  return body;
}

/** Post a Write to the hook route and give back the body of the answer. */
async function post(made: World, content: string, { id = nextId(), file = 'src/farewell.ts' } = {}): Promise<string> {
  const reply = await fetch(`http://127.0.0.1:${String(made.port)}/hooks/claude-code/pre-tool-use`, {
    method: 'POST',
    headers: { authorization: `Bearer ${readToken(made.paths.hookToken) ?? ''}`, 'content-type': 'application/json' },
    body: JSON.stringify(writeBody(made, content, id, file)),
    signal: AbortSignal.timeout(20_000),
  });
  assert.equal(reply.status, 200);
  return reply.text();
}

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
async function judgedBy(made: World, content: string) {
  const runner = createRealRunner({ decide: allowAll });
  const repo = await resolveRepository({ repo: made.repo }, made.repo, (repoDir) =>
    createSourceTree({ runner, repoDir, envOverlay: made.envOverlay }),
  );
  assert.ok(repo !== null);
  const engine = createGrammarEngine();
  const roots = { repoRoot: made.repo, userDir: made.userDir, builtinDir: path.join(PACKAGE_ROOT, 'modules'), npmRoots: [] };
  const rulebook = composeRulebook({ engine, roots, catalogFile: made.catalog });
  try {
    const event = toTellEvent('PreToolUse', writeBody(made, content, nextId(), 'src/farewell.ts'));
    assert.ok(event !== undefined);
    const judged = await rulebook.judgeEvent(repo, event, await readProfileStatus({ fs: projectFs(repo), root: '' }));
    assert.ok(judged !== undefined);
    return judged;
  } finally {
    await rulebook.close();
    await engine.dispose();
  }
}

const notChecked = (reason: string) => [{ rule_id: 'atlas/experimental-api', reason }];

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
  assert.deepEqual(judged.unchecked, notChecked('parse_failed'));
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
