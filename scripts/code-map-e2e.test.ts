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
import { NODE_VERSION, PACKAGE, ruleWorld } from './test-helpers/rule-world.ts';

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
  readonly sdk: {
    readonly items: ReadonlyArray<{
      readonly symbol: string;
      readonly uses: number;
      readonly places: ReadonlyArray<{ readonly path: string; readonly line: number; readonly citation?: string }>;
      readonly facts: ReadonlyArray<{ readonly sdk: string; readonly text_ref?: string; readonly source?: string; readonly listed?: boolean }> | null;
    }>;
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
  assert.deepEqual(Object.keys(result), ['targets', 'users', 'tests', 'distant', 'subsystems', 'sdk', 'gaps']);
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

/**
 * A module with a direct user, a test, a user of the user and a package of its own that imports `node:fs`. The catalog of
 * the world is made up: it lists `node:widgets` and nothing of `node:fs`.
 */
const WORLD: Readonly<Record<string, string>> = {
  'package.json': PACKAGE,
  'src/load.js': "import { polish } from 'node:widgets';\nexport const load = () => polish();\n",
  'src/main.js': "import { load } from './load.js';\nload();\n",
  'src/start.js': "import './main.js';\n",
  'src/load.test.js': "import { load } from './load.js';\nload();\n",
  'tool/package.json': '{ "name": "tool", "type": "module" }\n',
  'tool/bin/run.js': [
    "import fs, { promises } from 'node:fs';",
    "import { load } from '../../src/load.js';",
    'export const run = () => load(fs, promises.readFile);',
    '',
  ].join('\n'),
};

interface Incomplete {
  readonly text: string;
  readonly why: ReadonlyArray<{ readonly code: string; readonly text: string }>;
  readonly check: ReadonlyArray<{ readonly path: string; readonly lines: readonly number[]; readonly in_text_only?: boolean }>;
  readonly check_total: number;
  readonly watermark?: { readonly seq: number };
}

test('atlas_impact names a computed load that could take a target, and counts one that could take anything', async (t) => {
  const world = await ruleWorld(t, {
    profile: {
      files: {
        'package.json': PACKAGE,
        'src/load.js': 'export const load = () => 1;\n',
        'src/any.js': 'export const any = (name) => import(name);\n',
        'src/named.js': "export const named = () => import(new URL('.', import.meta.url).pathname + '/load.js');\n",
        'src/other.js': "export const other = () => import(new URL('.', import.meta.url).pathname + '/other.js');\n",
      },
    },
  });
  const agent = await world.agent();
  const envelope = (await agent.callTool('atlas_impact', { symbols: ['load'], worktree: world.repo.dir })).envelope;
  const { incomplete } = touched(envelope) as Touched & { readonly incomplete?: Incomplete & { readonly computed_total: number } };
  assert.deepEqual(incomplete?.check, [{ path: 'src/named.js', lines: [1] }]);
  assert.deepEqual([incomplete?.check_total, incomplete?.computed_total], [1, 1]);
  // `named.js` also holds the word, in the path that it loads.
  assert.deepEqual(
    incomplete?.why.map((why) => why.code),
    ['name_found_in_text', 'computed_path'],
  );
});

test('atlas_impact puts the files to check first, when its users may be incomplete', async (t) => {
  const world = await ruleWorld(t, {
    profile: {
      files: {
        'package.json': PACKAGE,
        'src/load.js': 'export const load = () => 1;\n',
        'src/main.js': "import { load } from './load.js';\nload();\n",
        'src/table.js': 'export const read = (bag) => bag.all.load();\n',
        'src/words.js': '// call load first\nexport const words = 1;\n',
      },
    },
  });
  const agent = await world.agent();
  const envelope = (await agent.callTool('atlas_impact', { symbols: ['load'], worktree: world.repo.dir })).envelope;
  const result = touched(envelope) as Touched & { readonly incomplete?: Incomplete };
  assert.equal(Object.keys(result)[0], 'incomplete');
  assert.deepEqual(filesOf(result.users.items), ['src/main.js']);
  assert.deepEqual(result.incomplete?.check, [
    { path: 'src/table.js', lines: [1] },
    { path: 'src/words.js', lines: [1], in_text_only: true },
  ]);
  assert.equal(result.incomplete?.check_total, 2);
  assert.deepEqual(
    result.incomplete?.why.map((why) => why.code),
    ['name_found_in_text'],
  );
  assert.equal(typeof result.incomplete?.watermark?.seq, 'number');
  assert.match(result.incomplete?.text ?? '', /check/);
});

test('a token budget that leaves out users makes the list one that files are missing from', async (t) => {
  const users = Object.fromEntries(
    Array.from({ length: 12 }, (_, at) => [`src/user${String(at + 10)}.js`, "import { load } from './load.js';\nload();\n"]),
  );
  const world = await ruleWorld(t, { profile: { files: { 'package.json': PACKAGE, 'src/load.js': 'export const load = () => 1;\n', ...users } } });
  const agent = await world.agent();
  const asked = async (budget: number) =>
    touched((await agent.callTool('atlas_impact', { symbols: ['load'], worktree: world.repo.dir, budget_tokens: budget })).envelope) as Touched & {
      readonly incomplete?: Incomplete;
    };

  const whole = await asked(8000);
  assert.deepEqual([whole.incomplete, whole.users.items.length], [undefined, 12]);

  const short = await asked(900);
  assert.equal(Object.keys(short)[0], 'incomplete');
  assert.ok(short.users.items.length < 12, String(short.users.items.length));
  assert.deepEqual(
    short.incomplete?.why.map((why) => why.code),
    ['list_capped'],
  );
  assert.deepEqual([short.incomplete?.check, short.incomplete?.check_total], [[], 0]);
});

test('the five groups come as users, tests, distant files, subsystems and SDK uses', async (t) => {
  const world = await ruleWorld(t, { profile: { files: WORLD } });
  const agent = await world.agent();
  const envelope = (await agent.callTool('atlas_impact', { paths: ['src/load.js'], worktree: world.repo.dir, budget_tokens: 8000 })).envelope;
  const result = touched(envelope);
  const groups = ['users', 'tests', 'distant', 'subsystems', 'sdk'] as const;
  assert.deepEqual(
    Object.keys(result).filter((key) => (groups as readonly string[]).includes(key)),
    [...groups],
  );
  for (const group of groups) assert.ok(result[group].items.length > 0, group);
  // The folder of the nearest `package.json` below the root, which the index does not hold, or else two folders.
  assert.deepEqual(result.subsystems.items, [
    { path: 'src', files: 3, hop: 1, by: 'path' },
    { path: 'tool', files: 1, hop: 1, by: 'package' },
  ]);

  // The target's own imports come first, then those of its direct users. `start.js` uses it only through `main.js`.
  assert.deepEqual(
    result.sdk.items.map((use) => [use.symbol, use.places.map((place) => `${place.path}:${String(place.line)}`)]),
    [
      ['node:widgets#polish', ['src/load.js:1']],
      ['node:fs#promises', ['tool/bin/run.js:1']],
      ['node:fs', ['tool/bin/run.js:1']],
      ['node:fs#promises.readFile', ['tool/bin/run.js:3']],
    ],
  );
  const [polish, ...others] = result.sdk.items;
  assert.deepEqual(
    polish?.facts?.map((fact) => fact.sdk),
    [`node:${NODE_VERSION}`],
  );
  // The declaration of an SDK is text of its vendor or of an installed package, so it stands behind the fence.
  const fenced = (envelope as { readonly untrusted_text?: { readonly entries: ReadonlyArray<{ readonly ref: string; readonly text: string }> } }).untrusted_text;
  assert.match(fenced?.entries.find((entry) => entry.ref === polish?.facts?.[0]?.text_ref)?.text ?? '', /polish/);
  assert.deepEqual(
    others.map((use) => use.facts),
    [null, null, null],
  );
  assert.deepEqual(result.gaps, []);
});

test('atlas_impact answers over files that are not written yet, and the next answer is as before', async (t) => {
  const { server } = await serve(t);
  type Marked = Omit<Touched, 'users'> & {
    readonly pending?: readonly string[];
    readonly users: { readonly items: ReadonlyArray<FileRow & { readonly pending?: boolean }> };
  };
  const asked = async (args: Record<string, unknown>): Promise<Marked> =>
    touched((await server.callTool('atlas_impact', { symbols: ['load'], ...args })).envelope) as Marked;
  const rows = (answer: Marked) => answer.users.items.map((file) => [file.path, file.pending ?? false]);

  const before = await asked({});
  const answer = await asked({
    pending: [
      // A relative path of a file that is not on disk, one that goes away and one that is no source file.
      { path: './e.ts', content: "import { load } from './a';\nload();\n" },
      { path: 'c.ts', content: null },
      { path: 'package.json', content: '{}' },
    ],
  });
  assert.deepEqual(rows(answer), [
    ['b.ts', false],
    ['e.ts', true],
  ]);
  assert.deepEqual(answer.pending, ['c.ts', 'e.ts']);
  assert.deepEqual(
    answer.gaps.map((gap) => [gap.code, gap.about]),
    [['pending_not_read', 'package.json']],
  );
  assert.equal(answer.users.items[1]?.places[0]?.citation === undefined, false, 'a line of the content is cited');

  const after = await asked({});
  assert.deepEqual(after, before);
  assert.equal('pending' in after, false);
});
