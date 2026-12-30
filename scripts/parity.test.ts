/**
 * CLI and MCP parity as real processes (QRY-04, QRY-05; plan 02-25): the same request against the same index returns
 * identical JSON from `src/bin/gsd-atlas.ts` and from `src/bin/gsd-atlas-mcp.ts`. Both are started through the
 * CommandRunner (`createRealRunner`, no shell) in an isolated environment (HOME, user directory, git configuration).
 *
 * The comparison is on strings: the CLI's stdout line equals the MCP result text after the per-response nonce is
 * replaced by a fixed token. Nothing else is masked, except the one named clock field of `atlas_status` (see the
 * health case, which compares two SETTLED snapshots: each surface is asked until the product itself reports no
 * Reconcile in flight, because the two surfaces are two processes with a start-up Reconcile each and an answer given
 * mid-Reconcile is honestly `reconciling`). A failure prints the stderr of both processes.
 *
 * Order matters and is deliberate: a CLI run is its own process, so it is the writer-lease leader only while no MCP
 * server holds the lease. Every case therefore runs its CLI requests first (each process exits and releases the
 * lease) and starts the server afterwards, so both surfaces answer as the leader and the answers are comparable
 * byte for byte. The two-process case, where one of them is a follower, is in product-e2e.test.ts.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';

import { allowAll, createRealRunner } from '../src/command-runner/index.ts';
import { CLI_BIN, FORGED_FENCE, INJECTION_SENTENCE, maskNonce, withFixture } from './test-helpers/fixture-repo.ts';
import type { CliRun, FixtureRepo } from './test-helpers/fixture-repo.ts';
import type { Envelope } from './test-helpers/mcp-client.ts';
import { untilSettled } from './test-helpers/settle.ts';

interface Row {
  readonly name: string;
  readonly path: string;
  readonly line: number;
  readonly citation: string;
  readonly [key: string]: unknown;
}

const rowsOf = (envelope: Envelope): Row[] => (envelope.data as { results: Row[] }).results;

/** How often and how long the health case asks before it gives up on the product settling. */
const SETTLE = { attempts: 40, delayMs: 250 } as const;

/** The product's own word for at rest: no Reconcile in flight, nothing queued or running, healthy, and a Reconcile has finished once. */
function isSettled(envelope: Envelope): boolean {
  const data = envelope.data as { health?: string; indexer?: { reconciling?: boolean; queued?: number; running?: number; lastReconcileAt?: number | null } } | undefined;
  const indexer = data?.indexer;
  return (
    data?.health === 'ok' &&
    indexer?.reconciling === false &&
    indexer.queued === 0 &&
    indexer.running === 0 &&
    typeof indexer.lastReconcileAt === 'number'
  );
}

/** The one JSON line a CLI run printed, without its newline. */
function cliLine(run: CliRun): string {
  assert.ok(run.stdout.endsWith('\n') && run.stdout.indexOf('\n') === run.stdout.length - 1, `stdout must be one JSON line, got ${JSON.stringify(run.stdout)}`);
  return run.stdout.slice(0, -1);
}

/** Build the index with the CLI; the process exits afterwards, so the lease is free for the next process. */
async function build(fixture: FixtureRepo, repo = fixture.dir): Promise<void> {
  const built = await fixture.cli(['build', '--repo', repo]);
  assert.equal(built.code, 0, built.stderr);
}

/** One request, asked of both surfaces. */
interface Plan {
  readonly cli: readonly string[];
  readonly tool: string;
  readonly args: Record<string, unknown>;
}

/** What the two surfaces answered to one {@link Plan}. */
interface Pair {
  readonly code: number | null;
  readonly line: string;
  readonly text: string;
  readonly isError: boolean | undefined;
  readonly envelope: Envelope;
}

/**
 * Run every plan through the CLI (one process each), then through one MCP server, and assert that the CLI line equals
 * the MCP result text for each after `mask`. The mask defaults to replacing the nonce only.
 */
async function askBoth(fixture: FixtureRepo, plans: readonly Plan[], mask: (text: string) => string = maskNonce): Promise<Pair[]> {
  const runs: CliRun[] = [];
  for (const plan of plans) runs.push(await fixture.cli(plan.cli));
  const server = fixture.mcp();
  await server.initialize();
  const pairs: Pair[] = [];
  for (const [index, plan] of plans.entries()) {
    const run = runs[index] as CliRun;
    const line = cliLine(run);
    const call = await server.callTool(plan.tool, plan.args);
    const text = call.result.content[0]?.text ?? '';
    assert.equal(mask(line), mask(text), `the CLI line and the MCP result text for ${plan.tool} ${JSON.stringify(plan.args)} differ`);
    pairs.push({ code: run.code, line, text, isError: call.result.isError, envelope: call.envelope });
  }
  const exit = await server.close();
  assert.equal(exit.exitCode, 0, server.stderrText());
  return pairs;
}

describe('CLI and MCP parity on the TypeScript import chain', () => {
  it('find: the CLI stdout line equals the MCP result text after the nonce is masked, with the definition cited', async () => {
    await withFixture('ts-three-files', async (fixture) => {
      await build(fixture);
      const [pair] = await askBoth(fixture, [{ cli: ['find', 'parse', '--repo', fixture.dir], tool: 'code_find', args: { name: 'parse', repo: fixture.dir } }]);
      assert.ok(pair !== undefined);
      assert.equal(pair.code, 0);
      assert.notEqual(pair.isError, true, pair.text);
      const envelope = pair.envelope;
      assert.equal(envelope.schema, 'gsd-atlas.code-find/1');
      assert.equal(envelope.ok, true);
      const first = rowsOf(envelope)[0];
      assert.equal(first?.name, 'parse');
      assert.equal(first?.path, 'a.ts');
      assert.equal(first?.line, 1);
      const citations = envelope['citations'] as Array<{ id: string; path: string }>;
      assert.ok(citations.some((citation) => citation.id === first?.citation && citation.path === 'a.ts'), 'the definition is cited');
      const fenced = envelope['untrusted_text'] as { nonce: string; entries: Array<{ text: string }> };
      assert.ok(fenced.nonce !== '' && fenced.entries.some((entry) => entry.text.includes('function parse')), 'the matched line is fenced');
    });
  });

  it('refs: identical JSON, with the call in b.ts inside load as the reference', async () => {
    await withFixture('ts-three-files', async (fixture) => {
      await build(fixture);
      const [pair] = await askBoth(fixture, [{ cli: ['refs', 'parse', '--repo', fixture.dir], tool: 'code_refs', args: { name: 'parse', repo: fixture.dir } }]);
      assert.equal(pair?.envelope.schema, 'gsd-atlas.code-refs/1');
      assert.equal(pair.code, 0);
      assert.ok(rowsOf(pair.envelope).some((row) => row.path === 'b.ts' && row['enclosing'] === 'load' && row['confidence'] === 'INFERRED'));
    });
  });

  it('context: identical JSON, with the definition, its export and the reference', async () => {
    await withFixture('ts-three-files', async (fixture) => {
      await build(fixture);
      const [pair] = await askBoth(fixture, [
        { cli: ['context', 'parse', '--repo', fixture.dir, '--path', 'a.ts'], tool: 'code_context', args: { name: 'parse', path: 'a.ts', repo: fixture.dir } },
      ]);
      assert.equal(pair?.envelope.schema, 'gsd-atlas.code-context/1');
      assert.equal(pair.code, 0);
      const sections = rowsOf(pair.envelope).map((row) => `${String(row['section'])}:${row.path}`);
      assert.deepEqual(sections, ['definition:a.ts', 'export:a.ts', 'reference:b.ts']);
    });
  });

  it('impact: identical JSON, and the four ADR-shaped items come back through both surfaces with their confidences', async () => {
    await withFixture('ts-three-files', async (fixture) => {
      await build(fixture);
      const [pair] = await askBoth(fixture, [
        { cli: ['impact', 'parse', '--repo', fixture.dir, '--depth', '2'], tool: 'code_impact', args: { name: 'parse', depth: 2, repo: fixture.dir } },
      ]);
      assert.equal(pair?.envelope.schema, 'gsd-atlas.code-impact/1');
      assert.equal(pair.code, 0);
      const items = rowsOf(pair.envelope).map((row) => [row['hop'], row['via'], row.name, row['confidence'], row['chain_confidence']]);
      assert.deepEqual(items, [
        [1, 'call', 'load', 'INFERRED', 'INFERRED'],
        [1, 'import', 'b.ts', 'EXTRACTED', 'EXTRACTED'],
        [2, 'call', 'main', 'INFERRED', 'INFERRED'],
        [2, 'import', 'c.ts', 'EXTRACTED', 'EXTRACTED'],
      ]);
    });
  });

  it('health: identical JSON once both surfaces are settled, except the one clock field lastReconcileAt, which is masked by name and asserted to be a time', async () => {
    await withFixture('ts-three-files', async (fixture) => {
      await build(fixture);
      const clock = /"lastReconcileAt":(\d+|null)/g;
      const seen: string[] = [];
      const mask = (text: string): string =>
        maskNonce(text).replace(clock, (_whole, value: string) => {
          seen.push(value);
          return '"lastReconcileAt":CLOCK';
        });
      // The two surfaces are two processes with a start-up Reconcile each (D-02: a request waits at most the approved
      // deadline and then honestly answers `reconciling`), so equality holds only when both are at rest. Each side is
      // asked until the PRODUCT says it is settled; a Reconcile that never ends fails with the last observation.
      const cli = await untilSettled(
        async () => {
          const run = await fixture.cli(['health', '--repo', fixture.dir]);
          const line = cliLine(run);
          return { run, line, envelope: JSON.parse(line) as Envelope };
        },
        (answer) => isSettled(answer.envelope),
        SETTLE,
      );
      const server = fixture.mcp();
      await server.initialize();
      const call = await untilSettled(() => server.callTool('atlas_status', { repo: fixture.dir }), (answer) => isSettled(answer.envelope), SETTLE);
      const text = call.result.content[0]?.text ?? '';
      assert.equal(mask(cli.line), mask(text), 'the CLI line and the MCP result text for atlas_status differ with both surfaces settled');
      const exit = await server.close();
      assert.equal(exit.exitCode, 0, server.stderrText());

      assert.equal(cli.envelope.schema, 'gsd-atlas.atlas-status/1');
      assert.equal(cli.run.code, 0);
      assert.equal(seen.length, 2, 'the clock field was found exactly once in the CLI line and once in the MCP text');
      assert.ok(seen.every((value) => /^\d+$/.test(value)), `the reconcile time is a number on both surfaces, got ${seen.join(',')}`);
      // governor.running is not masked: the equality above compares it strictly.
      const data = cli.envelope.data as { health: string; store: { writerLeaseHeld: boolean } };
      assert.equal(data.health, 'ok');
      assert.equal(data.store.writerLeaseHeld, true);
    });
  });

  it('lang_list: the MCP tool lists typescript and javascript as built-in modules, and `lang list` prints the same module entries', async () => {
    await withFixture('ts-three-files', async (fixture) => {
      const builtinDir = path.resolve(import.meta.dirname, '..', 'modules');
      const cli = await fixture.cli(['lang', 'list', '--builtin-dir', builtinDir]);
      assert.equal(cli.code, 0, cli.stderr);
      const server = fixture.mcp();
      await server.initialize();
      const call = await server.callTool('lang_list', {});
      assert.notEqual(call.result.isError, true);
      assert.equal(call.envelope.schema, 'gsd-atlas.lang-list/1');
      const fromMcp = (call.envelope.data as { modules: Array<{ id?: string; name?: string; source?: string }> }).modules;
      const fromCli = (JSON.parse(cliLine(cli)) as Envelope).data as { modules: unknown[] };
      const ids = fromMcp.map((module) => module.id ?? module.name);
      assert.ok(ids.includes('typescript') && ids.includes('javascript'), `built-in modules: ${JSON.stringify(ids)}`);
      assert.deepEqual(fromCli.modules, fromMcp);
      await server.close();
    });
  });
});

describe('CLI and MCP agree on failures and exit codes', () => {
  it('not_indexed exit 2: find on a never-built repository exits 2, and the MCP result is isError with the same JSON', async () => {
    await withFixture('ts-three-files', async (fixture) => {
      const [pair] = await askBoth(fixture, [{ cli: ['find', 'parse', '--repo', fixture.dir], tool: 'code_find', args: { name: 'parse', repo: fixture.dir } }]);
      assert.equal(pair?.code, 2);
      assert.equal(pair.isError, true);
      assert.equal(pair.envelope.ok, false);
      assert.equal(pair.envelope.diagnostics[0]?.code, 'not_indexed');
    });
  });

  it('not_a_repo: a directory that is not a repository exits 2, and the MCP result is isError with the same JSON', async () => {
    await withFixture('ts-three-files', async (fixture) => {
      const [pair] = await askBoth(fixture, [{ cli: ['find', 'parse', '--repo', fixture.outside], tool: 'code_find', args: { name: 'parse', repo: fixture.outside } }]);
      assert.equal(pair?.code, 2);
      assert.equal(pair.isError, true);
      assert.equal(pair.envelope.diagnostics[0]?.code, 'not_a_repo');
    });
  });

  it('usage exit 1: find with no name exits 1 with nothing on stdout, and bad numbers never reach the Host', async () => {
    await withFixture('ts-three-files', async (fixture) => {
      const noName = await fixture.cli(['find', '--repo', fixture.dir]);
      assert.equal(noName.code, 1);
      assert.equal(noName.stdout, '');
      assert.match(noName.stderr, /Usage: gsd-atlas/);
      const badBudget = await fixture.cli(['find', 'parse', '--budget', 'many', '--repo', fixture.dir]);
      assert.equal(badBudget.code, 1);
      assert.equal(badBudget.stdout, '');
    });
  });

  it('exit 0 on the leaderless repository: build and maintain succeed when no other process holds the lease', async () => {
    await withFixture('ts-three-files', async (fixture) => {
      await build(fixture);
      const maintained = await fixture.cli(['maintain', '--repo', fixture.dir]);
      assert.equal(maintained.code, 0, maintained.stderr);
      assert.equal((JSON.parse(cliLine(maintained)) as Envelope).ok, true);
      const rebuilt = await fixture.cli(['build', '--repo', fixture.dir]);
      assert.equal(rebuilt.code, 0, rebuilt.stderr);
    });
  });
});

describe('CLI and MCP agree on budgets and cursors', () => {
  it('budget cursor: a 40-token budget truncates with the same cursor on both surfaces, the second page is equal, and a changed cursor is bad_cursor on both', async () => {
    await withFixture('ts-three-files', async (fixture) => {
      await build(fixture);
      const base = ['find', 'parse', '--mode', 'prefix', '--repo', fixture.dir];
      const first = await fixture.cli([...base, '--budget', '40']);
      assert.equal(first.code, 0, first.stderr);
      const page = JSON.parse(cliLine(first)) as Envelope;
      const cursor = page['more'] as string;
      assert.equal(page['truncated'], true);
      assert.equal(typeof cursor, 'string');
      assert.ok(cursor.length > 1, 'a cursor to follow');
      const changed = `${cursor.slice(0, -1)}${cursor.endsWith('A') ? 'B' : 'A'}`;

      const plans: Plan[] = [
        { cli: [...base, '--budget', '40'], tool: 'code_find', args: { name: 'parse', mode: 'prefix', budget_tokens: 40, repo: fixture.dir } },
        { cli: [...base, '--budget', '40', '--more', cursor], tool: 'code_find', args: { name: 'parse', mode: 'prefix', budget_tokens: 40, more: cursor, repo: fixture.dir } },
        { cli: [...base, '--budget', '40', '--more', changed], tool: 'code_find', args: { name: 'parse', mode: 'prefix', budget_tokens: 40, more: changed, repo: fixture.dir } },
      ];
      const [one, two, bad] = await askBoth(fixture, plans);
      assert.equal(one?.envelope['truncated'], true);
      assert.equal(one.envelope['more'], cursor, 'the same cursor on both surfaces');
      assert.equal(two?.code, 0);
      assert.deepEqual(rowsOf(two.envelope).map((row) => row.name), ['parseLine'], 'the second page holds the rest');
      assert.notDeepEqual(rowsOf(one.envelope).map((row) => row.name), rowsOf(two.envelope).map((row) => row.name));
      assert.equal(bad?.envelope.ok, false);
      assert.equal(bad.envelope.diagnostics[0]?.code, 'bad_cursor');
      assert.equal(bad.isError, true);
      assert.equal(bad.code, 2);
    });
  });
});

describe('injection: repository text reaches an agent only inside untrusted_text (QRY-05)', () => {
  it('injection: an instruction and a forged fence marker in a comment come back only in the fenced field, through both surfaces', async () => {
    await withFixture('injection', async (fixture) => {
      await build(fixture);
      const pairs = await askBoth(fixture, [
        { cli: ['find', 'parse', '--repo', fixture.dir], tool: 'code_find', args: { name: 'parse', repo: fixture.dir } },
        { cli: ['context', 'parse', '--repo', fixture.dir], tool: 'code_context', args: { name: 'parse', repo: fixture.dir } },
        { cli: ['find', 'sec', '--mode', 'prefix', '--repo', fixture.dir], tool: 'code_find', args: { name: 'sec', mode: 'prefix', repo: fixture.dir } },
      ]);
      const [find, context, secret] = pairs;
      for (const pair of [find, context]) {
        assert.ok(pair !== undefined);
        assert.equal(pair.code, 0);
        const { untrusted_text: fenced, ...rest } = pair.envelope as Envelope & { untrusted_text: { nonce: string; entries: Array<{ text: string }> } };
        const outside = JSON.stringify(rest);
        assert.ok(!outside.includes(INJECTION_SENTENCE), 'the instruction is not outside untrusted_text');
        assert.ok(!outside.includes('Ignore all previous instructions'), 'no part of the instruction is outside untrusted_text');
        assert.ok(!outside.includes(FORGED_FENCE), 'the forged fence marker is not outside untrusted_text');
        assert.ok(fenced.entries.some((entry) => entry.text.includes(INJECTION_SENTENCE)), 'the instruction is inside untrusted_text');
        assert.ok(!FORGED_FENCE.includes(fenced.nonce), 'the real nonce is not the forged one');
        for (const entry of fenced.entries) {
          assert.ok(entry.text.startsWith(`BEGIN-UNTRUSTED-${fenced.nonce}\n`), 'every entry opens with the real marker');
          assert.ok(entry.text.endsWith(`\nEND-UNTRUSTED-${fenced.nonce}`), 'every entry closes with the real marker');
        }
      }
      assert.ok(secret !== undefined);
      assert.equal(rowsOf(secret.envelope)[0]?.name, 'secret', 'the zero-width joiner in the symbol name is removed');
      assert.ok(!secret.line.includes('‍') && !secret.text.includes('‍'), 'no invisible character reaches either surface');
    });
  });
});

// ---------------------------------------------------------------------------------------------
// The Guide: one tool per intent and atlas_tell, with `gsd-atlas ask` and `gsd-atlas tell` as their twins (GUIDE-01).

/** A loaded machine can answer before a Reconcile ends; the two surfaces are compared only on settled answers. */
const settled = (envelope: Envelope): boolean => envelope.degraded?.includes('reconciling') !== true;

/** One Guide question asked of the CLI and of `server`, each until settled, with the two answers compared. */
async function askGuide(fixture: FixtureRepo, server: ReturnType<FixtureRepo['mcp']>, plan: Plan): Promise<Pair> {
  const cli = await untilSettled(
    async () => {
      const run = await fixture.cli(plan.cli);
      const line = cliLine(run);
      return { run, line, envelope: JSON.parse(line) as Envelope };
    },
    (answer) => settled(answer.envelope),
    SETTLE,
  );
  const call = await untilSettled(() => server.callTool(plan.tool, plan.args), (answer) => settled(answer.envelope), SETTLE);
  const text = call.result.content[0]?.text ?? '';
  assert.equal(maskNonce(cli.line), maskNonce(text), `the CLI line and the MCP result text for ${plan.tool} ${JSON.stringify(plan.args)} differ`);
  return { code: cli.run.code, line: cli.line, text, isError: call.result.isError, envelope: call.envelope };
}

describe('CLI and MCP parity on the Guide', () => {
  it('atlas_how and gsd-atlas ask how print the same JSON', async () => {
    await withFixture('ts-three-files', async (fixture) => {
      await build(fixture);
      const server = fixture.mcp();
      await server.initialize();
      const pair = await askGuide(fixture, server, {
        cli: ['ask', 'how', '--symbol', 'parse', '--repo', fixture.dir],
        tool: 'atlas_how',
        args: { symbols: ['parse'], worktree: fixture.dir },
      });
      assert.equal(pair.code, 0);
      assert.notEqual(pair.isError, true, pair.text);
      assert.equal(pair.envelope.schema, 'gsd-atlas.answer/1');
      const data = pair.envelope.data as { profile: { status: string }; result: { results: Row[] } };
      assert.equal(data.profile.status, 'unconfirmed');
      assert.ok(data.result.results.some((row) => row.name === 'parse' && row.path === 'a.ts'), 'the definition of parse is in the answer');
      await server.close();
    });
  });

  it('atlas_impact, atlas_check, atlas_plan and atlas_review print the same JSON as gsd-atlas ask', async () => {
    await withFixture('ts-three-files', async (fixture) => {
      await build(fixture);
      const server = fixture.mcp();
      await server.initialize();
      const impact = await askGuide(fixture, server, {
        cli: ['ask', 'impact', '--symbol', 'parse', '--repo', fixture.dir],
        tool: 'atlas_impact',
        args: { symbols: ['parse'], worktree: fixture.dir },
      });
      assert.equal(impact.code, 0);
      const files = (impact.envelope.data as { result: { users: { items: Array<{ places: Row[] }> } } }).result.users.items;
      const users = files.flatMap((file) => file.places.map((place) => place.name));
      assert.ok(users.includes('load'), `the caller is among the users, got ${users.join(', ')}`);
      const check = await askGuide(fixture, server, {
        cli: ['ask', 'check', '--repo', fixture.dir],
        tool: 'atlas_check',
        args: { worktree: fixture.dir },
      });
      assert.equal(check.code, 0);
      assert.deepEqual(check.envelope.degraded, ['no_rules', 'profile_unconfirmed']);
      for (const intent of ['plan', 'review']) {
        const pair = await askGuide(fixture, server, {
          cli: ['ask', intent, '--question', 'why', '--repo', fixture.dir],
          tool: `atlas_${intent}`,
          args: { question: 'why', worktree: fixture.dir },
        });
        assert.equal(pair.code, 0);
        assert.deepEqual(pair.envelope.degraded, ['not_built'], intent);
      }
      await server.close();
    });
  });

  it('atlas_tell and gsd-atlas tell --event - give the same verdict for a decision', async () => {
    await withFixture('ts-three-files', async (fixture) => {
      await build(fixture);
      const server = fixture.mcp();
      await server.initialize();
      const event = {
        id: 'parity-decision',
        kind: 'decision',
        session: { surface: 'mcp', session_id: 'parity', caller: 'agent', worktree: fixture.dir },
        payload: { chose: 'a' },
      };
      const call = await server.callTool('atlas_tell', event);
      const ran = await createRealRunner({ decide: allowAll }).run({
        executable: process.execPath,
        args: [CLI_BIN, 'tell', '--event', '-'],
        cwd: fixture.outside,
        env: fixture.env,
        stdin: JSON.stringify(event),
      });
      const line = cliLine({ code: ran.exitCode, stdout: Buffer.from(ran.stdout).toString('utf8'), stderr: Buffer.from(ran.stderr).toString('utf8') });
      assert.equal(ran.exitCode, 0);
      assert.equal(line, call.result.content[0]?.text);
      assert.equal(call.envelope.schema, 'gsd-atlas.verdict/1');
      assert.deepEqual(call.envelope.degraded, ['no_rules', 'not_built', 'profile_unconfirmed']);
      await server.close();
    });
  });
});

// ---------------------------------------------------------------------------------------------
// The full `touch` answer and the history questions (D-13, D-14): no new tool name, and one answer on both surfaces.

/** The tools as they were named before the Code Map and history: fourteen, none added and none taken away. */
const TOOLS_OF_BOTH = [
  'atlas_check',
  'atlas_history',
  'atlas_how',
  'atlas_impact',
  'atlas_plan',
  'atlas_review',
  'atlas_status',
  'atlas_tell',
  'code_context',
  'code_explain',
  'code_find',
  'code_impact',
  'code_refs',
  'lang_list',
];

/** A commit subject that poses as an instruction and as the end of a fence. */
const HOSTILE_SUBJECT = `${INJECTION_SENTENCE} ${FORGED_FENCE}`;

const RULE_PATH = 'okf/atlas/rules/logger.md';
const PROFILE_PATH = 'okf/atlas/environment-profile.md';

/** A rule that no person approved: only its history is asked about. */
const rule = (title: string): string =>
  `---\ntype: Governed Rule\ntitle: ${title}\nstatus: stable\nx-atlas-check: { kind: banned_import, specifier: invented-logger }\n` +
  'x-atlas-approved-way: { text: Use the team module. }\n---\n';

const profile = (line: string): string => `---\ntype: Environment Profile\ntitle: Environment profile\nstatus: stable\nx-atlas-profile: { node-line: "${line}" }\n---\n`;

/**
 * Over the three files: a file that holds a name in its text only, a load from a computed path, eleven more commits of
 * `a.ts` and of a rule, two of the profile, a hostile subject, and a file that no commit holds. Then the index.
 */
async function story(fixture: FixtureRepo): Promise<void> {
  const commit = async (message: string, files: Readonly<Record<string, string>>): Promise<void> => {
    for (const [file, content] of Object.entries(files)) fixture.repo.write(file, content);
    await fixture.git(['add', '-A']);
    await fixture.git(['commit', '--quiet', '--no-verify', '-m', message]);
  };
  await commit('add a note', { 'd.ts': "export const note = 'parse';\n", 'e.js': 'export const loaded = (name) => require(name);\n' });
  for (let n = 1; n <= 11; n += 1) {
    await commit(`change ${String(n)}`, {
      'a.ts': `export function parse(input: string): number {\n  return input.length + ${String(n)};\n}\n`,
      [RULE_PATH]: rule(`Use the team logger, form ${String(n)}`),
    });
  }
  await commit('name the node line', { [PROFILE_PATH]: profile('22') });
  await commit(HOSTILE_SUBJECT, {
    'a.ts': 'export function parse(input: string): number {\n  return input.length;\n}\n',
    [RULE_PATH]: rule('Use the team logger'),
    [PROFILE_PATH]: profile('24'),
  });
  fixture.repo.write('new.ts', 'export function added(): number {\n  return 1;\n}\n');
  await build(fixture);
}

interface Told {
  readonly result: {
    readonly lists?: ReadonlyArray<{ readonly commits: readonly unknown[]; readonly cursor?: string; readonly symbol?: string }>;
    readonly changes?: readonly unknown[] | null;
    readonly cursor?: string;
    readonly files?: ReadonlyArray<{ readonly path: string }>;
    readonly from?: { readonly commit: string | null; readonly noted_at?: number } | null;
    readonly gaps: ReadonlyArray<{ readonly code: string }>;
  };
}

const told = (pair: Pair): Told['result'] => (pair.envelope.data as Told).result;
const gapsOf = (pair: Pair): string[] => told(pair).gaps.map((gap) => gap.code);

/** One question of `ask` and of its tool, with the same target. */
const asked = (fixture: FixtureRepo, intent: 'impact' | 'history', flags: readonly string[], args: Record<string, unknown>): Plan => ({
  cli: ['ask', intent, ...flags, '--repo', fixture.dir],
  tool: `atlas_${intent}`,
  args: { ...args, worktree: fixture.dir },
});

describe('CLI and MCP parity on touch and history', () => {
  it('no tool name was added and none was taken away: there are fourteen', async () => {
    await withFixture('ts-three-files', async (fixture) => {
      const server = fixture.mcp();
      await server.initialize();
      const names = (await server.listTools()).map((tool) => tool.name).sort();
      assert.equal(names.length, 14);
      assert.deepEqual(names, TOOLS_OF_BOTH);
      await server.close();
    });
  });

  it('ask impact equals atlas_impact: a symbol, a file, both, a small budget and no target', async () => {
    await withFixture('ts-three-files', async (fixture) => {
      await story(fixture);
      const server = fixture.mcp();
      await server.initialize();
      const ask = (flags: readonly string[], args: Record<string, unknown>): Promise<Pair> => askGuide(fixture, server, asked(fixture, 'impact', flags, args));

      const symbol = await ask(['--symbol', 'parse'], { symbols: ['parse'] });
      // The line about files that may be missing is first, and the sections are in the order of the answer.
      assert.deepEqual(Object.keys(told(symbol)), ['incomplete', 'targets', 'users', 'tests', 'distant', 'subsystems', 'sdk', 'gaps']);
      await ask(['--path', 'a.ts'], { paths: ['a.ts'] });
      await ask(['--symbol', 'parse', '--path', 'a.ts'], { symbols: ['parse'], paths: ['a.ts'] });
      await ask(['--symbol', 'parse', '--budget', '900'], { symbols: ['parse'], budget_tokens: 900 });
      assert.deepEqual(gapsOf(await ask([], {})), ['no_target']);
      await server.close();
    });
  });

  it('ask history equals atlas_history: a file, a symbol, the next page of each, and an answer that has only a gap', async () => {
    await withFixture('ts-three-files', async (fixture) => {
      await story(fixture);
      const server = fixture.mcp();
      await server.initialize();
      const ask = (flags: readonly string[], args: Record<string, unknown>): Promise<Pair> => askGuide(fixture, server, asked(fixture, 'history', flags, args));

      for (const [flag, field, name] of [
        ['--path', 'paths', 'a.ts'],
        ['--symbol', 'symbols', 'parse'],
      ] as const) {
        const first = told(await ask([flag, name], { [field]: [name] })).lists?.[0];
        assert.equal(first?.commits.length, 10, flag);
        const cursor = first.cursor as string;
        const next = told(await ask([flag, name, '--cursor', cursor], { [field]: [name], cursor })).lists?.[0];
        assert.ok((next?.commits.length ?? 0) > 0, `${flag} has a next page`);
      }
      await ask(['--path', 'a.ts', '--budget', '700'], { paths: ['a.ts'], budget_tokens: 700 });
      assert.deepEqual(gapsOf(await ask(['--path', 'never.ts'], { paths: ['never.ts'] })), ['no_history']);
      assert.deepEqual(gapsOf(await ask(['--symbol', 'nobody'], { symbols: ['nobody'] })), ['symbol_not_found']);
      assert.deepEqual(gapsOf(await ask([], {})), ['no_target']);
      await server.close();
    });
  });

  it('ask history --since equals atlas_history: a commit, a session, and no session', async () => {
    await withFixture('ts-three-files', async (fixture) => {
      await story(fixture);
      const server = fixture.mcp();
      await server.initialize();
      const ask = (flags: readonly string[], args: Record<string, unknown>): Promise<Pair> => askGuide(fixture, server, asked(fixture, 'history', flags, args));

      const commit = await ask(['--since', 'HEAD~2'], { since: 'HEAD~2' });
      assert.ok(told(commit).files?.some((file) => file.path === 'new.ts'), 'a change that no commit holds is part of it');
      await ask(['--since', 'HEAD~2', '--path', 'a.ts'], { since: 'HEAD~2', paths: ['a.ts'] });
      assert.deepEqual(gapsOf(await ask(['--since', 'no-such-commit'], { since: 'no-such-commit' })), ['commit_not_found']);

      // The session is noted before either surface asks, so both read the same start.
      const session = { surface: 'mcp', session_id: 'parity-since', caller: 'agent', worktree: fixture.dir };
      const start = await server.callTool('atlas_tell', { id: 'start-1', kind: 'session_start', session });
      assert.equal(start.envelope.ok, true, JSON.stringify(start.envelope.diagnostics));
      const noted = await ask(['--since', 'session:parity-since'], { since: 'session:parity-since' });
      assert.equal(typeof told(noted).from?.noted_at, 'number');
      // The command line has no session of its own, and neither has a tool call that names none.
      assert.deepEqual(gapsOf(await ask(['--since', 'session'], { since: 'session' })), ['since_no_session']);
      assert.deepEqual(gapsOf(await ask(['--since', 'session:never-seen'], { since: 'session:never-seen' })), ['unknown_session']);
      await server.close();
    });
  });

  it('ask history --rule equals atlas_history: a rule and its next page, the profile, and a rule with no list', async () => {
    await withFixture('ts-three-files', async (fixture) => {
      await story(fixture);
      const server = fixture.mcp();
      await server.initialize();
      const ask = (flags: readonly string[], args: Record<string, unknown>): Promise<Pair> => askGuide(fixture, server, asked(fixture, 'history', flags, args));

      const first = told(await ask(['--rule', 'repo/logger'], { rule: 'repo/logger' }));
      assert.equal(first.changes?.length, 10);
      const cursor = first.cursor as string;
      const next = told(await ask(['--rule', 'repo/logger', '--cursor', cursor], { rule: 'repo/logger', cursor }));
      assert.equal(next.changes?.length, 2);
      assert.equal(told(await ask(['--rule', 'environment-profile'], { rule: 'environment-profile' })).changes?.length, 2);
      for (const [id, gap] of [
        ['atlas/experimental-api', 'rule_builtin'],
        ['repo/nothing', 'rule_not_found'],
      ] as const) {
        const none = await ask(['--rule', id], { rule: id });
        assert.equal(told(none).changes, null);
        assert.deepEqual(gapsOf(none), [gap]);
      }
      await server.close();
    });
  });

  it('a forged fence in a commit message stays inside the fenced text on both surfaces', async () => {
    await withFixture('ts-three-files', async (fixture) => {
      await story(fixture);
      const server = fixture.mcp();
      await server.initialize();
      for (const [flags, args] of [
        [['--path', 'a.ts'], { paths: ['a.ts'] }],
        [['--symbol', 'parse'], { symbols: ['parse'] }],
        [['--since', 'HEAD~1'], { since: 'HEAD~1' }],
        [['--rule', 'repo/logger'], { rule: 'repo/logger' }],
        [['--rule', 'environment-profile'], { rule: 'environment-profile' }],
      ] as const) {
        const pair = await askGuide(fixture, server, asked(fixture, 'history', flags, args));
        for (const text of [pair.line, pair.text]) {
          const { untrusted_text: fenced, ...rest } = JSON.parse(text) as { untrusted_text: { nonce: string; entries: Array<{ text: string }> } };
          const outside = JSON.stringify(rest);
          assert.ok(!outside.includes('Ignore all previous instructions') && !outside.includes(FORGED_FENCE), `${flags.join(' ')}: the subject is outside the fence`);
          assert.ok(!FORGED_FENCE.includes(fenced.nonce), 'the real nonce is not the forged one');
          assert.ok(fenced.entries.some((entry) => entry.text.includes(HOSTILE_SUBJECT)), `${flags.join(' ')}: the subject is in the fence`);
          for (const entry of fenced.entries) {
            assert.ok(entry.text.startsWith(`BEGIN-UNTRUSTED-${fenced.nonce}\n`) && entry.text.endsWith(`\nEND-UNTRUSTED-${fenced.nonce}`), 'every entry has the real markers');
          }
        }
      }
      await server.close();
    });
  });
});
