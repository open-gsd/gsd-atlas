import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import { PROTOCOL_VERSION, TOOLS, buildGuideRequest, buildRequest } from '../host-client/index.ts';
import type { Envelope, HostClient, Request } from '../host-client/index.ts';
import { runCli } from './index.ts';

interface Harness {
  readonly requests: Request[];
  readonly stdout: string[];
  readonly stderr: string[];
  run(argv: readonly string[]): Promise<number>;
}

const WORK = path.resolve('some', 'work');
const REPO = path.resolve('a', 'repository');
const SUB = path.join(REPO, 'src');

const okReply = (schema: string): Envelope => ({ schema, ok: true, data: {}, diagnostics: [] });

/** `stdin` is what `--event -` reads; the default stream is never read by a test. */
function harness(reply: Envelope, stdin = ''): Harness {
  const requests: Request[] = [];
  const stdout: string[] = [];
  const stderr: string[] = [];
  const client: HostClient = {
    async handle(request: Request): Promise<Envelope> {
      requests.push(request);
      return reply;
    },
  };
  return {
    requests,
    stdout,
    stderr,
    run: (argv) =>
      runCli(argv, {
        client,
        version: () => '9.9.9',
        stdout: { write: (text) => stdout.push(text) },
        stderr: { write: (text) => stderr.push(text) },
        cwd: WORK,
        stdin: (async function* () {
          yield Buffer.from(stdin);
        })(),
      }),
  };
}

/** The flags every code tool shares, and the request fields they map to. */
const SHARED_ARGV = ['--repo', REPO, '--cwd', SUB, '--budget', '800', '--more', 'cur', '--fresh', 'a.ts', '--fresh', 'b.ts', '--limit', '4'];
const SHARED_INPUT = { repo: REPO, cwd: SUB, budget_tokens: 800, more: 'cur', fresh: ['a.ts', 'b.ts'], limit: 4 };

describe('refs, context and impact: request equality with buildRequest', () => {
  it('refs request equals buildRequest(code_refs) with --path and --kind mapped to the schema fields', async () => {
    const h = harness(okReply('gsd-atlas.code-refs/1'));
    assert.equal(await h.run(['refs', 'load', ...SHARED_ARGV, '--path', 'a.ts', '--kind', 'function']), 0);
    assert.deepEqual(h.requests, [buildRequest('code_refs', { name: 'load', path: 'a.ts', kind: 'function', ...SHARED_INPUT })]);
    assert.equal(h.requests[0]?.budget_tokens, 800);
    assert.deepEqual(h.requests[0]?.fresh, ['a.ts', 'b.ts']);
    assert.equal(h.requests[0]?.worktree, REPO);
    assert.equal(h.stdout.length, 1);
    assert.deepEqual(h.stderr, []);
  });

  it('context request equals buildRequest(code_context) with --path mapped', async () => {
    const h = harness(okReply('gsd-atlas.code-context/1'));
    assert.equal(await h.run(['context', 'load', ...SHARED_ARGV, '--path', 'a.ts']), 0);
    assert.deepEqual(h.requests, [buildRequest('code_context', { name: 'load', path: 'a.ts', ...SHARED_INPUT })]);
  });

  it('impact request equals buildRequest(code_impact) with --depth, including a depth of zero', async () => {
    const h = harness(okReply('gsd-atlas.code-impact/1'));
    assert.equal(await h.run(['impact', 'load', ...SHARED_ARGV, '--path', 'a.ts', '--depth', '3']), 0);
    assert.deepEqual(h.requests, [buildRequest('code_impact', { name: 'load', path: 'a.ts', depth: 3, ...SHARED_INPUT })]);
    const zero = harness(okReply('gsd-atlas.code-impact/1'));
    assert.equal(await zero.run(['impact', 'load', '--depth', '0']), 0);
    assert.deepEqual(zero.requests, [buildRequest('code_impact', { name: 'load', depth: 0 })]);
  });

  it('health request equals buildRequest(atlas_status) and carries only the repo and the directory', async () => {
    const h = harness(okReply('gsd-atlas.atlas-status/1'));
    assert.equal(await h.run(['health', '--repo', REPO, '--cwd', SUB]), 0);
    assert.deepEqual(h.requests, [buildRequest('atlas_status', { repo: REPO, cwd: SUB })]);
    assert.deepEqual(h.requests[0]?.args, { repo: REPO, cwd: SUB });
    const bare = harness(okReply('gsd-atlas.atlas-status/1'));
    assert.equal(await bare.run(['health']), 0);
    assert.deepEqual(bare.requests, [buildRequest('atlas_status', {})]);
  });

  it('every tool command has a tool definition in TOOLS, so the schema it validates against is the MCP one', () => {
    const names = TOOLS.map((tool) => tool.name);
    for (const name of ['code_find', 'code_refs', 'code_context', 'code_impact', 'atlas_status', 'code_explain']) {
      assert.ok(names.includes(name as (typeof names)[number]), name);
    }
  });
});

describe('explain (QRY-07): the CLI twin of code_explain', () => {
  const HANDLE = `ref/src%2Fa.cts/${'ab'.repeat(20)}/16`;

  it('explain <handle> sends the request buildRequest(code_explain) builds, with the handle as handle and the repo and directory mapped', async () => {
    const h = harness(okReply('gsd-atlas.code-explain/1'));
    assert.equal(await h.run(['explain', HANDLE, '--repo', REPO, '--cwd', SUB]), 0);
    assert.deepEqual(h.requests, [buildRequest('code_explain', { handle: HANDLE, repo: REPO, cwd: SUB })]);
    assert.equal(h.requests[0]?.kind, 'code_explain');
    assert.equal(h.requests[0]?.worktree, REPO);
    assert.equal(h.stdout.length, 1);
    assert.deepEqual(h.stderr, []);
  });

  it('an argument shaped like an answer id is sent as answer_id', async () => {
    const h = harness(okReply('gsd-atlas.code-explain/1'));
    assert.equal(await h.run(['explain', 'a_0123456789abcdef']), 0);
    assert.deepEqual(h.requests, [buildRequest('code_explain', { answer_id: 'a_0123456789abcdef' })]);
    assert.deepEqual(h.requests[0]?.args, { answer_id: 'a_0123456789abcdef' });
  });

  it('explain needs exactly one argument and takes no paging flags; a refusal never reaches the host', async () => {
    for (const argv of [['explain'], ['explain', HANDLE, 'a_0123456789abcdef'], ['explain', HANDLE, '--budget', '5'], ['explain', HANDLE, '--limit', '5'], ['explain', HANDLE, '--path', 'a.ts']]) {
      const h = harness(okReply('gsd-atlas.x/1'));
      assert.equal(await h.run(argv), 1, `argv ${JSON.stringify(argv)}`);
      assert.deepEqual(h.requests, []);
      assert.match(h.stderr.join(''), /^gsd-atlas: [^\n]*\nUsage: gsd-atlas/);
    }
  });

  it('explain appears in the usage text', async () => {
    const h = harness(okReply('gsd-atlas.x/1'));
    assert.equal(await h.run(['--help']), 0);
    assert.match(h.stdout.join(''), /gsd-atlas explain <handle \| answer id>/);
  });
});

describe('unknown flag: every command rejects a flag it does not use', () => {
  it('exits 1 without contacting the host, with the usage text on stderr', async () => {
    const cases: string[][] = [
      ['find', 'x', '--depth', '2'],
      ['find', 'x', '--path', 'a.ts'],
      ['refs', 'x', '--mode', 'fuzzy'],
      ['refs', 'x', '--depth', '1'],
      ['context', 'x', '--kind', 'function'],
      ['context', 'x', '--mode', 'exact'],
      ['impact', 'x', '--kind', 'function'],
      ['impact', 'x', '--mode', 'exact'],
      ['health', '--limit', '1'],
      ['health', '--budget', '1'],
      ['build', '--budget', '1'],
      ['build', '--fresh', 'a.ts'],
      ['maintain', '--limit', '1'],
      ['maintain', '--since', '7d'],
      ['status', '--full'],
      ['status', '--repo-root', '/x'],
      ['status', '--agent', 'claude'],
      ['init', '--repo', 'x'],
      ['lang', 'list', '--repo', 'x'],
      ['lang', 'test', 'toy', '--full'],
      ['find', 'x', '--no-such-flag'],
    ];
    for (const argv of cases) {
      const h = harness(okReply('gsd-atlas.x/1'));
      assert.equal(await h.run(argv), 1, `argv ${JSON.stringify(argv)}`);
      assert.deepEqual(h.requests, [], `argv ${JSON.stringify(argv)} must not reach the host`);
      assert.deepEqual(h.stdout, []);
      assert.match(h.stderr.join(''), /^gsd-atlas: [^\n]*\nUsage: gsd-atlas/);
    }
  });

  it('a missing name, an extra name, a bad number and a schema violation exit 1 for refs, context and impact', async () => {
    for (const command of ['refs', 'context', 'impact']) {
      for (const argv of [[command], [command, 'a', 'b'], [command, 'x', '--limit', 'many'], [command, 'x', '--budget', '0'], [command, 'x', '--limit', '-1']]) {
        const h = harness(okReply('gsd-atlas.x/1'));
        assert.equal(await h.run(argv), 1, `argv ${JSON.stringify(argv)}`);
        assert.deepEqual(h.requests, []);
      }
    }
    const depth = harness(okReply('gsd-atlas.code-impact/1'));
    assert.equal(await depth.run(['impact', 'x', '--depth', 'deep']), 1);
    assert.equal(await depth.run(['impact', 'x', '--depth', '-1']), 1);
    assert.deepEqual(depth.requests, []);
  });
});

describe('maintain', () => {
  const maintainReply = okReply('gsd-atlas.maintain/1');

  it('maintain with no positional sends task all', async () => {
    const h = harness(maintainReply);
    assert.equal(await h.run(['maintain', '--repo', REPO]), 0);
    assert.deepEqual(h.requests, [{ protocol: PROTOCOL_VERSION, kind: 'maintain', args: { repo: REPO, task: 'all' } }]);
  });

  it('maintain sends the task it is given: reconcile, resolve, refresh, collect, compact, check and all', async () => {
    for (const task of ['reconcile', 'resolve', 'refresh', 'collect', 'compact', 'check', 'all']) {
      const h = harness(maintainReply);
      assert.equal(await h.run(['maintain', task]), 0, task);
      assert.deepEqual(h.requests, [{ protocol: PROTOCOL_VERSION, kind: 'maintain', args: { task } }]);
    }
  });

  it('maintain --full: compact --full sends full true, and all and the default accept it', async () => {
    const compact = harness(maintainReply);
    assert.equal(await compact.run(['maintain', 'compact', '--full']), 0);
    assert.deepEqual(compact.requests[0]?.args, { task: 'compact', full: true });
    const all = harness(maintainReply);
    assert.equal(await all.run(['maintain', 'all', '--full']), 0);
    assert.deepEqual(all.requests[0]?.args, { task: 'all', full: true });
    const bare = harness(maintainReply);
    assert.equal(await bare.run(['maintain', '--full']), 0);
    assert.deepEqual(bare.requests[0]?.args, { task: 'all', full: true });
  });

  it('maintain --full with any other task is a usage error', async () => {
    for (const task of ['reconcile', 'resolve', 'refresh', 'collect', 'check']) {
      const h = harness(maintainReply);
      assert.equal(await h.run(['maintain', task, '--full']), 1, task);
      assert.deepEqual(h.requests, []);
      assert.match(h.stderr.join(''), /--full/);
    }
  });

  it('unknown task: an unknown task name and a second positional are usage errors that name the tasks', async () => {
    for (const argv of [['maintain', 'vacuum'], ['maintain', 'collect', 'compact'], ['maintain', 'ALL']]) {
      const h = harness(maintainReply);
      assert.equal(await h.run(argv), 1, `argv ${JSON.stringify(argv)}`);
      assert.deepEqual(h.requests, []);
    }
    const named = harness(maintainReply);
    await named.run(['maintain', 'vacuum']);
    assert.match(named.stderr.join(''), /reconcile, resolve, refresh, collect, compact, check, all/);
  });

  it('a lease_held reply exits 3 and prints the envelope unchanged', async () => {
    const held: Envelope = {
      schema: 'gsd-atlas.error/1',
      ok: false,
      data: null,
      diagnostics: [{ code: 'lease_held', severity: 'error', message: 'Another gsd-atlas process holds the writer for this repository.' }],
    };
    const h = harness(held);
    assert.equal(await h.run(['maintain', 'collect']), 3);
    assert.deepEqual(h.stdout.map((line) => JSON.parse(line)), [held]);
  });
});

describe('status --since', () => {
  const statusReply = okReply('gsd-atlas.status/1');

  it('status --since defaults to 7d and sends kind status', async () => {
    const h = harness(statusReply);
    assert.equal(await h.run(['status', '--repo', REPO]), 0);
    assert.deepEqual(h.requests, [{ protocol: PROTOCOL_VERSION, kind: 'status', args: { repo: REPO, since: '7d' } }]);
  });

  it('status --since accepts 30m, 24h, 7d and 30d', async () => {
    for (const since of ['30m', '24h', '7d', '30d']) {
      const h = harness(statusReply);
      assert.equal(await h.run(['status', '--since', since]), 0, since);
      assert.deepEqual(h.requests[0]?.args, { since });
    }
  });

  it('status --since rejects anything but a count and a unit of m, h or d', async () => {
    for (const since of ['', '7', 'd', '7x', '0d', '-1d', '1.5d', '10000d', 'week', '7 d', '7D']) {
      const h = harness(statusReply);
      assert.equal(await h.run(['status', `--since=${since}`]), 1, JSON.stringify(since));
      assert.deepEqual(h.requests, []);
    }
    const extra = harness(statusReply);
    assert.equal(await extra.run(['status', 'now']), 1);
  });

  it('status exits 0 when recording is off, printing the envelope unchanged', async () => {
    const off: Envelope = {
      schema: 'gsd-atlas.status/1',
      ok: true,
      data: { report: { tokens: { estimatedTotal: 0, byTool: {}, label: 'estimate' } }, tenant: { metrics: { recording: false, reason: 'disabled' } } },
      diagnostics: [],
    };
    const h = harness(off);
    assert.equal(await h.run(['status']), 0);
    assert.deepEqual(h.stdout.map((line) => JSON.parse(line)), [off]);
    assert.deepEqual(h.stderr, []);
  });

  it('an overflow flag on a latency histogram reaches stdout untouched', async () => {
    const histogram = { count: 3, p50UpperBoundMs: 5000, p95UpperBoundMs: 5000, overflow: true, buckets: { le5000: 1, inf: 2 } };
    const reply: Envelope = { schema: 'gsd-atlas.status/1', ok: true, data: { report: { answers: { latency: histogram } } }, diagnostics: [] };
    const h = harness(reply);
    assert.equal(await h.run(['status']), 0);
    const printed = JSON.parse(h.stdout[0] as string) as { data: { report: { answers: { latency: typeof histogram } } } };
    assert.deepEqual(printed.data.report.answers.latency, histogram);
  });
});

describe('history', () => {
  const historyReply = okReply('gsd-atlas.history/1');

  it('history request: sends kind history with the tool, name and commit, and maps path, limit, budget and depth', async () => {
    const h = harness(historyReply);
    assert.equal(await h.run(['history', 'find', 'parse', '--at', 'abc1234', '--repo', REPO]), 0);
    assert.deepEqual(h.requests, [{ protocol: PROTOCOL_VERSION, kind: 'history', args: { tool: 'find', name: 'parse', at: 'abc1234', repo: REPO } }]);
    assert.equal(h.stdout.length, 1);
    assert.deepEqual(h.stderr, []);

    const full = harness(historyReply);
    assert.equal(
      await full.run(['history', 'impact', 'load', '--at', 'v1.0', '--path', 'src/a.ts', '--limit', '4', '--budget', '800', '--depth', '3', '--cwd', SUB, '--repo', REPO]),
      0,
    );
    assert.deepEqual(full.requests, [
      {
        protocol: PROTOCOL_VERSION,
        kind: 'history',
        args: { tool: 'impact', name: 'load', at: 'v1.0', path: 'src/a.ts', limit: 4, depth: 3, repo: REPO, cwd: SUB },
        budget_tokens: 800,
      },
    ]);
    const kinds = harness(historyReply);
    assert.equal(await kinds.run(['history', 'find', 'x', '--at', 'HEAD~2', '--kind', 'function', '--mode', 'prefix']), 0);
    assert.deepEqual(kinds.requests[0]?.args, { tool: 'find', name: 'x', at: 'HEAD~2', kind: 'function', mode: 'prefix' });
  });

  it('history exit codes follow the shared mapping: commit_not_found gives 2 and invalid_args gives 1, and the envelope is printed unchanged', async () => {
    const missing: Envelope = {
      schema: 'gsd-atlas.error/1',
      ok: false,
      data: null,
      diagnostics: [{ code: 'commit_not_found', severity: 'error', message: 'The revision "zzz" names no commit that this repository holds; nothing was fetched.' }],
    };
    const gone = harness(missing);
    assert.equal(await gone.run(['history', 'find', 'x', '--at', 'zzz']), 2);
    assert.deepEqual(gone.stdout.map((line) => JSON.parse(line)), [missing]);
    assert.match(gone.stderr.join(''), /commit_not_found/);

    const invalid: Envelope = { ...missing, diagnostics: [{ code: 'invalid_args', severity: 'error', message: 'at: not a usable revision name' }] };
    const refused = harness(invalid);
    assert.equal(await refused.run(['history', 'find', 'x', '--at', 'zzz']), 1);
  });

  it('missing --at is a usage error that does not reach the host', async () => {
    const h = harness(historyReply);
    assert.equal(await h.run(['history', 'find', 'x']), 1);
    assert.deepEqual(h.requests, []);
    assert.match(h.stderr.join(''), /--at/);
  });

  it('unknown tool, a missing or extra name and a flag history does not accept are usage errors', async () => {
    const cases: string[][] = [
      ['history', 'delete', 'x', '--at', 'HEAD'],
      ['history', 'health', 'x', '--at', 'HEAD'],
      ['history', '--at', 'HEAD'],
      ['history', 'find', '--at', 'HEAD'],
      ['history', 'find', 'a', 'b', '--at', 'HEAD'],
      ['history', 'find', 'x', '--at', 'HEAD', '--fresh', 'a.ts'],
      ['history', 'find', 'x', '--at', 'HEAD', '--more', 'cursor'],
      ['history', 'find', 'x', '--at', 'HEAD', '--full'],
      ['history', 'find', 'x', '--at', 'HEAD', '--depth', '2'],
      ['history', 'refs', 'x', '--at', 'HEAD', '--mode', 'exact'],
      ['history', 'find', 'x', '--at', 'HEAD', '--limit', 'many'],
      ['history', 'find', 'x', '--at', 'HEAD', '--budget', '0'],
      ['find', 'x', '--at', 'HEAD'],
    ];
    for (const argv of cases) {
      const h = harness(historyReply);
      assert.equal(await h.run(argv), 1, `argv ${JSON.stringify(argv)}`);
      assert.deepEqual(h.requests, [], `argv ${JSON.stringify(argv)} must not reach the host`);
      assert.deepEqual(h.stdout, []);
    }
  });

  it('dash revision: a revision that starts with a dash is rejected before anything is sent', async () => {
    for (const argv of [['history', 'find', 'x', '--at=-x'], ['history', 'find', 'x', '--at=--output=/tmp/x'], ['history', 'find', 'x', '--at', '-x'], ['history', 'find', 'x', '--at=']]) {
      const h = harness(historyReply);
      assert.equal(await h.run(argv), 1, `argv ${JSON.stringify(argv)}`);
      assert.deepEqual(h.requests, []);
    }
  });

  it('the usage text documents the command and states that it never writes to the index', async () => {
    const h = harness(historyReply);
    await h.run(['--help']);
    const text = h.stdout.join('');
    assert.match(text, /gsd-atlas history <find\|refs\|context\|impact> <name> --at <revision>/);
    assert.match(text, /never writes to the index/);
  });
});

describe('usage text', () => {
  it('names every command', async () => {
    const h = harness(okReply('gsd-atlas.x/1'));
    await h.run(['--help']);
    const text = h.stdout.join('');
    for (const word of ['find', 'refs', 'context', 'impact', 'health', 'build', 'maintain', 'status', 'init', 'lang list', 'lang test', '--since', '--full', '--depth', '--path']) {
      assert.ok(text.includes(word), word);
    }
  });
});

describe('ask: the CLI twin of the intent tools', () => {
  it('sends the request buildGuideRequest builds, with --repo as the worktree', async () => {
    const h = harness(okReply('gsd-atlas.answer/1'));
    const argv = ['ask', 'impact', '--question', 'why', '--symbol', 'a', '--symbol', 'b', '--path', 'x.ts', '--path', 'y.ts', '--budget', '900', '--cursor', 'cur', '--repo', REPO, '--cwd', SUB];
    assert.equal(await h.run(argv), 0);
    assert.deepEqual(h.requests, [
      buildGuideRequest('atlas_impact', { question: 'why', symbols: ['a', 'b'], paths: ['x.ts', 'y.ts'], budget_tokens: 900, cursor: 'cur', worktree: REPO }),
    ]);
    const near = harness(okReply('gsd-atlas.answer/1'));
    assert.equal(await near.run(['ask', 'how', '--cwd', SUB]), 0);
    assert.deepEqual(near.requests, [buildGuideRequest('atlas_how', { worktree: SUB })]);
  });

  it('a missing, unknown or second intent, a bad budget and a flag ask does not take are usage errors', async () => {
    for (const argv of [['ask'], ['ask', 'tell'], ['ask', 'guess'], ['ask', 'how', 'impact'], ['ask', 'how', '--budget', '0'], ['ask', 'how', '--limit', '3']]) {
      const h = harness(okReply('gsd-atlas.x/1'));
      assert.equal(await h.run(argv), 1, `argv ${JSON.stringify(argv)}`);
      assert.deepEqual(h.requests, []);
    }
  });
});

describe('tell: the CLI twin of atlas_tell', () => {
  const EVENT = { id: 'e1', kind: 'decision', session: { surface: 'cli', session_id: 's1', caller: 'person', worktree: REPO } };

  it('--event - sends the event read from standard input', async () => {
    const h = harness(okReply('gsd-atlas.verdict/1'), JSON.stringify(EVENT));
    assert.equal(await h.run(['tell', '--event', '-']), 0);
    assert.deepEqual(h.requests, [buildGuideRequest('atlas_tell', EVENT)]);
    assert.equal(h.stdout.length, 1);
  });

  it('--event <file> sends the event in that file, a relative path being read from the working directory', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-tell-'));
    try {
      const file = path.join(dir, 'event.json');
      fs.writeFileSync(file, JSON.stringify(EVENT));
      for (const given of [file, path.relative(WORK, file)]) {
        const h = harness(okReply('gsd-atlas.verdict/1'));
        assert.equal(await h.run(['tell', '--event', given]), 0, h.stderr.join(''));
        assert.deepEqual(h.requests, [buildGuideRequest('atlas_tell', EVENT)]);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('no --event, an unreadable file, text that is not JSON, a value that is not an event and too much input are usage errors that quote none of the input', async () => {
    const secret = 'do-not-repeat-me';
    const cases: ReadonlyArray<readonly [readonly string[], string, RegExp]> = [
      [['tell'], '', /needs --event/],
      [['tell', 'extra', '--event', '-'], JSON.stringify(EVENT), /takes no arguments/],
      [['tell', '--event', path.join(WORK, 'absent.json')], '', /could not be read/],
      [['tell', '--event', '-'], `{ ${secret}`, /not JSON/],
      [['tell', '--event', '-'], JSON.stringify({ ...EVENT, [secret]: 1 }), /invalid arguments/],
      [['tell', '--event', '-'], JSON.stringify([EVENT]), /invalid arguments/],
      [['tell', '--event', '-'], JSON.stringify({ ...EVENT, kind: 'before_action' }), /invalid arguments.*action/],
      [['tell', '--event', '-'], ' '.repeat(1024 * 1024 + 1), /larger than/],
    ];
    for (const [argv, stdin, reason] of cases) {
      const h = harness(okReply('gsd-atlas.x/1'), stdin);
      assert.equal(await h.run(argv), 1, `argv ${JSON.stringify(argv)}`);
      assert.deepEqual(h.requests, []);
      const first = h.stderr.join('').split('\n')[0] ?? '';
      assert.match(first, reason);
      if (!first.includes('invalid arguments')) assert.ok(!first.includes(secret), first);
    }
  });
});
