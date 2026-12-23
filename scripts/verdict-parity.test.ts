/**
 * One event, one verdict, whatever brought it (GUIDE-11; ADR 31 decision 7, Proposed): a Claude Code hook call, the
 * atlas_tell MCP tool and `gsd-atlas tell` reach one Guide in one resident host, and nothing makes a surface stricter or
 * softer than another. One host serves a repository with no confirmed profile and one with a confirmed profile.
 *
 * The three events of a comparison carry three ids, each derived for its own surface, so every verdict is decided on its
 * own and none is a replay of another.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import { z } from 'zod';

import { readVersion, residentHostPaths } from '../src/bin/compose.ts';
import { FLAGS, COMMANDS } from '../src/cli/tool-commands.ts';
import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { systemClock } from '../src/facts/index.ts';
import { askRequestSchema, eventId, eventKey, openLedger, tellEventSchema } from '../src/guide/index.ts';
import type { TellEvent, Verdict } from '../src/guide/index.ts';
import { toPreToolUseResponse, toTellEvent } from '../src/hook-adapters/index.ts';
import { PROTOCOL_VERSION, createSocketHostClient } from '../src/host-client/index.ts';
import type { HostClient } from '../src/host-client/index.ts';
import { USER_CONFIG_SCHEMA } from '../src/host/config.ts';
import { defaultStateDir, writeHookPortSetting } from '../src/host/index.ts';
import { readToken, sayHello } from '../src/host-transport/index.ts';
import { createTempGitRepo, makeTempDir } from '../src/test-kit/index.ts';
import { CLI_BIN } from './test-helpers/fixture-repo.ts';
import { startMcp } from './test-helpers/mcp-client.ts';
import type { Envelope, McpClient } from './test-helpers/mcp-client.ts';
import { blockTestDownloads } from './test-helpers/no-downloads.ts';
import { stopResidentHost } from './test-helpers/resident-host.ts';
import { untilSettled } from './test-helpers/settle.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const HOOK_FIXTURES = path.join(ROOT, 'src', 'hook-adapters', '__fixtures__', 'claude-code');
const PROFILE_FIXTURE = path.join(ROOT, 'src', 'project-model', '__fixtures__', 'profile', 'core-like');
const PRE_TOOL_USE = ['edit', 'multiedit', 'subagent', 'unknown-tool', 'write'].map((name) => `pre-tool-use-${name}.json`);
const SOURCE = { 'src/greet.ts': "export const greeting = 'hi';\n" };
const SETTLE = { attempts: 40, delayMs: 250 } as const;

/** A port nobody listens on just now. */
async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

interface World {
  readonly unconfirmed: string;
  readonly confirmed: string;
  readonly server: McpClient;
  /** The verdict `gsd-atlas tell --event -` prints for `event`. */
  cliTell(event: TellEvent): Promise<Verdict>;
  /** Post a hook payload to the resident host's hook route; returns the reply body. */
  post(payload: unknown): Promise<string>;
  /** The verdict the host's ledger holds for an event, if it decided one. */
  kept(event: TellEvent): Verdict | undefined;
}

/** Two repositories, one of them with a confirmed environment profile, and one resident host that serves both. */
async function makeWorld(t: TestContext): Promise<World> {
  const runner = createRealRunner({ decide: allowAll });
  const profileFiles = Object.fromEntries(
    ['package.json', 'tsconfig.json', 'tsconfig.build.json', '.nvmrc'].map((name) => [name, fs.readFileSync(path.join(PROFILE_FIXTURE, name), 'utf8')]),
  );
  const unconfirmed = await createTempGitRepo({ runner, world: { committed: SOURCE } });
  const confirmed = await createTempGitRepo({ runner, world: { committed: { ...SOURCE, ...profileFiles } } });
  const tmp = makeTempDir();
  const home = unconfirmed.envOverlay['HOME'] as string;
  const userDir = path.join(tmp.path, 'user');
  const env: Record<string, string> = {
    ...unconfirmed.envOverlay,
    XDG_CACHE_HOME: path.join(tmp.path, 'cache'),
    XDG_STATE_HOME: path.join(tmp.path, 'state'),
    GSD_ATLAS_USER_DIR: userDir,
  };
  const port = await freePort();
  writeHookPortSetting(userDir, port);
  blockTestDownloads(userDir);
  const paths = residentHostPaths({ ...process.env, ...env }, home);
  let server: McpClient | undefined;
  let ledger: Awaited<ReturnType<typeof openLedger>> | undefined;
  t.after(async () => {
    ledger?.close();
    if (server !== undefined) await server.killAndStderr();
    await stopResidentHost(env);
    assert.equal(await sayHello(paths), undefined, 'no resident host is left');
    tmp.cleanup();
    unconfirmed.cleanup();
    confirmed.cleanup();
  });

  const cli = async (args: readonly string[], stdin?: string): Promise<string> => {
    const result = await runner.run({
      executable: process.execPath,
      args: [CLI_BIN, ...args],
      cwd: tmp.path,
      env,
      ...(stdin === undefined ? {} : { stdin }),
    });
    assert.equal(result.exitCode, 0, `gsd-atlas ${args.join(' ')}: ${Buffer.from(result.stderr).toString('utf8')}`);
    return Buffer.from(result.stdout).toString('utf8');
  };

  // The first build starts the host; both repositories are indexed and at rest before any event is told.
  for (const repo of [unconfirmed, confirmed]) await cli(['build', '--repo', repo.dir]);
  server = startMcp({ cwd: tmp.path, env });
  await server.initialize();
  const agent = server;
  for (const repo of [unconfirmed, confirmed]) {
    await untilSettled(
      () => agent.callTool('atlas_status', { repo: repo.dir }),
      (call) => (call.envelope.data as { indexer?: { reconciling?: boolean } } | null)?.indexer?.reconciling === false,
      SETTLE,
    );
  }

  // A person confirms the second repository's profile.
  const person: HostClient = createSocketHostClient({
    paths,
    origin: 'cli',
    build: readVersion(),
    cwd: confirmed.dir,
    launch: () => Promise.reject(new Error('the host is already serving')),
  });
  const profile = async (kind: string, args: Record<string, unknown>): Promise<unknown> => {
    const reply = await person.handle({ protocol: PROTOCOL_VERSION, kind, args: { repo: confirmed.dir, ...args } });
    assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
    return reply.data;
  };
  const { sha256 } = (await profile('profile_preview', {})) as { sha256: string };
  await profile('profile_confirm', { sha256, human_id: 'reviewer' });

  ledger = await openLedger({ file: path.join(defaultStateDir({ ...process.env, ...env }, home), 'guide', 'ledger.db'), clock: systemClock });
  const decided = ledger;

  return {
    unconfirmed: unconfirmed.dir,
    confirmed: confirmed.dir,
    server: agent,
    async cliTell(event) {
      return (JSON.parse(await cli(['tell', '--event', '-'], JSON.stringify(event))) as Envelope).data as Verdict;
    },
    async post(payload) {
      const reply = await fetch(`http://127.0.0.1:${String(port)}/hooks/claude-code/pre-tool-use`, {
        method: 'POST',
        headers: { authorization: `Bearer ${readToken(paths.hookToken) ?? ''}`, 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      assert.equal(reply.status, 200);
      return reply.text();
    },
    kept: (event) => decided.get(eventKey(event, fs.realpathSync.native(event.session.worktree))),
  };
}

async function mcpTell(world: World, event: TellEvent): Promise<Verdict> {
  const call = await world.server.callTool('atlas_tell', event as unknown as Record<string, unknown>);
  assert.notEqual(call.result.isError, true, call.result.content[0]?.text);
  return call.envelope.data as Verdict;
}

describe('verdict parity across the three surfaces', () => {
  it('same event, same verdict on hook, MCP and CLI', async (t) => {
    const world = await makeWorld(t);
    let compared = 0;
    for (const [status, repo] of [
      ['unconfirmed', world.unconfirmed],
      ['confirmed', world.confirmed],
    ] as const) {
      for (const fixture of PRE_TOOL_USE) {
        // A session of its own per repository, so no id of one repository is an id of the other.
        const payload = JSON.parse(
          fs.readFileSync(path.join(HOOK_FIXTURES, fixture), 'utf8').replaceAll('/work/demo', repo).replaceAll('session-demo-1', `session-${status}`),
        ) as { session_id: string; agent_id?: string; tool_use_id: string };
        const told = toTellEvent('PreToolUse', payload);
        if (told === undefined) {
          assert.equal(await world.post(payload), '', `${fixture}: another tool is not Atlas's business`);
          continue;
        }
        const under = (surface: 'mcp' | 'cli'): TellEvent => ({
          ...told,
          id: eventId({
            surface,
            sessionId: payload.session_id,
            ...(payload.agent_id === undefined ? {} : { agentId: payload.agent_id }),
            eventName: 'PreToolUse',
            toolUseId: payload.tool_use_id,
          }),
          session: { ...told.session, surface },
        });
        const asMcp = under('mcp');
        const asCli = under('cli');
        assert.equal(new Set([told.id, asMcp.id, asCli.id]).size, 3, `${fixture}: three ids`);
        for (const event of [told, asMcp, asCli]) assert.equal(world.kept(event), undefined, `${fixture}: nothing is decided yet`);

        const body = await world.post(payload);
        const byHook = world.kept(told);
        assert.ok(byHook !== undefined, `${fixture}: the hook call was decided`);
        assert.equal(body, toPreToolUseResponse(byHook), `${fixture}: the hook's reply is that verdict`);
        assert.deepEqual(await mcpTell(world, told), byHook, `${fixture}: atlas_tell replays the hook's verdict`);
        assert.deepEqual(await world.cliTell(told), byHook, `${fixture}: gsd-atlas tell replays the hook's verdict`);

        const byMcp = await mcpTell(world, asMcp);
        const byCli = await world.cliTell(asCli);
        assert.deepEqual(byMcp, byHook, `${fixture} (${status}): MCP and the hook differ`);
        assert.deepEqual(byCli, byHook, `${fixture} (${status}): the CLI and the hook differ`);
        assert.deepEqual(byHook.profile, { status, advising_only: status !== 'confirmed' }, `${fixture}: ${status}`);
        compared += 1;
      }
    }
    assert.equal(compared, 2 * (PRE_TOOL_USE.length - 1));
  });
});

// ---------------------------------------------------------------------------------------------
// No mode: nothing a user, the environment or a command line sets makes one surface stricter or softer (team answer 7).

/** A name that would switch enforcement, as a whole `_` or `-` separated word, so `model` and `modules` are not it. */
const MODE_NAME = /(?:^|[_-])(?:mode|enforce[a-z]*|advise|advisory)(?:$|[_-])/i;

/** Where a verdict is made or carried: here no property called mode, enforcement or advise is read at all. */
const VERDICT_PATH = /^src\/(?:guide|hook-adapters|mcp-shim)\/|^src\/host\/(?:guide|profile|config)\.ts$/;

/** The reads of an enforcement mode in one source file. */
function modeReads(file: string, text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/\benv(?:\?\.|\.|\[\s*['"`])([A-Za-z_][A-Za-z0-9_]*)/g)) {
    if (MODE_NAME.test(match[1] ?? '')) found.push(`${file}: reads the environment variable ${match[1] ?? ''}`);
  }
  for (const match of text.matchAll(/\b(?:GSD_)?ATLAS_[A-Z0-9_]+/g)) {
    if (MODE_NAME.test(match[0])) found.push(`${file}: names the variable ${match[0]}`);
  }
  for (const match of text.matchAll(/\b(?:config|settings)(?:\??\.\w+)*(?:\??\.|\[\s*['"`])(?:mode|enforcement|advise)\b/gi)) {
    found.push(`${file}: reads the setting ${match[0]}`);
  }
  if (VERDICT_PATH.test(file)) {
    for (const match of text.matchAll(/(?:\.|\[\s*['"`])(?:mode|enforcement|advise)\b/g)) found.push(`${file}: reads ${match[0]}`);
  }
  return found;
}

/** Every property name a schema accepts, at any depth. */
function propertyNames(schema: z.ZodType): string[] {
  const names: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(walk);
    if (typeof node !== 'object' || node === null) return;
    const properties = (node as { properties?: Record<string, unknown> }).properties;
    if (properties !== undefined) names.push(...Object.keys(properties));
    Object.values(node).forEach(walk);
  };
  walk(z.toJSONSchema(schema, { io: 'input' }));
  return names;
}

describe('no modes', () => {
  it('no enforcement mode is read anywhere', () => {
    // The scan is shown to see each kind of read before its silence is believed.
    for (const [file, planted] of [
      ['src/host/x.ts', 'const a = process.env.GSD_ATLAS_MODE;'],
      ['src/host/x.ts', "const b = env['ATLAS_ENFORCEMENT'];"],
      ['src/cli/x.ts', 'const c = options.config.host?.enforcement;'],
      ['src/guide/x.ts', 'if (request.mode === "advise") return;'],
    ] as const) {
      assert.notDeepEqual(modeReads(file, planted), [], planted);
    }

    const sources = fs
      .readdirSync(path.join(ROOT, 'src'), { recursive: true })
      .map((name) => `src/${String(name).split(path.sep).join('/')}`)
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.includes('/__fixtures__/'));
    assert.ok(sources.length > 100, `the source tree was read, got ${String(sources.length)} files`);
    assert.deepEqual(
      sources.flatMap((file) => modeReads(file, fs.readFileSync(path.join(ROOT, file), 'utf8'))),
      [],
    );

    // No user setting and no field of a question or an event carries one.
    for (const schema of [USER_CONFIG_SCHEMA, askRequestSchema, tellEventSchema]) {
      const names = propertyNames(schema);
      assert.ok(names.length > 0);
      assert.deepEqual(names.filter((name) => MODE_NAME.test(name)), []);
    }

    // No flag either. `--mode` is how `find` and `history` match names and how `bug` hides them; no Guide command takes it.
    assert.deepEqual(
      Object.keys(FLAGS).filter((flag) => flag !== 'mode' && MODE_NAME.test(flag)),
      [],
    );
    assert.deepEqual(
      COMMANDS.filter((command) => command.flags.includes('mode'))
        .map((command) => command.name)
        .sort(),
      ['bug', 'find', 'history'],
    );
  });
});
