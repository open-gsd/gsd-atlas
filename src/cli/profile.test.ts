/**
 * `gsd-atlas profile` and `gsd-atlas profile confirm` (PROF-01, PROF-03, PROF-07): the proposal with its evidence, and a
 * confirmation only a person at a terminal can give. The client is a recording fake with replies shaped as the Host
 * sends them; the terminal state and the typed id are injected. The ids are made up.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';

import { PROTOCOL_VERSION } from '../host-client/index.ts';
import type { Diagnostic, Envelope, HostClient, Request } from '../host-client/index.ts';
import { EXIT_FAILURE, EXIT_OK, EXIT_USAGE, runCli } from './index.ts';

const WORK = path.resolve('some', 'work');
const HASH = 'b'.repeat(64);
const CONCEPT = 'okf/atlas/environment-profile.md';
const CONCEPT_TEXT = '---\ntype: Environment Profile\nx-atlas-profile:\n  platforms:\n    - node\n---\n\nEnvironment profile for this repository.\n';

const evidence = (file: string, key: string, raw: string | readonly string[], chain?: readonly string[]) => ({
  file,
  key,
  raw,
  fileSha256: 'c'.repeat(64),
  ...(chain === undefined ? {} : { chain }),
});

const PROPOSAL = {
  kind: 'typescript',
  platform: 'node',
  fields: {
    node_floor: { value: '24.0.0', state: 'known', evidence: [evidence('package.json', 'engines.node', '>=24.0.0')] },
    node_line: { value: '24', state: 'known', evidence: [evidence('.nvmrc', '', '24')] },
    typescript: { value: null, state: 'declared_not_installed', evidence: [evidence('package.json', 'devDependencies.typescript', '^6.0.3')] },
    types_node: { value: null, state: 'declared_not_installed', evidence: [evidence('package.json', 'devDependencies.@types/node', '^22.19.19')] },
    ts_target: {
      value: 'ES2022',
      state: 'known',
      evidence: [evidence('tsconfig.build.json', 'compilerOptions.target', 'ES2022', ['tsconfig.json', 'tsconfig.build.json'])],
    },
    ts_lib: { value: ['ES2022', 'ES2025.RegExp'], state: 'known', evidence: [evidence('tsconfig.build.json', 'compilerOptions.lib', ['ES2022', 'ES2025.RegExp'])] },
    rule_packs: { value: null, state: 'unknown', evidence: [] },
  },
  conflicts: [{ fields: ['types_node', 'node_floor'], reason: 'types_node_line_below_engines_floor' }],
  notes: [],
  inputs_sha256: 'd'.repeat(64),
};

const ok = (schema: string, data: unknown): Envelope => ({ schema, ok: true, data, diagnostics: [] });
const statusReply = (data: unknown): Envelope => ok('gsd-atlas.profile-status/1', data);
const UNCONFIRMED = statusReply({ status: 'unconfirmed', advising_only: true, reason: 'no_concept' });

const previewReply = (difference: readonly unknown[] = [], proposal: unknown = PROPOSAL): Envelope =>
  ok('gsd-atlas.profile-preview/1', { concept_text: CONCEPT_TEXT, sha256: HASH, proposal, difference_from_confirmed: difference });

const writtenReply = ok('gsd-atlas.profile-confirm/1', { path: CONCEPT });

const failure = (code: string, message: string): Envelope => ({
  schema: 'gsd-atlas.error/1',
  ok: false,
  data: null,
  diagnostics: [{ code, severity: 'error', message } satisfies Diagnostic],
});

interface Options {
  readonly replies: readonly Envelope[];
  /** Standard input and standard error are a terminal. Default true. */
  readonly isTTY?: boolean;
  /** Standard output is a terminal. Default true. */
  readonly stdoutIsTTY?: boolean;
  readonly answers?: readonly string[];
}

interface Harness {
  readonly requests: Request[];
  readonly stdout: string[];
  readonly stderr: string[];
  readonly asked: Array<{ readonly question: string; readonly stderrBefore: string }>;
  run(argv: readonly string[]): Promise<number>;
}

function harness(options: Options): Harness {
  const requests: Request[] = [];
  const stdout: string[] = [];
  const stderr: string[] = [];
  const asked: Harness['asked'] = [];
  const replies = [...options.replies];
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
    stdout,
    stderr,
    asked,
    run: (argv) =>
      runCli(argv, {
        client,
        version: () => '9.9.9',
        stdout: { write: (text) => stdout.push(text) },
        stderr: { write: (text) => stderr.push(text) },
        cwd: WORK,
        isTTY: options.isTTY ?? true,
        stdoutIsTTY: options.stdoutIsTTY ?? true,
        prompt: (question) => {
          asked.push({ question, stderrBefore: stderr.join('') });
          return Promise.resolve(answers.shift() ?? '');
        },
      }),
  };
}

/** What a terminal does not show as a character: controls, line separators, and format characters such as the bidirectional ones. */
const HIDDEN = /(?!\n)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
/** A range that reads `>=24.0.0 <25` on screen, a zero-width space, and a tag character, which takes two code units. */
const REORDERED = '>=24.0.0 \u202e52<\u202c\u2066\u2069';
const REORDERED_SHOWN = '>=24.0.0 \\u202e52<\\u202c\\u2066\\u2069';
const HOSTILE = {
  ...PROPOSAL,
  fields: { node_floor: { value: 'a\u200bb', state: 'known', evidence: [evidence('package.json', 'engines\u200f.node', REORDERED, ['\u{e0041}.json'])] } },
  conflicts: [{ fields: ['node\u2060_floor'], reason: 'odd\ufeff' }],
  notes: ['tsconfig\u202e.json'],
};
const HOSTILE_DIFFERENCE = [{ field: 'node_floor\u200e', confirmed: '24', proposed: ['\u00ad'] }];

const kinds = (requests: readonly Request[]): string[] => requests.map((request) => request.kind);
const linesOf = (chunks: readonly string[]): string[] => chunks.join('').split('\n');

describe('gsd-atlas profile', () => {
  it('shows each field with its value and evidence, the conflict and the unconfirmed status', async () => {
    const h = harness({ replies: [UNCONFIRMED, previewReply()] });
    assert.equal(await h.run(['profile']), EXIT_OK);
    assert.deepEqual(kinds(h.requests), ['profile_status', 'profile_preview']);
    assert.deepEqual(h.requests[0], { protocol: PROTOCOL_VERSION, kind: 'profile_status', args: {} });
    const text = h.stdout.join('');
    for (const part of [
      'node_floor: "24.0.0"',
      'from "package.json" engines.node: ">=24.0.0"',
      'node_line: "24"',
      'from ".nvmrc": "24"',
      'typescript: declared, not installed',
      'from "package.json" devDependencies.typescript: "^6.0.3"',
      'types_node: declared, not installed',
      'from "package.json" devDependencies.@types/node: "^22.19.19"',
      'ts_target: "ES2022"',
      '"tsconfig.json" -> "tsconfig.build.json"',
      'ts_lib: ["ES2022", "ES2025.RegExp"]',
      'compilerOptions.lib: ["ES2022", "ES2025.RegExp"]',
      'rule_packs: unknown',
    ]) {
      assert.ok(text.includes(part), `the report holds ${part}\n${text}`);
    }
    assert.ok(linesOf(h.stdout).some((line) => line.includes('types_node') && line.includes('@types/node') && line.includes('engines')), text);
    assert.ok(linesOf(h.stdout).includes('Status: unconfirmed - Atlas is advising only'), text);
  });

  it('--json prints the host envelopes unchanged, one per line', async () => {
    const h = harness({ replies: [UNCONFIRMED, previewReply()] });
    assert.equal(await h.run(['profile', '--json']), EXIT_OK);
    assert.equal(h.stdout.join(''), `${JSON.stringify(UNCONFIRMED)}\n${JSON.stringify(previewReply())}\n`);
  });

  it('a changed profile says so and shows the difference line', async () => {
    const changed = statusReply({ status: 'changed', advising_only: false, reason: 'inputs_changed', profile: {}, difference: [] });
    const h = harness({ replies: [changed, previewReply([{ field: 'node_line', confirmed: '24', proposed: '26' }])] });
    assert.equal(await h.run(['profile']), EXIT_OK);
    assert.ok(linesOf(h.stdout).some((line) => line.startsWith('Status: changed')), h.stdout.join(''));
    assert.ok(linesOf(h.stdout).some((line) => line.trim() === 'node_line: confirmed "24" -> proposed "26"'), h.stdout.join(''));
  });

  it('a confirmed profile with no difference prints its status', async () => {
    const h = harness({ replies: [statusReply({ status: 'confirmed', advising_only: false, profile: {} }), previewReply()] });
    assert.equal(await h.run(['profile']), EXIT_OK);
    assert.ok(linesOf(h.stdout).includes('Status: confirmed'), h.stdout.join(''));
    assert.ok(!h.stdout.join('').includes('confirmed "'), 'there is no difference section');
  });

  it('says that a change to the profile waits for a person', async () => {
    const pending = statusReply({ status: 'confirmed', advising_only: false, profile: {}, pending: 'edited_after_confirmation' });
    const h = harness({ replies: [pending, previewReply()] });
    assert.equal(await h.run(['profile']), EXIT_OK);
    const line = '  a change to the profile waits for a person (edited_after_confirmation); the committed profile applies until a person confirms again';
    assert.ok(linesOf(h.stdout).includes(line), h.stdout.join(''));
  });

  it('passes --repo and --cwd on both requests', async () => {
    const h = harness({ replies: [UNCONFIRMED, previewReply()] });
    assert.equal(await h.run(['profile', '--repo', 'r', '--cwd', 'r/sub']), EXIT_OK);
    for (const request of h.requests) assert.deepEqual(request.args, { repo: path.resolve(WORK, 'r'), cwd: path.resolve(WORK, 'r', 'sub') });
  });

  it('escapes control characters from the repository', async () => {
    const hostile = { ...PROPOSAL, fields: { node_floor: { value: '\u001b[2J', state: 'known', evidence: [evidence('a\nStatus: confirmed', 'k\u001b', '\u009b1m')] } } };
    const h = harness({ replies: [UNCONFIRMED, previewReply([], hostile)] });
    assert.equal(await h.run(['profile']), EXIT_OK);
    const text = h.stdout.join('');
    assert.ok(!/[\u001b\u009b]/.test(text), 'no raw escape reaches the terminal');
    assert.ok(!linesOf(h.stdout).includes('Status: confirmed'), 'a file name cannot forge a line');
  });

  it('escapes hidden and reordering characters from the repository', async () => {
    const h = harness({ replies: [UNCONFIRMED, previewReply(HOSTILE_DIFFERENCE, HOSTILE)] });
    assert.equal(await h.run(['profile']), EXIT_OK);
    const text = h.stdout.join('');
    assert.doesNotMatch(text, HIDDEN);
    for (const part of ['node_floor: "a\\u200bb"', `"${REORDERED_SHOWN}"`, '"\\udb40\\udc41.json"', 'proposed ["\\u00ad"]']) assert.ok(text.includes(part), `${part}\n${text}`);
  });

  it('--json escapes such characters as JSON does, so that the value reads back as the host returned it', async () => {
    const reply = previewReply(HOSTILE_DIFFERENCE, HOSTILE);
    const h = harness({ replies: [UNCONFIRMED, reply] });
    assert.equal(await h.run(['profile', '--json']), EXIT_OK);
    assert.doesNotMatch(h.stdout.join(''), HIDDEN);
    assert.deepEqual(JSON.parse(linesOf(h.stdout)[1] ?? ''), reply);
  });

  it('a refused request prints its envelope and exits with the usual code', async () => {
    const reply = failure('not_a_repo', 'repo must be an existing directory inside a git repository.');
    const h = harness({ replies: [reply] });
    assert.equal(await h.run(['profile']), EXIT_FAILURE);
    assert.deepEqual(kinds(h.requests), ['profile_status']);
    assert.equal(h.stdout.join(''), `${JSON.stringify(reply)}\n`);
    assert.match(h.stderr.join(''), /error not_a_repo/);
  });

  it('a refused preview still shows the status, then the refusal', async () => {
    const unreadable = statusReply({ status: 'unconfirmed', advising_only: true, reason: 'unreadable' });
    const refusal = failure('bad_request', 'The profile was not accepted: existing_unreadable.');
    const h = harness({ replies: [unreadable, refusal] });
    assert.equal(await h.run(['profile']), EXIT_FAILURE);
    assert.match(h.stdout.join(''), /^Status: unconfirmed - Atlas is advising only$/m);
    assert.match(h.stderr.join(''), /existing_unreadable/);
  });
});

describe('gsd-atlas profile confirm', () => {
  it('no terminal, no confirmation', async () => {
    for (const terminal of [{ isTTY: false }, { stdoutIsTTY: false }]) {
      const h = harness({ replies: [previewReply(), writtenReply], answers: ['fixture-reviewer'], ...terminal });
      assert.equal(await h.run(['profile', 'confirm']), EXIT_USAGE, JSON.stringify(terminal));
      assert.ok(!kinds(h.requests).includes('profile_confirm'), JSON.stringify(terminal));
      assert.deepEqual(h.asked, [], 'a non-terminal run never prompts');
      assert.deepEqual(h.stdout, []);
      assert.match(h.stderr.join(''), /confirmation needs a person at a terminal/);
    }
  });

  it('person confirms at a terminal with the preview hash', async () => {
    const h = harness({ replies: [previewReply(), writtenReply], answers: [' fixture-reviewer '] });
    assert.equal(await h.run(['profile', 'confirm']), EXIT_OK);
    assert.deepEqual(h.requests, [
      { protocol: PROTOCOL_VERSION, kind: 'profile_preview', args: {} },
      { protocol: PROTOCOL_VERSION, kind: 'profile_confirm', args: { sha256: HASH, human_id: 'fixture-reviewer' } },
    ]);
    assert.equal(h.asked.length, 1);
    assert.equal(
      h.asked[0]?.question,
      'The id is written into the file, so it becomes public with the repository.\nType your reviewer id to confirm, such as a team or user name (letters, digits and . _ @ -, at most 64 characters), or press Enter to cancel: ',
    );
    const shown = h.asked[0]?.stderrBefore ?? '';
    assert.ok(shown.includes(CONCEPT_TEXT.trimEnd()), 'the concept text is shown before the question');
    assert.ok(shown.includes('@types/node'), 'the conflict is shown before the question');
    assert.equal(h.stdout.join(''), `${JSON.stringify(writtenReply)}\n`);
    assert.ok(h.stderr.join('').includes(`"${CONCEPT}"`), 'the written path is named');
    assert.match(h.stderr.join(''), /pull request/);
  });

  it('shows what confirming would change in the confirmed profile before it asks', async () => {
    const difference = [{ field: 'node_floor', confirmed: '22.0.0', proposed: '24.0.0' }];
    const h = harness({ replies: [previewReply(difference), writtenReply], answers: ['fixture-reviewer'] });
    assert.equal(await h.run(['profile', 'confirm']), EXIT_OK);
    const shown = h.asked[0]?.stderrBefore ?? '';
    assert.ok(shown.includes('node_floor: confirmed "22.0.0" -> proposed "24.0.0"'), shown);
    assert.match(shown, /edits[^\n]*not carried forward/);
  });

  it('an empty id cancels without a confirm request', async () => {
    for (const answer of ['', '   ']) {
      const h = harness({ replies: [previewReply(), writtenReply], answers: [answer] });
      assert.equal(await h.run(['profile', 'confirm']), EXIT_USAGE);
      assert.deepEqual(kinds(h.requests), ['profile_preview']);
      assert.match(h.stderr.join(''), /nothing was (confirmed|written)/);
    }
  });

  it('--set is passed as an edit on the preview and on the confirmation', async () => {
    const h = harness({ replies: [previewReply(), writtenReply], answers: ['fixture-reviewer'] });
    const argv = ['profile', 'confirm', '--set', 'node_floor=22.0.0', '--set', 'ts_lib=ES2022,DOM', '--set', 'rule_packs=', '--set', 'ts_target=es2023'];
    assert.equal(await h.run(argv), EXIT_OK);
    const edits = { node_floor: '22.0.0', ts_lib: ['ES2022', 'DOM'], rule_packs: [], ts_target: 'es2023' };
    assert.deepEqual(h.requests[0]?.args, { edits });
    assert.deepEqual(h.requests[1]?.args, { edits, sha256: HASH, human_id: 'fixture-reviewer' });
  });

  it('an unknown, repeated or malformed --set is refused before any request', async () => {
    for (const set of [['nope=1'], ['node_floor'], ['=1'], ['constructor=1'], ['node_floor=22.0.0', 'node_floor=24.0.0']]) {
      const h = harness({ replies: [previewReply(), writtenReply], answers: ['fixture-reviewer'] });
      assert.equal(await h.run(['profile', 'confirm', ...set.flatMap((each) => ['--set', each])]), EXIT_USAGE, set.join(' '));
      assert.deepEqual(h.requests, [], set.join(' '));
      assert.match(h.stderr.join(''), /Usage: gsd-atlas/);
    }
  });

  it('a refused preview asks nothing', async () => {
    const h = harness({ replies: [failure('bad_request', 'The profile was not accepted: invalid_value.')], answers: ['fixture-reviewer'] });
    assert.equal(await h.run(['profile', 'confirm', '--set', 'node_floor=nope']), EXIT_FAILURE);
    assert.deepEqual(h.asked, []);
    assert.match(h.stderr.join(''), /invalid_value/);
  });

  it('a stale preview prints the refusal and exits 2', async () => {
    const reply = failure('not_permitted', 'The profile was not accepted: stale_preview.');
    const h = harness({ replies: [previewReply(), reply], answers: ['fixture-reviewer'] });
    assert.equal(await h.run(['profile', 'confirm']), EXIT_FAILURE);
    assert.equal(h.stdout.join(''), `${JSON.stringify(reply)}\n`);
    assert.ok(!h.stderr.join('').includes('wrote '));
  });

  it('keeps the line breaks of the concept text and escapes its other control characters', async () => {
    const hostile = ok('gsd-atlas.profile-preview/1', { concept_text: 'a\u001b[2J\nb\rc\n', sha256: HASH, proposal: PROPOSAL, difference_from_confirmed: [] });
    const h = harness({ replies: [hostile, writtenReply], answers: [''] });
    await h.run(['profile', 'confirm']);
    const shown = h.asked[0]?.stderrBefore ?? '';
    assert.ok(!/[\u001b\r]/.test(shown), 'no raw control character reaches the terminal');
    assert.ok(shown.includes('a\\u001b[2J\nb\\u000dc'), shown);
  });

  it('shows what a person is asked to confirm with hidden and reordering characters escaped', async () => {
    const reply = previewReply(HOSTILE_DIFFERENCE, HOSTILE);
    const hostile = { ...reply, data: { ...(reply.data as object), concept_text: `raw: "${REORDERED}"\n\tnext\n` } };
    const h = harness({ replies: [hostile, writtenReply], answers: ['fixture-reviewer'] });
    assert.equal(await h.run(['profile', 'confirm']), EXIT_OK);
    const shown = h.asked[0]?.stderrBefore ?? '';
    assert.doesNotMatch(shown.replaceAll('\t', ''), HIDDEN);
    assert.ok(shown.includes(`: "${REORDERED_SHOWN}"`), shown);
    assert.ok(shown.includes(`raw: "${REORDERED_SHOWN}"\n\tnext\n`), shown);
  });
});

describe('gsd-atlas profile: usage', () => {
  it('--help says that an agent cannot confirm and that the file is reviewed in a pull request', async () => {
    const h = harness({ replies: [] });
    assert.equal(await h.run(['--help']), EXIT_OK);
    const help = h.stdout.join('');
    assert.match(help, /gsd-atlas profile \[--json\]/);
    const confirm = help.split('\n').find((line) => line.includes('gsd-atlas profile confirm')) ?? '';
    assert.match(confirm, /--set <field>=<value>/);
    assert.match(confirm, /an agent cannot confirm/);
    assert.match(confirm, /reviewed in a pull request/);
  });

  it('refuses stray words and flags that belong to the other command', async () => {
    for (const argv of [['profile', 'stray'], ['profile', 'confirm', 'stray'], ['profile', '--set', 'node_floor=1.0.0'], ['profile', 'confirm', '--json']]) {
      const h = harness({ replies: [] });
      assert.equal(await h.run(argv), EXIT_USAGE, argv.join(' '));
      assert.deepEqual(h.requests, [], argv.join(' '));
      assert.match(h.stderr.join(''), /Usage: gsd-atlas/);
    }
  });
});
