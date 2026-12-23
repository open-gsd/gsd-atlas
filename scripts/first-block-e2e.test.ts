/**
 * The first block and its passing retry (GUIDE-05, RULE-01, SDK-01; plan 05-01): a Claude Code `Write` that adds an
 * experimental Node API is denied by the resident host's hook route with the rule, the approved way and a cited fact.
 *
 * The host is composed in this test process, so its Command Runner can be recorded. The Node API data is synthetic: the
 * module, its functions, the version and the address are invented. Every test has its own HOME, XDG and user directories
 * and its own free port, and stops its host in cleanup.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { readVersion, residentHostPaths } from '../src/bin/compose.ts';
import { serveResidentHost } from '../src/bin/gsd-atlas-host.ts';
import { allowAll, createRealRunner, createRecordingRunner } from '../src/command-runner/index.ts';
import type { RecordingRunner } from '../src/command-runner/index.ts';
import { catalogFile, defaultCacheRoot, openCatalog } from '../src/fact-store/index.ts';
import { claudeHookOutputSchema, toTellEvent } from '../src/hook-adapters/index.ts';
import { PROTOCOL_VERSION, createSocketHostClient } from '../src/host-client/index.ts';
import type { Envelope, HostClient } from '../src/host-client/index.ts';
import { readToken } from '../src/host-transport/index.ts';
import type { HostPaths } from '../src/host-transport/index.ts';
import { parseNodeApi } from '../src/sdk/index.ts';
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

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

interface World {
  readonly repo: string;
  readonly paths: HostPaths;
  readonly port: number;
  readonly recorder: RecordingRunner;
  readonly client: HostClient;
}

const ask = (client: HostClient, kind: string, args: unknown): Promise<Envelope> => client.handle({ protocol: PROTOCOL_VERSION, kind, args });

/** A repository with a confirmed profile, the synthetic Node API data in the catalog, and a resident host serving them. */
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
  const env = {
    ...process.env,
    ...repo.envOverlay,
    XDG_STATE_HOME: path.join(home, '.local', 'state'),
    GSD_ATLAS_USER_DIR: user.path,
    GSD_ATLAS_STATE_DIR: undefined,
    GSD_ATLAS_STORE_DIR: undefined,
  };

  let recorder: RecordingRunner | undefined;
  const started = await serveResidentHost({
    env,
    home,
    cwd: repo.dir,
    stderr: { write: () => true },
    wrapRunner: (built) => (recorder = createRecordingRunner({ delegate: built })),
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

  const preview = await ask(client, 'profile_preview', { repo: repo.dir });
  assert.equal(preview.ok, true, JSON.stringify(preview.diagnostics));
  const { sha256 } = preview.data as { readonly sha256: string };
  const confirmed = await ask(client, 'profile_confirm', { repo: repo.dir, sha256, human_id: 'reviewer' });
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed.diagnostics));

  const parsed = parseNodeApi(DOCUMENT, { version: NODE_VERSION, sourceUrl: SOURCE_URL, readAt: '2026-12-23T00:00:00.000Z' });
  assert.ok(!('error' in parsed), JSON.stringify(parsed));
  const catalog = await openCatalog({ file: catalogFile(defaultCacheRoot(env, home)) });
  catalog.replaceSdk(parsed.sdk, parsed.symbols);
  catalog.close();

  const made: World = { repo: repo.dir, paths, port, recorder, client };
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
}

let calls = 0;

/** Post the Write fixture, with `content` for `file`, to the hook route. Every answer is checked never to allow. */
async function write(made: World, content: string, file = 'src/farewell.ts'): Promise<Output> {
  const body = payload(made, 'pre-tool-use-write.json');
  body['tool_input'] = { file_path: path.join(made.repo, file), content };
  // Each tool call has its own id; with a repeated one the stored verdict would answer.
  body['tool_use_id'] = `toolu_demo_write_${String((calls += 1))}`;
  const reply = await fetch(`http://127.0.0.1:${String(made.port)}/hooks/claude-code/pre-tool-use`, {
    method: 'POST',
    headers: { authorization: `Bearer ${readToken(made.paths.hookToken) ?? ''}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal(reply.status, 200);
  const text = await reply.text();
  if (text === '') return {};
  const { hookSpecificOutput } = claudeHookOutputSchema.parse(JSON.parse(text));
  const output = hookSpecificOutput as Output;
  assert.notEqual(output.permissionDecision, 'allow');
  return output;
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
