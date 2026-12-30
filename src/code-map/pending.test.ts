// `touch` over content that is not written yet (plan 06-34), with a real Tenant over a real repository. The answer marks
// what it read from that content, and after the question the store, the watermark and the next answer are as before.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';

import { allowAll, createRealRunner } from '../command-runner/index.ts';
import { PROTOCOL_VERSION, okEnvelope, systemClock } from '../facts/index.ts';
import type { PendingFile, Request } from '../facts/index.ts';
import { createGovernor } from '../governor/index.ts';
import { createGrammarEngine } from '../grammar-engine/index.ts';
import { createManualEventSource } from '../indexer/index.ts';
import { createSourceTree } from '../source-tree/index.ts';
import { createTenant } from '../tenant/index.ts';
import type { ReadView, Tenant, TenantDeps } from '../tenant/index.ts';
import { FakeClock, createTempGitRepo, makeTempDir } from '../test-kit/index.ts';
import { createAlphaBackEnd, createCodeMap } from './index.ts';
import { ROUTING } from './routing.ts';
import type { RoutingTable } from './routing.ts';
import type { PendingPaths } from './types.ts';
import type { BackEnd, TargetRef, TouchAnswer } from './types.ts';

const MODULES_DIR = path.resolve(import.meta.dirname, '..', '..', 'modules');
const runner = createRealRunner({ decide: allowAll });

const FILES: Readonly<Record<string, string>> = {
  'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, target: 'es2022' }, include: ['src'] }),
  'src/lib.ts': 'export function compute(n: number): number {\n  return n + 1;\n}\n',
  'src/user.ts': "import { compute } from './lib';\nexport const answer = compute(1);\n",
  'src/notes.ts': 'export const note = 1;\n',
};

const COMPUTE: readonly TargetRef[] = [{ symbol: 'compute' }];

/** A file that is not on disk and uses `compute`. */
const adds = (file: string, name = 'more'): PendingFile => ({ path: file, content: `import { compute } from './lib';\nexport const ${name} = compute(2);\n` });

interface World {
  readonly root: string;
  readonly storeDir: string;
  readonly cacheRoot: string;
  /** A new tenant over the repository; without overrides its clock never moves, so no timer of its own writes. */
  open(overrides?: Partial<TenantDeps>): Promise<Tenant>;
}

/** A built repository; the tenant that built it is closed. */
async function world(t: TestContext): Promise<World> {
  const repo = await createTempGitRepo({ runner, world: { committed: FILES } });
  const tmp = makeTempDir();
  const engine = createGrammarEngine();
  const tenants: Tenant[] = [];
  t.after(async () => {
    for (const each of tenants) await each.close();
    await engine.dispose();
    tmp.cleanup();
    repo.cleanup();
  });
  const cacheRoot = path.join(tmp.path, 'cache');
  const open = async (overrides: Partial<TenantDeps> = {}): Promise<Tenant> => {
    const tree = createSourceTree({ runner: createRealRunner(), repoDir: repo.dir, envOverlay: repo.envOverlay });
    const manual = createManualEventSource();
    const tenant = await createTenant({
      tree,
      identity: await tree.identity(),
      repoDir: repo.dir,
      roots: { repoRoot: repo.dir, userDir: path.join(tmp.path, 'user'), builtinDir: MODULES_DIR, npmRoots: [] },
      engine,
      governor: createGovernor({ clock: systemClock }),
      clock: new FakeClock(1_000_000),
      cacheRoot,
      eventSource: () => manual.source,
      ...overrides,
    });
    tenants.push(tenant);
    const until = Date.now() + 10_000;
    while ((await tenant.status()).startup === 'pending') {
      assert.ok(Date.now() < until, 'the start-up of the tenant did not settle');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return tenant;
  };
  const builder = await open({ clock: systemClock });
  const built = await builder.build(repo.dir);
  assert.equal(built.ok, true, JSON.stringify(built.diagnostics));
  await builder.close();
  return { root: repo.dir, storeDir: path.join(repo.dir, '.git', 'gsd-atlas'), cacheRoot, open };
}

interface Question {
  readonly refs?: readonly TargetRef[];
  readonly pending?: readonly PendingFile[];
  readonly routing?: RoutingTable;
  /** Made-up back-ends beside the alpha. */
  readonly beside?: { readonly codegraph: BackEnd };
}

/** One question of the Code Map, over the read that the tenant lends for it: what `ask impact` does in the Host. */
async function touched(tenant: Tenant, root: string, question: Question = {}): Promise<TouchAnswer> {
  const refs = question.refs ?? COMPUTE;
  let answer: TouchAnswer | undefined;
  const run = async (view: ReadView, pending?: PendingPaths) => {
    const alpha = createAlphaBackEnd({ reader: view.at, tree: view.text, config: view.config });
    const readText = async (of: string, file: string): Promise<string | null> => {
      const read = await view.text.readText(of, file);
      return read.kind === 'ok' ? read.text : null;
    };
    const map = createCodeMap({ backEnds: { alpha, ...question.beside }, readText, ...(question.routing === undefined ? {} : { routing: question.routing }) });
    answer = await map.touch(refs, { worktree: root, waitMs: 60_000, ...(pending === undefined ? {} : { pending }) });
    map.close();
    return okEnvelope('gsd-atlas.test/1', {});
  };
  const request: Request = { protocol: PROTOCOL_VERSION, kind: 'code_impact', args: { repo: root, refs }, worktree: root };
  const { pending } = question;
  const reply =
    pending === undefined
      ? await tenant.withReader(request, root, (work) => work(), run)
      : await tenant.withPending(request, root, (work) => work(), pending, (view) => run(view, { read: view.read, notRead: view.notRead.map((skip) => skip.path) }));
  assert.equal(reply.ok, true, JSON.stringify(reply.diagnostics));
  assert.ok(answer !== undefined, 'the question was answered');
  return answer;
}

/** Each row of the users, as its path and whether it has the mark. */
const users = (answer: TouchAnswer): ReadonlyArray<readonly [string, boolean]> => answer.users.items.map((file) => [file.path, file.pending === true]);
const checked = (answer: TouchAnswer): string[] => (answer.complete?.check ?? []).map((place) => place.path);
const gapsOf = (answer: TouchAnswer): ReadonlyArray<readonly [string, string]> => answer.gaps.map((gap) => [gap.code, gap.about]);

/**
 * The bytes of every file of the store but the counts of use and SQLite's shared memory. The database and its log are
 * among them, so no table can change without a change here, whichever tables the schema has.
 */
function storeBytes(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || entry.name.endsWith('-shm') || entry.name.startsWith('metrics.db')) continue;
    const full = path.join(entry.parentPath, entry.name);
    const name = path.relative(dir, full);
    if (name.startsWith('flight')) continue;
    const bytes = fs.readFileSync(full);
    out[name] = `${String(bytes.length)}:${createHash('sha256').update(bytes).digest('hex')}`;
  }
  return out;
}

describe('touch over content that is not written (plan 06-34)', () => {
  it('a user in pending content has the mark', async (t) => {
    const made = await world(t);
    const tenant = await made.open();
    const before = await touched(tenant, made.root);
    assert.deepEqual(users(before), [['src/user.ts', false]]);

    const answer = await touched(tenant, made.root, { pending: [adds('src/added.ts')] });
    assert.deepEqual(users(answer), [
      ['src/added.ts', true],
      ['src/user.ts', false],
    ]);
    assert.deepEqual(
      answer.users.items.map((file) => file.places.every((place) => place.pending === true)),
      [true, false],
      'each use of the pending file has the mark, and no use of a file on disk has it',
    );
    assert.deepEqual(answer.pending, ['src/added.ts']);

    const after = await touched(tenant, made.root);
    assert.deepEqual(after, before, 'the same question without the files gives the old answer');
    assert.equal('pending' in after, false);
  });

  it('a file that pending content takes away is not searched and not listed as changed', async (t) => {
    const made = await world(t);
    const tenant = await made.open();
    const answer = await touched(tenant, made.root, { pending: [{ path: 'src/user.ts', content: null }] });
    assert.deepEqual(users(answer), []);
    assert.deepEqual(checked(answer), []);
    assert.deepEqual(answer.complete?.changed, []);
    assert.deepEqual(answer.pending, ['src/user.ts']);
  });

  it('the completeness line reads pending text', async (t) => {
    const made = await world(t);
    const tenant = await made.open();
    const before = await touched(tenant, made.root);
    assert.deepEqual(checked(before), []);

    // `src/notes.ts` differs from the disk, and `src/later.ts` is not on disk.
    const answer = await touched(tenant, made.root, {
      pending: [
        { path: 'src/notes.ts', content: "export const note = 'compute';\n" },
        { path: 'src/later.ts', content: '// compute will run here\nexport const later = 1;\n' },
      ],
    });
    assert.deepEqual(users(answer), [['src/user.ts', false]]);
    assert.deepEqual(
      answer.complete?.check.map((place) => [place.path, place.lines, place.inTextOnly]),
      [
        ['src/later.ts', [1], true],
        ['src/notes.ts', [1], true],
      ],
    );
    assert.deepEqual(answer.complete?.changed, [], 'pending text is not a change of the disk');
  });

  it('a path that Atlas does not read pending content for is named in a gap, and the disk is used', async (t) => {
    const made = await world(t);
    const tenant = await made.open();
    const answer = await touched(tenant, made.root, { pending: [{ path: 'package.json', content: '{}' }] });
    assert.deepEqual(users(answer), [['src/user.ts', false]]);
    assert.deepEqual(
      gapsOf(answer).filter(([code]) => code === 'pending_not_read'),
      [['pending_not_read', 'package.json']],
    );
    assert.deepEqual(answer.pending, []);
  });

  it('two questions at the same time do not see the content of each other', async (t) => {
    const made = await world(t);
    const tenant = await made.open();
    const [one, two] = await Promise.all([
      touched(tenant, made.root, { pending: [adds('src/one.ts')] }),
      touched(tenant, made.root, { pending: [adds('src/two.ts')] }),
    ]);
    assert.deepEqual(users(one), [
      ['src/one.ts', true],
      ['src/user.ts', false],
    ]);
    assert.deepEqual(users(two), [
      ['src/two.ts', true],
      ['src/user.ts', false],
    ]);
  });

  it('the store and the watermark do not change', async (t) => {
    const made = await world(t);
    const tenant = await made.open();
    // The first question of a kind can write a compiled answer to the store, with or without pending content.
    const before = await touched(tenant, made.root);
    const stored = storeBytes(made.storeDir);
    assert.ok(Object.keys(stored).some((name) => name.endsWith('facts.db')), 'the database is among the files');

    const answer = await touched(tenant, made.root, {
      pending: [adds('src/added.ts'), { path: 'src/user.ts', content: null }, { path: 'src/notes.ts', content: 'export function compute() {}\n' }],
    });
    assert.deepEqual(storeBytes(made.storeDir), stored);
    assert.deepEqual(answer.watermark, before.watermark);
    assert.deepEqual((await touched(tenant, made.root)).watermark, before.watermark);
    assert.deepEqual(storeBytes(made.storeDir), stored);

    // The comparison sees a write, so it can fail.
    fs.writeFileSync(path.join(made.root, 'src/added.ts'), 'export const written = 1;\n');
    assert.equal((await tenant.build(made.root)).ok, true);
    assert.notDeepEqual(storeBytes(made.storeDir), stored);
  });

  it('the record holds no content', async (t) => {
    const made = await world(t);
    const tenant = await made.open();
    const secret = 'PENDING-SECRET-7f3a';
    const content = `// ${secret}\nimport { compute } from './lib';\nexport const hidden = compute(3);\n`;
    await touched(tenant, made.root, { pending: [{ path: 'src/added.ts', content }] });

    const events = tenant.recentAnswers(50);
    const kept = events.find((event) => JSON.stringify(event).includes('src/added.ts'));
    assert.ok(kept !== undefined, 'the question is in the record, with its path');
    assert.deepEqual((kept.args as { pending: unknown }).pending, [{ path: 'src/added.ts', bytes: Buffer.byteLength(content) }]);
    assert.equal(JSON.stringify(events).includes(secret), false);

    await tenant.close();
    for (const dir of [made.storeDir, made.cacheRoot]) {
      if (!fs.existsSync(dir)) continue;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
        if (!entry.isFile()) continue;
        const file = path.join(entry.parentPath, entry.name);
        assert.equal(fs.readFileSync(file).includes(secret), false, `${path.relative(dir, file)} holds the content`);
      }
    }
  });

  it('a question with pending content does not ask codegraph, and says so', async (t) => {
    const made = await world(t);
    const tenant = await made.open();
    const asked: string[] = [];
    const codegraph: BackEnd = {
      id: 'codegraph',
      status: () => {
        asked.push('status');
        return Promise.resolve({ id: 'codegraph', state: 'off' });
      },
      resolve: () => Promise.reject(new Error('not asked')),
      dependents: () => Promise.reject(new Error('not asked')),
    };
    const routing: RoutingTable = ROUTING.map((entry) => (entry.kind === 'impact' ? { ...entry, route: { backEnds: ['codegraph', 'alpha'] } } : entry));
    const beside = { codegraph };

    const answer = await touched(tenant, made.root, { pending: [adds('src/added.ts')], routing, beside });
    assert.deepEqual(asked, []);
    assert.deepEqual(
      gapsOf(answer).filter(([code]) => code.startsWith('pending') || code.startsWith('back_end')),
      [['pending_answered_by_alpha', 'codegraph']],
    );
    assert.deepEqual(users(answer), [
      ['src/added.ts', true],
      ['src/user.ts', false],
    ]);

    // A table that names only codegraph: the alpha still answers, since no other back-end can read the content.
    const only: RoutingTable = ROUTING.map((entry) => (entry.kind === 'impact' ? { ...entry, route: { backEnds: ['codegraph'] } } : entry));
    assert.deepEqual(users(await touched(tenant, made.root, { pending: [adds('src/added.ts')], routing: only, beside })), [
      ['src/added.ts', true],
      ['src/user.ts', false],
    ]);
    assert.deepEqual(asked, []);

    // Today's table names no codegraph, so there is no such gap.
    const today = await touched(tenant, made.root, { pending: [adds('src/added.ts')], beside });
    assert.equal(gapsOf(today).some(([code]) => code === 'pending_answered_by_alpha'), false);

    // Without pending content, codegraph is asked as the table says.
    await touched(tenant, made.root, { routing, beside });
    assert.deepEqual(asked, ['status']);
  });
});
