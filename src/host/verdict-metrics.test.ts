// From a judgement to counts (MEAS-01, D-22). Every path, symbol and rule name here is invented.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { TestContext } from 'node:test';

import { UNCHECKED_REASONS } from '../guide/index.ts';
import type { Verdict } from '../guide/index.ts';
import { UNCHECKED_CODES, VERDICT_MOMENTS } from '../metrics/index.ts';
import { RULE_IDS } from '../rulebook/index.ts';
import { FakeClock, makeTempDir } from '../test-kit/index.ts';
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
