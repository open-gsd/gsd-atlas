/**
 * The Code Map end to end (ADR 34, proposed): `atlas_impact` asked through the real stdio MCP server, over a real index
 * of a small repository. `code_impact` is asked in the same test and still answers as before.
 *
 * It lives under scripts because it composes the whole stack, which the adapter lint forbids inside src/mcp-shim.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { composeHost } from '../src/bin/compose.ts';
import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { PROTOCOL_VERSION } from '../src/host-client/index.ts';
import { createTempGitRepo, makeTempDir } from '../src/test-kit/index.ts';
import { startMcp } from './test-helpers/mcp-client.ts';
import type { Envelope, McpClient } from './test-helpers/mcp-client.ts';
import { stopResidentHost } from './test-helpers/resident-host.ts';

/** `b.ts` and `c.ts` use `load`; `d.ts` uses it only through `run`. One test imports it, one only names its file. */
const FILES: Readonly<Record<string, string>> = {
  'a.ts': 'export function load(): number {\n  return 1;\n}\n',
  'b.ts': "import { load } from './a';\nexport function run(): number {\n  return load();\n}\n",
  'c.ts': "import { load } from './a';\nexport function main(): number {\n  return load();\n}\n",
  'd.ts': "import { run } from './b';\nexport function other(): number {\n  return run();\n}\n",
  'load.test.ts': "import { load } from './a';\nload();\n",
  'test/start.ts': "export const script = 'node ./a.ts';\n",
};

interface Row {
  readonly name: string;
  readonly path: string;
  readonly line?: number;
  readonly hop?: number;
  readonly citation?: string;
}

interface FileRow {
  readonly path: string;
  readonly hop: number;
  readonly uses: number;
  readonly of: readonly string[];
  readonly places: ReadonlyArray<{ readonly name: string; readonly citation?: string }>;
}

interface Files {
  readonly items: readonly FileRow[];
  readonly back_end: string | null;
  readonly tier: string;
  readonly total: number;
}

interface Touched {
  readonly targets: readonly Row[];
  readonly users: Files;
  readonly tests: Omit<Files, 'items'> & {
    readonly note: string;
    readonly items: ReadonlyArray<FileRow & { readonly named_in_text?: boolean; readonly lines?: readonly number[] }>;
  };
  readonly distant: Files;
  readonly subsystems: {
    readonly items: ReadonlyArray<{ readonly path: string; readonly files: number; readonly hop?: number; readonly by: string }>;
    readonly total: number;
  };
  readonly gaps: ReadonlyArray<{ readonly code: string; readonly about: string; readonly text: string }>;
}

/** A temporary repository whose index was built by a real Host, and an MCP server that runs in it. */
async function serve(t: TestContext): Promise<{ readonly server: McpClient; readonly secrets: readonly string[] }> {
  const tmp = makeTempDir();
  const repo = await createTempGitRepo({ runner: createRealRunner({ decide: allowAll }), world: { committed: FILES } });
  const env: Record<string, string> = { ...repo.envOverlay, GSD_ATLAS_USER_DIR: path.join(tmp.path, 'user') };
  let server: McpClient | undefined;
  t.after(async () => {
    server?.kill();
    await server?.exit();
    await stopResidentHost(env);
    tmp.cleanup();
    repo.cleanup();
  });
  const composed = composeHost({ cwd: tmp.path, env: { ...process.env, ...env }, home: env['HOME'] as string, stderr: { write: () => true } });
  try {
    const built = await composed.client.handle({ protocol: PROTOCOL_VERSION, kind: 'build', args: { repo: repo.dir } });
    assert.equal(built.ok, true, JSON.stringify(built.diagnostics));
  } finally {
    await composed.dispose();
  }
  server = startMcp({ cwd: repo.dir, env });
  await server.initialize();
  return { server, secrets: [tmp.path, fs.realpathSync(tmp.path), repo.dir, fs.realpathSync(repo.dir)] };
}

function touched(envelope: Envelope): Touched {
  assert.equal(envelope.ok, true, JSON.stringify(envelope.diagnostics));
  assert.equal(envelope.schema, 'gsd-atlas.answer/1');
  const { result } = envelope.data as { readonly result: Touched | null };
  assert.equal(Array.isArray(result?.targets), true, `the result has targets and users: ${JSON.stringify(result)?.slice(0, 200)}`);
  return result as Touched;
}

const filesOf = (rows: ReadonlyArray<{ readonly path: string }>): string[] => rows.map((row) => row.path);

test('atlas_impact gives the targets and the files that use them, and code_impact answers as before', async (t) => {
  const { server, secrets } = await serve(t);
  const asked = async (args: Record<string, unknown>): Promise<Envelope> => (await server.callTool('atlas_impact', args)).envelope;

  const bySymbol = await asked({ symbols: ['load'] });
  const result = touched(bySymbol);
  assert.deepEqual(
    result.targets.map(({ name, path: file, line }) => ({ name, file, line })),
    [{ name: 'load', file: 'a.ts', line: 1 }],
  );
  assert.deepEqual(filesOf(result.users.items), ['b.ts', 'c.ts']);
  assert.deepEqual(filesOf(result.distant.items), ['d.ts']);
  // The order of D-14, in the files and in the fields of the answer.
  assert.deepEqual(Object.keys(result), ['targets', 'users', 'tests', 'distant', 'subsystems', 'gaps']);
  assert.deepEqual(result.subsystems.items, [
    { path: '.', files: 4, hop: 1, by: 'path' },
    { path: 'test', files: 1, by: 'path' },
  ]);
  assert.deepEqual(
    result.tests.items.map((file) => [file.path, file.named_in_text ?? false, file.lines]),
    [
      ['load.test.ts', false, undefined],
      ['test/start.ts', true, [1]],
    ],
  );
  assert.equal(result.tests.note, 'A test can be missing from this list.');
  assert.deepEqual(result.users.items[0]?.of, ['load']);
  assert.equal(result.users.back_end, 'alpha');
  assert.equal(result.users.tier, 'grammar');
  assert.equal(result.users.total, result.users.items.length);
  assert.deepEqual(result.gaps, []);
  const cited = (bySymbol as { readonly citations?: ReadonlyArray<{ readonly id: string; readonly path: string }> }).citations;
  const citations = new Map((cited ?? []).map((each) => [each.id, each.path]));
  for (const row of result.targets) assert.equal(citations.get(row.citation as string), row.path, row.name);
  for (const file of [...result.users.items, ...result.tests.items, ...result.distant.items]) {
    for (const place of file.places) assert.equal(citations.get(place.citation as string), file.path, place.name);
  }

  const byPath = touched(await asked({ paths: ['a.ts'] }));
  assert.deepEqual(
    byPath.targets.map((row) => row.path),
    ['a.ts'],
  );
  assert.deepEqual(filesOf(byPath.users.items), ['b.ts', 'c.ts']);

  const missing = touched(await asked({ symbols: ['nothingHasThisName'] }));
  assert.deepEqual(missing.targets, []);
  assert.deepEqual(missing.users.items, []);
  assert.deepEqual(
    missing.gaps.map((gap) => [gap.code, gap.about]),
    [['not_found', 'nothingHasThisName']],
  );

  // A path with a line names what is defined there. With a symbol, one path keeps to the definitions in that file.
  const byLine = touched(await asked({ paths: ['a.ts:2'] }));
  assert.deepEqual(
    byLine.targets.map((row) => row.name),
    ['load'],
  );
  assert.deepEqual(filesOf(byLine.users.items), ['b.ts', 'c.ts']);
  assert.deepEqual(touched(await asked({ symbols: ['load'], paths: ['b.ts'] })).targets, []);

  // The budget cuts rows from the end; their numbers and the gaps say so.
  const small = await asked({ symbols: ['load'], budget_tokens: 1 });
  const cut = touched(small);
  assert.equal(cut.users.items.length < cut.users.total, true);
  assert.equal(cut.users.total, result.users.total);
  assert.deepEqual(
    cut.gaps.map((gap) => [gap.code, gap.about]),
    [
      ['capped', 'users'],
      ['capped', 'tests'],
      ['capped', 'distant'],
      ['capped', 'subsystems'],
    ],
  );

  // A path that leaves the repository is only looked up in the index, and no answer says where the repository is.
  const outside = await asked({ paths: ['../../etc/passwd'] });
  assert.deepEqual(touched(outside).targets, []);
  for (const secret of secrets) {
    for (const envelope of [bySymbol, outside]) assert.equal(JSON.stringify(envelope).includes(secret), false, secret);
  }

  const old = (await server.callTool('code_impact', { name: 'load' })).envelope;
  assert.equal(old.schema, 'gsd-atlas.code-impact/1');
  const rows = (old.data as { readonly results: readonly Row[] }).results;
  assert.equal(rows.some((row) => row.name === 'run' && row.hop === 1), true);
  assert.equal(rows.some((row) => row.name === 'other' && row.hop === 2), true);
});
