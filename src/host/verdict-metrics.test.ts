// From a judgement to counts (MEAS-01, D-22). Every path, symbol and rule name here is invented.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { TestContext } from 'node:test';

import { allowAll, createRealRunner } from '../command-runner/index.ts';
import { catalogFile, openCatalog } from '../fact-store/index.ts';
import { PROTOCOL_VERSION, systemClock } from '../facts/index.ts';
import type { Envelope } from '../facts/index.ts';
import { UNCHECKED_REASONS } from '../guide/index.ts';
import type { Verdict } from '../guide/index.ts';
import { UNCHECKED_CODES, VERDICT_MOMENTS } from '../metrics/index.ts';
import { guideLines } from '../query/index.ts';
import type { GuideStatus } from '../query/index.ts';
import { RULE_IDS, confirmProfile, createRepositoryWriter, previewConfirm } from '../rulebook/index.ts';
import { parseNodeApi } from '../sdk/index.ts';
import { createSourceTree } from '../source-tree/index.ts';
import { FakeClock, makeTempDir } from '../test-kit/index.ts';
import { makeWorld, storeIdOf, writeFiles } from './harness.test.ts';
import type { HostOptions, HostOrigin } from './index.ts';
import { projectFs } from './profile.ts';
import { createVerdictMetrics, familyOf, momentOf } from './verdict-metrics.ts';
import type { CheckCounted, VerdictMetrics, VerdictMetricsOptions } from './verdict-metrics.ts';

const NOW = Date.parse('2026-12-23T12:00:00.000Z');
const WINDOW = { since: NOW - 86_400_000, until: NOW + 86_400_000 };
const repository = (storeId: string) => ({ identity: { storeId } });
const REPO = repository('0123456789abcdef');

function world(t: TestContext, options: Partial<VerdictMetricsOptions> = {}) {
  const dirs = makeTempDir();
  t.after(() => dirs.cleanup());
  const stateDir = path.join(dirs.path, 'state');
  const metrics = createVerdictMetrics({ stateDir, enabled: true, clock: new FakeClock(NOW), ...options });
  t.after(() => metrics.close());
  return { dirs, stateDir, metrics };
}

const profile = { status: 'confirmed', advising_only: false } as const;
const proceed = (extra: Record<string, unknown> = {}): Verdict => ({ kind: 'proceed', profile, ...extra }) as Verdict;
const broken = (id: string) => ({
  rule: { id, title: 'Use the invented team module', source: 'okf/atlas/rules/invented-handshake.md' },
  approved_way: { text: 'Call quietHandshake instead.' },
  facts: [{ statement: 'launchCodes is banned', citation: { source: 'okf/atlas/rules/invented-handshake.md' } }],
  path: 'src/very-secret-file.ts',
  key: 'launchCodes',
});
const redirect = (id: string, extra: Record<string, unknown> = {}): Verdict => ({ kind: 'redirect', profile, ...broken(id), ...extra }) as Verdict;
const passed = (extra: Partial<CheckCounted> = {}): CheckCounted => ({ moment: 'commit', verdict: 'proceed', unchecked: [], breaks: [], advice: [], ...extra });

const countsOf = async (metrics: VerdictMetrics, repo = REPO) => (await metrics.report(repo, WINDOW)).rules;

describe('rules that were followed', () => {
  test('a clean edit is followed the first time, once per family that applied', async (t) => {
    const { metrics } = world(t);
    const checked = ['atlas/api-availability', 'repo/invented-handshake', 'repo/invented-second'];
    metrics.told(REPO, 'before_edit', proceed({ checked: 3 }), { checked });
    const rules = await countsOf(metrics);
    assert.deepEqual(rules.findings, { api_availability: { followed_first_time: 1 }, authored: { followed_first_time: 1 } });
    assert.deepEqual(rules.verdicts, { before_edit: { proceed: 1 } });
  });

  test('a redirect and then a clean edit is followed after a redirect, once', async (t) => {
    const { metrics } = world(t);
    const checked = ['atlas/deprecated-api'];
    metrics.told(REPO, 'before_edit', redirect('atlas/deprecated-api'), { checked });
    metrics.told(REPO, 'before_edit', proceed(), { checked, before: { open: checked, counted: [] } });
    metrics.told(REPO, 'before_edit', proceed(), { checked, before: { open: [], counted: checked } });
    const rules = await countsOf(metrics);
    assert.deepEqual(rules.findings, { deprecated_api: { followed_after_redirect: 1 } });
    assert.deepEqual(rules.verdicts, { before_edit: { redirect: 1, proceed: 2 } });
  });

  test('a break that only advises, and what a command or a Stop found, is not counted as followed', async (t) => {
    const { metrics } = world(t);
    metrics.told(REPO, 'before_edit', proceed({ advice: [broken('repo/invented-handshake')] }), { checked: ['repo/invented-handshake'] });
    metrics.told(REPO, 'after_command', proceed(), { checked: ['atlas/experimental-api'] });
    metrics.told(REPO, 'stop', proceed(), { checked: ['atlas/experimental-api'] });
    assert.deepEqual((await countsOf(metrics)).findings, {});
  });
});

describe('checks and the person', () => {
  test('a commit check with a break counts each family that reached a commit, and a check elsewhere does not', async (t) => {
    const { metrics } = world(t);
    const breaks = ['atlas/api-availability', 'atlas/api-availability', 'shared/invented-hush'];
    metrics.committed(REPO, passed({ verdict: 'redirect', breaks, advice: ['repo/invented-handshake'] }));
    metrics.committed(REPO, passed({ moment: 'ci', verdict: 'redirect', breaks }));
    metrics.committed(REPO, passed({ moment: 'asked', advice: ['repo/invented-handshake'] }));
    const rules = await countsOf(metrics);
    assert.deepEqual(rules.findings, { api_availability: { reached_commit: 1 }, shared: { reached_commit: 1 } });
    assert.deepEqual(rules.verdicts, { commit: { redirect: 1 }, ci: { redirect: 1 }, asked: { proceed: 1 } });
  });

  test('the same staged content checked twice is counted once, also by the next host', async (t) => {
    const { metrics, stateDir } = world(t);
    const staged = passed({ verdict: 'redirect', breaks: ['atlas/experimental-api'], content: 'a'.repeat(64) });
    metrics.committed(REPO, staged);
    metrics.committed(REPO, staged);
    await metrics.close();
    const next = createVerdictMetrics({ stateDir, enabled: true, clock: new FakeClock(NOW) });
    t.after(() => next.close());
    next.committed(REPO, staged);
    next.committed(REPO, { ...staged, content: 'b'.repeat(64) });
    const rules = await countsOf(next);
    assert.deepEqual(rules.findings, { experimental_api: { reached_commit: 2 } });
    assert.deepEqual(rules.verdicts, { commit: { redirect: 2 } });
  });

  test("a person's allowance and unchanged advice are two counts", async (t) => {
    const { metrics } = world(t);
    metrics.overruled(REPO, 'allow', familyOf('atlas/api-availability'));
    metrics.overruled(REPO, 'lower', familyOf('atlas/deprecated-api'));
    metrics.overruled(REPO, 'allow', familyOf('not/a-rule'));
    metrics.committed(REPO, passed({ advice: ['atlas/api-availability'] }));
    assert.deepEqual((await countsOf(metrics)).findings, {
      api_availability: { person_allowed: 1, advice_committed_unchanged: 1 },
      deprecated_api: { rule_lowered: 1 },
    });
  });
});

describe('the closed vocabulary', () => {
  test('every moment of a verdict has its count', async (t) => {
    const { metrics } = world(t);
    assert.deepEqual([momentOf('before'), momentOf('after'), momentOf('stop')], ['before_edit', 'after_command', 'stop']);
    for (const moment of ['before', 'after', 'stop'] as const) metrics.told(REPO, momentOf(moment), proceed(), { checked: [] });
    for (const moment of ['commit', 'ci', 'asked'] as const) metrics.committed(REPO, passed({ moment }));
    assert.deepEqual(Object.keys((await countsOf(metrics)).verdicts).sort(), [...VERDICT_MOMENTS].sort());
  });

  test('every published unchecked reason can be counted', async (t) => {
    const { metrics } = world(t);
    assert.deepEqual([...UNCHECKED_REASONS].sort(), [...UNCHECKED_CODES].sort());
    assert.ok((UNCHECKED_CODES as readonly string[]).includes('linter_config_not_committed'));
    const unchecked = UNCHECKED_REASONS.map((reason) => ({ rule_id: 'repo/invented-handshake', reason }));
    metrics.told(REPO, 'before_edit', proceed({ unchecked: [...unchecked, { rule_id: 'repo', reason: 'an invented reason' }] }), { checked: [] });
    metrics.committed(REPO, passed({ unchecked: [{ reason: 'parse_failed' }, { reason: 'parse_failed' }] }));
    const counted = Object.fromEntries(UNCHECKED_REASONS.map((reason) => [reason, reason === 'parse_failed' ? 3 : 1]));
    assert.deepEqual((await countsOf(metrics)).unchecked, counted);
  });

  test('every built-in rule has a family of its own, and a hand-written rule is authored or shared', () => {
    const families = RULE_IDS.map((id) => familyOf(id));
    assert.equal(new Set(families).size, RULE_IDS.length);
    assert.equal(families.includes(undefined), false);
    assert.deepEqual([familyOf('repo/invented-handshake'), familyOf('shared/invented-hush')], ['authored', 'shared']);
    assert.deepEqual([familyOf('atlas/invented'), familyOf('constructor')], [undefined, undefined]);
  });

  test('no path, symbol or rule name is in the file', async (t) => {
    const { metrics, stateDir } = world(t);
    const ids = ['repo/invented-handshake', 'shared/invented-hush', 'atlas/invented-family'];
    const unchecked = [{ rule_id: ids[0], reason: 'launchCodes' }];
    metrics.told(REPO, 'before_edit', proceed({ unchecked }), { checked: ids, before: { open: ids, counted: [] } });
    metrics.told(REPO, 'after_command', redirect('repo/invented-handshake'), { checked: ids });
    metrics.committed(REPO, passed({ verdict: 'redirect', breaks: ids, content: 'c'.repeat(64) }));
    metrics.committed(REPO, passed({ advice: ids }));
    assert.notDeepEqual((await countsOf(metrics)).findings, {});
    await metrics.close();
    const directory = path.join(stateDir, 'guide', 'metrics');
    const files = fs.readdirSync(directory);
    assert.ok(files.includes(`${REPO.identity.storeId}.db`), files.join(' '));
    for (const file of files) {
      const bytes = fs.readFileSync(path.join(directory, file));
      for (const private_ of ['very-secret-file', 'launchCodes', 'quietHandshake', 'invented-handshake', 'invented-hush', 'invented-family']) {
        assert.equal(bytes.includes(private_), false, `${file} holds ${private_}`);
      }
    }
  });
});

describe('when nothing can be recorded', () => {
  const count = (metrics: VerdictMetrics): void => {
    metrics.told(REPO, 'before_edit', proceed(), { checked: ['atlas/api-availability'] });
    metrics.committed(REPO, passed({ content: 'd'.repeat(64) }));
    metrics.overruled(REPO, 'allow', 'authored');
  };

  test('a folder that cannot be written raises nothing, and the report says recording is off', async (t) => {
    const dirs = makeTempDir();
    t.after(() => dirs.cleanup());
    const stateDir = path.join(dirs.path, 'a-file');
    fs.writeFileSync(stateDir, 'not a folder');
    const { metrics } = world(t, { stateDir });
    count(metrics);
    const report = await metrics.report(REPO, WINDOW);
    assert.deepEqual([report.recording, report.reason, report.rules.verdicts], [false, 'open_failed', {}]);
    await metrics.close();
  });

  test('metrics turned off writes nothing and says so, and so does a host with no state folder', async (t) => {
    for (const [options, reason] of [[{ enabled: false }, 'disabled'], [{ stateDir: undefined }, 'no_state_folder']] as const) {
      const { metrics, stateDir } = world(t, options);
      count(metrics);
      const report = await metrics.report(REPO, WINDOW);
      assert.deepEqual([report.recording, report.reason, report.rules.findings], [false, reason, {}]);
      await metrics.close();
      assert.equal(fs.existsSync(stateDir), false);
    }
  });

  test('a full queue drops counts without an error, and the report says so', async (t) => {
    const { metrics } = world(t, { queueMax: 1 });
    count(metrics);
    const report = await metrics.report(REPO, WINDOW);
    assert.deepEqual([report.recording, report.reason], [false, 'queue_full']);
  });

  test('a count is queued, not written, while the caller goes on, and closing writes it', async (t) => {
    const { metrics, stateDir } = world(t);
    count(metrics);
    assert.equal(fs.existsSync(path.join(stateDir, 'guide', 'metrics')), false, 'nothing is opened before the caller goes on');
    await metrics.close();
    count(metrics);
    const next = createVerdictMetrics({ stateDir, enabled: true, clock: new FakeClock(NOW) });
    t.after(() => next.close());
    assert.deepEqual((await countsOf(next)).verdicts, { before_edit: { proceed: 1 }, commit: { proceed: 1 } });
  });

  test('every repository has a file of its own, with more of them than are open at once', async (t) => {
    const { metrics } = world(t);
    const repos = Array.from({ length: 11 }, (_, index) => repository(`00000000000000${String(index).padStart(2, '0')}`));
    for (const repo of [...repos, ...repos]) metrics.overruled(repo, 'allow', 'authored');
    for (const repo of repos) assert.deepEqual((await countsOf(metrics, repo)).findings, { authored: { person_allowed: 2 } });
  });
});

// ---------------------------------------------------------------------------------------------
// Through the Host: real rule files, a real repository and an invented Node module.

const VERSION = '9.9.9-test';
const BUILTIN_MODULES = path.join(import.meta.dirname, '..', '..', 'modules');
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

async function hosted(t: TestContext, host: Partial<HostOptions> = {}) {
  const dirs = makeTempDir();
  t.after(() => dirs.cleanup());
  const cacheRoot = path.join(dirs.path, 'cache');
  const userDir = path.join(dirs.path, 'user');
  const stateDir = path.join(dirs.path, 'state');
  const made = await makeWorld(t, {
    files: SOURCES,
    host: {
      cacheRoot,
      userDir,
      stateDir,
      version: VERSION,
      hostStart: { record: { pid: 7, build: VERSION, started_at: '2026-12-23T10:00:00.000Z' }, previous: undefined },
      roots: { repoRoot: userDir, userDir, builtinDir: BUILTIN_MODULES, npmRoots: [] },
      // A case changes files the moment its command is let go, and a busy machine must not decide what is checked.
      diffDeadlineMs: 60_000,
      diffBeforeWaitMs: 60_000,
      ...host,
    },
  });
  const root = made.repo.dir;

  const catalog = await openCatalog({ file: catalogFile(cacheRoot) });
  const parsed = parseNodeApi(WIDGETS, { version: '24.99.0', sourceUrl: 'https://docs.example.invalid/api/widgets.json', readAt: '2026-12-23T00:00:00.000Z' });
  assert.ok(!('error' in parsed), JSON.stringify(parsed));
  catalog.replaceSdk(parsed.sdk, parsed.symbols);
  catalog.close();

  const project = { fs: projectFs({ tree: createSourceTree({ runner: createRealRunner(), repoDir: root }), worktree: root }), root: '', edits: {} };
  const preview = await previewConfirm(project);
  assert.ok(preview.ok, 'the preview is made');
  const confirmed = await confirmProfile({
    ...project,
    writer: createRepositoryWriter(root),
    previewSha256: preview.sha256,
    humanId: 'reviewer',
    origin: 'cli',
    clock: { now: () => NOW },
    version: VERSION,
  });
  assert.equal(confirmed.ok, true);

  const session = { surface: 'claude-code', session_id: 'session-1', caller: 'agent', worktree: root } as const;
  const send = (kind: string, args: unknown, origin: HostOrigin = 'hook'): Promise<Envelope> =>
    made.host.handle({ protocol: PROTOCOL_VERSION, kind, args }, { origin, allowBuild: false });
  const tell = async (event: object): Promise<{ readonly kind: string }> => {
    const reply = await send('tell', { session, ...event });
    assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
    return reply.data as { kind: string };
  };
  const guide = async (since?: string): Promise<GuideStatus> => {
    const reply = await send('status', { repo: root, ...(since === undefined ? {} : { since }) }, 'cli');
    const found = (reply as { guide?: GuideStatus }).guide ?? (reply.data as { guide?: GuideStatus } | null)?.guide;
    assert.ok(found !== undefined, JSON.stringify(reply.diagnostics));
    return found;
  };
  return {
    root,
    stateDir,
    made,
    send,
    tell,
    guide,
    counts: async (since?: string) => {
      const { counts } = await guide(since);
      assert.ok(counts !== undefined);
      return counts;
    },
    write: (file: string, text: string) => writeFiles(root, { [file]: text }),
    edit: (id: string, file: string, content: string) => tell({ id, kind: 'before_action', action: 'write', paths: [file], proposed_content: content }),
    command: async (id: string, run: () => void) => {
      await tell({ id, kind: 'before_action', action: 'command' });
      run();
      return tell({ id, kind: 'after_action', action: 'command' });
    },
    stop: (id: string) => tell({ id, kind: 'stop' }),
    check: async (args: Record<string, unknown>, origin: HostOrigin = 'cli') => {
      const reply = await send('check', { repo: root, ...args }, origin);
      assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
    },
  };
}

const momentsOf = (verdicts: Readonly<Record<string, Readonly<Record<string, number>>>>): Record<string, number> =>
  Object.fromEntries(Object.entries(verdicts).map(([moment, kinds]) => [moment, Object.values(kinds).reduce((sum, count) => sum + count, 0)]));

describe('through the Host', () => {
  test('one session gives one count per moment', async (t) => {
    const world = await hosted(t);
    assert.equal((await world.edit('e1', 'src/a.ts', USES)).kind, 'redirect');
    assert.equal((await world.edit('e2', 'src/a.ts', `${PLAIN}export const more = 1;\n`)).kind, 'proceed');
    assert.equal((await world.command('c1', () => world.write('src/b.ts', USES))).kind, 'redirect');
    assert.equal((await world.stop('s1')).kind, 'redirect');
    await world.made.repo.git(['add', 'src/b.ts']);
    await world.check({ staged: true, commit_hook: true });

    const counts = await world.counts();
    assert.equal(counts.recording, true);
    assert.deepEqual(counts.verdicts, {
      before_edit: { redirect: 1, proceed: 1 },
      after_command: { redirect: 1 },
      stop: { redirect: 1 },
      commit: { redirect: 1 },
    });
    assert.deepEqual(counts.findings['experimental_api'], { followed_after_redirect: 1, reached_commit: 1 });
    assert.deepEqual(counts.findings['api_availability'], { followed_first_time: 1 });
    const lines = guideLines(await world.guide());
    assert.ok(lines.some((line) => line.startsWith('rule verdicts: before an edit: 1 proceed, 1 redirect; after a command: 1 redirect')), lines.join('\n'));
    assert.ok(lines.some((line) => line.endsWith('1 after a redirect; breaks that reached a commit: 1')), lines.join('\n'));

    // Delivered again, each of these is answered again and counted no more.
    await world.edit('e1', 'src/a.ts', USES);
    await world.edit('e2', 'src/a.ts', `${PLAIN}export const more = 1;\n`);
    await world.tell({ id: 'c1', kind: 'before_action', action: 'command' });
    await world.tell({ id: 'c1', kind: 'after_action', action: 'command' });
    await world.check({ staged: true, commit_hook: true });
    assert.deepEqual(await world.counts(), counts);

    // The same Stop again goes on to an escalation, which is one more count, once.
    assert.equal((await world.stop('s1')).kind, 'escalate');
    await world.stop('s1');
    assert.deepEqual((await world.counts()).verdicts['stop'], { redirect: 1, escalate: 1 });
  });

  test('a check is counted as a commit, in CI or as asked by how it was run', async (t) => {
    const world = await hosted(t);
    await world.check({ staged: true, commit_hook: true });
    await world.check({ base: 'HEAD' });
    await world.check({ staged: true });
    await world.check({ base: 'HEAD' }, 'mcp');
    await world.check({ staged: true, commit_hook: true }, 'mcp');
    const asked = await world.send('ask', { worktree: world.root, intent: 'check' }, 'mcp');
    assert.equal(asked.ok, true, JSON.stringify(asked.diagnostics));
    assert.deepEqual(momentsOf((await world.counts()).verdicts), { commit: 1, ci: 1, asked: 4 });
  });

  test('a rule followed at once, again in a later edit, and in a window that --since names', async (t) => {
    const world = await hosted(t);
    await world.edit('e1', 'src/a.ts', `${PLAIN}export const one = 1;\n`);
    await world.edit('e2', 'src/a.ts', `${PLAIN}export const two = 2;\n`);
    assert.deepEqual((await world.counts('1h')).findings['experimental_api'], { followed_first_time: 2 });
  });

  test("an indexed repository's report holds the counts, and --since bounds them", async (t) => {
    const world = await hosted(t);
    assert.equal((await world.send('build', { repo: world.root }, 'cli')).ok, true);
    await world.edit('e1', 'src/a.ts', USES);
    const panels = async (reply: Envelope) => reply.data as { report: { rules: { verdicts: object } }; guide: GuideStatus };
    const { report, guide } = await panels(await world.send('status', { repo: world.root }, 'cli'));
    assert.deepEqual(report.rules.verdicts, { before_edit: { redirect: 1 } });
    assert.deepEqual(guide.counts?.verdicts, report.rules.verdicts);

    // Three days later, on a new host over the same state.
    await world.made.host.close();
    const later = world.made.anotherHost({ clock: { ...systemClock, now: () => Date.now() + 3 * 86_400_000 } });
    const counted = async (since: string) => {
      const context = { origin: 'cli', allowBuild: false } as const;
      return (await panels(await later.handle({ protocol: PROTOCOL_VERSION, kind: 'status', args: { repo: world.root, since } }, context))).report.rules.verdicts;
    };
    assert.deepEqual(await counted('1h'), {});
    assert.deepEqual(await counted('7d'), { before_edit: { redirect: 1 } });
  });

  test('what a person allows, lowers or approves is counted as overruled', async (t) => {
    const world = await hosted(t);
    const apply = async (change: Record<string, unknown>): Promise<void> => {
      const preview = await world.send('rules_preview', { repo: world.root, change }, 'cli');
      assert.equal(preview.ok, true, JSON.stringify(preview.diagnostics));
      const { sha256 } = preview.data as { sha256: string };
      const applied = await world.send('rules_apply', { repo: world.root, change, sha256, human_id: 'reviewer' }, 'cli');
      assert.equal(applied.ok, true, JSON.stringify(applied.diagnostics));
    };
    await apply({ op: 'allow', rule: 'atlas/experimental-api', api: 'node:widgets#frobnicate', reason: 'Kept until the rewrite.' });
    await apply({ op: 'lower', rule: 'atlas/deprecated-api', reason: 'Too much at once.' });
    const draft = 'okf/atlas/drafts/exceptions/invented-wait.md';
    world.write(
      draft,
      '---\ntype: Rule Exception\nstatus: draft\ngenerated: { by: "agent:test-agent", at: "2026-01-01T00:00:00Z" }\nx-atlas-exception: { rule: atlas/api-availability, api: "node:widgets#frobnicate" }\n---\nA reason.\n',
    );
    await apply({ op: 'approve', path: draft });
    const { findings } = await world.counts();
    assert.deepEqual(findings, {
      experimental_api: { person_allowed: 1 },
      deprecated_api: { rule_lowered: 1 },
      api_availability: { person_allowed: 1 },
    });
  });

  test('a locked metrics file changes no verdict', async (t) => {
    const world = await hosted(t);
    assert.equal((await world.edit('e1', 'src/a.ts', `${PLAIN}export const one = 1;\n`)).kind, 'proceed');
    assert.deepEqual(momentsOf((await world.counts()).verdicts), { before_edit: 1 });

    // Another process holds the file for writing.
    const dirs = makeTempDir();
    const at = (name: string): string => path.join(dirs.path, name);
    fs.writeFileSync(
      at('lock.cjs'),
      [
        "const { DatabaseSync } = require('node:sqlite');",
        "const fs = require('node:fs');",
        'const [file, ready, release] = process.argv.slice(2);',
        'const db = new DatabaseSync(file);',
        "db.exec('BEGIN EXCLUSIVE');",
        "fs.writeFileSync(ready, '');",
        'const wait = setInterval(() => { if (fs.existsSync(release)) { clearInterval(wait); db.close(); } }, 20);',
        '',
      ].join('\n'),
    );
    const file = path.join(world.stateDir, 'guide', 'metrics', `${await storeIdOf(world.made.repo)}.db`);
    const holder = createRealRunner({ decide: allowAll }).run({
      executable: process.execPath,
      args: [at('lock.cjs'), file, at('ready'), at('release')],
      cwd: dirs.path,
      timeoutMs: 60_000,
    });
    let ended = false;
    void holder.then(() => {
      ended = true;
    });
    t.after(async () => {
      fs.writeFileSync(at('release'), '');
      await holder;
      dirs.cleanup();
    });
    while (!fs.existsSync(at('ready')) && !ended) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.ok(fs.existsSync(at('ready')), 'the other process holds the file');

    assert.equal((await world.edit('e2', 'src/a.ts', USES)).kind, 'redirect');
    assert.equal((await world.edit('e3', 'src/b.ts', `${PLAIN}export const two = 2;\n`)).kind, 'proceed');
    assert.deepEqual(momentsOf((await world.counts()).verdicts), { before_edit: 1 }, 'what waits is not written yet');

    fs.writeFileSync(at('release'), '');
    await holder;
    assert.deepEqual(momentsOf((await world.counts()).verdicts), { before_edit: 3 });
  });

  test('closing the host writes what is queued', async (t) => {
    const world = await hosted(t);
    await world.edit('e1', 'src/a.ts', USES);
    await world.made.host.close();
    const next = createVerdictMetrics({ stateDir: world.stateDir, enabled: true, clock: new FakeClock(Date.now()) });
    t.after(() => next.close());
    const { rules } = await next.report({ identity: { storeId: await storeIdOf(world.made.repo) } }, { since: 0, until: Date.now() + 3_600_000 });
    assert.deepEqual(rules.verdicts, { before_edit: { redirect: 1 } });
  });

  test('with metrics turned off the verdicts are the same, and nothing is written', async (t) => {
    const world = await hosted(t, { metrics: false });
    assert.equal((await world.edit('e1', 'src/a.ts', USES)).kind, 'redirect');
    const counts = await world.counts();
    assert.deepEqual([counts.recording, counts.reason, counts.verdicts], [false, 'disabled', {}]);
    assert.equal(fs.existsSync(path.join(world.stateDir, 'guide', 'metrics')), false);
  });

  test('asking for the status of a repository nothing was counted for writes no file', async (t) => {
    const world = await hosted(t);
    const counts = await world.counts();
    assert.deepEqual([counts.recording, counts.verdicts], [true, {}]);
    assert.equal(fs.existsSync(path.join(world.stateDir, 'guide', 'metrics')), false);
    assert.ok(guideLines(await world.guide()).includes('rule counts: none yet'));
  });
});
