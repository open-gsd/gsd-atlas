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
import type { CommandRunner } from '../src/command-runner/index.ts';
import { systemClock } from '../src/facts/index.ts';
import { createGovernor } from '../src/governor/index.ts';
import { GrammarRunError, createGrammarEngine } from '../src/grammar-engine/index.ts';
import type { GrammarEngine } from '../src/grammar-engine/index.ts';
import { PROTOCOL_VERSION } from '../src/host-client/index.ts';
import { createHost } from '../src/host/index.ts';
import type { Host } from '../src/host/index.ts';
import { DEFAULT_INDEXER_CONFIG, createManualEventSource } from '../src/indexer/index.ts';
import type { EventSource } from '../src/indexer/index.ts';
import { createTempGitRepo, makeTempDir, realPath } from '../src/test-kit/index.ts';
import type { TempGitRepo } from '../src/test-kit/index.ts';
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

// Branches and worktrees (MAP-08). Each wait is for a state, and no case depends on the speed of the machine.

/** `main.ts` uses `load`; `idle.ts` uses nothing until a test makes it a user. */
const BASE: Readonly<Record<string, string>> = {
  'a.ts': 'export function load(): number {\n  return 1;\n}\n',
  'main.ts': "import { load } from './a';\nload();\n",
  'idle.ts': 'export const idle = 1;\n',
};
const USES = "import { load } from './a';\nload();\n";
/** Another version of the function, which only `there.ts` uses. */
const ELSEWHERE: Readonly<Record<string, string>> = {
  'a.ts': '// another version\nexport function load(n = 2): number {\n  return n;\n}\n',
  'main.ts': 'export const main = 1;\n',
  'there.ts': "import { load } from './a';\nload(3);\n",
};

/** Test-only ceiling on how long a state may take to come about on a busy machine. */
const CEILING_MS = 60_000;

async function until(label: string, check: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + CEILING_MS;
  while (!(await check())) {
    assert.ok(Date.now() < deadline, `timed out waiting for ${label}`);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 25);
    });
  }
}

function write(dir: string, files: Readonly<Record<string, string>>): void {
  for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), text);
}

async function commit(repo: TempGitRepo, dir: string, files: Readonly<Record<string, string>>): Promise<void> {
  write(dir, files);
  await repo.git(['-C', dir, 'add', '-A']);
  await repo.git(['-C', dir, 'commit', '-m', 'change']);
}

/** A repository with `BASE` in its main worktree and `ELSEWHERE` over it in a linked one. */
async function twoWorktrees(tmp: string): Promise<{ readonly repo: TempGitRepo; readonly main: string; readonly other: string }> {
  const repo = await createTempGitRepo({ runner: createRealRunner({ decide: allowAll }), world: { committed: BASE } });
  const where = path.join(tmp, 'other');
  await repo.git(['worktree', 'add', '-b', 'other', where]);
  const other = realPath(where);
  await commit(repo, other, ELSEWHERE);
  return { repo, main: repo.dir, other };
}

interface Seen {
  readonly users: readonly string[];
  /** The line of each definition that was found. */
  readonly lines: ReadonlyArray<number | undefined>;
  readonly gaps: readonly string[];
  readonly degraded: readonly string[];
  /** The files that the answer names as changed since they were read. */
  readonly changed: readonly string[];
  readonly result: Touched;
}

function seenIn(envelope: Envelope): Seen {
  const result = touched(envelope);
  const { incomplete } = result as Touched & { readonly incomplete?: { readonly changed?: readonly string[] } };
  return {
    users: filesOf(result.users.items),
    lines: result.targets.map((target) => target.line),
    gaps: result.gaps.map((gap) => gap.code),
    degraded: (envelope as { readonly degraded?: readonly string[] }).degraded ?? [],
    changed: incomplete?.changed ?? [],
    result,
  };
}

const marked = (seen: Seen): boolean => seen.gaps.includes('stale') && seen.degraded.includes('stale');
/** Nothing of the answer says that it can be behind the files. */
const current = (seen: Seen): boolean => !seen.gaps.includes('stale') && !seen.degraded.includes('reconciling') && seen.changed.length === 0;
const same = (a: readonly string[], b: readonly string[]): boolean => JSON.stringify(a) === JSON.stringify(b);

/** An MCP server over two built worktrees, with the file watcher of the product. */
async function servedWorktrees(t: TestContext) {
  const tmp = makeTempDir();
  const world = await twoWorktrees(tmp.path);
  const env: Record<string, string> = { ...world.repo.envOverlay, GSD_ATLAS_USER_DIR: path.join(tmp.path, 'user') };
  let server: McpClient | undefined;
  t.after(async () => {
    server?.kill();
    await server?.exit();
    await stopResidentHost(env);
    tmp.cleanup();
    world.repo.cleanup();
  });
  const composed = composeHost({ cwd: tmp.path, env: { ...process.env, ...env }, home: env['HOME'] as string, stderr: { write: () => true } });
  try {
    for (const dir of [world.main, world.other]) {
      const built = await composed.client.handle({ protocol: PROTOCOL_VERSION, kind: 'build', args: { repo: dir } });
      assert.equal(built.ok, true, JSON.stringify(built.diagnostics));
    }
  } finally {
    await composed.dispose();
  }
  server = startMcp({ cwd: world.main, env });
  await server.initialize();
  const client = server;
  const ask = async (worktree: string): Promise<Seen> => seenIn((await client.callTool('atlas_impact', { symbols: ['load'], worktree })).envelope);
  /** The answer of `worktree` once it names `users` and nothing says that it can be behind. */
  const reaches = async (worktree: string, users: readonly string[]): Promise<Seen> => {
    let last = await ask(worktree);
    await until(`the users ${users.join()} in ${path.basename(worktree)}`, async () => {
      last = await ask(worktree);
      return same(last.users, users) && current(last);
    });
    return last;
  };
  return { ...world, ask, reaches };
}

test('two worktrees get their own answers at the same moment', async (t) => {
  const { main, other, ask } = await servedWorktrees(t);
  const answers = await Promise.all([main, other, main, other].map(ask));
  for (const [at, seen] of answers.entries()) {
    const linked = at % 2 === 1;
    assert.deepEqual(seen.users, linked ? ['there.ts'] : ['main.ts'], String(at));
    // The definition that was read is the one of that worktree.
    assert.deepEqual(seen.lines, linked ? [2] : [1], String(at));
    assert.deepEqual(seen.gaps, [], String(at));
    for (const dir of [main, other]) assert.equal(JSON.stringify(seen.result).includes(dir), false, dir);
  }
});

test('a commit, a change of branch and an edit in one worktree reach its answer and leave the other as it was', async (t) => {
  const { repo, main, other, ask, reaches } = await servedWorktrees(t);
  const untouched = await reaches(main, ['main.ts']);
  await reaches(other, ['there.ts']);

  await commit(repo, other, { 'idle.ts': USES });
  await reaches(other, ['idle.ts', 'there.ts']);
  assert.deepEqual((await ask(main)).result, untouched.result, 'the commit changed nothing here');

  await repo.git(['switch', '-c', 'next']);
  await commit(repo, main, { 'main.ts': 'export const main = 2;\n', 'idle.ts': USES });
  await repo.git(['switch', '-']);
  await reaches(main, ['main.ts']);
  await repo.git(['switch', 'next']);
  await reaches(main, ['idle.ts']);

  // An edit that is in no commit adds a user, in a file that Atlas holds and in one that is new.
  write(main, { 'main.ts': USES });
  await reaches(main, ['idle.ts', 'main.ts']);
  write(main, { 'late.ts': USES });
  await reaches(main, ['idle.ts', 'late.ts', 'main.ts']);
  assert.deepEqual((await ask(other)).users, ['idle.ts', 'there.ts']);
});

/**
 * A runner whose `git ls-files` waits while `hold` is in force. Only a look that hashes a whole worktree lists with `-s`, so the
 * look after a change of HEAD stays unfinished, and a question is answered in the meantime.
 */
function heldListing() {
  const real = createRealRunner();
  let gate: Promise<void> = Promise.resolve();
  let release = (): void => {};
  let waiting = 0;
  const runner: CommandRunner = {
    run: async (spec, context) => {
      // `-s` is the listing of a snapshot. A question lists the names too, and it must not wait here.
      if (spec.args.includes('ls-files') && spec.args.includes('-s')) {
        waiting += 1;
        await gate;
      }
      return real.run(spec, context);
    },
    stream: (spec, context) => real.stream(spec, context),
  };
  return {
    runner,
    hold(): void {
      waiting = 0;
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
    },
    release: (): void => release(),
    waiting: (): number => waiting,
  };
}

/** A grammar engine whose parse fails for a source that holds the name of one of these two failures. */
function failingOn(engine: GrammarEngine): GrammarEngine {
  return {
    load: async (input) => {
      const grammar = await engine.load(input);
      return {
        name: grammar.name,
        abi: grammar.abi,
        run: async (source) => {
          for (const code of ['parse_failed', 'parse_timeout'] as const) {
            if (source.includes(`// ${code}`)) throw new GrammarRunError(code, 'as the test tells it');
          }
          return grammar.run(source);
        },
        dispose: () => grammar.dispose(),
      };
    },
    dispose: () => engine.dispose(),
  };
}

/** A Host in this process whose file watcher reports only what a test tells it to. */
async function drivenHost(t: TestContext, wrap: (engine: GrammarEngine) => GrammarEngine = (engine) => engine) {
  const tmp = makeTempDir();
  const world = await twoWorktrees(tmp.path);
  const manual = createManualEventSource();
  const listing = heldListing();
  const engine = wrap(createGrammarEngine());
  /** The roots with a file watcher now. */
  const watched = new Set<string>();
  const source: EventSource = {
    ...manual.source,
    subscribe: async (root, handler) => {
      const stop = await manual.source.subscribe(root, handler);
      watched.add(root);
      return async () => {
        watched.delete(root);
        await stop();
      };
    },
  };
  let host: Host | undefined;
  const start = async (): Promise<void> => {
    await host?.close();
    host = createHost({
      roots: {
        repoRoot: world.main,
        userDir: path.join(tmp.path, 'user'),
        builtinDir: path.resolve(import.meta.dirname, '..', 'modules'),
        npmRoots: [],
      },
      engine,
      runner: listing.runner,
      gitEnv: world.repo.envOverlay,
      governor: createGovernor({ clock: systemClock }),
      clock: systemClock,
      cwd: world.main,
      userDir: path.join(tmp.path, 'user'),
      cacheRoot: path.join(tmp.path, 'cache'),
      stateDir: path.join(tmp.path, 'state'),
      config: {},
      eventSource: () => source,
    });
  };
  t.after(async () => {
    listing.release();
    await host?.close();
    await engine.dispose();
    tmp.cleanup();
    world.repo.cleanup();
  });
  await start();
  const handle = async (kind: string, args: Record<string, unknown>): Promise<Envelope> =>
    (await (host as Host).handle({ protocol: PROTOCOL_VERSION, kind, args })) as unknown as Envelope;
  const build = async (dir: string): Promise<void> => {
    const built = await handle('build', { repo: dir });
    assert.equal(built.ok, true, JSON.stringify(built.diagnostics));
  };
  for (const dir of [world.main, world.other]) await build(dir);
  const ask = async (worktree: string): Promise<Seen> => seenIn(await handle('ask', { intent: 'impact', symbols: ['load'], repo: worktree }));
  const settled = async (worktree: string): Promise<Seen> => {
    let last = await ask(worktree);
    await until(`an answer of ${path.basename(worktree)} that is not behind`, async () => {
      last = await ask(worktree);
      return current(last);
    });
    return last;
  };
  /** `next` moves the use of `load` from `main.ts` to `idle.ts`; `added` adds a user in a new file. */
  const branches = async (): Promise<void> => {
    for (const [branch, files] of [
      ['next', { 'main.ts': 'export const main = 2;\n', 'idle.ts': USES }],
      ['added', { 'late.ts': USES }],
    ] as const) {
      await world.repo.git(['switch', '-c', branch]);
      await commit(world.repo, world.main, files);
      await world.repo.git(['switch', '-']);
    }
    manual.emitHead(world.main);
    await settled(world.main);
  };
  return { ...world, manual, listing, watched, start, handle, build, ask, settled, branches };
}

test('after git switch the next answer is that of the new branch or is marked stale', async (t) => {
  const { repo, main, manual, listing, ask, settled, branches } = await drivenHost(t);
  await branches();

  listing.hold();
  await repo.git(['switch', 'next']);
  manual.emitHead(main);
  await until('the look after the change of HEAD', () => listing.waiting() > 0);
  const during = await ask(main);
  // The store still holds the old branch here, so the answer must say so.
  assert.deepEqual(during.users, ['main.ts']);
  assert.equal(marked(during), true, JSON.stringify(during));

  listing.release();
  const after = await settled(main);
  assert.deepEqual(after.users, ['idle.ts']);
});

test('before the watcher reports a change of files that Atlas holds, the answer names them as changed', async (t) => {
  const { repo, main, ask, branches } = await drivenHost(t);
  await branches();

  write(main, { 'idle.ts': USES });
  const edited = await ask(main);
  assert.deepEqual(edited.changed, ['idle.ts'], JSON.stringify(edited));

  write(main, { 'idle.ts': BASE['idle.ts'] as string });
  await repo.git(['switch', 'next']);
  const switched = await ask(main);
  assert.deepEqual(switched.changed, ['idle.ts', 'main.ts'], JSON.stringify(switched));
});

test('before the watcher reports a new file, the answer does not look current', async (t) => {
  const { repo, main, ask, branches } = await drivenHost(t);
  await branches();

  await repo.git(['switch', 'added']);
  const seen = await ask(main);
  assert.equal(seen.users.includes('late.ts') || !current(seen), true, JSON.stringify(seen));
});

test('a new file that no event reported is named as changed, and a later answer has it', async (t) => {
  const { main, ask, reaches } = await drivenHost(t).then(async (host) => ({
    ...host,
    /** The answer once it has `users` and names no file as changed. */
    reaches: async (users: readonly string[]): Promise<void> => {
      await until(`the users ${users.join()}`, async () => {
        const last = await host.ask(host.main);
        return same(last.users, users) && current(last);
      });
    },
  }));
  write(main, { 'late.ts': USES });
  const first = await ask(main);
  assert.deepEqual([first.users, first.changed], [['main.ts'], ['late.ts']], JSON.stringify(first));
  // No event is ever emitted: the question itself handed the file to the Indexer.
  await reaches(['late.ts', 'main.ts']);
});

/** A user of `load` that is over the Indexer's cap on the size of a file. */
const LARGE = `${USES}// ${'x'.repeat(DEFAULT_INDEXER_CONFIG.maxFileBytes)}\n`;

test('a new file that is too large for the index is not named as new', async (t) => {
  const { main, ask } = await drivenHost(t);
  write(main, { 'large.ts': LARGE });
  const seen = await ask(main);
  assert.deepEqual([seen.changed, current(seen)], [[], true], JSON.stringify(seen));
});

/** How far the alpha back-end of `dir` is, as `status` says it. */
async function syncedOf(handle: (kind: string, args: Record<string, unknown>) => Promise<Envelope>, dir: string): Promise<string | undefined> {
  const { data } = (await handle('status', { repo: dir })) as unknown as {
    readonly data: { readonly code_map?: { readonly back_ends: ReadonlyArray<{ readonly id: string; readonly synced?: string }> } };
  };
  return data.code_map?.back_ends.find((each) => each.id === 'alpha')?.synced;
}

const checkOf = (seen: Seen): string[] =>
  filesOf((seen.result as { readonly incomplete?: { readonly check?: ReadonlyArray<{ readonly path: string }> } }).incomplete?.check ?? []);

test('a file that is too large and that the store holds as not read does not name it as changed', async (t) => {
  const { repo, main, ask, settled, start, build, handle } = await drivenHost(t);
  await commit(repo, main, { 'large.ts': LARGE });
  await start();
  await build(main);
  const seen = await settled(main);
  assert.deepEqual([seen.changed, seen.users], [[], ['main.ts']], JSON.stringify(seen));
  // Its text is still searched, so it is a place to examine.
  assert.deepEqual(checkOf(seen), ['large.ts'], JSON.stringify(seen));
  assert.equal(await syncedOf(handle, main), 'current');

  // Other content has not been tried, so it is not read, also with no event.
  write(main, { 'large.ts': USES });
  const other = await ask(main);
  assert.deepEqual(other.changed, ['large.ts'], JSON.stringify(other));
});

/** The answer stays marked: the store holds facts of a content that the file does not have any more. */
async function markedAsOld(host: Awaited<ReturnType<typeof drivenHost>>, restart: boolean): Promise<void> {
  const { main, ask, handle, start, build } = host;
  const marked = async (): Promise<void> => {
    const seen = await ask(main);
    assert.deepEqual([seen.changed, seen.gaps.includes('stale')], [['main.ts'], true], JSON.stringify(seen));
    assert.equal(await syncedOf(handle, main), 'behind');
  };
  await until('the file to be tried', async () => /"failed":\[\{/.test(JSON.stringify(await handle('status', { repo: main }))));
  await marked();
  // A new start of the Host reads and tries it again, and finds the same.
  if (!restart) return;
  await start();
  await build(main);
  await marked();
}

test('an indexed file that grows past the cap stays marked, because its old facts are held', async (t) => {
  const host = await drivenHost(t);
  await host.settled(host.main);
  write(host.main, { 'main.ts': LARGE });
  host.manual.emit(host.main, 'main.ts');
  await markedAsOld(host, true);

  write(host.main, { 'main.ts': USES });
  host.manual.emit(host.main, 'main.ts');
  await host.settled(host.main);
});

test('an indexed file that can not be parsed any more stays marked', async (t) => {
  const host = await drivenHost(t, failingOn);
  await host.settled(host.main);
  write(host.main, { 'main.ts': 'export const main = 3; // parse_failed\n' });
  host.manual.emit(host.main, 'main.ts');
  await markedAsOld(host, false);
});

test('a file that could not be parsed is not behind,and one whose parse ran out of time is', async (t) => {
  const { repo, main, ask, settled, start, build, handle } = await drivenHost(t, failingOn);
  await commit(repo, main, { 'broken.ts': `${USES}// parse_failed\n` });
  await start();
  await build(main);
  const seen = await settled(main);
  assert.deepEqual([seen.changed, checkOf(seen)], [[], ['broken.ts']], JSON.stringify(seen));
  assert.equal(await syncedOf(handle, main), 'current');

  // A new one is named until the Indexer has tried it.
  write(main, { 'broken-new.ts': '// parse_failed\n' });
  assert.deepEqual((await ask(main)).changed, ['broken-new.ts']);
  await until('the new file to be tried', async () => current(await ask(main)));

  await commit(repo, main, { 'slow.ts': '// parse_timeout\n' });
  await start();
  await build(main);
  const slow = await ask(main);
  assert.equal(slow.gaps.includes('stale'), true, JSON.stringify(slow));
  assert.equal(await syncedOf(handle, main), 'behind');
});

test('a target that is only in a new file is not found, and the answer says that files are not read', async (t) => {
  const { main, handle } = await drivenHost(t);
  const asked = async (args: Record<string, unknown>): Promise<Seen> => seenIn(await handle('ask', { intent: 'impact', repo: main, ...args }));
  /** Sorted: `stale` comes first where the Indexer still has the file of the question before. */
  const told = (seen: Seen): string[] => seen.result.gaps.map((gap) => `${gap.code} ${gap.about}`).sort();

  assert.deepEqual(told(await asked({ symbols: ['nothingHasThisName'] })), ['not_found nothingHasThisName']);
  assert.deepEqual(told(await asked({ paths: ['nothing.ts'] })), ['not_found nothing.ts']);

  for (const [file, args, about] of [
    ['only.ts', { symbols: ['onlyHere'] }, 'onlyHere'],
    ['other-only.ts', { paths: ['other-only.ts'] }, 'other-only.ts'],
  ] as const) {
    write(main, { [file]: 'export function onlyHere(): void {}\n' });
    const first = await asked(args);
    assert.deepEqual(told(first), [`not_found ${about}`, 'stale 1'], file);
    assert.equal(first.degraded.includes('stale'), true, file);
    // The question handed the file to the Indexer.
    await until(`a target in ${file}`, async () => (await asked(args)).result.targets.length > 0);
  }
});

test('of two changes in quick order the later one counts', async (t) => {
  const { main, manual, ask, settled } = await drivenHost(t);
  const emit = (file: string): void => manual.emit(main, file);
  assert.deepEqual((await ask(main)).users, ['main.ts']);

  write(main, { 'idle.ts': USES });
  emit('idle.ts');
  write(main, { 'idle.ts': 'export const idle = 3;\n', 'main.ts': 'export const main = 3;\n', 'late.ts': USES });
  for (const file of ['idle.ts', 'main.ts', 'late.ts']) emit(file);
  assert.deepEqual((await settled(main)).users, ['late.ts']);
});

test('two worktrees at one commit give the same answers', async (t) => {
  const { repo, main, settled } = await drivenHost(t);
  const where = path.join(path.dirname(main), 'twin');
  await repo.git(['worktree', 'add', '--detach', where]);
  const [first, twin] = [await settled(main), await settled(realPath(where))];
  assert.deepEqual(twin.users, ['main.ts']);
  assert.deepEqual(twin.result, first.result);
});

test('a worktree with no files answers with empty lists and no failure', async (t) => {
  const { repo, main, settled } = await drivenHost(t);
  const where = path.join(path.dirname(main), 'bare');
  await repo.git(['worktree', 'add', '--detach', where]);
  await repo.git(['-C', where, 'rm', '-r', '-q', '.']);
  const { result, gaps } = await settled(realPath(where));
  assert.deepEqual(result.targets, []);
  for (const group of ['users', 'tests', 'distant', 'subsystems', 'sdk'] as const) assert.deepEqual(result[group].items, [], group);
  assert.deepEqual(gaps, ['not_found']);
});

test('status shows one watcher for each awake worktree', async (t) => {
  const { repo, main, other, manual, watched, start, handle, build, ask } = await drivenHost(t);
  const where = path.join(path.dirname(main), 'idle-tree');
  await repo.git(['worktree', 'add', '--detach', where]);
  const third = realPath(where);
  await build(third);
  // A new host has no worktree awake.
  await start();
  const states = async (): Promise<Array<[string, string]>> => {
    const reply = await handle('atlas_status', { repo: main });
    assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
    const { states: listed } = reply.data as { readonly states: ReadonlyArray<{ readonly worktree: string; readonly state: string }> };
    return listed.map((each): [string, string] => [each.worktree, each.state]).sort(([a], [b]) => a.localeCompare(b));
  };
  assert.deepEqual([...watched], []);

  for (const dir of [main, other, main, other]) await ask(dir);
  await until('a watcher for each awake worktree', () => watched.size === 2);
  assert.deepEqual([...watched].sort(), [main, other].sort());
  assert.equal(manual.subscriptions(), 2, 'no worktree has a second watcher');
  assert.deepEqual(
    await states(),
    (
      [
        [main, 'awake'],
        [other, 'awake'],
        [third, 'asleep'],
      ] as Array<[string, string]>
    ).sort(([a], [b]) => a.localeCompare(b)),
  );
});
