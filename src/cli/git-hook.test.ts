/**
 * `gsd-atlas git-hook install` (GUIDE-13; D-09, plan 05-36): what is sent and what a person reads. The client is a
 * recording fake with replies shaped as the Host sends them; every path and text is made up.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it, test } from 'node:test';

import { PROTOCOL_VERSION } from '../host-client/index.ts';
import type { Diagnostic, Envelope, HostClient, Request } from '../host-client/index.ts';
import { EXIT_FAILURE, EXIT_OK, EXIT_USAGE, runCli } from './index.ts';
import type { CliIo } from './index.ts';

const WORK = path.resolve('some', 'work');
const NODE = path.resolve('made-up', 'bin', 'node');
const ENTRY = path.resolve('made-up', 'atlas', 'gsd-atlas.js');
const HOOK = path.join(WORK, '.git', 'hooks', 'pre-commit');

const ok = (data: unknown): Envelope => ({ schema: 'gsd-atlas.git-hook/1', ok: true, data, diagnostics: [] });
const failure = (code: string, message: string): Envelope => ({
  schema: 'gsd-atlas.error/1',
  ok: false,
  data: null,
  diagnostics: [{ code, severity: 'error', message } satisfies Diagnostic],
});

async function run(argv: readonly string[], reply: Envelope | Error = ok({ installed: true, path: HOOK, line: 'made-up line' }), init = true) {
  const sent: Request[] = [];
  const client: HostClient = {
    handle(request) {
      sent.push(request);
      return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
    },
  };
  let stdout = '';
  let stderr = '';
  const environment = {
    home: WORK,
    cwd: WORK,
    platform: 'linux',
    env: {},
    mcp: { command: NODE, args: [] },
    skillsSource: WORK,
    claude: () => ({ cliEntry: ENTRY }),
  } as unknown as NonNullable<CliIo['init']>;
  const exit = await runCli(argv, {
    client,
    version: () => '0.0.0',
    stdout: { write: (text) => (stdout += text) },
    stderr: { write: (text) => (stderr += text) },
    cwd: WORK,
    ...(init ? { init: environment } : {}),
  });
  return { exit, stdout, stderr, sent };
}

test('git-hook install sends the Node and the entry of this command, with absolute directories', async () => {
  const plain = await run(['git-hook', 'install']);
  assert.deepEqual(plain.sent, [{ protocol: PROTOCOL_VERSION, kind: 'git_hook_install', args: { node: NODE, entry: ENTRY } }]);
  const chosen = await run(['git-hook', 'install', '--repo', 'a', '--cwd', 'b']);
  assert.deepEqual(chosen.sent[0]?.args, { repo: path.join(WORK, 'a'), cwd: path.join(WORK, 'b'), node: NODE, entry: ENTRY });
});

test('an installed hook is told by its path and how to remove it', async () => {
  const { exit, stdout, stderr } = await run(['git-hook', 'install']);
  assert.equal(exit, EXIT_OK, stderr);
  assert.equal(stdout, `Installed the pre-commit hook at ${HOOK}\nTo remove it, delete that file.\n`);
  assert.equal(stderr, '');
});

test('the text for a hook manager is printed as it is', async () => {
  const line = "pre-commit:\n  commands:\n    gsd-atlas:\n      run: |-\n        echo 'made up' >&2";
  const file = path.join(WORK, 'lefthook.yml');
  const { exit, stdout, stderr } = await run(['git-hook', 'install'], ok({ installed: false, found: 'lefthook', path: file, line }));
  assert.equal(exit, EXIT_OK, stderr);
  assert.ok(stdout.endsWith(`\n\n${line}\n`), stdout);
  const said = stdout.slice(0, -line.length);
  assert.match(said, /^This repository uses lefthook, so nothing was changed\.$/m);
  assert.ok(said.includes(file), said);
  assert.match(said, /lets a commit through with a warning where Atlas is not installed\./);
});

describe('what was found names the file the text belongs in', () => {
  const cases: ReadonlyArray<readonly [string, string, RegExp]> = [
    ['husky', path.join(WORK, '.husky', 'pre-commit'), /husky/],
    ['lefthook', path.join(WORK, 'lefthook.toml'), /written as YAML/],
    ['pre_commit_config', path.join(WORK, '.pre-commit-config.yaml'), /list under repos/],
    ['hooks_path', path.join(WORK, 'githooks', 'pre-commit'), /configured or linked folder/],
    ['pre_commit', HOOK, /already has a pre-commit hook/],
    ['some_later_manager', HOOK, /some_later_manager/],
  ];
  for (const [found, file, words] of cases) {
    it(found, async () => {
      const { exit, stdout } = await run(['git-hook', 'install'], ok({ installed: false, found, path: file, line: 'made-up line' }));
      assert.equal(exit, EXIT_OK);
      assert.match(stdout, words);
      assert.match(stdout, /nothing was changed/);
      assert.ok(stdout.includes(file), stdout);
      assert.ok(stdout.endsWith('\n\nmade-up line\n'), stdout);
    });
  }
});

test('characters of a path that a terminal obeys are escaped', async () => {
  const { stdout } = await run(['git-hook', 'install'], ok({ installed: true, path: '/made-up/a\u001bb\nc', line: '' }));
  assert.equal(stdout.split('\n')[0], 'Installed the pre-commit hook at /made-up/a\\u001bb\\u000ac');
});

test('outside a repository the error of the host is printed and the command ends with 2', async () => {
  const reply = failure('not_a_repo', 'repo must be an existing directory inside a git repository.');
  const { exit, stdout, stderr } = await run(['git-hook', 'install'], reply);
  assert.equal(exit, EXIT_FAILURE);
  assert.equal(stdout, `${JSON.stringify(reply)}\n`);
  assert.match(stderr, /^gsd-atlas: error not_a_repo: /);
});

test('a reply that can not be read, a client that fails and a build without the paths end with 2', async () => {
  for (const [reply, init, reason] of [
    [ok({ installed: 'yes' }), true, /git_hook_reply_unreadable/],
    [new Error('made-up failure'), true, /internal_error: made-up failure/],
    [ok({}), false, /git_hook_unavailable/],
  ] as const) {
    const { exit, stdout, stderr } = await run(['git-hook', 'install'], reply, init);
    assert.deepEqual([exit, stdout], [EXIT_FAILURE, ''], stderr);
    assert.match(stderr, reason);
  }
});

test('git-hook alone, another word, an argument and a stray flag are usage errors', async () => {
  for (const argv of [['git-hook'], ['git-hook', 'remove'], ['git-hook', 'install', 'now'], ['git-hook', 'install', '--json']]) {
    const { exit, stderr, sent } = await run(argv);
    assert.equal(exit, EXIT_USAGE, argv.join(' '));
    assert.match(stderr, /Usage: gsd-atlas/);
    assert.deepEqual(sent, [], argv.join(' '));
  }
  assert.match((await run(['--help'])).stdout, /gsd-atlas git-hook install \[--repo <dir>\] \[--cwd <dir>\]/);
});
