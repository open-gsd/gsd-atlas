/**
 * Test support: a temporary repository with rules and an environment profile, a synthetic catalog, a scratch home and one
 * resident host that can be stopped and started again, driven through the real bins (plan 05-42). Every way in is here:
 * the Claude Code hook route, `gsd-atlas hook codex`, the MCP server, the command line and a person's terminal.
 *
 * The Node API data is synthetic: the module, its functions, the versions and the address are invented. The host is found
 * by the scratch directories alone, so no host of the person running the tests is ever asked or stopped. Lives outside
 * `src`.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { readVersion, residentHostPaths } from '../../src/bin/compose.ts';
import { runCli } from '../../src/cli/index.ts';
import { allowAll, createRealRunner } from '../../src/command-runner/index.ts';
import { catalogFile, defaultCacheRoot, openCatalog } from '../../src/fact-store/index.ts';
import { systemClock } from '../../src/facts/index.ts';
import { eventKey, openLedger } from '../../src/guide/index.ts';
import type { TellEvent, Verdict } from '../../src/guide/index.ts';
import { PROTOCOL_VERSION, createSocketHostClient } from '../../src/host-client/index.ts';
import type { HostClient } from '../../src/host-client/index.ts';
import { defaultStateDir, writeHookPortSetting } from '../../src/host/index.ts';
import { NODE_DATA_PROVIDER } from '../../src/host/facts.ts';
import { readToken, sayHello } from '../../src/host-transport/index.ts';
import type { HostPaths } from '../../src/host-transport/index.ts';
import { parseNodeApi } from '../../src/sdk/index.ts';
import { createTempGitRepo, makeTempDir } from '../../src/test-kit/index.ts';
import type { TempGitRepo } from '../../src/test-kit/index.ts';
import { CLI_BIN } from './fixture-repo.ts';
import { startMcp } from './mcp-client.ts';
import type { McpClient } from './mcp-client.ts';
import { stopResidentHost } from './resident-host.ts';

export const NODE_VERSION = '24.99.0';
/** The line that is read below a range: for what to use instead of an API that newer documents no longer describe. */
const EARLIER_VERSION = '20.99.0';
export const DATA_URL = 'https://docs.example.invalid/api/widgets.json';

const fn = (name: string, stability: number, added = 'v24.0.0', stabilityText?: string) => ({
  type: 'method',
  name,
  textRaw: `\`widgets.${name}()\``,
  stability,
  ...(stabilityText === undefined ? {} : { stabilityText }),
  meta: { added: [added] },
});

/**
 * The invented module `node:widgets`: `frobnicate`, `wobble` and `tune` are experimental, `newer` came after the floor of
 * a project on `>=24.0.0`, `spinOld` is deprecated in favour of `spinNew`, and `polish` is stable. Beside it, `Sprocket`
 * is an invented experimental global that is not one of Node's own, so a browser may have it too.
 *
 * `Spool` is a stable class whose constructor the list of deprecations calls deprecated, `unwind` is an API that the same
 * list says 22.0.0 removed, and `import.meta.dial` is an experimental member of `import.meta`, which is a name of the
 * language. The codes of the list are invented.
 */
const DOCUMENT = {
  type: 'module',
  source: 'doc/api/widgets.md',
  modules: [
    {
      type: 'module',
      name: 'widgets',
      textRaw: 'Widgets',
      methods: [
        fn('frobnicate', 1.1),
        fn('wobble', 1.1),
        fn('tune', 1.1),
        fn('polish', 2),
        fn('newer', 2, 'v24.50.0'),
        fn('spinOld', 0, 'v24.0.0', 'Deprecated: Use `widgets.spinNew()` instead.'),
        fn('spinNew', 2),
      ],
      classes: [{ type: 'class', name: 'Spool', textRaw: 'Class: `widgets.Spool`', stability: 2, meta: { added: ['v24.0.0'] } }],
    },
    {
      type: 'module',
      name: 'esm',
      textRaw: 'Modules of the language',
      source: 'doc/api/esm.md',
      stability: 2,
      properties: [
        {
          type: 'Object',
          name: 'meta',
          textRaw: '`meta` {Object}',
          properties: [{ type: 'number', name: 'dial', textRaw: '`dial` {number}', stability: 1, meta: { added: ['v24.0.0'] } }],
        },
      ],
    },
    {
      type: 'module',
      name: 'deprecations',
      textRaw: 'Deprecated things',
      source: 'doc/api/deprecations.md',
      modules: [
        {
          type: 'module',
          textRaw: 'DEP9001: `widgets.Spool()` constructor',
          desc: '<p>Type: Runtime</p>\n<p>Use <code>widgets.spinNew()</code> instead.</p>',
        },
        {
          type: 'module',
          textRaw: 'DEP9002: `widgets.unwind()`',
          desc: '<p>Type: End-of-Life</p>\n<p>It is gone.</p>',
          meta: { changes: [{ version: 'v22.0.0', description: 'End-of-Life.' }] },
        },
      ],
    },
  ],
  classes: [{ type: 'class', name: 'Sprocket', textRaw: 'Class: `Sprocket`', source: 'doc/api/globals.md', stability: 1, meta: { added: ['v24.0.0'] } }],
};

/** The module as the line below the range has it: `unwind` is still there, and names what to use instead. */
const EARLIER_DOCUMENT = {
  type: 'module',
  source: 'doc/api/widgets.md',
  modules: [
    {
      type: 'module',
      name: 'widgets',
      textRaw: 'Widgets',
      methods: [fn('unwind', 0, 'v20.0.0', 'Deprecated: Use `widgets.spinNew()` instead.'), fn('spinNew', 2, 'v20.0.0')],
    },
  ],
};

const APPROVAL = 'generated: { by: "human:owner-id", at: "2026-01-01T00:00:00Z" }\nverified:\n  - { by: "human:owner-id", at: "2026-01-01T00:00:00Z" }\n';

/** The text of an approved rule with `check` as its `x-atlas-check`. */
export const approvedRule = (title: string, check: string, way = 'Use the team module.'): string =>
  `---\ntype: Governed Rule\ntitle: ${title}\nx-atlas-check: ${check}\nx-atlas-approved-way: { text: ${way} }\n${APPROVAL}---\n`;

/** The package of a project that promises every Node from 24.0.0. */
export const PACKAGE = `${JSON.stringify({ name: 'demo', type: 'module', engines: { node: '>=24.0.0' } })}\n`;
/** One use of an experimental function of the invented module, which the warm-up of a world with facts is denied for. */
const WARM_UP = "import { frobnicate } from 'node:widgets';\nexport const warm = frobnicate();\n";

/** Who stops and removes what a world made: a test context, or a list of its own. */
export interface Cleanups {
  after(run: () => Promise<void>): void;
}

export interface RuleWorldOptions {
  readonly profile?: {
    /** The files of the repository's first commit; a package on `>=24.0.0` and one source file without it. */
    readonly files?: Readonly<Record<string, string>>;
    /** False: nobody confirms the environment profile. */
    readonly confirm?: boolean;
  };
  /**
   * False: the catalog holds no Node data. 'download': the host downloads Node's own from nodejs.org, the one case with
   * the network, and the caller waits for it (the flow over a clone, plan 05-44).
   */
  readonly facts?: boolean | 'download';
  /** A repository that is already there, and a folder for the world's cache, data, state and settings. The caller removes both. */
  readonly at?: { readonly repo: TempGitRepo; readonly scratch: string };
  readonly rules?: {
    /** Committed with the project, by path. */
    readonly repository?: Readonly<Record<string, string>>;
    /** The files of a shared folder, which the user's settings then name. */
    readonly shared?: Readonly<Record<string, string>>;
  };
}

export interface Ran {
  readonly exit: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export interface RuleWorld {
  readonly repo: TempGitRepo;
  /** What every process of the world is started with. */
  readonly env: Readonly<Record<string, string>>;
  readonly paths: HostPaths;
  /** Start `executable` in the repository, with the world's environment. */
  start(executable: string, args: readonly string[], options?: { readonly stdin?: string; readonly cwd?: string }): Promise<Ran>;
  /** `gsd-atlas <args>` in the repository. */
  cli(args: readonly string[], stdin?: string): Promise<Ran>;
  /** The data of the envelope that `gsd-atlas <args>` prints; exit 4 and 5 of a check are answers, not failures. */
  data<T>(args: readonly string[], stdin?: string): Promise<T>;
  /** Another repository served by the same host, indexed, and confirmed when asked. */
  addRepo(files: Readonly<Record<string, string>>, confirm: boolean): Promise<TempGitRepo>;
  /** The agent's MCP server, started at its first use. */
  agent(): Promise<McpClient>;
  /** Post a Claude Code payload to the hook route `route`; returns the reply body. */
  hook(route: 'pre-tool-use' | 'post-tool-use' | 'stop', payload: unknown): Promise<string>;
  /** `gsd-atlas hook codex <word>` with `payload` on standard input; returns what it printed. */
  codex(word: string, payload: unknown): Promise<string>;
  /** The verdict the host's ledger holds for an event, if it decided one. */
  kept(event: TellEvent): Verdict | undefined;
  /**
   * Waits until the look before the command of `event` has ended. The host lets a command run after a short wait and
   * goes on looking beside it, so a file changed sooner may be one the look did not reach: Atlas then says that it was
   * not checked. Call it between the PreToolUse of a command and the change that the command makes.
   */
  looked(event: TellEvent | undefined): Promise<void>;
  /** `gsd-atlas <argv>` at a terminal where a person types `answers` in order. */
  command(argv: readonly string[], answers: readonly string[]): Promise<Ran>;
  /** Turn providers off in the user's settings, beside the download, and start the host again so that it reads them. */
  disable(providers: readonly string[]): Promise<void>;
  /** Stop the host of this world and start another. */
  restart(): Promise<void>;
}

/** A port nobody listens on just now. */
async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

export async function ruleWorld(t: Cleanups, options: RuleWorldOptions = {}): Promise<RuleWorld> {
  const { profile = {}, facts = true, rules = {}, at } = options;
  const confirm = profile.confirm ?? true;
  const runner = createRealRunner({ decide: allowAll });
  const repo =
    at?.repo ??
    (await createTempGitRepo({
      runner,
      world: { committed: { ...(profile.files ?? { 'package.json': PACKAGE, 'src/greet.js': "export const greeting = 'hi';\n" }), ...rules.repository } },
    }));
  const added: TempGitRepo[] = [];
  const tmp = at === undefined ? makeTempDir() : { path: at.scratch, cleanup: () => {} };
  const home = repo.envOverlay['HOME'] as string;
  const userDir = path.join(tmp.path, 'user');
  const env: Record<string, string> = {
    ...repo.envOverlay,
    XDG_CACHE_HOME: path.join(tmp.path, 'cache'),
    XDG_DATA_HOME: path.join(tmp.path, 'data'),
    XDG_STATE_HOME: path.join(tmp.path, 'state'),
    GSD_ATLAS_USER_DIR: userDir,
  };
  const hostEnv = { ...process.env, ...env };
  const paths = residentHostPaths(hostEnv, home);

  let server: McpClient | undefined;
  let ledger: Awaited<ReturnType<typeof openLedger>> | undefined;
  t.after(async () => {
    ledger?.close();
    if (server !== undefined) await server.killAndStderr();
    await stopResidentHost(env);
    assert.equal(await sayHello(paths), undefined, 'no resident host is left');
    tmp.cleanup();
    for (const each of [repo, ...added]) each.cleanup();
  });

  const port = await freePort();
  writeHookPortSetting(userDir, port);
  const settings = path.join(userDir, 'config.json');
  const written = JSON.parse(fs.readFileSync(settings, 'utf8')) as Record<string, unknown>;
  if (rules.shared !== undefined) {
    const sharedDir = path.join(tmp.path, 'team-rules');
    for (const [name, text] of Object.entries(rules.shared)) {
      fs.mkdirSync(path.dirname(path.join(sharedDir, name)), { recursive: true });
      fs.writeFileSync(path.join(sharedDir, name), text);
    }
    written['rules'] = { sharedDir };
  }
  /** The download of Node's data stays off, whatever else a test turns off, unless the world asks for it. */
  const offline = facts === 'download' ? [] : [NODE_DATA_PROVIDER];
  const writeSettings = (disabled: readonly string[]): void =>
    fs.writeFileSync(settings, JSON.stringify({ ...written, providers: { disabled: [...offline, ...disabled] } }));
  writeSettings([]);

  if (facts === true) {
    const catalog = await openCatalog({ file: catalogFile(defaultCacheRoot(hostEnv, home)) });
    for (const [document, version] of [
      [DOCUMENT, NODE_VERSION],
      [EARLIER_DOCUMENT, EARLIER_VERSION],
    ] as const) {
      const parsed = parseNodeApi(document, { version, sourceUrl: DATA_URL, readAt: '2026-12-23T00:00:00.000Z' });
      assert.ok(!('error' in parsed), JSON.stringify(parsed));
      catalog.replaceSdk(parsed.sdk, parsed.symbols);
    }
    catalog.close();
  }

  const start: RuleWorld['start'] = async (executable, args, { stdin, cwd = repo.dir } = {}) => {
    const result = await runner.run({ executable, args: [...args], cwd, env, ...(stdin === undefined ? {} : { stdin }) });
    assert.equal(result.spawnError, undefined, `${executable} must start`);
    return { exit: result.exitCode, stdout: Buffer.from(result.stdout).toString('utf8'), stderr: Buffer.from(result.stderr).toString('utf8') };
  };
  const cli: RuleWorld['cli'] = (args, stdin) => start(process.execPath, [CLI_BIN, ...args], stdin === undefined ? {} : { stdin });
  const data = async <T>(args: readonly string[], stdin?: string): Promise<T> => {
    const ran = await cli(args, stdin);
    assert.ok([0, 4, 5].includes(ran.exit ?? -1), `gsd-atlas ${args.join(' ')} ended with ${String(ran.exit)}: ${ran.stderr}`);
    return (JSON.parse(ran.stdout) as { readonly data: T }).data;
  };
  /** The command that needs a host and starts one: it also indexes the repository. */
  const build = async (dir: string): Promise<void> => {
    const ran = await cli(['build', '--repo', dir]);
    assert.equal(ran.exit, 0, ran.stderr);
  };

  const client = (cwd: string): HostClient =>
    createSocketHostClient({ paths, origin: 'cli', build: readVersion(), cwd, launch: () => Promise.reject(new Error('the host is already serving')) });

  /** A person confirms the profile, and what that wrote is committed as the project's. */
  const confirmed = async (made: TempGitRepo): Promise<void> => {
    const person = client(made.dir);
    const profileOf = async (kind: string, args: Record<string, unknown>): Promise<unknown> => {
      const reply = await person.handle({ protocol: PROTOCOL_VERSION, kind, args: { repo: made.dir, ...args } });
      assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
      return reply.data;
    };
    const { sha256 } = (await profileOf('profile_preview', {})) as { sha256: string };
    await profileOf('profile_confirm', { sha256, human_id: 'reviewer' });
    await made.commitAll('confirm the profile');
  };

  const hook: RuleWorld['hook'] = async (route, payload) => {
    const reply = await fetch(`http://127.0.0.1:${String(port)}/hooks/claude-code/${route}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${readToken(paths.hookToken) ?? ''}`, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(reply.status, 200);
    return reply.text();
  };

  /**
   * A new host judges nothing until its grammars and facts are loaded, so a write of another session is asked until the
   * answer shows that they are. It changes no file.
   */
  let warmUps = 0;
  const warm = async (): Promise<void> => {
    // Downloaded data takes as long as it takes; its caller waits for it and then warms the host itself.
    if (!confirm || facts === 'download') return;
    const shown = facts ? '"permissionDecision":"deny"' : 'sdk_facts_missing';
    let body = '';
    for (let attempt = 0; attempt < 100 && !body.includes(shown); attempt += 1) {
      if (attempt > 0) await delay(50);
      warmUps += 1;
      body = await hook('pre-tool-use', {
        session_id: 'session-warm-up',
        cwd: repo.dir,
        permission_mode: 'default',
        hook_event_name: 'PreToolUse',
        tool_name: 'Write',
        tool_input: { file_path: path.join(repo.dir, 'src', 'warm-up.js'), content: WARM_UP },
        tool_use_id: `toolu_warm_up_${String(warmUps)}`,
      });
    }
    assert.ok(body.includes(shown), `the host is warm: ${body}`);
  };

  const restart = async (): Promise<void> => {
    const stopped = (await sayHello(paths))?.pid;
    assert.ok(stopped !== undefined, 'a host was serving');
    await stopResidentHost(env);
    await build(repo.dir);
    assert.notEqual((await sayHello(paths))?.pid, stopped, 'another host serves');
    await warm();
  };

  await build(repo.dir);
  if (confirm) await confirmed(repo);
  await warm();
  ledger = await openLedger({ file: path.join(defaultStateDir(hostEnv, home), 'guide', 'ledger.db'), clock: systemClock });

  return {
    repo,
    env,
    paths,
    start,
    cli,
    data,
    async addRepo(files, confirmIt) {
      const made = await createTempGitRepo({ runner, world: { committed: files } });
      added.push(made);
      await build(made.dir);
      if (confirmIt) await confirmed(made);
      return made;
    },
    async agent() {
      if (server === undefined) {
        server = startMcp({ cwd: tmp.path, env });
        await server.initialize();
      }
      return server;
    },
    hook,
    async codex(word, payload) {
      const ran = await cli(['hook', 'codex', word], JSON.stringify(payload));
      assert.equal(ran.exit, 0, ran.stderr);
      return ran.stdout;
    },
    kept(event) {
      assert.ok(ledger !== undefined, 'the ledger is open');
      return ledger.get(eventKey(event, fs.realpathSync.native(event.session.worktree)));
    },
    async looked(event) {
      assert.ok(ledger !== undefined, 'the ledger is open');
      assert.ok(event !== undefined, 'the payload is one of a command');
      const { id, session } = event;
      const root = fs.realpathSync.native(session.worktree);
      // Until the look ends the command has a note as its record, which names no file.
      const ended = (): boolean =>
        ledger?.snapshots(root, session.session_id, '/ran', id).some((each) => each.commandId === id && Object.keys(each.snapshot).some((key) => !key.startsWith('/'))) === true;
      // The host ends a look at its own deadline; this bound only ends a test whose host never wrote the record.
      for (let attempt = 0; attempt < 1_200 && !ended(); attempt += 1) await delay(25);
      assert.ok(ended(), `the look before the command ${id} did not end with the files`);
    },
    async command(argv, answers) {
      const stdout: string[] = [];
      const stderr: string[] = [];
      const typed = [...answers];
      const exit = await runCli(argv, {
        client: client(repo.dir),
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
    async disable(providers) {
      writeSettings(providers);
      await restart();
    },
    restart,
  };
}
