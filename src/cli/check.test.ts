/**
 * `gsd-atlas check` (GUIDE-13, RULE-06; D-10, D-11, D-13, D-14): what it asks the Host, what a person reads and what a
 * script gets as the exit code. The client is a fake with replies shaped as the Host sends them. Every rule, module, path
 * and id is made up.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import { PROTOCOL_VERSION } from '../host-client/index.ts';
import type { Diagnostic, Envelope, HostClient, Request } from '../host-client/index.ts';
import { makeTempDir } from '../test-kit/index.ts';
import { brokenOffExit } from './exit.ts';
import { runCli } from './index.ts';

const WORK = path.resolve('some', 'work');
const BASE = 'a'.repeat(40);

const failure = (code: string, message = 'the made-up reason'): Envelope => ({
  schema: 'gsd-atlas.error/1',
  ok: false,
  data: null,
  diagnostics: [{ code, severity: 'error', message } satisfies Diagnostic],
});

const RULE = { id: 'atlas/experimental-api', title: 'No experimental API', source: 'a built-in rule of gsd-atlas', status: 'stable' };
const FACT = {
  statement: 'node:widgets#frobnicate is experimental',
  citation: { source: 'doc/api/widgets.md', url: 'https://docs.example.invalid/api/widgets.json', read_at: '2026-01-01', read_at_version: '24.99.0' },
};
const aBreak = (over: Record<string, unknown> = {}) => ({
  rule: RULE,
  approved_way: { text: 'Call the stable function.' },
  facts: [FACT],
  path: 'src/a.js',
  key: 'node:widgets#frobnicate',
  ...over,
});

const CONFIRMED = { status: 'confirmed', advising_only: false };
const UNCONFIRMED = { status: 'unconfirmed', advising_only: true };
const proceed = (over: Record<string, unknown> = {}) => ({ kind: 'proceed', checked: 1, profile: CONFIRMED, ...over });
const redirect = (over: Record<string, unknown> = {}) => ({ kind: 'redirect', ...aBreak(), checked: 1, profile: CONFIRMED, ...over });

/** The data of a check's reply: by default one rule checked and nothing found. */
const result = (over: Record<string, unknown> = {}) => ({
  outcome: 'checked',
  verdict: proceed(),
  older: { count: 0 },
  checked: 1,
  unchecked: [],
  enforcing: true,
  compared: { base: BASE, files: 1 },
  approvals: [],
  failures: [],
  ...over,
});
const reply = (over: Record<string, unknown> = {}): Envelope => ({ schema: 'gsd-atlas.check/1', ok: true, data: result(over), diagnostics: [] });

const UNCHECKED = [
  { rule_id: 'atlas/deprecated-api', reason: 'typescript_facts_missing' },
  { rule_id: 'atlas/experimental-api', reason: 'sdk_facts_missing' },
  { rule_id: 'atlas/removed-api', reason: 'sdk_facts_missing' },
];
const NOTHING = { outcome: 'nothing_checked', checked: 0, unchecked: UNCHECKED, verdict: proceed({ checked: 0, unchecked: UNCHECKED }) };
const NO_RULE = { outcome: 'no_rule_applies', checked: 0, verdict: proceed({ checked: 0 }) };
const BROKEN = { verdict: redirect() };

interface Ran {
  readonly exit: number;
  readonly out: string;
  readonly err: string;
  readonly requests: readonly Request[];
}

/** Run one command over a fake client that gives `answer`; an `Error` is thrown by the client. */
async function run(argv: readonly string[], answer: Envelope | Error = reply(), env: Record<string, string> = {}, cwd = WORK): Promise<Ran> {
  const requests: Request[] = [];
  const stdout: string[] = [];
  const stderr: string[] = [];
  const client: HostClient = {
    handle(request) {
      requests.push(request);
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
  };
  const exit = await runCli(argv, {
    client,
    version: () => '9.9.9',
    stdout: { write: (text) => stdout.push(text) },
    stderr: { write: (text) => stderr.push(text) },
    cwd,
    init: { home: WORK, cwd: WORK, platform: 'linux', env, mcp: { command: 'node', args: [] }, skillsSource: WORK, claude: () => assert.fail('not used') },
  });
  return { exit, out: stdout.join(''), err: stderr.join(''), requests };
}

const linesOf = (text: string): string[] => text.split('\n').filter((line) => line !== '');
const HOOK = ['check', '--staged', '--commit-hook'];
/** What a terminal does not show as a character: controls, line separators, and format characters such as the bidirectional ones. */
const HIDDEN = /(?!\n)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

describe('gsd-atlas check: the request', () => {
  it('judges the working tree when no mode is given', async () => {
    const { requests } = await run(['check']);
    assert.deepEqual(requests, [{ protocol: PROTOCOL_VERSION, kind: 'check', args: { worktree: true } }]);
  });

  it('sends the base, the absolute rules folder and the older breaks', async (t) => {
    const tmp = makeTempDir();
    t.after(() => tmp.cleanup());
    fs.mkdirSync(path.join(tmp.path, 'team', 'rules'), { recursive: true });
    const { requests } = await run(['check', '--base', 'main', '--rules-dir', 'team/rules', '--older', '--repo', 'demo'], reply(), {}, tmp.path);
    assert.deepEqual(requests[0]?.args, {
      repo: path.join(tmp.path, 'demo'),
      base: 'main',
      rules_dir: path.join(tmp.path, 'team', 'rules'),
      include_older: true,
    });
  });

  it('keeps an absolute rules folder as it is', async (t) => {
    const tmp = makeTempDir();
    t.after(() => tmp.cleanup());
    const { requests } = await run(['check', '--rules-dir', tmp.path]);
    assert.deepEqual(requests[0]?.args, { worktree: true, rules_dir: tmp.path });
  });

  it('refuses a rules folder that is not there or is a file, before any request', async (t) => {
    const tmp = makeTempDir();
    t.after(() => tmp.cleanup());
    fs.writeFileSync(path.join(tmp.path, 'a-file'), 'x');
    for (const folder of ['org-rulse', 'a-file']) {
      for (const argv of [['check', '--base', 'main'], HOOK]) {
        const ran = await run([...argv, '--rules-dir', folder], reply(), {}, tmp.path);
        assert.equal(ran.exit, 1, folder);
        assert.match(ran.err, /--rules-dir is not a folder that can be read/);
        assert.deepEqual(ran.requests, [], folder);
      }
    }
  });

  it('sends the index file of GIT_INDEX_FILE with --staged, and none without the variable', async () => {
    const named = await run(['check', '--staged'], reply(), { GIT_INDEX_FILE: '.git/next-index' });
    assert.deepEqual(named.requests[0]?.args, { staged: true, index_file: path.join(WORK, '.git', 'next-index') });
    const plain = await run(['check', '--staged']);
    assert.deepEqual(plain.requests[0]?.args, { staged: true });
    const unstaged = await run(['check'], reply(), { GIT_INDEX_FILE: '.git/next-index' });
    assert.deepEqual(unstaged.requests[0]?.args, { worktree: true });
  });

  it('a usage error still stops the commit', async () => {
    for (const argv of [
      [...HOOK, '--no-such-flag'],
      ['check', '--commit-hook'],
      ['check', '--staged', '--base', 'main'],
      ['check', '--staged', '--base', 'main', '--commit-hook'],
      [...HOOK, 'extra'],
      ['check', '--base', ''],
      ['check', '--rules-dir', ''],
      [...HOOK, '--path', 'src/a.js'],
    ]) {
      const ran = await run(argv);
      assert.equal(ran.exit, 1, argv.join(' '));
      assert.match(ran.err, /Usage: gsd-atlas/, argv.join(' '));
      assert.doesNotMatch(ran.err, /was not checked/, argv.join(' '));
      assert.deepEqual(ran.requests, [], argv.join(' '));
    }
  });
});

describe('gsd-atlas check: exit codes', () => {
  it('a break gives 4, as a redirect and as an escalation, also beside an unchecked source', async () => {
    assert.equal((await run(['check'], reply(BROKEN))).exit, 4);
    const escalated = { verdict: { ...redirect(), kind: 'escalate' } };
    assert.equal((await run(['check'], reply(escalated))).exit, 4);
    const beside = { verdict: redirect({ unchecked: UNCHECKED }), unchecked: UNCHECKED };
    assert.equal((await run(['check'], reply(beside))).exit, 4);
  });

  it('unchecked rules do not fail a check that checked a rule, and are counted with their reasons', async () => {
    const ran = await run(['check'], reply({ unchecked: UNCHECKED, verdict: proceed({ unchecked: UNCHECKED }) }));
    assert.equal(ran.exit, 0);
    assert.match(ran.out, /^Not checked, 3 rules:$/m);
    assert.match(ran.out, /^ {2}- atlas\/deprecated-api: TypeScript's data is missing \(typescript_facts_missing\)$/m);
    assert.match(ran.out, /^ {2}- atlas\/removed-api: Node's data is missing \(sdk_facts_missing\)$/m);
  });

  it('nothing checked has its own exit code', async () => {
    const ran = await run(['check'], reply(NOTHING));
    assert.equal(ran.exit, 5);
    assert.match(ran.out, /none of the 3 rules that apply could be checked/);
  });

  it('a change no rule applies to passes and says so', async () => {
    const ran = await run(['check'], reply(NO_RULE));
    assert.equal(ran.exit, 0);
    assert.match(linesOf(ran.out).at(-1) ?? '', /No Atlas rule applies to the files of this change/);
  });

  it('an unconfirmed profile passes and says so first', async () => {
    const unconfirmed = { ...NOTHING, enforcing: false, verdict: proceed({ profile: UNCONFIRMED, advice: [aBreak()] }) };
    const ran = await run(['check'], reply(unconfirmed));
    assert.equal(ran.exit, 0);
    assert.match(linesOf(ran.out)[0] ?? '', /^Nothing is enforced until a person confirms .*gsd-atlas profile confirm/);
    assert.match(ran.out, /^Advice, not enforced:$/m);
    assert.match(ran.out, /^Approved way: Call the stable function\.$/m);
    assert.doesNotMatch(ran.out, /Atlas blocked/);
  });

  it('a host or store failure gives 2, a refused request 1 and a busy host 3', async () => {
    assert.equal((await run(['check'], failure('host_unreachable'))).exit, 2);
    assert.equal((await run(['check'], failure('store_unavailable'))).exit, 2);
    assert.equal((await run(['check'], failure('unknown_kind'))).exit, 2);
    assert.equal((await run(['check'], failure('not_a_repo'))).exit, 2);
    assert.equal((await run(['check'], failure('invalid_args'))).exit, 1);
    assert.equal((await run(['check'], failure('busy'))).exit, 3);
    assert.equal((await run(['check'], new Error('the socket broke'))).exit, 2);
    assert.equal((await run(['check'], { schema: 'gsd-atlas.check/1', ok: true, data: { odd: true }, diagnostics: [] })).exit, 2);
  });
});

describe('gsd-atlas check --commit-hook', () => {
  const warned = (ran: Ran): string[] => linesOf(ran.err).filter((line) => line.includes('was not checked'));

  it('stops the commit for a break', async () => {
    const ran = await run(HOOK, reply(BROKEN));
    assert.equal(ran.exit, 4);
    assert.deepEqual(warned(ran), []);
  });

  it('the commit hook lets a failed run through', async () => {
    for (const answer of [
      failure('host_unreachable', 'The resident gsd-atlas host could not be reached'),
      failure('store_unavailable'),
      failure('internal_error'),
      failure('busy', 'the host is busy'),
      new Error('the socket broke'),
      { schema: 'gsd-atlas.check/1', ok: true, data: { odd: true }, diagnostics: [] } satisfies Envelope,
    ]) {
      const ran = await run(HOOK, answer);
      assert.equal(ran.exit, 0, ran.err);
      assert.equal(warned(ran).length, 1, ran.err);
      assert.match(warned(ran)[0] ?? '', /^gsd-atlas: warning: this commit was not checked: /);
      assert.equal(ran.out, '');
    }
  });

  it('a reply that refuses the request does not stop the commit', async () => {
    for (const code of ['invalid_args', 'module_not_found', 'not_permitted', 'not_a_repo']) {
      const ran = await run(HOOK, failure(code));
      assert.equal(ran.exit, 0, code);
      assert.equal(warned(ran).length, 1, ran.err);
      assert.match(warned(ran)[0] ?? '', new RegExp(`${code}: the made-up reason$`));
    }
  });

  it('the commit hook warns when nothing could be checked', async () => {
    const ran = await run(HOOK, reply(NOTHING));
    assert.equal(ran.exit, 0);
    assert.deepEqual(linesOf(ran.err), [
      "gsd-atlas: warning: this commit was not checked: none of the 3 rules that apply could be checked (TypeScript's data is missing; Node's data is missing)",
    ]);
  });

  it('leaves standard error empty when no rule applies, and when a rule was checked', async () => {
    assert.deepEqual([(await run(HOOK, reply(NO_RULE))).exit, (await run(HOOK, reply(NO_RULE))).err], [0, '']);
    assert.deepEqual([(await run(HOOK, reply())).exit, (await run(HOOK, reply())).err], [0, '']);
  });

  it('a run that breaks off does not stop the commit', () => {
    const broke = brokenOffExit(HOOK);
    assert.equal(broke.code, 0);
    assert.match(broke.warning ?? '', /^gsd-atlas: warning: this commit was not checked: Atlas broke off/);
    assert.deepEqual(brokenOffExit(HOOK, 4), { code: 4, warning: null });
    assert.deepEqual(brokenOffExit(HOOK, 0), { code: 0, warning: null });
  });
});

describe('gsd-atlas check: the report', () => {
  const NOTE_KINDS = ['rule', 'checklist', 'profile', 'exception', 'lowering'];
  const NOTE_STATES = ['new', 'renewed', 'missing', 'outdated', 'removed'];

  it('every kind of approval note has a line', async () => {
    const approvals = NOTE_KINDS.flatMap((kind) =>
      NOTE_STATES.map((state, at) => ({ kind, state, path: `okf/atlas/${kind}-${state}.md`, by: at % 2 === 0 ? 'human:owner-id' : null })),
    );
    const ran = await run(['check'], reply({ approvals }));
    const lines = linesOf(ran.out);
    assert.equal(lines.filter((line) => line.startsWith('  "okf/atlas/')).length, approvals.length);
    for (const { kind, state, path: file, by } of approvals) {
      const typed = by === null ? 'no typed id' : `typed id "${by}"`;
      assert.ok(lines.includes(`  "${file}": ${kind}, ${state}, ${typed}`), `${file}\n${ran.out}`);
    }
    const none = await run(['check']);
    assert.doesNotMatch(none.out, /Approvals and exceptions/);
  });

  it('gives the enforcement line, approvals, breaks, advice, unchecked rules and the summary, in that order', async () => {
    const data = {
      approvals: [{ kind: 'exception', path: 'okf/atlas/exceptions/x.md', by: null, state: 'new' }],
      verdict: redirect({ advice: [aBreak({ path: 'src/b.js' })], draft_path: 'okf/atlas/drafts/exceptions/x.md' }),
      unchecked: UNCHECKED,
    };
    const ran = await run(['check'], reply(data));
    const order = [
      'a rule break fails this check',
      'Approvals and exceptions in this change:',
      'Atlas blocked this change.',
      'Approved way: Call the stable function.',
      'Rule: No experimental API (atlas/experimental-api, a built-in rule of gsd-atlas)',
      'Where: src/a.js (node:widgets#frobnicate)',
      'Facts:',
      '- node:widgets#frobnicate is experimental (source: doc/api/widgets.md, https://docs.example.invalid/api/widgets.json; read 2026-01-01; version 24.99.0)',
      'Status: stable.',
      'To ask for an exception, write a draft at okf/atlas/drafts/exceptions/x.md that names its author as `generated.by: agent:<name>`.',
      'Advice, not enforced:',
      'Where: src/b.js (node:widgets#frobnicate)',
      'Not checked, 3 rules:',
      'Checked 1 rule, 3 not checked: 1 rule break, 1 item of advice.',
    ];
    const at = order.map((part) => ran.out.indexOf(part));
    assert.ok(
      at.every((found, index) => found >= 0 && (index === 0 || found > (at[index - 1] ?? 0))),
      `${JSON.stringify(at)}\n${ran.out}`,
    );
    assert.equal(linesOf(ran.out).at(-1), order.at(-1));
  });

  it('numbers several breaks, counts the ones left out and prints the same text twice', async () => {
    const data = { verdict: redirect({ more_breaks: [aBreak({ path: 'src/b.js' })], omitted: 2 }) };
    const first = await run(['check'], reply(data));
    assert.match(first.out, /^Break 1 of 4:$/m);
    assert.match(first.out, /^Break 2 of 4:$/m);
    assert.match(first.out, /^2 more breaks are not shown\. Run `gsd-atlas ask check` to see them\.$/m);
    assert.equal((await run(['check'], reply(data))).out, first.out);
  });

  it('counts older breaks and lists them when the reply holds them', async () => {
    const counted = await run(['check'], reply({ older: { count: 2 } }));
    assert.equal(counted.exit, 0);
    assert.match(counted.out, /^Older breaks in the changed files, not counted: 2 \(listed with --older\)$/m);
    const listed = await run(['check', '--older'], reply({ older: { count: 1, breaks: [aBreak({ path: 'src/old.js' })] } }));
    assert.match(listed.out, /^Older breaks in the changed files, not counted: 1$/m);
    assert.match(listed.out, /^Where: src\/old\.js \(node:widgets#frobnicate\)$/m);
  });

  it('says what was not read, which sources failed, and that there is no common commit', async () => {
    const data = {
      not_read: { count: 3, files: [{ path: 'src/big.js', why: 'too_large' }, { path: 'src/torn.js', why: 'merge_conflict' }] },
      failures: [{ source: 'shared', reason: 'rule_unreadable' }],
      compared: { base: BASE, files: 3, no_common_commit: true },
      verdict: proceed({ profile: { status: 'changed', advising_only: false } }),
    };
    const ran = await run(['check'], reply(data));
    assert.match(ran.out, /^Not read, 3 files:$/m);
    assert.match(ran.out, /^ {2}- src\/big\.js: too large$/m);
    assert.match(ran.out, /^ {2}- src\/torn\.js: a merge conflict$/m);
    assert.match(ran.out, /^ {2}and 1 more$/m);
    assert.match(ran.out, /^Sources that failed:\n {2}- shared: rule_unreadable$/m);
    assert.match(ran.out, /no common commit/);
    assert.match(ran.out, /files have changed since the profile was confirmed/);
  });

  it('says when nothing changed', async () => {
    const ran = await run(['check', '--staged'], reply({ ...NO_RULE, compared: { base: null, files: 0 } }));
    assert.equal(ran.exit, 0);
    assert.equal(linesOf(ran.out).at(-1), 'No file changed, so there was nothing to check.');
  });

  it('offers no exception for a rule that takes none, and names the first break that takes one', async () => {
    const without = [{ id: 'atlas/protected-files' }, { id: 'atlas/unreviewed-approval' }, { id: 'shared/widgets', bundle: 'team-rules' }];
    for (const over of without) {
      const rule = { ...RULE, ...over };
      const alone = await run(['check'], reply({ verdict: redirect({ rule, draft_path: 'okf/atlas/drafts/rules/x.md' }) }));
      assert.doesNotMatch(alone.out, /exception,/, rule.id);
      const mixed = await run(['check'], reply({ verdict: redirect({ rule, more_breaks: [aBreak({ path: 'src/b.js' })] }) }));
      assert.match(mixed.out, /^To ask for an exception to break 2, write a draft under /m, rule.id);
    }
  });

  it('says that a change to the profile waits for a person, after the enforcement line', async () => {
    const ran = await run(['check'], reply({ profile_pending: 'edited_after_confirmation' }));
    assert.equal(ran.exit, 0);
    assert.equal(
      linesOf(ran.out)[1],
      'A change to the profile waits for a person (edited_after_confirmation); the committed profile applies until a person confirms again.',
    );
    assert.doesNotMatch((await run(['check'])).out, /waits for a person/);
    const hostile = await run(['check'], reply({ profile_pending: 'x\n::error::made' }));
    assert.doesNotMatch(hostile.out, /^\s*::/m);
  });

  it('escapes what comes from the repository, so no value starts a line of its own', async () => {
    const evil = 'x\n::error::made up ##vso[task.made]\u001b[31m\u202e';
    const spoiled = aBreak({
      path: `src/${evil}.js`,
      key: evil,
      rule: { id: evil, title: evil, source: evil },
      approved_way: { text: evil, example: `one\n${evil}` },
      facts: [{ statement: evil, citation: { source: evil, url: evil } }],
    });
    const data = {
      verdict: redirect({ ...spoiled, more_breaks: [spoiled], draft_path: evil }),
      approvals: [{ kind: 'rule', path: evil, by: evil, state: 'new' }],
      unchecked: [{ rule_id: evil, reason: evil }],
      not_read: { count: 2, files: [{ path: evil, why: 'unreadable' }, { path: '::warning::made.js', why: 'too_large' }] },
      failures: [{ source: '::stop-commands::made', reason: evil }],
    };
    const ran = await run(['check'], reply(data));
    assert.doesNotMatch(ran.out, HIDDEN);
    assert.doesNotMatch(ran.out, /^\s*::/m);
    assert.doesNotMatch(ran.out, /##[a-z]*\[/i);
    assert.ok(ran.out.includes('src/x\\u000a::error::made up #\\u0023vso[task.made]\\u001b[31m\\u202e.js'), ran.out);
  });

  it('--json prints the reply only, and still says in the exit code what was found', async () => {
    const envelope = reply(BROKEN);
    const ran = await run(['check', '--json'], envelope);
    assert.equal(ran.exit, 4);
    assert.equal(ran.out, `${JSON.stringify(envelope)}\n`);
  });

  it('--json escapes the marks a CI system reads as commands, without changing a value', async () => {
    const evil = '##vso[task.made]y.js ##[group]';
    const envelope = reply({ verdict: redirect({ ...aBreak({ path: evil }) }) });
    for (const answer of [envelope, failure('not_a_repo', evil)]) {
      const ran = await run(['check', '--json'], answer);
      assert.doesNotMatch(ran.out + ran.err, /##[a-z]*\[/i);
      assert.deepEqual(JSON.parse(ran.out), answer);
    }
  });
});
