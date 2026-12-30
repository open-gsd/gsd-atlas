// What `status` says about the profile of one worktree (PROF-05, PROF-07), read from real files. The profile here is
// confirmed in a temporary copy of a fixture, with a made-up id.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { createRealRunner } from '../command-runner/index.ts';
import { catalogFile, openCatalog } from '../fact-store/index.ts';
import { PROTOCOL_VERSION, systemClock } from '../facts/index.ts';
import type { Envelope } from '../facts/index.ts';
import { openLedger } from '../guide/index.ts';
import { CLAUDE_CODE_SURFACE, CODEX_SURFACE } from '../hook-adapters/index.ts';
import { guideLines } from '../query/index.ts';
import type { GuideStatus, GuidedRefusal } from '../query/index.ts';
import * as rulebook from '../rulebook/index.ts';
import { parseNodeApi } from '../sdk/index.ts';
import { createSourceTree } from '../source-tree/index.ts';
import { createTempGitRepo, makeTempDir } from '../test-kit/index.ts';
import { composeGuide, statusGuide } from './guide.ts';
import { makeWorld, setupRunner, writeFiles } from './harness.test.ts';
import type { HostOptions, HostOrigin } from './index.ts';
import { projectFs } from './profile.ts';
import { resolveRepository } from './route.ts';

const FIXTURE = path.join(import.meta.dirname, '..', 'project-model', '__fixtures__', 'profile', 'core-like');

const FACTS = {
  start: { record: { pid: 7, build: '1.0.0', started_at: '2026-12-22T10:00:00.000Z' }, previous: undefined },
  transport: 'unix-socket',
  hookPort: 'listening',
  hookRefusals: { token_rejected: 0, token_unreadable: 0, malformed: 0, last_at: null },
  outages: { count: 0, last_reason: null, last_at: null, since: null, pending: { count: 0, last_reason: null, last_at: null, since: null } },
} as const;

function world(t: TestContext) {
  const tmp = makeTempDir();
  t.after(() => tmp.cleanup());
  const root = path.join(fs.realpathSync.native(tmp.path), 'repo');
  fs.cpSync(FIXTURE, root, { recursive: true });
  return { root, repo: { tree: createSourceTree({ runner: createRealRunner(), repoDir: root }), worktree: root } };
}

type World = ReturnType<typeof world>;

async function confirm({ repo, root }: Pick<World, 'repo' | 'root'>, version = '0.0.0-test'): Promise<void> {
  const project = { fs: projectFs(repo), root: '', edits: {} };
  const preview = await rulebook.previewConfirm(project);
  assert.ok(preview.ok, 'the preview is made');
  const confirmed = await rulebook.confirmProfile({
    ...project,
    writer: rulebook.createRepositoryWriter(root),
    previewSha256: preview.sha256,
    humanId: 'reviewer',
    origin: 'cli',
    clock: { now: () => Date.parse('2026-12-22T12:00:00.000Z') },
    version,
  });
  assert.equal(confirmed.ok, true);
}

test('before a person confirms, the profile is unconfirmed and Atlas is advising only', async (t) => {
  const { repo } = world(t);
  const guide = await statusGuide(repo, FACTS);
  assert.deepEqual([guide.profile, guide.advising_only, guide.difference], ['unconfirmed', true, []]);
  assert.equal(guide.hook_port, 'listening');
  assert.equal(guide.host.previous, null);
});

test('a confirmed profile is confirmed, and a changed input shows the field difference', async (t) => {
  const at = world(t);
  await confirm(at);
  const settled = await statusGuide(at.repo, FACTS);
  assert.deepEqual([settled.profile, settled.advising_only, settled.difference], ['confirmed', false, []]);

  const change = (name: string, edit: (parsed: Record<string, Record<string, unknown>>) => void): void => {
    const file = path.join(at.root, name);
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, Record<string, unknown>>;
    edit(parsed);
    fs.writeFileSync(file, JSON.stringify(parsed));
  };
  change('package.json', (manifest) => {
    manifest['engines'] = { node: '>=99.0.0' };
  });
  change('tsconfig.build.json', (config) => {
    config['compilerOptions'] = { ...config['compilerOptions'], lib: ['ES2022', 'DOM\u202e'] };
  });

  const changed = await statusGuide(at.repo, FACTS);
  assert.deepEqual([changed.profile, changed.advising_only], ['changed', false]);
  assert.match(JSON.stringify(changed.difference.find((each) => each.field === 'node_floor')), /"proposed":"99\.0\.0"/);
  const lib = changed.difference.find((each) => each.field === 'ts_lib');
  assert.match(JSON.stringify(lib?.proposed), /dom/i);
  // Text from the repository is cleaned before it reaches a person or an agent.
  assert.equal(JSON.stringify(changed.difference).includes('\u202e'), false);
});

test('an unrelated edit leaves the profile confirmed, and a new .nvmrc line is shown as a change (D-27)', async (t) => {
  const at = world(t);
  await confirm(at);

  const manifest = path.join(at.root, 'package.json');
  const parsed = JSON.parse(fs.readFileSync(manifest, 'utf8')) as Record<string, unknown>;
  fs.writeFileSync(manifest, JSON.stringify({ ...parsed, description: 'a new description' }));
  const edited = await statusGuide(at.repo, FACTS);
  assert.deepEqual([edited.profile, edited.advising_only, edited.difference], ['confirmed', false, []]);

  fs.writeFileSync(path.join(at.root, '.nvmrc'), '25\n');
  const changed = await statusGuide(at.repo, FACTS);
  assert.deepEqual([changed.profile, changed.difference], ['changed', [{ field: 'node_line', confirmed: '24', proposed: '25' }]]);
});

// ---------------------------------------------------------------------------------------------
// The rules part of `status`, over a resident Host, real rule files and an invented Node module.

const VERSION = '9.9.9-test';
const BUILTIN_MODULES = path.join(import.meta.dirname, '..', '..', 'modules');
const READ_AT = '2026-12-23T00:00:00.000Z';
const WIDGETS = {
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
const USES = "import * as widgets from 'node:widgets';\nwidgets.frobnicate();\n";
const SOURCES: Readonly<Record<string, string>> = {
  'package.json': `${JSON.stringify({ name: 'demo', type: 'module', engines: { node: '>=24.0.0' } })}\n`,
  'src/a.ts': PLAIN,
  'src/b.ts': PLAIN,
};

const APPROVED = 'generated: { by: "human:owner-id", at: "2026-01-01T00:00:00Z" }\nverified:\n  - { by: "human:owner-id", at: "2026-01-01T00:00:00Z" }\n';
const concept = (type: string, front: string, approval = APPROVED): string => `---\ntype: ${type}\n${front}\n${approval}---\nA reason.\n`;
const LOGGER_FRONT = 'title: Use the team logger\nx-atlas-check: { kind: banned_import, specifier: invented-logger }\nx-atlas-approved-way: { text: Use the team module. }';
const LOGGER_FILE = 'okf/atlas/rules/logger.md';
const BROKEN = 'no frontmatter at all\n';
const BUILT_IN = rulebook.BUILTIN_FAMILIES.filter((family) => family.platforms.includes('node')).length;

interface HostedOptions {
  readonly files?: Readonly<Record<string, string>>;
  /** The Atlas version that confirmed the profile. False: no person confirmed one. */
  readonly confirmedBy?: string | false;
  /** Whether the catalog holds the facts of Node from the start. */
  readonly seeded?: boolean;
  readonly host?: Partial<HostOptions>;
}

/** A real repository and a resident Host over it, with its own catalog, settings folder and session ledger. */
async function hosted(t: TestContext, { files = SOURCES, confirmedBy = VERSION, seeded = true, host = {} }: HostedOptions = {}) {
  const dirs = makeTempDir();
  t.after(() => dirs.cleanup());
  const cacheRoot = path.join(dirs.path, 'cache');
  const userDir = path.join(dirs.path, 'user');
  const stateDir = path.join(dirs.path, 'state');
  const made = await makeWorld(t, {
    files,
    host: {
      cacheRoot,
      userDir,
      stateDir,
      version: VERSION,
      hostStart: FACTS.start,
      roots: { repoRoot: userDir, userDir, builtinDir: BUILTIN_MODULES, npmRoots: [] },
      // A case changes files the moment its command is let go, and a busy machine must not decide what is checked.
      diffDeadlineMs: 60_000,
      diffBeforeWaitMs: 60_000,
      ...host,
    },
  });
  const root = made.repo.dir;
  const seed = async (): Promise<void> => {
    const catalog = await openCatalog({ file: catalogFile(cacheRoot) });
    const parsed = parseNodeApi(WIDGETS, { version: '24.99.0', sourceUrl: 'https://docs.example.invalid/api/widgets.json', readAt: READ_AT });
    assert.ok(!('error' in parsed), JSON.stringify(parsed));
    catalog.replaceSdk(parsed.sdk, parsed.symbols);
    catalog.close();
  };
  if (seeded) await seed();
  if (confirmedBy !== false) await confirm({ root, repo: { tree: createSourceTree({ runner: createRealRunner(), repoDir: root }), worktree: root } }, confirmedBy);

  let current = made.host;
  const send = (kind: string, args: unknown, origin: HostOrigin = 'mcp', delivered?: Promise<boolean>): Promise<Envelope> =>
    current.handle({ protocol: PROTOCOL_VERSION, kind, args }, { origin, allowBuild: false, ...(delivered === undefined ? {} : { delivered }) });
  const status = async (): Promise<GuideStatus> => {
    const reply = await send('atlas_status', { repo: root });
    const guide = (reply as GuidedRefusal).guide ?? (reply.data as { guide?: GuideStatus } | null)?.guide;
    assert.ok(guide !== undefined, JSON.stringify(reply.diagnostics));
    return guide;
  };
  const session = (id: string, surface = 'claude-code') => ({ surface, session_id: id, caller: 'agent', worktree: root }) as const;
  return {
    root,
    stateDir,
    seed,
    send,
    status,
    session,
    write: (file: string, text: string) => writeFiles(root, { [file]: text }),
    /** A new Host over the same state, as after a restart. */
    restart: async (): Promise<void> => {
      await current.close();
      current = made.anotherHost();
    },
  };
}

/** A download that only ends when the Host gives it up. */
const hangs = ((_url: unknown, init?: { readonly signal?: AbortSignal }) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
  })) as unknown as typeof fetch;
const refuses: typeof fetch = () => Promise.reject(new Error('offline'));

test('every unreadable rule file is named', async (t) => {
  const world = await hosted(t, { files: { ...SOURCES, 'okf/atlas/rules/one.md': BROKEN, 'okf/notes/two.md': BROKEN } });
  const guide = await world.status();
  assert.deepEqual(guide.rules?.unreadable.map((each) => each.path).sort(), ['okf/atlas/rules/one.md', 'okf/notes/two.md']);
  const lines = guideLines(guide);
  assert.ok(lines.includes('rule files that cannot be read: 2'), lines.join('\n'));
  for (const file of ['okf/atlas/rules/one.md', 'okf/notes/two.md']) assert.ok(lines.some((line) => line.startsWith(`cannot read ${file} (`)), lines.join('\n'));
});

test('a file name of the repository is cleaned before it is shown', async (t) => {
  const world = await hosted(t, { files: { ...SOURCES, 'okf/atlas/rules/o\u202ene.md': BROKEN } });
  const guide = await world.status();
  assert.equal(guide.rules?.unreadable.length, 1);
  assert.equal(JSON.stringify(guide).includes('\u202e'), false);
});

test('without a profile the rules part holds the unreadable files alone', async (t) => {
  const files = { ...SOURCES, [LOGGER_FILE]: concept('Governed Rule', LOGGER_FRONT) };
  const quiet = await hosted(t, { files, confirmedBy: false });
  assert.equal((await quiet.status()).rules, undefined);

  const broken = await hosted(t, { files: { ...files, 'okf/atlas/rules/one.md': BROKEN }, confirmedBy: false });
  const { rules } = await broken.status();
  assert.deepEqual([rules?.enforced, rules?.advice, rules?.facts, rules?.unreadable.map((each) => each.path)], [0, 0, undefined, ['okf/atlas/rules/one.md']]);
});

test('the rules in force are counted, and the facts are ready with the day they were read', async (t) => {
  const world = await hosted(t, {
    files: {
      ...SOURCES,
      [LOGGER_FILE]: concept('Governed Rule', LOGGER_FRONT),
      'okf/atlas/rules/naming.md': concept('Governed Rule', 'title: Name files by feature\nx-atlas-approved-way: { text: One folder for each feature. }'),
      'okf/atlas/lowered/deprecated.md': concept('Rule Lowering', 'x-atlas-lowering: { rule: atlas/deprecated-api }'),
    },
  });
  const guide = await world.status();
  assert.deepEqual([guide.rules?.enforced, guide.rules?.advice], [BUILT_IN, 2]);
  assert.deepEqual(guide.rules?.facts, { state: 'ready', read_at: READ_AT, failed: [] });
  const lines = guideLines(guide);
  assert.ok(lines.includes(`rules: ${String(BUILT_IN)} enforced, 2 advice only`), lines.join('\n'));
  assert.ok(lines.includes('Node facts: ready, read 2026-12-23'), lines.join('\n'));
  assert.equal(lines.some((line) => line.startsWith('rule files that cannot be read')), false);
});

test('what waits, what ended and each source that failed have their own entry', async (t) => {
  const missing = path.join(os.tmpdir(), 'gsd-atlas-no-such-shared-rules');
  const world = await hosted(t, {
    seeded: false,
    host: { fetch: refuses, config: { rules: { sharedDir: missing } } },
    files: {
      ...SOURCES,
      [LOGGER_FILE]: concept('Governed Rule', LOGGER_FRONT),
      'okf/atlas/exceptions/old.md': concept('Rule Exception', 'x-atlas-exception: { rule: repo/logger, api: invented-logger, until: "2020-01-01" }'),
      'okf/atlas/drafts/next.md': concept('Governed Rule', LOGGER_FRONT, ''),
    },
  });
  world.write(LOGGER_FILE, concept('Governed Rule', `${LOGGER_FRONT}\ndescription: changed`, ''));
  assert.equal((await world.send('rules_refresh', { repo: world.root }, 'cli')).ok, true);

  const guide = await world.status();
  const { rules } = guide;
  assert.deepEqual([rules?.ended, rules?.drafts, rules?.pending], [['repo/old'], ['okf/atlas/drafts/next.md'], [LOGGER_FILE]]);
  assert.equal(rules?.facts?.state, 'missing');
  const download = rules?.sources_failed.find((each) => each.source !== 'shared');
  const shared = rules?.sources_failed.find((each) => each.source === 'shared');
  assert.equal(rules?.sources_failed.length, 2);
  assert.match(download?.source ?? '', /^https:\/\/nodejs\.org\//);
  assert.deepEqual(shared, { source: 'shared', reason: 'folder_missing' });
  const lines = guideLines(guide);
  assert.ok(lines.includes(`Node facts: missing; ${String(download?.source)} failed (${String(download?.reason)})`), lines.join('\n'));
  assert.ok(lines.includes('source failed: shared (folder_missing)'), lines.join('\n'));
  assert.ok(lines.includes('exceptions that ended: repo/old'));
  assert.ok(lines.includes('drafts that wait for approval: okf/atlas/drafts/next.md'));
  assert.ok(lines.includes(`changes that wait for approval, while the committed version applies: ${LOGGER_FILE}`));
});

test('the facts are being downloaded, turned off by the person, or not there', async (t) => {
  const building = await hosted(t, { seeded: false, host: { fetch: hangs } });
  await building.send('tell', { id: 'start', kind: 'session_start', session: building.session('s1') }, 'hook');
  assert.equal((await building.status()).rules?.facts?.state, 'building');

  const off = await hosted(t, { host: { config: { providers: { disabled: ['nodejs-api-data'] } } } });
  assert.equal((await off.status()).rules?.facts?.state, 'off');

  const absent = await hosted(t, { seeded: false });
  const guide = await absent.status();
  assert.deepEqual(guide.rules?.facts, { state: 'missing', read_at: null, failed: [] });
  assert.ok(guideLines(guide).includes('Node facts: missing, none has been downloaded'));
  assert.equal(fs.existsSync(catalogFile(path.join(path.dirname(absent.stateDir), 'cache'))), false, 'status writes no catalog');
});

test('an exception whose fact changed is listed once a judgement saw it', async (t) => {
  const front = `x-atlas-exception: { rule: atlas/experimental-api, api: "node:widgets#frobnicate", fact-sha256: "${'0'.repeat(64)}" }`;
  const world = await hosted(t, { files: { ...SOURCES, 'okf/atlas/exceptions/frobnicate.md': concept('Rule Exception', front) } });
  assert.deepEqual((await world.status()).rules?.review, []);
  const edit = { id: 'e1', kind: 'before_action', action: 'write', paths: ['src/a.ts'], proposed_content: USES, session: world.session('s1') };
  assert.equal((await world.send('tell', edit, 'hook')).ok, true);
  assert.deepEqual((await world.status()).rules?.review, ['repo/frobnicate']);
});

test('an indexed repository carries the rules part in atlas_status too', async (t) => {
  const world = await hosted(t);
  assert.equal((await world.send('build', { repo: world.root }, 'cli')).ok, true);
  assert.equal((await world.status()).rules?.facts?.state, 'ready');
});

// ---------------------------------------------------------------------------------------------
// What a session is told of the rules (D-37).

const OLDER = '9.8.0-test';
const NOTICE = /^With this Atlas version, (\d+) rules can stop an edit in this repository\. `gsd-atlas rules lower <rule>` makes a rule only recommend\.$/m;

type Hosted = Awaited<ReturnType<typeof hosted>>;

/** The context a session gets as a hook event of `kind`. */
async function contextOf(world: Hosted, id: string, kind = 'session_start', delivered?: Promise<boolean>): Promise<string> {
  const reply = await world.send('tell', { id: `${id}-${kind}`, kind, session: world.session(id) }, 'hook', delivered);
  assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
  return (reply.data as { context?: string }).context ?? '';
}

test('the notice is given once, when the facts are there', async (t) => {
  const world = await hosted(t, { confirmedBy: OLDER, seeded: false, files: { ...SOURCES, [LOGGER_FILE]: concept('Governed Rule', LOGGER_FRONT) } });
  const early = await contextOf(world, 's1');
  assert.doesNotMatch(early, NOTICE);
  assert.match(early, /^Node facts: missing\./m);

  await world.seed();
  const told = await contextOf(world, 's2');
  assert.equal(NOTICE.exec(told)?.[1], String(BUILT_IN + 1), told);
  assert.doesNotMatch(told, /^Node facts:/m);
  assert.doesNotMatch(await contextOf(world, 's3'), NOTICE);
  await world.restart();
  assert.doesNotMatch(await contextOf(world, 's4'), NOTICE);
});

test('a notice whose reply was lost is given again, and two replies on their way carry it once', async (t) => {
  const world = await hosted(t, { confirmedBy: OLDER });
  let lose: (delivered: boolean) => void = () => {};
  const lost = new Promise<boolean>((resolve) => {
    lose = resolve;
  });
  assert.match(await contextOf(world, 's1', 'session_start', lost), NOTICE);
  assert.doesNotMatch(await contextOf(world, 's2'), NOTICE, 'the first one may still arrive');
  lose(false);
  await lost;
  assert.match(await contextOf(world, 's3'), NOTICE);
  assert.doesNotMatch(await contextOf(world, 's4'), NOTICE);
});

test('a profile confirmed by this version brings no notice, also after an upgrade', async (t) => {
  const current = await hosted(t);
  assert.doesNotMatch(await contextOf(current, 's1'), NOTICE);
  // The same state directory under a later version.
  const later = await hosted(t, { host: { version: '10.0.0-test', stateDir: current.stateDir } });
  assert.match(await contextOf(later, 's1'), NOTICE, 'another repository has its own notice');
});

test('a session is told the open breaks, what cannot be read, and the same before compaction', async (t) => {
  const files = { ...SOURCES, [LOGGER_FILE]: concept('Governed Rule', LOGGER_FRONT), 'okf/atlas/rules/one.md': BROKEN };
  const world = await hosted(t, { files });
  const command = { action: 'command', session: world.session('s1') };
  const before = await world.send('tell', { id: 'c1', kind: 'before_action', ...command }, 'hook');
  assert.equal(before.ok, true, JSON.stringify(before.diagnostics));
  world.write('src/a.ts', "import log from 'invented-logger';\nlog('hello');\n");
  assert.equal((await world.send('tell', { id: 'c1', kind: 'after_action', ...command }, 'hook')).ok, true);

  const told = await contextOf(world, 's1');
  assert.match(told, /^Breaks to correct:\n- repo\/logger in src\/a\.ts: invented-logger$/m);
  assert.match(told, /^Rules: 1 rule file cannot be read\. `gsd-atlas status` shows them\.$/m);
  assert.doesNotMatch(told, /one\.md|Use the team/, 'no repository text');
  assert.equal(await contextOf(world, 's1', 'before_compaction'), told);
});

test('without a profile a session is told of unreadable files and no notice', async (t) => {
  const world = await hosted(t, { confirmedBy: false, files: { ...SOURCES, 'okf/atlas/rules/one.md': BROKEN } });
  const told = await contextOf(world, 's1');
  assert.match(told, /^Rules: 1 rule file cannot be read\./m);
  assert.doesNotMatch(told, /Rules now block|^Node facts:/m);
});

// ---------------------------------------------------------------------------------------------
// Which agent host was ever heard (D-32).

/** A session start of `surface`, as the given caller tells it. */
async function heard(world: Hosted, surface: string, id: string, origin: HostOrigin = 'hook'): Promise<void> {
  const reply = await world.send('tell', { id, kind: 'session_start', session: world.session(id, surface) }, origin);
  assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
}

test('Codex is not seen yet until its first hook call', async (t) => {
  const world = await hosted(t, { confirmedBy: false });
  const before = await world.status();
  assert.deepEqual(before.surfaces, { claude_code: { last_seen: null }, codex: { last_seen: null } });
  assert.ok(guideLines(before).includes('Codex: not seen yet; it runs a new hook only after it is trusted with /hooks'));
  assert.ok(guideLines(before).includes('Claude Code: not seen yet'));
  assert.equal(fs.existsSync(path.join(world.stateDir, 'guide')), false, 'status makes no ledger');

  await heard(world, CODEX_SURFACE, 's1');
  const after = await world.status();
  const seen = after.surfaces?.codex.last_seen ?? '';
  assert.ok(Math.abs(Date.parse(seen) - Date.now()) < 60_000, seen);
  assert.equal(after.surfaces?.claude_code.last_seen, null);
  assert.ok(guideLines(after).includes(`Codex: last seen ${seen}`));

  await world.restart();
  assert.equal((await world.status()).surfaces?.codex.last_seen, seen);
  await heard(world, CLAUDE_CODE_SURFACE, 's2');
  const both = await world.status();
  assert.deepEqual([both.surfaces?.codex.last_seen, typeof both.surfaces?.claude_code.last_seen], [seen, 'string']);
});

test('only a hook marks an agent host, also with an event already answered', async (t) => {
  const world = await hosted(t, { confirmedBy: false });
  const edit = { id: 'e1', kind: 'before_action', action: 'write', paths: ['src/a.ts'], proposed_content: PLAIN, session: world.session('s1', CODEX_SURFACE) };
  assert.equal((await world.send('tell', edit, 'mcp')).ok, true);
  assert.equal((await world.send('tell', edit, 'cli')).ok, true);
  await heard(world, CLAUDE_CODE_SURFACE, 's2', 'mcp');
  assert.deepEqual((await world.status()).surfaces, { claude_code: { last_seen: null }, codex: { last_seen: null } });

  assert.equal((await world.send('tell', edit, 'hook')).ok, true);
  assert.equal(typeof (await world.status()).surfaces?.codex.last_seen, 'string');
});

test('the mark is written at most once a minute, and a ledger that cannot write it changes no verdict', async (t) => {
  const made = await createTempGitRepo({ runner: setupRunner, world: { committed: SOURCES } });
  t.after(() => made.cleanup());
  const root = made.dir;
  const tree = createSourceTree({ runner: createRealRunner(), repoDir: root, envOverlay: made.envOverlay });
  const state = makeTempDir();
  t.after(() => state.cleanup());
  let now = Date.parse('2026-12-23T10:00:00.000Z');
  const marked: string[] = [];
  let broken = false;
  const guide = composeGuide({
    stateDir: state.path,
    clock: { ...systemClock, now: () => now },
    cwd: root,
    query: () => Promise.reject(new Error('not asked')),
    resolveRepo: (directory) => resolveRepository({ repo: directory }, root, () => tree),
    freshness: () => Promise.resolve('fresh'),
    openLedger: async (options) => {
      const ledger = await openLedger(options);
      return {
        ...ledger,
        markSurface(surface) {
          if (broken) throw new Error('disk is full');
          marked.push(surface);
          ledger.markSurface(surface);
        },
      };
    },
  });
  t.after(() => guide.close());
  const tell = (id: string, surface: string) =>
    guide.tell(
      { protocol: PROTOCOL_VERSION, kind: 'tell', args: { id, kind: 'session_start', session: { surface, session_id: id, caller: 'agent', worktree: root } } },
      { origin: 'hook', allowBuild: false },
    );

  await tell('s1', CODEX_SURFACE);
  now += 59_000;
  await tell('s2', CODEX_SURFACE);
  await tell('s3', CLAUDE_CODE_SURFACE);
  await tell('s4', 'another-surface');
  now += 1_000;
  const written = await tell('s5', CODEX_SURFACE);
  assert.deepEqual(marked, [CODEX_SURFACE, CLAUDE_CODE_SURFACE, CODEX_SURFACE]);

  broken = true;
  now += 60_000;
  const unwritten = await tell('s6', CODEX_SURFACE);
  assert.deepEqual([unwritten.ok, unwritten.data], [true, written.data]);
});
