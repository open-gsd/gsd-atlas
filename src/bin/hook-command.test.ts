// The command hooks against a hand-made host on the real socket path (plan 04-12): what they send, what they print.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { PROTOCOL_VERSION } from '../facts/index.ts';
import type { Clock } from '../facts/index.ts';
import { claudeHookOutputSchema, codexHookOutputSchema } from '../hook-adapters/index.ts';
import { HOOK_COMMAND_TIMEOUT_MS } from '../host-client/index.ts';
import { ensureTokens } from '../host-transport/index.ts';
import type { HostPaths } from '../host-transport/index.ts';
import { FakeClock, makeTempDir } from '../test-kit/index.ts';
import { runCliMain } from './cli-main.ts';
import { readVersion, residentHostPaths } from './compose.ts';
import { runHookCommand } from './hook-command.ts';

const SKIP = process.platform === 'win32' ? 'the host has no socket on Windows yet' : false;
const FIXTURES = path.join(import.meta.dirname, '..', 'hook-adapters', '__fixtures__', 'claude-code');

const fixture = (name: string): string => fs.readFileSync(path.join(FIXTURES, name), 'utf8');

const PROCEED = {
  kind: 'proceed',
  context: 'Atlas session context\nProfile: unconfirmed - Atlas is advising only',
  degraded: ['no_rules', 'profile_unconfirmed'],
  profile: { status: 'unconfirmed', advising_only: true },
};

/** What the fake host was sent on `/v1/handle`. */
interface Sent {
  readonly headers: http.IncomingHttpHeaders;
  readonly body: Record<string, unknown>;
}

interface World {
  readonly home: string;
  readonly env: Readonly<Record<string, string>>;
  readonly paths: HostPaths;
  /** Serve the socket as a host of this build. `answer` writes the reply to a request. */
  serve(answer: (response: http.ServerResponse) => void): Promise<Sent[]>;
}

function makeWorld(t: TestContext): World {
  const tmp = makeTempDir();
  const home = path.join(tmp.path, 'home');
  const env = { HOME: home, XDG_CACHE_HOME: path.join(tmp.path, 'c'), GSD_ATLAS_USER_DIR: path.join(tmp.path, 'user') };
  const paths = residentHostPaths(env, home);
  const stops: Array<() => Promise<void>> = [];
  t.after(async () => {
    for (const stop of stops) await stop();
    fs.rmSync(path.dirname(paths.socket), { recursive: true, force: true });
    tmp.cleanup();
  });
  return {
    home,
    env,
    paths,
    async serve(answer) {
      ensureTokens(paths);
      fs.mkdirSync(path.dirname(paths.socket), { recursive: true, mode: 0o700 });
      const sent: Sent[] = [];
      const server = http.createServer((request, response) => {
        const chunks: Buffer[] = [];
        request.on('data', (chunk: Buffer) => chunks.push(chunk));
        request.on('end', () => {
          if (request.url === '/v1/hello') {
            response.end(JSON.stringify({ protocol: PROTOCOL_VERSION, build: readVersion(), pid: process.pid }));
            return;
          }
          sent.push({ headers: request.headers, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown> });
          answer(response);
        });
      });
      await new Promise<void>((resolve) => server.listen(paths.socket, resolve));
      stops.push(
        () =>
          new Promise<void>((resolve) => {
            server.closeAllConnections();
            server.close(() => resolve());
          }),
      );
      return sent;
    },
  };
}

const answerWith =
  (data: unknown) =>
  (response: http.ServerResponse): void => {
    response.end(JSON.stringify({ schema: 'gsd-atlas.verdict/1', ok: true, data, diagnostics: [] }));
  };

interface Run {
  readonly code: Promise<number>;
  readonly out: string[];
  readonly err: string[];
}

function run(world: World, event: string, input: string | AsyncIterable<string>, extra: { clock?: Clock; launch?: () => Promise<void> } = {}): Run {
  const out: string[] = [];
  const err: string[] = [];
  const code = runHookCommand({
    event,
    stdin: typeof input === 'string' ? [input] : input,
    stdout: { write: (text) => out.push(text) },
    stderr: { write: (text) => err.push(text) },
    env: world.env,
    home: world.home,
    cwd: world.home,
    launch: () => Promise.reject(new Error('this test starts no host')),
    ...extra,
  });
  return { code, out, err };
}

test('the hook command declares origin hook and never allow-build', { skip: SKIP }, async (t) => {
  const world = makeWorld(t);
  const sent = await world.serve(answerWith(PROCEED));

  const ran = run(world, 'session-start', fixture('session-start-startup.json'));
  assert.equal(await ran.code, 0);

  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.headers['x-atlas-origin'], 'hook');
  assert.equal(sent[0]?.headers['x-atlas-allow-build'], undefined);
  assert.equal(sent[0]?.body['kind'], 'tell');
  assert.equal((sent[0]?.body['args'] as { kind?: unknown }).kind, 'session_start');

  const printed = claudeHookOutputSchema.parse(JSON.parse(ran.out.join('')));
  assert.equal(printed.hookSpecificOutput.additionalContext, PROCEED.context);
});

/** The outages recorded so far, as `surface reason`. */
function outages(world: World): string[] {
  if (!fs.existsSync(world.paths.outageLog)) return [];
  return fs
    .readFileSync(world.paths.outageLog, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as { surface: string; reason: string })
    .map(({ surface, reason }) => `${surface} ${reason}`);
}

/** The context of the one JSON object a SessionStart hook printed. */
function contextOf(out: readonly string[]): string {
  return claudeHookOutputSchema.parse(JSON.parse(out.join(''))).hookSpecificOutput.additionalContext ?? '';
}

/** A host that receives a request and holds it: the reply is the test's to send. */
async function holdingHost(world: World): Promise<{ readonly held: Promise<http.ServerResponse> }> {
  let received!: (response: http.ServerResponse) => void;
  const held = new Promise<http.ServerResponse>((resolve) => (received = resolve));
  await world.serve(received);
  // Wrapped, so that awaiting this does not wait for a request.
  return { held };
}

const UNBLOCKED = /nothing is checked, and edits are not blocked/;
const START = fixture('session-start-startup.json');

test('no host can be started: the unreachable output, and one outage line', { skip: SKIP }, async (t) => {
  const world = makeWorld(t);
  const ran = run(world, 'session-start', START, { launch: () => Promise.reject(new Error('refused')) });

  assert.equal(await ran.code, 0);
  assert.match(contextOf(ran.out), UNBLOCKED);
  assert.deepEqual(outages(world), ['hook start_failed']);
});

test('a host that never answers: the unreachable output at the bound, and not before', { skip: SKIP }, async (t) => {
  const world = makeWorld(t);
  const { held } = await holdingHost(world);
  const clock = new FakeClock();

  const ran = run(world, 'session-start', START, { clock });
  const response = await held;
  await clock.advance(HOOK_COMMAND_TIMEOUT_MS - 1);
  assert.deepEqual(ran.out, []);
  await clock.advance(1);
  assert.equal(await ran.code, 0);

  assert.match(contextOf(ran.out), UNBLOCKED);
  assert.match(contextOf(ran.out), /\(timeout\)/);
  assert.deepEqual(outages(world), ['hook timeout']);
  answerWith(PROCEED)(response);
});

test('an answer that is not JSON: the unreachable output, logged once as bad_response', { skip: SKIP }, async (t) => {
  const world = makeWorld(t);
  await world.serve((response) => response.end('not json'));

  const ran = run(world, 'session-start', START);
  assert.equal(await ran.code, 0);
  assert.match(contextOf(ran.out), UNBLOCKED);
  assert.deepEqual(outages(world), ['hook bad_response']);
});

test('an answer that is not a verdict is a bad response too', { skip: SKIP }, async (t) => {
  const world = makeWorld(t);
  await world.serve(answerWith({ kind: 'allow' }));

  const ran = run(world, 'session-start', START);
  assert.equal(await ran.code, 0);
  assert.match(contextOf(ran.out), UNBLOCKED);
  assert.deepEqual(outages(world), ['hook bad_response']);
});

test('an answer that is JSON but no envelope is a bad response too', { skip: SKIP }, async (t) => {
  const world = makeWorld(t);
  await world.serve((response) => response.end('{}'));

  const ran = run(world, 'session-start', START);
  assert.equal(await ran.code, 0);
  assert.match(contextOf(ran.out), UNBLOCKED);
  assert.deepEqual(outages(world), ['hook bad_response']);
});

test('a session outside a repository is not an outage: nothing is printed', { skip: SKIP }, async (t) => {
  const world = makeWorld(t);
  await world.serve((response) =>
    response.end(JSON.stringify({ schema: 'gsd-atlas.error/1', ok: false, data: null, diagnostics: [{ code: 'unknown_worktree', severity: 'error', message: 'no' }] })),
  );

  const ran = run(world, 'session-start', START);
  assert.equal(await ran.code, 0);
  assert.deepEqual(ran.out, []);
  assert.deepEqual(outages(world), []);
});

test('pre-compact with no host prints plain unreachable text', { skip: SKIP }, async (t) => {
  const world = makeWorld(t);
  const ran = run(world, 'pre-compact', fixture('pre-compact-auto.json'));

  assert.equal(await ran.code, 0);
  assert.match(ran.out.join(''), /^Atlas was unreachable before this compaction/);
  assert.match(ran.out.join(''), UNBLOCKED);
});

test('a payload that can not be read asks nothing and prints nothing', { skip: SKIP }, async (t) => {
  const world = makeWorld(t);
  for (const input of ['', 'not json', fixture('pre-tool-use-edit.json'), 'x'.repeat(2 * 1024 * 1024)]) {
    const ran = run(world, 'session-start', input);
    assert.equal(await ran.code, 0);
    assert.deepEqual(ran.out, []);
    assert.equal(ran.err.length, 1);
  }
  assert.deepEqual(outages(world), []);
});

test('an input that never closes ends at the bound', { skip: SKIP }, async (t) => {
  const world = makeWorld(t);
  const clock = new FakeClock();
  const open: AsyncIterable<string> = { [Symbol.asyncIterator]: () => ({ next: () => new Promise<IteratorResult<string>>(() => {}) }) };

  const ran = run(world, 'session-start', open, { clock });
  await clock.advance(HOOK_COMMAND_TIMEOUT_MS);
  assert.equal(await ran.code, 0);
  assert.deepEqual(ran.out, []);
});

test('an unknown hook name succeeds with nothing on standard output, and composes no client', async () => {
  const out: string[] = [];
  const code = await runCliMain({
    argv: ['hook', 'pre-tool-use'],
    compose: () => assert.fail('a hook composes no CLI client'),
    runCli: () => assert.fail('a hook does not reach the CLI adapter'),
    version: () => '0.0.0',
    stdout: { write: (text) => out.push(text) },
    stderr: { write: () => true },
    cwd: '/somewhere',
    init: { home: '/home', cwd: '/somewhere', platform: 'linux', env: {}, mcp: { command: 'node', args: [] } },
  });
  assert.equal(code, 0);
  assert.deepEqual(out, []);
});

// ---------------------------------------------------------------------------------------------
// `gsd-atlas hook codex <event>` (plan 05-34): every Codex hook is this one command.

const CODEX_FIXTURES = path.join(import.meta.dirname, '..', 'hook-adapters', '__fixtures__', 'codex');
const codexFixture = (name: string): string => fs.readFileSync(path.join(CODEX_FIXTURES, name), 'utf8');

const PATCH = codexFixture('pre-tool-use-apply-patch.json');
const AFTER_COMMAND = codexFixture('post-tool-use-bash.json');
const STOP = codexFixture('stop.json');
const beforeCommand = (): string => {
  const { tool_response: _response, ...rest } = JSON.parse(AFTER_COMMAND) as Record<string, unknown>;
  return JSON.stringify({ ...rest, hook_event_name: 'PreToolUse' });
};

const REDIRECT = {
  kind: 'redirect',
  rule: { id: 'demo-1', title: 'Greetings come from one module', source: 'okf/rules/demo.md' },
  approved_way: { text: 'Import the greeting from src/greetings.ts.' },
  facts: [{ statement: 'src/greetings.ts exports greeting.', citation: { source: 'src/greetings.ts:1' } }],
  profile: { status: 'confirmed', advising_only: false },
};
const QUIET = { kind: 'proceed', profile: { status: 'confirmed', advising_only: false } };

/** Standard output as Codex reads it: nothing, or one JSON line of its output model. */
function printedBy(out: readonly string[]): Record<string, unknown> | undefined {
  const all = out.join('');
  if (all === '') return undefined;
  assert.match(all, /^[^\n]+\n$/, 'one line');
  return codexHookOutputSchema.parse(JSON.parse(all)) as Record<string, unknown>;
}

test('a Codex patch is denied on standard output', { skip: SKIP }, async (t) => {
  const world = makeWorld(t);
  const sent = await world.serve(answerWith(REDIRECT));

  const ran = run(world, 'codex pre-tool-use', PATCH);
  assert.equal(await ran.code, 0);

  const printed = printedBy(ran.out)?.['hookSpecificOutput'] as Record<string, string> | undefined;
  assert.equal(printed?.['permissionDecision'], 'deny');
  assert.match(String(printed?.['permissionDecisionReason']), /Approved way: Import the greeting/);

  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.headers['x-atlas-origin'], 'hook');
  const told = sent[0]?.body['args'] as { action?: unknown; session?: { surface?: unknown }; changes?: unknown[] };
  assert.deepEqual([told.action, told.session?.surface, told.changes?.length], ['edit', 'codex', 3]);
});

test('a Codex hook with nothing to say prints nothing', { skip: SKIP }, async (t) => {
  const world = makeWorld(t);
  await world.serve(answerWith(QUIET));

  for (const [event, input] of [
    ['codex pre-tool-use', PATCH],
    ['codex pre-tool-use', beforeCommand()],
    ['codex post-tool-use', AFTER_COMMAND],
    ['codex stop', STOP],
  ] as const) {
    const ran = run(world, event, input);
    assert.equal(await ran.code, 0, event);
    assert.deepEqual(ran.out, [], event);
    assert.deepEqual(ran.err, [], event);
  }
});

test('a command of Codex is never refused before it runs, and its break is told after it', { skip: SKIP }, async (t) => {
  const world = makeWorld(t);
  await world.serve(answerWith(REDIRECT));

  const before = run(world, 'codex pre-tool-use', beforeCommand());
  assert.equal(await before.code, 0);
  assert.deepEqual(before.out, []);

  const after = run(world, 'codex post-tool-use', AFTER_COMMAND);
  assert.equal(await after.code, 0);
  assert.match(String((printedBy(after.out)?.['hookSpecificOutput'] as Record<string, string>)['additionalContext']), /Approved way:/);

  const stopped = run(world, 'codex stop', STOP);
  assert.equal(await stopped.code, 0);
  assert.equal(printedBy(stopped.out)?.['decision'], 'block');
});

test('a command with a long output is still looked at', { skip: SKIP }, async (t) => {
  const world = makeWorld(t);
  const sent = await world.serve(answerWith(QUIET));
  const long = JSON.stringify({ ...(JSON.parse(AFTER_COMMAND) as object), tool_response: 'x'.repeat(2 * 1024 * 1024) });

  assert.equal(await run(world, 'codex post-tool-use', long).code, 0);
  assert.equal(sent.length, 1);
});

test('an unreachable host lets Codex go on', { skip: SKIP }, async (t) => {
  const world = makeWorld(t);
  for (const [event, input] of [
    ['codex pre-tool-use', PATCH],
    ['codex post-tool-use', AFTER_COMMAND],
    ['codex stop', STOP],
  ] as const) {
    const ran = run(world, event, input);
    assert.equal(await ran.code, 0, event);
    assert.deepEqual(ran.out, [], event);
  }
  assert.deepEqual(outages(world), ['hook start_failed', 'hook start_failed', 'hook start_failed']);
});

test('a Codex session start and compaction say that Atlas is unreachable', { skip: SKIP }, async (t) => {
  const world = makeWorld(t);
  const start = run(world, 'codex session-start', START);
  assert.equal(await start.code, 0);
  assert.match(String((printedBy(start.out)?.['hookSpecificOutput'] as Record<string, string>)['additionalContext']), UNBLOCKED);

  const compact = run(world, 'codex pre-compact', fixture('pre-compact-auto.json'));
  assert.equal(await compact.code, 0);
  assert.match(String(printedBy(compact.out)?.['systemMessage']), UNBLOCKED);
});

test('a host that never answers gives Codex no decision at the bound', { skip: SKIP }, async (t) => {
  const world = makeWorld(t);
  const { held } = await holdingHost(world);
  const clock = new FakeClock();

  const ran = run(world, 'codex pre-tool-use', PATCH, { clock });
  const response = await Promise.race([held, ran.code.then(() => assert.fail('the command ended without asking the host'))]);
  await clock.advance(HOOK_COMMAND_TIMEOUT_MS);
  assert.equal(await ran.code, 0);
  assert.deepEqual(ran.out, []);
  assert.deepEqual(outages(world), ['hook timeout']);
  answerWith(REDIRECT)(response);
});

test('an unreadable payload and an unknown Codex word ask nothing and print nothing', { skip: SKIP }, async (t) => {
  const world = makeWorld(t);
  for (const [event, input] of [
    ['codex pre-tool-use', 'not json'],
    ['codex pre-tool-use', STOP],
    ['codex stop', ''],
    ['codex', PATCH],
    ['codex post-tool-use-failure', AFTER_COMMAND],
    ['codex stop now', STOP],
    ['pre-tool-use', PATCH],
  ] as const) {
    const ran = run(world, event, input);
    assert.equal(await ran.code, 0, event);
    assert.deepEqual(ran.out, [], event);
    assert.equal(ran.err.length, 1, event);
  }
  assert.deepEqual(outages(world), []);
});
