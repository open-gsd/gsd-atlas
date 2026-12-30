/**
 * `gsd-atlas rules` and its four subcommands (RULE-02, RULE-12, RULE-13, RULE-15, RULE-16): what applies and what failed,
 * and the changes only a person at a terminal can make. The client is a recording fake with replies shaped as the Host
 * sends them; the terminal state and the typed lines are injected. Every rule, module, path and id is made up.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';

import { PROTOCOL_VERSION } from '../host-client/index.ts';
import type { Diagnostic, Envelope, HostClient, Request } from '../host-client/index.ts';
import { EXIT_FAILURE, EXIT_OK, EXIT_USAGE, runCli } from './index.ts';

const WORK = path.resolve('some', 'work');
const HASH = 'e'.repeat(64);
const RULE = 'atlas/experimental-api';
const API = 'node:widgets#frobnicate';
const FILE = 'okf/atlas/exceptions/atlas-experimental-api-node-widgets-frobnicate-0a0a0a0a.md';
const TEXT = '---\ntype: Rule Exception\nstatus: stable\n---\n\nKept until the rewrite.\n';
const DRAFT = 'okf/atlas/drafts/rules/next.md';

const ok = (schema: string, data: unknown): Envelope => ({ schema, ok: true, data, diagnostics: [] });
const previewReply = (over: Record<string, unknown> = {}): Envelope => ok('gsd-atlas.rules-preview/1', { path: FILE, text: TEXT, sha256: HASH, replaces: false, ...over });
const appliedReply = (over: Record<string, unknown> = {}): Envelope => ok('gsd-atlas.rules-applied/1', { path: FILE, ...over });
const refreshReply = (data: unknown): Envelope => ok('gsd-atlas.rules-refresh/1', data);
const failure = (code: string, message: string): Envelope => ({
  schema: 'gsd-atlas.error/1',
  ok: false,
  data: null,
  diagnostics: [{ code, severity: 'error', message } satisfies Diagnostic],
});

const approved = { state: 'approved', by: 'human:owner-id', at: '2026-01-01T00:00:00Z' };
const rule = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  title: `Title of ${id}`,
  scope: 'repository',
  status: 'stable',
  enforced: true,
  approval: approved,
  approved_way: { text: `Approved way of ${id}.` },
  source: `okf/atlas/rules/${id.split('/')[1] ?? ''}.md`,
  ...over,
});
const bundle = (over: Record<string, unknown> = {}) => ({
  rules: 0,
  exceptions: 0,
  lowerings: 0,
  drafts: [],
  unreadable: [],
  ended: [],
  review: [],
  pending: [],
  ...over,
});
const LISTING = {
  rules: [
    rule(RULE, { scope: 'builtin', approval: { state: 'approved', by: 'gsd-atlas' }, source: 'a built-in rule of gsd-atlas' }),
    rule('atlas/deprecated-api', { scope: 'builtin', enforced: false, lowered_by: 'repo/deprecated-api' }),
    rule('repo/clock', { enforced: false, approval: { state: 'none' }, approved_way: null }),
    rule('shared/zone', { scope: 'shared', bundle: 'team-rules' }),
  ],
  exceptions: [{ id: 'repo/old-worker', rule: RULE, api: API, in: 'src/legacy', until: '2026-12-31', reason: '\nKept until the rewrite.\n', approval: approved }],
  lowerings: [{ id: 'repo/deprecated-api', rule: 'atlas/deprecated-api', reason: 'Too much at once.', approval: approved }],
  bundle: {
    repository: bundle({
      drafts: [DRAFT],
      unreadable: [
        { path: 'okf/atlas/rules/broken.md', problem: 'missing_field' },
        { path: 'okf/atlas/exceptions/torn.md', problem: 'unreadable' },
      ],
      ended: ['repo/long-gone'],
      review: ['repo/moved-on'],
      pending: ['okf/atlas/rules/edited.md'],
    }),
    shared: bundle({ unreadable: [{ path: 'half.md', problem: 'missing_field' }] }),
  },
  failures: [
    { source: 'repo', reason: 'commit_unreadable' },
    { source: 'shared', reason: 'rule_unreadable' },
  ],
};
const listReply = (data: unknown = LISTING): Envelope => ok('gsd-atlas.rules/1', data);

interface Options {
  readonly replies?: readonly Envelope[];
  /** Standard input and standard error are a terminal. Default true. */
  readonly isTTY?: boolean;
  /** Standard output is a terminal. Default true. */
  readonly stdoutIsTTY?: boolean;
  /** The lines typed, in order. When they run out the input is closed, which answers with an empty line. */
  readonly answers?: readonly string[];
}

function harness(options: Options = {}) {
  const requests: Request[] = [];
  const stdout: string[] = [];
  const stderr: string[] = [];
  const asked: Array<{ readonly question: string; readonly stderrBefore: string; readonly sent: number }> = [];
  const replies = [...(options.replies ?? [])];
  const answers = [...(options.answers ?? [])];
  const client: HostClient = {
    handle(request: Request): Promise<Envelope> {
      requests.push(request);
      const next = replies.shift();
      return next === undefined ? Promise.reject(new Error('no scripted reply left')) : Promise.resolve(next);
    },
  };
  return {
    requests,
    asked,
    out: () => stdout.join(''),
    err: () => stderr.join(''),
    run: (argv: readonly string[]) =>
      runCli(argv, {
        client,
        version: () => '9.9.9',
        stdout: { write: (text) => stdout.push(text) },
        stderr: { write: (text) => stderr.push(text) },
        cwd: WORK,
        isTTY: options.isTTY ?? true,
        stdoutIsTTY: options.stdoutIsTTY ?? true,
        prompt: (question) => {
          asked.push({ question, stderrBefore: stderr.join(''), sent: requests.length });
          return Promise.resolve(answers.shift() ?? '');
        },
      }),
  };
}

const kinds = (requests: readonly Request[]): string[] => requests.map(({ kind }) => kind);
/** What a terminal does not show as a character: controls, line separators, and format characters such as the bidirectional ones. */
const HIDDEN = /(?!\n)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

describe('gsd-atlas rules', () => {
  it('prints each rule with its approved way, status and approval, then what waits and what failed', async () => {
    const h = harness({ replies: [listReply()], isTTY: false, stdoutIsTTY: false });
    assert.equal(await h.run(['rules']), EXIT_OK);
    assert.deepEqual(h.requests, [{ protocol: PROTOCOL_VERSION, kind: 'rules_list', args: {} }]);
    const text = h.out();
    for (const part of [
      RULE,
      'approved by: "gsd-atlas"',
      'atlas/deprecated-api',
      'advises only (lowered by repo/deprecated-api)',
      'repo/clock',
      'approved way: none',
      'approved by: nobody',
      'shared/zone',
      'team-rules',
      '"Approved way of shared/zone."',
      'approved by: "human:owner-id" at 2026-01-01T00:00:00Z',
      'repo/old-worker',
      'src/legacy',
      '2026-12-31',
      '"Kept until the rewrite."',
      '"Too much at once."',
      DRAFT,
      'okf/atlas/rules/edited.md',
      'repo/long-gone',
      'repo/moved-on',
      'commit_unreadable',
      'rule_unreadable',
    ]) {
      assert.ok(text.includes(part), `the report holds ${part}\n${text}`);
    }
  });

  it('every unreadable rule file is named', async () => {
    const h = harness({ replies: [listReply()] });
    await h.run(['rules']);
    for (const part of ['okf/atlas/rules/broken.md: missing_field', 'okf/atlas/exceptions/torn.md: unreadable', 'half.md: missing_field']) {
      assert.ok(h.out().includes(part), `the report names ${part}\n${h.out()}`);
    }
  });

  it('--json prints the reply as it came', async () => {
    const h = harness({ replies: [listReply()] });
    assert.equal(await h.run(['rules', '--json', '--repo', 'demo']), EXIT_OK);
    assert.deepEqual(JSON.parse(h.out()), listReply());
    assert.deepEqual(h.requests[0]?.args, { repo: path.join(WORK, 'demo') });
  });

  it('escapes what a file says before it reaches the terminal', async () => {
    const hostile = 'a\u001b[2J\u202eb\nc';
    const h = harness({
      replies: [
        listReply({
          ...LISTING,
          rules: [rule('repo/clock', { title: hostile, approved_way: { text: hostile }, source: hostile })],
          exceptions: [{ id: 'repo/x', rule: RULE, api: hostile, in: hostile, until: null, reason: hostile, approval: { state: 'approved', by: hostile } }],
          bundle: { repository: bundle({ drafts: [hostile], unreadable: [{ path: hostile, problem: 'unreadable' }] }), shared: null },
          failures: [{ source: hostile, reason: hostile }],
        }),
      ],
    });
    await h.run(['rules']);
    assert.doesNotMatch(h.out(), HIDDEN);
    assert.ok(h.out().includes('\\u001b'), h.out());
  });

  it('a reply it cannot read and a refused one end without a report', async () => {
    const odd = harness({ replies: [listReply({ rules: 'none' })] });
    assert.equal(await odd.run(['rules']), EXIT_FAILURE);
    assert.match(odd.err(), /rules_reply_unreadable/);
    const refused = harness({ replies: [failure('not_a_repo', 'repo must be a git repository.')] });
    assert.equal(await refused.run(['rules']), EXIT_FAILURE);
    assert.match(refused.err(), /not_a_repo/);
  });
});

describe('a change a person makes', () => {
  it('rules allow asks for a reason, shows the file, asks for the id and writes', async () => {
    const h = harness({ replies: [previewReply(), appliedReply()], answers: ['Kept until the rewrite.', 'owner-id'] });
    assert.equal(await h.run(['rules', 'allow', RULE, API, '--in', 'src/legacy', '--until', '2026-12-31']), EXIT_OK);

    const change = { op: 'allow', rule: RULE, api: API, reason: 'Kept until the rewrite.', in: 'src/legacy', until: '2026-12-31' };
    assert.deepEqual(h.requests.map(({ kind, args }) => [kind, args]), [
      ['rules_preview', { change }],
      ['rules_apply', { change, sha256: HASH, human_id: 'owner-id' }],
    ]);
    assert.deepEqual(h.asked.map(({ sent }) => sent), [0, 1], 'the reason before the preview, the id after it');
    assert.equal(
      h.asked[1]?.question,
      'The id is written into the file, so it becomes public with the repository.\nType your reviewer id to write it, such as a team or user name (letters, digits and . _ @ -, at most 64 characters), or press Enter to cancel: ',
    );
    const shown = h.asked[1]?.stderrBefore ?? '';
    for (const part of [FILE, 'type: Rule Exception', 'Kept until the rewrite.', 'added when it is written']) assert.ok(shown.includes(part), shown);
    assert.deepEqual(JSON.parse(h.out()), appliedReply());
    assert.match(h.err(), /wrote "okf\/atlas\/exceptions\//);
  });

  it('a reason that is given is not asked for', async () => {
    const h = harness({ replies: [previewReply(), appliedReply()], answers: ['owner-id'] });
    assert.equal(await h.run(['rules', 'allow', RULE, API, '--reason', 'Kept.']), EXIT_OK);
    assert.equal(h.asked.length, 1);
    assert.deepEqual(h.requests[0]?.args, { change: { op: 'allow', rule: RULE, api: API, reason: 'Kept.' } });
  });

  it('an empty reason, an empty id and a closed input write nothing', async () => {
    const noReason = harness({ answers: ['  '] });
    assert.equal(await noReason.run(['rules', 'allow', RULE, API]), EXIT_USAGE);
    assert.deepEqual(noReason.requests, []);
    assert.match(noReason.err(), /nothing was written/);

    for (const answers of [[''], []]) {
      const noId = harness({ replies: [previewReply()], answers });
      assert.equal(await noId.run(['rules', 'allow', RULE, API, '--reason', 'Kept.']), EXIT_USAGE);
      assert.deepEqual(kinds(noId.requests), ['rules_preview']);
      assert.match(noId.err(), /nothing was written/);
    }
  });

  it('rules lower and rules approve go the same way', async () => {
    const lower = harness({ replies: [previewReply({ replaces: true }), appliedReply({ already: true })], answers: ['Too much at once.', 'owner-id'] });
    assert.equal(await lower.run(['rules', 'lower', 'atlas/deprecated-api', '--repo', 'demo']), EXIT_OK);
    assert.deepEqual(lower.requests[0]?.args, { repo: path.join(WORK, 'demo'), change: { op: 'lower', rule: 'atlas/deprecated-api', reason: 'Too much at once.' } });
    assert.match(lower.asked[1]?.stderrBefore ?? '', /takes the place of/);
    assert.match(lower.err(), /already says this/);

    const approve = harness({ replies: [previewReply({ removes: DRAFT }), appliedReply()], answers: ['owner-id'] });
    assert.equal(await approve.run(['rules', 'approve', DRAFT]), EXIT_OK);
    assert.deepEqual(approve.requests[0]?.args, { change: { op: 'approve', path: DRAFT } });
    assert.ok((approve.asked[0]?.stderrBefore ?? '').includes(DRAFT), approve.err());
    assert.deepEqual(kinds(approve.requests), ['rules_preview', 'rules_apply']);
  });

  it('says that a draft is still there', async () => {
    const h = harness({ replies: [previewReply({ removes: DRAFT }), appliedReply({ draftLeft: true })], answers: ['owner-id'] });
    assert.equal(await h.run(['rules', 'approve', DRAFT]), EXIT_OK);
    assert.match(h.err(), /the draft "okf\/atlas\/drafts\/rules\/next\.md" is still there/);
  });

  it('prints a refusal as its one sentence and writes nothing', async () => {
    const early = harness({ replies: [failure('not_permitted', 'A shared rule is not opened or changed from a repository.')] });
    assert.equal(await early.run(['rules', 'allow', 'shared/zone', API, '--reason', 'Kept.']), EXIT_FAILURE);
    assert.deepEqual(early.asked, []);
    assert.ok(early.err().includes('gsd-atlas: error not_permitted: A shared rule is not opened or changed from a repository.\n'), early.err());

    const late = harness({ replies: [previewReply(), failure('not_permitted', 'The files changed.')], answers: ['owner-id'] });
    assert.equal(await late.run(['rules', 'approve', DRAFT]), EXIT_FAILURE);
    assert.doesNotMatch(late.err(), /gsd-atlas: wrote/);
  });

  it('escapes the file it shows', async () => {
    const h = harness({ replies: [previewReply({ text: 'a\u001b[2J\u202eb\r\n\tc\n' })] });
    await h.run(['rules', 'approve', DRAFT]);
    assert.doesNotMatch((h.asked[0]?.stderrBefore ?? '').replaceAll('\t', ''), HIDDEN);
  });

  it('without a terminal nothing is written', async () => {
    const commands = [
      ['rules', 'allow', RULE, API, '--reason', 'Kept.'],
      ['rules', 'lower', 'atlas/deprecated-api', '--reason', 'Kept.'],
      ['rules', 'approve', DRAFT],
      ['rules', 'refresh'],
    ];
    for (const argv of commands) {
      const h = harness({ isTTY: false, answers: ['owner-id'] });
      assert.equal(await h.run(argv), EXIT_USAGE, argv.join(' '));
      assert.deepEqual([h.requests, h.asked, h.out()], [[], [], '']);
      assert.match(h.err(), /^gsd-atlas: error rules_needs_terminal: .*a person.*terminal.*\n$/);
    }
    // A write also needs standard output to be a terminal, as confirming a profile does.
    for (const argv of commands.slice(0, 3)) {
      const h = harness({ stdoutIsTTY: false, answers: ['owner-id'] });
      assert.equal(await h.run(argv), EXIT_USAGE);
      assert.deepEqual(h.requests, []);
    }
  });

  it('a wrong use is a usage error', async () => {
    for (const argv of [
      ['rules', 'unknown'],
      ['rules', 'allow', RULE],
      ['rules', 'allow', RULE, API, 'more'],
      ['rules', 'lower'],
      ['rules', 'approve'],
      ['rules', 'approve', DRAFT, 'more'],
      ['rules', 'refresh', 'now'],
      ['rules', 'refresh', '--reason', 'x'],
      ['rules', 'lower', 'atlas/deprecated-api', '--in', 'src'],
    ]) {
      const h = harness();
      assert.equal(await h.run(argv), EXIT_USAGE, argv.join(' '));
      assert.deepEqual(h.requests, []);
      assert.match(h.err(), /Usage: gsd-atlas/);
    }
  });
});

describe('gsd-atlas rules refresh', () => {
  const source = (name: string) => `https://nodejs.example.invalid/${name}`;

  it('a refresh lists every source that failed', async () => {
    const h = harness({
      replies: [
        refreshReply({
          built: [source('a')],
          kept: [source('b'), source('c')],
          failed: [
            { source: source('d'), reason: 'offline' },
            { source: 'the SDK catalog', reason: 'catalog_unavailable' },
          ],
        }),
      ],
      stdoutIsTTY: false,
    });
    assert.equal(await h.run(['rules', 'refresh']), EXIT_FAILURE);
    assert.deepEqual(h.requests, [{ protocol: PROTOCOL_VERSION, kind: 'rules_refresh', args: {} }]);
    assert.deepEqual(h.asked, [], 'it approves nothing, so it asks for no id');
    assert.ok(h.out().includes('1 built, 2 kept'), h.out());
    assert.ok(h.out().includes(`${source('d')}: offline\n`), h.out());
    assert.ok(h.out().includes('the SDK catalog: catalog_unavailable\n'), h.out());
  });

  it('a refresh with nothing failed succeeds, and one that is turned off names the setting', async () => {
    const fine = harness({ replies: [refreshReply({ built: [source('a')], kept: [], failed: [] })] });
    assert.equal(await fine.run(['rules', 'refresh']), EXIT_OK);
    assert.ok(fine.out().includes('1 built, 0 kept'), fine.out());

    const off = harness({ replies: [refreshReply({ off: true, built: [], kept: [], failed: [] })] });
    assert.equal(await off.run(['rules', 'refresh']), EXIT_OK);
    for (const part of ['turned off', 'providers.disabled', 'nodejs-api-data']) assert.ok(off.out().includes(part), off.out());
  });

  it('a repaired catalog is named, with what was built and what is missing while the download is off', async () => {
    const repaired = harness({ replies: [refreshReply({ off: true, repaired: true, built: [source('a'), source('b')], kept: [], failed: [] })] });
    assert.equal(await repaired.run(['rules', 'refresh']), EXIT_OK);
    for (const part of ['damaged', 'built again', '2 built', "Node's data is missing", 'providers.disabled', 'nodejs-api-data']) {
      assert.ok(repaired.out().includes(part), repaired.out());
    }

    const empty = harness({ replies: [refreshReply({ off: true, repaired: true, built: [], kept: [], failed: [] })] });
    assert.equal(await empty.run(['rules', 'refresh']), EXIT_OK);
    for (const part of ['damaged', 'removed', 'nothing to build it from', "Node's data is missing", 'nodejs-api-data']) assert.ok(empty.out().includes(part), empty.out());
    assert.ok(!empty.out().includes('built again'), empty.out());

    const failed = harness({ replies: [refreshReply({ off: true, repaired: true, built: [], kept: [], failed: [{ source: source('c'), reason: 'not_readable' }] })] });
    assert.equal(await failed.run(['rules', 'refresh']), EXIT_FAILURE);
    assert.ok(failed.out().includes(`${source('c')}: not_readable`), failed.out());

    const off = harness({ replies: [refreshReply({ off: true, built: [], kept: [], failed: [] })] });
    assert.equal(await off.run(['rules', 'refresh']), EXIT_OK);
    assert.ok(off.out().includes('missing until the download is allowed'), off.out());
  });

  it('--json prints the reply, with the same exit code', async () => {
    const reply = refreshReply({ built: [], kept: [], failed: [{ source: source('a'), reason: 'offline' }] });
    const h = harness({ replies: [reply] });
    assert.equal(await h.run(['rules', 'refresh', '--json']), EXIT_FAILURE);
    assert.deepEqual(JSON.parse(h.out()), reply);
  });
});
